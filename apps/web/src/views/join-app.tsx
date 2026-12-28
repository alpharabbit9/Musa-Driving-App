'use client';

import { Ban, CircleX, Clock, Globe, Smartphone, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  Api,
  endsSession,
  Failure,
  isAdmin,
  type JoinEligibility,
  type Me,
  type MeetingDetail,
} from '@/lib/api';
import { codeFromPath } from '@/lib/join-code';
import { remember, remembered } from '@/lib/memory';
import { classTime, moment } from '@/lib/time';
import { RoomSession } from '@/room/room-session';
import { AdminScene } from './admin-scene';
import { ClassPage } from './class-page';
import { Button, Message, Page, TopLink } from './parts';
import {
  type Challenge,
  CodeForm,
  keepChallenge,
  NameForm,
  OtpForm,
  PendingPage,
  PhoneForm,
} from './sign-in';

type View =
  | { name: 'loading' }
  | { name: 'offline' }
  | { name: 'code'; error: string | null }
  | { name: 'phone'; notice: string | null }
  | { name: 'otp'; challenge: Challenge }
  | { name: 'register' }
  | { name: 'pending'; person: string | null }
  | { name: 'blocked'; failure: Failure }
  | { name: 'refused'; result: JoinEligibility }
  | { name: 'class'; meeting: MeetingDetail; session: RoomSession };

/** A closed tab stops blocking the app after 30 minutes (ADR-006); an open one never does. */
const KEEP_ALIVE_MS = 10 * 60_000;

/**
 * The whole website: a code or link, signing in (or asking to be approved), the checks, the class
 * room. The code and who is signed in decide which page shows.
 */
