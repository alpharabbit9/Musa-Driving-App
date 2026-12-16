import {
  ConnectionQuality,
  createLocalAudioTrack,
  createLocalVideoTrack,
  DisconnectReason,
  type LocalAudioTrack,
  type LocalVideoTrack,
  Room,
  RoomEvent,
  ScreenSharePresets,
  Track,
  TrackEvent,
  VideoPresets,
} from 'livekit-client';
import { type Api, Failure, type JoinEligibility, type MeetingDetail } from '@/lib/api';
import { CHAT_MAX, CHAT_TOPIC, type ChatMessage, decodeChat, encodeChat } from './chat';
import { describeHostActs, HostActWatch } from './host-acts';
import { type Person, readPerson } from './people';

export type Phase =
  /** Checking camera and microphone before going in. */
  | 'pre-join'
  /** Allowed in, but the host hasn't started the class. */
  | 'waiting'
  | 'connecting'
  | 'live'
  /** The connection dropped for good; joining again with a new ticket. */
  | 'rejoining'
  /** Out of the room: `exit` says why. */
  | 'closed'
  /** Couldn't get in: `problem` says why. */
  | 'failed';

export type Exit = 'left' | 'ended' | 'removed' | 'other-device';

/** Camera or microphone access, as the browser reports it. `busy`: there, but it won't open. */
export type DeviceAccess = 'unknown' | 'allowed' | 'blocked' | 'missing' | 'busy';

/** Everything the screen draws, replaced whole on every change. */
export interface RoomView {
  phase: Phase;
  exit: Exit | null;
  problem: string | null;
  notice: { id: number; text: string } | null;
  wantMic: boolean;
  wantCamera: boolean;
  micAccess: DeviceAccess;
  cameraAccess: DeviceAccess;
  previewCamera: LocalVideoTrack | null;
  people: Person[];
  reconnecting: boolean;
  weakConnection: boolean;
  /** The browser wants a click before it plays sound. */
  soundBlocked: boolean;
  busy: boolean;
  micOn: boolean;
  cameraOn: boolean;
  sharing: boolean;
  canMic: boolean;
  canCamera: boolean;
  canShare: boolean;
  messages: ChatMessage[];
  unread: number;
  locked: boolean;
}

// LiveKit's numbers for `canPublishSources` (livekit_models.proto).
const SOURCE = { camera: 1, mic: 2, screen: 3 } as const;

const WAITING_MS = 15_000;
const WAITING_JITTER_MS = 5_000;
const REJOIN_DELAYS_MS = [2_000, 5_000, 10_000];
const MAX_MESSAGES = 200;

const CAMERA_LOST = 'Your camera stopped. Check it’s connected and no other app is using it.';
const MIC_LOST = 'Your microphone stopped. Check it’s connected and no other app is using it.';

/**
 * One visit to a class's video room: the pre-join check, the LiveKit connection, this person's
 * camera, microphone and screen share, the chat, and recovery from dropped connections. The
 * browser's counterpart of the app's ClassRoomController, with the same rules.
 *
 * The ticket comes from `POST /meetings/:id/join`, which re-checks every access rule each time; a
 * new one is fetched for every new connection.
 */
export class RoomSession {
  readonly asHost: boolean;

  private readonly listeners = new Set<() => void>();
  private view: RoomView;
  private room: Room | null = null;
  private previewMic: LocalAudioTrack | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private rejoinAttempt = 0;
  private leaving = false;
  private disposed = false;
  private chatOpen = false;
  private sent = 0;
  private noticeId = 0;
  private wasSharing = false;
  private readonly micWatch = new HostActWatch();
  private readonly cameraWatch = new HostActWatch();
  private readonly watched = new WeakSet<Track>();
  /** The browser ended the device in the room, so going off isn't a host's doing. */
  private readonly lost = { mic: false, camera: false };
  private wakeLock: WakeLockSentinel | null = null;

