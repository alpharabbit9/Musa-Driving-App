import { z } from 'zod';
import { personNameSchema } from '../users/users.service.js';
import { OTP_PATTERN } from './otp-code.js';

/**
 * Request and response shapes for /auth. The same schemas validate requests and generate the
 * OpenAPI contract (auth.openapi.ts), so the two cannot drift.
 */

export const isoDateTime = z.iso.datetime().meta({ example: '2026-12-08T10:15:00.000Z' });

export const AccountStatusSchema = z
  .enum(['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED', 'DEACTIVATED'])
  .meta({ id: 'AccountStatus' });

export const RoleSchema = z.enum(['STUDENT', 'INSTRUCTOR', 'ADMIN']).meta({ id: 'Role' });

export const SessionScopeSchema = z.enum(['FULL', 'STATUS_ONLY']).meta({
  id: 'SessionScope',
  description:
    'FULL: an active account. STATUS_ONLY: an account waiting for approval; it can read its ' +
    'registration status and sign out, nothing else.',
});

// Requests ----------------------------------------------------------------------------------

export const otpRequestBody = z
  .strictObject({
    phone: z.string().min(1).max(32).meta({
      description: 'Any common format. UK numbers can omit +44; others need their country code.',
      example: '07700 900123',
    }),
  })
  .meta({ id: 'OtpRequest' });

export const deviceSchema = z
  .strictObject({
    platform: z.enum(['ANDROID', 'IOS', 'WEB']),
    model: z.string().trim().max(100).optional().meta({ example: 'Pixel 8' }),
    osVersion: z.string().trim().max(50).optional().meta({ example: 'Android 15' }),
    appVersion: z.string().trim().max(50).optional().meta({ example: '0.1.0+1' }),
  })
  .meta({
    id: 'DeviceInfo',
    description: 'Shown to admins in the session list. Minimal by design.',
  });

export const otpVerifyBody = z
  .strictObject({
    challengeId: z.uuid(),
    code: z.string().regex(OTP_PATTERN, 'Enter the 6-digit code.').meta({ example: '123456' }),
    device: deviceSchema,
  })
  .meta({ id: 'OtpVerifyRequest' });

export const webVerifyBody = z
  .strictObject({
    challengeId: z.uuid(),
    code: z.string().regex(OTP_PATTERN, 'Enter the 6-digit code.').meta({ example: '123456' }),
    browser: z.string().trim().max(100).optional().meta({ example: 'Chrome' }),
    system: z.string().trim().max(50).optional().meta({ example: 'Windows' }),
  })
  .meta({ id: 'WebVerifyRequest' });

export const refreshBody = z
  .strictObject({
    // Loose on purpose: a malformed token is answered like an unknown one (401), not 400.
    refreshToken: z.string().min(1).max(200),
  })
  .meta({ id: 'RefreshRequest' });

export const registrationUpdateBody = z
  .strictObject({ name: personNameSchema.meta({ example: 'Amelia Clarke' }) })
  .meta({ id: 'RegistrationUpdate' });

// Responses ---------------------------------------------------------------------------------

export const OtpChallengeSchema = z
  .object({
    challengeId: z.uuid(),
    phoneE164: z.string().meta({ example: '+447700900123' }),
    codeLength: z.number().int().meta({ example: 6 }),
    expiresAt: isoDateTime,
    resendAfterSeconds: z.number().int().meta({ example: 60 }),
  })
  .meta({
    id: 'OtpChallenge',
    description:
      'The same answer whether or not an account exists for the number (AUTHENTICATION §3).',
  });

export const TokensSchema = z
  .object({
    tokenType: z.literal('Bearer'),
    accessToken: z.string().meta({ description: 'JWT. Send as `Authorization: Bearer …`.' }),
    accessTokenExpiresAt: isoDateTime,
    refreshToken: z.string().meta({
      description: 'Opaque. Store in secure storage; it changes on every refresh.',
    }),
    refreshTokenExpiresAt: isoDateTime,
  })
  .meta({ id: 'Tokens' });

export const MeSchema = z
  .object({
    user: z.object({
      id: z.uuid(),
      name: z.string().nullable(),
      phoneE164: z.string(),
      status: AccountStatusSchema,
      roles: z.array(RoleSchema),
      createdAt: isoDateTime,
    }),
    session: z.object({ id: z.uuid(), scope: SessionScopeSchema, expiresAt: isoDateTime }),
  })
  .meta({ id: 'Me' });

export const SignInSchema = z
  .object({
    newAccount: z.boolean().meta({ description: 'True when this sign-in registered the number.' }),
    tokens: TokensSchema,
    me: MeSchema,
  })
  .meta({ id: 'SignIn' });

const webAccess = {
  accessToken: z.string().meta({ description: 'JWT. Keep it in page memory only.' }),
  accessTokenExpiresAt: isoDateTime,
  me: MeSchema,
};

export const WebSessionSchema = z.object(webAccess).meta({ id: 'WebSession' });

export const WebSignInSchema = z
  .object({
    newAccount: z.boolean().meta({ description: 'True when this sign-in registered the number.' }),
    ...webAccess,
  })
  .meta({ id: 'WebSignIn' });

export const RegistrationStatusSchema = z
  .object({
    status: AccountStatusSchema,
    name: z.string().nullable().meta({ description: 'Null until the applicant gives it.' }),
    submittedAt: isoDateTime,
    reason: z.string().nullable().meta({
      description: "The admin's reason for a rejection, suspension or deactivation.",
    }),
  })
  .meta({ id: 'RegistrationStatus' });

export const ProfileSchema = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    phoneE164: z.string(),
    status: AccountStatusSchema,
    roles: z.array(RoleSchema),
    createdAt: isoDateTime,
    approvedAt: isoDateTime.nullable(),
    photoUrl: z.url().nullable().meta({
      description: 'Signed URL for the profile photo, valid for an hour. Null without one.',
    }),
  })
  .meta({ id: 'Profile' });

export const profileUpdateBody = z
  .strictObject({ name: personNameSchema.optional() })
  .meta({ id: 'ProfileUpdate', description: 'Only the fields a person may change themselves.' });