export function JoinApp() {
  const [api] = useState(() => new Api());
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<View>({ name: 'loading' });

  const check = useCallback(
    async (code: string) => {
      try {
        const result = await api.joinByCode(code);
        if (!result.eligible) {
          setView({ name: 'refused', result });
          return;
        }
        const meeting = await api.meeting(result.meeting.id);
        setView({ name: 'class', meeting, session: new RoomSession(api, meeting, code) });
      } catch (error) {
        if (!(error instanceof Failure)) throw error;
        // The session or account ended: `whenSignedOut` has already shown the right page.
        if (endsSession(error)) return;
        if (error.code === 'NETWORK') setView({ name: 'offline' });
        else setView({ name: 'code', error: error.message });
      }
    },
    [api],
  );

  /** An admin's own way in, from a class in the admin pages: hosts need no code. */
  const openRoom = useCallback(
    async (id: string) => {
      try {
        const meeting = await api.meeting(id);
        setView({ name: 'class', meeting, session: new RoomSession(api, meeting, null) });
      } catch (error) {
        if (!(error instanceof Failure)) throw error;
        if (endsSession(error)) return;
        if (error.code === 'NETWORK') setView({ name: 'offline' });
        else {
          remember({ meeting: undefined });
          setView({ name: 'code', error: error.message });
        }
      }
    },
    [api],
  );

  /** Where a signed-in person goes next. */
  const enter = useCallback(
    async (person: Me) => {
      const { user, session } = person;
      if (user.status === 'PENDING_APPROVAL') {
        setMe(person);
        setView(user.name ? { name: 'pending', person: user.name } : { name: 'register' });
        return;
      }
      if (session.scope !== 'FULL') {
        // Approved since this waiting session began: a full one needs a new sign-in.
        await api.signOut().catch(() => undefined);
        setMe(null);
        setView({ name: 'phone', notice: APPROVED });
        return;
      }
      setMe(person);
      const { code, admin, meeting } = remembered();
      const toAdmin = !code && !meeting && isAdmin(person) && location.hash !== CODE_HASH;
      if (toAdmin) {
        // Still remembered, so this page keeps its look until the admin pages open and forget it.
        location.replace(admin ?? '/admin');
        return;
      }
      remember({ admin: undefined });
      if (code) await check(code);
      else if (!isAdmin(person)) setView({ name: 'code', error: admin ? NOT_ADMIN : null });
      else if (meeting) await openRoom(meeting);
      else setView({ name: 'code', error: null });
    },
    [api, check, openRoom],
  );

  const open = useCallback(async () => {
    const linked = codeFromPath(location.pathname);
    if (linked) remember({ code: linked, admin: undefined, meeting: undefined });
    // The code stays out of the address bar, the history and anything that reads them.
    if (location.pathname !== '/') history.replaceState(null, '', '/');
    try {
      await enter(await api.refresh());
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      const { code, admin, challenge } = remembered();
      if (error.code === 'NETWORK') setView({ name: 'offline' });
      else if (isBlock(error)) setView({ name: 'blocked', failure: error });
      else if (challenge && Date.parse(challenge.expiresAt) > Date.now()) {
        setView({ name: 'otp', challenge });
      } else {
        setView(code || admin ? { name: 'phone', notice: null } : { name: 'code', error: null });
      }
    }
  }, [api, enter]);

  useEffect(
    () =>
      api.whenSignedOut((failure) => {
        setMe(null);
        setView((now) => {
          if (now.name === 'class') now.session.dispose();
          return isBlock(failure)
            ? { name: 'blocked', failure }
            : { name: 'phone', notice: signedOutNotice(failure) };
        });
      }),
    [api],
  );

  useEffect(() => {
    const timer = setTimeout(() => void open());
    return () => clearTimeout(timer);
  }, [open]);

  // Keeps this session from being taken over, and the token fresh, while the page is open.
  const signedIn = me !== null;
  useEffect(() => {
    if (!signedIn) return;
    const timer = setInterval(() => void api.keepAlive(), KEEP_ALIVE_MS);
    return () => clearInterval(timer);
  }, [api, signedIn]);

  async function signOut() {
    if (view.name === 'class') view.session.dispose();
    await api.signOut().catch(() => undefined);
    keepChallenge(undefined);
    setMe(null);
    setView(remembered().code ? { name: 'phone', notice: null } : { name: 'code', error: null });
  }

  /** Forgets this class and asks for another code, or goes back to the admin pages. */
  function another() {
    if (view.name === 'class') view.session.dispose();
    const { meeting } = remembered();
    remember({ code: undefined, meeting: undefined });
    if (meeting) {
      location.assign(`/admin/classes/${meeting}`);
      return;
    }
    setView({ name: 'code', error: null });
  }

  const onApproved = useCallback(() => {
    void api.signOut().catch(() => undefined);
    setMe(null);
    setView({ name: 'phone', notice: APPROVED });
  }, [api]);

  if (view.name === 'class') {
    return (
      <ClassPage
        key={view.meeting.id}
        {...view}
        api={api}
        me={me}
        onDone={another}
        fromAdmin={remembered().meeting !== undefined}
      />
    );
  }

  const account = signedIn && view.name !== 'pending' && view.name !== 'register' && (
    <button type="button" className="link" onClick={() => void signOut()}>
      Sign out {me.user.name ?? ''}
    </button>
  );

  // Signing in on the way to the admin pages. Not while loading: the server's page can't know.
  const forAdmin =
    (view.name === 'phone' || view.name === 'otp' || view.name === 'blocked') &&
    !remembered().code &&
    remembered().admin !== undefined;

  return (
    <Page
      name={view.name}
      scene={forAdmin && <AdminScene />}
      top={
        view.name === 'code' &&
        (!me || isAdmin(me)) && <TopLink href="/admin">{me ? 'Admin pages' : 'Sign in'}</TopLink>
      }
      foot={
        <>
          {account}
          {forAdmin && (
            <button
              type="button"
              className="link"
              onClick={() => {
                keepChallenge(undefined);
                remember({ admin: undefined });
                setView({ name: 'code', error: null });
              }}
            >
              Join a class instead
            </button>
          )}
        </>
      }
    >
      {view.name === 'loading' && <Loading />}
      {view.name === 'offline' && (
        <Message
          icon={<WifiOff size={28} />}
          tone="warning"
          title="No connection"
          actions={
            <Button
              wide
              onClick={() => {
                setView({ name: 'loading' });
                void open();
              }}
            >
              Try again
            </Button>
          }
        >
          <p className="lead">We can’t reach the server. Check your internet connection.</p>
        </Message>
      )}
      {view.name === 'code' && (
        <CodeForm
          initial={remembered().code ?? ''}
          error={view.error}
          key={view.error}
          onCode={async (code) => {
            remember({ code });
            if (signedIn) await check(code);
            else setView({ name: 'phone', notice: null });
          }}
        />
      )}
      {view.name === 'phone' && (
        <PhoneForm
          api={api}
          initial={remembered().phone ?? ''}
          notice={view.notice}
          forAdmin={forAdmin}
          onSent={(challenge) => {
            keepChallenge(challenge);
            setView({ name: 'otp', challenge });
          }}
        />
      )}
      {view.name === 'otp' && (
        <OtpForm
          key={view.challenge.challengeId}
          api={api}
          challenge={view.challenge}
          forAdmin={forAdmin}
          onSignedIn={async (person) => {
            keepChallenge(undefined);
            await enter(person);
          }}
          onBlocked={(failure) => {
            if (!isBlock(failure)) return false;
            keepChallenge(undefined);
            setView({ name: 'blocked', failure });
            return true;
          }}
          onResent={(challenge) => {
            keepChallenge(challenge);
            setView({ name: 'otp', challenge });
          }}
          onChangeNumber={() => {
            keepChallenge(undefined);
            setView({ name: 'phone', notice: null });
          }}
        />
      )}
      {view.name === 'register' && (
        <NameForm
          api={api}
          onSent={(person) => setView({ name: 'pending', person })}
          onSignOut={() => void signOut()}
        />
      )}
      {view.name === 'pending' && (
        <PendingPage
          api={api}
          name={view.person}
          onApproved={onApproved}
          onSignOut={() => void signOut()}
        />
      )}
      {view.name === 'blocked' && (
        <Blocked failure={view.failure} onBack={() => setView({ name: 'phone', notice: null })} />
      )}
      {view.name === 'refused' && (
        <Refused
          result={view.result}
          onRetry={() => check(remembered().code ?? '')}
          onAnother={another}
        />
      )}
    </Page>
  );
}

