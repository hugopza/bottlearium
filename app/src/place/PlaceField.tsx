import { useState } from 'react';
import type { Place } from '../model.ts';
import { Icon } from '../ui.tsx';
import { PlaceSummary } from './PlaceMap.tsx';
import { PlacePicker } from './PlacePicker.tsx';
import { placeTitle } from './place.ts';

/** The place of a memory. It is chosen, written or changed on a single screen. */
export function PlaceField({ place, onChange }: { place: Place; onChange: (place: Place) => void }) {
  const [picking, setPicking] = useState(false);
  const title = placeTitle(place);
  return <fieldset className="place-field">
    <legend>Lloc (opcional)</legend>
    {title ? <div className="place-chosen">
      <button type="button" className="place-card" aria-label={`Canvia el lloc: ${title}`} onClick={() => setPicking(true)}><PlaceSummary place={place} /></button>
      <button type="button" className="plain-button" aria-label="Treu el lloc" onClick={() => onChange({ region: '', exact: '' })}><Icon name="close" size={18} /></button>
    </div> : <button type="button" className="button secondary" onClick={() => setPicking(true)}><Icon name="pin" size={17} />Tria el lloc</button>}
    {picking && <PlacePicker place={place} onClose={() => setPicking(false)} onChoose={(next) => { onChange(next); setPicking(false); }} />}
  </fieldset>;
}
