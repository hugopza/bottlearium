import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { isTown, match, namesAt, venuesNear } from './around.ts';
import type { Named } from './around.ts';
import { nameOf, searchPlaces } from './geocoder.ts';
import type { Found } from './geocoder.ts';
import { metres, placeTitle, plain, roundPoint, samePoint } from './place.ts';
import type { Point } from './place.ts';
import type { Place } from '../model.ts';
import { Icon } from '../ui.tsx';
import { MapCredits, MapDialog, Pin, useMap, ZoomButtons } from './parts.tsx';
import type { View } from './parts.tsx';

// Further out than this the pin covers half a town, and the map does not know its streets.
const closeEnough = 14;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const noNames = { exact: '', region: '' };

export function PlacePicker({ place, onChoose, onClose }: { place: Place; onChoose: (place: Place) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLFormElement>(null);
  const [view] = useState<View>(() => place.point
    ? { center: [place.point.lon, place.point.lat], zoom: 16 } : { center: [1.75, 41.75], zoom: 6.6 });
  const [point, setPoint] = useState(place.point);
  const [names, setNames] = useState({ exact: place.exact, region: place.region });
  const [venues, setVenues] = useState<Named[]>([]);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [note, setNote] = useState('');
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  // What the person wrote is never replaced by a proposal. Nor what was written before there was a point.
  const written = useRef({ exact: !place.point && Boolean(place.exact), region: !place.point && Boolean(place.region) });
  /** The point that has the names now. They stay with it: a venue that was touched does not become its street. */
  const named = useRef<{ point: Point; fixed: boolean; saved?: boolean } | undefined>(place.point && { point: place.point, fixed: true, saved: true });
  // Until the person moves the map there is no pin: being somewhere is not choosing it.
  const touched = useRef(Boolean(place.point));
  const lookup = useRef<AbortController>(undefined);
  useEffect(() => () => lookup.current?.abort(), []);

  const { state, live, retry } = useMap(box, view, ({ engine, map }) => {
    map.setPadding({ top: 64, bottom: sheet.current!.offsetHeight, left: 0, right: 0 });
    map.on('movestart', () => setMoving(true));
    map.on('moveend', (event) => { setMoving(false); if (event.originalEvent) touched.current = true; settle(); });
    let tap: ReturnType<typeof setTimeout> | undefined;
    map.on('zoomstart', () => clearTimeout(tap));
    map.on('click', ({ point: at, lngLat }) => {
      clearTimeout(tap);
      const venue = engine.venueAt(map, at);
      if (venue) return pick(venue);
      // The second touch of a double one is for the zoom.
      tap = setTimeout(() => {
        if (map.getZoom() >= closeEnough) return choose({ lat: lngLat.lat, lon: lngLat.lng }, noNames, false);
        touched.current = true;
        map.easeTo({ center: lngLat, zoom: map.getZoom() + 3, animate: !still() });
      }, 250);
    });
    if (here.current) { showHere(); approach(); } else if (place.point) settle();
  });

  /** The map has stopped: the pin is where its centre is. */
  function settle() {
    const map = live.current?.map;
    if (!map) return;
    const { lat, lng } = map.getCenter();
    const at = roundPoint({ lat, lon: lng });
    const now = named.current;
    if (touched.current) setNote('');
    if (map.getZoom() < closeEnough) {
      lookup.current?.abort();
      setVenues([]);
      setPoint(undefined);
      if (now) suggest(noNames);
      named.current = undefined;
    } else if (now && samePoint(at, now.point)) {
      setPoint(now.point);
      read(now.point);
    } else if (touched.current) {
      // A small correction of a saved place is still that place.
      if (!(now?.saved && metres(at, place.point!) < 150)) named.current = { point: at, fixed: false };
      else named.current = { ...now, point: at };
      setPoint(at);
      read(at);
    } else read(at);
  }

  const suggest = (proposal: { exact: string; region: string }) => setNames((now) => ({
    exact: written.current.exact ? now.exact : proposal.exact, region: written.current.region ? now.region : proposal.region,
  }));

  /** Names come from the map on screen: at once, and again when it is complete. Only what it does not know is asked. */
  function read(at: Point) {
    lookup.current?.abort();
    const { signal } = lookup.current = new AbortController();
    const { engine, map } = live.current!;
    const look = () => {
      const around = engine.readTiles(map);
      const marked = named.current;
      setVenues(venuesNear(at, around.venues));
      if (!marked) return;
      const proposal = namesAt(at, around);
      if (marked.fixed) setNames((now) => ({ ...now, region: now.region || written.current.region ? now.region : proposal.region }));
      else suggest(proposal);
      return { ...proposal, fixed: marked.fixed };
    };
    look();
    map.once('idle', () => {
      if (signal.aborted) return;
      const seen = look();
      if (!seen || (seen.region && (seen.exact || seen.fixed))) return;
      nameOf(at, signal).then((answer) => {
        if (signal.aborted) return;
        setNames((now) => ({
          exact: now.exact || seen.fixed || written.current.exact ? now.exact : answer.exact,
          region: now.region || written.current.region ? now.region : answer.region,
        }));
      }, () => { /* The place is as good without them, and they can be written. */ });
    });
    map.triggerRepaint();
  }

  function choose(at: Point, next: { exact: string; region: string }, fixed: boolean, zoom = 0) {
    const map = live.current?.map;
    if (!map) return;
    written.current = { exact: false, region: false };
    touched.current = true;
    named.current = { point: roundPoint(at), fixed };
    setPoint(named.current.point);
    setNames(next);
    setNote('');
    setEditing(false);
    map.easeTo({ center: [at.lon, at.lat], zoom: Math.max(map.getZoom(), zoom), duration: 450, animate: !still() });
  }
  const pick = (venue: Named) => {
    const { engine, map } = live.current!;
    choose(venue.point, { exact: venue.name, region: namesAt(venue.point, engine.readTiles(map)).region }, true, 16);
  };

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
    const { exact, region, point: { lat, lon }, bounds } = found;
    if (!found.broad) {
      choose(found.point, { exact, region }, true);
      map?.flyTo({ center: [lon, lat], zoom: exact ? 16.5 : 14.5, duration: 1200, animate: !still() });
      return;
    }
    touched.current = true;
    written.current = { exact: false, region: false };
    named.current = undefined;
    setPoint(undefined);
    setNames({ exact, region });
    setNote('');
    if (bounds) map?.fitBounds(bounds, { padding: 24, animate: !still() });
    else map?.flyTo({ center: [lon, lat], zoom: 9, animate: !still() });
  }

  // Where the device is: to bring the map there and to show it. It stays on this screen unless it is chosen.
  const here = useRef<Point>(undefined);
  const [located, setLocated] = useState(false);
  const [dot] = useState(() => document.createElement('div'));
  const marker = useRef<{ setLngLat: (at: [number, number]) => unknown }>(undefined);
  const watching = useRef<number>(undefined);
  const wanted = useRef<ReturnType<typeof setTimeout>>(undefined);

  function showHere() {
    const { engine, map } = live.current!;
    if (dot.parentElement && marker.current) marker.current.setLngLat([here.current!.lon, here.current!.lat]);
    else marker.current = engine.addPin(map, here.current!, dot, 'center');
  }
  function approach() {
    if (!touched.current) live.current?.map.jumpTo({ center: [here.current!.lon, here.current!.lat], zoom: 16 });
  }
  function giveUp(text: string) {
    clearTimeout(wanted.current);
    if (wanted.current !== undefined) setNote(text);
    wanted.current = undefined;
    setLocating(false);
  }
  function watch() {
    if (watching.current !== undefined) return;
    watching.current = navigator.geolocation?.watchPosition(({ coords: { latitude: lat, longitude: lon } }) => {
      const last = here.current;
      here.current = { lat, lon };
      setLocated(true);
      if (!live.current) return;
      showHere();
      if (wanted.current !== undefined) { giveUp(''); chooseHere(); }
      // The first answer is often a rough one.
      else if (!last || metres(last, here.current) > 60) approach();
    }, (error) => {
      if (error.code !== error.PERMISSION_DENIED) return;
      stopWatching();
      giveUp('No tenim permís per saber on ets.');
    }, { enableHighAccuracy: true, maximumAge: 60000 });
  }
  function stopWatching() {
    if (watching.current !== undefined) navigator.geolocation.clearWatch(watching.current);
    watching.current = undefined;
  }
  useEffect(() => {
    if (!place.point) watch();
    return () => { stopWatching(); clearTimeout(wanted.current); };
  }, []);

  const chooseHere = () => choose(here.current!, noNames, false, 17);
  function locate() {
    setNote('');
    if (here.current) return chooseHere();
    if (locating) return;
    setLocating(true);
    wanted.current = setTimeout(() => giveUp('No hem pogut trobar on ets.'), 10000);
    watch();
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
  const title = placeTitle({ ...names, point });
  const byHand = editing || state === 'failed';
  const others = venues.filter(({ name }) => name !== names.exact);

  return <MapDialog label="Tria el lloc" onClose={onClose}>
    <div className="map-box" ref={box} hidden={state === 'failed'} />
    {state === 'failed' ? <div className="map-off" role="status">
      <h2>El mapa no s’ha pogut obrir</h2>
      <p>Potser no hi ha connexió. Pots escriure el lloc i marcar-lo al mapa un altre dia.</p>
      <button type="button" className="button secondary" onClick={retry}>Torna-ho a provar</button>
    </div> : <>
      <div className={`map-aim${moving ? ' moving' : ''}`} hidden={!point || state !== 'ready'} aria-hidden="true"><Pin /></div>
      <Search onFound={go} near={() => { const at = live.current?.map.getCenter(); return at ? { lat: at.lat, lon: at.lng } : { lat: 41.75, lon: 1.75 }; }}
        known={(text, near) => live.current ? match(text, near, live.current.engine.readTiles(live.current.map)).map((one): Found => ({
          id: `${one.kind}${one.point.lat},${one.point.lon}`, title: one.name, detail: one.town, point: one.point, broad: false,
          ...(isTown(one) ? { exact: '', region: one.name } : { exact: one.name, region: one.town }),
        })) : []} />
      <div className="map-tools">
        <ZoomButtons live={live} />
        <button type="button" className="map-round" aria-label="On soc" aria-busy={locating} disabled={state !== 'ready'} onClick={locate}><Icon name="locate" size={20} /></button>
      </div>
      <MapCredits />
    </>}
    {createPortal(<span className="map-here" />, dot)}
    <button type="button" className="map-round map-close" aria-label="Tanca" onClick={onClose}><Icon name="close" size={20} /></button>
    <form className="map-sheet" ref={sheet} onSubmit={submit}>
      {byHand ? <div className="map-names">
        <input value={names.exact} maxLength={160} placeholder="Nom del lloc" aria-label="Nom del lloc" autoComplete="off" autoFocus={editing} onChange={(event) => write('exact', event.target.value)} />
        <input value={names.region} maxLength={100} placeholder="Població" aria-label="Població" autoComplete="off" onChange={(event) => write('region', event.target.value)} />
      </div> : <div className="map-chosen" aria-live="polite">
        <div><h2>{title || 'On va ser?'}</h2>
          <p>{title ? names.exact && names.region : note ? '' : state === 'loading' ? 'Obrint el mapa…' : 'Cerca el lloc o toca’l al mapa.'}</p></div>
        <button type="button" className="plain-button" aria-label={title ? 'Canvia el nom' : 'Escriu el lloc'} onClick={() => setEditing(true)}><Icon name="edit" size={20} /></button>
      </div>}
      {note && <p className="map-note" role="status">{note}</p>}
      {!byHand && (others.length > 0 || (located && !title)) && <ul className="map-venues" aria-label="Llocs a prop">
        {located && !title && <li><button type="button" onClick={chooseHere}><span className="map-here" />On soc ara</button></li>}
        {others.map((venue) => <li key={`${venue.name}${venue.point.lat}`}><button type="button" onClick={() => pick(venue)}>{venue.name}</button></li>)}
      </ul>}
      {(title || byHand) && <button className="button primary wide" disabled={saving || moving || !title}>Fes servir aquest lloc</button>}
    </form>
  </MapDialog>;
}

/** `known` are the names of the map on screen: they answer at once, also when the search server does not. */
function Search({ near, known, onFound }: { near: () => Point; known: (text: string, near: Point) => Found[]; onFound: (found: Found) => void }) {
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
    if (query.length < 2) return;
    const request = new AbortController();
    let mine: Found[] = [];
    const first = setTimeout(() => { mine = known(query, near()); if (mine.length) setResults(mine); }, 200);
    const wait = query.length < 3 ? undefined : setTimeout(() => searchPlaces(query, near(), request.signal).then((more) => {
      // Below the ones already shown, so that nothing moves under the finger.
      const other = more.filter((one) => !mine.some((had) => plain(had.title) === plain(one.title) && metres(had.point, one.point) < 2000));
      setResults([...mine, ...other].slice(0, 7));
    }).catch(() => { if (!request.signal.aborted) setFailed(true); }), 700);
    return () => { clearTimeout(first); clearTimeout(wait); request.abort(); };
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
  const shown = open && (query.length > 2 || Boolean(results));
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
      {!shown ? '' : results?.length ? `${results.length} llocs trobats` : failed ? 'La cerca no respon. Busca’l al mapa o escriu-lo.' : results ? 'Cap lloc amb aquest nom.' : 'Cercant…'}
    </p>
  </div>;
}
