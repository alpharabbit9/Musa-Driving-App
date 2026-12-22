'use client';

import { type SubmitEvent, useState } from 'react';
import type { Schemas } from '@/lib/api';
import { Button, Field } from '@/views/parts';
import { useAdmin } from './context';
import { changedLine, reminder } from './labels';
import { useRecord } from './store';
import { PageHead, Problem, problemOf, Rows, Section, Toggle, When } from './ui';

type Settings = Schemas['PlatformSettings'];
type Values = Schemas['PlatformSettingsValues'];

const REMINDERS = [15, 30, 60, 120, 1440, 2880];

const RETENTION = [
  ['notificationRetentionDays', 'Notifications', 'Messages in people’s notification lists.'],
  ['sessionRetentionDays', 'Ended sign-ins', 'Signed-out devices in session history.'],
  ['securityEventRetentionDays', 'Security records', 'Failed sign-ins and other security checks.'],
  [
    'rejectedAccountRetentionDays',
    'Rejected registrations',
    'Then their personal data is erased automatically.',
  ],
] as const;

type NumberKey = 'meetingCapacityDefault' | (typeof RETENTION)[number][0];
const NUMBERS: readonly NumberKey[] = ['meetingCapacityDefault', ...RETENTION.map(([key]) => key)];

interface Range {
  min: number;
  max: number;
}
const PERCENT: Range = { min: 1, max: 100 };

export function PlatformSettings() {
  const loaded = useRecord<Settings>('/admin/settings');
  return (
    <>
      <PageHead title="Platform settings" lead="Reminders, class size, attendance and records." />
      <When loaded={loaded}>
        {/* Keyed by what is saved, so the form restarts from it. */}
        {(settings) => <SettingsForm key={JSON.stringify(settings.values)} settings={settings} />}
      </When>
    </>
  );
}

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);
const inside = (value: number, { min, max }: Range) => value >= min && value <= max;
const longestFirst = (values: readonly number[]) => [...values].sort((a, b) => b - a);

