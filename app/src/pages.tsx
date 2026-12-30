import { lazy, Suspense, useState } from 'react';
import { exampleBottles, exampleMemories } from './examples.ts';
import { bottleMetadata, bottleName, categories, displayDate } from './model.ts';
import type { BottleView, MemoryEntry, Publication, PublicationContent } from './model.ts';
import type { CollectionStore } from './storage.ts';
import { audienceLabels } from './forms.tsx';
import { BackLink, BottleArt, BottleLink, ConfirmAction, Icon, Location, PhotoImage, Photos } from './ui.tsx';

const Cellar3D = lazy(() => import('./Cellar3D.tsx'));
export type Collection = Awaited<ReturnType<CollectionStore['snapshot']>>;

const normalize = (value: string) => value.toLocaleLowerCase('ca').normalize('NFD').replace(/\p{Diacritic}/gu, '');
const recentMemories = (memories: MemoryEntry[]) => [...memories].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

export function Cellar({ bottles, show3D, initialBottleId }: { bottles: BottleView[]; show3D: boolean; initialBottleId?: string }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [origin, setOrigin] = useState('');
  const [selected, setSelected] = useState(() => bottles.find(({ bottle }) => bottle.id === initialBottleId)?.bottle.id ?? null);
  const origins = [...new Set(bottles.flatMap(({ product }) => product.origin ? [product.origin] : []))]
    .sort((a, b) => a.localeCompare(b, 'ca'));
  const visible = bottles.filter((view) => (
    (!category || view.product.category === category) && (!origin || view.product.origin === origin) &&
    normalize([bottleName(view), view.product.producer, bottleMetadata(view)].join(' ')).includes(normalize(query.trim()))
  )).sort((a, b) => b.bottle.addedAt.localeCompare(a.bottle.addedAt) || bottleName(a).localeCompare(bottleName(b), 'ca'));

  return <section>
    <div className="page-title"><h1>Vinoteca</h1>
      <div className="segmented" aria-label="Vista de la vinoteca">
        <a href="#/vinoteca" aria-current={!show3D ? 'page' : undefined}>Llista</a>
        <a href="#/vinoteca/3d" aria-current={show3D ? 'page' : undefined}>3D</a>
      </div>
    </div>
    {show3D ? <Suspense fallback={<div className="cellar-3d"><p role="status">Carregant la vista 3D…</p></div>}>
      <Cellar3D bottles={bottles} selectedBottleId={selected} onSelect={setSelected}
        onOpenBottle={(id) => {
          history.replaceState(null, '', `#/vinoteca/3d/${id}`); // Going back returns to this bottle.
          location.hash = `#/ampolla/${id}`;
        }}
        onShowList={() => { location.hash = '#/vinoteca'; }} />
    </Suspense> : <>
      <label className="search"><Icon name="search" size={20} /><span className="sr-only">Cerca una ampolla</span>
        <input type="search" placeholder="Cerca una ampolla" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="filters fields">
        <label><span className="sr-only">Categoria</span><select value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">Totes les categories</option>
          {Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        <label><span className="sr-only">Regió d’origen</span><select value={origin} onChange={(event) => setOrigin(event.target.value)}>
          <option value="">Totes les regions</option>
          {origins.map((label) => <option key={label}>{label}</option>)}
        </select></label>
      </div>
      <ul className="bottle-list">
        {visible.map((view) => <li key={view.bottle.id}><a href={`#/ampolla/${view.bottle.id}`}>
          <span className="list-art"><BottleArt view={view} /></span>
          <span className="row-copy"><strong>{bottleName(view)}</strong>
            {view.product.producer && <span>{view.product.producer}</span>}
            <small>{bottleMetadata(view)}</small>
          </span><Icon name="arrow" size={18} />
        </a></li>)}
      </ul>
      {!visible.length && <p className="empty" role="status">{bottles.length ? 'Cap ampolla coincideix amb la cerca.' : 'Encara no tens cap ampolla.'}</p>}
      <a className="button primary list-add" href="#/escaneja"><Icon name="plus" size={18} /> Nova ampolla</a>
    </>}
  </section>;
}

function FeedCard({ view, linkBottle, example, published, memoryId, content, audience, index }: {
  view: BottleView; linkBottle: boolean; example: boolean; published: string;
  memoryId: string; content: PublicationContent; audience?: string; index: number;
}) {
  const title = content.title || bottleName(view);
  const count = example ? 1 : content.photos.length;
  const name = <><Icon name="bottle" size={15} /><span>{bottleName(view)}</span></>;
  return <article className="feed-card">
    <header className="feed-author">
      <span className="avatar" aria-hidden="true"><Icon name={example ? 'book' : 'profile'} size={17} /></span>
      <div><strong>{example ? 'Exemple fictici' : 'Tu'}</strong>
        <small>{[content.location, displayDate(content.date ?? published), audience].filter(Boolean).join(' · ')}</small></div>
    </header>
    <div className="feed-media">
      {count > 0 && <div className="feed-photos" tabIndex={count > 1 ? 0 : undefined}>
        {example ? <img src={`/example-${index + 1}.webp`} alt="" />
          : content.photos.map((photo, position) => <PhotoImage key={photo.id} photo={photo} alt={`Foto del record ${position + 1}`} />)}
      </div>}
      {count > 1 && <span className="feed-count">{count} fotos</span>}
      {linkBottle ? <a className="feed-bottle" href={`#/ampolla/${view.bottle.id}`}>{name}</a> : <span className="feed-bottle">{name}</span>}
    </div>
    <div className="feed-copy">
      <h2>{example ? title : <a href={`#/record/${memoryId}`}>{title}</a>}</h2>
      {content.comment && <p className="comment">{content.comment}</p>}
      {content.rating && <div className="rating" role="img" aria-label={`${content.rating} de 5`}>{'★'.repeat(content.rating)}<span>{'★'.repeat(5 - content.rating)}</span></div>}
    </div>
  </article>;
}

export function Home({ bottles, publications }: Pick<Collection, 'bottles' | 'publications'>) {
  const examples = exampleMemories.map((memory, index) => ({
    id: memory.id, view: exampleBottles[index], linkBottle: bottles.some(({ bottle }) => bottle.id === memory.bottleId),
    example: true, published: memory.date, memoryId: memory.id, index,
    content: { title: memory.title, comment: memory.comment, location: memory.place.region, photos: [], date: memory.date },
  }));
  const own = publications.flatMap((publication) => {
    const view = bottles.find(({ bottle }) => bottle.id === publication.bottleId);
    return view ? [{
      id: publication.id, view, linkBottle: true, example: false, published: publication.publishedAt,
      memoryId: publication.memoryId, content: publication.content, audience: audienceLabels[publication.sharing.audience], index: 0,
    }] : [];
  });
  const feed = [...examples, ...own].sort((a, b) => b.published.localeCompare(a.published) || a.id.localeCompare(b.id));
  return <section className="feed"><h1 className="sr-only">Inici</h1>
    {feed.map(({ id, ...card }) => <FeedCard key={id} {...card} />)}
  </section>;
}

export function Profile({ bottles, memories, publications }: Collection) {
  return <section className="profile">
    <h1>Perfil</h1>
    <div className="profile-header">
      <span className="avatar large-avatar" aria-hidden="true"><Icon name="profile" size={30} /></span>
      <h2>Perfil de mostra</h2>
      <dl className="counts">
        <div><dt>Ampolles</dt><dd>{bottles.length}</dd></div>
        <div><dt>Records</dt><dd>{memories.length}</dd></div>
        <div><dt>Publicacions</dt><dd>{publications.length}</dd></div>
      </dl>
    </div>
    <a className="cellar-preview" href="#/vinoteca/3d">
      <img src="/cellar.webp" alt="" />
      <span>Visita la vinoteca <Icon name="arrow" size={18} /></span>
    </a>
    <div className="profile-links">
      <a href="#/vinoteca"><Icon name="cellar" /><strong>Ampolles</strong><Icon name="arrow" size={17} /></a>
      <a href="#/perfil/records"><Icon name="book" /><strong>Records</strong><Icon name="arrow" size={17} /></a>
    </div>
  </section>;
}

export function MemoryList({ memories, bottles }: Pick<Collection, 'memories' | 'bottles'>) {
  return memories.length ? <ul className="memory-list">{recentMemories(memories).map((memory) => {
    const view = bottles.find(({ bottle }) => bottle.id === memory.bottleId);
    return <li key={memory.id}><a href={`#/record/${memory.id}`}>
      <span><strong>{memory.title || (view ? bottleName(view) : 'Record')}</strong><small>{displayDate(memory.date)}</small></span>
      <Icon name="arrow" size={17} />
    </a></li>;
  })}</ul> : <p className="empty">Encara no hi ha records.</p>;
}

function useAction(refresh: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<unknown>, next?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
      if (next) location.hash = next;
    } catch { setError('No s’ha pogut completar l’acció. Torna-ho a provar.'); }
    finally { setBusy(false); }
  }
  return { busy, error, run };
}

