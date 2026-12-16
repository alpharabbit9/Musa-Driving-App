'use client';

import type { VideoTrack } from 'livekit-client';
import { Crown, MicOff, ScreenShare } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { initials } from '@/lib/names';
import type { Person } from '@/room/people';

/** Plays a LiveKit video track. Its sound plays elsewhere (RoomSession). */
export function Picture({ track }: { track: VideoTrack }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  return <video ref={video} autoPlay playsInline muted aria-hidden />;
}

export function Avatar({
  name,
  photoUrl = null,
  large = false,
}: {
  name: string;
  photoUrl?: string | null;
  large?: boolean;
}) {
  // Photo links expire; a broken one falls back to initials.
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className={large ? 'avatar avatar--large' : 'avatar'} aria-hidden>
      {photoUrl && broken !== photoUrl ? (
        <img
          src={photoUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setBroken(photoUrl)}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/** One person, or the screen they share. */
export function PersonTile({
  person,
  showScreen = false,
  large = false,
}: {
  person: Person;
  showScreen?: boolean;
  large?: boolean;
}) {
  const track = showScreen ? person.screen : person.camera;
  const names = ['person-tile'];
  if (showScreen) names.push('person-tile--screen');
  else {
    if (person.isSpeaking) names.push('person-tile--speaking');
    if (person.isLocal) names.push('person-tile--mirror');
  }
  const who = person.isLocal ? 'You' : person.name;
  return (
    <div className={names.join(' ')}>
      {track ? (
        <Picture track={track} />
      ) : (
        <Avatar name={person.name} photoUrl={person.photoUrl} large={large} />
      )}
      <p className="name-chip">
        {showScreen && <ScreenShare size={14} aria-hidden />}
        {!showScreen && !person.micOn && <MicOff size={14} role="img" aria-label="Muted" />}
        {large && !showScreen && person.isHost && <Crown size={14} role="img" aria-label="Host" />}
        <span>{showScreen ? `${who} · screen` : who}</span>
      </p>
    </div>
  );
}