function SettingsForm({ settings }: { settings: Settings }) {
  const { api, store, say } = useAdmin();
  const { values: saved, limits, videoAvailable, updated } = settings;
  const [reminders, setReminders] = useState(saved.reminderOffsetsMinutes);
  const [numbers, setNumbers] = useState(
    () =>
      Object.fromEntries(NUMBERS.map((key) => [key, `${saved[key]}`])) as Record<NumberKey, string>,
  );
  const [hasTarget, setHasTarget] = useState(saved.attendanceThresholdPercent !== null);
  const [target, setTarget] = useState(`${saved.attendanceThresholdPercent ?? 10}`);
  const [video, setVideo] = useState(saved.videoEnabled);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const range = (key: NumberKey): Range =>
    key === 'meetingCapacityDefault'
      ? { min: 1, max: limits.maxCapacity }
      : (limits.retention[key] ?? { min: 1, max: 3650 });
  const problem = (text: string, within: Range) =>
    inside(whole(text), within) ? null : `Use a number from ${within.min} to ${within.max}.`;
  const problems = [
    ...NUMBERS.map((key) => problem(numbers[key], range(key))),
    hasTarget ? problem(target, PERCENT) : null,
  ];

  // Compared as text, so a number that can't be used still counts as a change.
  const changed = <T,>(before: T, now: T) => JSON.stringify(before) !== JSON.stringify(now);
  const threshold = hasTarget ? target.trim() : null;
  const changes: Partial<Values> = {
    ...(changed(longestFirst(saved.reminderOffsetsMinutes), longestFirst(reminders))
      ? { reminderOffsetsMinutes: longestFirst(reminders) }
      : {}),
    ...Object.fromEntries(
      NUMBERS.filter((key) => numbers[key].trim() !== `${saved[key]}`).map((key) => [
        key,
        whole(numbers[key]),
      ]),
    ),
    ...(threshold !== (saved.attendanceThresholdPercent?.toString() ?? null)
      ? { attendanceThresholdPercent: threshold === null ? null : whole(threshold) }
      : {}),
    ...(video !== saved.videoEnabled ? { videoEnabled: video } : {}),
  };
  const dirty = Object.keys(changes).length > 0;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !dirty) return;
    setTried(true);
    if (problems.some(Boolean)) return;
    setBusy(true);
    setFailure(null);
    try {
      await api.change('PATCH', '/admin/settings', changes);
      store.changed();
      say('Settings saved');
    } catch (error) {
      setFailure(problemOf(error));
    } finally {
      setBusy(false);
    }
  }

  /** What a setting does, and who changed it last. */
  const about = (text: string, key: keyof Values) => {
    const change = updated[key];
    return change ? `${text} ${changedLine(change.at, change.by)}` : text;
  };
  const numberField = (key: NumberKey, label: string, help: string) => (
    <Field
      key={key}
      label={label}
      inputMode="numeric"
      maxLength={4}
      value={numbers[key]}
      error={tried ? problem(numbers[key], range(key)) : null}
      help={about(help, key)}
      onChange={(event) => setNumbers({ ...numbers, [key]: event.target.value })}
    />
  );

  return (
    <form className="form" onSubmit={(event) => void submit(event)} noValidate>
      <Section
        title="Class reminders"
        note={about(
          reminders.length === 0
            ? 'No reminders: students and hosts won’t be reminded before class.'
            : `Choose up to ${limits.maxReminders}. Students and the host get a push this long before each scheduled class.`,
          'reminderOffsetsMinutes',
        )}
      >
        <Rows>
          {[...new Set([...REMINDERS, ...saved.reminderOffsetsMinutes])]
            .sort((a, b) => a - b)
            .map((minutes) => {
              const on = reminders.includes(minutes);
              return (
                <Toggle
                  key={minutes}
                  label={`${reminder(minutes)} before`}
                  checked={on}
                  disabled={busy || (!on && reminders.length >= limits.maxReminders)}
                  onChange={(yes) =>
                    setReminders(
                      yes ? [...reminders, minutes] : reminders.filter((each) => each !== minutes),
                    )
                  }
                />
              );
            })}
        </Rows>
      </Section>
      <Section title="Class size">
        {numberField(
          'meetingCapacityDefault',
          'Default class size',
          'Students allowed in a class that doesn’t set its own limit.',
        )}
      </Section>
      <Section
        title="Attendance"
        note={about(
          'Students who stay for less of a class than this are marked absent from it. Classes already marked keep their results.',
          'attendanceThresholdPercent',
        )}
      >
        <Rows>
          <Toggle
            label="Attendance target"
            checked={hasTarget}
            disabled={busy}
            onChange={setHasTarget}
          />
        </Rows>
        {hasTarget && (
          <Field
            label="Target (%)"
            inputMode="numeric"
            maxLength={3}
            value={target}
            error={tried ? problem(target, PERCENT) : null}
            help="Percentage of each class, 1 to 100."
            onChange={(event) => setTarget(event.target.value)}
          />
        )}
      </Section>
      <Section title="Data retention">
        <p className="note">
          How long records are kept before the nightly clean-up deletes them (UK GDPR). The privacy
          notice lists these periods: tell people if you change them.
        </p>
        {RETENTION.map(([key, label, help]) =>
          numberField(
            key,
            `${label} (days)`,
            `${help} ${range(key).min} to ${range(key).max} days.`,
          ),
        )}
      </Section>
      <Section
        title="Video classes"
        note={about(
          videoAvailable
            ? 'While this is off, classes show their time and join code, and nobody can go into a video class.'
            : 'Video isn’t set up on the school’s server yet. Until it is, classes show their time and join code only.',
          'videoEnabled',
        )}
      >
        <Rows>
          <Toggle
            label="In-app video"
            checked={video}
            disabled={busy || !(videoAvailable || video)}
            onChange={setVideo}
          />
        </Rows>
      </Section>
      <div className="section">
        <Problem
          text={failure ?? (tried && problems.some(Boolean) ? 'Check the marked numbers.' : null)}
        />
        <Button type="submit" busy={busy} disabled={!dirty}>
          Save changes
        </Button>
        {!dirty && <p className="note">No changes to save.</p>}
      </div>
    </form>
  );
}
