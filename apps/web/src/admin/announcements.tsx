'use client';

import { Megaphone, Send, UsersRound } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import type { Schemas } from '@/lib/api';
import { Button, Field } from '@/views/parts';
import { useAdmin } from './context';
import { AUDIENCE, countOf, nameOf, type PillCopy } from './labels';
import { PickGroup } from './pickers';
import { go, Link } from './router';
import { useRecord, useRefreshing } from './store';
import { when } from './uk-time';
import {
  Chips,
  Counts,
  Empty,
  Fact,
  Facts,
  PagedRows,
  PageHead,
  Pill,
  Problem,
  Row,
  Rows,
  Section,
  TextArea,
  When,
} from './ui';

type Announcement = Schemas['Announcement'];
type Audience = Schemas['AnnouncementAudience'];

const audienceOf = ({ audience, group }: Announcement) =>
  audience === 'GROUP' ? nameOf(group, 'One group') : AUDIENCE[audience];

const read = ({ recipients, read: seen }: Schemas['DeliveryStats']) =>
  recipients === 0 ? 'No one' : `${seen} of ${recipients} read`;

export const Announcements = () => (
  <>
    <PageHead title="Announcements" lead="News for everyone, a role or a group.">
      <Link className="button button--compact" to="/announcements/new">
        <Megaphone size={18} aria-hidden />
        New announcement
      </Link>
    </PageHead>
    <div className="stack">
      <LastWeek />
      <PagedRows<Announcement>
        path="/admin/announcements"
        count={(total) => countOf(total, 'announcement')}
        note="Times are UK time"
        empty={
          <Empty icon={<Megaphone size={20} />} title="No announcements yet">
            Send news to everyone, all students, all instructors or one group. It appears in their
            Notifications and as a push.
          </Empty>
        }
      >
        {(each) => (
          <Row
            key={each.id}
            to={`/announcements/${each.id}`}
            icon={<Megaphone size={20} />}
            title={each.title}
            lines={[`${audienceOf(each)} · ${when(each.createdAt)}`]}
            value={each.dispatchedAt ? read(each.stats) : 'Sending…'}
          />
        )}
      </PagedRows>
    </div>
  </>
);

const PUSH: Record<Schemas['NotificationsSummary']['pushProvider'], PillCopy & { note?: string }> =
  {
    fcm: { label: 'Push on', tone: 'success' },
    log: {
      label: 'Push: test mode',
      tone: 'info',
      note: 'Pushes are written to the server log instead of being sent. Notifications still appear in the app.',
    },
    none: {
      label: 'Push not set up',
      tone: 'warning',
      note: 'Pushes aren’t being sent. Notifications still appear in the app.',
    },
  };

/** How notifications did over the last week. */
function LastWeek() {
  const loaded = useRecord<Schemas['NotificationsSummary']>('/admin/notifications/summary');
  return (
    <When loaded={loaded} rows={1}>
      {({ pushProvider, last7Days, activeDevices }) => {
        const { note, ...pill } = PUSH[pushProvider];
        return (
          <section className="section" aria-label="Last 7 days">
            <div className="buttons">
              <h2>Last 7 days</h2>
              <Pill {...pill} />
            </div>
            <Counts
              counts={[
                ['Notifications', last7Days.notifications],
                ['Pushes sent', last7Days.pushSent],
                ['Failed', last7Days.pushFailed],
                ['Phones', activeDevices],
              ]}
            />
            {note && <p className="note">{note}</p>}
          </section>
        );
      }}
    </When>
  );
}

const TITLE_MAX = 120;
const BODY_MAX = 1000;
const MIN = 2;

