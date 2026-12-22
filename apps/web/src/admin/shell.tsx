'use client';

import {
  CalendarDays,
  CircleHelp,
  ClipboardCheck,
  GraduationCap,
  History,
  House,
  KeyRound,
  LogOut,
  Megaphone,
  Menu,
  SlidersHorizontal,
  Smartphone,
  UserCheck,
  Users,
  UsersRound,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Api, Me, Schemas } from '@/lib/api';
import { remember } from '@/lib/memory';
import { Dialog } from '@/views/parts';
import { Activity, PersonActivity } from './activity';
import { Announcements, NewAnnouncement, OneAnnouncement } from './announcements';
import { Attendance, AttendanceOfClass, AttendanceOfPerson, AttendanceRecord } from './attendance';
import { EditClass, NewClass } from './class-form';
import { Class, Classes } from './classes';
import { type Admin, AdminContext, type Ask, useAdmin } from './context';
import { Devices, PersonDevices } from './devices';
import { EditGroup, Group, Groups, NewGroup } from './groups';
import { Home } from './home';
import { nameOf } from './labels';
import { EditPerson, Instructors, NewPerson, People, Registrations } from './people';
import { Person } from './person';
import { Link, usePath } from './router';
import { PlatformSettings } from './settings';
import { Store, useRecord } from './store';
import { AskDialog, Empty, PageHead } from './ui';

const MENU = [
  ['/', 'Home', House],
  ['/registrations', 'Registrations', UserCheck],
  ['/people', 'People', Users],
  ['/instructors', 'Instructors', GraduationCap],
  ['/groups', 'Groups', UsersRound],
  ['/classes', 'Classes', CalendarDays],
  ['/attendance', 'Attendance', ClipboardCheck],
  ['/announcements', 'Announcements', Megaphone],
  ['/devices', 'Devices', Smartphone],
  ['/settings', 'Platform settings', SlidersHorizontal],
  ['/activity', 'Activity log', History],
] as const;

/** Which page an address shows. */
function pageAt(path: string): ReactNode {
  const [area = '', id = '', part = '', who = ''] = path.split('/').slice(1);
  if (!id) {
    switch (area) {
      case '':
        return <Home />;
      case 'registrations':
        return <Registrations />;
      case 'people':
        return <People />;
      case 'instructors':
        return <Instructors />;
      case 'groups':
        return <Groups />;
      case 'classes':
        return <Classes />;
      case 'attendance':
        return <Attendance />;
      case 'announcements':
        return <Announcements />;
      case 'devices':
        return <Devices />;
      case 'settings':
        return <PlatformSettings />;
      case 'activity':
        return <Activity />;
    }
  }
  switch (`${area}/${part}`) {
    case 'people/':
      return id === 'new' ? <NewPerson /> : <Person id={id} />;
    case 'people/edit':
      return <EditPerson id={id} />;
    case 'people/devices':
      return <PersonDevices id={id} />;
    case 'people/activity':
      return <PersonActivity id={id} />;
    case 'people/attendance':
      return <AttendanceOfPerson id={id} />;
    case 'groups/':
      return id === 'new' ? <NewGroup /> : <Group id={id} />;
    case 'groups/edit':
      return <EditGroup id={id} />;
    case 'classes/':
      if (id === 'new' || id === 'now') return <NewClass instant={id === 'now'} />;
      return <Class id={id} />;
    case 'classes/edit':
      return <EditClass id={id} />;
    case 'classes/attendance':
      return who ? <AttendanceRecord id={id} userId={who} /> : <AttendanceOfClass id={id} />;
    case 'announcements/':
      return id === 'new' ? <NewAnnouncement /> : <OneAnnouncement id={id} />;
  }
  return (
    <>
      <PageHead title="Page not found" />
      <Empty icon={<CircleHelp size={20} />} title="There is nothing at this address">
        Choose a page from the menu.
      </Empty>
    </>
  );
}

