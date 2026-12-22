'use client';

import {
  CircleAlert,
  CircleOff,
  ClipboardCheck,
  Clock,
  Hourglass,
  Info,
  Plus,
  Radio,
  SlidersHorizontal,
  UsersRound,
} from 'lucide-react';
import { useState } from 'react';
import type { Schemas } from '@/lib/api';
import { Avatar } from '@/views/tiles';
import { CorrectDialog, notCounted } from './correct-dialog';
import { attendanceSummary, attended, countOf, nameOf, percent, resultPill } from './labels';
import { query, useRecord, useRefreshing } from './store';
import { time, timeRange, when } from './uk-time';
import {
  Chips,
  Counts,
  Empty,
  Fact,
  Facts,
  Notice,
  PagedRows,
  PageHead,
  Pill,
  Row,
  Rows,
  Search,
  Section,
  useKept,
  When,
} from './ui';

type ClassRow = Schemas['AttendanceMeeting'];
type ClassAttendance = Schemas['MeetingAttendance'];
type Student = Schemas['StudentAttendance'];
type PersonAttendance = Schemas['PersonAttendance'];
type Interval = Schemas['AttendanceInterval'];

const LIVE = { label: 'Live', tone: 'success' } as const;
const REFRESH_MS = 20_000;

export function Attendance() {
  const [q, setQ] = useKept('attendance.q', '');
  const [show, setShow] = useKept<'all' | 'check'>('attendance', 'all');
  const check = show === 'check';
  return (
    <>
      <PageHead title="Attendance" lead="Results for every class, and corrections." />
      <div className="filters">
        <Search label="Search classes" placeholder="Class title" initial={q} onSearch={setQ} />
        <Chips
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            ['all', 'All classes'],
            ['check', 'To check'],
          ]}
        />
      </div>
      <PagedRows<ClassRow>
        path={query('/attendance/meetings', { q, needsReview: check ? 'true' : null })}
        count={(total) => countOf(total, 'class', 'classes')}
        empty={
          <Empty
            icon={<ClipboardCheck size={20} />}
            title={
              q ? 'No class with that title' : check ? 'Nothing to check' : 'No attendance yet'
            }
          >
            {q
              ? 'Check the spelling or clear the search.'
              : check
                ? 'Every recorded time is certain.'
                : 'Classes appear here once they start.'}
          </Empty>
        }
      >
        {(row) => (
          <Row
            key={row.meeting.id}
            to={`/classes/${row.meeting.id}/attendance`}
            icon={row.state === 'LIVE' ? <Radio size={20} /> : <ClipboardCheck size={20} />}
            title={row.meeting.title}
            lines={[`${when(row.meeting.startsAt)} · ${row.meeting.group.name}`]}
            value={attendanceSummary(row)}
            pill={
              row.state === 'LIVE'
                ? LIVE
                : row.totals.needsReview > 0
                  ? { label: `${row.totals.needsReview} to check`, tone: 'warning' }
                  : null
            }
          />
        )}
      </PagedRows>
    </>
  );
}

// ---- One class ------------------------------------------------------------------

export function AttendanceOfClass({ id }: { id: string }) {
  const loaded = useRecord<ClassAttendance>(`/meetings/${id}/attendance`);
  const data = loaded.value;
  useRefreshing(data?.state === 'LIVE' || data?.state === 'CALCULATING', REFRESH_MS, loaded.reload);
  const ran = Math.floor((data?.meetingSeconds ?? 0) / 60);
  return (
    <>
      <PageHead
        title="Class attendance"
        up={{ to: `/classes/${id}`, label: data?.meeting.title ?? 'Class' }}
        {...(data
          ? {
              lead: [
                data.meeting.group.name,
                when(data.meeting.startsAt),
                data.state !== 'NOT_STARTED' &&
                  `${data.state === 'LIVE' ? 'live for' : 'ran for'} ${ran} min`,
              ]
                .filter(Boolean)
                .join(' · '),
            }
          : {})}
      />
      <When loaded={loaded}>{(value) => <ClassResults data={value} />}</When>
    </>
  );
}

