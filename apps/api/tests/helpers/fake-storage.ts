import { Readable } from 'node:stream';
import type {
  ObjectStorage,
  SignedUpload,
  StoredObject,
} from '../../src/infrastructure/storage/object-storage.js';

/**
 * In-memory object storage. Signed URLs point at a fake host; tests "upload" with `put`, the
 * way the phone would PUT to the signed URL.
 */
export class FakeObjectStorage implements ObjectStorage {
  readonly name = 's3';
  readonly objects = new Map<string, { bytes: Buffer; contentType: string; at: Date }>();
  readonly signedUploads: { key: string; contentType: string; contentLength: number }[] = [];
  /** Keys whose delete should fail (to test retries). */
  readonly failDeletes = new Set<string>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  put(key: string, bytes: Uint8Array, contentType: string, at?: Date): void {
    this.objects.set(key, { bytes: Buffer.from(bytes), contentType, at: at ?? this.now() });
  }

  signUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<SignedUpload> {
    this.signedUploads.push({ key, ...options });
    return Promise.resolve({
      url: `https://storage.test/files/${key}?X-Amz-Signature=fake`,
      method: 'PUT',
      headers: {
        'Content-Type': options.contentType,
        'Content-Length': options.contentLength.toString(),
      },
      expiresAt: new Date(this.now().getTime() + options.expiresInSeconds * 1000),
    });
  }

  signDownload(key: string, expiresInSeconds: number): Promise<string> {
    return Promise.resolve(
      `https://storage.test/files/${key}?X-Amz-Expires=${expiresInSeconds.toString()}`,
    );
  }

  head(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    return Promise.resolve(
      object
        ? {
            key,
            sizeBytes: object.bytes.length,
            contentType: object.contentType,
            lastModified: object.at,
          }
        : null,
    );
  }

  readStart(key: string, bytes: number): Promise<Uint8Array> {
    const object = this.objects.get(key);
    if (!object) return Promise.reject(new Error(`No object ${key}`));
    return Promise.resolve(new Uint8Array(object.bytes.subarray(0, bytes)));
  }

  async putStream(key: string, body: Readable, contentType: string): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
    this.put(key, Buffer.concat(chunks), contentType);
  }

  getStream(key: string): Promise<Readable> {
    const object = this.objects.get(key);
    if (!object) return Promise.reject(new Error(`No object ${key}`));
    return Promise.resolve(Readable.from([object.bytes]));
  }

  list(prefix: string): Promise<StoredObject[]> {
    return Promise.resolve(
      [...this.objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, o]) => ({
          key,
          sizeBytes: o.bytes.length,
          contentType: o.contentType,
          lastModified: o.at,
        }))
        .sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime()),
    );
  }

  delete(key: string): Promise<void> {
    if (this.failDeletes.has(key)) return Promise.reject(new Error('delete failed'));
    this.objects.delete(key);
    return Promise.resolve();
  }
}

/** Smallest valid-looking headers for each accepted type, padded to `size` bytes. */
export function fakeImage(type: 'jpeg' | 'png' | 'webp' | 'text', size = 1024): Buffer {
  const head = {
    jpeg: [0xff, 0xd8, 0xff, 0xe0],
    png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    webp: [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')],
    text: [...Buffer.from('hello world!')],
  }[type];
  const out = Buffer.alloc(size, 0x20);
  Buffer.from(head).copy(out);
  return out;
}
