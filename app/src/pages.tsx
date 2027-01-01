import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { bottleMetadata, bottleName, categories, displayDate } from './model.ts';
import type { BottleView, MemoryEntry, Publication } from './model.ts';
import { BottleTurn } from './BottleTurn.tsx';
import type { CollectionStore } from './storage.ts';
import { audienceLabels } from './forms.tsx';
import { BackLink, BottleArt, BottleLink, ConfirmAction, Icon, Location, Photos } from './ui.tsx';
import { PlaceCard } from './place/PlaceMap.tsx';
import type { Person } from './social/api.ts';
import { useSession } from './social/context.ts';
import { SharedMemory } from './social/Gathering.tsx';
import { normalize } from './social/format.ts';
import { goBack } from './social/nav.ts';
import { Empty, FavoriteButton, PageHead, personHref, Status } from './social/parts.tsx';
import { useQuery } from './social/query.ts';

const Cellar3D = lazy(() => import('./Cellar3D.tsx'));
export type Collection = Awaited<ReturnType<CollectionStore['snapshot']>>;

const recentMemories = (memories: MemoryEntry[]) => [...memories].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
const emptyFilters = { query: '', category: '', origin: '' };

/** The user's collection, or somebody else's to look at. */
export function Cellar({ bottles, show3D, initialBottleId, person }: {
  bottles: BottleView[]; show3D: boolean; initialBottleId?: string; person?: Person;
}) {
  const [filters, setFilters] = useState<typeof emptyFilters>(() => history.state?.cellarFilters ?? emptyFilters);
  const [selected, setSelected] = useState(() => bottles.find(({ bottle }) => bottle.id === initialBottleId)?.bottle.id ?? null);
  const base = person ? personHref(person.handle, 'vinoteca') : '#/vinoteca';
  const hrefOf = (id: string) => person ? personHref(person.handle, `ampolla/${id}`) : `#/ampolla/${id}`;
  const origins = useMemo(() => [...new Set(bottles.flatMap(({ product }) => product.origin ? [product.origin] : []))]
    .sort((a, b) => a.localeCompare(b, 'ca')), [bottles]);
  const searchable = useMemo(() => show3D ? [] : bottles.map((view) => {
    const name = bottleName(view);
    const metadata = bottleMetadata(view);
    return { view, name, metadata, search: normalize([name, view.product.producer, metadata].join(' ')) };
  }).sort((a, b) => b.view.bottle.addedAt.localeCompare(a.view.bottle.addedAt) || a.name.localeCompare(b.name, 'ca')), [bottles, show3D]);
  const { query, category } = filters;
  const origin = origins.includes(filters.origin) ? filters.origin : '';
  const search = normalize(query);
  const visible = searchable.filter(({ view, search: text }) => (
    (!category || view.product.category === category) && (!origin || view.product.origin === origin) && text.includes(search)
  ));

  function updateFilter(field: keyof typeof emptyFilters, value: string) {
    const next = { ...filters, [field]: value };
    // Keep filters with the current history entry so returning from a bottle restores the list.
    history.replaceState({ ...history.state, cellarFilters: next }, '');
    setFilters(next);
  }

  if (show3D) return <Suspense fallback={<div className="cellar-3d"><p role="status">Carregant la vista 3D…</p></div>}>
    <Cellar3D bottles={bottles} selectedBottleId={selected} onSelect={setSelected} visiting={Boolean(person)}
      onOpenBottle={(id) => {
        history.replaceState(history.state, '', `${base}/3d/${id}`); // Going back returns to this bottle.
        location.hash = hrefOf(id);
      }}
      onClose={() => goBack(person ? personHref(person.handle) : base)} onShowList={() => { location.hash = base; }} />
  </Suspense>;

  return <section>
    <div className="page-title">{person && <BackLink href={personHref(person.handle)} />}
      <h1>{person ? <><span className="sr-only">Celler de </span>{person.name}</> : 'Celler'}</h1>
      <div className="segmented" aria-label="Vista del celler">
        <a href={base} aria-current="page">Llista</a><a href={`${base}/3d`}>3D</a>
      </div>
    </div>
    <label className="search"><Icon name="search" size={20} /><span className="sr-only">Cerca una ampolla</span>
      <input type="search" placeholder="Cerca una ampolla" value={query} onChange={(event) => updateFilter('query', event.target.value)} />
    </label>
    <div className="filters fields">
      <label><span className="sr-only">Categoria</span><select value={category} onChange={(event) => updateFilter('category', event.target.value)}>
        <option value="">Totes les categories</option>
        {Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
      <label><span className="sr-only">Regió d’origen</span><select value={origin} onChange={(event) => updateFilter('origin', event.target.value)}>
        <option value="">Totes les regions</option>
        {origins.map((label) => <option key={label}>{label}</option>)}
      </select></label>
    </div>
    <ul className="bottle-list">
      {visible.map(({ view, name, metadata }) => <li key={view.bottle.id}><a href={hrefOf(view.bottle.id)}>
        <span className="list-art"><BottleArt view={view} /></span>
        <span className="row-copy"><strong>{name}</strong>
          {view.product.producer && <span>{view.product.producer}</span>}
          <small>{metadata}</small>
        </span>
      </a>{!person && <FavoriteButton view={view} />}</li>)}
    </ul>
    {!visible.length && <p className="empty" role="status">{bottles.length ? 'Cap ampolla coincideix amb la cerca.'
      : person ? 'Encara no hi ha cap ampolla.' : 'Encara no tens cap ampolla.'}</p>}
    {!person && <a className="button primary list-add" href="#/escaneja"><Icon name="plus" size={18} /> Nova ampolla</a>}
  </section>;
}

export function PersonCellar({ handle, show3D, initialBottleId }: { handle: string; show3D: boolean; initialBottleId?: string }) {
  const { api } = useSession();
  const { value: person, loaded, failed } = useQuery(`person:${handle}`, () => api.person(handle));
  if (person?.visible) return <VisibleCellar key={person.id} person={person} show3D={show3D} initialBottleId={initialBottleId} />;
  return <section className="narrow"><PageHead title="Celler" back={personHref(handle)} /><Status loaded={loaded} failed={failed} />
    {loaded && <Empty title={person ? 'Aquest perfil és privat' : 'Aquest perfil no està disponible'} />}</section>;
}

function VisibleCellar({ person, ...view }: { person: Person; show3D: boolean; initialBottleId?: string }) {
  const { api } = useSession();
  const { value, ...status } = useQuery(`cellar:${person.id}`, () => api.cellar(person.id));
  return value ? <Cellar bottles={value} person={person} {...view} /> : <section className="narrow">
    <PageHead title="Celler" back={personHref(person.handle)} /><Status {...status} />
  </section>;
}

export function MemoryList({ memories, bottles }: Pick<Collection, 'memories' | 'bottles'>) {
  const byId = useMemo(() => new Map(bottles.map((view) => [view.bottle.id, view])), [bottles]);
  return memories.length ? <ul className="memory-list">{recentMemories(memories).map((memory) => {
    const view = byId.get(memory.bottleId);
    return <li key={memory.id}><a href={`#/record/${memory.id}`}>
      <span><strong>{memory.title || (view ? bottleName(view) : 'Record')}</strong><small>{displayDate(memory.date)}</small></span>
      <Icon name="arrow" size={17} />
    </a></li>;
  })}</ul> : <p className="empty">Encara no hi ha records.</p>;
}

function useAction(refresh: () => Promise<void>) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<unknown>, next?: string) {
    if (running.current) return;
    running.current = true;
    const route = location.hash;
    const position = history.state?.position;
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
      if (next && location.hash === route && history.state?.position === position) location.hash = next;
    } catch { setError('No s’ha pogut completar l’acció. Torna-ho a provar.'); }
    finally { running.current = false; setBusy(false); }
  }
  return { busy, error, run };
}

