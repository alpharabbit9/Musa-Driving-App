'use client';

import { Download, Eraser, Info, Pencil, Plus, Smartphone, UsersRound } from 'lucide-react';
import { useState } from 'react';
import type { Schemas } from '@/lib/api';
import { displayPhone } from '@/lib/phone';
import { Button } from '@/views/parts';
import { useAdmin } from './context';
import { deviceIcon, signingOut } from './devices';
import { groupRow } from './groups';
import { deviceLabel, nameOf, personName, type Role, ROLE, ROLES, STATUS } from './labels';
import { approving, changeAccount, face, rejecting } from './people';
import { PickGroup } from './pickers';
import { Link } from './router';
import { query, useList, useRecord } from './store';
import { date, londonDate, when } from './uk-time';
import { Fact, Facts, Notice, PageHead, problemOf, Row, Rows, Section, Toggle, When } from './ui';

type Detail = Schemas['AdminUserDetail'];

export function Person({ id }: { id: string }) {
  const loaded = useRecord<Detail>(`/admin/users/${id}`);
  const user = loaded.value;
  return (
    <>
      <PageHead
        title={user ? personName(user) : 'Person'}
        up={{ to: '/people', label: 'People' }}
        {...(user
          ? {
              picture: face(user),
              pill: STATUS[user.status],
              lead: user.erasedAt ? 'Personal data erased' : displayPhone(user.phoneE164),
            }
          : {})}
      >
        {user && !user.erasedAt && (
          <Link className="button button--secondary button--compact" to={`/people/${id}/edit`}>
            <Pencil size={18} aria-hidden />
            Edit details
          </Link>
        )}
      </PageHead>
      <When loaded={loaded}>{(value) => <PersonDetails user={value} />}</When>
    </>
  );
}

function PersonDetails({ user }: { user: Detail }) {
  const { me } = useAdmin();
  const isMe = me.user.id === user.id;
  return (
    <div className="columns">
      <div className="stack">
        {user.erasedAt && (
          <Notice icon={<Info size={18} aria-hidden />}>
            Personal data erased {when(user.erasedAt)}. This anonymous record stays so past classes
            and the activity log still add up. It can’t be changed.
          </Notice>
        )}
        {user.statusReason && user.status !== 'ACTIVE' && (
          <Notice icon={<Info size={18} aria-hidden />} tone="warning">
            <p className="strong">Reason shown to them</p>
            <p>{user.statusReason}</p>
          </Notice>
        )}
        {!user.erasedAt && <StatusActions user={user} isMe={isMe} />}
        <Section title="Details">
          <Facts>
            <Fact label="Mobile">{user.erasedAt ? 'Erased' : displayPhone(user.phoneE164)}</Fact>
            <Fact label="Number confirmed">
              {user.phoneVerifiedAt ? when(user.phoneVerifiedAt) : 'Not yet'}
            </Fact>
            <Fact label={user.createdBy ? 'Added' : 'Signed up'}>
              {when(user.createdAt)}
              {user.createdBy && ` by ${nameOf(user.createdBy)}`}
            </Fact>
            {user.approvedAt && (
              <Fact label="Approved">
                {when(user.approvedAt)}
                {user.approvedBy && ` by ${nameOf(user.approvedBy)}`}
              </Fact>
            )}
            <Fact label="Last signed in">
              {user.lastSignedInAt ? when(user.lastSignedInAt) : 'Never'}
            </Fact>
          </Facts>
        </Section>
        {user.roles.includes('STUDENT') && <PersonGroups user={user} role="STUDENT" />}
        {user.roles.includes('INSTRUCTOR') && <PersonGroups user={user} role="INSTRUCTOR" />}
      </div>
      <div className="stack">
        <Roles user={user} isMe={isMe} />
        <SignedIn user={user} isMe={isMe} />
        <Section title="Records">
          <Rows>
            {user.roles.includes('STUDENT') && (
              <Row title="Attendance" to={`/people/${user.id}/attendance`} />
            )}
            <Row title="Activity" to={`/people/${user.id}/activity`} />
            <Row title="Session history" to={`/people/${user.id}/devices`} />
          </Rows>
        </Section>
        {!user.erasedAt && <PersonalData user={user} isMe={isMe} />}
      </div>
    </div>
  );
}

