'use client';

import { Archive, ArchiveRestore, Pencil, Plus, User, UsersRound, UserX } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import type { Schemas } from '@/lib/api';
import { displayPhone } from '@/lib/phone';
import { Button, Field } from '@/views/parts';
import { Avatar } from '@/views/tiles';
import { useAdmin } from './context';
import { countOf, nameOf } from './labels';
import { PickPerson } from './pickers';
import { go, Link } from './router';
import { query, useFresh, useList, useRecord } from './store';
import { date } from './uk-time';
import {
  Chips,
  Empty,
  PagedRows,
  PageHead,
  problemOf,
  Row,
  Rows,
  Search,
  Section,
  TextArea,
  useKept,
  When,
} from './ui';

type Summary = Schemas['GroupSummary'];
type Detail = Schemas['GroupDetail'];
type Enrollment = Schemas['Enrollment'];

const ARCHIVED = { label: 'Archived', tone: 'neutral' } as const;

export const groupRow = (group: Summary) => (
  <Row
    key={group.id}
    to={`/groups/${group.id}`}
    icon={<UsersRound size={20} />}
    title={group.name}
    lines={[
      `${countOf(group.studentCount, 'student')} · ${
        group.instructors.map((each) => nameOf(each)).join(', ') || 'No instructor yet'
      }`,
    ]}
    pill={group.status === 'ARCHIVED' ? ARCHIVED : null}
  />
);

export function Groups() {
  const [q, setQ] = useKept('groups.q', '');
  const [status, setStatus] = useKept<Schemas['GroupStatus']>('groups.status', 'ACTIVE');
  const archived = status === 'ARCHIVED';
  return (
    <>
      <PageHead title="Groups">
        <Link className="button button--compact" to="/groups/new">
          <Plus size={18} aria-hidden />
          Add a group
        </Link>
      </PageHead>
      <div className="filters">
        <Search label="Search groups" placeholder="Group name" initial={q} onSearch={setQ} />
        <Chips
          label="Show"
          value={status}
          onChange={setStatus}
          options={[
            ['ACTIVE', 'Active'],
            ['ARCHIVED', 'Archived'],
          ]}
        />
      </div>
      <PagedRows<Summary>
        path={query('/groups', { status, q })}
        count={(total) => countOf(total, 'group')}
        empty={
          <Empty
            icon={<UsersRound size={20} />}
            title={q ? 'No group matches' : archived ? 'No archived groups' : 'No groups yet'}
          >
            {q
              ? 'Try another name.'
              : archived
                ? 'Groups you archive are kept here.'
                : 'A group is one class of students with its instructors. Add one, then enrol its students.'}
          </Empty>
        }
      >
        {groupRow}
      </PagedRows>
    </>
  );
}

export function Group({ id }: { id: string }) {
  const loaded = useRecord<Detail>(`/groups/${id}`);
  const group = loaded.value;
  const archived = group?.status === 'ARCHIVED';
  return (
    <>
      <PageHead
        title={group?.name ?? 'Group'}
        up={{ to: '/groups', label: 'Groups' }}
        {...(group?.description ? { lead: group.description } : {})}
        {...(archived ? { pill: ARCHIVED } : {})}
      >
        {group && !archived && (
          <Link className="button button--secondary button--compact" to={`/groups/${id}/edit`}>
            <Pencil size={18} aria-hidden />
            Edit group
          </Link>
        )}
      </PageHead>
      <When loaded={loaded}>{(value) => <GroupDetails group={value} />}</When>
    </>
  );
}

