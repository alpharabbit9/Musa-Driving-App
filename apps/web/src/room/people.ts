import {
  type LocalParticipant,
  type Participant,
  type RemoteParticipant,
  Track,
  type VideoTrack,
} from 'livekit-client';

/**
 * The room's people and layout rules, the same as the app's (room_model.dart), so both show the
 * class the same way.
 */
export interface Person {
  identity: string;
  /** The account id: the API makes identities `user:<id>`. */
  userId: string | null;
  name: string;
  isHost: boolean;
  isLocal: boolean;
  micOn: boolean;
  isSpeaking: boolean;
  lastSpokeAt: number | null;
  photoUrl: string | null;
  camera: VideoTrack | null;
  screen: VideoTrack | null;
  /** Published, even before the picture arrives. */
  hasCamera: boolean;
  hasScreen: boolean;
}

export type Stage =
  | { kind: 'screen'; person: Person }
  /** This browser is sharing: a notice, not a mirror of itself. */
  | { kind: 'own-screen'; person: Person }
  | { kind: 'person'; person: Person };

export function readPerson(
  participant: LocalParticipant | RemoteParticipant | Participant,
  isLocal: boolean,
): Person {
  const camera = participant.getTrackPublication(Track.Source.Camera);
  const screen = participant.getTrackPublication(Track.Source.ScreenShare);
  const name = participant.name?.trim() ?? '';
  return {
    identity: participant.identity,
    userId: participant.identity.startsWith('user:') ? participant.identity.slice(5) : null,
    name: name === '' ? 'Participant' : name,
    isHost: participant.attributes['role'] === 'host',
    isLocal,
    micOn: participant.isMicrophoneEnabled,
    isSpeaking: participant.isSpeaking,
    lastSpokeAt: participant.lastSpokeAt?.getTime() ?? null,
    photoUrl: participant.attributes['photo'] ?? null,
    camera: camera && !camera.isMuted ? (camera.videoTrack ?? null) : null,
    screen: screen && !screen.isMuted ? (screen.videoTrack ?? null) : null,
    hasCamera: camera !== undefined && !camera.isMuted,
    hasScreen: screen !== undefined && !screen.isMuted,
  };
}

/**
 * Who fills the large area: someone else's shared screen (a host's first), this browser's own
 * share, a host's camera, whoever spoke last with a camera on, a host without one, anyone else,
 * and yourself when alone.
 */
export function pickStage(people: Person[]): Stage | null {
  const local = people.find((p) => p.isLocal);
  const others = people.filter((p) => !p.isLocal);

  const sharing = others.filter((p) => p.hasScreen).sort(hostFirst)[0];
  if (sharing) return { kind: 'screen', person: sharing };
  if (local?.hasScreen) return { kind: 'own-screen', person: local };

  const person =
    others.find((p) => p.isHost && p.hasCamera) ??
    others.filter((p) => p.hasCamera).sort(recentSpeakerFirst)[0] ??
    others.find((p) => p.isHost) ??
    [...others].sort(recentSpeakerFirst)[0] ??
    local;
  return person ? { kind: 'person', person } : null;
}

/** Everyone for the strip: the person on the stage drops out when it shows their camera. */
export function stripPeople(people: Person[], stage: Stage | null): Person[] {
  const skip = stage?.kind === 'person' ? stage.person.identity : null;
  return orderPeople(people.filter((p) => p.identity !== skip));
}

/** You, hosts, then whoever spoke most recently, cameras on, then by name. */
export function orderPeople(people: Person[]): Person[] {
  return [...people].sort(
    (a, b) =>
      Number(b.isLocal) - Number(a.isLocal) ||
      hostFirst(a, b) ||
      recentSpeakerFirst(a, b) ||
      Number(b.hasCamera) - Number(a.hasCamera) ||
      a.name.localeCompare(b.name, 'en-GB'),
  );
}

function hostFirst(a: Person, b: Person): number {
  return Number(b.isHost) - Number(a.isHost);
}

function recentSpeakerFirst(a: Person, b: Person): number {
  if (a.isSpeaking !== b.isSpeaking) return a.isSpeaking ? -1 : 1;
  return (b.lastSpokeAt ?? 0) - (a.lastSpokeAt ?? 0);
}
