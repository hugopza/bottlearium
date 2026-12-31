import type { AccountSession } from './session.ts';
import type { Base } from './sync.ts';

const minute = 60_000;

/**
 * Syncs on opening, after each change and on coming back to the app or to the connection. Each time reads the whole collection, so
 * without anything to send it is not repeated within a minute. `onSent`: only changes of this device went up.
 */
export function keepSynced(base: Base, session: Pick<AccountSession, 'sync' | 'tidy' | 'getState' | 'start'>, onSent: () => void, clock = Date.now) {
  let running: Promise<boolean> | undefined, again = false, missed = false, held = false, tidied = false;
  let readAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refresh: (() => Promise<void>) | undefined;
  async function show() { if (refresh) await refresh(); else missed = true; }
  async function run() {
    try {
      do {
        again = false;
        const sent = await base.pending(), started = clock();
        const { changed } = await session.sync(base);
        readAt = started;
        if (changed) await show();
        else if (sent) onSent();
      } while (again);
      // Once is enough: the files of what was deleted take no harm from waiting.
      if (!tidied) { tidied = true; void session.tidy(base).catch(() => {}); }
      return true;
    } catch { readAt = -Infinity; return false; } // What is left stays noted for the next time.
  }
  /** Whether it could be done. */
  function now(): Promise<boolean> {
    if (held) return running ?? Promise.resolve(false);
    if (running) again = true;
    else running = run().finally(() => { running = undefined; });
    return running;
  }
  /** The same, unless it was just done and nothing has changed here. */
  async function fresh(): Promise<boolean> {
    if (running) return running;
    return clock() - readAt < minute && await base.pending().catch(() => 1) === 0 ? true : now();
  }
  function soon(work: () => Promise<boolean>) {
    clearTimeout(timer);
    timer = setTimeout(work, 700);
  }
  const changed = () => soon(now);
  function wake() {
    if (document.visibilityState === 'hidden') return;
    if (session.getState().status === 'offline') void session.start();
    else soon(fresh);
  }
  const forget = base.onChange(changed);
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  return {
    now, fresh, show,
    /** Nothing more is sent, and what was being sent has ended. */
    async hold() { held = true; again = false; await running; },
    resume() { held = false; },
    watch(listener: () => Promise<void>) {
      refresh = listener;
      if (missed) { missed = false; void listener().catch(() => {}); }
      return () => { if (refresh === listener) refresh = undefined; };
    },
    stop() {
      forget();
      clearTimeout(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    },
  };
}
export type Sync = ReturnType<typeof keepSynced>;
