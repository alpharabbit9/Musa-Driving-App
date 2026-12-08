import type { OtpPurpose } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/prisma.js';
import { withTransaction } from '../../infrastructure/database/transaction.js';
import type { AppLogger } from '../../infrastructure/logger/logger.js';
import type { RateLimiter } from '../../infrastructure/rate-limit/rate-limiter.js';
import type { SmsProvider } from '../../infrastructure/sms/sms-provider.js';
import {
  AppError,
  RateLimitedError,
  ServiceUnavailableError,
} from '../../shared/errors/app-error.js';
import { ErrorCode } from '../../shared/errors/error-codes.js';
import { maskPhone, normalizePhone } from '../../shared/phone/phone.js';
import {
  SecurityEventType,
  type SecurityEventWriter,
} from '../../shared/security/security-events.js';
import { generateOtpCode, OTP_LENGTH, otpMessage, type OtpHasher } from './otp-code.js';

/**
 * Sign-in codes by text message (AUTHENTICATION §2–3, ADR-006).
 *
 * `request` never reveals whether an account exists: every valid number gets the same answer
 * and a code. `verify` counts each attempt before checking it, consumes the challenge exactly
 * once, and returns the phone number the code was sent to; what happens next (registration,
 * session, denial) is the SessionService's job.
 */

const PURPOSE: OtpPurpose = 'SIGN_IN';

export interface OtpSettings {
  ttlSeconds: number;
  maxAttempts: number;
  resendCooldownSeconds: number;
  /** Ofcom drama numbers (seed data) are accepted outside production. */
  allowFictionalPhones: boolean;
}

export interface OtpServiceDeps {
  db: Database;
  logger: AppLogger;
  sms: SmsProvider;
  limiter: Pick<RateLimiter, 'enforce'>;
  hasher: OtpHasher;
  securityEvents: Pick<SecurityEventWriter, 'record'>;
  settings: OtpSettings;
  now?: () => Date;
  generateCode?: () => string;
}

export interface OtpRequestInput {
  phone: string;
  ip: string;
}

export interface OtpRequestResult {
  challengeId: string;
  /** The number as the server understood it (E.164), so the app can show where the code went. */
  phoneE164: string;
  codeLength: number;
  expiresAt: Date;
  /** Seconds until another code may be requested for this number. */
  resendAfterSeconds: number;
}

export interface OtpVerifyInput {
  challengeId: string;
  code: string;
  ip: string;
  requestId?: string;
}

export class OtpService {
  private readonly now: () => Date;
  private readonly generateCode: () => string;

  constructor(private readonly deps: OtpServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.generateCode = deps.generateCode ?? generateOtpCode;
  }

