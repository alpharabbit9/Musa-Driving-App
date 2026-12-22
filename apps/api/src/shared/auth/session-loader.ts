import type {
  AccountStatus,
  RoleName,
  SessionClient,
  SessionRevocationReason,
  SessionScope,
} from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';

/** The session and account facts `authenticate` needs, in one read. */
export interface LoadedSession {
  id: string;
  userId: string;
  scope: SessionScope;
  /** Where they signed in: the app or the website. */
  client: SessionClient;
  expiresAt: Date;
  revokedAt: Date | null;
  revocationReason: SessionRevocationReason | null;
  user: { status: AccountStatus; roles: RoleName[] };
}

export interface SessionLoader {
  load(sessionId: string): Promise<LoadedSession | null>;
}

/**
 * One indexed primary-key read per authenticated request (ADR-006 "Negative"). If Neon usage
 * requires it later, a short-lived Redis cache can wrap this, invalidated on revocation.
 */
export class PrismaSessionLoader implements SessionLoader {
  constructor(private readonly db: Database) {}

  async load(sessionId: string): Promise<LoadedSession | null> {
    const row = await this.db.session.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        scope: true,
        client: true,
        expiresAt: true,
        revokedAt: true,
        revocationReason: true,
        user: {
          select: { status: true, roles: { select: { role: { select: { name: true } } } } },
        },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      userId: row.userId,
      scope: row.scope,
      client: row.client,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      revocationReason: row.revocationReason,
      user: { status: row.user.status, roles: row.user.roles.map((entry) => entry.role.name) },
    };
  }
}
