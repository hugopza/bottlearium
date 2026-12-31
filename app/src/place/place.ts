import type { Place, Precision } from '../model.ts';

export type Point = { lat: number; lon: number };
export type PublicPlace = { region?: string; exact?: string; point?: Point };

/** What others receive. The point only leaves with 'exact'; the picture, centred on it, never leaves. */
export function publicPlace({ region, exact, point }: Place, precision: Precision): PublicPlace | undefined {
  if (precision === 'none') return undefined;
  const zone = region.trim() || undefined;
  if (precision === 'region') return zone ? { region: zone } : undefined;
  const name = exact.trim() || undefined;
  return zone || name || point
    ? { ...(zone && { region: zone }), ...(name && { exact: name }), ...(point && { point: { lat: point.lat, lon: point.lon } }) } : undefined;
}

/** Five decimals: about a metre. */
export const roundPoint = ({ lat, lon }: Point): Point => ({ lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) });
export const samePoint = (a?: Point, b?: Point) => Boolean(a && b && Math.abs(a.lat - b.lat) < 3e-5 && Math.abs(a.lon - b.lon) < 3e-5);

export function metres(a: Point, b: Point) {
  const rad = Math.PI / 180;
  return Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos(a.lat * rad));
}

/** How a place is called: by its name, else its town. */
export const placeTitle = ({ exact, region, point }: PublicPlace) => exact?.trim() || region?.trim() || (point ? 'Lloc marcat al mapa' : '');

/** For comparing names: without accents or capitals. */
export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
