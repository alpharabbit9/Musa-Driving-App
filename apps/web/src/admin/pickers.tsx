'use client';

import { UsersRound } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Schemas } from '@/lib/api';
import { displayPhone } from '@/lib/phone';
import { Dialog } from '@/views/parts';
import { Avatar } from '@/views/tiles';
import { countOf, nameOf, STATUS } from './labels';
import { query } from './store';
import { Empty, PagedRows, Problem, problemOf, Row, Search } from './ui';

type User = Schemas['AdminUser'];
type Group = Schemas['GroupSummary'];

/** A dialog that searches, and closes once something is chosen and accepted. */
function PickDialog<T>({
  title,
  search,
  path,
  count,
  empty,
  row,
  onPick,
  onClose,
}: {
  title: string;
  search: { label: string; placeholder: string };
  path: (text: string) => string;
  count: (total: number) => string;
  empty: (searching: boolean) => ReactNode;
  row: (item: T, pick: () => void, busy: boolean) => ReactNode;
  onPick: (item: T) => Promise<void> | void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function pick(item: T) {
    setBusy(true);
    setFailure(null);
    try {
      await onPick(item);
      onClose();
    } catch (error) {
      setFailure(problemOf(error));
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose}>
      <Search {...search} onSearch={setText} />
      <Problem text={failure} />
      <PagedRows<T> path={path(text)} count={count} empty={empty(text !== '')}>
        {(item) => row(item, () => void pick(item), busy)}
      </PagedRows>
    </Dialog>
  );
}

/** Someone to enrol or assign. People who can't be are shown with why. */
export function PickPerson({
  role,
  onPick,
  onClose,
}: {
  role: 'STUDENT' | 'INSTRUCTOR';
  onPick: (user: User) => Promise<void>;
  onClose: () => void;
}) {
  const student = role === 'STUDENT';
  const eligible = ({ status }: User) =>
    status === 'ACTIVE' || (student && status === 'PENDING_APPROVAL');
  return (
    <PickDialog<User>
      title={student ? 'Enrol a student' : 'Assign an instructor'}
      search={{
        label: student ? 'Search students' : 'Search instructors',
        placeholder: 'Name or phone number',
      }}
      path={(q) => query('/admin/users', { role, q })}
      count={(total) => countOf(total, student ? 'student' : 'instructor')}
      empty={(searching) => (
        <Empty
          icon={<UsersRound size={20} />}
          title={searching ? 'No one matches' : student ? 'No students yet' : 'No instructors yet'}
        >
          {searching
            ? 'Try another name or number.'
            : student
              ? 'Students appear here once they sign up.'
              : 'Give someone the instructor role on their record.'}
        </Empty>
      )}
      row={(user, pick, busy) => (
        <Row
          key={user.id}
          lead={<Avatar name={nameOf(user)} photoUrl={user.photoUrl} />}
          title={nameOf(user)}
          lines={[
            displayPhone(user.phoneE164),
            !eligible(user) &&
              `Can’t be ${student ? 'enrolled' : 'assigned'} while ${STATUS[user.status].long.toLowerCase()}`,
          ]}
          pill={user.status === 'ACTIVE' ? null : STATUS[user.status]}
          disabled={busy}
          {...(eligible(user) ? { onClick: pick } : {})}
        />
      )}
      onPick={onPick}
      onClose={onClose}
    />
  );
}

export function PickGroup({
  onPick,
  onClose,
}: {
  onPick: (group: Group) => Promise<void> | void;
  onClose: () => void;
}) {
  return (
    <PickDialog<Group>
      title="Choose a group"
      search={{ label: 'Search groups', placeholder: 'Group name' }}
      path={(q) => query('/groups', { q })}
      count={(total) => countOf(total, 'group')}
      empty={(searching) => (
        <Empty
          icon={<UsersRound size={20} />}
          title={searching ? 'No group matches' : 'No groups yet'}
        >
          {searching ? 'Try another name.' : 'Add a group in Groups first.'}
        </Empty>
      )}
      row={(group, pick, busy) => (
        <Row
          key={group.id}
          icon={<UsersRound size={20} />}
          title={group.name}
          lines={[countOf(group.studentCount, 'student')]}
          disabled={busy}
          onClick={pick}
        />
      )}
      onPick={onPick}
      onClose={onClose}
    />
  );
}
