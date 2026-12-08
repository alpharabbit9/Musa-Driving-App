import { errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { UnauthenticatedError } from '../errors/app-error.js';
import { ErrorCode } from '../errors/error-codes.js';

/**
 * Short-lived access tokens (ADR-006): HS256 JWTs carrying only the user id (`sub`) and the
 * session id (`sid`). No roles or personal data, so role and status changes apply on the next
 * request, which always re-reads the session row.
 *
 * `iss` and `aud` are fixed and checked, so a token minted for another purpose (or another
 * system sharing a key by mistake) is rejected.
 */

export const ACCESS_TOKEN_ISSUER = 'musa-api';
export const ACCESS_TOKEN_AUDIENCE = 'musa-app';
const ALGORITHM = 'HS256';

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

const claimsSchema = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
});

export class AccessTokenService {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    private readonly ttlSeconds: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (secret.length < 32) {
      throw new Error('ACCESS_TOKEN_SECRET must be at least 32 characters');
    }
    this.key = new TextEncoder().encode(secret);
  }

  async sign(claims: AccessTokenClaims): Promise<{ token: string; expiresAt: Date }> {
    const issuedAt = Math.floor(this.now().getTime() / 1000);
    const expiresAt = issuedAt + this.ttlSeconds;
    const token = await new SignJWT({ sid: claims.sessionId })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(claims.userId)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .sign(this.key);
    return { token, expiresAt: new Date(expiresAt * 1000) };
  }

  /** Verifies signature, algorithm, issuer, audience and expiry. Throws a 401 AppError. */
  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [ALGORITHM],
        issuer: ACCESS_TOKEN_ISSUER,
        audience: ACCESS_TOKEN_AUDIENCE,
        requiredClaims: ['sub', 'sid', 'iat', 'exp'],
        currentDate: this.now(),
        clockTolerance: 5,
      });
      const claims = claimsSchema.parse(payload);
      return { userId: claims.sub, sessionId: claims.sid };
    } catch (err) {
      if (err instanceof errors.JWTExpired) {
        throw new UnauthenticatedError(
          'Your sign-in has expired. Please refresh and try again.',
          ErrorCode.TOKEN_EXPIRED,
        );
      }
      throw new UnauthenticatedError('Your sign-in is not valid.', ErrorCode.TOKEN_INVALID);
    }
  }
}
