import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { findZone } from './geocoder.ts';
import { placeTitle } from './place.ts';
import type { PublicPlace } from './place.ts';
import { Icon } from '../ui.tsx';
import { MapCredits, MapDialog, Pin, useMap, ZoomButtons } from './parts.tsx';
import type { View } from './parts.tsx';

function useObjectUrl(blob?: Blob) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) return setUrl('');
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

/** The name of a place over its piece of map, if there is one. */
export function PlaceSummary({ place, children }: { place: PublicPlace & { picture?: Blob }; children?: ReactNode }) {
  const picture = useObjectUrl(place.picture);
  return <>
    {place.picture && <span className="place-picture">{picture && <img src={picture} alt="" />}<Pin /><small>© OpenMapTiles © OpenStreetMap</small></span>}
    <span className="place-row">{!place.picture && <Icon name="pin" size={20} />}
      <span className="place-words"><strong>{placeTitle(place)}</strong>{place.exact && place.region && <span>{place.region}</span>}</span>{children}</span>
  </>;
}

/** The place inside a memory. It never contacts anyone: the provider is only reached when the map is opened. */
export function PlaceCard({ place }: { place?: PublicPlace & { picture?: Blob } }) {
  const [open, setOpen] = useState(false);
  const picture = useObjectUrl(place?.picture);
  if (!place || !(place.region || place.exact || place.point)) return null;
  const { exact, region, point } = place;
  const title = placeTitle(place);
  // A name with neither point nor zone cannot be shown on a map.
  if (!point && !region) return <p className="place-card"><PlaceSummary place={place} /></p>;
  return <>
    <button type="button" className="place-card" aria-label={`Obre el mapa: ${[exact, region].filter(Boolean).join(', ') || title}`} onClick={() => setOpen(true)}>
      <PlaceSummary place={place}><span className="place-open">Mapa<Icon name="arrow" size={16} /></span></PlaceSummary>
    </button>
    {open && <PlaceViewer place={place} title={title} picture={picture} onClose={() => setOpen(false)} />}
  </>;
}

function PlaceViewer({ place: { exact, region, point }, title, picture, onClose }: {
  place: PublicPlace; title: string; picture: string; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [marker] = useState(() => document.createElement('div'));
  const [view, setView] = useState<View | undefined>(() => point && { center: [point.lon, point.lat], zoom: 15.5 });
  const [missing, setMissing] = useState<'unknown' | 'offline'>();
  const { state, live, retry } = useMap(box, view, ({ engine, map }) => { if (point) engine.addPin(map, point, marker); });

  function lookUp() {
    const request = new AbortController();
    setMissing(undefined);
    findZone(region!, request.signal).then((bounds) => {
      if (request.signal.aborted) return;
      if (bounds) setView({ bounds, fitBoundsOptions: { padding: { top: 70, bottom: 120, left: 24, right: 24 } } });
      else setMissing('unknown');
    }, () => { if (!request.signal.aborted) setMissing('offline'); });
    return () => request.abort();
  }
  useEffect(() => point ? undefined : lookUp(), []);

  const off = state === 'failed' || missing;
  return <MapDialog label={`Mapa: ${title}`} onClose={onClose}>
    <div className="map-box" ref={box} hidden={Boolean(off)} />
    {off ? <div className="map-off" role="status">
      {picture && <span className="place-picture"><img src={picture} alt="" /><Pin /><small>© OpenMapTiles © OpenStreetMap</small></span>}
      <h2>{missing === 'unknown' ? 'No trobem aquesta zona al mapa' : 'El mapa no s’ha pogut obrir'}</h2>
      {missing !== 'unknown' && <><p>Potser no hi ha connexió.</p>
        <button type="button" className="button secondary" onClick={() => view ? retry() : void lookUp()}>Torna-ho a provar</button></>}
    </div> : <>
      {state === 'loading' && <p className="map-opening" role="status">Obrint el mapa…</p>}
      <div className="map-tools low"><ZoomButtons live={live} /></div>
      <MapCredits />
    </>}
    {createPortal(<Pin />, marker)}
    <button type="button" className="map-round map-close" aria-label="Tanca" onClick={onClose}><Icon name="close" size={20} /></button>
    <div className="map-caption"><strong>{title}</strong>{exact && region ? <span>{region}</span> : !point && <span>Zona aproximada</span>}</div>
  </MapDialog>;
}
