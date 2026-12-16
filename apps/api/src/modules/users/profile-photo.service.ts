import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import {
  StorageUnavailableError,
  type ObjectStorage,
  type SignedUpload,
} from '../../infrastructure/storage/object-storage.js';
import { AuditAction, AuditTarget, writeAuditLog } from '../../shared/audit/audit-log.js';
import {
  type AppError,
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';

/**
 * Profile photos (plan.md Phase 8, A13). The photo goes straight from the phone to private
 * object storage with a signed PUT URL, never through the API:
 *
 * 1. `POST /users/me/photo/upload-url` with the type and size: a `files` row is created as
 *    PENDING_UPLOAD and a URL is signed for exactly that type and length (10 minutes).
 * 2. The app PUTs the bytes to the URL.
 * 3. `PUT /users/me/photo` with the file id: the API checks the stored object (it exists, its
 *    size matches, and its first bytes really are a JPEG, PNG or WebP), marks it READY and
 *    makes it the profile photo. The previous photo is deleted.
 *
 * Only the object key is stored in Postgres. Photos are read through signed GET URLs that
 * expire after an hour. Other people get one only where they already see the person's name
 * (their group, their class, or as an admin): see `attach`. Unfinished uploads are removed by the daily cleanup.
 */

export const PHOTO_LIMITS = {
  maxBytes: 2 * 1024 * 1024,
  uploadUrlSeconds: 10 * 60,
  readUrlSeconds: 60 * 60,
  /** In a class room the link is handed out once, at joining, so it must outlast the class. */
  roomUrlSeconds: 12 * 60 * 60,
} as const;

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

const EXTENSION: Record<PhotoType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const photoUploadBody = z
  .object({
    contentType: z.enum(PHOTO_TYPES),
    sizeBytes: z.number().int().min(1).max(PHOTO_LIMITS.maxBytes, 'Photos can be up to 2 MB.'),
  })
  .strict();

export const photoConfirmBody = z.object({ fileId: z.uuid() }).strict();

/** What the first bytes of a file say it is, or null if it isn't an accepted image. */
export function sniffImageType(bytes: Uint8Array): PhotoType | null {
  const starts = (...values: number[]) => values.every((value, i) => bytes[i] === value);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Someone as others see them. `photoUrl` is filled in by `ProfilePhotoService.attach`. */
export interface PersonWithPhoto {
  id: string;
  name: string | null;
  photoUrl: string | null;
}

export function withoutPhoto<T extends { id: string; name: string | null }>(
  person: T,
): T & { photoUrl: string | null } {
  return { ...person, photoUrl: null };
}

export interface PhotoUploadView {
  fileId: string;
  upload: SignedUpload;
}

export class ProfilePhotoService {
  constructor(
    private readonly deps: {
      db: Database;
      logger: AppLogger;
      storage: ObjectStorage;
      now: () => Date;
    },
  ) {}

  get available(): boolean {
    return this.deps.storage.name !== 'none';
  }

  /** A signed read URL for a stored photo key, or null without storage. */
  async readUrl(
    storageKey: string | null | undefined,
    expiresInSeconds: number = PHOTO_LIMITS.readUrlSeconds,
  ): Promise<string | null> {
    if (!storageKey || !this.available) return null;
    try {
      return await this.deps.storage.signDownload(storageKey, expiresInSeconds);
    } catch (err) {
      this.deps.logger.warn({ err }, 'Could not sign a photo URL');
      return null;
    }
  }

  /**
   * Fills in `photoUrl` for people already in a response, with one query however many there are.
   * The caller has checked that the reader may see them.
   */
  async attach(people: readonly { id: string; photoUrl: string | null }[]): Promise<void> {
    if (!this.available || people.length === 0) return;
    const rows = await this.deps.db.user.findMany({
      where: { id: { in: [...new Set(people.map((p) => p.id))] }, profilePhotoId: { not: null } },
      select: { id: true, profilePhoto: { select: { storageKey: true } } },
    });
    const urls = new Map(
      await Promise.all(
        rows.map(
          async (row) => [row.id, await this.readUrl(row.profilePhoto?.storageKey)] as const,
        ),
      ),
    );
    for (const person of people) person.photoUrl = urls.get(person.id) ?? null;
  }

  async startUpload(
    userId: string,
    body: z.infer<typeof photoUploadBody>,
  ): Promise<PhotoUploadView> {
    this.requireStorage();
    const file = await this.deps.db.file.create({
      data: {
        ownerId: userId,
        purpose: 'PROFILE_PHOTO',
        // Replaced below once the id is known; the row is unique on the key.
        storageKey: `pending/${randomUUID()}`,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
      },
      select: { id: true },
    });
    const storageKey = `profile-photos/${userId}/${file.id}.${EXTENSION[body.contentType]}`;
    await this.deps.db.file.update({ where: { id: file.id }, data: { storageKey } });
    const upload = await this.sign(storageKey, body);
    return { fileId: file.id, upload };
  }

  /** Makes an uploaded file the profile photo; the previous one is deleted after commit. */
  async confirm(userId: string, fileId: string, requestId?: string): Promise<void> {
    this.requireStorage();
    const file = await this.deps.db.file.findFirst({
      where: { id: fileId, ownerId: userId, purpose: 'PROFILE_PHOTO', deletedAt: null },
    });
    if (!file) throw new NotFoundError();
    if (file.status !== 'PENDING_UPLOAD') {
      throw new UnprocessableError(
        'This photo has already been used. Upload it again.',
        ErrorCode.INVALID_STATE_TRANSITION,
      );
    }

    const stored = await this.deps.storage.head(file.storageKey);
    if (!stored) {
      throw new UnprocessableError(
        'The photo did not finish uploading. Try again.',
        ErrorCode.FILE_INVALID,
      );
    }
    const sniffed = sniffImageType(await this.deps.storage.readStart(file.storageKey, 16));
    if (stored.sizeBytes !== file.sizeBytes || sniffed !== file.contentType) {
      await this.discard(file.id, file.storageKey);
      throw new UnprocessableError(
        'That file is not a JPEG, PNG or WebP photo of the expected size.',
        ErrorCode.FILE_INVALID,
      );
    }

    const oldKey = await withTransaction(this.deps, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { profilePhoto: { select: { id: true, storageKey: true } } },
      });
      if (!user) throw new NotFoundError();
      const old = user.profilePhoto;
      // Conditional, so two confirmations of the same upload can't both succeed.
      const claimed = await tx.file.updateMany({
        where: { id: file.id, status: 'PENDING_UPLOAD' },
        data: { status: 'READY' },
      });
      if (claimed.count === 0) {
        throw new UnprocessableError(
          'This photo has already been used. Upload it again.',
          ErrorCode.INVALID_STATE_TRANSITION,
        );
      }
      await tx.user.update({ where: { id: userId }, data: { profilePhotoId: file.id } });
      if (old) {
        await tx.file.update({
          where: { id: old.id },
          data: { status: 'DELETED', deletedAt: this.deps.now() },
        });
      }
      await writeAuditLog(tx, {
        actor: { userId },
        action: AuditAction.USER_UPDATED,
        target: { type: AuditTarget.USER, id: userId },
        // The key is not personal data, but the photo is: record only that it changed.
        before: { photo: old ? 'set' : 'none' },
        after: { photo: 'set' },
        metadata: { self: true },
        ...(requestId ? { requestId } : {}),
      });
      return old?.storageKey ?? null;
    });
    if (oldKey) await this.deleteObject(oldKey);
  }

  async remove(userId: string, requestId?: string): Promise<void> {
    const oldKey = await withTransaction(this.deps, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { profilePhoto: { select: { id: true, storageKey: true } } },
      });
      if (!user) throw new NotFoundError();
      const old = user.profilePhoto;
      if (!old) return null;
      await tx.user.update({ where: { id: userId }, data: { profilePhotoId: null } });
      await tx.file.update({
        where: { id: old.id },
        data: { status: 'DELETED', deletedAt: this.deps.now() },
      });
      await writeAuditLog(tx, {
        actor: { userId },
        action: AuditAction.USER_UPDATED,
        target: { type: AuditTarget.USER, id: userId },
        before: { photo: 'set' },
        after: { photo: 'none' },
        metadata: { self: true },
        ...(requestId ? { requestId } : {}),
      });
      return old.storageKey;
    });
    if (oldKey) await this.deleteObject(oldKey);
  }

  private async sign(
    storageKey: string,
    body: { contentType: string; sizeBytes: number },
  ): Promise<SignedUpload> {
    try {
      return await this.deps.storage.signUpload(storageKey, {
        contentType: body.contentType,
        contentLength: body.sizeBytes,
        expiresInSeconds: PHOTO_LIMITS.uploadUrlSeconds,
      });
    } catch (err) {
      if (err instanceof StorageUnavailableError) throw unavailable();
      throw err;
    }
  }

  private async discard(fileId: string, storageKey: string): Promise<void> {
    await this.deps.db.file.update({
      where: { id: fileId },
      data: { status: 'DELETED', deletedAt: this.deps.now() },
    });
    await this.deleteObject(storageKey);
  }

  /** Best effort: the daily cleanup retries anything left behind. */
  private async deleteObject(storageKey: string): Promise<void> {
    try {
      await this.deps.storage.delete(storageKey);
    } catch (err) {
      this.deps.logger.warn({ err }, 'Could not delete a stored photo; cleanup will retry');
    }
  }

  private requireStorage(): void {
    if (!this.available) throw unavailable();
  }
}

function unavailable(): AppError {
  return new ServiceUnavailableError('Profile photos are not available yet.');
}
