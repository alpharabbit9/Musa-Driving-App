'use client';

import { GraduationCap, UserCheck, UserPlus, UsersRound, UserX } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { Failure, type Schemas } from '@/lib/api';
import { NAME_MAX, nameProblem, tidyName } from '@/lib/names';
import { displayPhone } from '@/lib/phone';
import { Button, Field } from '@/views/parts';
import { Avatar } from '@/views/tiles';
import { type Admin, type Ask, useAdmin } from './context';
import {
  countOf,
  personName,
  type Role,
  ROLE,
  ROLES,
  rolesLabel,
  STATUS,
  type Status,
} from './labels';
import { go, Link } from './router';
import { query, useFresh } from './store';
import { when } from './uk-time';
import {
  Chips,
  Empty,
  PagedRows,
  PageHead,
  Problem,
  problemOf,
  Row,
  Rows,
  Search,
  Section,
  Toggle,
  useKept,
  When,
} from './ui';

type User = Schemas['AdminUser'];
type Detail = Schemas['AdminUserDetail'];

export const face = (user: User) => <Avatar name={personName(user)} photoUrl={user.photoUrl} />;

const personRow = (user: User) => (
  <Row
    key={user.id}
    to={`/people/${user.id}`}
    lead={face(user)}
    title={personName(user)}
    lines={[
      user.erasedAt
        ? 'Personal data erased'
        : `${displayPhone(user.phoneE164)} · ${rolesLabel(user.roles)}`,
    ]}
    pill={user.status === 'ACTIVE' ? null : STATUS[user.status]}
  />
);

export function People() {
  const [q, setQ] = useKept('people.q', '');
  const [role, setRole] = useKept<Role | ''>('people.role', '');
  const [status, setStatus] = useKept<Status | ''>('people.status', '');
  const filtered = q !== '' || role !== '' || status !== '';
  return (
    <>
      <PageHead title="People">
        <Link className="button button--compact" to="/people/new">
          <UserPlus size={18} aria-hidden />
          Add a person
        </Link>
      </PageHead>
      <div className="filters">
        <Search
          label="Search people"
          placeholder="Name or phone number"
          initial={q}
          onSearch={setQ}
        />
        <Chips
          label="Role"
          value={role}
          onChange={setRole}
          options={[
            ['', 'Everyone'],
            ['STUDENT', 'Students'],
            ['INSTRUCTOR', 'Instructors'],
            ['ADMIN', 'Admins'],
          ]}
        />
        <Chips
          label="Account status"
          value={status}
          onChange={setStatus}
          options={[
            ['', 'Any status'],
            ...(Object.keys(STATUS) as Status[]).map((each) => [each, STATUS[each].label] as const),
          ]}
        />
      </div>
      <PagedRows<User>
        path={query('/admin/users', { q, role, status })}
        count={(total) => countOf(total, 'person', 'people')}
        empty={
          <Empty
            icon={<UsersRound size={20} />}
            title={filtered ? 'No one matches' : 'No one here yet'}
          >
            {filtered
              ? 'Try another name, or fewer filters.'
              : 'Add instructors and admins, or approve new students.'}
          </Empty>
        }
      >
        {personRow}
      </PagedRows>
    </>
  );
}

export function Instructors() {
  const [q, setQ] = useKept('instructors.q', '');
  return (
    <>
      <PageHead title="Instructors" lead="Open an instructor to change the groups they teach." />
      <div className="filters">
        <Search
          label="Search instructors"
          placeholder="Name or phone number"
          initial={q}
          onSearch={setQ}
        />
      </div>
      <PagedRows<User>
        path={query('/admin/users', { role: 'INSTRUCTOR', q })}
        count={(total) => countOf(total, 'instructor')}
        empty={
          <Empty
            icon={<GraduationCap size={20} />}
            title={q ? 'No one matches' : 'No instructors yet'}
          >
            {q
              ? 'Try another name or number.'
              : 'Give someone the instructor role on their record in People.'}
          </Empty>
        }
      >
        {personRow}
      </PagedRows>
    </>
  );
}