function Loading() {
  return (
    <div className="message" role="status">
      <span className="spinner spinner--large" aria-hidden />
      <span className="visually-hidden">Loading</span>
    </div>
  );
}

/** The API checked the code and said no, with its reason in plain words. */
function Refused({
  result,
  onRetry,
  onAnother,
}: {
  result: JoinEligibility;
  onRetry: () => Promise<void>;
  onAnother: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const early = result.reason === 'NOT_OPEN_YET';
  // These can change while the person waits; the rest can't.
  const retry = early || result.reason === 'MEETING_LOCKED' || result.reason === 'MEETING_FULL';
  return (
    <Message
      icon={early ? <Clock size={28} /> : <CircleX size={28} />}
      tone={early ? 'info' : 'danger'}
      title={early ? 'Not open yet' : 'You can’t join this class'}
      actions={
        <>
          {retry && (
            <Button
              wide
              busy={busy}
              onClick={() => {
                setBusy(true);
                void onRetry().finally(() => setBusy(false));
              }}
            >
              Try again
            </Button>
          )}
          <Button wide look="secondary" onClick={onAnother}>
            Use another code
          </Button>
        </>
      }
    >
      <p className="lead">
        <span className="strong">{result.meeting.title}</span>
        <br />
        {classTime(result.meeting.startsAt, result.meeting.endsAt)}
      </p>
      <p className="lead">{result.message}</p>
      {early && result.opensAt && <p className="lead">Opens {moment(result.opensAt)}.</p>}
    </Message>
  );
}

/** The admin pages' way to the code form; without it, this page sends admins to them. */
const CODE_HASH = '#code';

const NOT_ADMIN =
  'The admin pages are for the school’s admins. Enter a class code to join a class.';

const APPROVED = 'You’re approved. Sign in once more to join your class.';

const BLOCKS = [
  'ACTIVE_SESSION_EXISTS',
  'ACCOUNT_REJECTED',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_DEACTIVATED',
];

const isBlock = (failure: Failure) => BLOCKS.includes(failure.code);

function Blocked({ failure, onBack }: { failure: Failure; onBack: () => void }) {
  const reason = failure.detail('reason');
  const { icon, tone, title, message } = blockedCopy(failure);
  return (
    <Message
      icon={icon}
      tone={tone}
      title={title}
      actions={
        <Button wide onClick={onBack}>
          Back to sign in
        </Button>
      }
    >
      <p className="lead">{message}</p>
      {typeof reason === 'string' && reason.trim() !== '' && (
        <div className="reason">
          <p className="strong">Reason from the school</p>
          <p>{reason}</p>
        </div>
      )}
    </Message>
  );
}

function blockedCopy(failure: Failure) {
  switch (failure.code) {
    case 'ACTIVE_SESSION_EXISTS':
      return failure.detail('signedInOn') === 'WEB'
        ? {
            icon: <Globe size={28} />,
            tone: 'warning' as const,
            title: 'Signed in on another browser',
            message:
              'You can use one browser at a time. Sign out there, or close that page and try again in 30 minutes.',
          }
        : {
            icon: <Smartphone size={28} />,
            tone: 'warning' as const,
            title: 'You’re signed in on the app',
            message:
              'You can use one device at a time. Join your class in the Musa Theory app, or sign out there first.',
          };
    case 'ACCOUNT_REJECTED':
      return {
        icon: <CircleX size={28} />,
        tone: 'danger' as const,
        title: 'Registration not approved',
        message:
          'The school didn’t approve your registration. If you think this is a mistake, contact the school.',
      };
    case 'ACCOUNT_SUSPENDED':
      return {
        icon: <Ban size={28} />,
        tone: 'danger' as const,
        title: 'Account suspended',
        message: 'The school has suspended your account. Contact the school to get access again.',
      };
    default:
      return {
        icon: <Ban size={28} />,
        tone: 'danger' as const,
        title: 'Account deactivated',
        message: 'This account is no longer active. Contact the school if you need access again.',
      };
  }
}

/** The same words as the app's sign-in notices (auth_controller.dart). */
function signedOutNotice(failure: Failure): string {
  switch (failure.detail('reason')) {
    case 'ADMIN_REVOKED':
      return 'The school signed you out. Sign in again to continue.';
    case 'ACCOUNT_STATUS_CHANGED':
      return 'Your account has changed. Please sign in again.';
    case 'SUPERSEDED':
      return 'You signed in on another device. Sign in again to use this one.';
    default:
      return 'Your session has ended. Please sign in again.';
  }
}