function ClassResults({ data }: { data: ClassAttendance }) {
  const [show, setShow] = useState<'ALL' | Schemas['AttendanceResult']>('ALL');
  const { state, totals, students, thresholdPercent } = data;
  const ready = state === 'READY';
  const live = state === 'LIVE';
  if (students.length === 0) {
    const waiting = state === 'NOT_STARTED';
    return (
      <Empty
        icon={<UsersRound size={20} />}
        title={waiting ? 'The class hasn’t started' : 'No students in this class'}
      >
        {waiting && 'Attendance is recorded while the class is live.'}
      </Empty>
    );
  }
  // A filter that has run out of students falls back to everyone.
  const matching = students.filter((each) => show === 'ALL' || each.result === show);
  const shown = matching.length === 0 ? students : matching;
  const inClass = students.filter((each) => each.inClassNow).length;
  return (
    <div className="stack">
      <Counts
        counts={
          live
            ? [
                ['In class now', inClass],
                ['Not in class', totals.students - inClass],
              ]
            : [
                ['Present', totals.present],
                ['Absent', totals.absent],
                ...(totals.pending > 0 ? [['Pending', totals.pending] as const] : []),
              ]
        }
      />
      {live && (
        <Notice icon={<Radio size={18} aria-hidden />}>
          Figures so far. Results follow after the class ends.
        </Notice>
      )}
      {state === 'CALCULATING' && (
        <Notice icon={<Hourglass size={18} aria-hidden />}>
          The class has just ended. Results are ready in a few minutes.
        </Notice>
      )}
      {ready && thresholdPercent === null && (
        <Notice icon={<SlidersHorizontal size={18} aria-hidden />}>
          No minimum percentage is set, so results are pending. Set it in Platform settings.
        </Notice>
      )}
      {ready && totals.needsReview > 0 && (
        <Notice icon={<CircleAlert size={18} aria-hidden />} tone="warning">
          Some times are uncertain, usually after a lost connection. Open each student marked “To
          check” and correct them.
        </Notice>
      )}
      {ready && (
        <Chips
          label="Show"
          value={matching.length === 0 ? 'ALL' : show}
          onChange={setShow}
          options={[
            ['ALL', 'All'],
            ...(totals.present > 0 ? [['PRESENT', 'Present'] as const] : []),
            ...(totals.absent > 0 ? [['ABSENT', 'Absent'] as const] : []),
            ...(totals.pending > 0 ? [['PENDING', 'Pending'] as const] : []),
          ]}
        />
      )}
      <Rows>
        {shown.map((student) => (
          <Row
            key={student.user.id}
            to={`/classes/${data.meeting.id}/attendance/${student.user.id}`}
            lead={<Avatar name={nameOf(student.user)} photoUrl={student.user.photoUrl} />}
            title={nameOf(student.user)}
            lines={[times(student, live)]}
            {...(student.firstJoinedAt
              ? {
                  value: `${percent(student.percentage)} · ${attended(student.attendedSeconds, data.meetingSeconds)}`,
                }
              : {})}
            pill={
              live
                ? student.inClassNow
                  ? { label: 'In class', tone: 'success' }
                  : null
                : ready
                  ? resultPill(student.result, student.needsReview)
                  : null
            }
          />
        ))}
      </Rows>
    </div>
  );
}

function times({ firstJoinedAt, lastLeftAt, needsReview }: Student, live: boolean): string {
  if (!firstJoinedAt) return live ? 'Hasn’t joined' : 'Didn’t join';
  const left = needsReview
    ? ', a leaving time is unknown'
    : lastLeftAt
      ? `, left ${time(lastLeftAt)}`
      : '';
  return `Joined ${time(firstJoinedAt)}${left}`;
}

// ---- One student in one class -----------------------------------------------------

export function AttendanceRecord({ id, userId }: { id: string; userId: string }) {
  const loaded = useRecord<PersonAttendance>(`/meetings/${id}/attendance/${userId}`);
  const data = loaded.value;
  const user = data?.student.user;
  return (
    <>
      <PageHead
        title={user ? nameOf(user) : 'Attendance record'}
        up={{ to: `/classes/${id}/attendance`, label: 'Class attendance' }}
        {...(data && user
          ? {
              picture: <Avatar name={nameOf(user)} photoUrl={user.photoUrl} />,
              lead: `${data.meeting.title}, ${when(data.meeting.startsAt)}`,
            }
          : {})}
      />
      <When loaded={loaded}>{(value) => <RecordDetails data={value} />}</When>
    </>
  );
}

function span(interval: Interval): string {
  const from = time(interval.joinedAt);
  if (notCounted(interval)) return `Joined ${from}, not counted`;
  if (!interval.leftAt) return `${from}, in class now`;
  if (interval.needsReview) return `Joined ${from}, leaving time unknown`;
  return timeRange(interval.joinedAt, interval.leftAt);
}

function spanDetail({ correction, needsReview, joinedAt, leftAt }: Interval): string[] {
  if (correction) {
    return [
      `Corrected by ${nameOf(correction.by, 'an admin')}, ${when(correction.at)}`,
      `“${correction.reason}”`,
    ];
  }
  if (needsReview || !leftAt) return [];
  const minutes = Math.floor((Date.parse(leftAt) - Date.parse(joinedAt)) / 60_000);
  return [minutes === 0 ? 'Less than a minute' : `${minutes} min`];
}

