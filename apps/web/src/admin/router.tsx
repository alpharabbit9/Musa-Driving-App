'use client';

import { type AnchorHTMLAttributes, useSyncExternalStore } from 'react';

/**
 * Addresses of the admin pages. The website is static files, and one file serves every address
 * under /admin (Caddyfile), so moving between them happens here. Addresses hold ids only, never
 * names, numbers or searches.
 */
const BASE = '/admin';
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    removeEventListener('popstate', listener);
  };
}

/** `/people/123`, from the address bar. */
const current = () => location.pathname.replace(/^\/admin(\.html)?/, '').replace(/\/+$/, '') || '/';

export const usePath = () => useSyncExternalStore(subscribe, current, () => '/');

export function go(path: string, { replace = false } = {}): void {
  const url = `${BASE}${path === '/' ? '' : path}`;
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  tell();
  scrollTo(0, 0);
}

/** A real link, so it can be opened in a new tab, that moves without loading the page again. */
export function Link({
  to,
  ...rest
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }) {
  return (
    <a
      {...rest}
      href={`${BASE}${to === '/' ? '' : to}`}
      onClick={(event) => {
        rest.onClick?.(event);
        const plain =
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey;
        if (event.defaultPrevented || !plain) return;
        event.preventDefault();
        go(to);
      }}
    />
  );
}