/** What can be done with an account in its present state. */
function StatusActions({ user, isMe }: { user: Detail; isMe: boolean }) {
  const admin = useAdmin();
  const { ask } = admin;
  const name = personName(user);

  const approve = (
    <Button compact onClick={() => ask(approving(admin, user))}>
      {user.status === 'REJECTED' ? 'Approve after all' : 'Approve'}
    </Button>
  );
  const reject = (
    <Button compact look="secondary" onClick={() => ask(rejecting(admin, user))}>
      Reject
    </Button>
  );
  const reactivate = (
    <Button
      compact
      onClick={() =>
        ask({
          title: `Reactivate ${name}?`,
          message: 'They can sign in and use the app again.',
          confirm: 'Reactivate',
          act: () => changeAccount(admin, user, 'reactivate', 'Account reactivated'),
        })
      }
    >
      Reactivate
    </Button>
  );
  const suspend = (
    <Button
      compact
      look="secondary"
      onClick={() =>
        ask({
          title: `Suspend ${name}?`,
          message:
            'They are signed out at once and can’t sign in until you reactivate them. They see the reason you give.',
          confirm: 'Suspend account',
          danger: true,
          reason: { required: false },
          act: (reason) => changeAccount(admin, user, 'suspend', 'Account suspended', reason),
        })
      }
    >
      Suspend account
    </Button>
  );
  const deactivate = (
    <Button
      compact
      look="secondary"
      onClick={() =>
        ask({
          title: `Deactivate ${name}?`,
          message:
            'Use this when someone leaves the school. They are signed out and can’t sign in. Their records are kept, and you can reactivate them later.',
          confirm: 'Deactivate account',
          danger: true,
          reason: { required: false },
          act: (reason) => changeAccount(admin, user, 'deactivate', 'Account deactivated', reason),
        })
      }
    >
      Deactivate account
    </Button>
  );

  if (isMe) return null;
  return (
    <div className="buttons">
      {user.status === 'PENDING_APPROVAL' && (
        <>
          {approve}
          {reject}
        </>
      )}
      {user.status === 'REJECTED' && approve}
      {user.status === 'ACTIVE' && (
        <>
          {suspend}
          {deactivate}
        </>
      )}
      {user.status === 'SUSPENDED' && (
        <>
          {reactivate}
          {deactivate}
        </>
      )}
      {user.status === 'DEACTIVATED' && reactivate}
    </div>
  );
}

