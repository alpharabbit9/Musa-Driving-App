import { describe, expect, it } from 'vitest';
import {
  formatJoinCode,
  generateJoinCode,
  JOIN_CODE_ALPHABET,
  JoinCodeHasher,
  joinLink,
  normalizeJoinCode,
} from '../../src/modules/meetings/join-code.js';
import { canTransition } from '../../src/modules/meetings/meetings.service.js';
import {
  fromLocalDateTime,
  NonexistentLocalTimeError,
  toLocalDateTime,
  zoneOffsetMs,
} from '../../src/shared/time/zoned-time.js';

const LONDON = 'Europe/London';

describe('London wall-clock time (plan.md A5, clock changes)', () => {
  it('uses GMT in winter and BST in summer', () => {
    expect(fromLocalDateTime('2027-01-14T18:00', LONDON).toISOString()).toBe(
      '2027-01-14T18:00:00.000Z',
    );
    expect(fromLocalDateTime('2027-07-14T18:00', LONDON).toISOString()).toBe(
      '2027-07-14T17:00:00.000Z',
    );
  });

  it('keeps an 18:00 class at 18:00 in the week of the March change', () => {
    // Clocks go forward at 01:00 UTC on Sunday 28 March 2027.
    const friday = fromLocalDateTime('2027-03-26T18:00', LONDON);
    const monday = fromLocalDateTime('2027-03-29T18:00', LONDON);
    expect(friday.toISOString()).toBe('2027-03-26T18:00:00.000Z');
    expect(monday.toISOString()).toBe('2027-03-29T17:00:00.000Z');
    expect(toLocalDateTime(friday, LONDON)).toBe('2027-03-26T18:00');
    expect(toLocalDateTime(monday, LONDON)).toBe('2027-03-29T18:00');
  });

  it('keeps an 18:00 class at 18:00 in the week of the October change', () => {
    // Clocks go back at 01:00 UTC on Sunday 31 October 2027.
    const friday = fromLocalDateTime('2027-10-29T18:00', LONDON);
    const monday = fromLocalDateTime('2027-11-01T18:00', LONDON);
    expect(friday.toISOString()).toBe('2027-10-29T17:00:00.000Z');
    expect(monday.toISOString()).toBe('2027-11-01T18:00:00.000Z');
  });

  it('rejects a time in the spring-forward gap', () => {
    expect(() => fromLocalDateTime('2027-03-28T01:30', LONDON)).toThrow(NonexistentLocalTimeError);
    expect(fromLocalDateTime('2027-03-28T02:00', LONDON).toISOString()).toBe(
      '2027-03-28T01:00:00.000Z',
    );
  });

  it('uses the first (BST) 01:30 in the autumn overlap', () => {
    expect(fromLocalDateTime('2027-10-31T01:30', LONDON).toISOString()).toBe(
      '2027-10-31T00:30:00.000Z',
    );
  });

  it('reports the zone offset', () => {
    expect(zoneOffsetMs(new Date('2027-07-01T12:00:00Z'), LONDON)).toBe(3_600_000);
    expect(zoneOffsetMs(new Date('2027-12-01T12:00:00Z'), LONDON)).toBe(0);
  });

  it('rejects malformed local times', () => {
    expect(() => fromLocalDateTime('2027-03-28 18:00', LONDON)).toThrow(RangeError);
    expect(() => fromLocalDateTime('2027-02-30T18:00', LONDON)).toThrow(NonexistentLocalTimeError);
  });
});

describe('join codes (ADR-007)', () => {
  it('makes 8 characters from the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateJoinCode();
      expect(code).toHaveLength(8);
      for (const char of code) expect(JOIN_CODE_ALPHABET).toContain(char);
    }
    expect(JOIN_CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('formats and normalises', () => {
    expect(formatJoinCode('ABCDEFGH')).toBe('ABCD-EFGH');
    expect(normalizeJoinCode('abcd-efgh')).toBe('ABCDEFGH');
    expect(normalizeJoinCode(' ABCD EFGH ')).toBe('ABCDEFGH');
    expect(normalizeJoinCode('ABCD-EFG')).toBeNull();
    expect(normalizeJoinCode('ABCD-EFG0')).toBeNull();
  });

  it('binds the hash to the meeting', () => {
    const hasher = new JoinCodeHasher('x'.repeat(32));
    const hash = hasher.hash('meeting-a', 'ABCDEFGH');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hasher.matches(hash, 'meeting-a', 'ABCDEFGH')).toBe(true);
    expect(hasher.matches(hash, 'meeting-b', 'ABCDEFGH')).toBe(false);
    expect(hasher.matches(hash, 'meeting-a', 'ABCDEFGJ')).toBe(false);
    expect(() => new JoinCodeHasher('short')).toThrow();
  });
});

describe('meeting state machine', () => {
  const states = ['SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED'] as const;
  const allowed = new Set(['SCHEDULED>LIVE', 'SCHEDULED>CANCELLED', 'LIVE>ENDED']);

  it.each(states.flatMap((from) => states.map((to) => [from, to] as const)))(
    '%s → %s',
    (from, to) => {
      expect(canTransition(from, to)).toBe(allowed.has(`${from}>${to}`));
    },
  );
});

describe('codes that can be found and shown again (Phase 13)', () => {
  const hasher = new JoinCodeHasher('a'.repeat(32));
  const classA = '01936b2e-0000-7000-8000-00000000000a';
  const classB = '01936b2e-0000-7000-8000-00000000000b';

  it('opens a sealed code only for its own class, with its own key, untouched', () => {
    const sealed = hasher.seal(classA, 'ABCDEFGH');
    expect(sealed.length).toBeLessThanOrEqual(80);
    expect(sealed).not.toContain('ABCDEFGH');
    expect(hasher.unseal(classA, sealed)).toBe('ABCDEFGH');
    expect(hasher.unseal(classB, sealed)).toBeNull();
    expect(new JoinCodeHasher('b'.repeat(32)).unseal(classA, sealed)).toBeNull();
    const middle = sealed[20] === 'A' ? 'B' : 'A';
    expect(hasher.unseal(classA, sealed.slice(0, 20) + middle + sealed.slice(21))).toBeNull();
    for (const junk of ['', 'v1.', 'v2.abc', 'ABCDEFGH']) {
      expect(hasher.unseal(classA, junk)).toBeNull();
    }
  });

  it('never seals the same way twice, and looks up the same way every time', () => {
    expect(hasher.seal(classA, 'ABCDEFGH')).not.toBe(hasher.seal(classA, 'ABCDEFGH'));
    expect(hasher.lookupHash('ABCDEFGH')).toBe(hasher.lookupHash('ABCDEFGH'));
    expect(hasher.lookupHash('ABCDEFGH')).not.toBe(hasher.hash(classA, 'ABCDEFGH'));
  });

  it('makes a link only when the website is set up', () => {
    expect(joinLink('https://join.example.org', 'ABCDEFGH')).toBe(
      'https://join.example.org/join/ABCD-EFGH',
    );
    expect(joinLink(undefined, 'ABCDEFGH')).toBeNull();
  });
});
