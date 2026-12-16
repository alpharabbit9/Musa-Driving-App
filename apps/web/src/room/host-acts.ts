/** What a host did to this person's microphone or camera. */
export type HostAct = 'muted' | 'blocked' | 'allowed';

/**
 * Notices when a host mutes or limits this person, by comparing what the room says with what they
 * asked for (the app's HostActWatch). One for the microphone, one for the camera.
 */
export class HostActWatch {
  private allowed: boolean | null = null;
  private on = false;

  /** `settled` is false while this page is changing the device or reconnecting. */
  update(now: {
    allowed: boolean;
    on: boolean;
    wanted: boolean;
    settled: boolean;
  }): HostAct | null {
    if (!now.settled) return null;
    const { allowed: wasAllowed, on: wasOn } = this;
    this.allowed = now.allowed;
    this.on = now.on;
    if (wasAllowed !== null && wasAllowed !== now.allowed)
      return now.allowed ? 'allowed' : 'blocked';
    return wasOn && !now.on && now.wanted && now.allowed ? 'muted' : null;
  }

  /** A new connection starts from what it finds. */
  reset(): void {
    this.allowed = null;
    this.on = false;
  }
}

export function describeHostActs(mic: HostAct | null, camera: HostAct | null): string | null {
  if (mic === 'blocked' && camera === 'blocked') {
    return 'A host turned off your microphone and camera.';
  }
  if (mic === 'blocked') return 'A host turned off your microphone.';
  if (camera === 'blocked') return 'A host turned off your camera.';
  if (mic === 'muted') return 'A host muted you. Select Mic when you want to speak.';
  if (camera === 'muted') return 'A host turned off your camera.';
  if (mic === 'allowed') return 'You can use your microphone again.';
  if (camera === 'allowed') return 'You can use your camera again.';
  return null;
}
