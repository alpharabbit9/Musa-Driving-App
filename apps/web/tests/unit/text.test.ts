import { describe, expect, it } from 'vitest';
import { describeBrowser } from '@/lib/browser';
import { codeFromPath, codeFromText, formatCode, isWholeCode } from '@/lib/join-code';
import { initials, nameProblem, tidyName } from '@/lib/names';
import { displayPhone, toInternational } from '@/lib/phone';
import { classTime, moment } from '@/lib/time';

describe('join codes', () => {
  it('formats what people type', () => {
    expect(formatCode('abcd')).toBe('ABCD');
    expect(formatCode('abcde')).toBe('ABCD-E');
    expect(formatCode(' ab cd-ef gh99')).toBe('ABCD-EFGH');
    expect(isWholeCode('ABCD-EFGH')).toBe(true);
    expect(isWholeCode('ABCD-EFG')).toBe(false);
  });

  it('finds the code in a pasted link or invitation', () => {
    expect(codeFromText('https://join.example.com/join/abcd-efgh')).toBe('ABCD-EFGH');
    expect(codeFromText('Join “Signs”:\nhttps://x.test/join/ABCD-EFGH\nOr enter ABCD')).toBe(
      'ABCD-EFGH',
    );
  });

  it('reads the page’s own address, and nothing else', () => {
    expect(codeFromPath('/join/abcd-efgh')).toBe('ABCD-EFGH');
    expect(codeFromPath('/join/abcdefgh/')).toBe('ABCD-EFGH');
    for (const path of ['/', '/join/', '/join/ABC', '/join/%', '/join/ABCD-EFGH/x', '/privacy']) {
      expect(codeFromPath(path)).toBeNull();
    }
  });
});

describe('phone numbers', () => {
  it.each([
    ['07700 900123', '+447700900123'],
    ['7700900123', '+447700900123'],
    ['+44 (0)7700 900123', '+447700900123'],
    ['0044 7700 900123', '+447700900123'],
    ['+353 85 012 3456', '+353850123456'],
  ])('%s → %s', (typed, expected) => expect(toInternational(typed)).toBe(expected));

  it('refuses what can’t be a number', () => {
    for (const typed of ['', '12', 'hello', '+0123456789', '0770090012345678']) {
      expect(toInternational(typed)).toBeNull();
    }
  });

  it('reads back easily', () => {
    expect(displayPhone('+447700900123')).toBe('+44 7700 900123');
    expect(displayPhone('+353850123456')).toBe('+353850123456');
  });
});

describe('names', () => {
  it('follows the API’s rules', () => {
    expect(tidyName('  Siân   O’Brien ')).toBe("Siân O'Brien");
    expect(nameProblem('Siân O’Brien-Smith Jr.')).toBeNull();
    expect(nameProblem(' ')).toBe('Enter your name.');
    expect(nameProblem('A')).toBe('Enter at least 2 letters.');
    expect(nameProblem('R2D2')).toMatch(/letters, spaces/);
    expect(nameProblem('a'.repeat(101))).toMatch(/100 characters/);
  });

  it('makes initials', () => {
    expect(initials('Oliver James Bennett')).toBe('OB');
    expect(initials('Cher')).toBe('C');
    expect(initials('')).toBe('?');
  });
});

describe('times', () => {
  it('are UK time, summer and winter', () => {
    expect(classTime('2026-07-01T17:00:00Z', '2026-07-01T18:30:00Z')).toBe(
      'Wed 1 Jul, 18:00–19:30 UK time',
    );
    expect(moment('2026-12-15T17:45:00Z')).toBe('Tue 15 Dec at 17:45 UK time');
  });
});

describe('browser names for the sessions list', () => {
  it.each([
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0',
      { browser: 'Edge', system: 'Windows' },
    ],
    [
      'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
      { browser: 'Chrome', system: 'Android' },
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      { browser: 'Safari', system: 'iOS' },
    ],
    ['curl/8', { browser: 'Browser', system: 'Unknown' }],
  ])('%s', (userAgent, expected) => expect(describeBrowser(userAgent)).toEqual(expected));
});