const SAID_MS = 6_000;
/** Coming back to a page left for longer than this checks for changes. */
const STALE_MS = 30_000;

export function Shell({ api, me }: { api: Api; me: Me }) {
  const path = usePath();
  const [store] = useState(() => new Store(api));
  const [question, setQuestion] = useState<Ask | null>(null);
  const [said, setSaid] = useState<{ text: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const admin = useMemo<Admin>(
    () => ({ api, me, store, ask: setQuestion, say: (text) => setSaid({ text }) }),
    [api, me, store],
  );

  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);

  useEffect(() => {
    let leftAt = Date.now();
    const check = () => {
      if (document.visibilityState === 'hidden') leftAt = Date.now();
      else if (Date.now() - leftAt > STALE_MS) store.changed();
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [store]);

  return (
    <AdminContext value={admin}>
      <a className="skip" href="#main">
        Skip to the page
      </a>
      <div className="admin">
        <header className="admin__bar">
          <Brand />
          <button
            type="button"
            className="icon-button"
            aria-label="Menu"
            aria-haspopup="dialog"
            onClick={() => setMenuOpen(true)}
          >
            <Menu size={22} aria-hidden />
          </button>
        </header>
        {/* The same header on a wide screen; only one of the two shows. */}
        <header className="admin__side">
          <Brand />
          <Navigation path={path} />
        </header>
        <main className="admin__main" id="main" key={path} tabIndex={-1}>
          {pageAt(path)}
        </main>
      </div>
      {menuOpen && (
        <Dialog title="Menu" onClose={() => setMenuOpen(false)}>
          <Navigation path={path} onChosen={() => setMenuOpen(false)} />
        </Dialog>
      )}
      {question && (
        <AskDialog
          question={question}
          onClose={() => setQuestion(null)}
          onDone={(text) => {
            setQuestion(null);
            setSaid({ text });
          }}
        />
      )}
      {/* Always present, so screen readers announce what appears in it. */}
      <div className="said" role="status">
        {said && <p>{said.text}</p>}
      </div>
    </AdminContext>
  );
}

const Brand = () => (
  <Link to="/" className="admin__brand">
    <img src="/logo.webp" alt="" width={40} height={40} />
    <span>Musa Theory admin</span>
  </Link>
);

function Navigation({ path, onChosen }: { path: string; onChosen?: () => void }) {
  const { api, me, say } = useAdmin();
  const { value } = useRecord<Schemas['AdminDashboard']>('/admin/dashboard');
  const waiting = value?.pendingRegistrations ?? 0;
  const [leaving, setLeaving] = useState(false);

  async function signOut() {
    setLeaving(true);
    try {
      await api.signOut();
    } catch {
      // Still signed in here: say so rather than leave a shared computer open.
      setLeaving(false);
      onChosen?.();
      say('Couldn’t sign out. Check your internet connection and try again.');
      return;
    }
    remember({ admin: undefined, code: undefined, phone: undefined, meeting: undefined });
    location.replace('/');
  }

  return (
    <>
      <nav aria-label="Admin pages">
        <ul className="menu">
          {MENU.map(([to, label, Icon]) => {
            const here = to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);
            return (
              <li key={to}>
                <Link
                  to={to}
                  className="menu__item"
                  aria-current={here ? 'page' : undefined}
                  onClick={onChosen}
                >
                  <Icon size={20} aria-hidden />
                  {label}
                  {to === '/registrations' && waiting > 0 && (
                    <span className="menu__count">
                      {waiting}
                      <span className="visually-hidden"> waiting</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="menu menu--foot">
        <p className="note">Signed in as {nameOf(me.user)}</p>
        <a className="menu__item" href="/#code">
          <KeyRound size={20} aria-hidden />
          Join with a code
        </a>
        <button
          type="button"
          className="menu__item"
          disabled={leaving}
          onClick={() => void signOut()}
        >
          <LogOut size={20} aria-hidden />
          Sign out
        </button>
      </div>
    </>
  );
}