function GroupDetails({ group }: { group: Detail }) {
  const { api, store, ask, say } = useAdmin();
  const [picking, setPicking] = useState<'STUDENT' | 'INSTRUCTOR' | null>(null);
  const archived = group.status === 'ARCHIVED';
  const students = useList<Enrollment>(`/groups/${group.id}/enrollments?pageSize=100`);

  /** Says what happened, or that nothing needed to change. */
  async function change(path: string, done: string, unchanged: string, body?: unknown) {
    const { changed } = await api.change<{ changed: boolean }>(
      'POST',
      `/groups/${group.id}/${path}`,
      body,
    );
    store.changed();
    return changed ? done : unchanged;
  }

  function unassign(person: Schemas['Person']) {
    const name = nameOf(person);
    ask({
      title: `Remove ${name}?`,
      message: `They stop teaching ${group.name} and no longer see its class list. Classes they already taught keep their name.`,
      confirm: 'Remove instructor',
      danger: true,
      act: () =>
        change(
          `instructors/${person.id}/remove`,
          `${name} removed from this group`,
          `${name} had already been removed`,
        ),
    });
  }

  function unenrol({ student }: Enrollment) {
    const name = nameOf(student);
    ask({
      title: `Remove ${name}?`,
      message: `They leave ${group.name} and stop seeing its classes at once. Their past attendance and results are kept.`,
      confirm: 'Remove student',
      danger: true,
      reason: { required: false, hint: 'For example: moved to another group' },
      act: (reason) =>
        change(
          `enrollments/${student.id}/remove`,
          `${name} removed`,
          `${name} had already left`,
          reason ? { reason } : {},
        ),
    });
  }

  function archive() {
    ask({
      title: `Archive ${group.name}?`,
      message:
        'Its upcoming classes are cancelled, and they stay cancelled if you restore the group later. Its students and instructors stop seeing it. The class list and past classes are kept.',
      confirm: 'Archive group',
      danger: true,
      act: async () => {
        const result = await api.change<Schemas['GroupArchiveResult']>(
          'POST',
          `/groups/${group.id}/archive`,
        );
        store.changed();
        if (!result.changed) return 'The group was already archived';
        return result.cancelledClasses === 0
          ? 'Group archived'
          : `Group archived. ${countOf(result.cancelledClasses, 'upcoming class', 'upcoming classes')} cancelled`;
      },
    });
  }

  function restore() {
    ask({
      title: `Restore ${group.name}?`,
      message: 'Its students and instructors see it again.',
      confirm: 'Restore group',
      act: () => change('restore', 'Group restored', 'The group was already active'),
    });
  }

  return (
    <div className="columns">
      <Section
        title={students.value ? countOf(students.value.total, 'student') : 'Students'}
        note={!archived && 'Removing a student keeps their past attendance and results.'}
      >
        <When loaded={students}>
          {({ items, page, totalPages }) => (
            <>
              <Rows>
                {!archived && (
                  <Row
                    icon={<Plus size={20} />}
                    title="Enrol a student"
                    onClick={() => setPicking('STUDENT')}
                  />
                )}
                {items.length === 0 && archived && (
                  <Row icon={<User size={20} />} title="No students" />
                )}
                {items.map((each) => (
                  <Row
                    key={each.id}
                    to={`/people/${each.student.id}`}
                    lead={<Avatar name={nameOf(each.student)} photoUrl={each.student.photoUrl} />}
                    title={nameOf(each.student)}
                    lines={[each.student.phoneE164 && displayPhone(each.student.phoneE164)]}
                    aside={
                      !archived && (
                        <RemoveButton person={each.student} onRemove={() => unenrol(each)} />
                      )
                    }
                  />
                ))}
              </Rows>
              {page < totalPages && (
                <Button look="secondary" compact busy={students.loading} onClick={students.more}>
                  Show more
                </Button>
              )}
            </>
          )}
        </When>
      </Section>
      <div className="stack">
        <Section title={group.instructors.length === 1 ? 'Instructor' : 'Instructors'}>
          <Rows>
            {group.instructors.map((person) => (
              <Row
                key={person.id}
                to={`/people/${person.id}`}
                lead={<Avatar name={nameOf(person)} photoUrl={person.photoUrl} />}
                title={nameOf(person)}
                aside={
                  !archived && <RemoveButton person={person} onRemove={() => unassign(person)} />
                }
              />
            ))}
            {archived && group.instructors.length === 0 && (
              <Row icon={<User size={20} />} title="No instructor" />
            )}
            {!archived && (
              <Row
                icon={<Plus size={20} />}
                title="Assign an instructor"
                onClick={() => setPicking('INSTRUCTOR')}
              />
            )}
          </Rows>
        </Section>
        <PastStudents groupId={group.id} />
        <Section
          note={
            archived &&
            'Restoring brings its students and instructors back. Classes cancelled when it was archived stay cancelled.'
          }
        >
          <Rows>
            {archived ? (
              <Row icon={<ArchiveRestore size={20} />} title="Restore group" onClick={restore} />
            ) : (
              <Row
                danger
                icon={<Archive size={20} />}
                title="Archive group"
                lines={['When the class has finished']}
                onClick={archive}
              />
            )}
          </Rows>
        </Section>
      </div>
      {picking && (
        <PickPerson
          role={picking}
          onClose={() => setPicking(null)}
          onPick={async (user) => {
            const name = nameOf(user);
            say(
              picking === 'STUDENT'
                ? await change(
                    'enrollments',
                    `${name} enrolled`,
                    `${name} is already in this group`,
                    {
                      studentId: user.id,
                    },
                  )
                : await change(
                    'instructors',
                    `${name} now teaches this group`,
                    `${name} already teaches this group`,
                    { instructorId: user.id },
                  ),
            );
          }}
        />
      )}
    </div>
  );
}

