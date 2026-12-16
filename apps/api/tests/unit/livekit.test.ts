import { createHash } from 'node:crypto';
import { AccessToken, TokenVerifier } from 'livekit-server-sdk';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import {
  createSpikeToken,
  LiveKitWebhookVerifier,
  WebhookRejectedError,
  isRoomGone,
} from '../../src/infrastructure/livekit/livekit.js';

/** plan.md Phase 9: server-derived grants and signed-webhook verification. */

const config = {
  url: 'ws://localhost:7880',
  apiKey: 'devkey',
  apiSecret: 'test_only_livekit_secret_0123456789ab',
};
const NOW = new Date('2026-12-10T12:00:00.000Z');

async function decode(token: string) {
  return new TokenVerifier(config.apiKey, config.apiSecret).verify(token);
}

/** Signs a webhook the way LiveKit does: a JWT carrying the SHA-256 of the exact body. */
async function signedWebhook(
  body: object,
  options: { secret?: string; bodyForHash?: string } = {},
) {
  const raw = JSON.stringify(body);
  const jwt = new AccessToken(config.apiKey, options.secret ?? config.apiSecret);
  jwt.sha256 = createHash('sha256')
    .update(options.bodyForHash ?? raw)
    .digest('base64');
  return { raw, authorization: await jwt.toJwt() };
}

const event = (overrides: object = {}) => ({
  event: 'participant_joined',
  id: 'EV_1',
  createdAt: Math.floor(NOW.getTime() / 1000),
  room: { name: 'musa-spike', sid: 'RM_1' },
  participant: { identity: 'user:abc', sid: 'PA_1' },
  ...overrides,
});

describe('spike token', () => {
  it('gives students camera and microphone only, and no room admin rights', async () => {
    const claims = await decode(
      await createSpikeToken(config, {
        identity: 'user:1',
        room: 'musa-spike',
        role: 'student',
        ttlSeconds: 600,
      }),
    );
    expect(claims.sub).toBe('user:1');
    expect(claims.video?.room).toBe('musa-spike');
    expect(claims.video?.roomJoin).toBe(true);
    expect(claims.video?.canPublishSources).toEqual(['camera', 'microphone']);
    expect(claims.video?.roomAdmin).toBeUndefined();
    expect(claims.video?.roomCreate).toBeUndefined();
  });

  it('adds screen share for hosts, still without room admin rights', async () => {
    const claims = await decode(
      await createSpikeToken(config, {
        identity: 'user:2',
        room: 'musa-spike',
        role: 'host',
        ttlSeconds: 600,
      }),
    );
    expect(claims.video?.canPublishSources).toEqual(['camera', 'microphone', 'screen_share']);
    expect(claims.video?.roomAdmin).toBeUndefined();
  });

  it('expires after the requested lifetime', async () => {
    const claims = await decode(
      await createSpikeToken(config, {
        identity: 'user:3',
        room: 'r',
        role: 'student',
        ttlSeconds: 600,
      }),
    );
    expect((claims.exp ?? 0) - (claims.nbf ?? 0)).toBe(600);
  });
});

