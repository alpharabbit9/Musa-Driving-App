import type { AccountStatus, RoleName, SessionScope } from '../../generated/prisma/client.js';

/**
 * Who is making the request, loaded fresh from PostgreSQL on every request by `authenticate`
 * (ADR-006). Never built from client input.
 */
export interface AuthContext {
  userId: string;
  sessionId: string;
  sessionScope: SessionScope;
  status: AccountStatus;
  roles: readonly RoleName[];
}

// Express's documented extension point for request properties.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by `authenticate`. Read it through `requireAuth(req)`. */
      auth?: AuthContext;
    }
  }
}
