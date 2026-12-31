import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { nameOf, searchPlaces } from './geocoder.ts';
import type { Found } from './geocoder.ts';
import { roundPoint, samePoint } from './place.ts';
import type { Point } from './place.ts';
import type { Place } from '../model.ts';
import { Icon } from '../ui.tsx';
import { MapCredits, MapDialog, Pin, useMap, ZoomButtons } from './parts.tsx';
import type { View } from './parts.tsx';

// Further out than this the pin covers half a town.
const closeEnough = 13;
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function PlacePicker({ place, onChoose, onClose }: { place: Place; onChoose: (place: Place) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLFormElement>(null);
  const [view] = useState<View>(() => place.point
    ? { center: [place.point.lon, place.point.lat], zoom: 16 } : { center: [1.75, 41.75], zoom: 6.6 });
  const [point, setPoint] = useState(place.point);
  const [names, setNames] = useState({ exact: place.exact, region: place.region });
  // What the person wrote is never replaced by a proposal.
  const written = useRef({ exact: Boolean(place.exact), region: Boolean(place.region) });
  const named = useRef(place.point);
  const reading = useRef<AbortController>(undefined);
  const [moving, setMoving] = useState(false);
  const [naming, setNaming] = useState(false);
  const [note, setNote] = useState('');
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  const suggest = (proposal: { exact: string; region: string }) => setNames((now) => ({
    exact: written.current.exact ? now.exact : proposal.exact, region: written.current.region ? now.region : proposal.region,
  }));

  const { state, live, retry } = useMap(box, view, ({ map }) => {
    map.setPadding({ top: 64, bottom: sheet.current!.offsetHeight, left: 0, right: 0 });
    map.on('movestart', () => { setMoving(true); });
    map.on('moveend', () => {
      setMoving(false);
      const { lat, lng } = map.getCenter();
      const here = roundPoint({ lat, lon: lng });
      if (map.getZoom() < closeEnough) {
        reading.current?.abort();
        setNaming(false);
        setPoint(undefined);
        // The names proposed for a point leave with it.
        if (named.current) suggest({ exact: '', region: '' });
        named.current = undefined;
        return;
      }
      if (samePoint(here, named.current)) return setPoint(named.current);
      setPoint(here);
      named.current = here;
      void readName(here);
    });
  });

  async function readName(here: Point) {
    reading.current?.abort();
    const request = reading.current = new AbortController();
    setNaming(true);
    setNote('');
    try {
      // Ask once the map rests, not at every stop.
      await new Promise((resolve) => setTimeout(resolve, 800));
      if (request.signal.aborted) return;
      const proposal = await nameOf(here, request.signal);
      if (!request.signal.aborted) suggest(proposal);
    } catch {
      if (!request.signal.aborted) { suggest({ exact: '', region: '' }); setNote('No hem pogut trobar el nom. Escriu-lo tu mateix.'); }
    } finally {
      if (!request.signal.aborted) setNaming(false);
    }
  }
  useEffect(() => () => reading.current?.abort(), []);

  // The pin stays in the middle of the map that is left free by the sheet.
  useEffect(() => {
    const form = sheet.current!;
    const observer = new ResizeObserver(() => {
      form.parentElement!.style.setProperty('--sheet', `${form.offsetHeight}px`);
      const map = live.current?.map;
      const fit = () => { if (live.current?.map === map) map?.setPadding({ top: 64, bottom: form.offsetHeight, left: 0, right: 0 }); };
      // Changing it now would cut short a flight or a drag.
      if (map?.isMoving()) map.once('moveend', fit); else fit();
    });
    observer.observe(form);
    return () => observer.disconnect();
  }, []);

  function go(found: Found) {
    const map = live.current?.map;
    written.current = { exact: false, region: false };
    reading.current?.abort();
    setNaming(false);
    setNote('');
    setNames({ exact: found.exact, region: found.region });
    const { lat, lon } = found.point;
    if (found.broad) {
      setPoint(undefined);
      named.current = undefined;
      if (found.bounds) map?.fitBounds(found.bounds, { padding: 24, animate: !fast() });
      else map?.flyTo({ center: [lon, lat], zoom: 9, animate: !fast() });
      return;
    }
    named.current = roundPoint(found.point);
    setPoint(named.current);
    map?.flyTo({ center: [lon, lat], zoom: found.exact ? 16.5 : 14.5, duration: 1200, animate: !fast() });
  }

  function locate() {
    if (locating) return;
    setNote('');
    if (!navigator.geolocation) return setNote('Aquest navegador no pot dir on ets.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLocating(false);
      written.current = { exact: false, region: false };
      live.current?.map.flyTo({ center: [coords.longitude, coords.latitude], zoom: coords.accuracy < 100 ? 17 : 15, duration: 1200, animate: !fast() });
    }, (error) => {
      setLocating(false);
      setNote(error.code === error.PERMISSION_DENIED ? 'No tenim permís per saber on ets. Cerca el lloc o mou el mapa.' : 'No hem pogut trobar on ets. Cerca el lloc o mou el mapa.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    // React events also climb out of portals: this must not save the memory behind.
    event.stopPropagation();
    if (saving) return;
    const text = { exact: names.exact.trim(), region: names.region.trim() };
    // Without a map there is nothing new to say about the point.
    if (state !== 'ready') return onChoose({ ...place, ...text });
    if (!point) return onChoose(text);
    if (samePoint(point, place.point) && place.picture) return onChoose({ ...place, ...text });
    setSaving(true);
    const { engine, map } = live.current!;
    onChoose({ ...text, point, picture: await engine.takePicture(map, map.project([point.lon, point.lat])) });
  }

  const write = (field: 'exact' | 'region', value: string) => {
    written.current[field] = Boolean(value.trim());
    setNames((now) => ({ ...now, [field]: value }));
  };
  const hint = state === 'loading' ? 'Obrint el mapa…' : state === 'ready' && !point ? 'Cerca un lloc o apropa el mapa per marcar el punt.' : '';
  const empty = !names.exact.trim() && !names.region.trim() && !point;

  return <MapDialog label="Tria el lloc" onClose={onClose}>
    <div className="map-box" ref={box} hidden={state === 'failed'} />
    {state === 'failed' ? <div className="map-off" role="status">
      <h2>El mapa no s’ha pogut obrir</h2>
      <p>Potser no hi ha connexió. Pots escriure el lloc i marcar-lo al mapa un altre dia.</p>
      <button type="button" className="button secondary" onClick={retry}>Torna-ho a provar</button>
    </div> : <>
      <div className={`map-aim${moving ? ' moving' : ''}${point ? '' : ' far'}`} data-ready={state === 'ready'} aria-hidden="true"><Pin /></div>
      <Search near={() => { const at = live.current?.map.getCenter(); return at ? { lat: at.lat, lon: at.lng } : { lat: 41.75, lon: 1.75 }; }} onFound={go} />
      <div className="map-tools">
        <ZoomButtons live={live} />
        <button type="button" className="map-round" aria-label="On soc" aria-busy={locating} disabled={state !== 'ready'} onClick={locate}><Icon name="locate" size={20} /></button>
      </div>
      <MapCredits />
    </>}
    <button type="button" className="map-round map-close" aria-label="Tanca" onClick={onClose}><Icon name="close" size={20} /></button>
    <form className="map-sheet" ref={sheet} onSubmit={submit}>
      <p className="map-note" role="status">{note || hint}</p>
      <div className="map-names" data-naming={naming || moving}>
        <label><span>Lloc</span><input value={names.exact} maxLength={160} placeholder={naming ? 'Buscant el nom…' : 'Nom del lloc'} autoComplete="off" onChange={(event) => write('exact', event.target.value)} /></label>
        <label><span>Zona</span><input value={names.region} maxLength={100} placeholder="Població o comarca" autoComplete="off" onChange={(event) => write('region', event.target.value)} /></label>
      </div>
      <p className="sr-only" role="status">{!naming && !moving && point ? `Punt marcat: ${[names.exact, names.region].filter(Boolean).join(', ') || 'sense nom'}` : ''}</p>
      <button className="button primary wide" disabled={saving || moving || empty}>Fes servir aquest lloc</button>
    </form>
  </MapDialog>;
}

function Search({ near, onFound }: { near: () => Point; onFound: (found: Found) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [results, setResults] = useState<Found[]>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = text.trim();

  // The public server only accepts occasional searches: one when the typing stops, never one per letter.
  useEffect(() => {
    setResults(undefined);
    setFailed(false);
    setActive(-1);
    if (query.length < 3) return;
    const request = new AbortController();
    const wait = setTimeout(() => searchPlaces(query, near(), request.signal).then(setResults, () => { if (!request.signal.aborted) setFailed(true); }), 700);
    return () => { clearTimeout(wait); request.abort(); };
  }, [query]);

  function choose(found: Found) {
    setOpen(false);
    setText('');
    input.current?.blur();
    onFound(found);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open && query) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
    if (event.key === 'Enter') { event.preventDefault(); const found = results?.[Math.max(active, 0)]; if (found && open) choose(found); return; }
    if (!results?.length || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    setOpen(true);
    setActive((now) => (now + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
  }
  const shown = open && Boolean(results || failed);
  return <div className="map-search" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <div className="map-search-field"><Icon name="search" size={20} />
      <input ref={input} type="search" enterKeyHint="search" placeholder="Cerca un lloc" aria-label="Cerca un lloc" autoComplete="off" spellCheck={false} value={text}
        role="combobox" aria-expanded={shown && Boolean(results?.length)} aria-controls={id} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        onChange={(event) => { setText(event.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown} />
    </div>
    <ul id={id} role="listbox" aria-label="Llocs trobats" hidden={!shown || !results?.length}>
      {results?.map((found, index) => <li key={found.id} id={`${id}-${index}`} role="option" aria-selected={index === active}
        onPointerDown={(event) => event.preventDefault()} onClick={() => choose(found)}>
        <strong>{found.title}</strong><span>{found.detail}</span>
      </li>)}
    </ul>
    <p role="status" className={shown && !results?.length ? 'map-search-none' : 'sr-only'}>
      {!shown ? '' : failed ? 'La cerca no respon. Mou el mapa o escriu el lloc.' : results?.length ? `${results.length} llocs trobats` : 'Cap lloc amb aquest nom.'}
    </p>
  </div>;
}