export function Registrations() {
  const [status, setStatus] = useKept<'PENDING_APPROVAL' | 'REJECTED'>(
    'registrations',
    'PENDING_APPROVAL',
  );
  const admin = useAdmin();
  const waiting = status === 'PENDING_APPROVAL';
  return (
    <>
      <PageHead title="Registrations" lead="New students can use the app once you approve them." />
      <div className="filters">
        <Chips
          label="Show"
          value={status}
          onChange={setStatus}
          options={[
            ['PENDING_APPROVAL', 'Waiting'],
            ['REJECTED', 'Rejected'],
          ]}
        />
      </div>
      <PagedRows<User>
        path={query('/admin/registrations', { status })}
        count={(total) => countOf(total, 'registration')}
        {...(waiting ? { note: 'Oldest first' } : {})}
        empty={
          <Empty
            icon={waiting ? <UserCheck size={20} /> : <UserX size={20} />}
            title={waiting ? 'All caught up' : 'No rejected registrations'}
          >
            {waiting && 'New students appear here after they sign up with their mobile number.'}
          </Empty>
        }
      >
        {(user) => (
          <Row
            key={user.id}
            to={`/people/${user.id}`}
            lead={face(user)}
            title={personName(user)}
            lines={[
              displayPhone(user.phoneE164),
              waiting
                ? `Signed up ${when(user.createdAt)}`
                : (user.statusReason ?? 'No reason given'),
            ]}
            aside={
              waiting && (
                <>
                  <Button
                    look="secondary"
                    compact
                    aria-label={`Reject ${personName(user)}`}
                    onClick={() => admin.ask(rejecting(admin, user))}
                  >
                    Reject
                  </Button>
                  <Button
                    compact
                    aria-label={`Approve ${personName(user)}`}
                    onClick={() => admin.ask(approving(admin, user))}
                  >
                    Approve
                  </Button>
                </>
              )
            }
          />
        )}
      </PagedRows>
    </>
  );
}

// ---- Changes to an account ------------------------------------------------------

/** Says what happened, or that nothing needed to change. */
export async function changeAccount(
  { api, store }: Admin,
  user: User,
  verb: 'approve' | 'reject' | 'suspend' | 'deactivate' | 'reactivate' | 'erase',
  done: string,
  reason = '',
): Promise<string> {
  const area = verb === 'approve' || verb === 'reject' ? 'registrations' : 'users';
  const result = await api.change<Schemas['AdminUserActionResult']>(
    'POST',
    `/admin/${area}/${user.id}/${verb}`,
    verb === 'approve' || verb === 'reactivate' || verb === 'erase'
      ? undefined
      : reason
        ? { reason }
        : {},
  );
  store.changed();
  return result.changed
    ? done
    : `No change: already ${STATUS[result.user.status].long.toLowerCase()}`;
}

export const approving = (admin: Admin, user: User): Ask => ({
  title: `Approve ${personName(user)}?`,
  message:
    'They can use the app once they sign in again. Enrol them in a group so they see their classes.',
  confirm: 'Approve',
  act: () => changeAccount(admin, user, 'approve', `${personName(user)} approved`),
});

export const rejecting = (admin: Admin, user: User): Ask => ({
  title: `Reject ${personName(user)}?`,
  message:
    'They will see this reason and can’t use the app. You can approve them later if this was a mistake.',
  confirm: 'Reject registration',
  danger: true,
  reason: { required: true, hint: 'For example: not a student of the school' },
  act: (reason) => changeAccount(admin, user, 'reject', 'Registration rejected', reason),
});

// ---- Adding and editing -----------------------------------------------------------

const PHONE_CODES = ['PHONE_INVALID', 'ALREADY_EXISTS'];

