import type { OtpChallenge } from './api';

/**
 * What this tab remembers across a reload: phone browsers drop a page while the person reads the
 * text message with their sign-in code. Session storage ends with the tab. Never tokens.
 */
interface Remembered {
  code?: string;
  phone?: string;
  /** The admin page to go back to after signing in. */
  admin?: string;
  /** The class an admin chose to enter, by id. */
  meeting?: string;
  challenge?: OtpChallenge & { sentAt: number };
}

const KEY = 'musa-join';

export function remembered(): Remembered {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

/** Undefined removes. */
export function remember(change: Remembered): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...remembered(), ...change }));
  } catch {
    // Private windows can refuse; the site works without it.
  }
}