const RemoveButton = ({
  person,
  onRemove,
}: {
  person: { name: string | null };
  onRemove: () => void;
}) => (
  <button
    type="button"
    className="icon-button"
    aria-label={`Remove ${nameOf(person)}`}
    onClick={onRemove}
  >
    <UserX size={18} aria-hidden />
  </button>
);

/** Students who were removed, with when, by whom and why. */
function PastStudents({ groupId }: { groupId: string }) {
  const list = useList<Enrollment>(`/groups/${groupId}/enrollments?status=ALL&pageSize=100`);
  const past = list.value?.items.filter((each) => each.status === 'REMOVED') ?? [];
  const more = list.value !== undefined && list.value.page < list.value.totalPages;
  if (past.length === 0 && !more) return null;
  return (
    <details className="card rows">
      <summary>Past students</summary>
      <ul>
        {past.map((each) => (
          <Row
            key={each.id}
            to={`/people/${each.student.id}`}
            title={nameOf(each.student)}
            lines={[
              `Removed${each.removedAt ? ` ${date(each.removedAt)}` : ''}${each.removedBy ? ` by ${nameOf(each.removedBy)}` : ''}`,
              each.removalReason && `“${each.removalReason}”`,
            ]}
          />
        ))}
        {more && (
          <li className="row">
            <Button look="secondary" compact busy={list.loading} onClick={list.more}>
              Show more
            </Button>
          </li>
        )}
      </ul>
      <p className="note row">
        They keep their attendance and results. Enrol them again to give back access.
      </p>
    </details>
  );
}

// ---- Adding and editing ---------------------------------------------------------

export const NewGroup = () => (
  <>
    <PageHead title="Add a group" up={{ to: '/groups', label: 'Groups' }} />
    <GroupForm />
  </>
);

export function EditGroup({ id }: { id: string }) {
  const loaded = useFresh<Detail>(`/groups/${id}`);
  return (
    <>
      <PageHead
        title="Edit group"
        up={{ to: `/groups/${id}`, label: loaded.value?.name ?? 'Group' }}
      />
      <When loaded={loaded} rows={2}>
        {(group) => <GroupForm group={group} />}
      </When>
    </>
  );
}

const NAME = { min: 2, max: 120 };
const DESCRIPTION_MAX = 2000;

function GroupForm({ group }: { group?: Detail }) {
  const { api, store, say } = useAdmin();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    const tidy = name.trim().replace(/\s+/g, ' ');
    if (tidy.length < NAME.min) {
      setError(`Use ${NAME.min} characters or more.`);
      return;
    }
    setBusy(true);
    setError(null);
    const body = { name: tidy, description: description.trim() || null };
    try {
      const saved = group
        ? await api.change<Detail>('PATCH', `/groups/${group.id}`, body)
        : await api.change<Detail>('POST', '/groups', body);
      store.changed();
      say(group ? 'Group updated' : 'Group added');
      go(`/groups/${saved.id}`, { replace: true });
    } catch (failure) {
      setError(problemOf(failure));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={(event) => void submit(event)} noValidate>
      <Field
        label="Group name"
        value={name}
        error={error}
        maxLength={NAME.max}
        placeholder="For example: Weekday Evenings – Group A"
        autoComplete="off"
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
      />
      <TextArea
        label="Description (optional)"
        value={description}
        maxLength={DESCRIPTION_MAX}
        help="Its students and instructors see this."
        onChange={(event) => setDescription(event.target.value)}
      />
      <Button type="submit" busy={busy}>
        {group ? 'Save changes' : 'Add group'}
      </Button>
    </form>
  );
}