export function BottleDetails({ view, memories, store, refresh }: {
  view: BottleView; memories: MemoryEntry[]; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const { busy, error, run } = useAction(refresh);
  return <section className="narrow">
    <BackLink href="#/vinoteca">Vinoteca</BackLink>
    <div className="detail-art"><BottleArt view={view} /></div>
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
  return <section className="narrow memory-detail">
    <BackLink href={`#/ampolla/${view.bottle.id}`}>Fitxa de l’ampolla</BackLink>
    <h1>{memory.title || 'Record'}</h1>
    <p className="muted"><time dateTime={memory.date}>{displayDate(memory.date)}</time></p>
    <Photos photos={memory.photos} />
    {memory.comment && <p className="comment">{memory.comment}</p>}
    <Location value={[memory.place.exact.trim(), memory.place.region.trim()].filter(Boolean).join(', ')} />
    {memory.rating && <p className="rating"><span aria-hidden="true">★</span> {memory.rating} / 5</p>}
    <BottleLink view={view} />
    {pending && <div className="status-panel" role="status">
      <p>{pending.sharing ? 'Record desat. Publicació pendent.' : 'Record desat. Retirada pendent.'}</p>
      <button className="button secondary" disabled={busy} onClick={() => void run(() => store.finishPublication(memory.id, pending.token))}>
        Torna-ho a provar
      </button>
    </div>}
    {publication && <p className="muted">Publicat al feed local · {audienceLabels[publication.sharing.audience]}</p>}
    <div className="actions">
      <a className="button primary" href={`#/record/${memory.id}/edita`}>Edita el record</a>
      {(publication || pending) && <button className="button secondary" disabled={busy}
        onClick={() => void run(() => store.withdraw(memory.id))}>{publication ? 'Retira la publicació' : 'Cancel·la la publicació'}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!busy && <ConfirmAction label="Elimina el record" question="Vols eliminar el record i la seva publicació, si n’hi ha?"
      onConfirm={() => void run(() => store.deleteMemory(memory.id), `#/ampolla/${view.bottle.id}`)} />}
  </section>;
}
