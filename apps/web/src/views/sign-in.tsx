'use client';

import { ArrowRight, Hourglass, Info, ShieldCheck } from 'lucide-react';
import { type SubmitEvent, useEffect, useState } from 'react';
import { type Api, Failure, type Me, type OtpChallenge } from '@/lib/api';
import { codeFromText, isWholeCode } from '@/lib/join-code';
import { remember } from '@/lib/memory';
import { NAME_MAX, nameProblem, tidyName } from '@/lib/names';
import { displayPhone, toInternational } from '@/lib/phone';
import { Button, Field, Message, Title } from './parts';

export type Challenge = OtpChallenge & { sentAt: number };

const problem = (error: unknown) =>
  error instanceof Failure ? error.message : 'Something went wrong. Please try again.';

/** The class code, when the person came without a link. */
export function CodeForm({
  initial,
  error: given,
  onCode,
}: {
  initial: string;
  error: string | null;
  onCode: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState(initial);
  const [error, setError] = useState(given);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (!isWholeCode(code)) {
      setError('Enter all 8 characters of the code.');
      return;
    }
    setBusy(true);
    await onCode(code);
    setBusy(false);
  }

  return (
    <form className="card stack" onSubmit={(event) => void submit(event)} noValidate>
      <div>
        <Title focus={false}>Join your class</Title>
        <p className="lead">Enter the code your instructor sent you.</p>
      </div>
      <Field
        label="Join code"
        code
        autoFocus
        value={code}
        error={error}
        placeholder="ABCD-EFGH"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        enterKeyHint="go"
        onChange={(event) => {
          setCode(codeFromText(event.target.value));
          setError(null);
        }}
      />
      <Button type="submit" wide busy={busy}>
        Continue
      </Button>
    </form>
  );
}

export function PhoneForm({
  api,
  initial,
  notice,
  forAdmin,
  onSent,
}: {
  api: Api;
  initial: string;
  notice: string | null;
  /** On the way to the admin pages, not to a class. */
  forAdmin: boolean;
  onSent: (challenge: Challenge) => void;
}) {
  const [phone, setPhone] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    const number = toInternational(phone);
    if (!number) {
      setError('Enter a valid mobile number.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSent({ ...(await api.requestCode(number)), sentAt: Date.now() });
    } catch (failure) {
      setError(problem(failure));
      setBusy(false);
    }
  }

  return (
    <form className="card stack" onSubmit={(event) => void submit(event)} noValidate>
      <div>
        <Title focus={false}>{forAdmin ? 'Admin sign in' : 'Sign in to join'}</Title>
        <p className="lead">
          {forAdmin
            ? 'Enter your mobile number and we’ll text you a code. No password needed.'
            : 'Enter your mobile number and we’ll text you a code.'}
        </p>
      </div>
      {notice && (
        <p className="banner" role="status">
          <Info size={18} aria-hidden />
          {notice}
        </p>
      )}
      <Field
        label="Mobile number"
        type="tel"
        autoFocus
        value={phone}
        error={error}
        help="For a number outside the UK, start with + and the country code."
        placeholder="07700 900123"
        autoComplete="tel"
        enterKeyHint="send"
        onChange={(event) => {
          setPhone(event.target.value);
          setError(null);
        }}
      />
      <Button type="submit" wide busy={busy} onward={forAdmin}>
        Send code
        {!forAdmin && <ArrowRight size={20} aria-hidden />}
      </Button>
      {forAdmin ? (
        <p className="note note--icon">
          <ShieldCheck size={18} aria-hidden />
          Only the school’s admins can open the admin pages.
        </p>
      ) : (
        <p className="note">
          New to the school? Sign in with your number and ask to be approved. Only approved students
          can join a class.
        </p>
      )}
    </form>
  );
}

