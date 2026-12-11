import type { Env } from '../../config/env.js';
import {
  createS3Client,
  S3ObjectStorage,
  UnconfiguredObjectStorage,
  type ObjectStorage,
} from './object-storage.js';

export type StorageEnv = Partial<
  Pick<
    Env,
    | 'STORAGE_PROVIDER'
    | 'S3_ENDPOINT'
    | 'S3_PUBLIC_ENDPOINT'
    | 'S3_REGION'
    | 'S3_ACCESS_KEY_ID'
    | 'S3_SECRET_ACCESS_KEY'
    | 'S3_FILES_BUCKET'
    | 'S3_BACKUPS_BUCKET'
    | 'S3_FORCE_PATH_STYLE'
  >
>;

/** Storage for one bucket, or the unconfigured one when storage is off or the bucket unset. */
export function createBucketStorage(
  env: StorageEnv,
  bucket: 'files' | 'backups',
  now?: () => Date,
): ObjectStorage {
  const name = bucket === 'files' ? env.S3_FILES_BUCKET : env.S3_BACKUPS_BUCKET;
  if (
    env.STORAGE_PROVIDER !== 's3' ||
    !name ||
    !env.S3_ENDPOINT ||
    !env.S3_ACCESS_KEY_ID ||
    !env.S3_SECRET_ACCESS_KEY
  ) {
    return new UnconfiguredObjectStorage();
  }
  const settings = {
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION ?? 'auto',
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE ?? false,
  };
  const client = createS3Client(settings);
  // Signing is offline: a client for the public address only shapes the URLs phones use.
  const signer = env.S3_PUBLIC_ENDPOINT
    ? createS3Client({ ...settings, endpoint: env.S3_PUBLIC_ENDPOINT })
    : client;
  return new S3ObjectStorage(client, name, now, signer);
}
