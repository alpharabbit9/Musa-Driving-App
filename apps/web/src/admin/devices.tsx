'use client';

import { Laptop, Smartphone } from 'lucide-react';
import { useState } from 'react';
import type { Schemas } from '@/lib/api';
import { displayPhone } from '@/lib/phone';
import { Button, Dialog } from '@/views/parts';
import { type Admin, type Ask, useAdmin } from './context';
import { countOf, deviceLabel, nameOf, personName, sessionState } from './labels';
import { Link } from './router';
import { query, useRecord } from './store';
import { when } from './uk-time';
import { Chips, Empty, Fact, Facts, PagedRows, PageHead, Row, useKept } from './ui';

type Session = Schemas['AdminSession'];

export const deviceIcon = (session: Session) =>
  session.device?.platform === 'WEB' ? <Laptop size={20} /> : <Smartphone size={20} />;

export const signingOut = ({ api, store }: Admin, session: Session, name: string): Ask => ({
  title: 'Sign out this device?',
  message: `${name} is signed out of ${deviceLabel(session.device)}. They can sign in again with a code.`,
  confirm: 'Sign out device',
  danger: true,
  act: async () => {
    await api.change('POST', `/admin/sessions/${session.id}/revoke`);
    store.changed();
    return 'Device signed out';
  },
});

export function Devices() {
  const [status, setStatus] = useKept<'active' | 'all'>('devices', 'active');
  return (
    <>
      <PageHead
        title="Devices and sessions"
        lead="Students can be signed in on one device. Instructors and admins can use the app and the website together. If someone lost their phone or sees “Already signed in elsewhere”, sign out the old device here."
      />
      <div className="filters">
        <Chips
          label="Show"
          value={status}
          onChange={setStatus}
          options={[
            ['active', 'Signed in now'],
            ['all', 'All sessions'],
          ]}
        />
      </div>
      <SessionList path={query('/admin/sessions', { status })} active={status === 'active'} named />
    </>
  );
}

export function PersonDevices({ id }: { id: string }) {
  const { value } = useRecord<Schemas['AdminUserDetail']>(`/admin/users/${id}`);
  return (
    <>
      <PageHead
        title="Session history"
        up={{ to: `/people/${id}`, label: value ? personName(value) : 'Person' }}
      />
      <SessionList path={`/admin/users/${id}/sessions`} />
    </>
  );
}

function SessionList({
  path,
  active = false,
  named = false,
}: {
  path: string;
  active?: boolean;
  named?: boolean;
}) {
  const [open, setOpen] = useState<Session | null>(null);
  return (
    <>
      <PagedRows<Session>
        path={path}
        count={(total) => countOf(total, 'device')}
        empty={
          <Empty
            icon={<Smartphone size={20} />}
            title={active ? 'No one is signed in' : 'No sessions yet'}
          />
        }
      >
        {(session) => (
          <Row
            key={session.id}
            icon={deviceIcon(session)}
            title={named ? nameOf(session.user) : deviceLabel(session.device)}
            lines={[named && deviceLabel(session.device), `Signed in ${when(session.createdAt)}`]}
            pill={{ label: sessionState(session), tone: session.active ? 'success' : 'neutral' }}
            onClick={() => setOpen(session)}
          />
        )}
      </PagedRows>
      {open && <SessionDialog session={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SessionDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const admin = useAdmin();
  const { device, user } = session;
  const mine = session.id === admin.me.session.id;
  return (
    <Dialog title={nameOf(user)} onClose={onClose}>
      <Facts>
        <Fact label="Mobile">{displayPhone(user.phoneE164)}</Fact>
        <Fact label="Status">{sessionState(session)}</Fact>
        <Fact label="Device">{deviceLabel(device)}</Fact>
        {device?.appVersion && <Fact label="App version">{device.appVersion}</Fact>}
        <Fact label="Signed in">{when(session.createdAt)}</Fact>
        {device && <Fact label="Last active">{when(device.lastSeenAt)}</Fact>}
        {session.active && <Fact label="Expires">{when(session.expiresAt)}</Fact>}
        {session.revokedAt && (
          <Fact label="Ended">
            {when(session.revokedAt)}
            {session.revokedBy && ` by ${nameOf(session.revokedBy)}`}
          </Fact>
        )}
      </Facts>
      {session.active && mine && (
        <p className="note">This is the browser you are using now. Use Sign out in the menu.</p>
      )}
      <div className="dialog__actions">
        <Link className="button button--secondary button--compact" to={`/people/${user.id}`}>
          View person
        </Link>
        {session.active && !mine && (
          <Button
            look="danger"
            compact
            onClick={() => {
              onClose();
              admin.ask(signingOut(admin, session, nameOf(user)));
            }}
          >
            Sign out device
          </Button>
        )}
      </div>
    </Dialog>
  );
}
