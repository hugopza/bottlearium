// Loaded on demand: MapLibre only reaches people who open a map.
import { Map, Marker, MercatorCoordinate, setWorkerUrl } from 'maplibre-gl';
import type { FilterSpecification, MapOptions } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { landmarkFilter, style, venueFilter, venueLayers } from './style.ts';
import type { Named, Surroundings } from './around.ts';
import type { Point } from './place.ts';

setWorkerUrl(workerUrl);
export type { Map } from 'maplibre-gl';

export function openMap(container: HTMLElement, view: Pick<MapOptions, 'center' | 'zoom' | 'bounds' | 'fitBoundsOptions'>, onReady: () => void, onFail: () => void) {
  let drawn = false;
  const map = new Map({
    ...view, container, style, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 19,
    // Whole tiles, also from close up: readTiles() looks beyond the screen.
    zoomLevelsToOverscale: undefined,
    // One world, no tilt, no turning: a place on paper.
    renderWorldCopies: false, fadeDuration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200,
    locale: { 'Map.Title': 'Mapa. Fletxes per moure’l, més i menys per canviar el zoom.' },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('sourcedata', (event) => { if ('tile' in event && event.tile) { drawn = true; arrived++; } });
  // A missing tile later on is not a failure; not getting the first ones is.
  map.on('error', () => { if (!drawn) onFail(); });
  map.once('load', () => { if (drawn) onReady(); });
  map.once('remove', () => { last = undefined; });
  return map;
}

export function addPin(map: Map, { lat, lon }: Point, element: HTMLElement, anchor: 'bottom' | 'center' = 'bottom') {
  return new Marker({ element, anchor }).setLngLat([lon, lat]).addTo(map);
}

const nameOf = (p: Record<string, string>) => p['name:ca'] ?? p['name:latin'] ?? p.name ?? '';
const pointOf = ([lon, lat]: number[]): Point => ({ lat, lon });
const inhabited = ['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet', 'isolated_dwelling'];

// In the middle of a city it is a lot of reading: done once for the same tiles.
let last: { map: Map; tiles: string; known: Surroundings } | undefined;
let arrived = 0;

/** Everything with a name in the tiles that are already here. */
export function readTiles(map: Map): Surroundings {
  const corners = map.getBounds().toArray().map((corner) => MercatorCoordinate.fromLngLat(corner)).flatMap(({ x, y }) => [x, y]);
  const zoom = Math.min(14, Math.floor(map.getZoom()));
  const tiles = [arrived, zoom, ...corners.map((side) => Math.floor(side * 2 ** zoom))].join();
  if (last?.map !== map || last.tiles !== tiles) last = { map, tiles, known: readAll(map) };
  return last.known;
}

function readAll(map: Map): Surroundings {
  const read = (source: string, sourceLayer: string, filter: unknown) => map.getSource(source) ? map.querySourceFeatures(source, { sourceLayer, filter: filter as FilterSpecification }) : [];
  const spots = (source: string, layer: string, filter: unknown) => read(source, layer, filter).flatMap(({ geometry, properties }): Named[] =>
    geometry.type === 'Point' && nameOf(properties) ? [{ name: nameOf(properties), kind: properties.class, point: pointOf(geometry.coordinates) }] : []);
  const paths = (geometry: GeoJSON.Geometry) => geometry.type === 'LineString' ? [geometry.coordinates.map(pointOf)]
    : geometry.type === 'MultiLineString' ? geometry.coordinates.map((path) => path.map(pointOf)) : [];
  const places = ['match', ['get', 'class'], inhabited, true, false];
  return {
    venues: spots('openmaptiles', 'poi', ['any', venueFilter, landmarkFilter]),
    streets: read('openmaptiles', 'transportation_name', ['match', ['get', 'class'], ['rail', 'ferry', 'aerialway', 'transit'], false, true])
      .flatMap(({ geometry, properties }) => nameOf(properties) ? paths(geometry).map((path) => ({ name: nameOf(properties), path })) : []),
    places: [...spots('openmaptiles', 'place', places), ...spots('around', 'place', places)],
    limits: read('around', 'boundary', ['<=', ['get', 'admin_level'], 8]).flatMap(({ geometry }) => paths(geometry)),
  };
}

/** The venue drawn where the map is touched, with room for a finger. */
export function venueAt(map: Map, { x, y }: { x: number; y: number }): Named | undefined {
  return map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: venueLayers }).flatMap(({ geometry, properties }) => {
    if (geometry.type !== 'Point') return [];
    const at = map.project(geometry.coordinates as [number, number]);
    return [{ away: Math.hypot(at.x - x, at.y - y), venue: { name: nameOf(properties), kind: properties.class as string, point: pointOf(geometry.coordinates) } }];
  }).sort((a, b) => a.away - b.away)[0]?.venue;
}

/** The piece of map around a point of the canvas, as it is on screen. */
export function takePicture(map: Map, { x, y }: { x: number; y: number }) {
  return new Promise<Blob | undefined>((resolve) => {
    const giveUp = setTimeout(() => resolve(undefined), 1500);
    // The WebGL picture can only be read while it is being drawn.
    map.once('render', () => {
      const canvas = map.getCanvas();
      const scale = canvas.width / canvas.clientWidth;
      const width = Math.min(canvas.clientWidth, 640);
      const height = Math.min(width * .52, 2 * y, 2 * (canvas.clientHeight - y));
      const left = Math.max(0, Math.min(x - width / 2, canvas.clientWidth - width));
      const output = Math.min(scale, 2);
      const target = document.createElement('canvas');
      target.width = Math.round(width * output);
      target.height = Math.round(height * output);
      target.getContext('2d')!.drawImage(canvas, left * scale, (y - height / 2) * scale, width * scale, height * scale, 0, 0, target.width, target.height);
      target.toBlob((blob) => { clearTimeout(giveUp); resolve(blob ?? undefined); }, 'image/jpeg', .82);
    });
    map.triggerRepaint();
  });
}