function Roles({ user, isMe }: { user: Detail; isMe: boolean }) {
  const { api, store, ask, say } = useAdmin();
  const [busy, setBusy] = useState(false);
  const name = personName(user);

  async function setRole(role: Role, on: boolean) {
    const label = ROLE[role];
    const act = async () => {
      await api.change(on ? 'PUT' : 'DELETE', `/admin/users/${user.id}/roles/${role}`);
      store.changed();
      return `${label} role ${on ? 'given' : 'removed'}`;
    };
    if (!on) {
      ask({
        title: `Remove the ${label.toLowerCase()} role?`,
        message:
          role === 'INSTRUCTOR'
            ? `${name} stops seeing the groups they teach.`
            : `${name} loses what this role gives them at once.`,
        confirm: `Remove ${label.toLowerCase()} role`,
        danger: true,
        act,
      });
      return;
    }
    if (role === 'ADMIN') {
      ask({
        title: `Make ${name} an admin?`,
        message:
          'Admins can approve people, change roles and see every class. Their new access starts at their next request.',
        confirm: 'Make admin',
        act,
      });
      return;
    }
    setBusy(true);
    try {
      say(await act());
    } catch (error) {
      say(problemOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Roles"
      note={
        isMe
          ? 'You can’t remove your own admin role. Ask another admin.'
          : 'A person can have more than one role.'
      }
    >
      <Rows>
        {ROLES.map((role) => {
          const given = user.roleAssignments.find((each) => each.role === role);
          return (
            <Toggle
              key={role}
              label={ROLE[role]}
              detail={
                given
                  ? `Since ${date(given.assignedAt)}${given.assignedBy ? ` · ${nameOf(given.assignedBy)}` : ''}`
                  : null
              }
              checked={user.roles.includes(role)}
              disabled={busy || user.erasedAt !== null || (isMe && role === 'ADMIN')}
              onChange={(on) => void setRole(role, on)}
            />
          );
        })}
      </Rows>
    </Section>
  );
}

function SignedIn({ user, isMe }: { user: Detail; isMe: boolean }) {
  const admin = useAdmin();
  const staff = user.roles.includes('INSTRUCTOR') || user.roles.includes('ADMIN');
  const { activeSessions: sessions } = user;
  return (
    <Section
      title={sessions.length > 1 ? 'Devices' : 'Device'}
      note={
        sessions.length > 0 &&
        (staff
          ? 'Instructors and admins can use the app and the website at the same time, one of each. Sign out a device they have lost.'
          : 'Only one device can be signed in at a time. Sign this one out if they have lost it or changed phone.')
      }
    >
      <Rows>
        {sessions.length === 0 && <Row icon={<Smartphone size={20} />} title="Not signed in" />}
        {sessions.map((session) => (
          <Row
            key={session.id}
            icon={deviceIcon(session)}
            title={deviceLabel(session.device)}
            lines={[
              `Signed in ${when(session.createdAt)}`,
              session.id === admin.me.session.id && 'The browser you are using now',
            ]}
            aside={
              !(isMe && session.id === admin.me.session.id) && (
                <Button
                  look="secondary"
                  compact
                  aria-label={`Sign out ${deviceLabel(session.device)}`}
                  onClick={() => admin.ask(signingOut(admin, session, personName(user)))}
                >
                  Sign out
                </Button>
              )
            }
          />
        ))}
      </Rows>
    </Section>
  );
}

function PersonGroups({ user, role }: { user: Detail; role: 'STUDENT' | 'INSTRUCTOR' }) {
  const { api, store, say } = useAdmin();
  const teaches = role === 'INSTRUCTOR';
  const [picking, setPicking] = useState(false);
  const list = useList<Schemas['GroupSummary']>(
    query('/groups', { [teaches ? 'instructorId' : 'studentId']: user.id, pageSize: '100' }),
  );
  const canAdd =
    !user.erasedAt &&
    (user.status === 'ACTIVE' || (!teaches && user.status === 'PENDING_APPROVAL'));
  const name = personName(user);
  return (
    <Section
      title={teaches ? 'Groups they teach' : 'Groups they’re in'}
      note={
        !canAdd &&
        !user.erasedAt &&
        (teaches
          ? 'Only active instructors can be assigned.'
          : 'Reactivate this account to enrol them.')
      }
    >
      <When loaded={list} rows={1}>
        {({ items }) => (
          <Rows>
            {items.map(groupRow)}
            {items.length === 0 && !canAdd && (
              <Row icon={<UsersRound size={20} />} title="No groups" />
            )}
            {canAdd && (
              <Row
                icon={<Plus size={20} />}
                title={teaches ? 'Assign to a group' : 'Enrol in a group'}
                onClick={() => setPicking(true)}
              />
            )}
          </Rows>
        )}
      </When>
      {picking && (
        <PickGroup
          onClose={() => setPicking(false)}
          onPick={async (group) => {
            const { changed } = await api.change<{ changed: boolean }>(
              'POST',
              `/groups/${group.id}/${teaches ? 'instructors' : 'enrollments'}`,
              teaches ? { instructorId: user.id } : { studentId: user.id },
            );
            store.changed();
            say(
              changed
                ? `${name} ${teaches ? 'now teaches' : 'enrolled in'} ${group.name}`
                : `${name} ${teaches ? 'already teaches' : 'is already in'} ${group.name}`,
            );
          }}
        />
      )}
    </Section>
  );
}

/** What UK data protection law lets people ask for. */
function PersonalData({ user, isMe }: { user: Detail; isMe: boolean }) {
  const admin = useAdmin();
  const { api, ask, say } = admin;
  const [busy, setBusy] = useState(false);
  const name = personName(user);
  const erasable = user.status === 'DEACTIVATED' || user.status === 'REJECTED';

  async function download() {
    setBusy(true);
    try {
      const data = await api.get(`/admin/users/${user.id}/export`);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `musa-data-${user.id}-${londonDate(new Date())}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say('Personal data downloaded. Keep the file safe.');
    } catch (error) {
      say(problemOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Personal data"
      note={
        erasable
          ? 'Erasing can’t be undone.'
          : 'To erase their personal data, deactivate the account first.'
      }
    >
      <Rows>
        <Row
          icon={<Download size={20} />}
          title="Download their data"
          lines={['For a request to see it (UK GDPR)']}
          disabled={busy}
          onClick={() => void download()}
        />
        {erasable && !isMe && (
          <Row
            danger
            icon={<Eraser size={20} />}
            title="Erase personal data"
            onClick={() =>
              ask({
                title: `Erase ${name}’s personal data?`,
                message:
                  'Their name, mobile number, photo, devices, sessions and notifications are deleted for good. This can’t be undone, and the account can never be used again. Class and activity records stay, without their details. If they come back, they register again as a new person.',
                confirm: 'Erase personal data',
                danger: true,
                act: () => changeAccount(admin, user, 'erase', 'Personal data erased'),
              })
            }
          />
        )}
      </Rows>
    </Section>
  );
}
