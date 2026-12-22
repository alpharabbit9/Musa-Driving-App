import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
  type WebhookEvent,
} from 'livekit-server-sdk';
import { mapLimit } from '../../shared/async/map-limit.js';

/**
 * LiveKit helpers.
 *
 *   1. Minting a short-lived participant token whose grants the SERVER derives
 *      (REALTIME_ARCHITECTURE §4: never trust client-supplied host flags or room names). Used by
 *      the Phase 9 spike; Phase 10 adds it to the class join.
 *   2. Receiving and verifying LiveKit's signed webhooks (REALTIME_ARCHITECTURE §6). Phase 11
 *      turns them into attendance intervals.
 *   3. Naming a class's room and reading a participant's identity, so a webhook can be traced
 *      back to a class and an account without trusting anything a client sent.
 *   4. Opening and closing class rooms, and asking LiveKit who is in one (the attendance
 *      reconciliation job).
 *   5. Host controls in a live room (Phase 11): muting, changing what someone may publish, and
 *      removing them. Always called by the API after its own checks, never by a phone.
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

// Class tokens (Phase 10) ----------------------------------------------------------------------

/** The participant attribute that names the sign-in behind a ticket. */
export const SESSION_ATTRIBUTE = 'session';

export type ClassRole = 'HOST' | 'STUDENT';

/** What a person may publish in a class. */
export interface PublishCapabilities {
  mic: boolean;
  camera: boolean;
  screenShare: boolean;
}

function sourcesFor(capabilities: PublishCapabilities): TrackSource[] {
  return [
    ...(capabilities.mic ? [TrackSource.MICROPHONE] : []),
    ...(capabilities.camera ? [TrackSource.CAMERA] : []),
    ...(capabilities.screenShare ? [TrackSource.SCREEN_SHARE] : []),
  ];
}

export interface ClassTokenInput {
  /** `user:<id>`, from the signed-in account. */
  identity: string;
  /** Shown to others in the room. */
  name: string;
  /** `meeting-<id>`, from the class. */
  room: string;
  role: ClassRole;
  /** What a student may publish (the class's settings). Hosts may publish everything. */
  capabilities: PublishCapabilities;
  /** Signed link to their profile photo, for others in the room. */
  photoUrl?: string | null;
  /**
   * The sign-in this ticket belongs to. Staff can have two, so the room guard needs to know which
   * one is in the class when an admin signs one of them out. Only an id: it opens nothing.
   */
  sessionId?: string;
  ttlSeconds: number;
}

/**
 * The token for a class room (REALTIME_ARCHITECTURE §4). Everything in it comes from the server:
 *
 * - Everyone may subscribe and send data (meeting-wide chat, A9).
 * - Hosts may publish camera, microphone and screen share.
 * - Students may publish only what the class allows (microphone on by default, camera and
 *   screen share off), and nothing at all when the class allows nothing.
 * - Nobody gets `roomAdmin`: muting and removing people (Phase 11) go through the API, so they
 *   are checked and audited, not done from a phone.
 * - Nobody may change their own name or metadata; the role is a server-set attribute the app
 *   uses for layout only (permissions are enforced by LiveKit from the grants).
 *
 * The token only has to be valid when the phone connects: LiveKit keeps an established
 * connection alive past its expiry. A reconnect after a drop asks the API again.
 */
