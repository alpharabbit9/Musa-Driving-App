import { AccessToken, TrackSource, WebhookReceiver, type WebhookEvent } from 'livekit-server-sdk';

/**
 * LiveKit helpers for the Phase 9 feasibility spike (plan.md Phase 9).
 *
 * The spike proves two server-side pieces that Phases 10 and 11 build on:
 *   1. minting a short-lived participant token whose grants the SERVER derives
 *      (REALTIME_ARCHITECTURE §4: never trust client-supplied host flags or room names);
 *   2. receiving and verifying LiveKit's signed webhooks (REALTIME_ARCHITECTURE §6).
 *
 * Nothing here is wired into meeting joins yet. Phase 10 adds token issuance on top of the
 * Phase 6 eligibility checks.
 */

export interface LiveKitConfig {
  /** WebSocket URL phones connect to (ws://<host>:7880 locally, wss://… on LiveKit Cloud). */
  url: string;
  apiKey: string;
  apiSecret: string;
}

/** What a spike participant may do. Derived from the signed-in user's roles, never the client. */
export type SpikeRole = 'host' | 'student';

export interface SpikeTokenInput {
  identity: string;
  room: string;
  role: SpikeRole;
  /** Token lifetime in seconds. */
  ttlSeconds: number;
}

/**
 * Creates the participant token.
 *
 * - Everyone may subscribe and use the data channel (chat later).
 * - Hosts may publish camera, microphone and screen share.
 * - Students may publish camera and microphone only (screen share is a host capability,
 *   plan.md Phase 10: "screen share (host)").
 */
export async function createSpikeToken(
  config: LiveKitConfig,
  input: SpikeTokenInput,
): Promise<string> {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: input.identity,
    ttl: input.ttlSeconds,
  });
  token.addGrant({
    room: input.room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: true,
    canPublishData: true,
    canPublishSources:
      input.role === 'host'
        ? [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE]
        : [TrackSource.CAMERA, TrackSource.MICROPHONE],
  });
  return token.toJwt();
}

export type WebhookRejection = 'missing_signature' | 'bad_signature' | 'stale' | 'malformed';

export class WebhookRejectedError extends Error {
  constructor(public readonly reason: WebhookRejection) {
    super(`LiveKit webhook rejected: ${reason}`);
    this.name = 'WebhookRejectedError';
  }
}

/**
 * Verifies a webhook against the raw request body and the `Authorization` header (a JWT signed
 * with the API secret that carries the body's SHA-256), then checks the event is recent so a
 * captured request can't be replayed later. The caller handles duplicates by event id.
 */
export class LiveKitWebhookVerifier {
  private readonly receiver: WebhookReceiver;

  constructor(
    config: Pick<LiveKitConfig, 'apiKey' | 'apiSecret'>,
    private readonly options: { maxAgeSeconds: number; now: () => Date },
  ) {
    this.receiver = new WebhookReceiver(config.apiKey, config.apiSecret);
  }

  async verify(rawBody: string, authorization: string | undefined): Promise<WebhookEvent> {
    if (!authorization) throw new WebhookRejectedError('missing_signature');
    let event: WebhookEvent;
    try {
      event = await this.receiver.receive(rawBody, authorization);
    } catch (err) {
      // The SDK throws for a bad signature, a body that doesn't match the signed hash and a
      // body that isn't JSON. Treat the first two the same: the sender can't be trusted.
      const message = err instanceof Error ? err.message : '';
      throw new WebhookRejectedError(
        /json|parse|unexpected/i.test(message) ? 'malformed' : 'bad_signature',
      );
    }
    const createdAt = Number(event.createdAt);
    if (!Number.isFinite(createdAt) || createdAt <= 0) throw new WebhookRejectedError('malformed');
    const ageSeconds = Math.abs(this.options.now().getTime() / 1000 - createdAt);
    if (ageSeconds > this.options.maxAgeSeconds) throw new WebhookRejectedError('stale');
    return event;
  }
}

/** A webhook event reduced to what the spike shows: no names, no metadata. */
export interface WebhookSummary {
  id: string;
  event: string;
  room: string | null;
  participant: string | null;
  trackSource: string | null;
  receivedAt: string;
}

export function summariseWebhook(event: WebhookEvent, receivedAt: Date): WebhookSummary {
  return {
    id: event.id,
    event: event.event,
    room: event.room?.name ?? null,
    participant: event.participant?.identity ?? null,
    trackSource: event.track ? String(event.track.source) : null,
    receivedAt: receivedAt.toISOString(),
  };
}

/**
 * Remembers the last few verified events and the ids seen, so duplicates are dropped. In
 * memory on purpose: this is the spike. Phase 11 persists receipts in PostgreSQL.
 */
export class WebhookInbox {
  private readonly seen = new Set<string>();
  private readonly recent: WebhookSummary[] = [];

  constructor(private readonly capacity = 200) {}

  /** Returns false when the event id was already recorded. */
  record(summary: WebhookSummary): boolean {
    if (this.seen.has(summary.id)) return false;
    this.seen.add(summary.id);
    this.recent.unshift(summary);
    if (this.recent.length > this.capacity) {
      const dropped = this.recent.pop();
      if (dropped) this.seen.delete(dropped.id);
    }
    return true;
  }

  list(): readonly WebhookSummary[] {
    return this.recent;
  }
}
