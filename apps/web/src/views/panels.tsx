'use client';

import {
  Copy,
  Link,
  Lock,
  LockOpen,
  MessagesSquare,
  MicOff,
  SendHorizontal,
  Share2,
  UserMinus,
  X,
} from 'lucide-react';
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from 'react';
import { type Api, Failure, type MeetingDetail, type SharedJoinCode } from '@/lib/api';
import { classTime, timeOfDay } from '@/lib/time';
import { CHAT_MAX, type ChatMessage } from '@/room/chat';
import { orderPeople, type Person } from '@/room/people';
import type { RoomSession, RoomView } from '@/room/room-session';
import { Button, Dialog, Field } from './parts';
import { Avatar } from './tiles';

/** Beside the class on a laptop, over it on a phone. Escape closes it. */
function Panel({
  title,
  onClose,
  children,
  foot,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section
      className="panel"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div className="panel__head">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={20} aria-hidden />
        </button>
      </div>
      {children}
      {foot && <div className="panel__foot">{foot}</div>}
    </section>
  );
}

export function ChatPanel({
  session,
  messages,
  onClose,
}: {
  session: RoomSession;
  messages: ChatMessage[];
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const newest = messages.at(-1)?.id;

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [newest]);

  async function send(event: SubmitEvent) {
    event.preventDefault();
    if (text.trim() === '') return;
    if (await session.sendChat(text)) {
      setText('');
      setError(null);
    } else {
      setError('Your message wasn’t sent. Try again.');
    }
  }

  return (
    <Panel
      title="Class chat"
      onClose={onClose}
      foot={
        <form className="chat-form" onSubmit={(event) => void send(event)}>
          <Field
            label="Message"
            hideLabel
            placeholder="Write a message"
            value={text}
            error={error}
            maxLength={CHAT_MAX}
            autoComplete="off"
            enterKeyHint="send"
            onChange={(event) => setText(event.target.value)}
          />
          <button type="submit" className="icon-button" aria-label="Send">
            <SendHorizontal size={20} aria-hidden />
          </button>
        </form>
      }
    >
      <div className="panel__body" ref={list} role="log" aria-label="Messages" tabIndex={0}>
        <p className="note">
          Everyone in the class sees your messages. They aren’t saved after the class.
        </p>
        {messages.length === 0 && (
          <div className="empty">
            <MessagesSquare size={28} aria-hidden />
            <p className="strong">No messages yet</p>
            <p>Ask a question or say hello.</p>
          </div>
        )}
        {messages.map((message) => (
          <div key={message.id} className={message.mine ? 'bubble bubble--mine' : 'bubble'}>
            <p className="bubble__by">
              {message.mine ? 'You' : message.senderName} · {timeOfDay(message.sentAt)}
            </p>
            <p className="bubble__text">{message.text}</p>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function PeoplePanel({
  session,
  view,
  canShare,
  onShare,
  onClose,
}: {
  session: RoomSession;
  view: RoomView;
  canShare: boolean;
  onShare: () => void;
  onClose: () => void;
}) {
  const [removing, setRemoving] = useState<Person | null>(null);
  return (
    <Panel title={`In the class · ${view.people.length}`} onClose={onClose}>
      <div className="panel__body">
        {session.asHost && (
          <div className="host-tools">
            {canShare && (
              <Button
                wide
                compact
                look="secondary"
                icon={<Share2 size={18} aria-hidden />}
                onClick={onShare}
              >
                Share link and code
              </Button>
            )}
            <Button
              wide
              compact
              look="secondary"
              icon={<MicOff size={18} aria-hidden />}
              onClick={() => void session.muteAll()}
            >
              Mute all students
            </Button>
            <Button
              wide
              compact
              look="secondary"
              icon={
                view.locked ? <LockOpen size={18} aria-hidden /> : <Lock size={18} aria-hidden />
              }
              onClick={() => void session.toggleLock()}
            >
              {view.locked ? 'Unlock the class' : 'Lock the class'}
            </Button>
          </div>
        )}
        <ul>
          {orderPeople(view.people).map((person) => (
            <li key={person.identity} className="person">
              <Avatar name={person.name} photoUrl={person.photoUrl} />
              <div className="person__text">
                <p className="person__name">
                  {person.name}
                  {person.isLocal ? ' (you)' : ''}
                </p>
                <p className="note">
                  {person.isHost ? 'Host · ' : ''}
                  {person.micOn ? 'Microphone on' : 'Muted'}
                </p>
              </div>
              {session.asHost && !person.isHost && !person.isLocal && (
                <>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Mute ${person.name}`}
                    title={`Mute ${person.name}`}
                    disabled={!person.micOn}
                    onClick={() => void session.mute(person)}
                  >
                    <MicOff size={18} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${person.name}`}
                    title={`Remove ${person.name}`}
                    onClick={() => setRemoving(person)}
                  >
                    <UserMinus size={18} aria-hidden />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      {removing && (
        <Dialog title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p className="note">They leave the class now. They can join again with the code.</p>
          <div className="actions">
            <Button
              wide
              look="danger"
              onClick={() => {
                void session.remove(removing);
                setRemoving(null);
              }}
            >
              Remove
            </Button>
            <Button wide look="plain" onClick={() => setRemoving(null)}>
              Keep
            </Button>
          </div>
        </Dialog>
      )}
    </Panel>
  );
}

/** Hosts: the class's link and code, to send to the group. */
export function ShareDialog({
  api,
  meeting,
  onClose,
}: {
  api: Api;
  meeting: MeetingDetail;
  onClose: () => void;
}) {
  const [shared, setShared] = useState<SharedJoinCode | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    api
      .sharedCode(meeting.id)
      .then(setShared)
      .catch((error: unknown) =>
        setSaid(error instanceof Failure ? error.message : 'Something went wrong.'),
      );
  }, [api, meeting.id]);

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setSaid(done);
    } catch {
      setSaid('This browser didn’t allow copying. Select the text instead.');
    }
  }

  const code = shared?.code ?? null;
  const link = shared?.link ?? null;
  const when = classTime(meeting.startsAt, meeting.endsAt);

  return (
    <Dialog title="Share link and code" onClose={onClose}>
      {!shared && !said && <p className="note">Loading…</p>}
      {shared && !code && (
        <p>
          {shared.active
            ? 'This code was made before codes could be shown again. Make a new one in the app to share it.'
            : 'No code works for this class. Make a new one in the app to share it.'}
        </p>
      )}
      {code && (
        <>
          <div className="code-card">
            <p className="code-card__code">{code}</p>
            {link && <p className="code-card__link">{link.replace(/^https?:\/\//, '')}</p>}
          </div>
          <div className="actions">
            {link && (
              <Button
                wide
                icon={<Link size={18} aria-hidden />}
                onClick={() =>
                  void copy(
                    `Join “${meeting.title}” (${when}):\n${link}\nOr enter the code ${code} in the Musa Theory app.`,
                    'Invitation copied. Paste it into your group chat.',
                  )
                }
              >
                Copy invitation
              </Button>
            )}
            <Button
              wide
              look="secondary"
              icon={<Copy size={18} aria-hidden />}
              onClick={() => void copy(code, 'Code copied.')}
            >
              Copy code
            </Button>
          </div>
          <p className="note">Only approved students in the group can join with it.</p>
        </>
      )}
      <p role="status" className="note strong">
        {said}
      </p>
      <Button look="plain" onClick={onClose}>
        Close
      </Button>
    </Dialog>
  );
}