export async function createClassToken(
  config: LiveKitConfig,
  input: ClassTokenInput,
): Promise<string> {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: input.identity,
    name: input.name,
    ttl: input.ttlSeconds,
    attributes: {
      role: input.role.toLowerCase(),
      ...(input.photoUrl ? { photo: input.photoUrl } : {}),
      ...(input.sessionId ? { [SESSION_ATTRIBUTE]: input.sessionId } : {}),
    },
  });
  const sources =
    input.role === 'HOST'
      ? [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE]
      : sourcesFor(input.capabilities);
  token.addGrant({
    room: input.room,
    roomJoin: true,
    roomAdmin: false,
    canSubscribe: true,
    canPublishData: true,
    canPublish: sources.length > 0,
    canPublishSources: sources,
    canUpdateOwnMetadata: false,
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

// Rooms and identities ------------------------------------------------------------------------

const ROOM_PREFIX = 'meeting-';
const IDENTITY_PREFIX = 'user:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The LiveKit room of a class: derived from its id by the server, never chosen by a client.
 * Phase 10 stores it in `meetings.provider_room_name` when it opens the room; webhooks are
 * matched to a class through that column.
 */
export function roomNameForMeeting(meetingId: string): string {
  return `${ROOM_PREFIX}${meetingId}`;
}

/** A participant's identity is `user:<account id>` (set by the server in the token). */
export function identityForUser(userId: string): string {
  return `${IDENTITY_PREFIX}${userId}`;
}

/** The account id in a participant identity, or null when it isn't one of ours. */
export function userIdFromIdentity(identity: string | undefined | null): string | null {
  if (!identity?.startsWith(IDENTITY_PREFIX)) return null;
  const id = identity.slice(IDENTITY_PREFIX.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}

// Rooms -----------------------------------------------------------------------------------------

export interface RoomParticipant {
  sid: string;
  identity: string;
}

/**
 * Who LiveKit says is connected to a room. `null` means the room doesn't exist (never opened,
 * or already closed). Throws when LiveKit can't be reached: the caller must not treat "no
 * answer" as "nobody there". `close` (when offered) closes a room left open.
 */
export interface RoomStateProvider {
  participants(roomName: string): Promise<RoomParticipant[] | null>;
  close?(roomName: string): Promise<void>;
}

/** Opening and closing class rooms (plan.md Phase 10). */
export interface RoomControl {
  /** Creates the room ahead of the first join, with the class's limits. Safe to repeat. */
  open(roomName: string, options: { maxParticipants: number }): Promise<void>;
  /** Disconnects everyone and closes the room. A room that doesn't exist is fine. */
  close(roomName: string): Promise<void>;
}

export type MediaSource = 'MICROPHONE' | 'CAMERA' | 'SCREEN_SHARE';

/**
 * Host controls in a live room (plan.md Phase 11). Each answers whether the person was in the
 * room; LiveKit not answering throws, so the caller never reports something that didn't happen.
 */
export interface RoomModeration {
  /** Turns off what this person publishes from `source`. They can turn it on again. */
  mute(roomName: string, identity: string, source: MediaSource): Promise<{ inRoom: boolean }>;
  /** Turns off the microphone of everyone in `identities`. Answers how many were on. */
  muteMicrophones(roomName: string, identities: ReadonlySet<string>): Promise<number>;
  /**
   * Changes what each person may publish from now on. Anything on that is no longer allowed is
   * switched off by LiveKit. People who aren't in the room are skipped.
   */
  setCapabilities(
    roomName: string,
    capabilities: ReadonlyMap<string, PublishCapabilities>,
  ): Promise<{ updated: number }>;
  /**
   * Disconnects this person. LiveKit is also asked to refuse room tokens they were given before
   * now, but the open-source server doesn't (checked 2026-12-15): the room guard is what keeps
   * them out.
   */
  remove(roomName: string, identity: string): Promise<{ inRoom: boolean }>;
  /** The sign-in this person is in the room with. Null: not in the room, or not known. */
  sessionInRoom(roomName: string, identity: string): Promise<string | null>;
}

/** Calls in flight at once when one action covers a whole class. */
const MODERATION_CONCURRENCY = 10;

const SCREEN_SOURCES = [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];
const TRACK_SOURCES: Record<MediaSource, readonly TrackSource[]> = {
  MICROPHONE: [TrackSource.MICROPHONE],
  CAMERA: [TrackSource.CAMERA],
  SCREEN_SHARE: SCREEN_SOURCES,
};

/** How long LiveKit keeps an empty room before closing it (people reconnecting, host late). */
const EMPTY_ROOM_SECONDS = 10 * 60;
/** How long a participant who dropped is kept before LiveKit reports them gone. */
const DEPARTURE_SECONDS = 20;

export class LiveKitRooms implements RoomStateProvider, RoomControl, RoomModeration {
  private readonly client: RoomServiceClient;

  constructor(config: LiveKitConfig) {
    // The room service speaks HTTP(S) on the same host as the WebSocket URL.
    this.client = new RoomServiceClient(
      config.url.replace(/^ws/, 'http'),
      config.apiKey,
      config.apiSecret,
    );
  }

  async participants(roomName: string): Promise<RoomParticipant[] | null> {
    const rooms = await this.client.listRooms([roomName]);
    if (!rooms.some((room) => room.name === roomName)) return null;
    const list = await this.client.listParticipants(roomName);
    return list.map((participant) => ({ sid: participant.sid, identity: participant.identity }));
  }

  async open(roomName: string, options: { maxParticipants: number }): Promise<void> {
    await this.client.createRoom({
      name: roomName,
      emptyTimeout: EMPTY_ROOM_SECONDS,
      departureTimeout: DEPARTURE_SECONDS,
      maxParticipants: options.maxParticipants,
    });
  }

  async close(roomName: string): Promise<void> {
    try {
      await this.client.deleteRoom(roomName);
    } catch (err) {
      // Already gone (never opened, emptied and closed by LiveKit): nothing to do.
      if (isRoomGone(err)) return;
      throw err;
    }
  }

  async mute(
    roomName: string,
    identity: string,
    source: MediaSource,
  ): Promise<{ inRoom: boolean }> {
    const person = (await this.list(roomName)).find((p) => p.identity === identity);
    if (!person) return { inRoom: false };
    for (const track of person.tracks) {
      if (track.muted || !TRACK_SOURCES[source].includes(track.source)) continue;
      await this.muteTrack(roomName, identity, track.sid);
    }
    return { inRoom: true };
  }

  async muteMicrophones(roomName: string, identities: ReadonlySet<string>): Promise<number> {
    const on = (await this.list(roomName))
      .filter((person) => identities.has(person.identity))
      .flatMap((person) =>
        person.tracks
          .filter((track) => track.source === TrackSource.MICROPHONE && !track.muted)
          .map((track) => ({ identity: person.identity, sid: track.sid })),
      );
    await mapLimit(on, MODERATION_CONCURRENCY, (track) =>
      this.muteTrack(roomName, track.identity, track.sid),
    );
    return on.length;
  }

  async setCapabilities(
    roomName: string,
    capabilities: ReadonlyMap<string, PublishCapabilities>,
  ): Promise<{ updated: number }> {
    const present = (await this.list(roomName)).filter((p) => capabilities.has(p.identity));
    const results = await mapLimit(present, MODERATION_CONCURRENCY, async (person) => {
      const sources = sourcesFor(capabilities.get(person.identity) as PublishCapabilities);
      try {
        // LiveKit replaces the whole permission set, so everything from the token is repeated.
        await this.client.updateParticipant(roomName, person.identity, {
          permission: {
            canSubscribe: true,
            canPublishData: true,
            canPublish: sources.length > 0,
            canPublishSources: sources,
            canUpdateMetadata: false,
          },
        });
        return true;
      } catch (err) {
        if (isRoomGone(err)) return false; // Left meanwhile; the next join applies it.
        throw err;
      }
    });
    return { updated: results.filter(Boolean).length };
  }

  async remove(roomName: string, identity: string): Promise<{ inRoom: boolean }> {
    try {
      await this.client.removeParticipant(roomName, identity, {
        revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)),
      });
      return { inRoom: true };
    } catch (err) {
      if (isRoomGone(err)) return { inRoom: false };
      throw err;
    }
  }

  async sessionInRoom(roomName: string, identity: string): Promise<string | null> {
    const person = (await this.list(roomName)).find((p) => p.identity === identity);
    return person?.attributes[SESSION_ATTRIBUTE] ?? null;
  }

  /** The people in a room; nobody when the room doesn't exist. */
  private async list(roomName: string) {
    try {
      return await this.client.listParticipants(roomName);
    } catch (err) {
      if (isRoomGone(err)) return [];
      throw err;
    }
  }

  private async muteTrack(roomName: string, identity: string, sid: string): Promise<void> {
    try {
      await this.client.mutePublishedTrack(roomName, identity, sid, true);
    } catch (err) {
      // They left, or turned it off, a moment ago: the result is the same.
      if (!isRoomGone(err)) throw err;
    }
  }
}

/**
 * True when LiveKit says the room doesn't exist. LiveKit Cloud answers
 * 404 / `not_found` with the message "requested room does not exist", so
 * the status and code are checked, not only the wording.
 */
export function isRoomGone(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { status, code, message } = err as { status?: unknown; code?: unknown; message?: unknown };
  if (status === 404 || code === 'not_found') return true;
  return typeof message === 'string' && /not.?found|does not exist|404/i.test(message);
}