describe('webhook verification', () => {
  const verifier = new LiveKitWebhookVerifier(config, { maxAgeSeconds: 300, now: () => NOW });

  it('accepts a correctly signed, recent event', async () => {
    const { raw, authorization } = await signedWebhook(event());
    const parsed = await verifier.verify(raw, authorization);
    expect(parsed.event).toBe('participant_joined');
    expect(parsed.participant?.identity).toBe('user:abc');
  });

  it('rejects a missing signature', async () => {
    const { raw } = await signedWebhook(event());
    await expect(verifier.verify(raw, undefined)).rejects.toMatchObject({
      reason: 'missing_signature',
    });
  });

  it('rejects a signature made with another secret', async () => {
    const { raw, authorization } = await signedWebhook(event(), {
      secret: 'a_completely_different_secret_value_123',
    });
    await expect(verifier.verify(raw, authorization)).rejects.toMatchObject({
      reason: 'bad_signature',
    });
  });

  it('rejects a body that was changed after signing', async () => {
    const signed = await signedWebhook(event());
    const tampered = JSON.stringify(event({ participant: { identity: 'user:evil', sid: 'PA_9' } }));
    await expect(verifier.verify(tampered, signed.authorization)).rejects.toBeInstanceOf(
      WebhookRejectedError,
    );
  });

  it('rejects an old event, so a captured request cannot be replayed later', async () => {
    const { raw, authorization } = await signedWebhook(
      event({ createdAt: Math.floor(NOW.getTime() / 1000) - 3600 }),
    );
    await expect(verifier.verify(raw, authorization)).rejects.toMatchObject({ reason: 'stale' });
  });

  it('rejects an event dated in the future', async () => {
    const { raw, authorization } = await signedWebhook(
      event({ createdAt: Math.floor(NOW.getTime() / 1000) + 3600 }),
    );
    await expect(verifier.verify(raw, authorization)).rejects.toMatchObject({ reason: 'stale' });
  });
});

describe('LiveKit environment rules', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
    REDIS_URL: 'redis://localhost:6379',
    ACCESS_TOKEN_SECRET: 'x'.repeat(32),
    IDENTIFIER_HASH_SECRET: 'y'.repeat(32),
    REFRESH_TOKEN_HASH_SECRET: 'z'.repeat(32),
    OTP_HASH_SECRET: 'o'.repeat(32),
    JOIN_CODE_HASH_SECRET: 'j'.repeat(32),
  };

  it('is off by default and needs nothing', () => {
    expect(loadEnv(base).LIVEKIT_SPIKE_ENABLED).toBe(false);
  });

  it('needs the URL, key and secret when the spike is on', () => {
    expect(() => loadEnv({ ...base, LIVEKIT_SPIKE_ENABLED: 'true' })).toThrow(/LIVEKIT_URL/);
  });

  it('accepts a complete local configuration', () => {
    const env = loadEnv({
      ...base,
      LIVEKIT_SPIKE_ENABLED: 'true',
      LIVEKIT_URL: 'ws://localhost:7880',
      LIVEKIT_API_KEY: 'devkey',
      LIVEKIT_API_SECRET: 'musa_local_only_livekit_secret_0123456789',
    });
    expect(env.LIVEKIT_SPIKE_ENABLED).toBe(true);
  });

  it('refuses the spike in production', () => {
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        DEPLOY_ENV: 'production',
        ACCESS_TOKEN_SECRET: 'a'.repeat(32),
        IDENTIFIER_HASH_SECRET: 'b'.repeat(32),
        REFRESH_TOKEN_HASH_SECRET: 'c'.repeat(32),
        OTP_HASH_SECRET: 'd'.repeat(32),
        JOIN_CODE_HASH_SECRET: 'e'.repeat(32),
        LIVEKIT_SPIKE_ENABLED: 'true',
        LIVEKIT_URL: 'wss://example.livekit.cloud',
        LIVEKIT_API_KEY: 'APIkey',
        LIVEKIT_API_SECRET: 'a_long_enough_secret_value_1234',
      }),
    ).toThrow(/not allowed in production/);
  });
});

describe('room close', () => {
  it('treats LiveKit Cloud’s “room does not exist” answer as already closed', () => {
    // As LiveKit Cloud's TwirpError arrives (checked against a real project).
    const cloud = Object.assign(new Error('requested room does not exist'), {
      status: 404,
      code: 'not_found',
    });
    expect(isRoomGone(cloud)).toBe(true);
    expect(isRoomGone({ code: 'not_found' })).toBe(true);
    expect(isRoomGone(new Error('twirp error: not found'))).toBe(true);
  });

  it('keeps every other failure', () => {
    expect(isRoomGone(new Error('connect ECONNREFUSED'))).toBe(false);
    expect(isRoomGone({ status: 401, code: 'unauthenticated' })).toBe(false);
    expect(isRoomGone(null)).toBe(false);
    expect(isRoomGone('not found')).toBe(false);
  });
});
