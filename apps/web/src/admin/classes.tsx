'use client';

import {
  Ban,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  CircleX,
  ClipboardCheck,
  KeyRound,
  LogIn,
  Pencil,
  Play,
  Radio,
  RefreshCw,
  Share2,
  Square,
  UsersRound,
} from 'lucide-react';
import { useState } from 'react';
import type { MeetingDetail, Schemas } from '@/lib/api';
import { remember } from '@/lib/memory';
import { ShareDialog } from '@/views/panels';
import { Button } from '@/views/parts';
import { useAdmin } from './context';
import { countOf, duration, MEETING, nameOf } from './labels';
import { Link } from './router';
import { query, useList, useRecord } from './store';
import {
  addDays,
  day,
  londonDate,
  londonInstant,
  longDate,
  monday,
  timeRange,
  when,
  zoneAt,
} from './uk-time';
import {
  Chips,
  Empty,
  Fact,
  Facts,
  keep,
  Notice,
  noted,
  PagedRows,
  PageHead,
  problemOf,
  Row,
  Rows,
  Section,
  useKept,
  When,
} from './ui';

type Summary = Schemas['MeetingSummary'];

export const classRow = (meeting: Summary) => (
  <Row
    key={meeting.id}
    to={`/classes/${meeting.id}`}
    icon={meeting.status === 'LIVE' ? <Radio size={20} /> : <CalendarDays size={20} />}
    title={meeting.title}
    lines={[
      `${day(meeting.startsAt)}, ${timeRange(meeting.startsAt, meeting.endsAt)}`,
      meeting.group.name,
    ]}
    pill={
      meeting.status === 'LIVE' || meeting.status === 'CANCELLED' ? MEETING[meeting.status] : null
    }
  />
);

export const ClassButtons = () => (
  <>
    <Link className="button button--secondary button--compact" to="/classes/now">
      <Radio size={18} aria-hidden />
      Start now
    </Link>
    <Link className="button button--compact" to="/classes/new">
      <CalendarPlus size={18} aria-hidden />
      Schedule a class
    </Link>
  </>
);

export function Classes() {
  const [view, setView] = useKept<'upcoming' | 'week' | 'past'>('classes', 'upcoming');
  return (
    <>
      <PageHead title="Classes">
        <ClassButtons />
      </PageHead>
      <div className="filters">
        <Chips
          label="Show"
          value={view}
          onChange={setView}
          options={[
            ['upcoming', 'Upcoming'],
            ['week', 'Week'],
            ['past', 'Past'],
          ]}
        />
      </div>
      {view === 'week' ? (
        <Week />
      ) : (
        <PagedRows<Summary>
          path={query('/meetings', { when: view })}
          count={(total) => countOf(total, 'class', 'classes')}
          note="Times are UK time"
          empty={
            <Empty
              icon={<CalendarDays size={20} />}
              title={view === 'past' ? 'No past classes' : 'No upcoming classes'}
            >
              {view === 'past'
                ? 'Finished and cancelled classes appear here.'
                : 'Schedule a class for one of your groups.'}
            </Empty>
          }
        >
          {classRow}
        </PagedRows>
      )}
    </>
  );
}

/** Noon, so the day is the same in the UK whatever the clocks do. */
const dayName = (date: string) => day(`${date}T12:00:00Z`);