export function NewPerson() {
  const { api, store, say } = useAdmin();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [roles, setRoles] = useState<Role[]>(['STUDENT']);
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'phone' | 'roles' | 'form', string | null>>
  >({});
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    const found = {
      name: name.trim() === '' ? 'Enter their full name.' : nameProblem(name),
      phone: phone.trim() === '' ? 'Enter their mobile number.' : null,
      roles: roles.length === 0 ? 'Choose at least one role.' : null,
    };
    setErrors(found);
    if (found.name || found.phone || found.roles) return;
    setBusy(true);
    try {
      const user = await api.change<Detail>('POST', '/admin/users', {
        name: tidyName(name),
        phone: phone.trim(),
        roles,
      });
      store.changed();
      say(`Account created for ${personName(user)}`);
      go(`/people/${user.id}`, { replace: true });
    } catch (error) {
      const at = error instanceof Failure && PHONE_CODES.includes(error.code) ? 'phone' : 'form';
      setErrors({ [at]: problemOf(error) });
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Add a person"
        up={{ to: '/people', label: 'People' }}
        lead="The account is active straight away. They sign in with a code sent to this number."
      />
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="Full name"
          value={name}
          error={errors.name ?? null}
          maxLength={NAME_MAX}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
        <Field
          label="Mobile number"
          type="tel"
          value={phone}
          error={errors.phone ?? null}
          placeholder="07700 900123"
          help="UK numbers can start with 07. Other countries need the full number with +."
          autoComplete="off"
          onChange={(event) => setPhone(event.target.value)}
        />
        <Section title="Roles" note="Admins can manage everything, including other admins.">
          <Rows>
            {ROLES.map((role) => (
              <Toggle
                key={role}
                label={ROLE[role]}
                checked={roles.includes(role)}
                onChange={(on) =>
                  setRoles(ROLES.filter((each) => (each === role ? on : roles.includes(each))))
                }
              />
            ))}
          </Rows>
          <Problem text={errors.roles} />
        </Section>
        <Problem text={errors.form} />
        <Button type="submit" busy={busy}>
          Create account
        </Button>
      </form>
    </>
  );
}

export function EditPerson({ id }: { id: string }) {
  const loaded = useFresh<Detail>(`/admin/users/${id}`);
  return (
    <>
      <PageHead
        title="Edit details"
        up={{
          to: `/people/${id}`,
          label: loaded.value ? personName(loaded.value) : 'Person',
        }}
      />
      <When loaded={loaded} rows={2}>
        {(user) => <EditForm user={user} />}
      </When>
    </>
  );
}

function EditForm({ user }: { user: Detail }) {
  const { api, store, say, ask } = useAdmin();
  const [name, setName] = useState(user.name ?? '');
  const [phone, setPhone] = useState(() => displayPhone(user.phoneE164));
  const [errors, setErrors] = useState<Partial<Record<'name' | 'phone' | 'form', string | null>>>(
    {},
  );
  const [busy, setBusy] = useState(false);

  async function save(changes: Schemas['UpdateUser']) {
    await api.change('PATCH', `/admin/users/${user.id}`, changes);
    store.changed();
    go(`/people/${user.id}`, { replace: true });
    return 'Details saved';
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    const tidy = tidyName(name);
    const nameChanged = tidy !== (user.name ?? '');
    const phoneChanged = phone.trim() !== displayPhone(user.phoneE164);
    const found = {
      name: nameChanged ? nameProblem(name) : null,
      phone: phone.trim() === '' ? 'Enter their mobile number.' : null,
    };
    setErrors(found);
    if (found.name || found.phone) return;
    if (!nameChanged && !phoneChanged) {
      go(`/people/${user.id}`, { replace: true });
      return;
    }
    const changes = {
      ...(nameChanged ? { name: tidy } : {}),
      ...(phoneChanged ? { phone: phone.trim() } : {}),
    };
    if (phoneChanged) {
      ask({
        title: 'Change their mobile number?',
        message: `They sign in with ${phone.trim()} from now on, and confirm it with a code the next time they sign in.`,
        confirm: 'Change number',
        act: () => save(changes),
      });
      return;
    }
    setBusy(true);
    try {
      say(await save(changes));
    } catch (error) {
      setErrors({ form: problemOf(error) });
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={(event) => void submit(event)} noValidate>
      <Field
        label="Full name"
        value={name}
        error={errors.name ?? null}
        maxLength={NAME_MAX}
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
      />
      <Field
        label="Mobile number"
        type="tel"
        value={phone}
        error={errors.phone ?? null}
        help="A new number is confirmed with a code at the next sign-in."
        autoComplete="off"
        onChange={(event) => setPhone(event.target.value)}
      />
      <Problem text={errors.form} />
      <Button type="submit" busy={busy}>
        Save
      </Button>
    </form>
  );
}
