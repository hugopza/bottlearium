import { metres, plain } from './place.ts';
import type { Point } from './place.ts';

// The only file that knows the search provider: replace it here if Photon ever stops answering.
const server = 'https://photon.komoot.io';

type Feature = {
  geometry: { coordinates: [number, number] };
  properties: {
    type: string; name?: string; street?: string; housenumber?: string; locality?: string; district?: string; city?: string;
    county?: string; state?: string; country?: string; countrycode?: string; osm_key?: string; osm_value?: string; osm_type: string; osm_id: number; extent?: [number, number, number, number];
  };
};
export type Bounds = [west: number, south: number, east: number, north: number];
export type Found = { id: string; exact: string; region: string; title: string; detail: string; point: Point; bounds?: Bounds; /** A county or more: a zone, not a spot. */ broad: boolean };

const stops = new Set(['bus_stop', 'stop', 'platform']);
const countries = new Intl.DisplayNames('ca', { type: 'region' });
const answers = new Map<string, Feature[]>();

// When it does not answer it is left alone for a while: the map itself already knows most names.
let restUntil = 0;

async function ask(path: string, signal: AbortSignal, patience?: number) {
  const known = answers.get(path);
  if (known) return known;
  if (patience && Date.now() < restUntil) throw new Error('Geocoder resting');
  const response = await fetch(server + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(patience ?? 8000)]), credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' })
    .catch((error) => { if (!signal.aborted) restUntil = Date.now() + 60000; throw error; });
  if (!response.ok) throw new Error(`Geocoder ${response.status}`);
  const { features: all } = await response.json() as { features: Feature[] };
  const features = all.filter(({ properties: p }) => !stops.has(p.osm_value ?? '') && p.osm_key !== 'public_transport');
  // Photon has no Catalan: names come as they are said there, and the browser translates the country.
  for (const { properties: p } of features) if (p.countrycode) {
    const country = countries.of(p.countrycode) ?? p.country;
    if (p.type === 'country') p.name = country;
    p.country = country;
  }
  answers.set(path, features);
  return features;
}

const join = (...parts: (string | undefined)[]) => parts.filter((part, index) => part && parts.indexOf(part) === index).join(', ');
const wide = new Set(['city', 'county', 'state', 'country']);

/** Never smaller than a town, so sharing the zone cannot give the spot away. */
export function zoneOf({ properties: p }: Feature) {
  const town = p.type === 'city' ? p.name : p.city;
  if (!town) return p.type === 'county' || p.type === 'state' || p.type === 'country' ? p.name ?? '' : p.county ?? p.state ?? p.country ?? '';
  // "Barcelona, Barcelonès" says the same twice.
  const around = p.county && plain(p.county).slice(0, 5) !== plain(town).slice(0, 5) ? p.county : p.county ? undefined : p.state ?? p.country;
  return join(town, around);
}

const address = ({ properties: p }: Feature) => p.type === 'street' ? p.name ?? '' : [p.street, p.housenumber].filter(Boolean).join(', ');
const pointOf = ({ geometry: { coordinates: [lon, lat] } }: Feature): Point => ({ lat, lon });

function found(feature: Feature): Found {
  const { properties: p } = feature;
  const exact = wide.has(p.type) ? '' : p.name ?? address(feature);
  const region = zoneOf(feature);
  const e = p.extent;
  return {
    id: `${p.osm_type}${p.osm_id}`, exact, region, point: pointOf(feature),
    title: p.name ?? address(feature),
    detail: exact ? join(p.name ? address(feature) : undefined, region) : join(p.type === 'city' ? p.county : undefined, p.state, p.country).split(', ').filter((part) => part !== p.name).join(', '),
    broad: wide.has(p.type) && p.type !== 'city',
    bounds: e && [Math.min(e[0], e[2]), Math.min(e[1], e[3]), Math.max(e[0], e[2]), Math.max(e[1], e[3])],
  };
}

export async function searchPlaces(text: string, near: Point, signal: AbortSignal): Promise<Found[]> {
  // The view only tips the order, so a tenth of a degree (some 10 km) is enough to send.
  const query = new URLSearchParams({ q: text.trim(), limit: '8', lang: 'default', lat: near.lat.toFixed(1), lon: near.lon.toFixed(1) });
  const seen = new Set<string>();
  return (await ask(`/api/?${query}`, signal, 4000)).map(found).filter(({ title, detail }) => {
    const key = `${title}|${detail}`;
    if (!title || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 5);
}

/** The nearest sensible name: a venue only when the pin is practically on it, else the street, else just the zone. */
export function propose(point: Point, features: Feature[]) {
  const near = features.map((feature) => ({ feature, distance: metres(point, pointOf(feature)) })).sort((a, b) => a.distance - b.distance);
  const venue = near.find(({ feature, distance }) => feature.properties.type === 'house' && feature.properties.name && distance < 40);
  const door = near.find(({ feature, distance }) => feature.properties.type === 'house' && feature.properties.street && distance < 60);
  const street = near.find(({ feature, distance }) => feature.properties.type === 'street' && distance < 250);
  const zone = features.find(({ properties }) => properties.city) ?? features[0];
  return {
    exact: venue?.feature.properties.name ?? (door ? address(door.feature) : street ? address(street.feature) : ''),
    region: zone ? zoneOf(zone) : '',
  };
}

export async function nameOf(point: Point, signal: AbortSignal) {
  // The provider only gets the point to some 10 m. With a few more answers, the nearest is still chosen here, from the real one.
  const query = new URLSearchParams({ lat: point.lat.toFixed(4), lon: point.lon.toFixed(4), limit: '10', lang: 'default' });
  return propose(point, await ask(`/reverse?${query}`, signal, 2500));
}

/** Where a written zone is, from its name alone. */
export async function findZone(region: string, signal: AbortSignal): Promise<Bounds | undefined> {
  const query = new URLSearchParams({ q: region.trim(), limit: '5', lang: 'default' });
  for (const layer of ['city', 'county', 'state', 'country']) query.append('layer', layer);
  const name = plain(region.split(',')[0]);
  const results = (await ask(`/api/?${query}`, signal)).filter(({ properties: p }) => {
    const other = plain(p.name ?? '');
    return other === name || other.endsWith(` ${name}`);
  });
  const best = results.find(({ properties: p }) => plain(p.name ?? '') === name) ?? results[0];
  if (!best) return undefined;
  const { point: { lat, lon }, bounds } = found(best);
  return bounds ?? [lon - .06, lat - .045, lon + .06, lat + .045];
}