/** Monday to Sunday side by side; one under another on a narrow screen. */
function Week() {
  const today = londonDate(new Date());
  const thisWeek = monday(today);
  const [start, setStart] = useKept('classes.week', thisWeek);
  const days = Array.from({ length: 7 }, (_, at) => addDays(start, at));
  const list = useList<Summary>(
    query('/meetings', {
      when: 'all',
      from: londonInstant(start, '00:00').toISOString(),
      to: londonInstant(addDays(start, 7), '00:00').toISOString(),
      pageSize: '100',
    }),
  );
  return (
    <div className="section">
      <div className="week-head">
        <button
          type="button"
          className="icon-button"
          aria-label="Previous week"
          onClick={() => setStart(addDays(start, -7))}
        >
          <ChevronLeft size={20} aria-hidden />
        </button>
        <h2 aria-live="polite">
          {dayName(start)} to {dayName(addDays(start, 6))}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Next week"
          onClick={() => setStart(addDays(start, 7))}
        >
          <ChevronRight size={20} aria-hidden />
        </button>
        {start !== thisWeek && (
          <Button look="secondary" compact onClick={() => setStart(thisWeek)}>
            This week
          </Button>
        )}
      </div>
      <When loaded={list}>
        {({ items }) => (
          <div className="card week">
            {days.map((date) => {
              const here = items.filter((each) => londonDate(new Date(each.startsAt)) === date);
              return (
                <section
                  key={date}
                  aria-label={dayName(date)}
                  className={date === today ? 'week__day week__day--today' : 'week__day'}
                >
                  <h3>
                    {dayName(date)}
                    {date === today && <span className="visually-hidden">, today</span>}
                  </h3>
                  {here.length === 0 && <p className="note">No classes</p>}
                  <ul>
                    {here.map((each) => (
                      <li key={each.id}>
                        <Link
                          to={`/classes/${each.id}`}
                          className={
                            each.status === 'CANCELLED'
                              ? 'week__class week__class--cancelled'
                              : 'week__class'
                          }
                        >
                          <span>{timeRange(each.startsAt, each.endsAt)}</span>
                          <span className="strong">{each.title}</span>
                          <span>{each.group.name}</span>
                          {(each.status === 'LIVE' || each.status === 'CANCELLED') && (
                            <span className="strong">{MEETING[each.status].label}</span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </When>
      <p className="note">Times are UK time.</p>
    </div>
  );
}

// ---- One class -------------------------------------------------------------------

const SHARE = 'classes.share';

/** The class page opens with its code and link to share. */
export const shareNext = (id: string) => keep(SHARE, id);

export function Class({ id }: { id: string }) {
  const loaded = useRecord<MeetingDetail>(`/meetings/${id}`);
  const meeting = loaded.value;
  const open = meeting?.status === 'SCHEDULED' || meeting?.status === 'LIVE';
  return (
    <>
      <PageHead
        title={meeting?.title ?? 'Class'}
        up={{ to: '/classes', label: 'Classes' }}
        {...(meeting ? { lead: meeting.group.name, pill: MEETING[meeting.status] } : {})}
      >
        {open && (
          <Link className="button button--secondary button--compact" to={`/classes/${id}/edit`}>
            <Pencil size={18} aria-hidden />
            Edit class
          </Link>
        )}
      </PageHead>
      <When loaded={loaded}>{(value) => <ClassDetails meeting={value} />}</When>
    </>
  );
}

function ClassDetails({ meeting }: { meeting: MeetingDetail }) {
  const { api, store, ask } = useAdmin();
  const [sharing, setSharing] = useState(() => noted(SHARE) === meeting.id);
  const { id, title, status, settings, features } = meeting;
  const open = status === 'SCHEDULED' || status === 'LIVE';

  async function change(path: string, done: string, body?: unknown) {
    await api.change('POST', `/meetings/${id}/${path}`, body);
    store.changed();
    return done;
  }

  /** The class room is on the website's front page, which brings them back here after. */
  function enter() {
    remember({ meeting: id });
    location.assign('/');
  }

  const start = () =>
    ask({
      title: `Start ${title}?`,
      message: features.videoEnabled
        ? 'The class goes live and students with the join code can come in. Then choose Enter class to join it yourself.'
        : 'The class goes live and students with the join code can come in.',
      confirm: 'Start class',
      act: () => change('start', 'Class started'),
    });
  const end = () =>
    ask({
      title: `End ${title}?`,
      message: 'No one can join after this, and the join code stops working.',
      confirm: 'End class',
      danger: true,
      act: () => change('end', 'Class ended'),
    });
  const cancel = () =>
    ask({
      title: `Cancel ${title}?`,
      message: `Students in ${meeting.group.name} see it as cancelled, with your reason. This can’t be undone: schedule a new class instead.`,
      confirm: 'Cancel class',
      danger: true,
      reason: { required: false, hint: 'For example: instructor unwell' },
      act: (reason) => change('cancel', 'Class cancelled', reason ? { reason } : {}),
    });

  return (
    <div className="columns">
      <div className="stack">
        {status === 'CANCELLED' && (
          <Notice icon={<CircleX size={18} aria-hidden />} tone="danger">
            <p className="strong">
              Cancelled{meeting.cancelledAt && ` ${when(meeting.cancelledAt)}`}
            </p>
            <p>{meeting.cancellationReason ?? 'No reason given'}</p>
          </Notice>
        )}
        {status === 'SCHEDULED' && (
          <div className="buttons">
            <Button icon={<Play size={18} aria-hidden />} compact onClick={start}>
              Start class
            </Button>
          </div>
        )}
        {status === 'LIVE' && (
          <div className="buttons">
            {features.videoEnabled && (
              <Button compact icon={<LogIn size={18} aria-hidden />} onClick={enter}>
                Enter class
              </Button>
            )}
            <Button compact look="danger" icon={<Square size={16} aria-hidden />} onClick={end}>
              End class
            </Button>
          </div>
        )}
        <Section title="When">
          <Facts>
            <Fact label="Date">{longDate(meeting.startsAt)}</Fact>
            <Fact label="Time">
              {timeRange(meeting.startsAt, meeting.endsAt)} UK time (
              {zoneAt(new Date(meeting.startsAt))})
            </Fact>
            <Fact label="Length">{duration(meeting.durationMinutes)}</Fact>
            <Fact label="Host">{nameOf(meeting.host)}</Fact>
          </Facts>
        </Section>
        {meeting.description && (
          <Section title="Description">
            <div className="card prose">{meeting.description}</div>
          </Section>
        )}
        <Section
          title="Students can"
          note={`Up to ${countOf(settings.effectiveCapacity, 'student')} at once.`}
        >
          <Facts>
            <Fact label="Use their microphone">{settings.allowStudentMic ? 'Yes' : 'No'}</Fact>
            <Fact label="Turn on their camera">{settings.allowStudentCamera ? 'Yes' : 'No'}</Fact>
            <Fact label="Share their screen">
              {settings.allowStudentScreenShare ? 'Yes' : 'No'}
            </Fact>
          </Facts>
        </Section>
      </div>
      <div className="stack">
        {open && <JoinCode meeting={meeting} onShare={() => setSharing(true)} />}
        <Rows>
          {(status === 'LIVE' || status === 'ENDED') && (
            <Row
              to={`/classes/${id}/attendance`}
              icon={<ClipboardCheck size={20} />}
              title="Attendance"
              lines={[
                status === 'LIVE' ? 'Who is in the class, so far' : 'Who came, and for how long',
              ]}
            />
          )}
          <Row
            to={`/groups/${meeting.group.id}`}
            icon={<UsersRound size={20} />}
            title={meeting.group.name}
            lines={['The group and its students']}
          />
          {status === 'SCHEDULED' && (
            <Row danger icon={<CircleX size={20} />} title="Cancel class" onClick={cancel} />
          )}
        </Rows>
      </div>
      {sharing && (
        <ShareDialog
          api={api}
          meeting={meeting}
          onClose={() => {
            keep(SHARE, null);
            setSharing(false);
          }}
        />
      )}
    </div>
  );
}

function JoinCode({ meeting, onShare }: { meeting: MeetingDetail; onShare: () => void }) {
  const { api, store, ask, say } = useAdmin();
  const [busy, setBusy] = useState(false);
  const active = meeting.joinCode?.active ?? false;
  const path = `/meetings/${meeting.id}/join-codes`;

  async function newCode() {
    await api.change('POST', path);
    store.changed();
    onShare();
    return 'New join code made';
  }

  async function firstCode() {
    setBusy(true);
    try {
      say(await newCode());
    } catch (error) {
      say(problemOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Join code"
      note="Only approved students in this group can join with it. Make a new code if this one was shared outside the group; the old one stops working."
    >
      <Rows>
        <Row
          icon={<KeyRound size={20} />}
          title={active ? 'Code active' : 'No working code'}
          lines={[
            !active
              ? 'Students can’t join until you make a code'
              : meeting.joinCode?.createdAt && `Made ${when(meeting.joinCode.createdAt)}`,
          ]}
        />
        {active ? (
          <>
            <Row icon={<Share2 size={20} />} title="Share link and code" onClick={onShare} />
            <Row
              icon={<RefreshCw size={20} />}
              title="Make a new code"
              onClick={() =>
                ask({
                  title: 'Make a new join code?',
                  message:
                    'The current code stops working at once. Share the new one with your students.',
                  confirm: 'Make new code',
                  act: newCode,
                })
              }
            />
            {meeting.viewer.canRevokeJoinCode && (
              <Row
                danger
                icon={<Ban size={20} />}
                title="Revoke code"
                onClick={() =>
                  ask({
                    title: 'Revoke the join code?',
                    message:
                      'No student can join until a host makes a new code. Use this if the code was shared outside the group.',
                    confirm: 'Revoke code',
                    danger: true,
                    act: async () => {
                      await api.change('POST', `${path}/revoke`);
                      store.changed();
                      return 'Join code revoked';
                    },
                  })
                }
              />
            )}
          </>
        ) : (
          <Row
            icon={<RefreshCw size={20} />}
            title="Make a code"
            disabled={busy}
            onClick={() => void firstCode()}
          />
        )}
      </Rows>
    </Section>
  );
}
