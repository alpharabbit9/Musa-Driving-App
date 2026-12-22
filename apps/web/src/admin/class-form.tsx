'use client';

import { UsersRound } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { Failure, type MeetingDetail, type Schemas } from '@/lib/api';
import { Button, Field } from '@/views/parts';
import { shareNext } from './classes';
import { useAdmin } from './context';
import { duration } from './labels';
import { PickGroup } from './pickers';
import { go } from './router';
import { useFresh } from './store';
import { londonDate, londonInstant, londonTime, time, zoneAt } from './uk-time';
import {
  Chips,
  PageHead,
  Problem,
  problemOf,
  Row,
  Rows,
  Section,
  TextArea,
  Toggle,
  When,
} from './ui';

export const NewClass = ({ instant }: { instant: boolean }) => (
  <>
    <PageHead
      title={instant ? 'Start a class now' : 'Schedule a class'}
      up={{ to: '/classes', label: 'Classes' }}
    />
    <ClassForm instant={instant} />
  </>
);

export function EditClass({ id }: { id: string }) {
  const loaded = useFresh<MeetingDetail>(`/meetings/${id}`);
  return (
    <>
      <PageHead
        title="Edit class"
        up={{ to: `/classes/${id}`, label: loaded.value?.title ?? 'Class' }}
      />
      <When loaded={loaded}>{(meeting) => <ClassForm meeting={meeting} />}</When>
    </>
  );
}

const TITLE = { min: 2, max: 160 };
const DESCRIPTION_MAX = 4000;
const LENGTHS = [30, 45, 60, 90, 120, 180];
const ALLOWED = [
  ['allowStudentMic', 'Use their microphone'],
  ['allowStudentCamera', 'Turn on their camera'],
  ['allowStudentScreenShare', 'Share their screen'],
] as const;

type Where = 'group' | 'title' | 'when' | 'form';
type Errors = Partial<Record<Where, string | null>>;
const FIELD: Record<string, Where> = {
  title: 'title',
  startsAtLocal: 'when',
  durationMinutes: 'when',
  groupId: 'group',
};

const isPast = (at: Date) => at.getTime() <= Date.now();

