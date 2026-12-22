'use client';

import { UserCheck } from 'lucide-react';
import type { Schemas } from '@/lib/api';
import { ClassButtons, classRow } from './classes';
import { useAdmin } from './context';
import { countOf, STATUS, type Status } from './labels';
import { useList, useRecord } from './store';
import { Counts, keep, PageHead, Row, Rows, Section, When } from './ui';

const SHOWN = 5;
const STATUSES: readonly Status[] = [
  'ACTIVE',
  'PENDING_APPROVAL',
  'SUSPENDED',
  'REJECTED',
  'DEACTIVATED',
];

/** Opens People showing only this status. */
function showStatus(status: Status) {
  keep('people.q', '');
  keep('people.role', '');
  keep('people.status', status);
}

export function Home() {
  const { me } = useAdmin();
  const dashboard = useRecord<Schemas['AdminDashboard']>('/admin/dashboard');
  const upcoming = useList<Schemas['MeetingSummary']>(`/meetings?when=upcoming&pageSize=${SHOWN}`);
  const first = me.user.name?.trim().split(/\s+/)[0];
  return (
    <>
      <PageHead title={first ? `Hello, ${first}` : 'Hello'} lead="Here’s your school at a glance.">
        <ClassButtons />
      </PageHead>
      <When loaded={dashboard}>
        {({ pendingRegistrations: waiting, activeUsersByRole, activeSessions, usersByStatus }) => (
          <div className="stack">
            <Rows>
              <Row
                to="/registrations"
                icon={<UserCheck size={20} />}
                title={
                  waiting === 0
                    ? 'No registrations to review'
                    : `${countOf(waiting, 'registration')} to review`
                }
                lines={[
                  waiting === 0
                    ? 'New students will appear here.'
                    : 'Students waiting for approval.',
                ]}
              />
            </Rows>
            <Section title="People" note="Active accounts. A person with two roles counts in both.">
              <Counts
                counts={[
                  ['Students', activeUsersByRole.STUDENT],
                  ['Instructors', activeUsersByRole.INSTRUCTOR],
                  ['Admins', activeUsersByRole.ADMIN],
                  ['Signed in now', activeSessions],
                ]}
              />
            </Section>
            <div className="columns">
              <Section title="Coming up">
                <When loaded={upcoming}>
                  {({ items, total }) => (
                    <Rows>
                      {items.length === 0 && (
                        <Row
                          title="No upcoming classes"
                          lines={['Schedule one for any of your groups.']}
                        />
                      )}
                      {items.map(classRow)}
                      {total > SHOWN && <Row title={`All ${total} classes`} to="/classes" />}
                    </Rows>
                  )}
                </When>
              </Section>
              <Section title="Accounts">
                <Rows>
                  {STATUSES.map((status) => (
                    <Row
                      key={status}
                      to="/people"
                      onClick={() => showStatus(status)}
                      title={STATUS[status].long}
                      value={usersByStatus[status]}
                    />
                  ))}
                </Rows>
              </Section>
            </div>
          </div>
        )}
      </When>
    </>
  );
}