export function OtpForm({
  api,
  challenge,
  forAdmin,
  onSignedIn,
  onBlocked,
  onResent,
  onChangeNumber,
}: {
  api: Api;
  challenge: Challenge;
  /** On the way to the admin pages, not to a class. */
  forAdmin: boolean;
  onSignedIn: (me: Me) => Promise<void>;
  /** The number is right but this account can't come in. */
  onBlocked: (failure: Failure) => boolean;
  onResent: (challenge: Challenge) => void;
  onChangeNumber: () => void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wait = useCountdown(challenge.sentAt + challenge.resendAfterSeconds * 1000);

  async function verify(value: string) {
    if (busy) return;
    if (value.length !== challenge.codeLength) {
      setError(`Enter the ${challenge.codeLength}-digit code.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSignedIn(await api.verify(challenge.challengeId, value));
    } catch (failure) {
      if (failure instanceof Failure && onBlocked(failure)) return;
      setCode('');
      setError(otpProblem(failure));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setCode('');
    try {
      onResent({ ...(await api.requestCode(challenge.phoneE164)), sentAt: Date.now() });
    } catch (failure) {
      setError(problem(failure));
    }
  }

  return (
    <form
      className="card stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void verify(code);
      }}
    >
      <div>
        <Title focus={false}>Enter your code</Title>
        <p className="lead">
          We sent a {challenge.codeLength}-digit code to{' '}
          <span className="strong number">{displayPhone(challenge.phoneE164)}</span>.
        </p>
      </div>
      <Field
        label="Code from the text message"
        code
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        value={code}
        error={error}
        enterKeyHint="go"
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, challenge.codeLength);
          setCode(digits);
          setError(null);
          if (digits.length === challenge.codeLength) void verify(digits);
        }}
      />
      <Button type="submit" wide busy={busy} onward={forAdmin}>
        Continue
      </Button>
      <div className="actions">
        <Button look="plain" disabled={wait > 0} onClick={() => void resend()}>
          {wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
        </Button>
        <Button look="plain" onClick={onChangeNumber}>
          Change number
        </Button>
      </div>
    </form>
  );
}

function otpProblem(error: unknown): string {
  if (!(error instanceof Failure)) return problem(error);
  switch (error.code) {
    case 'OTP_INVALID': {
      const left = error.detail('attemptsRemaining');
      return typeof left === 'number'
        ? `That code isn’t right. You have ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
        : 'That code isn’t right. Check it and try again.';
    }
    case 'OTP_EXPIRED':
      return 'This code has expired. Send a new code to continue.';
    case 'OTP_ATTEMPTS_EXCEEDED':
      return 'Too many wrong codes. Send a new code to continue.';
    default:
      return error.message;
  }
}

/** Whole seconds until `at`, ticking down to 0. */
function useCountdown(at: number): number {
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((at - now) / 1000));
  useEffect(() => {
    if (left === 0) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return left;
}

/** A new number: the name the school sees when it reviews the request. */
export function NameForm({
  api,
  onSent,
  onSignOut,
}: {
  api: Api;
  onSent: (name: string) => void;
  onSignOut: () => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    const wrong = nameProblem(name);
    if (wrong) {
      setError(wrong);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.register(tidyName(name));
      onSent(tidyName(name));
    } catch (failure) {
      setError(problem(failure));
      setBusy(false);
    }
  }

  return (
    <form className="card stack" onSubmit={(event) => void submit(event)} noValidate>
      <div>
        <Title focus={false}>Ask to be approved</Title>
        <p className="lead">You’re new here. Tell us your name so the school knows who you are.</p>
      </div>
      <Field
        label="Full name"
        autoFocus
        value={name}
        error={error}
        help="As the school knows you."
        autoComplete="name"
        maxLength={NAME_MAX}
        enterKeyHint="send"
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
      />
      <Button type="submit" wide busy={busy}>
        Ask for approval
      </Button>
      <Button look="plain" onClick={onSignOut}>
        Use a different number
      </Button>
    </form>
  );
}

const CHECK_MS = 60_000;

/** Waiting for the school. Looks again by itself, and when asked. */
export function PendingPage({
  api,
  name,
  onApproved,
  onSignOut,
}: {
  api: Api;
  name: string | null;
  onApproved: () => void;
  onSignOut: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api
        .registration()
        .then(({ status }) => {
          if (status === 'ACTIVE') onApproved();
        })
        .catch(() => undefined);
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [api, onApproved]);

  async function check() {
    setBusy(true);
    setSaid(null);
    try {
      const { status } = await api.registration();
      if (status === 'ACTIVE') {
        onApproved();
        return;
      }
      setSaid('Still waiting. The school hasn’t approved you yet.');
    } catch (failure) {
      setSaid(problem(failure));
    }
    setBusy(false);
  }

  return (
    <Message
      icon={<Hourglass size={28} />}
      title="Waiting for approval"
      actions={
        <>
          <Button wide busy={busy} onClick={() => void check()}>
            Check again
          </Button>
          <Button look="plain" onClick={onSignOut}>
            Sign out
          </Button>
        </>
      }
    >
      <p className="lead">
        {name ? `Thanks, ${name.split(' ')[0]}. ` : ''}The school will review your request. Keep
        your class link: once you’re approved, sign in again and it opens your class.
      </p>
      <p className="lead strong" role="status">
        {said}
      </p>
    </Message>
  );
}

/** Where to pick up after a reload. */
export function keepChallenge(challenge: Challenge | undefined): void {
  remember(challenge ? { challenge, phone: challenge.phoneE164 } : { challenge: undefined });
}