function ClassForm({ instant = false, meeting }: { instant?: boolean; meeting?: MeetingDetail }) {
  const { api, store, say } = useAdmin();
  const live = meeting?.status === 'LIVE';
  // A new class starts at the next whole hour, UK time, until they choose.
  const [first] = useState(() =>
    meeting ? new Date(meeting.startsAt) : new Date(Date.now() + 3_600_000),
  );
  const [group, setGroup] = useState<{ id: string; name: string } | null>(meeting?.group ?? null);
  const [title, setTitle] = useState(meeting?.title ?? '');
  const [description, setDescription] = useState(meeting?.description ?? '');
  const [date, setDate] = useState(() => londonDate(first));
  const [startTime, setStartTime] = useState(() =>
    meeting ? londonTime(first) : `${londonTime(first).slice(0, 2)}:00`,
  );
  const [minutes, setMinutes] = useState(meeting?.durationMinutes ?? 60);
  const [allowed, setAllowed] = useState({
    allowStudentMic: meeting?.settings.allowStudentMic ?? true,
    allowStudentCamera: meeting?.settings.allowStudentCamera ?? false,
    allowStudentScreenShare: meeting?.settings.allowStudentScreenShare ?? false,
  });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});

  const starts = date && startTime ? londonInstant(date, startTime) : null;
  const ends = starts && new Date(starts.getTime() + minutes * 60_000);
  const moved = !meeting || starts?.getTime() !== Date.parse(meeting.startsAt);
  const choosesStart = !instant && !live && moved;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    const tidy = title.trim().replace(/\s+/g, ' ');
    const found: Errors = {
      group: group ? null : 'Choose a group.',
      title: tidy.length < TITLE.min ? `Use ${TITLE.min} characters or more.` : null,
      when: !choosesStart
        ? null
        : !starts
          ? 'Choose a date and a start time.'
          : isPast(starts)
            ? 'Choose a start time in the future.'
            : null,
    };
    setErrors(found);
    if (!group || Object.values(found).some(Boolean)) return;
    setBusy(true);
    const body = {
      title: tidy,
      description: description.trim() || null,
      durationMinutes: minutes,
      ...allowed,
      ...(choosesStart ? { startsAtLocal: `${date}T${startTime}` } : {}),
    };
    try {
      let id = meeting?.id;
      if (id) await api.change('PATCH', `/meetings/${id}`, body);
      else {
        const made = await api.change<Schemas['CreatedMeeting']>('POST', '/meetings', {
          groupId: group.id,
          type: instant ? 'INSTANT' : 'SCHEDULED',
          ...body,
        });
        id = made.meeting.id;
        shareNext(id);
      }
      store.changed();
      say(meeting ? 'Class updated' : instant ? 'Class started' : 'Class scheduled');
      go(`/classes/${id}`, { replace: true });
    } catch (error) {
      setErrors(placed(error));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={(event) => void submit(event)} noValidate>
      <Section title="Group">
        <Rows>
          <Row
            icon={<UsersRound size={20} />}
            title={group?.name ?? 'Choose a group'}
            {...(meeting ? {} : { onClick: () => setPicking(true), picks: true })}
          />
        </Rows>
        <Problem text={errors.group} />
      </Section>
      <Field
        label="Title"
        value={title}
        error={errors.title ?? null}
        maxLength={TITLE.max}
        placeholder="For example: Road signs and markings"
        autoComplete="off"
        onChange={(event) => setTitle(event.target.value)}
      />
      <TextArea
        label="Description (optional)"
        value={description}
        maxLength={DESCRIPTION_MAX}
        help="Shown to students in the group."
        onChange={(event) => setDescription(event.target.value)}
      />
      {!instant && (
        <div className="field-pair">
          <Field
            label="Date"
            type="date"
            value={date}
            min={londonDate(new Date())}
            disabled={live}
            onChange={(event) => setDate(event.target.value)}
          />
          <Field
            label="Start time"
            type="time"
            value={startTime}
            disabled={live}
            onChange={(event) => setStartTime(event.target.value)}
          />
        </div>
      )}
      <Chips
        label="Length"
        showLabel
        value={minutes}
        onChange={setMinutes}
        options={[...new Set([...LENGTHS, minutes])]
          .sort((a, b) => a - b)
          .map((each) => [each, duration(each)] as const)}
      />
      <div>
        <p className="note" aria-live="polite">
          {live
            ? 'The class is live, so only its length can change.'
            : instant
              ? 'It starts as soon as you choose Start class.'
              : starts &&
                ends &&
                `UK time (${zoneAt(starts)}). Ends at ${time(ends.toISOString())}.`}
        </p>
        <Problem text={errors.when} />
      </div>
      <Section title="Students can" note="A host can change these during the class too.">
        <Rows>
          {ALLOWED.map(([key, label]) => (
            <Toggle
              key={key}
              label={label}
              checked={allowed[key]}
              onChange={(on) => setAllowed({ ...allowed, [key]: on })}
            />
          ))}
        </Rows>
      </Section>
      <Problem text={errors.form} />
      <Button type="submit" busy={busy}>
        {meeting ? 'Save changes' : instant ? 'Start class' : 'Schedule class'}
      </Button>
      {picking && (
        <PickGroup
          onClose={() => setPicking(false)}
          onPick={({ id, name }) => setGroup({ id, name })}
        />
      )}
    </form>
  );
}

/** Puts each problem the API found next to its field. */
function placed(error: unknown): Errors {
  const found: Errors = {};
  if (error instanceof Failure && Array.isArray(error.details)) {
    for (const each of error.details as { path?: string; message?: string }[]) {
      const where = FIELD[each.path ?? ''];
      if (where) found[where] = each.message ?? error.message;
    }
  }
  return Object.keys(found).length > 0 ? found : { form: problemOf(error) };
}
