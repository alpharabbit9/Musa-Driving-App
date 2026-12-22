'use client';

import { WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Api, Failure, isAdmin, type Me } from '@/lib/api';
import { remember } from '@/lib/memory';
import { Button, Message, Page } from '@/views/parts';
import { Shell } from './shell';

/** A page left open keeps its session, as on the class pages (ADR-006). */
const KEEP_ALIVE_MS = 10 * 60_000;

/** To the front page to sign in as an admin, and back to this address afterwards. */
function signInFirst(): void {
  remember({ admin: location.pathname, code: undefined, meeting: undefined });
  location.replace('/');
}

/**
 * The admin pages: everything an admin can do in the app. Signing in happens on the website's
 * front page, which sends admins here; anyone else is sent back there. The API checks the admin
 * role on every call, whatever this page shows.
 */
export function AdminApp() {
  const [api] = useState(() => new Api());
  const [me, setMe] = useState<Me | null>(null);
  const [offline, setOffline] = useState(false);

  const open = useCallback(async () => {
    try {
      const person = await api.refresh();
      if (isAdmin(person)) {
        remember({ admin: undefined });
        setMe(person);
      } else signInFirst();
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      if (error.code === 'NETWORK') setOffline(true);
      else signInFirst();
    }
  }, [api]);

  useEffect(() => {
    const timer = setTimeout(() => void open());
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => api.whenSignedOut(signInFirst), [api]);

  const signedIn = me !== null;
  useEffect(() => {
    if (!signedIn) return;
    const timer = setInterval(() => void api.keepAlive(), KEEP_ALIVE_MS);
    return () => clearInterval(timer);
  }, [api, signedIn]);

  if (me) return <Shell api={api} me={me} />;
  return (
    <Page>
      {offline ? (
        <Message
          icon={<WifiOff size={28} />}
          tone="warning"
          title="No connection"
          actions={
            <Button
              wide
              onClick={() => {
                setOffline(false);
                void open();
              }}
            >
              Try again
            </Button>
          }
        >
          <p className="lead">We can’t reach the server. Check your internet connection.</p>
        </Message>
      ) : (
        <div className="message" role="status">
          <span className="spinner spinner--large" aria-hidden />
          <span className="visually-hidden">Loading</span>
        </div>
      )}
    </Page>
  );
}