export function NewAnnouncement() {
  const { api, store, ask } = useAdmin();
  const [audience, setAudience] = useState<Audience>('EVERYONE');
  const [group, setGroup] = useState<{ id: string; name: string } | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [picking, setPicking] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<'group' | 'title' | 'body', string | null>>>(
    {},
  );
  const toGroup = audience === 'GROUP';

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const found = {
      group: toGroup && !group ? 'Choose a group.' : null,
      title: title.trim().length < MIN ? 'Add a title.' : null,
      body: body.trim().length < MIN ? 'Write the message.' : null,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const who = {
      EVERYONE: 'everyone on the platform',
      STUDENTS: 'all students',
      INSTRUCTORS: 'all instructors',
      GROUP: `the students and instructors in ${group?.name ?? 'the group'}`,
    }[audience];
    ask({
      title: 'Send announcement?',
      message: `It goes to ${who} straight away, in the app and as a push. It can’t be unsent.`,
      confirm: 'Send',
      act: async () => {
        const sent = await api.change<Announcement>('POST', '/admin/announcements', {
          title: title.trim(),
          body: body.trim(),
          audience,
          ...(toGroup && group ? { groupId: group.id } : {}),
        });
        store.changed();
        go(`/announcements/${sent.id}`, { replace: true });
        return 'Announcement sent';
      },
    });
  }

  return (
    <>
      <PageHead title="New announcement" up={{ to: '/announcements', label: 'Announcements' }} />
      <form className="form" onSubmit={submit} noValidate>
        <div className="section">
          <Chips
            label="Send to"
            showLabel
            value={audience}
            onChange={setAudience}
            options={(Object.keys(AUDIENCE) as Audience[]).map(
              (each) => [each, AUDIENCE[each]] as const,
            )}
          />
          {toGroup && (
            <>
              <Rows>
                <Row
                  icon={<UsersRound size={20} />}
                  title={group?.name ?? 'Choose a group'}
                  onClick={() => setPicking(true)}
                  picks
                />
              </Rows>
              <Problem text={errors.group} />
            </>
          )}
        </div>
        <Field
          label="Title"
          value={title}
          error={errors.title ?? null}
          maxLength={TITLE_MAX}
          placeholder="For example: Office closed on Friday"
          autoComplete="off"
          onChange={(event) => setTitle(event.target.value)}
        />
        <TextArea
          label="Message"
          rows={6}
          value={body}
          error={errors.body ?? null}
          maxLength={BODY_MAX}
          help={`${body.length} of ${BODY_MAX} characters`}
          onChange={(event) => setBody(event.target.value)}
        />
        <p className="note">
          Don’t include phone numbers, join codes or anything private: the title and the start of
          the message show on lock screens.
        </p>
        <Button type="submit" icon={<Send size={18} aria-hidden />}>
          Send announcement
        </Button>
        {picking && (
          <PickGroup
            onClose={() => setPicking(false)}
            onPick={({ id, name }) => setGroup({ id, name })}
          />
        )}
      </form>
    </>
  );
}

export function OneAnnouncement({ id }: { id: string }) {
  const loaded = useRecord<Announcement>(`/admin/announcements/${id}`);
  const item = loaded.value;
  const sending = item?.dispatchedAt === null;
  useRefreshing(sending, 5_000, loaded.reload);
  return (
    <>
      <PageHead
        title={item?.title ?? 'Announcement'}
        up={{ to: '/announcements', label: 'Announcements' }}
        {...(item
          ? { lead: `${audienceOf(item)} · ${when(item.createdAt)} · by ${nameOf(item.createdBy)}` }
          : {})}
        {...(sending ? { pill: { label: 'Sending', tone: 'info' } } : {})}
      />
      <When loaded={loaded}>
        {({ body, stats }) => (
          <div className="stack">
            <div className="card prose">{body}</div>
            <Section
              title="Delivery"
              note="“No push” means the person turned these off or has no phone signed in. They still see it in the app."
            >
              <Facts>
                <Fact label="Recipients">{stats.recipients}</Fact>
                <Fact label="Read">{stats.read}</Fact>
                <Fact label="Pushed">{stats.pushed}</Fact>
                {stats.pending > 0 && <Fact label="Waiting">{stats.pending}</Fact>}
                <Fact label="Push failed">{stats.failed}</Fact>
                <Fact label="No push">{stats.noPush}</Fact>
              </Facts>
            </Section>
          </div>
        )}
      </When>
    </>
  );
}
