'use client';

import {
  CircleAlert,
  CircleCheck,
  DoorOpen,
  LogIn,
  Mic,
  Play,
  RotateCw,
  Smartphone,
  UserX,
  Video,
  VideoOff,
} from 'lucide-react';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import type { Api, Me, MeetingDetail } from '@/lib/api';
import { classTime } from '@/lib/time';
import type { DeviceAccess, Exit, RoomSession, RoomView } from '@/room/room-session';
import { LiveRoom } from './live-room';
import { ShareDialog } from './panels';
import { Button, Message, Page, Title, type Tone } from './parts';
import { Avatar, Picture } from './tiles';

export interface ClassProps {
  api: Api;
  me: Me | null;
  meeting: MeetingDetail;
  session: RoomSession;
  /** Finished with this class: back to the code page, or to the admin pages. */
  onDone: () => void;
  /** They came from the admin pages, so `onDone` goes back there. */
  fromAdmin: boolean;
}

const TO_ADMIN = 'Back to the admin pages';

/** One class, from the camera check to the end (S5 / I7 in the app). Always Obsidian Glass. */
export function ClassPage(props: ClassProps) {
  const { meeting, session, onDone, fromAdmin } = props;
  const view = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);

  if (!meeting.features.videoEnabled) {
    return (
      <Page obsidian>
        <Message
          icon={<VideoOff size={28} />}
          title="Video classes aren’t on yet"
          actions={
            <Button wide look="secondary" onClick={onDone}>
              {fromAdmin ? TO_ADMIN : 'Use another code'}
            </Button>
          }
        >
          <p className="lead">Your code is right. Your instructor will tell you when to join.</p>
        </Message>
      </Page>
    );
  }

  switch (view.phase) {
    case 'live':
      return <LiveRoom {...props} view={view} />;
    case 'rejoining':
      return (
        <Page obsidian key="rejoining">
          <div className="message" role="status">
            <span className="spinner spinner--large" aria-hidden />
            <div>
              <Title>Reconnecting</Title>
              <p className="lead">The connection dropped. We’re getting you back in.</p>
            </div>
            <Button look="secondary" onClick={() => session.leave()}>
              Leave class
            </Button>
          </div>
        </Page>
      );
    case 'closed':
      return (
        <Page obsidian key="closed">
          <Closed
            exit={view.exit ?? 'left'}
            title={meeting.title}
            onAgain={() => void session.enter()}
            onDone={onDone}
            fromAdmin={fromAdmin}
          />
        </Page>
      );
    case 'failed':
      return (
        <Page obsidian key="failed">
          <Message
            icon={<CircleAlert size={28} />}
            tone="danger"
            title="You’re not in the class"
            actions={
              <>
                <Button
                  wide
                  icon={<RotateCw size={20} aria-hidden />}
                  onClick={() => void session.enter()}
                >
                  Try again
                </Button>
                <Button wide look="secondary" onClick={onDone}>
                  {fromAdmin ? TO_ADMIN : 'Use another code'}
                </Button>
              </>
            }
          >
            <p className="lead">{view.problem}</p>
          </Message>
        </Page>
      );
    default:
      return (
        <Page obsidian wide key="pre-join">
          <PreJoin {...props} view={view} />
        </Page>
      );
  }
}

