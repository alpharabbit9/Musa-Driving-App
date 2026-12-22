import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { type Api, Failure, type Paged } from '@/lib/api';
import { useAdmin } from './context';

/** What is known about one API address. The last good answer stays while a newer one loads. */
export interface Loaded<T> {
  value: T | undefined;
  failure: Failure | null;
  loading: boolean;
}

const NOTHING: Loaded<never> = { value: undefined, failure: null, loading: true };

/**
 * Everything the admin pages have read, by API address, in this page's memory only. Going back to
 * a page shows what was there at once and then checks for newer data; any change made here
 * (`changed`) reloads what is on screen.
 */
export class Store {
  private readonly entries = new Map<string, Loaded<unknown>>();
  private readonly latest = new Map<string, symbol>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;

  constructor(private readonly api: Api) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly version = (): number => this.revision;

  read<T>(key: string): Loaded<T> {
    return (this.entries.get(key) as Loaded<T> | undefined) ?? NOTHING;
  }

  /** Something was changed on the server: pages on screen load again. */
  changed(): void {
    this.revision++;
    this.tell();
  }

  load(path: string): Promise<void> {
    return this.run(path, () => this.api.get(path));
  }

  /** Reloads the pages already shown, so nothing jumps, and `more` adds the next. */
  loadList(path: string, more = false): Promise<void> {
    return this.run(path, async () => {
      const shown = this.read<Paged<unknown>>(path).value;
      const last = Math.max(1, (shown?.page ?? 1) + (more ? 1 : 0));
      let all = shown?.items ?? [];
      let result = shown;
      for (let page = more ? last : 1; page <= last; page++) {
        const next = await this.api.list(path, page);
        all = page === 1 ? next.items : [...all, ...next.items];
        result = { ...next, items: all };
        if (page >= next.totalPages) break;
      }
      return result;
    });
  }

  private async run(key: string, load: () => Promise<unknown>): Promise<void> {
    const ticket = Symbol(key);
    this.latest.set(key, ticket);
    const { value } = this.read(key);
    this.entries.set(key, { value, failure: null, loading: true });
    this.tell();
    let result: Loaded<unknown>;
    try {
      result = { value: await load(), failure: null, loading: false };
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      result = { value, failure: error, loading: false };
    }
    // A newer request for the same thing has started: its answer counts, not this one.
    if (this.latest.get(key) !== ticket) return;
    this.entries.set(key, result);
    this.tell();
  }

  private tell(): void {
    for (const listener of this.listeners) listener();
  }
}

/** One record, loaded when the page opens and after every change. */
export function useRecord<T>(path: string): Loaded<T> & { reload: () => void } {
  const { store } = useAdmin();
  const version = useSyncExternalStore(store.subscribe, store.version, store.version);
  const read = useCallback(() => store.read<T>(path), [store, path]);
  const loaded = useSyncExternalStore(store.subscribe, read, read);
  useEffect(() => void store.load(path), [store, path, version]);
  return { ...loaded, reload: () => void store.load(path) };
}

/** One record as it is now, never an earlier copy: for forms, which start from it once. */
export function useFresh<T>(path: string): Loaded<T> & { reload: () => void } {
  const { store } = useAdmin();
  const [loaded, setLoaded] = useState<Loaded<T>>(NOTHING);
  const load = useCallback(
    () => store.load(path).then(() => setLoaded(store.read<T>(path))),
    [store, path],
  );
  useEffect(() => void load(), [load]);
  return { ...loaded, reload: () => void load() };
}

/** A list, a page at a time. */
export function useList<T>(
  path: string,
): Loaded<Paged<T>> & { reload: () => void; more: () => void } {
  const { store } = useAdmin();
  const version = useSyncExternalStore(store.subscribe, store.version, store.version);
  const read = useCallback(() => store.read<Paged<T>>(path), [store, path]);
  const loaded = useSyncExternalStore(store.subscribe, read, read);
  useEffect(() => void store.loadList(path), [store, path, version]);
  return {
    ...loaded,
    reload: () => void store.loadList(path),
    more: () => void store.loadList(path, true),
  };
}

/** Loads again every so often, for pages about something happening now. */
export function useRefreshing(active: boolean, everyMs: number, reload: () => void): void {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, everyMs);
    return () => clearInterval(timer);
  });
}

/** `/users?role=STUDENT&q=…`, without the empty ones. */
export function query(path: string, values: Record<string, string | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) search.set(key, value);
  const text = search.toString();
  return text === '' ? path : `${path}?${text}`;
}
