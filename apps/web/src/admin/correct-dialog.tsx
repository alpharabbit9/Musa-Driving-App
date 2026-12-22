'use client';

import { type SubmitEvent, useState } from 'react';
import type { Schemas } from '@/lib/api';
import { Button, Dialog, Field } from '@/views/parts';
import { useAdmin } from './context';
import { nameOf, percent } from './labels';
import { instantInClass, londonTime, timeRange } from './uk-time';
import { Problem, problemOf, TextArea, Toggle } from './ui';

type PersonAttendance = Schemas['PersonAttendance'];
type Interval = Schemas['AttendanceInterval'];

const REASON = { min: 3, max: 500 };

/** Corrected to no time at all: kept in the record, not counted. */
export const notCounted = ({ joinedAt, leftAt, correction }: Interval) =>
  correction !== null && leftAt === joinedAt;

/** Corrects one time a student was in a class, or adds one the system missed. */
export function CorrectDialog({
  data,
  interval,
  onClose,
}: {
  data: PersonAttendance;
  interval: Interval | null;
  onClose: () => void;
}) {
  const { api, store, say } = useAdmin();
  const { meeting, student } = data;
  const classStart = new Date(meeting.startedAt ?? meeting.startsAt);
  const classEnd = new Date(meeting.endedAt ?? meeting.endsAt);
  const joinedBefore = interval ? new Date(interval.joinedAt) : classStart;
  // An uncertain leaving time starts at the end of the class.
  const leftBefore =
    interval?.leftAt && !interval.needsReview && !notCounted(interval)
      ? new Date(interval.leftAt)
      : classEnd;
  const [count, setCount] = useState(true);
  const [joined, setJoined] = useState(() => londonTime(joinedBefore));
  const [left, setLeft] = useState(() => londonTime(leftBefore));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ time?: string | null; reason?: string | null }>({});
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    // A time that wasn't touched keeps its seconds.
    const at = (text: string, before: Date) =>
      text === londonTime(before) ? before : instantInClass(text, classStart);
    const filled = joined !== '' && left !== '';
    const joinedAt = count && filled ? at(joined, joinedBefore) : joinedBefore;
    const leftAt = !count ? joinedAt : filled ? at(left, leftBefore) : leftBefore;
    const found = {
      time: !count
        ? null
        : !filled
          ? 'Enter both times.'
          : leftAt <= joinedAt
            ? 'The leaving time must be after the joining time.'
            : null,
      reason:
        reason.trim().length < REASON.min
          ? `Give a short reason (${REASON.min} characters or more).`
          : null,
    };
    setErrors(found);
    if (found.time || found.reason) return;
    setBusy(true);
    const body = {
      joinedAt: joinedAt.toISOString(),
      leftAt: leftAt.toISOString(),
      reason: reason.trim(),
    };
    try {
      const saved = interval
        ? await api.change<PersonAttendance>(
            'POST',
            `/admin/attendance/${interval.id}/correction`,
            body,
          )
        : await api.change<PersonAttendance>('POST', '/admin/attendance', {
            meetingId: meeting.id,
            userId: student.user.id,
            ...body,
          });
      store.changed();
      say(
        `Attendance corrected. ${nameOf(saved.student.user)}: ${percent(saved.student.percentage)}.`,
      );
      onClose();
    } catch (error) {
      setErrors({ time: problemOf(error) });
      setBusy(false);
    }
  }

  return (
    <Dialog title={interval ? 'Correct a time' : 'Add a missing time'} onClose={onClose}>
      <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
        <p className="note">
          {nameOf(student.user)}. The class was live{' '}
          {timeRange(classStart.toISOString(), classEnd.toISOString())} UK time; only time in it
          counts.
        </p>
        {interval && (
          <ul>
            <Toggle
              label="Count this time"
              detail={count ? null : 'It won’t count towards the result'}
              checked={count}
              onChange={setCount}
            />
          </ul>
        )}
        {count && (
          <div className="field-pair">
            <Field
              label="Joined"
              type="time"
              value={joined}
              onChange={(event) => setJoined(event.target.value)}
            />
            <Field
              label="Left"
              type="time"
              value={left}
              onChange={(event) => setLeft(event.target.value)}
            />
          </div>
        )}
        <Problem text={errors.time} />
        <TextArea
          label="Reason"
          rows={2}
          value={reason}
          error={errors.reason ?? null}
          maxLength={REASON.max}
          placeholder="For example: their phone lost connection"
          help="Saved in the activity log with your name."
          onChange={(event) => setReason(event.target.value)}
        />
        <div className="dialog__actions">
          <Button look="secondary" compact onClick={onClose} disabled={busy}>
            Go back
          </Button>
          <Button type="submit" compact busy={busy}>
            {interval ? 'Save correction' : 'Add time'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