function PreJoin({
  api,
  me,
  meeting,
  session,
  view,
  onDone,
  fromAdmin,
}: ClassProps & { view: RoomView }) {
  const [sharing, setSharing] = useState(false);
  const waiting = view.phase === 'waiting';
  const joining = view.phase === 'connecting';
  const name = me?.user.name ?? 'You';
  const starts = session.asHost && meeting.status === 'SCHEDULED' && meeting.viewer.canManage;

  return (
    <div className="prejoin">
      <div className="preview">
        {view.previewCamera ? (
          <Picture track={view.previewCamera} />
        ) : (
          <div className="preview__off">
            <Avatar name={name} large />
            <span>{view.canCamera ? 'Your camera is off' : 'Cameras are off in this class'}</span>
          </div>
        )}
      </div>

      <div className="prejoin__details">
        <div>
          <p className="note">{meeting.group.name}</p>
          <Title>{meeting.title}</Title>
          <p className="lead">
            {classTime(meeting.startsAt, meeting.endsAt)} with {meeting.host.name ?? 'your host'}
          </p>
        </div>

        <div className="card card--rows">
          <Device
            name="Camera"
            icon={<Video size={20} />}
            on={view.wantCamera}
            usable={view.canCamera}
            access={view.cameraAccess}
            disabled={view.busy || joining}
            onToggle={() => void session.togglePreviewCamera()}
          />
          <Device
            name="Microphone"
            icon={<Mic size={20} />}
            on={view.wantMic}
            usable={view.canMic}
            access={view.micAccess}
            disabled={view.busy || joining}
            onToggle={() => void session.togglePreviewMic()}
          />
        </div>

        {/* Always present, so screen readers announce it when it fills. */}
        <div role="status" className="prejoin__news">
          {waiting && (
            <div className="banner">
              <span className="spinner" aria-hidden />
              <div>
                <p className="strong">Waiting for the class to start</p>
                <p>You’ll go in as soon as the instructor starts it. Keep this page open.</p>
              </div>
            </div>
          )}
          {view.notice && (
            <p className="banner banner--danger">
              <CircleAlert size={18} aria-hidden />
              {view.notice.text}
            </p>
          )}
        </div>

        <div className="actions">
          {waiting ? (
            <Button wide look="secondary" onClick={() => session.stopWaiting()}>
              Stop waiting
            </Button>
          ) : (
            <Button
              wide
              busy={joining}
              icon={starts ? <Play size={20} aria-hidden /> : <LogIn size={20} aria-hidden />}
              onClick={() => void (starts ? session.startClass() : session.enter())}
            >
              {joining ? 'Joining…' : starts ? 'Start class' : 'Enter class'}
            </Button>
          )}
          {session.asHost && meeting.viewer.canManage && (
            <Button wide look="secondary" disabled={joining} onClick={() => setSharing(true)}>
              Share link and code
            </Button>
          )}
          <Button look="plain" disabled={joining} onClick={onDone}>
            {fromAdmin ? TO_ADMIN : 'Use another code'}
          </Button>
        </div>
        {!waiting && (
          <p className="note">
            {starts
              ? 'The class goes live and students with the code can come in.'
              : session.asHost
                ? 'You join as the host.'
                : 'Your instructor sees when you join and leave.'}
          </p>
        )}
      </div>
      {sharing && <ShareDialog api={api} meeting={meeting} onClose={() => setSharing(false)} />}
    </div>
  );
}

function Device({
  name,
  icon,
  on,
  usable,
  access,
  disabled,
  onToggle,
}: {
  name: string;
  icon: ReactNode;
  on: boolean;
  usable: boolean;
  access: DeviceAccess;
  disabled: boolean;
  onToggle: () => void;
}) {
  const detail = !usable
    ? 'Turned off for students in this class'
    : access === 'blocked'
      ? 'Blocked. Allow it from the icon beside the address, then try again'
      : access === 'missing'
        ? 'None found on this device'
        : access === 'busy'
          ? 'Couldn’t open it. Close other apps using it, then try again'
          : on
            ? 'On when you go in'
            : 'Off when you go in';
  return (
    <label className="device">
      <span className="icon-tile" aria-hidden>
        {icon}
      </span>
      <span className="device__text">
        <span className="device__name">{name}</span>
        <br />
        <span className="note">{detail}</span>
      </span>
      {usable && (
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={on}
          disabled={disabled}
          onChange={onToggle}
        />
      )}
    </label>
  );
}

function Closed({
  exit,
  title,
  onAgain,
  onDone,
  fromAdmin,
}: {
  exit: Exit;
  title: string;
  onAgain: () => void;
  onDone: () => void;
  fromAdmin: boolean;
}) {
  const copy = CLOSED[exit];
  return (
    <Message
      icon={copy.icon}
      tone={copy.tone}
      title={copy.title}
      actions={
        <>
          {copy.again && (
            <Button wide icon={<LogIn size={20} aria-hidden />} onClick={onAgain}>
              Join again
            </Button>
          )}
          <Button wide look={copy.again ? 'secondary' : 'primary'} onClick={onDone}>
            {fromAdmin ? TO_ADMIN : 'Join another class'}
          </Button>
        </>
      }
    >
      <p className="lead">
        <span className="strong">{title}</span>
        <br />
        {copy.message}
      </p>
    </Message>
  );
}

const CLOSED: Record<
  Exit,
  { icon: ReactNode; tone: Tone; title: string; message: string; again: boolean }
> = {
  left: {
    icon: <DoorOpen size={28} />,
    tone: 'info',
    title: 'You left the class',
    message: 'You can come back while it’s live.',
    again: true,
  },
  ended: {
    icon: <CircleCheck size={28} />,
    tone: 'success',
    title: 'The class has finished',
    message: 'Thanks for coming. You can close this page.',
    again: false,
  },
  removed: {
    icon: <UserX size={28} />,
    tone: 'danger',
    title: 'You were removed',
    message: 'A host removed you from the class. Talk to your instructor if you need to come back.',
    again: true,
  },
  'other-device': {
    icon: <Smartphone size={28} />,
    tone: 'warning',
    title: 'You joined somewhere else',
    message: 'Your account is in the class on another page or device.',
    again: true,
  },
};