function RecordDetails({ data }: { data: PersonAttendance }) {
  const [correcting, setCorrecting] = useState<Interval | 'new' | null>(null);
  const { student, state, thresholdPercent, canCorrect, intervals } = data;
  const ready = state === 'READY';
  return (
    <div className="stack">
      {student.needsReview && (
        <Notice icon={<CircleAlert size={18} aria-hidden />} tone="warning">
          We couldn’t tell when they left for the time marked below. It isn’t counted until you
          correct it.
        </Notice>
      )}
      <Section
        note={
          !ready
            ? 'Figures so far. The result follows a few minutes after the class ends.'
            : thresholdPercent === null
              ? 'No minimum percentage is set yet, so there is no result.'
              : `Present means ${thresholdPercent}% of the class or more.`
        }
      >
        <Facts>
          {ready && (
            <Fact label="Result">
              <Pill {...resultPill(student.result, student.needsReview)} />
            </Fact>
          )}
          <Fact label="Time in class">
            {attended(student.attendedSeconds, data.meetingSeconds)}
          </Fact>
          <Fact label="Share of the class">{percent(student.percentage)}</Fact>
        </Facts>
      </Section>
      <Section
        title="Times in class"
        note={`Times are UK time.${canCorrect && intervals.length > 0 ? ' Choose one to correct it.' : ''}`}
      >
        <Rows>
          {intervals.length === 0 && <Row icon={<CircleOff size={20} />} title="Never joined" />}
          {intervals.map((interval) => (
            <Row
              key={interval.id}
              icon={
                notCounted(interval) ? (
                  <CircleOff size={20} />
                ) : interval.needsReview ? (
                  <CircleAlert size={20} />
                ) : (
                  <Clock size={20} />
                )
              }
              title={span(interval)}
              lines={spanDetail(interval)}
              pill={interval.needsReview ? { label: 'To check', tone: 'warning' } : null}
              {...(canCorrect ? { onClick: () => setCorrecting(interval) } : {})}
            />
          ))}
          {canCorrect && (
            <Row
              icon={<Plus size={20} />}
              title="Add a missing time"
              onClick={() => setCorrecting('new')}
            />
          )}
        </Rows>
      </Section>
      <Rows>
        <Row
          to={`/people/${student.user.id}/attendance`}
          icon={<ClipboardCheck size={20} />}
          title="All their classes"
        />
      </Rows>
      {correcting && (
        <CorrectDialog
          data={data}
          interval={correcting === 'new' ? null : correcting}
          onClose={() => setCorrecting(null)}
        />
      )}
    </div>
  );
}

// ---- One student's classes ----------------------------------------------------------

export function AttendanceOfPerson({ id }: { id: string }) {
  // The totals cover every class; the list comes a page at a time.
  const path = `/attendance/students/${id}`;
  const loaded = useRecord<Schemas['AttendanceHistory']>(path);
  const name = loaded.value ? nameOf(loaded.value.student) : 'Person';
  return (
    <>
      <PageHead title="Attendance" up={{ to: `/people/${id}`, label: name }} />
      <When loaded={loaded}>
        {({ totals }) => (
          <div className="stack">
            {totals.classes > 0 && (
              <Counts
                counts={[
                  ['Present', totals.present],
                  ['Absent', totals.absent],
                  ...(totals.pending > 0 ? [['Pending', totals.pending] as const] : []),
                ]}
              />
            )}
            {totals.pending > 0 && (
              <Notice icon={<Info size={18} aria-hidden />}>
                Pending classes have no result yet: no minimum percentage is set, or a time needs
                checking.
              </Notice>
            )}
            <PagedRows<Schemas['AttendanceRecord']>
              path={`${path}?pageSize=20`}
              count={(total) => countOf(total, 'class', 'classes')}
              empty={
                <Empty icon={<ClipboardCheck size={20} />} title="No attendance yet">
                  Finished classes appear here.
                </Empty>
              }
            >
              {(each) => (
                <Row
                  key={each.meeting.id}
                  to={`/classes/${each.meeting.id}/attendance/${id}`}
                  title={each.meeting.title}
                  lines={[when(each.meeting.startsAt)]}
                  value={`${percent(each.percentage)} · ${attended(each.attendedSeconds, each.meetingSeconds)}`}
                  pill={resultPill(each.result, each.needsReview)}
                />
              )}
            </PagedRows>
          </div>
        )}
      </When>
    </>
  );
}
