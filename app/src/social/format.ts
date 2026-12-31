const relative = new Intl.RelativeTimeFormat('ca', { numeric: 'auto' });
const day = 86_400_000;

export const normalize = (value: string) => value.trim().toLocaleLowerCase('ca').normalize('NFD').replace(/\p{Diacritic}/gu, '');

/** "fa 2 hores", "ahir", "21 de desembre", "3 de maig del 2025". */
export function timeAgo(value: string, now = new Date()) {
  const then = new Date(value);
  const minutes = Math.round((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return 'ara mateix';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(then)) / day);
  if (days < 1) return relative.format(-Math.round(minutes / 60), 'hour');
  if (days < 7) return relative.format(-days, 'day');
  return new Intl.DateTimeFormat('ca', {
    day: 'numeric', month: 'long', year: then.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  }).format(then);
}

/** Month heading for a YYYY-MM-DD day. The year only shows when it is not the current one. */
export function monthName(date: string, now = new Date()) {
  const month = new Date(`${date.slice(0, 7)}-15T12:00:00`);
  if (Number.isNaN(month.getTime())) return date;
  const name = new Intl.DateTimeFormat('ca', { month: 'long' }).format(month);
  const year = month.getFullYear() === now.getFullYear() ? '' : ` ${month.getFullYear()}`;
  return name.charAt(0).toLocaleUpperCase('ca') + name.slice(1) + year;
}

export function byMonth<T extends { date: string }>(items: T[]) {
  const months = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => b.date.localeCompare(a.date))) {
    const key = item.date.slice(0, 7);
    months.set(key, [...months.get(key) ?? [], item]);
  }
  return [...months.values()];
}

export const formatRating = (rating: number) => rating.toLocaleString('ca');