  constructor(
    private readonly api: Api,
    private readonly meeting: MeetingDetail,
    /** The code a student typed; hosts join without one. */
    private readonly code: string | null,
  ) {
    this.asHost = meeting.viewer.joinsAsHost;
    this.view = {
      phase: 'pre-join',
      exit: null,
      problem: null,
      notice: null,
      wantMic: false,
      wantCamera: false,
      micAccess: 'unknown',
      cameraAccess: 'unknown',
      previewCamera: null,
      people: [],
      reconnecting: false,
      weakConnection: false,
      soundBlocked: false,
      busy: false,
      micOn: false,
      cameraOn: false,
      sharing: false,
      canMic: this.asHost || meeting.settings.allowStudentMic,
      canCamera: this.asHost || meeting.settings.allowStudentCamera,
      canShare: false,
      messages: [],
      unread: 0,
      locked: meeting.locked,
    };
  }

  // ---- For React (useSyncExternalStore) -----------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): RoomView => this.view;

  private set(change: Partial<RoomView>): void {
    if (this.disposed) return;
    this.view = { ...this.view, ...change };
    for (const listener of this.listeners) listener();
  }

  private say(text: string): void {
    this.set({ notice: { id: ++this.noticeId, text } });
  }

  // ---- Pre-join ------------------------------------------------------------

  async togglePreviewCamera(): Promise<void> {
    if (this.view.busy || !this.view.canCamera) return;
    if (this.view.wantCamera) {
      this.view.previewCamera?.stop();
      this.set({ wantCamera: false, previewCamera: null });
      return;
    }
    this.set({ busy: true });
    try {
      const track = await createLocalVideoTrack({ resolution: VideoPresets.h540.resolution });
      if (!this.stillPreviewing()) {
        track.stop();
        return;
      }
      this.watchDevice(track);
      this.set({ previewCamera: track, cameraAccess: 'allowed', wantCamera: true, notice: null });
    } catch (error) {
      this.set({ cameraAccess: accessFrom(error), wantCamera: false });
    } finally {
      this.set({ busy: false });
    }
  }

  async togglePreviewMic(): Promise<void> {
    if (this.view.busy || !this.view.canMic) return;
    if (this.view.wantMic) {
      this.previewMic?.stop();
      this.previewMic = null;
      this.set({ wantMic: false });
      return;
    }
    this.set({ busy: true });
    try {
      const track = await createLocalAudioTrack();
      if (!this.stillPreviewing()) {
        track.stop();
        return;
      }
      this.watchDevice(track);
      this.previewMic = track;
      this.set({ micAccess: 'allowed', wantMic: true, notice: null });
    } catch (error) {
      this.set({ micAccess: accessFrom(error), wantMic: false });
    } finally {
      this.set({ busy: false });
    }
  }

  /**
   * A camera or microphone can stop by itself: unplugged, or taken by another app. On the pre-join
   * page it goes back to off; in the room LiveKit first tries to open it again.
   */
  private watchDevice(track: LocalVideoTrack | LocalAudioTrack): void {
    if (this.watched.has(track)) return;
    this.watched.add(track);
    const device = track.kind === Track.Kind.Video ? 'camera' : 'mic';
    track
      .on(TrackEvent.Restarted, () => (this.lost[device] = false))
      .on(TrackEvent.Ended, () => {
        if (track === this.view.previewCamera) {
          this.set({ previewCamera: null, wantCamera: false });
          this.say(CAMERA_LOST);
        } else if (track === this.previewMic) {
          this.previewMic = null;
          this.set({ wantMic: false });
          this.say(MIC_LOST);
        } else this.lost[device] = true;
      });
  }

  private stillPreviewing(): boolean {
    return !this.disposed && (this.view.phase === 'pre-join' || this.view.phase === 'waiting');
  }

  private closePreviews(): void {
    this.view.previewCamera?.stop();
    this.previewMic?.stop();
    this.previewMic = null;
    this.set({ previewCamera: null });
  }

  // ---- Entering --------------------------------------------------------------

  /** Asks for a ticket and connects. Not live yet: waits. Refused: `problem`. */
  async enter(): Promise<void> {
    if (this.view.phase === 'connecting' || this.view.phase === 'live') return;
    clearTimeout(this.timer);
    this.rejoinAttempt = 0;
    this.leaving = false;
    this.set({ phase: 'connecting', problem: null, exit: null });
    await this.join();
  }

  /** Hosts: makes the class live, then goes in. */
  async startClass(): Promise<void> {
    if (this.view.phase === 'connecting') return;
    this.set({ phase: 'connecting', problem: null });
    try {
      await this.api.start(this.meeting.id);
    } catch (error) {
      this.set({ phase: 'pre-join' });
      this.say(messageOf(error));
      return;
    }
    await this.join();
  }

