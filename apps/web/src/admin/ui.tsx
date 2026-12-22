'use client';

import { ChevronRight, CircleAlert, RotateCw, Search as SearchIcon, Undo2 } from 'lucide-react';
import {
  type ReactNode,
  type TextareaHTMLAttributes,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Failure } from '@/lib/api';
import { Button, Dialog, Title, type Tone } from '@/views/parts';
import type { Ask } from './context';
import type { PillCopy } from './labels';
import { Link } from './router';
import { type Loaded, useList } from './store';

export const problemOf = (error: unknown) =>
  error instanceof Failure ? error.message : 'Something went wrong. Please try again.';

/** The heading of a page, the way back up, and its main actions. */
export function PageHead({
  title,
  lead,
  up,
  pill,
  picture,
  children,
}: {
  title: string;
  lead?: ReactNode;
  up?: { to: string; label: string };
  pill?: PillCopy;
  picture?: ReactNode;
  children?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Musa admin`;
  }, [title]);
  return (
    <header className="head">
      {up && (
        <Link className="head__up" to={up.to}>
          <Undo2 size={16} aria-hidden />
          {up.label}
        </Link>
      )}
      <div className="head__line">
        {picture}
        <div className="head__text">
          <Title>{title}</Title>
          {lead && <p className="head__lead">{lead}</p>}
          {pill && <Pill {...pill} />}
        </div>
        {children && <div className="buttons">{children}</div>}
      </div>
    </header>
  );
}

export function Pill({ label, tone }: PillCopy) {
  return <span className={`pill pill--${tone}`}>{label}</span>;
}

/** A heading, a card of rows, and an optional line under it. */
export function Section({
  title,
  note,
  children,
}: {
  title?: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="section" aria-labelledby={title ? id : undefined}>
      {title && <h2 id={id}>{title}</h2>}
      {children}
      {note && <p className="note">{note}</p>}
    </section>
  );
}

export const Rows = ({ children }: { children: ReactNode }) => (
  <ul className="card rows">{children}</ul>
);

/** One line of a list. With `to` or `onClick` the whole line is the target. */
export function Row({
  title,
  lines = [],
  icon,
  lead,
  value,
  pill,
  to,
  onClick,
  picks = false,
  danger = false,
  disabled = false,
  aside,
}: {
  title: string;
  lines?: (string | null | undefined | false)[];
  icon?: ReactNode;
  lead?: ReactNode;
  value?: ReactNode;
  pill?: PillCopy | null;
  to?: string;
  onClick?: () => void;
  /** Clicking opens a list to choose from. */
  picks?: boolean;
  danger?: boolean;
  disabled?: boolean;
  aside?: ReactNode;
}) {
  const label = <span className="row__title">{title}</span>;
  return (
    <li className={danger ? 'row row--danger' : 'row'}>
      {lead ??
        (icon && (
          <span className="icon-tile" aria-hidden>
            {icon}
          </span>
        ))}
      <div className="row__text">
        {to ? (
          <Link to={to} className="row__target">
            {label}
          </Link>
        ) : onClick ? (
          <button type="button" className="row__target" onClick={onClick} disabled={disabled}>
            {label}
          </button>
        ) : (
          label
        )}
        {lines.map((line, at) => line && <span key={at}>{line}</span>)}
      </div>
      {value !== undefined && <span className="row__value">{value}</span>}
      {pill && <Pill {...pill} />}
      {aside && <span className="row__aside">{aside}</span>}
      {(to ?? picks) && <ChevronRight className="row__chevron" size={18} aria-hidden />}
    </li>
  );
}

/** Labels and their values. */
export const Facts = ({ children }: { children: ReactNode }) => (
  <dl className="card facts">{children}</dl>
);

export const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/** A few numbers side by side. */
export const Counts = ({ counts }: { counts: readonly (readonly [string, number])[] }) => (
  <dl className="card counts">
    {counts.map(([label, value]) => (
      <div key={label}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

export function Toggle({
  label,
  detail,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  detail?: string | null;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="row">
      <div className="row__text">
        <label className="row__target" htmlFor={id}>
          <span className="row__title">{label}</span>
        </label>
        {detail && <span id={`${id}-detail`}>{detail}</span>}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={detail ? `${id}-detail` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
    </li>
  );
}

/** One choice out of a few, always visible. */
export function Chips<T extends string | number>({
  label,
  showLabel = false,
  value,
  options,
  onChange,
}: {
  label: string;
  showLabel?: boolean;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="chips">
      <legend className={showLabel ? 'field__label' : 'visually-hidden'}>{label}</legend>
      <div className="chips__line">
        {options.map(([option, text]) => (
          <label key={option} className="chip">
            <input
              type="radio"
              name={name}
              checked={option === value}
              onChange={() => onChange(option)}
            />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const TYPING_MS = 300;

/** Searches once the person stops typing. */
export function Search({
  label,
  placeholder,
  initial = '',
  onSearch,
}: {
  label: string;
  placeholder: string;
  initial?: string;
  onSearch: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="search">
      <SearchIcon size={18} aria-hidden />
      <input
        type="search"
        className="field__input"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => onSearch(next.trim()), TYPING_MS);
        }}
      />
    </div>
  );
}

export function TextArea({
  label,
  help,
  error,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  help?: string;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <textarea
        rows={4}
        {...rest}
        id={id}
        className="field__input"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : help ? `${id}-help` : undefined}
      />
      {help && !error && (
        <p className="field__help" id={`${id}-help`}>
          {help}
        </p>
      )}
      <Problem id={`${id}-error`} text={error} />
    </div>
  );
}

/** Always present, so screen readers announce what appears in it. */
export const Problem = ({
  text,
  id,
}: {
  text?: string | null | undefined;
  id?: string | undefined;
}) => (
  <div role="alert">
    {text && (
      <p className="field__error" id={id}>
        <CircleAlert size={16} aria-hidden />
        <span>{text}</span>
      </p>
    )}
  </div>
);

export function Notice({
  icon,
  tone = 'info',
  children,
}: {
  icon: ReactNode;
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <div className={`banner banner--${tone}`}>
      {icon}
      <div>{children}</div>
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="card empty">
      <span className="icon-tile" aria-hidden>
        {icon}
      </span>
      <p className="strong">{title}</p>
      {children && <p className="note">{children}</p>}
    </div>
  );
}

/** Grey lines where the rows will be. */
const Waiting = ({ rows = 4 }: { rows?: number | undefined }) => (
  <div className="card rows" role="status">
    <span className="visually-hidden">Loading</span>
    {Array.from({ length: rows }, (_, at) => (
      <div className="row skeleton" key={at} aria-hidden>
        <span className="skeleton__tile" />
        <span className="skeleton__text" />
      </div>
    ))}
  </div>
);

function CouldNotLoad({ failure, onRetry }: { failure: Failure; onRetry: () => void }) {
  return (
    <div className="card empty" role="alert">
      <span className="icon-tile" aria-hidden>
        <CircleAlert size={20} />
      </span>
      <p className="strong">
        {failure.status === 404 ? 'This isn’t here any more' : 'Couldn’t load this'}
      </p>
      <p className="note">{failure.message}</p>
      <Button look="secondary" compact icon={<RotateCw size={18} aria-hidden />} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** The record once it's here; until then, that it's loading or why it isn't. */
export function When<T>({
  loaded,
  rows,
  children,
}: {
  loaded: Loaded<T> & { reload: () => void };
  rows?: number;
  children: (value: T) => ReactNode;
}) {
  if (loaded.value !== undefined) return <>{children(loaded.value)}</>;
  if (loaded.failure) return <CouldNotLoad failure={loaded.failure} onRetry={loaded.reload} />;
  return <Waiting rows={rows} />;
}

/** A list from the API, a page at a time, with how many there are at the end. */
// The path can't say what its items are, so the caller does.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function PagedRows<T>({
  path,
  count,
  empty,
  note,
  children,
}: {
  path: string;
  count: (total: number) => string;
  empty: ReactNode;
  note?: string;
  children: (item: T) => ReactNode;
}) {
  const list = useList<T>(path);
  return (
    <When loaded={list}>
      {({ items, total, page, totalPages }) =>
        items.length === 0 ? (
          empty
        ) : (
          <div className="section">
            <Rows>{items.map((item) => children(item))}</Rows>
            <p className="note" role="status">
              {page < totalPages ? `${items.length} of ${count(total)}` : count(total)}
              {note && `. ${note}`}
            </p>
            <Problem text={list.failure?.message} />
            {page < totalPages && (
              <Button look="secondary" compact busy={list.loading} onClick={list.more}>
                Show more
              </Button>
            )}
          </div>
        )
      }
    </When>
  );
}

const REASON_MIN = 3;
const REASON_MAX = 500;

/** Asks before a change, makes it, and stays open with the reason if it fails. */
export function AskDialog({
  question,
  onDone,
  onClose,
}: {
  question: Ask;
  onDone: (said: string) => void;
  onClose: () => void;
}) {
  const { reason: wanted } = question;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    const text = reason.trim();
    if (wanted && text.length < REASON_MIN && (wanted.required || text !== '')) {
      setError(`Give a short reason (${REASON_MIN} characters or more).`);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      onDone(await question.act(text));
    } catch (thrown) {
      setFailure(problemOf(thrown));
      setBusy(false);
    }
  }

  return (
    <Dialog title={question.title} onClose={onClose}>
      <p className="note">{question.message}</p>
      {wanted && (
        <TextArea
          label={wanted.required ? 'Reason' : 'Reason (optional)'}
          rows={3}
          maxLength={REASON_MAX}
          value={reason}
          error={error}
          placeholder={wanted.hint}
          onChange={(event) => {
            setReason(event.target.value);
            setError(null);
          }}
        />
      )}
      <Problem text={failure} />
      <div className="dialog__actions">
        <Button look="secondary" compact onClick={onClose} disabled={busy}>
          Go back
        </Button>
        <Button
          compact
          look={question.danger ? 'danger' : 'primary'}
          busy={busy}
          onClick={() => void confirm()}
        >
          {question.confirm}
        </Button>
      </div>
    </Dialog>
  );
}

const kept = new Map<string, unknown>();

/** Leaves something for a page about to be opened: a filter, or a class to share. */
export const keep = (key: string, value: unknown) => void kept.set(key, value);
export const noted = (key: string) => kept.get(key);

/** State that is still there on coming back to the page: filters and searches. Memory only. */
export function useKept<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  return [
    value,
    (next) => {
      kept.set(key, next);
      setValue(next);
    },
  ];
}
