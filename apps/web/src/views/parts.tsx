'use client';

import { ArrowRight, CircleAlert } from 'lucide-react';
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
} from 'react';

/** The frame around every page except the live class. */
export function Page({
  children,
  wide = false,
  obsidian = false,
  name,
  scene,
  top,
  foot,
}: {
  children: ReactNode;
  wide?: boolean;
  obsidian?: boolean;
  /** Which step this is: a new one enters with motion, while the frame stays put. */
  name?: string;
  /** Fills the other half of the screen, or the top of a narrow one. */
  scene?: ReactNode;
  /** At the end of the top bar: the way in, where people look for it. */
  top?: ReactNode;
  foot?: ReactNode;
}) {
  const frame = (
    <div className={obsidian ? 'page obsidian' : 'page'}>
      <header className="page__brand">
        <img src="/logo.webp" alt="" width={44} height={44} />
        <span>Musa Driving Theory Training Center</span>
        {top}
      </header>
      <main key={name} className={`page__main enter${wide ? ' page__main--wide' : ''}`}>
        {children}
      </main>
      <footer className="page__foot">
        {foot}
        <a href="/privacy">Privacy notice</a>
      </footer>
    </div>
  );
  if (!scene) return frame;
  return (
    <div className="split">
      {scene}
      {frame}
    </div>
  );
}

/** The top bar's one button, as a link. Its arrow glides through the disc on hover. */
export function TopLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="button top-link" href={href}>
      {children}
      <span className="top-link__disc" aria-hidden>
        <ArrowRight size={16} strokeWidth={2.25} />
        <ArrowRight size={16} strokeWidth={2.25} />
      </span>
    </a>
  );
}

/** Takes focus when its page appears, so screen readers start at the top of it. */
export function Title({ children, focus = true }: { children: ReactNode; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus();
  }, [focus]);
  return (
    <h1 className="title" ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: 'primary' | 'secondary' | 'danger' | 'plain';
  wide?: boolean;
  compact?: boolean;
  busy?: boolean;
  icon?: ReactNode;
  /** Ends in a round arrow: the step onwards. */
  onward?: boolean;
};

export function Button({
  look = 'primary',
  wide = false,
  compact = false,
  busy = false,
  icon,
  onward = false,
  children,
  ...rest
}: ButtonProps) {
  const names = ['button'];
  if (look !== 'primary') names.push(`button--${look}`);
  if (wide) names.push('button--wide');
  if (compact) names.push('button--compact');
  if (onward) names.push('button--onward');
  return (
    <button
      type="button"
      {...rest}
      className={names.join(' ')}
      disabled={rest.disabled === true || busy}
      aria-busy={busy || undefined}
    >
      {!onward && (busy ? <span className="spinner" aria-hidden /> : icon)}
      {children}
      {onward && (
        <span className="button__onward" aria-hidden>
          {busy ? <span className="spinner" /> : <ArrowRight size={20} />}
        </span>
      )}
    </button>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hideLabel?: boolean;
  help?: string;
  error?: string | null;
  code?: boolean;
  ref?: Ref<HTMLInputElement>;
};

export function Field({
  label,
  hideLabel = false,
  help,
  error,
  code = false,
  ...rest
}: FieldProps) {
  const id = useId();
  const about = [help ? `${id}-help` : '', error ? `${id}-error` : ''].join(' ').trim();
  return (
    <div className="field">
      <label className={hideLabel ? 'visually-hidden' : 'field__label'} htmlFor={id}>
        {label}
      </label>
      <input
        {...rest}
        id={id}
        className={code ? 'field__input field__input--code' : 'field__input'}
        aria-invalid={error ? true : undefined}
        aria-describedby={about || undefined}
      />
      {help && !error && (
        <p className="field__help" id={`${id}-help`}>
          {help}
        </p>
      )}
      {/* Always present, so screen readers announce what appears in it. */}
      <div role="alert">
        {error && (
          <p className="field__error" id={`${id}-error`}>
            <CircleAlert size={16} aria-hidden />
            <span>{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}

export type Tone = 'info' | 'success' | 'warning' | 'danger';

/** A page that says one thing: waiting, refused, ended, blocked. */
export function Message({
  icon,
  tone = 'info',
  title,
  children,
  actions,
}: {
  icon: ReactNode;
  tone?: Tone;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="card message">
      <span className={`badge-icon badge-icon--${tone}`} aria-hidden>
        {icon}
      </span>
      <div>
        <Title>{title}</Title>
        {children}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

/** The browser's own modal dialog: it traps focus, closes on Escape and returns focus. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={id}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="stack">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