  stopWaiting(): void {
    clearTimeout(this.timer);
    if (this.view.phase === 'waiting') this.set({ phase: 'pre-join' });
  }

  private async join(): Promise<void> {
    let result: JoinEligibility;
    try {
      result = await this.api.join(this.meeting.id, this.code);
    } catch (error) {
      // Only a network problem or a busy server is worth trying again.
      const retryable =
        error instanceof Failure && (error.code === 'NETWORK' || error.status >= 500);
      this.couldNotJoin(messageOf(error), retryable);
      return;
    }
    if (this.disposed || this.leaving) return;
    if (!result.eligible) {
      if (result.reason === 'NOT_OPEN_YET') return this.wait();
      const over = result.meeting.status === 'ENDED' || result.meeting.status === 'CANCELLED';
      if (over && this.view.phase === 'rejoining') return this.close('ended');
      return this.couldNotJoin(result.message);
    }
    if (!result.connection) {
      if (result.meeting.status === 'LIVE') {
        return this.couldNotJoin('Video isn’t switched on for classes yet. Ask the school.');
      }
      return this.wait();
    }
    await this.connect(result.connection);
  }

  /** Waits with some jitter, so a whole class doesn't ask in step. */
  private wait(): void {
    clearTimeout(this.timer);
    this.set({ phase: 'waiting' });
    this.timer = setTimeout(
      () => void this.checkStarted(),
      WAITING_MS + Math.random() * WAITING_JITTER_MS,
    );
  }

  /** Reads the class, not the join endpoint, whose limits are sized for joining. */
  private async checkStarted(): Promise<void> {
    if (this.view.phase !== 'waiting') return;
    let status: MeetingDetail['status'];
    try {
      ({ status } = await this.api.meeting(this.meeting.id));
    } catch {
      if (this.stillPreviewing()) this.wait();
      return;
    }
    // The person can stop waiting while that was on its way.
    if (this.disposed || this.snapshot().phase !== 'waiting') return;
    if (status === 'SCHEDULED') return this.wait();
    if (status === 'LIVE') {
      this.set({ phase: 'connecting' });
      return this.join();
    }
    this.couldNotJoin(
      status === 'CANCELLED' ? 'This class was cancelled.' : 'This class has finished.',
    );
  }

  private couldNotJoin(problem: string, retryable = false): void {
    if (
      retryable &&
      this.view.phase === 'rejoining' &&
      this.rejoinAttempt < REJOIN_DELAYS_MS.length
    ) {
      return this.scheduleRejoin();
    }
    this.teardown();
    this.closePreviews();
    this.set({ phase: 'failed', problem, wantCamera: false, wantMic: false });
  }

