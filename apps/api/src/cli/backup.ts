/**
 * Database backups by hand (plan.md Phase 8). The worker runs `run` nightly by itself.
 *
 *   node dist/cli/backup.js run
 *   node dist/cli/backup.js list
 *   RESTORE_DATABASE_URL=postgres://… node dist/cli/backup.js restore --key latest
 *
 * Locally: pnpm backup run | list | restore … (reads apps/api/.env).
 *
 * `restore` replaces everything in RESTORE_DATABASE_URL with the backup. It refuses to restore
 * into the database the app itself uses unless --overwrite-live is given, and then only after
 * a typed confirmation is passed as --confirm <database name>. Rehearse into a fresh Neon
 * branch or a local Postgres instead (docs/DEPLOYMENT.md "Restore test").
 */
import { parseArgs } from 'node:util';
import pg from 'pg';
import { EnvValidationError, loadEnv } from '../config/env.js';
import { createLogger } from '../infrastructure/logger/logger.js';
import { createBucketStorage } from '../infrastructure/storage/storage-factory.js';
import { libpqConnection, listBackups, runBackup, runRestore } from '../jobs/backup.js';

const USAGE = `Usage:
  backup run                       Take a backup now
  backup list                      List backups for this DEPLOY_ENV
  backup restore --key <key|latest> [--from-env staging|production]
                                   Restore into RESTORE_DATABASE_URL

Restoring into the app's own database also needs --overwrite-live --confirm <database name>.`;

function sameDatabase(a: string, b: string): boolean {
  const x = new URL(libpqConnection(a).url);
  const y = new URL(libpqConnection(b).url);
  // Neon's pooled host differs from the direct one only by "-pooler".
  const host = (u: URL) => u.hostname.replace('-pooler.', '.');
  return host(x) === host(y) && x.port === y.port && x.pathname === y.pathname;
}

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      key: { type: 'string' },
      'from-env': { type: 'string' },
      'overwrite-live': { type: 'boolean', default: false },
      confirm: { type: 'string' },
    },
  });
  const command = positionals[0];
  const env = loadEnv();
  const logger = createLogger(env, { process: 'backup-cli' });
  const storage = createBucketStorage(env, 'backups');
  if (storage.name === 'none') {
    console.error('No backups bucket: set STORAGE_PROVIDER=s3, S3_* and S3_BACKUPS_BUCKET.');
    return 1;
  }
  const now = () => new Date();

  switch (command) {
    case 'run': {
      const result = await runBackup({
        databaseUrl: env.DIRECT_URL ?? env.DATABASE_URL,
        storage,
        logger,
        now,
        deployEnv: env.DEPLOY_ENV,
        retentionDays: env.BACKUP_RETENTION_DAYS,
      });
      console.log(`Backup written: ${result.key} (${result.sizeBytes.toString()} bytes)`);
      return 0;
    }
    case 'list': {
      const all = await listBackups(storage, values['from-env'] ?? env.DEPLOY_ENV);
      for (const b of all) {
        console.log(
          `${b.lastModified.toISOString()}  ${b.sizeBytes.toString().padStart(12)}  ${b.key}`,
        );
      }
      if (all.length === 0) console.log('No backups yet.');
      return 0;
    }
    case 'restore': {
      const target = process.env['RESTORE_DATABASE_URL'];
      if (!target || !values.key) {
        console.error('Set RESTORE_DATABASE_URL and pass --key <key|latest>.\n\n' + USAGE);
        return 2;
      }
      const live = [env.DATABASE_URL, env.DIRECT_URL].filter((u): u is string => Boolean(u));
      if (live.some((u) => sameDatabase(u, target))) {
        const dbName = new URL(target).pathname.slice(1);
        if (!values['overwrite-live'] || values.confirm !== dbName) {
          console.error(
            'RESTORE_DATABASE_URL is the database this app uses. Restore into a new Neon branch ' +
              `instead, or pass --overwrite-live --confirm ${dbName} if you really mean it.`,
          );
          return 2;
        }
      }
      const { key } = await runRestore({
        storage,
        logger,
        targetUrl: target,
        key: values.key,
        deployEnv: values['from-env'] ?? env.DEPLOY_ENV,
      });
      await verifyRestore(target);
      console.log(`Restored ${key}.`);
      return 0;
    }
    default:
      console.error(USAGE);
      return 2;
  }
}

/** Proves the restored database is usable: migrations present and core tables readable. */
async function verifyRestore(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const migrations = await client.query<{ name: string; count: string }>(
      `SELECT max(migration_name) AS name, count(*)::text AS count
         FROM _prisma_migrations WHERE finished_at IS NOT NULL`,
    );
    const users = await client.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM users',
    );
    const audit = await client.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_logs',
    );
    console.log(
      `Check: ${migrations.rows[0]?.count ?? '0'} migrations (latest ${migrations.rows[0]?.name ?? 'none'}), ` +
        `${users.rows[0]?.count ?? '0'} users, ${audit.rows[0]?.count ?? '0'} audit rows.`,
    );
  } finally {
    await client.end();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    if (err instanceof EnvValidationError) console.error(err.message);
    else console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
