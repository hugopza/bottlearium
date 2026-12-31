import { useState } from 'react';
import type { Place } from '../model.ts';
import { Icon } from '../ui.tsx';
import { PlaceCard } from './PlaceMap.tsx';
import { PlacePicker } from './PlacePicker.tsx';

/** The place of a memory: written by hand, on the map, or both. */
export function PlaceField({ place, onChange }: { place: Place; onChange: (place: Place) => void }) {
  const [picking, setPicking] = useState(false);
  return <fieldset className="place-field">
    <legend>Ubicació (opcional)</legend>
    {place.point && <PlaceCard place={place} />}
    <div className="fields">
      <label>Lloc <input maxLength={160} value={place.exact} onChange={(event) => onChange({ ...place, exact: event.target.value })} /></label>
      <label>Zona <input maxLength={100} value={place.region} onChange={(event) => onChange({ ...place, region: event.target.value })} /></label>
    </div>
    <div className="actions">
      <button type="button" className="button secondary" onClick={() => setPicking(true)}><Icon name="pin" size={17} />{place.point ? 'Mou el punt' : 'Tria al mapa'}</button>
      {place.point && <button type="button" className="button secondary" onClick={() => onChange({ region: place.region, exact: place.exact })}>Treu el punt</button>}
    </div>
    {picking && <PlacePicker place={place} onClose={() => setPicking(false)} onChoose={(next) => { onChange(next); setPicking(false); }} />}
  </fieldset>;
}