  private async connect(connection: NonNullable<JoinEligibility['connection']>): Promise<void> {
    const room = new Room({
      // Receive only the quality a tile needs, and stop sending layers nobody watches.
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h540.resolution },
      publishDefaults: {
        simulcast: true,
        screenShareEncoding: ScreenSharePresets.h1080fps15.encoding,
      },
    });
    const changed = () => {
      if (room === this.room) this.readRoom();
    };
    for (const event of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ParticipantPermissionsChanged,
      RoomEvent.ParticipantAttributesChanged,
      RoomEvent.ParticipantNameChanged,
      RoomEvent.ConnectionQualityChanged,
      RoomEvent.AudioPlaybackStatusChanged,
    ] as const) {
      room.on(event, changed);
    }
    room
      .on(RoomEvent.TrackSubscribed, (track) => {
        // Video is drawn by its tile; sound just has to play somewhere.
        if (track.kind === Track.Kind.Audio) {
          const element = track.attach();
          element.hidden = true;
          document.body.append(element);
        }
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === Track.Kind.Audio) {
          for (const element of track.detach()) element.remove();
        }
      })
      .on(RoomEvent.LocalTrackPublished, ({ source, track }) => {
        const own = source === Track.Source.Camera || source === Track.Source.Microphone;
        if (own && track) this.watchDevice(track as LocalVideoTrack | LocalAudioTrack);
      })
      .on(RoomEvent.Reconnecting, () => this.set({ reconnecting: true }))
      .on(RoomEvent.SignalReconnecting, () => this.set({ reconnecting: true }))
      .on(RoomEvent.Reconnected, () => {
        this.set({ reconnecting: false });
        changed();
      })
      .on(RoomEvent.DataReceived, (data, participant, _kind, topic) => {
        if (topic === CHAT_TOPIC && participant) {
          this.receiveChat(data, participant.identity, participant.name ?? '');
        }
      })
      .on(RoomEvent.Disconnected, (reason) => this.disconnected(room, reason));

    try {
      await room.connect(connection.url, connection.token);
    } catch {
      room.removeAllListeners();
      await room.disconnect();
      this.couldNotJoin(
        'We couldn’t connect to the class. Check your internet connection and try again.',
        true,
      );
      return;
    }
    // Left, or closed the page, while it was connecting.
    if (this.gone()) {
      await room.disconnect();
      return;
    }
    this.room = room;
    this.rejoinAttempt = 0;
    this.micWatch.reset();
    this.cameraWatch.reset();
    this.lost.mic = this.lost.camera = false;
    this.set({ phase: 'live', reconnecting: false });
    this.readRoom();
    void this.keepAwake();
    await this.publishChoices();
  }

  private gone(): boolean {
    return this.disposed || this.leaving;
  }

  /**
   * Camera and microphone as chosen before entering, or before a dropped connection. The previews
   * go into the class as they are: closing a camera and opening it again at once can fail.
   */
  private async publishChoices(): Promise<void> {
    const { room } = this;
    if (!room) return;
    const local = room.localParticipant;
    const { previewCamera } = this.view;
    const { previewMic } = this;
    this.previewMic = null;
    this.set({ busy: true, previewCamera: null });
    if (this.view.wantMic && this.view.canMic) {
      try {
        await (previewMic ? local.publishTrack(previewMic) : local.setMicrophoneEnabled(true));
      } catch (error) {
        previewMic?.stop();
        // The connection dropped meanwhile: the choice stands for the next one.
        if (room !== this.room) {
          previewCamera?.stop();
          return;
        }
        this.set({ wantMic: false, micAccess: accessFrom(error) });
        this.say(
          'Your microphone couldn’t start. Allow it in the browser, and close other apps using it.',
        );
      }
    } else previewMic?.stop();
    if (this.view.wantCamera && this.view.canCamera) {
      try {
        await (previewCamera ? local.publishTrack(previewCamera) : local.setCameraEnabled(true));
      } catch (error) {
        previewCamera?.stop();
        if (room !== this.room) return;
        this.set({ wantCamera: false, cameraAccess: accessFrom(error) });
        this.say(
          'Your camera couldn’t start. Allow it in the browser, and close other apps using it.',
        );
      }
    } else previewCamera?.stop();
    if (room !== this.room) return;
    this.set({ busy: false });
    this.readRoom();
  }

  private disconnected(room: Room, reason: DisconnectReason | undefined): void {
    if (room !== this.room || this.gone()) return;
    const exit = exitFor(reason);
    if (exit) return this.close(exit);
    this.teardown();
    this.set({ phase: 'rejoining' });
    this.scheduleRejoin();
  }

  private scheduleRejoin(): void {
    const delay = REJOIN_DELAYS_MS[this.rejoinAttempt++];
    if (delay === undefined) {
      return this.couldNotJoin(
        'We lost the connection to the class. Check your internet connection and try again.',
      );
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.join(), delay);
  }

  // ---- In the room -------------------------------------------------------------

  private readRoom(): void {
    const { room } = this;
    if (!room) return;
    const local = room.localParticipant;
    const allowed = (source: number, fallback: boolean) => {
      const { permissions } = local;
      if (!permissions) return fallback;
      const sources: number[] = permissions.canPublishSources;
      // An empty list means every source is allowed.
      return permissions.canPublish && (sources.length === 0 || sources.includes(source));
    };
    this.set({
      people: [
        readPerson(local, true),
        ...[...room.remoteParticipants.values()].map((each) => readPerson(each, false)),
      ],
      micOn: local.isMicrophoneEnabled,
      cameraOn: local.isCameraEnabled,
      sharing: local.isScreenShareEnabled,
      canMic: allowed(SOURCE.mic, this.view.canMic),
      canCamera: allowed(SOURCE.camera, this.view.canCamera),
      canShare: allowed(SOURCE.screen, false) && canCaptureScreen(),
      weakConnection:
        local.connectionQuality === ConnectionQuality.Poor ||
        local.connectionQuality === ConnectionQuality.Lost,
      soundBlocked: !room.canPlaybackAudio,
    });
    this.noticeHost();
  }

  /**
   * Says when a host mutes, limits or frees this person, and keeps their choice in step: joining
   * again after a dropped connection must not undo a host's mute.
   */
  private noticeHost(): void {
    const { view } = this;
    const settled = !view.busy && !view.reconnecting;
    const mic = this.micWatch.update({
      allowed: view.canMic,
      on: view.micOn,
      wanted: view.wantMic,
      settled,
    });
    const camera = this.cameraWatch.update({
      allowed: view.canCamera,
      on: view.cameraOn,
      wanted: view.wantCamera,
      settled,
    });
    if (mic === 'muted' || mic === 'blocked') this.set({ wantMic: false });
    if (camera === 'muted' || camera === 'blocked') this.set({ wantCamera: false });
    if (settled && this.lost.mic && !view.micOn) {
      this.lost.mic = false;
      this.set({ wantMic: false });
      this.say(MIC_LOST);
    } else if (settled && this.lost.camera && !view.cameraOn) {
      this.lost.camera = false;
      this.set({ wantCamera: false });
      this.say(CAMERA_LOST);
    } else {
      const text = describeHostActs(mic, camera);
      if (text) this.say(text);
    }
    if (settled) {
      if (this.wasSharing && !view.sharing) this.say('Your screen share has stopped.');
      this.wasSharing = view.sharing;
    }
  }

  toggleMic(): Promise<void> {
    return this.media(async (room) => {
      const on = !room.localParticipant.isMicrophoneEnabled;
      await room.localParticipant.setMicrophoneEnabled(on);
      this.set({ wantMic: on });
    }, 'Your microphone couldn’t start. Allow it in the browser, and close other apps using it.');
  }

  toggleCamera(): Promise<void> {
    return this.media(async (room) => {
      const on = !room.localParticipant.isCameraEnabled;
      await room.localParticipant.setCameraEnabled(on);
      this.set({ wantCamera: on });
    }, 'Your camera couldn’t start. Allow it in the browser, and close other apps using it.');
  }

  toggleShare(): Promise<void> {
    return this.media(async (room) => {
      const on = !room.localParticipant.isScreenShareEnabled;
      try {
        await room.localParticipant.setScreenShareEnabled(on);
      } catch (error) {
        // Closing the browser's "choose what to share" window isn't a problem to report.
        if (error instanceof DOMException && error.name === 'NotAllowedError') return;
        throw error;
      }
      this.wasSharing = on;
    }, 'Screen sharing couldn’t start.');
  }

  playSound(): void {
    void this.room?.startAudio().then(() => this.readRoom());
  }

  private async media(action: (room: Room) => Promise<void>, failure: string): Promise<void> {
    const { room } = this;
    if (this.view.busy || !room) return;
    this.set({ busy: true });
    try {
      await action(room);
    } catch {
      this.say(failure);
    } finally {
      this.set({ busy: false });
      this.readRoom();
    }
  }

  // ---- Chat --------------------------------------------------------------------

  setChatOpen(open: boolean): void {
    this.chatOpen = open;
    if (open) this.set({ unread: 0 });
  }

  /** False if it couldn't be sent. */
  async sendChat(input: string): Promise<boolean> {
    const local = this.room?.localParticipant;
    const text = input.trim().slice(0, CHAT_MAX);
    if (!local || text === '') return false;
    const sentAt = Date.now();
    const id = `${local.identity}-${sentAt}-${this.sent++}`;
    try {
      await local.publishData(encodeChat({ id, text, sentAt }), {
        reliable: true,
        topic: CHAT_TOPIC,
      });
    } catch {
      return false;
    }
    this.addMessage({
      id,
      senderIdentity: local.identity,
      senderName: local.name ?? '',
      text,
      sentAt,
      mine: true,
    });
    return true;
  }

  private receiveChat(data: Uint8Array, identity: string, senderName: string): void {
    const name = senderName.trim() === '' ? 'Participant' : senderName;
    const message = decodeChat(data, { identity, name });
    if (!message || this.view.messages.some((each) => each.id === message.id)) return;
    this.addMessage(message);
    if (!this.chatOpen) this.set({ unread: this.view.unread + 1 });
  }

  private addMessage(message: ChatMessage): void {
    this.set({ messages: [...this.view.messages, message].slice(-MAX_MESSAGES) });
  }

  // ---- Host controls -------------------------------------------------------------

  toggleLock(): Promise<void> {
    return this.host(async () => {
      const { locked } = await this.api.setLocked(this.meeting.id, !this.view.locked);
      this.set({ locked });
      return locked
        ? 'Class locked. No one else can join.'
        : 'Class unlocked. Students can join again.';
    });
  }

  muteAll(): Promise<void> {
    return this.host(async () => {
      const muted = await this.api.muteAll(this.meeting.id);
      if (muted === 0) return 'No student had their microphone on.';
      return muted === 1 ? '1 student muted.' : `${muted} students muted.`;
    });
  }

  mute(person: Person): Promise<void> {
    return this.host(async () => {
      if (person.userId) await this.api.mute(this.meeting.id, person.userId);
      return `${person.name} is muted.`;
    });
  }

  remove(person: Person): Promise<void> {
    return this.host(async () => {
      if (person.userId) await this.api.remove(this.meeting.id, person.userId);
      return `${person.name} was removed.`;
    });
  }

  private async host(action: () => Promise<string>): Promise<void> {
    try {
      this.say(await action());
    } catch (error) {
      this.say(messageOf(error));
    }
  }

  // ---- Leaving -------------------------------------------------------------------

  leave(): void {
    this.leaving = true;
    this.close('left');
  }

  /** Hosts: ends the class for everyone; the API closes the room. */
  async endForEveryone(): Promise<void> {
    try {
      await this.api.end(this.meeting.id);
    } catch (error) {
      this.say(messageOf(error));
      return;
    }
    this.leaving = true;
    this.close('ended');
  }

  /** The page is going away. */
  dispose(): void {
    this.leaving = true;
    this.teardown();
    this.closePreviews();
    this.disposed = true;
  }

  private close(exit: Exit): void {
    this.teardown();
    this.closePreviews();
    this.set({ phase: 'closed', exit, messages: [], unread: 0 });
  }

  private teardown(): void {
    clearTimeout(this.timer);
    const { room } = this;
    this.room = null;
    this.wasSharing = false;
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
    if (room) {
      for (const participant of room.remoteParticipants.values()) {
        for (const { track } of participant.audioTrackPublications.values()) {
          for (const element of track?.detach() ?? []) element.remove();
        }
      }
      room.removeAllListeners();
      void room.disconnect();
    }
    this.set({ people: [], reconnecting: false, busy: false });
  }

  /** Keeps a phone's screen on during the class. Browsers drop it when the page is hidden. */
  private async keepAwake(): Promise<void> {
    if (!('wakeLock' in navigator)) return;
    const request = async () => {
      if (this.room === null || document.visibilityState !== 'visible') return;
      try {
        this.wakeLock = await navigator.wakeLock.request('screen');
      } catch {
        // Battery saver can refuse; the class works without it.
      }
    };
    const onVisible = () => {
      if (this.room === null) document.removeEventListener('visibilitychange', onVisible);
      else void request();
    };
    document.addEventListener('visibilitychange', onVisible);
    await request();
  }
}

/** Null: the network dropped, so it is worth joining again. */
export function exitFor(reason: DisconnectReason | undefined): Exit | null {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED:
      return 'left';
    case DisconnectReason.ROOM_DELETED:
      return 'ended';
    case DisconnectReason.PARTICIPANT_REMOVED:
      return 'removed';
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'other-device';
    default:
      return null;
  }
}

/** Phone browsers can't share their screen. */
function canCaptureScreen(): boolean {
  return (
    typeof (navigator.mediaDevices as Partial<MediaDevices> | undefined)?.getDisplayMedia ===
    'function'
  );
}

export function accessFrom(error: unknown): DeviceAccess {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : 'busy';
}

function messageOf(error: unknown): string {
  return error instanceof Failure ? error.message : 'Something went wrong. Please try again.';
}
