import { useEffect, useState } from 'react';
import { displayDate } from '../model.ts';
import { PlaceCard } from '../place/PlaceMap.tsx';
import { ConfirmAction, Icon } from '../ui.tsx';
import type { Gathering, PersonRef } from './api.ts';
import { failure, useSession } from './context.ts';
import { Avatar, MoreMenu, personHref, PictureImage, Status } from './parts.tsx';
import { refreshQueries } from './query.ts';
import './gathering.css';

// Other people's contributions stay on this screen only. Coming back checks access afresh.
function useGathering(memory?: string, withPhotos = false) {
  const { api } = useSession();
  const [group, setGroup] = useState<Gathering | null>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  function reload() { setGroup(undefined); setFailed(false); setVersion((n) => n + 1); }
  useEffect(() => {
    if (!memory) return;
    let active = true;
    if (!document.hidden) api.gathering!(memory, withPhotos).then(
      (value) => { if (active) setGroup(value); },
      () => { if (active) setFailed(true); },
    );
    document.addEventListener('visibilitychange', reload);
    window.addEventListener('online', reload);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('online', reload);
    };
  }, [api, memory, version, withPhotos]);
  return { group: memory ? group : null, failed, reload };
}

function Retry({ reload }: { reload: () => void }) {
  return <>
    <Status loaded={false} failed />
    <button className="button secondary" type="button" onClick={reload}>Torna-ho a provar</button>
  </>;
}

type Selection = { selected: PersonRef[]; onChange: (people: PersonRef[]) => void };

function Mutuals({ selected, onChange, known }: Selection & { known: Set<string> }) {
  const { api } = useSession();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PersonRef[]>();
  const [failed, setFailed] = useState(false);
  const [version, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setResults(undefined);
    setFailed(false);
    const timer = setTimeout(() => api.mutuals!(query).then(
      (people) => { if (active) setResults(people); },
      () => { if (active) setFailed(true); },
    ), query ? 200 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [api, query, version]);

  const selectedIds = new Set(selected.map(({ id }) => id));
  const full = known.size + selectedIds.size >= 10;
  const found = results?.filter(({ id }) => !known.has(id));
  const people = [...selected.filter(({ id }) => !found?.some((person) => person.id === id)), ...(found ?? [])];
  return <div className="mutuals">
    <small>Fins a 10 persones que també et segueixen.</small>
    <label className="search"><Icon name="search" size={20} /><span className="sr-only">Cerca tastadors</span>
      <input type="search" placeholder="Cerca tastadors" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
    </label>
    {failed ? <Retry reload={() => retry(version + 1)} /> : <Status loaded={Boolean(results)} failed={false} />}
    {found && !found.length && <small role="status">Cap coincidència</small>}
    {people.length > 0 && <div className="taster-options">
      {people.map((person) => {
        const checked = selectedIds.has(person.id);
        return <label key={person.id} className="checkbox">
          <Avatar person={person} size={34} />
          <span className="person-copy"><strong>{person.name}</strong><small>@{person.handle}</small></span>
          <input type="checkbox" checked={checked} disabled={!checked && full}
            onChange={() => onChange(checked ? selected.filter(({ id }) => id !== person.id) : [...selected, person])} />
        </label>;
      })}
    </div>}
  </div>;
}

export function Tasters({ memory, selected, onChange }: Selection & { memory?: string }) {
  const { group, failed, reload } = useGathering(memory);
  const [open, setOpen] = useState(false);
  const known = [...(group?.members ?? []), ...(group?.pending ?? [])];
  const ids = new Set(known.map(({ person }) => person.id));
  const count = ids.size + selected.length;
  return <div>
    <details className="editor-details tasters" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Amb qui?<small role="status">{count > 0 && `${count} / 10`}</small></summary>
      {failed ? <Retry reload={reload} /> : group === undefined ? <Status loaded={false} failed={false} /> : <>
        {known.length > 0 && <ul className="people">{known.map(({ id, person }) => <li key={id}>@{person.handle}
          {group?.pending.some((entry) => entry.id === id) && <small> · Pendent</small>}</li>)}</ul>}
        {open && (!group || group.host) && ids.size < 10 && <Mutuals selected={selected} onChange={onChange} known={ids} />}
      </>}
    </details>
    {(count > 0 || group) && <small>Els participants veuran les teves fotos, el comentari i la valoració. Si ho publiques, també sortirà al seu perfil i ho veuran els seus tastadors.</small>}
  </div>;
}

export function SharedMemory({ memory }: { memory: string }) {
  const { api, notify } = useSession();
  const { group, failed, reload } = useGathering(memory, true);
  const [busy, setBusy] = useState(false);
  if (failed) return <div className="record-section"><Retry reload={reload} /></div>;
  if (!group) return null;

  async function remove(id?: string) {
    if (busy) return;
    setBusy(true);
    try {
      if (id) await api.removeTaster!(memory, id);
      else await api.leaveGathering!(memory);
    } catch { notify(failure); }
    finally { setBusy(false); reload(); refreshQueries(); }
  }
  function header(id: string, person: PersonRef, pending = false) {
    const label = pending ? 'Retira la invitació' : `Treu @${person.handle}`;
    return <header>
      <a href={personHref(person.handle)}><Avatar person={person} size={36} />
        <span className="person-copy"><strong>{person.name}</strong><small>@{person.handle}{pending && ' · Pendent'}</small></span>
      </a>
      {group?.host && !busy && <MoreMenu label={pending ? `${label} · @${person.handle}` : label}
        items={[{ label, danger: true, onSelect: () => void remove(id) }]} />}
    </header>;
  }
  return <section className="gathering record-section">
    <h2>Record compartit</h2>
    {group.members.map(({ id, person, title, comment, rating, where, date, photos }) => <article key={id}>
      {header(id, person)}
      {title && <strong>{title}</strong>}
      <small><time dateTime={date}>{displayDate(date)}</time></small>
      {photos.length > 0 && <div className="photo-strip">{photos.map((picture, index) =>
        <PictureImage key={index} picture={picture} alt={`Foto del record ${index + 1}`} />)}</div>}
      {comment && <p className="comment">{comment}</p>}
      {rating && <p className="rating"><span aria-hidden="true">★</span> {rating} / 5</p>}
      <PlaceCard place={where} />
    </article>)}
    {group.pending.map(({ id, person }) => <article key={id}>{header(id, person, true)}</article>)}
    {!busy && <ConfirmAction label="Surt del record compartit" question="Conservaràs l’ampolla i el teu record." onConfirm={() => void remove()} />}
  </section>;
}
