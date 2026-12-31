// The temporary addresses of private photos, kept on this device between openings: with the same address the browser reuses the
// photo that it already has. One list for each person, gone when they leave. They last what they always did: what the server no
// longer lists is not looked up here, and an address is dropped before it expires.

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { key(index: number): string | null; readonly length: number };
type Link = { url: string; until: number };
export type Links = { get(path: string): string | undefined; add(links: [path: string, link: Link][]): void; forget(owner: string): void };
const prefix = 'bottlearium-links-';

/** `current`: whether that person is still the one signed in, as an answer may arrive after leaving. Without `storage`, only in memory. */
export function linksOf(person: string, storage?: Kept, current = () => true, now = Date.now): Links {
  const key = prefix + person;
  function read(): Record<string, Link> {
    try { return Object.fromEntries(Object.entries<Link>(JSON.parse(storage?.getItem(key) ?? '{}')).filter(([, { until }]) => until > now())); } catch { return {}; }
  }
  const links = new Map(Object.entries(read()));
  function save(change: (kept: Record<string, Link>) => Record<string, Link>) {
    // Another tab may have added its own.
    if (current()) try { storage?.setItem(key, JSON.stringify(change(read()))); } catch { /* Asked for again next time. */ }
  }
  return {
    get(path) {
      const link = links.get(path);
      return link && link.until > now() ? link.url : undefined;
    },
    add(added) {
      for (const [path, link] of added) links.set(path, link);
      save((kept) => ({ ...kept, ...Object.fromEntries(added) }));
    },
    forget(owner) {
      const others = (path: string) => !path.startsWith(`${owner}/`);
      for (const path of links.keys()) if (!others(path)) links.delete(path);
      save((kept) => Object.fromEntries(Object.entries(kept).filter(([path]) => others(path))));
    },
  };
}

/** Those of everybody else. */
export function forgetLinks(person: string | null, storage: Kept = localStorage) {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)!);
  for (const key of keys) if (key.startsWith(prefix) && key !== prefix + person) storage.removeItem(key);
}
