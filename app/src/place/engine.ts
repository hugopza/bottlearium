// Loaded on demand: MapLibre only reaches people who open a map.
import { Map, Marker, setWorkerUrl } from 'maplibre-gl';
import type { MapOptions } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { style } from './style.ts';
import type { Point } from './place.ts';

setWorkerUrl(workerUrl);
export type { Map } from 'maplibre-gl';

export function openMap(container: HTMLElement, view: Pick<MapOptions, 'center' | 'zoom' | 'bounds' | 'fitBoundsOptions'>, onReady: () => void, onFail: () => void) {
  let drawn = false;
  const map = new Map({
    ...view, container, style, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 19,
    // One world, no tilt, no turning: a place on paper.
    renderWorldCopies: false, fadeDuration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200,
    locale: { 'Map.Title': 'Mapa. Fletxes per moure’l, més i menys per canviar el zoom.' },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.on('sourcedata', (event) => { if ('tile' in event && event.tile) drawn = true; });
  // A missing tile later on is not a failure; not getting the first ones is.
  map.on('error', () => { if (!drawn) onFail(); });
  map.once('load', () => { if (drawn) onReady(); });
  return map;
}

export function addPin(map: Map, { lat, lon }: Point, element: HTMLElement) {
  new Marker({ element, anchor: 'bottom' }).setLngLat([lon, lat]).addTo(map);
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
