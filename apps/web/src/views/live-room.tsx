'use client';

import {
  Grid2x2,
  MessageCircle,
  Mic,
  MicOff,
  PanelTop,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Users,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { orderPeople, pickStage, stripPeople } from '@/room/people';
import type { RoomView } from '@/room/room-session';
import type { ClassProps } from './class-page';
import { ChatPanel, PeoplePanel, ShareDialog } from './panels';
import { Button, Dialog } from './parts';
import { PersonTile } from './tiles';

type Panel = 'chat' | 'people';

/** In the class (S5 / I7): the picture, everyone else, the controls, and chat or people beside. */
export function LiveRoom({ api, meeting, session, view }: ClassProps & { view: RoomView }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [grid, setGrid] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const peopleButton = useRef<HTMLButtonElement>(null);
  const { people } = view;
  const stage = pickStage(people);
  const strip = stripPeople(people, stage);
  const layoutLabel = grid ? 'Show the speaker large' : 'Show everyone in a grid';

  useEffect(() => heading.current?.focus(), []);

  function show(next: Panel | null) {
    session.setChatOpen(next === 'chat');
    // Back to the button that opened it, for keyboards and screen readers.
    if (next === null) (panel === 'chat' ? chatButton : peopleButton).current?.focus();
    setPanel(next);
  }
  const toggle = (which: Panel) => show(panel === which ? null : which);

  return (
    <main className={`room obsidian${panel ? ' room--panel' : ''}`}>
      <header className="room__head">
        <div className="room__title">
          <h1 ref={heading} tabIndex={-1}>
            {meeting.title}
          </h1>
          <p className="note">
            {people.length === 1 ? 'Only you so far' : `${people.length} people`}
            {view.locked ? ' · Locked' : ''}
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={layoutLabel}
          title={layoutLabel}
          onClick={() => setGrid(!grid)}
        >
          {grid ? <PanelTop size={20} aria-hidden /> : <Grid2x2 size={20} aria-hidden />}
        </button>
        <Button
          look="danger"
          compact
          icon={<PhoneOff size={18} aria-hidden />}
          onClick={() => setLeaving(true)}
        >
          Leave
        </Button>
      </header>

      {view.soundBlocked ? (
        <div className="room__banner">
          <span>Your browser has paused the sound.</span>
          <Button
            compact
            icon={<Volume2 size={18} aria-hidden />}
            onClick={() => session.playSound()}
          >
            Play sound
          </Button>
        </div>
      ) : (
        (view.reconnecting || view.weakConnection) && (
          <div className="room__banner" role="status">
            <span>
              {view.reconnecting
                ? 'Reconnecting…'
                : 'Your connection is weak. Turning your camera off can help.'}
            </span>
          </div>
        )
      )}

      {grid ? (
        <div className="room__body room__body--grid">
          {orderPeople(people).map((person) => (
            <PersonTile key={person.identity} person={person} large />
          ))}
        </div>
      ) : (
        <div className="room__body room__body--speaker">
          {stage?.kind === 'own-screen' && (
            <div className="person-tile">
              <div className="sharing-note">
                <ScreenShare size={32} aria-hidden />
                <p className="strong">You’re sharing your screen</p>
                <Button compact look="secondary" onClick={() => void session.toggleShare()}>
                  Stop sharing
                </Button>
              </div>
            </div>
          )}
          {stage && stage.kind !== 'own-screen' && (
            <PersonTile person={stage.person} showScreen={stage.kind === 'screen'} large />
          )}
          {strip.length > 0 && (
            <div className="strip" role="group" aria-label="Others in the class" tabIndex={0}>
              {strip.map((person) => (
                <PersonTile key={person.identity} person={person} />
              ))}
            </div>
          )}
        </div>
      )}

      {panel === 'chat' && (
        <ChatPanel session={session} messages={view.messages} onClose={() => show(null)} />
      )}
      {panel === 'people' && (
        <PeoplePanel
          session={session}
          view={view}
          canShare={meeting.viewer.canManage}
          onShare={() => setSharing(true)}
          onClose={() => show(null)}
        />
      )}

      <div className="controls" role="group" aria-label="Class controls">
        <Control
          label="Mic"
          name={view.canMic ? 'Mic' : 'Mic, turned off by the host'}
          icon={view.micOn ? <Mic size={20} /> : <MicOff size={20} />}
          pressed={view.micOn}
          disabled={!view.canMic || view.busy}
          onClick={() => void session.toggleMic()}
        />
        <Control
          label="Camera"
          name={view.canCamera ? 'Camera' : 'Camera, turned off by the host'}
          icon={view.cameraOn ? <Video size={20} /> : <VideoOff size={20} />}
          pressed={view.cameraOn}
          disabled={!view.canCamera || view.busy}
          onClick={() => void session.toggleCamera()}
        />
        {view.canShare && (
          <Control
            label="Share"
            name="Share your screen"
            icon={view.sharing ? <ScreenShareOff size={20} /> : <ScreenShare size={20} />}
            pressed={view.sharing}
            disabled={view.busy}
            onClick={() => void session.toggleShare()}
          />
        )}
        <Control
          ref={chatButton}
          label="Chat"
          name={view.unread > 0 ? `Chat, ${view.unread} new` : 'Chat'}
          icon={<MessageCircle size={20} />}
          expanded={panel === 'chat'}
          badge={view.unread}
          onClick={() => toggle('chat')}
        />
        <Control
          ref={peopleButton}
          label="People"
          name={`People, ${people.length}`}
          icon={<Users size={20} />}
          expanded={panel === 'people'}
          onClick={() => toggle('people')}
        />
      </div>

      {/* Always present, so each new message is announced. */}
      <div role="status">
        {view.notice && <Notice key={view.notice.id} text={view.notice.text} />}
      </div>

      {sharing && <ShareDialog api={api} meeting={meeting} onClose={() => setSharing(false)} />}
      {leaving && (
        <Dialog
          title={session.asHost ? 'Leave or end the class?' : 'Leave the class?'}
          onClose={() => setLeaving(false)}
        >
          <p className="note">
            {session.asHost
              ? 'If you just leave, the class stays live and you can come back.'
              : 'You can come back while it’s live.'}
          </p>
          <div className="actions">
            {session.asHost && (
              <Button
                wide
                look="danger"
                onClick={() => {
                  setLeaving(false);
                  void session.endForEveryone();
                }}
              >
                End class for everyone
              </Button>
            )}
            <Button
              wide
              look={session.asHost ? 'secondary' : 'danger'}
              onClick={() => session.leave()}
            >
              {session.asHost ? 'Just leave' : 'Leave class'}
            </Button>
            <Button wide look="plain" onClick={() => setLeaving(false)}>
              Stay
            </Button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

function Control({
  label,
  name,
  icon,
  pressed,
  expanded,
  badge = 0,
  disabled = false,
  onClick,
  ref,
}: {
  label: string;
  name: string;
  icon: ReactNode;
  pressed?: boolean;
  expanded?: boolean;
  badge?: number;
  disabled?: boolean;
  onClick: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className="control"
      aria-label={name}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="control__icon" aria-hidden>
        {icon}
      </span>
      <span aria-hidden>{label}</span>
      {badge > 0 && (
        <span className="control__badge" aria-hidden>
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </button>
  );
}

const NOTICE_MS = 6_000;

/** Mounted anew for each message, so it always shows for its full time. */
function Notice({ text }: { text: string }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setShown(false), NOTICE_MS);
    return () => clearTimeout(timer);
  }, []);
  return shown ? <p className="toast enter">{text}</p> : null;
}