export function BottleDetails({ view, memories, store, refresh }: {
  view: BottleView; memories: MemoryEntry[]; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const { busy, error, run } = useAction(refresh);
  return <section className="narrow">
    <div className="page-title"><BackLink href="#/vinoteca" /><FavoriteButton view={view} /></div>
    <div className="detail-art"><BottleTurn view={view} /></div>
    <h1>{bottleName(view)}</h1>
    {view.product.producer && <p className="producer">{view.product.producer}</p>}
    <p className="muted">{[bottleMetadata(view), view.variant.abv != null ? `${view.variant.abv} % vol.` : ''].filter(Boolean).join(' · ')}</p>
    <div className="actions">
      <a className="button primary" href={`#/ampolla/${view.bottle.id}/record/nou`}><Icon name="plus" size={18} /> Nou record</a>
      <a className="button secondary" href={`#/ampolla/${view.bottle.id}/edita`}>Edita l’ampolla</a>
    </div>
    <section className="record-section"><h2>Records</h2><MemoryList memories={memories} bottles={[view]} /></section>
    {error && <p role="alert">{error}</p>}
    {!busy && <ConfirmAction label="Elimina l’ampolla" question="Vols eliminar l’ampolla, els seus records i les publicacions vinculades?"
      onConfirm={() => void run(() => store.deleteBottle(view), '#/vinoteca')} />}
  </section>;
}

export function MemoryDetails({ memory, view, publication, store, refresh }: {
  memory: MemoryEntry; view: BottleView; publication?: Publication; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const { busy, error, run } = useAction(refresh);
  const pending = memory.pending;
  const { account } = useSession();
  return <section className="narrow memory-detail">
    <BackLink href={`#/ampolla/${view.bottle.id}`} />
    <h1>{memory.title || 'Record'}</h1>
    <p className="muted"><time dateTime={memory.date}>{displayDate(memory.date)}</time></p>
    <Photos photos={memory.photos} />
    {memory.comment && <p className="comment">{memory.comment}</p>}
    {memory.place.point ? <PlaceCard place={memory.place} />
      : <Location value={[memory.place.exact.trim(), memory.place.region.trim()].filter(Boolean).join(', ')} />}
    {memory.rating && <p className="rating"><span aria-hidden="true">★</span> {memory.rating} / 5</p>}
    <BottleLink view={view} />
    {pending && <div className="status-panel" role="status">
      <p>{pending.sharing ? 'Record desat. Publicació pendent.' : 'Record desat. Retirada pendent.'}</p>
      <button className="button secondary" disabled={busy} onClick={() => void run(() => store.finishPublication(memory.id, pending.token))}>
        Torna-ho a provar
      </button>
    </div>}
    {publication && <p className="muted">{account?.api ? 'Publicat' : 'Publicat al feed local'} · {audienceLabels[publication.sharing.audience]}</p>}
    <div className="actions">
      <a className="button primary" href={`#/record/${memory.id}/edita`}>Edita el record</a>
      {(publication || pending) && <button className="button secondary" disabled={busy}
        onClick={() => void run(() => store.withdraw(memory.id))}>{publication ? 'Retira la publicació' : 'Cancel·la la publicació'}</button>}
    </div>
    {account?.api && <SharedMemory key={memory.id} memory={memory.id} />}
    {error && <p role="alert">{error}</p>}
    {!busy && <ConfirmAction label="Elimina el record" question="Vols eliminar el record i la seva publicació, si n’hi ha?"
      onConfirm={() => void run(() => store.deleteMemory(memory.id), `#/ampolla/${view.bottle.id}`)} />}
  </section>;
}
