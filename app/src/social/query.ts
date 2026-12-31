import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Page } from './api.ts';

// What the screens have already read. Going back shows it at once, and it is read again behind.
type Entry = { value: unknown; failed: boolean };

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
let changes = 0;
let queue: Promise<unknown> = Promise.resolve();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Reads until no change of the user got in between, so an old answer never undoes a new like. */
async function read(key: string, load: () => Promise<unknown>) {
  let started: number;
  do {
    await queue;
    started = changes;
    try {
      const value = await load();
      if (started === changes) cache.set(key, { value, failed: false });
    } catch {
      if (started === changes) cache.set(key, { value: cache.get(key)?.value, failed: true });
    }
  } while (started !== changes);
  notify();
}

/** Reads again everything on screen. */
export function refreshQueries() {
  version += 1;
  notify();
}

export function useQuery<T>(key: string, load: () => Promise<T>) {
  const entry = useSyncExternalStore(subscribe, () => cache.get(key));
  const current = useSyncExternalStore(subscribe, () => version);
  useEffect(() => { void read(key, load); }, [key, current]); // `load` only depends on the key.
  return { loaded: Boolean(entry) && !(entry!.failed && entry!.value === undefined), value: entry?.value as T | undefined, failed: entry?.failed ?? false };
}

export function usePages<T>(key: string, load: (after?: string) => Promise<Page<T>>) {
  const { value, loaded, failed } = useQuery<Page<T>>(key, async () => {
    const known = (cache.get(key)?.value as Page<T> | undefined)?.items.length ?? 0;
    const result = await load();
    while (result.next && result.items.length < known) {
      const more = await load(result.next);
      result.items = [...result.items, ...more.items];
      result.next = more.next;
    }
    return result;
  });
  const [loading, setLoading] = useState(false);
  const next = value?.next;
  const more = useCallback(async () => {
    if (!next || loading) return;
    setLoading(true);
    try {
      const added = await load(next);
      const before = cache.get(key)?.value as Page<T>;
      if (before.next === next) cache.set(key, { value: { items: [...before.items, ...added.items], next: added.next }, failed: false });
      notify();
    } catch { await new Promise((resolve) => setTimeout(resolve, 5000)); } // The end of the list may still be in view: it asks again, but not at once.
    finally { setLoading(false); }
  }, [key, next, loading]);
  return { items: value?.items ?? [], loaded, failed, more: next ? more : undefined };
}

type Item = { id: string };
const isItem = (value: unknown, id: string): value is Item => Boolean(value) && (value as Item).id === id;

function patch(id: string, change: (item: never) => object) {
  const apply = (value: unknown): unknown => {
    if (isItem(value, id)) return { ...value, ...change(value as never) };
    const person = (value as { person?: unknown } | undefined)?.person; // Who did something, in the activity.
    return isItem(person, id) ? { ...value as object, person: apply(person) } : value;
  };
  for (const [key, entry] of cache) {
    const { value } = entry;
    if (Array.isArray(value)) cache.set(key, { ...entry, value: value.map(apply) });
    else if (Array.isArray((value as Page<unknown> | undefined)?.items)) {
      const list = value as Page<unknown>;
      cache.set(key, { ...entry, value: { ...list, items: list.items.map(apply) } });
    } else if (isItem(value, id)) cache.set(key, { ...entry, value: apply(value) });
  }
  notify();
}

/** Shows a change at once wherever the item appears, sends it in order, and takes it back when it fails. */
export async function change<T extends Item>(item: T, apply: (item: T) => Partial<T>, undo: (item: T) => Partial<T>, send: () => Promise<unknown>) {
  changes += 1;
  patch(item.id, apply as (item: never) => object);
  const sent = queue.then(send);
  queue = sent.catch(() => {});
  try { await sent; }
  catch (error) {
    patch(item.id, undo as (item: never) => object);
    throw error;
  } finally { changes += 1; }
}