  async request(input: OtpRequestInput): Promise<OtpRequestResult> {
    const { db, settings } = this.deps;
    const parsed = normalizePhone(input.phone, { allowFictional: settings.allowFictionalPhones });
    if (!parsed.ok) {
      throw new AppError(
        400,
        ErrorCode.PHONE_INVALID,
        'Enter a valid mobile number. For numbers outside the UK, include the country code.',
      );
    }
    const phoneE164 = parsed.e164;

    // Every request counts, including ones the cooldown turns away (RATE_LIMITING §2).
    await this.deps.limiter.enforce('otp_request', { phone: phoneE164, ip: input.ip });

    const now = this.now();
    const latest = await db.otpChallenge.findFirst({
      where: { phoneE164, purpose: PURPOSE },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (latest) {
      const waitMs =
        latest.createdAt.getTime() + settings.resendCooldownSeconds * 1000 - now.getTime();
      if (waitMs > 0) {
        const seconds = Math.ceil(waitMs / 1000);
        throw new RateLimitedError(
          seconds,
          `Please wait ${seconds} second${seconds === 1 ? '' : 's'} before asking for another code.`,
        );
      }
    }

    const code = this.generateCode();
    const expiresAt = new Date(now.getTime() + settings.ttlSeconds * 1000);
    const challenge = await withTransaction(this.deps, async (tx) => {
      // Only the newest code works: an older one stops working as soon as a new one is sent.
      await tx.otpChallenge.updateMany({
        where: { phoneE164, purpose: PURPOSE, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      return tx.otpChallenge.create({
        data: {
          phoneE164,
          purpose: PURPOSE,
          codeHash: this.deps.hasher.hash(phoneE164, PURPOSE, code),
          expiresAt,
          maxAttempts: settings.maxAttempts,
          createdAt: now,
        },
        select: { id: true },
      });
    });

    try {
      await this.deps.sms.send({ to: phoneE164, body: otpMessage(code, settings.ttlSeconds) });
    } catch (err) {
      // Remove the unsent challenge so the cooldown does not block an immediate retry.
      await db.otpChallenge.deleteMany({ where: { id: challenge.id } });
      this.deps.logger.error(
        { err, provider: this.deps.sms.name, to: maskPhone(phoneE164) },
        'Could not send sign-in code',
      );
      throw new ServiceUnavailableError(
        "We couldn't send your code just now. Please try again in a minute.",
        60,
      );
    }

    return {
      challengeId: challenge.id,
      phoneE164,
      codeLength: OTP_LENGTH,
      expiresAt,
      resendAfterSeconds: settings.resendCooldownSeconds,
    };
  }

  /** Checks the code and consumes the challenge. Returns the number the code was sent to. */
  async verify(input: OtpVerifyInput): Promise<{ phoneE164: string }> {
    const { db } = this.deps;
    const challenge = await db.otpChallenge.findUnique({
      where: { id: input.challengeId },
      select: {
        phoneE164: true,
        codeHash: true,
        expiresAt: true,
        attemptCount: true,
        maxAttempts: true,
        consumedAt: true,
        invalidatedAt: true,
      },
    });

    await this.deps.limiter.enforce('otp_verify', {
      challenge: input.challengeId,
      // An unknown challenge has no phone; key it by the id so it still has its own counter.
      phone: challenge?.phoneE164 ?? `unknown-challenge:${input.challengeId}`,
      ip: input.ip,
    });

    const now = this.now();
    // The purpose is bound into the hash, so a code from another flow can never match.
    if (!challenge) throw otpExpired();
    if (challenge.consumedAt || challenge.expiresAt <= now) throw otpExpired();
    if (challenge.invalidatedAt) {
      throw challenge.attemptCount >= challenge.maxAttempts ? attemptsExceeded() : otpExpired();
    }

    // Count the attempt BEFORE checking it, atomically, so parallel guesses cannot exceed the cap.
    const counted = await db.otpChallenge.updateMany({
      where: {
        id: input.challengeId,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
        attemptCount: { lt: db.otpChallenge.fields.maxAttempts },
      },
      data: { attemptCount: { increment: 1 } },
    });
    if (counted.count === 0) {
      const current = await db.otpChallenge.findUnique({
        where: { id: input.challengeId },
        select: { attemptCount: true, maxAttempts: true },
      });
      throw current && current.attemptCount >= current.maxAttempts
        ? attemptsExceeded()
        : otpExpired();
    }

    if (!this.deps.hasher.matches(challenge.codeHash, challenge.phoneE164, PURPOSE, input.code)) {
      const current = await db.otpChallenge.findUniqueOrThrow({
        where: { id: input.challengeId },
        select: { attemptCount: true, maxAttempts: true },
      });
      const attemptsRemaining = current.maxAttempts - current.attemptCount;
      if (attemptsRemaining > 0) {
        throw new AppError(
          400,
          ErrorCode.OTP_INVALID,
          attemptsRemaining === 1
            ? "That code isn't right. You have 1 try left."
            : `That code isn't right. You have ${attemptsRemaining} tries left.`,
          { attemptsRemaining },
        );
      }
      await this.invalidateAfterTooManyAttempts(input, now);
      throw attemptsExceeded();
    }

    // Single use: only one request can flip consumed_at, even if two arrive with the right code.
    const consumed = await db.otpChallenge.updateMany({
      where: {
        id: input.challengeId,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
    if (consumed.count === 0) throw otpExpired();

    return { phoneE164: challenge.phoneE164 };
  }

  private async invalidateAfterTooManyAttempts(input: OtpVerifyInput, now: Date): Promise<void> {
    const invalidated = await this.deps.db.otpChallenge.updateMany({
      where: { id: input.challengeId, consumedAt: null, invalidatedAt: null },
      data: { invalidatedAt: now },
    });
    if (invalidated.count === 1) {
      await this.deps.securityEvents
        .record(this.deps.db, {
          type: SecurityEventType.OTP_TOO_MANY_ATTEMPTS,
          severity: 'WARNING',
          ip: input.ip,
          ...(input.requestId ? { requestId: input.requestId } : {}),
          metadata: { challengeId: input.challengeId },
        })
        .catch((err: unknown) => {
          this.deps.logger.error({ err }, 'Could not record security event');
        });
    }
  }
}

function otpExpired(): AppError {
  return new AppError(
    400,
    ErrorCode.OTP_EXPIRED,
    'This code is no longer valid. Please ask for a new code.',
  );
}

function attemptsExceeded(): AppError {
  return new AppError(
    400,
    ErrorCode.OTP_ATTEMPTS_EXCEEDED,
    'Too many wrong codes. Please ask for a new code.',
  );
}
