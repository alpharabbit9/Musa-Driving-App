'use client';

import { ScrollText } from 'lucide-react';
import { useState } from 'react';
import type { Schemas } from '@/lib/api';
import { Dialog } from '@/views/parts';
import { actionLabel, actorLabel, countOf, personName } from './labels';
import { query, useRecord } from './store';
import { when } from './uk-time';
import { Chips, Empty, Fact, Facts, PagedRows, PageHead, Row, useKept } from './ui';

type Entry = Schemas['AuditLogEntry'];

/** Kinds of change to filter by (API `action` groups). */
const KINDS = {
  all: ['All', ''],
  accounts: ['Accounts', 'account.*,user.*'],
  roles: ['Roles', 'role.*'],
  devices: ['Devices', 'session.*'],
  groups: ['Groups', 'group.*,enrollment.*,instructor.*'],
  classes: ['Classes', 'meeting.*,participant.*,attendance.*,join_code.*'],
} as const;
type Kind = keyof typeof KINDS;

export const Activity = () => (
  <>
    <PageHead title="Activity log" lead="Who changed what, and when. The log can’t be edited." />
    <Log />
  </>
);

export function PersonActivity({ id }: { id: string }) {
  const { value } = useRecord<Schemas['AdminUserDetail']>(`/admin/users/${id}`);
  return (
    <>
      <PageHead
        title="Activity"
        up={{ to: `/people/${id}`, label: value ? personName(value) : 'Person' }}
        lead="Changes made to this person’s account. The log can’t be edited."
      />
      <Log targetId={id} />
    </>
  );
}

function Log({ targetId }: { targetId?: string }) {
  const [kind, setKind] = useKept<Kind>(targetId ? 'activity.person' : 'activity', 'all');
  const [open, setOpen] = useState<Entry | null>(null);
  return (
    <>
      <div className="filters">
        <Chips
          label="Show"
          value={kind}
          onChange={setKind}
          options={(Object.keys(KINDS) as Kind[]).map((each) => [each, KINDS[each][0]] as const)}
        />
      </div>
      <PagedRows<Entry>
        path={query('/admin/audit-logs', { action: KINDS[kind][1], targetId })}
        count={(total) => countOf(total, 'entry', 'entries')}
        note="Times are UK time"
        empty={<Empty icon={<ScrollText size={20} />} title="Nothing recorded yet" />}
      >
        {(entry) => (
          <Row
            key={entry.id}
            title={actionLabel(entry.action)}
            lines={[entry.targetName]}
            value={`${actorLabel(entry)} · ${when(entry.createdAt)}`}
            onClick={() => setOpen(entry)}
          />
        )}
      </PagedRows>
      {open && <EntryDialog entry={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const EntryDialog = ({ entry, onClose }: { entry: Entry; onClose: () => void }) => (
  <Dialog title={actionLabel(entry.action)} onClose={onClose}>
    <Facts>
      <Fact label="By">{actorLabel(entry)}</Fact>
      <Fact label="When">{when(entry.createdAt)}</Fact>
      <Fact label="Changed">{entry.targetName ?? entry.targetType}</Fact>
      <Fact label="Action">{entry.action}</Fact>
      {entry.requestId && <Fact label="Reference">{entry.requestId}</Fact>}
    </Facts>
    {(
      [
        ['Before', entry.before],
        ['After', entry.after],
        ['More', entry.metadata],
      ] as const
    ).map(
      ([label, data]) =>
        data != null && (
          <section className="section" key={label}>
            <h3>{label}</h3>
            <pre className="data">{JSON.stringify(data, null, 2)}</pre>
          </section>
        ),
    )}
  </Dialog>
);
