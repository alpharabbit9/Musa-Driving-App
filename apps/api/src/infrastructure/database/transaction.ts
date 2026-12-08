import { Prisma } from '../../generated/prisma/client.js';
import type { AppLogger } from '../logger/logger.js';
import type { Database } from './prisma.js';

/** The client handed to code running inside a transaction. */
export type Tx = Prisma.TransactionClient;

/** Either the root client or a transaction client: for code that works in both. */
export type DbClient = Database | Tx;

export interface TransactionContext {
  /**
   * Runs `hook` after the transaction commits, and never if it rolls back. Used for side
   * effects that must not happen for a change that did not persist, such as the outbox fast
   * path (plan.md §3). Hook failures are logged, not thrown: the commit already happened and
   * anything a hook would have done is recovered by its own retry path (the outbox sweep).
   */
  afterCommit(hook: () => Promise<unknown> | undefined): void;
}

export interface TransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  /** Max time the transaction may run. Default 10 s. */
  timeoutMs?: number;
  /** Max time to wait for a pooled connection. Default 5 s. */
  maxWaitMs?: number;
  /**
   * Retries after a serialization failure or deadlock (Prisma P2034). Defaults to 2 for
   * Serializable, 0 otherwise. Only safe because the callback is re-run from scratch.
   */
  retries?: number;
}

export interface TransactionDeps {
  db: Database;
  logger: AppLogger;
}

/**
 * Runs `fn` in one database transaction (DATABASE_DESIGN §5). Everything written through `tx`
 * commits or rolls back together, including audit rows and outbox events.
 */
export async function withTransaction<T>(
  deps: TransactionDeps,
  fn: (tx: Tx, ctx: TransactionContext) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const isolationLevel = options.isolationLevel;
  const maxRetries =
    options.retries ?? (isolationLevel === Prisma.TransactionIsolationLevel.Serializable ? 2 : 0);

  for (let attempt = 0; ; attempt++) {
    const hooks: (() => Promise<unknown> | undefined)[] = [];
    try {
      const result = await deps.db.$transaction(
        (tx) => fn(tx, { afterCommit: (hook) => hooks.push(hook) }),
        {
          ...(isolationLevel ? { isolationLevel } : {}),
          timeout: options.timeoutMs ?? 10_000,
          maxWait: options.maxWaitMs ?? 5_000,
        },
      );
      await runAfterCommitHooks(hooks, deps.logger);
      return result;
    } catch (err) {
      if (attempt < maxRetries && isPrismaError(err, 'P2034')) {
        deps.logger.debug({ attempt: attempt + 1 }, 'Retrying transaction after write conflict');
        continue;
      }
      throw err;
    }
  }
}

async function runAfterCommitHooks(
  hooks: (() => Promise<unknown> | undefined)[],
  logger: AppLogger,
): Promise<void> {
  for (const hook of hooks) {
    try {
      await hook();
    } catch (err) {
      logger.error({ err }, 'After-commit hook failed; its retry path will recover it');
    }
  }
}

function isPrismaError(err: unknown, code: string): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

/**
 * True when `err` is a unique-constraint violation, optionally of one named index, e.g.
 * `isUniqueViolation(err, 'sessions_one_active_per_user_uq')` for ACTIVE_SESSION_EXISTS.
 * Index names are set explicitly in schema.prisma so they are stable.
 */
export function isUniqueViolation(err: unknown, indexName?: string): boolean {
  if (!isPrismaError(err, 'P2002')) return false;
  if (indexName === undefined) return true;
  // With driver adapters the violated index is reported inside `meta`; its exact shape is
  // not part of Prisma's public types, so search it rather than depend on one layout.
  return JSON.stringify(err.meta ?? {}).includes(`"${indexName}"`);
}
