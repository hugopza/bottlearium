import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ui.tsx';
import type { Map } from './engine.ts';
import './place.css';

export function Pin() {
  return <svg className="pin" aria-hidden="true" width="34" height="44" viewBox="0 0 34 44">
    <path d="M17 42.500C15.400 38.200 3 27.800 3 16.500a14 14 0 0 1 28 0c0 11.300-12.400 21.700-14 26Z" fill="#204839" stroke="#fffdf8" strokeWidth="2" />
    <circle cx="17" cy="16.500" r="5" fill="#fffdf8" />
  </svg>;
}

type Engine = typeof import('./engine.ts');
export type View = Parameters<Engine['openMap']>[1];
export type LiveMap = { engine: Engine; map: Map };

/** Opens a map in the box while `view` is given, and closes it when it leaves the screen. */
export function useMap(box: RefObject<HTMLElement | null>, view: View | undefined, setUp?: (live: LiveMap) => void) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const live = useRef<LiveMap>(undefined);
  useEffect(() => {
    if (!view) return;
    let map: Map | undefined;
    let over = false;
    const fail = () => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      live.current = undefined;
      setState('failed');
      // Not inside MapLibre's own event.
      setTimeout(() => map?.remove());
    };
    const limit = setTimeout(fail, 15000);
    setState('loading');
    if (!navigator.onLine) fail();
    else import('./engine.ts').then((engine) => {
      if (over) return;
      map = engine.openMap(box.current!, view, () => { clearTimeout(limit); if (!over) setState('ready'); }, fail);
      live.current = { engine, map };
      setUp?.(live.current);
    }).catch(fail);
    return () => {
      clearTimeout(limit);
      if (!over) map?.remove();
      over = true;
      live.current = undefined;
    };
  }, [view, attempt]);
  return { state, live, retry: () => setAttempt((value) => value + 1) };
}

export function MapCredits() {
  return <p className="map-credits">
    <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>{' '}
    <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a>{' '}
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
  </p>;
}

export function ZoomButtons({ live }: { live: RefObject<LiveMap | undefined> }) {
  return <div className="map-zoom">
    <button type="button" aria-label="Apropa" onClick={() => live.current?.map.zoomIn()}><Icon name="plus" size={20} /></button>
    <button type="button" aria-label="Allunya" onClick={() => live.current?.map.zoomOut()}><Icon name="minus" size={20} /></button>
  </div>;
}

export function MapDialog({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialog.current!.showModal();
    // Not the search field, which would raise the keyboard over the map.
    dialog.current!.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  // In the body, because it holds a form and is opened from inside another one.
  return createPortal(<dialog ref={dialog} className="map-dialog" tabIndex={-1} aria-label={label} onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
    {children}
  </dialog>, document.body);
}
