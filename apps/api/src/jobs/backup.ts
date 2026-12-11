import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { PassThrough, type Readable } from 'node:stream';
import type { AppLogger } from '../infrastructure/logger/logger.js';
import type { ObjectStorage, StoredObject } from '../infrastructure/storage/object-storage.js';

/**
 * Nightly database backup (plan.md Phase 8): `pg_dump --format=custom` streamed straight into
 * the private backups bucket, nothing written to the VM's disk. Backups older than
 * BACKUP_RETENTION_DAYS are deleted after a new one succeeds, never before.
 *
 * Neon also keeps its own point-in-time history; this copy exists so a backup survives a lost
 * Neon project or account, and so a restore can be rehearsed (docs/DEPLOYMENT.md).
 *
 * pg_dump's major version must be at least the server's (Neon runs Postgres 17): the worker
 * image installs postgresql17-client.
 */

const DAY = 24 * 3600 * 1000;
/** Connection-string options libpq understands. Prisma-only ones (schema, pgbouncer, …) break it. */
const LIBPQ_PARAMS = new Set([
  'sslmode',
  'sslrootcert',
  'sslcert',
  'sslkey',
  'channel_binding',
  'connect_timeout',
  'application_name',
  'options',
  'target_session_attrs',
]);
const STDERR_LIMIT = 4_000;

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface BackupDeps {
  /** A direct (unpooled) connection: DIRECT_URL, or DATABASE_URL when there is none. */
  databaseUrl: string;
  /** The backups bucket. */
  storage: ObjectStorage;
  logger: AppLogger;
  now: () => Date;
  /** staging or production: each keeps its own folder in the bucket. */
  deployEnv: string;
  retentionDays: number;
  pgDump?: string;
  spawn?: SpawnFn;
}

export interface BackupResult {
  key: string;
  sizeBytes: number;
  /** Old backups deleted after this one succeeded. */
  removed: number;
}

export function backupPrefix(deployEnv: string): string {
  return `postgres/${deployEnv}/`;
}

/** `postgres/<env>/2026/12/musa-<env>-20261209T020000Z.dump`: sorts by time. */
export function backupKey(deployEnv: string, at: Date): string {
  const iso = at.toISOString();
  const stamp = iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${backupPrefix(deployEnv)}${iso.slice(0, 4)}/${iso.slice(5, 7)}/musa-${deployEnv}-${stamp}.dump`;
}

/**
 * Splits a connection URL into one libpq accepts without the password (passed as PGPASSWORD,
 * so it never shows in the process list) and drops query options libpq would reject.
 */
export function libpqConnection(url: string): { url: string; password: string | undefined } {
  const parsed = new URL(url);
  const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
  parsed.password = '';
  for (const key of [...parsed.searchParams.keys()]) {
    if (!LIBPQ_PARAMS.has(key)) parsed.searchParams.delete(key);
  }
  return { url: parsed.toString(), password };
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

/** Runs a pg tool and resolves when it exits 0; stderr (bounded) goes into the error. */
function exited(child: ChildProcess, tool: string): Promise<void> {
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    if (stderr.length < STDERR_LIMIT) stderr += chunk.toString('utf8');
  });
  return new Promise((resolve, reject) => {
    child.on('error', (err) => {
      reject(new BackupError(`${tool} could not start: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new BackupError(`${tool} exited with ${String(code)}: ${stderr.trim()}`));
    });
  });
}

function pgEnv(password: string | undefined): NodeJS.ProcessEnv {
  return { ...process.env, ...(password ? { PGPASSWORD: password } : {}) };
}

export async function runBackup(deps: BackupDeps): Promise<BackupResult> {
  if (deps.storage.name === 'none') throw new BackupError('No backups bucket is configured');
  const spawn = deps.spawn ?? nodeSpawn;
  const started = deps.now();
  const key = backupKey(deps.deployEnv, started);
  const conn = libpqConnection(deps.databaseUrl);

  const child = spawn(
    deps.pgDump ?? 'pg_dump',
    ['--format=custom', '--compress=6', '--no-owner', '--no-privileges', `--dbname=${conn.url}`],
    { env: pgEnv(conn.password), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const stdout = child.stdout;
  if (!stdout) throw new BackupError('pg_dump has no output stream');
  let sizeBytes = 0;
  const counted = new PassThrough();
  stdout.on('data', (chunk: Buffer) => {
    sizeBytes += chunk.length;
  });
  stdout.pipe(counted);

  const results = await Promise.allSettled([
    exited(child, 'pg_dump'),
    deps.storage.putStream(key, counted, 'application/octet-stream'),
  ]);
  const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failure || sizeBytes === 0) {
    // Never leave a partial dump that looks like a good one.
    await deps.storage.delete(key).catch(() => undefined);
    if (failure) throw failure.reason;
    throw new BackupError('pg_dump wrote nothing');
  }

  const removed = await pruneBackups(deps, key);
  deps.logger.info(
    { key, sizeBytes, removed, seconds: (deps.now().getTime() - started.getTime()) / 1000 },
    'Database backup finished',
  );
  return { key, sizeBytes, removed };
}

/** Deletes backups past retention. The one just written is never a candidate. */
async function pruneBackups(deps: BackupDeps, keep: string): Promise<number> {
  const cutoff = deps.now().getTime() - deps.retentionDays * DAY;
  const all = await deps.storage.list(backupPrefix(deps.deployEnv));
  let removed = 0;
  for (const object of all) {
    if (object.key === keep || object.lastModified.getTime() >= cutoff) continue;
    await deps.storage.delete(object.key);
    removed += 1;
  }
  return removed;
}

export async function listBackups(
  storage: ObjectStorage,
  deployEnv: string,
): Promise<StoredObject[]> {
  return storage.list(backupPrefix(deployEnv));
}

export interface RestoreDeps {
  storage: ObjectStorage;
  logger: AppLogger;
  /** The database to restore into. Its existing objects are dropped first (--clean). */
  targetUrl: string;
  /** An object key, or `latest`. */
  key: string;
  deployEnv: string;
  pgRestore?: string;
  spawn?: SpawnFn;
}

/** Streams a backup from the bucket into pg_restore. */
export async function runRestore(deps: RestoreDeps): Promise<{ key: string }> {
  let key = deps.key;
  if (key === 'latest') {
    const all = await listBackups(deps.storage, deps.deployEnv);
    const newest = all.at(-1);
    if (!newest) throw new BackupError(`No backups under ${backupPrefix(deps.deployEnv)}`);
    key = newest.key;
  }
  const body: Readable = await deps.storage.getStream(key);
  const conn = libpqConnection(deps.targetUrl);
  const spawn = deps.spawn ?? nodeSpawn;
  const child = spawn(
    deps.pgRestore ?? 'pg_restore',
    [
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      `--dbname=${conn.url}`,
    ],
    { env: pgEnv(conn.password), stdio: ['pipe', 'ignore', 'pipe'] },
  );
  const stdin = child.stdin;
  if (!stdin) throw new BackupError('pg_restore has no input stream');
  body.on('error', (err) => {
    deps.logger.error({ err }, 'Backup download failed');
    child.kill();
  });
  // pg_restore may exit early on an error; that surfaces through its exit code.
  stdin.on('error', () => undefined);
  body.pipe(stdin);
  await exited(child, 'pg_restore');
  deps.logger.info({ key }, 'Database restore finished');
  return { key };
}
