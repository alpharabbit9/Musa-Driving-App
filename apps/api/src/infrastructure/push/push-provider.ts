import { importPKCS8, SignJWT } from 'jose';
import type { AppLogger } from '../logger/logger.js';

/**
 * Push notifications (plan.md Phase 7): Firebase Cloud Messaging for Android and iOS (APNs is
 * reached through FCM). The worker sends; the API never does.
 *
 * Payloads carry a title, a short body, ids and, for a class, its name, group and times. Never a
 * join code, a person's name or photo, a phone number or anything else sensitive: a push passes
 * through Google and Apple and can show on a locked screen.
 */

export interface PushMessage {
  token: string;
  title: string;
  body: string;
  /** String values only (FCM rule). The type, ids and what the app's class card shows. */
  data: Record<string, string>;
  /** Replaces an earlier push with the same key on the device (e.g. one reminder per class). */
  collapseKey?: string;
}

export type PushResult =
  | { ok: true; messageId: string }
  | {
      ok: false;
      /** Short provider code, stored on the delivery row (never the message itself). */
      error: string;
      /** The token is dead (app uninstalled, token rotated): stop using it. */
      invalidToken: boolean;
      /** Worth retrying later (rate limit, provider outage). */
      retryable: boolean;
    };

export interface PushProvider {
  readonly name: 'fcm' | 'log' | 'none';
  send(message: PushMessage): Promise<PushResult>;
}

/** Production until Firebase is configured: every push is skipped, and says why. */
export class UnconfiguredPushProvider implements PushProvider {
  readonly name = 'none';
  send(): Promise<PushResult> {
    return Promise.resolve({
      ok: false,
      error: 'PUSH_NOT_CONFIGURED',
      invalidToken: false,
      retryable: false,
    });
  }
}

/**
 * Development: logs that a push would go out (type and the last characters of the token, not
 * the text) and reports success, so the whole pipeline runs without a Firebase project. The
 * in-app notification list shows the content.
 */
export class LogPushProvider implements PushProvider {
  readonly name = 'log';
  private sequence = 0;
  constructor(private readonly logger: AppLogger) {}

  send(message: PushMessage): Promise<PushResult> {
    this.sequence++;
    this.logger.info(
      { type: message.data['type'], token: `…${message.token.slice(-6)}` },
      'Push delivered to the log (no push provider configured)',
    );
    return Promise.resolve({ ok: true, messageId: `log-${this.sequence.toString()}` });
  }
}

/** The fields of a Firebase service-account key file that sending needs. */
export interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Parses FCM_SERVICE_ACCOUNT_JSON: the key file's JSON, raw or base64-encoded. */
export function parseServiceAccount(raw: string): FcmServiceAccount {
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const parsed = JSON.parse(text) as Partial<FcmServiceAccount>;
  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error('The service account needs project_id, client_email and private_key');
  }
  return {
    project_id: parsed.project_id,
    client_email: parsed.client_email,
    private_key: parsed.private_key,
    ...(parsed.token_uri ? { token_uri: parsed.token_uri } : {}),
  };
}

type Fetch = typeof fetch;

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';

/**
 * FCM HTTP v1 (https://firebase.google.com/docs/cloud-messaging/send/v1-api). Authenticates
 * with a short-lived OAuth token minted from the service account (signed JWT grant), cached
 * until shortly before it expires. No Firebase Admin SDK: two HTTPS calls are all it needs.
 */
export class FcmPushProvider implements PushProvider {
  readonly name = 'fcm';
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly account: FcmServiceAccount,
    private readonly logger: AppLogger,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async send(message: PushMessage): Promise<PushResult> {
    let token: string;
    try {
      token = await this.oauthToken();
    } catch (err) {
      this.logger.error({ err }, 'Could not get an FCM access token');
      return { ok: false, error: 'FCM_AUTH_FAILED', invalidToken: false, retryable: true };
    }

    const res = await this.fetchImpl(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.account.project_id)}/messages:send`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: fcmMessage(message) }),
      },
    );
    if (res.ok) {
      const body = (await res.json()) as { name?: string };
      return { ok: true, messageId: body.name ?? 'unknown' };
    }
    if (res.status === 401) this.accessToken = null;
    const errorCode = await fcmErrorCode(res);
    return {
      ok: false,
      error: errorCode,
      // UNREGISTERED: the app was removed or the token rotated. INVALID_ARGUMENT on a send to a
      // single token almost always means a malformed or foreign token.
      invalidToken: errorCode === 'UNREGISTERED' || errorCode === 'INVALID_ARGUMENT',
      retryable: res.status === 429 || res.status >= 500 || res.status === 401,
    };
  }

  private async oauthToken(): Promise<string> {
    const nowMs = this.now();
    if (this.accessToken && this.accessToken.expiresAt - 60_000 > nowMs) {
      return this.accessToken.value;
    }
    const tokenUri = this.account.token_uri ?? DEFAULT_TOKEN_URI;
    const key = await importPKCS8(this.account.private_key, 'RS256');
    const issuedAt = Math.floor(nowMs / 1000);
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.account.client_email)
      .setSubject(this.account.client_email)
      .setAudience(tokenUri)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + 3600)
      .sign(key);

    const res = await this.fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (!res.ok) throw new Error(`Token endpoint answered ${res.status.toString()}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.accessToken = { value: body.access_token, expiresAt: nowMs + body.expires_in * 1000 };
    return body.access_token;
  }
}

/**
 * Android gets data only, no `notification` block: with one, Android draws a plain text
 * notification itself and the app has no say. With data, the app draws its own (the class card
 * with a timer and a Join button, ClassNotifications.kt), also while it is closed. iOS draws
 * from `aps.alert`.
 */
function fcmMessage(message: PushMessage) {
  return {
    token: message.token,
    data: { ...message.data, title: message.title, body: message.body },
    android: {
      priority: 'HIGH',
      ...(message.collapseKey ? { collapse_key: message.collapseKey } : {}),
    },
    apns: {
      headers: {
        'apns-priority': '10',
        ...(message.collapseKey ? { 'apns-collapse-id': message.collapseKey.slice(0, 64) } : {}),
      },
      payload: {
        aps: { alert: { title: message.title, body: message.body }, sound: 'default' },
      },
    },
  };
}

async function fcmErrorCode(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as {
      error?: { status?: string; details?: { errorCode?: string }[] };
    };
    const detail = body.error?.details?.find((d) => d.errorCode)?.errorCode;
    return (detail ?? body.error?.status ?? `HTTP_${res.status.toString()}`).slice(0, 100);
  } catch {
    return `HTTP_${res.status.toString()}`;
  }
}

export const PUSH_PROVIDERS = ['fcm', 'log', 'none'] as const;
export type PushProviderName = (typeof PUSH_PROVIDERS)[number];

export function createPushProvider(
  env: { PUSH_PROVIDER: PushProviderName; FCM_SERVICE_ACCOUNT_JSON?: string | undefined },
  logger: AppLogger,
): PushProvider {
  if (env.PUSH_PROVIDER === 'fcm' && env.FCM_SERVICE_ACCOUNT_JSON) {
    return new FcmPushProvider(parseServiceAccount(env.FCM_SERVICE_ACCOUNT_JSON), logger);
  }
  if (env.PUSH_PROVIDER === 'log') return new LogPushProvider(logger);
  return new UnconfiguredPushProvider();
}
