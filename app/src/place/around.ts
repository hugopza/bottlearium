import { metres, plain } from './place.ts';
import type { Point } from './place.ts';

// What there is around a point, from the map already on screen. Nobody is asked.

/** The classes of the map worth a memory. */
export const venueClasses = {
  table: ['restaurant', 'bar', 'beer', 'cafe', 'alcohol_shop', 'fast_food', 'bakery', 'ice_cream', 'lodging'],
  shop: ['grocery', 'butcher'],
};
export const foodShops = ['wine', 'alcohol', 'beverages', 'cheese', 'chocolate', 'coffee', 'confectionery', 'deli', 'farm', 'food', 'pastry', 'tea'];
/** A few others, to know where one is. */
export const landmarks = ['museum', 'castle', 'theatre', 'monument', 'attraction', 'stadium', 'harbor', 'park', 'garden', 'campsite', 'railway'];
const table = new Set(venueClasses.table);

export type Named = { name: string; kind: string; point: Point };
export type Line = { name: string; path: Point[] };
export type Surroundings = {
  venues: Named[]; streets: Line[];
  /** Towns and villages, and also quarters and hamlets, told apart by their kind. */
  places: Named[];
  /** The limits of towns and of anything greater. */
  limits: Point[][];
};

/** How far each kind of town reaches, in metres: halfway between a city and a village, it is still the city's. */
const reach: Record<string, number> = { city: 9000, town: 4000, village: 2000 };
export const isTown = ({ kind }: { kind: string }) => kind in reach;

/** Whether two segments cross, on the plane: enough at the size of a town. */
function cross(a: Point, b: Point, c: Point, d: Point) {
  const side = (p: Point, q: Point, r: Point) => (q.lon - p.lon) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lon - p.lon);
  return side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;
}

/** The town of a point: the one reached without leaving its limits. Never smaller than a village, so sharing it does not give the spot away. */
export function townAt(point: Point, { places, limits }: Pick<Surroundings, 'places' | 'limits'>) {
  const crossings = (town: Named) => limits.reduce((sum, path) => {
    for (let i = 1; i < path.length; i++) if (cross(point, town.point, path[i - 1], path[i])) sum++;
    return sum;
  }, 0);
  return places.filter(isTown).map((town) => ({ town, away: metres(point, town.point) })).filter(({ away }) => away < 25000)
    .map(({ town, away }) => ({ town, far: away / reach[town.kind] })).sort((a, b) => a.far - b.far).slice(0, 12)
    .map((one) => ({ ...one, crossings: crossings(one.town) })).sort((a, b) => a.crossings - b.crossings || a.far - b.far)[0]?.town.name ?? '';
}

function metresToPath(point: Point, path: Point[]) {
  const wide = Math.cos(point.lat * Math.PI / 180);
  const flat = path.map(({ lat, lon }) => [(lon - point.lon) * wide * 111320, (lat - point.lat) * 111320]);
  let best = Infinity;
  for (let i = 1; i < flat.length; i++) {
    const [ax, ay] = flat[i - 1], [bx, by] = flat[i];
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const along = length ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / length)) : 0;
    best = Math.min(best, Math.hypot(ax + along * (bx - ax), ay + along * (by - ay)));
  }
  return best;
}
function nearest<T extends { name: string }>(items: T[], distance: (item: T) => number, limit: number) {
  let found: T | undefined;
  for (const item of items) { const away = distance(item); if (away < limit) { limit = away; found = item; } }
  return found?.name;
}

/** The names of a point: the venue under it, else the street, else the quarter or hamlet; and its town. */
export function namesAt(point: Point, around: Surroundings) {
  const away = ({ point: other }: Named) => metres(point, other);
  const region = townAt(point, around);
  const exact = nearest(around.venues, away, 12) ?? nearest(around.streets, ({ path }) => metresToPath(point, path), 70)
    ?? nearest(around.places.filter((place) => !isTown(place)), away, 600) ?? '';
  return { exact: exact === region ? '' : exact, region };
}

/** Where one may have been: the nearest places to eat, drink or sleep, then the rest. */
export function venuesNear(point: Point, venues: Named[], limit = 8) {
  const weight = ({ kind }: Named) => table.has(kind) ? 1 : 3;
  const seen = new Set<string>();
  return venues.map((venue) => ({ venue, away: metres(point, venue.point) })).filter(({ away }) => away < 400)
    .sort((a, b) => a.away * weight(a.venue) - b.away * weight(b.venue)).map(({ venue }) => venue)
    .filter(({ name }) => !seen.has(name) && seen.add(name)).slice(0, limit);
}

/** Names with a word that starts as written: towns first, then the nearest. */
export function match(text: string, near: Point, around: Surroundings, limit = 5) {
  const query = plain(text);
  const seen = new Set<string>();
  const streets = around.streets.map(({ name, path }) => ({ name, kind: 'street', point: path[path.length >> 1] }));
  return [...around.places, ...around.venues, ...streets].flatMap((one) => {
    const other = plain(one.name), at = other.indexOf(query);
    if (at < 0 || (at > 0 && /[\p{L}\p{N}]/u.test(other[at - 1]))) return [];
    return [{ ...one, order: (isTown(one) ? 0 : 2) + (at ? 1 : 0), away: metres(near, one.point) }];
  }).sort((a, b) => a.order - b.order || a.away - b.away)
    .filter((one) => { const key = `${one.name}|${isTown(one)}`; return !seen.has(key) && seen.add(key); }).slice(0, limit)
    .map(({ name, kind, point }) => ({ name, kind, point, town: isTown({ kind }) ? '' : townAt(point, around) }));
}
