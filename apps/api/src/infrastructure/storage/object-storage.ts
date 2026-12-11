import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * S3-compatible object storage (plan.md §3.2, A13): Cloudflare R2 in staging and production,
 * SeaweedFS locally (docker compose), an in-memory fake in tests. Buckets are private: the app gets short-lived
 * signed URLs to upload or read one object, and only the object key is stored in Postgres.
 */

export interface StoredObject {
  key: string;
  sizeBytes: number;
  contentType: string | null;
  lastModified: Date;
}

export interface SignedUpload {
  url: string;
  method: 'PUT';
  /** Headers the client must send exactly as given: they are part of the signature. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface ObjectStorage {
  /** `s3`, or `none` when no storage is configured. */
  readonly name: string;
  /**
   * A URL to PUT one object. The content type and exact length are signed, so the client
   * cannot upload a bigger file or a different type than it declared.
   */
  signUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<SignedUpload>;
  /** A URL to GET one object, valid for `expiresInSeconds`. */
  signDownload(key: string, expiresInSeconds: number): Promise<string>;
  /** Size and type of an object, or null if it doesn't exist. */
  head(key: string): Promise<StoredObject | null>;
  /** The first `bytes` bytes of an object (to check its real file type). */
  readStart(key: string, bytes: number): Promise<Uint8Array>;
  /** Streams `body` into an object (multipart for large files, e.g. backups). */
  putStream(key: string, body: Readable, contentType: string): Promise<void>;
  getStream(key: string): Promise<Readable>;
  /** Objects whose key starts with `prefix`, oldest first. */
  list(prefix: string): Promise<StoredObject[]>;
  /** Deleting a missing object is not an error. */
  delete(key: string): Promise<void>;
}

export class StorageUnavailableError extends Error {
  constructor() {
    super('No object storage is configured');
    this.name = 'StorageUnavailableError';
  }
}

/** Used when STORAGE_PROVIDER is `none`: every call fails, callers answer 503. */
export class UnconfiguredObjectStorage implements ObjectStorage {
  readonly name = 'none';
  private fail(): Promise<never> {
    return Promise.reject(new StorageUnavailableError());
  }
  signUpload(): Promise<SignedUpload> {
    return this.fail();
  }
  signDownload(): Promise<string> {
    return this.fail();
  }
  head(): Promise<StoredObject | null> {
    return this.fail();
  }
  readStart(): Promise<Uint8Array> {
    return this.fail();
  }
  putStream(): Promise<void> {
    return this.fail();
  }
  getStream(): Promise<Readable> {
    return this.fail();
  }
  list(): Promise<StoredObject[]> {
    return this.fail();
  }
  delete(): Promise<void> {
    return this.fail();
  }
}

export interface S3Settings {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Local S3 servers need path-style URLs (`host/bucket/key`); R2 works either way. */
  forcePathStyle: boolean;
}

export function createS3Client(settings: S3Settings): S3Client {
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    // R2 rejects the newer default integrity checksums on presigned PUTs; only send them when
    // an operation requires one.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export class S3ObjectStorage implements ObjectStorage {
  readonly name = 's3';

  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly now: () => Date = () => new Date(),
    /** Signs URLs for phones; the same client unless they reach storage at another address. */
    private readonly signer: S3Client = client,
  ) {}

  async signUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<SignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: options.contentType,
      ContentLength: options.contentLength,
    });
    const url = await getSignedUrl(this.signer, command, {
      expiresIn: options.expiresInSeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return {
      url,
      method: 'PUT',
      headers: {
        'Content-Type': options.contentType,
        'Content-Length': String(options.contentLength),
      },
      expiresAt: new Date(this.now().getTime() + options.expiresInSeconds * 1000),
    };
  }

  signDownload(key: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        key,
        sizeBytes: result.ContentLength ?? 0,
        contentType: result.ContentType ?? null,
        lastModified: result.LastModified ?? this.now(),
      };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async readStart(key: string, bytes: number): Promise<Uint8Array> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: `bytes=0-${bytes - 1}` }),
    );
    return result.Body ? await result.Body.transformToByteArray() : new Uint8Array();
  }

  async putStream(key: string, body: Readable, contentType: string): Promise<void> {
    await new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType },
      // 16 MiB parts: few requests for a small database, well under R2's part limits.
      partSize: 16 * 1024 * 1024,
      queueSize: 2,
    }).done();
  }

  async getStream(key: string): Promise<Readable> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!result.Body) throw new Error(`Object ${key} has no body`);
    return result.Body as Readable;
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const objects: StoredObject[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const item of page.Contents ?? []) {
        if (!item.Key) continue;
        objects.push({
          key: item.Key,
          sizeBytes: item.Size ?? 0,
          contentType: null,
          lastModified: item.LastModified ?? this.now(),
        });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects.sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime());
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

function isNotFound(err: unknown): boolean {
  if (err instanceof NotFound) return true;
  return err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404;
}
