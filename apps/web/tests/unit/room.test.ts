import { DisconnectReason } from 'livekit-client';
import { describe, expect, it } from 'vitest';
import { CHAT_MAX, decodeChat, encodeChat } from '@/room/chat';
import { describeHostActs, HostActWatch } from '@/room/host-acts';
import { orderPeople, type Person, pickStage, stripPeople } from '@/room/people';
import { accessFrom, exitFor } from '@/room/room-session';

const person = (identity: string, change: Partial<Person> = {}): Person => ({
  identity,
  userId: identity,
  name: identity,
  isHost: false,
  isLocal: false,
  micOn: false,
  isSpeaking: false,
  lastSpokeAt: null,
  photoUrl: null,
  camera: null,
  screen: null,
  hasCamera: false,
  hasScreen: false,
  ...change,
});
const me = person('me', { isLocal: true, hasCamera: true });
const host = person('host', { isHost: true });
const ids = (people: Person[]) => people.map((each) => each.identity);

describe('the stage', () => {
  it('shows a shared screen first, a host’s before anyone’s', () => {
    const a = person('a', { hasScreen: true });
    const b = person('b', { hasScreen: true, isHost: true });
    expect(pickStage([me, a, b])).toEqual({ kind: 'screen', person: b });
  });

  it('shows a notice, not a mirror, while this browser shares', () => {
    const sharing = { ...me, hasScreen: true };
    expect(pickStage([sharing, host])).toEqual({ kind: 'own-screen', person: sharing });
  });

  it('then a host’s camera, whoever spoke last on camera, a host without one, anyone, you', () => {
    const hostOnCamera = person('h2', { isHost: true, hasCamera: true });
    const early = person('early', { hasCamera: true, lastSpokeAt: 1 });
    const late = person('late', { hasCamera: true, lastSpokeAt: 2 });
    const quiet = person('quiet');
    const stage = (people: Person[]) => pickStage(people)?.person.identity;
    expect(stage([me, early, hostOnCamera])).toBe('h2');
    expect(stage([me, host, early, late])).toBe('late');
    expect(stage([me, quiet, host])).toBe('host');
    expect(stage([me, quiet])).toBe('quiet');
    expect(stage([me])).toBe('me');
    expect(pickStage([])).toBeNull();
  });

  it('leaves the person on it out of the strip, but not someone whose screen is on it', () => {
    const everyone = [host, me];
    expect(ids(stripPeople(everyone, pickStage(everyone)))).toEqual(['me']);
    const sharing = [person('host', { isHost: true, hasScreen: true }), me];
    expect(ids(stripPeople(sharing, pickStage(sharing)))).toEqual(['me', 'host']);
  });
});

it('lists you, hosts, recent speakers, cameras, then names', () => {
  const people = [
    person('zoe'),
    person('adam'),
    person('cam', { hasCamera: true }),
    person('spoke', { lastSpokeAt: 5 }),
    person('speaking', { isSpeaking: true, lastSpokeAt: 1 }),
    host,
    me,
  ];
  expect(ids(orderPeople(people))).toEqual([
    'me',
    'host',
    'speaking',
    'spoke',
    'cam',
    'adam',
    'zoe',
  ]);
});

describe('chat', () => {
  const sender = { identity: 'user:1', name: 'Sam' };

  it('round-trips in LiveKit’s format', () => {
    const packet = encodeChat({ id: 'x', text: 'Hello 👋', sentAt: 1000 });
    expect(JSON.parse(new TextDecoder().decode(packet))).toEqual({
      id: 'x',
      timestamp: 1000,
      message: 'Hello 👋',
    });
    expect(decodeChat(packet, sender)).toMatchObject({ id: 'x', text: 'Hello 👋', sentAt: 1000 });
  });

  it('ignores anything that isn’t a message, and cuts long ones', () => {
    const raw = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    expect(decodeChat(new Uint8Array([0xff, 0x00]), sender)).toBeNull();
    for (const value of [null, 1, {}, { message: 5 }, { message: '  ' }]) {
      expect(decodeChat(raw(value), sender)).toBeNull();
    }
    expect(decodeChat(raw({ message: 'a'.repeat(900) }), sender)?.text).toHaveLength(CHAT_MAX);
  });
});

describe('noticing a host', () => {
  const on = { allowed: true, on: true, wanted: true, settled: true };

  it('tells a host’s mute from the person’s own', () => {
    const watch = new HostActWatch();
    expect(watch.update(on)).toBeNull();
    expect(watch.update({ ...on, on: false })).toBe('muted');
    watch.update(on);
    expect(watch.update({ ...on, on: false, wanted: false })).toBeNull();
  });

  it('sees a permission taken and given back', () => {
    const watch = new HostActWatch();
    watch.update(on);
    expect(watch.update({ ...on, allowed: false, on: false })).toBe('blocked');
    expect(watch.update({ ...on, on: false, wanted: false })).toBe('allowed');
  });

  it('says nothing while things are changing or after a new connection', () => {
    const watch = new HostActWatch();
    watch.update(on);
    expect(watch.update({ ...on, on: false, settled: false })).toBeNull();
    watch.reset();
    expect(watch.update({ ...on, allowed: false, on: false })).toBeNull();
  });

  it('puts both in one sentence', () => {
    expect(describeHostActs('blocked', 'blocked')).toBe(
      'A host turned off your microphone and camera.',
    );
    expect(describeHostActs(null, null)).toBeNull();
  });
});

it('knows an ended class from a dropped connection', () => {
  expect(exitFor(DisconnectReason.ROOM_DELETED)).toBe('ended');
  expect(exitFor(DisconnectReason.PARTICIPANT_REMOVED)).toBe('removed');
  expect(exitFor(DisconnectReason.DUPLICATE_IDENTITY)).toBe('other-device');
  expect(exitFor(DisconnectReason.SERVER_SHUTDOWN)).toBeNull();
  expect(exitFor(undefined)).toBeNull();
});

describe('why a camera or microphone didn’t open', () => {
  it.each([
    ['NotAllowedError', 'blocked'],
    ['NotFoundError', 'missing'],
    // Another app has it, on Windows.
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
  ])('%s is %s', (name, access) => {
    expect(accessFrom(new DOMException('', name))).toBe(access);
  });
});
