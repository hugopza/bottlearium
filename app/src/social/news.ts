import { useSyncExternalStore } from 'react';
import type { Activity, News, SocialApi } from './api.ts';
import { plural } from './words.ts';

// The mark of the bell. It is only asked for when the app opens, on coming back to it and on going to Inici, never on a timer.
type Source = Pick<SocialApi, 'news' | 'seeActivity'>;

const minute = 60_000;
const listeners = new Set<() => void>();
let source: Source | undefined;
let news: News | undefined;
let readAt = -Infinity;
let seen = '';
let version = 0;

function show(next: News | undefined) {
  version += 1; // An answer still on its way is older than this.
  news = next;
  for (const listener of listeners) listener();
}

/** Asks again unless it did so less than `every` ago. A failure keeps what was known. */
export async function refreshNews(api: Source, every = minute, now = Date.now()) {
  if (api !== source) {
    source = api;
    readAt = -Infinity;
    seen = '';
    show(undefined);
  }
  if (now - readAt < every) return;
  readAt = now;
  const started = version;
  try {
    const next = await api.news();
    if (started === version) show(next);
  } catch { /* The next occasion tries again. */ }
}

/** What a screen has just read or done, which is newer than any answer still on its way. */
export function learnNews(part: Partial<News>) {
  show({ requests: 0, activity: 0, ...news, ...part });
}

/** Everything up to the newest shown is seen. Repeating it asks for nothing. */
export async function markSeen(api: Source, newest: string) {
  if (newest === seen) return;
  try {
    await api.seeActivity(newest);
    seen = newest;
    learnNews({ activity: 0 });
  } catch { /* It stays as new. */ }
}

export const currentNews = () => news;

export function useNews() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, currentNews);
}

const count = (value: number, word: { one: string; many: string }) => value > 99 ? `més de 99 ${word.many}` : plural(value, word);

export function bellLabel({ requests, activity, invitations }: News = { requests: 0, activity: 0 }) {
  const parts = [
    ...(invitations ? [count(invitations, { one: 'invitació pendent', many: 'invitacions pendents' })] : []),
    ...(requests ? [count(requests, { one: 'sol·licitud pendent', many: 'sol·licituds pendents' })] : []),
    ...(activity ? [count(activity, { one: 'novetat', many: 'novetats' })] : []),
  ];
  return parts.length ? `Avisos: ${parts.join(' i ')}` : 'Avisos';
}

/** What goes before and after the name. */
export function sentence(item: Activity): [before: string, after: string] {
  switch (item.kind) {
    case 'like': return ['A ', item.others
      ? ` i ${plural(item.others, { one: 'persona més', many: 'persones més' })} els agrada el teu record` : ' li agrada el teu record'];
    case 'comment': return ['', ' ha comentat'];
    case 'follow': return ['', ' ara et segueix'];
    case 'accepted': return ['', ' ha acceptat la teva sol·licitud'];
  }
}
