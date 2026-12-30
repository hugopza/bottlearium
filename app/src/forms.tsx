import { useState } from 'react';
import type { FormEvent } from 'react';
import type { BottleView, Category, Memory, MemoryEntry, Photo, Publication, Sharing } from './model.ts';
import { bottleName, categories, displayDate, localDate, projectMemory } from './model.ts';
import { BackLink, BottleArt, FilePicker, Icon, Location, PhotoImage, Photos, usePhotoUpload } from './ui.tsx';
import type { CollectionStore } from './storage.ts';
import { saveMemoryAndPublication } from './storage.ts';

const defaultSharing: Sharing = { audience: 'followers', precision: 'none' };
export const audienceLabels = { followers: 'Seguidors', public: 'Públic' };

function field(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim();
}

export function BottleForm({ existing, store, refresh }: {
  existing?: BottleView; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const [id] = useState(() => existing?.bottle.id ?? crypto.randomUUID());
  const [photo, setPhoto] = useState<Photo | undefined>(existing?.bottle.photo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { upload, preparing, photoError } = usePhotoUpload(([first]) => setPhoto(first));
  const { bottle, product, edition, variant, geometry } = existing ?? {};
  const detail = `#/ampolla/${id}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preparing) return;
    const data = new FormData(event.currentTarget);
    const name = field(data, 'name');
    const nameInput = event.currentTarget.elements.namedItem('name') as HTMLInputElement;
    if (!name) {
      nameInput.setCustomValidity('Introdueix el nom de l’ampolla.');
      nameInput.reportValidity();
      return;
    }
    const variantId = variant?.id ?? `${id}-variant`;
    const editionId = edition?.id ?? `${id}-edition`;
    const productId = product?.id ?? `${id}-product`;
    setBusy(true);
    setError('');
    try {
      await store.saveBottle({
        product: {
          id: productId, name, producer: field(data, 'producer') || undefined,
          origin: field(data, 'origin') || undefined, category: (field(data, 'category') || undefined) as Category | undefined,
        },
        edition: { id: editionId, productId, name: field(data, 'edition') || undefined, vintage: field(data, 'vintage') || undefined },
        variant: {
          id: variantId, editionId, geometryId: variant?.geometryId,
          volume: field(data, 'volume') ? Number(field(data, 'volume')) : undefined,
          abv: field(data, 'abv') ? Number(field(data, 'abv')) : undefined,
        },
        bottle: { id, variantId, addedAt: bottle?.addedAt ?? new Date().toISOString(), photo },
        geometry,
      });
      await refresh();
      location.hash = detail;
    } catch {
      setError('No s’ha pogut desar l’ampolla. Torna-ho a provar.');
    } finally { setBusy(false); }
  }

  return <section className="narrow">
    {existing && <BackLink href={detail}>Fitxa de l’ampolla</BackLink>}
    <h1>{existing ? 'Edita l’ampolla' : 'Escaneja'}</h1>
    <div className="scan-panel">
      {photo ? <PhotoImage photo={photo} alt="Foto frontal de l’ampolla" /> : <div className="scan-frame"><Icon name="bottle" size={76} /></div>}
      <div className="actions">
        <FilePicker onFiles={upload} camera disabled={busy || preparing}><Icon name="camera" size={18} /> Càmera</FilePicker>
        <FilePicker onFiles={upload} disabled={busy || preparing}><Icon name="image" size={18} /> Galeria</FilePicker>
        {photo && <button className="button secondary" type="button" disabled={busy || preparing} onClick={() => setPhoto(undefined)}>Treu la foto</button>}
      </div>
      {preparing && <p role="status">Preparant les fotos…</p>}
      {photoError && <p role="alert">{photoError}</p>}
      {!existing && <p className="muted">Identificació manual de l’ampolla.</p>}
    </div>
    <form className="editor" onSubmit={submit}>
      {!existing && <h2>Nova ampolla</h2>}
      <label>Nom <input required name="name" defaultValue={product?.name} maxLength={100}
        onChange={(event) => event.currentTarget.setCustomValidity('')} /></label>
      <label>Marca <input name="producer" defaultValue={product?.producer} maxLength={100} /></label>
      <div className="fields">
        <label>Categoria <select name="category" defaultValue={product?.category ?? ''}>
          <option value="">Sense especificar</option>
          {Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        <label>Regió d’origen <input name="origin" defaultValue={product?.origin} maxLength={100} /></label>
      </div>
      <div className="fields">
        <label>Edició <input name="edition" defaultValue={edition?.name} maxLength={80} /></label>
        <label>Anyada <input name="vintage" type="number" min="1" max="9999" defaultValue={edition?.vintage} /></label>
      </div>
      <div className="fields">
        <label>Volum (ml) <input name="volume" type="number" min="1" step="1" defaultValue={variant?.volume} /></label>
        <label>Graduació (% vol.) <input name="abv" type="number" min="0" max="100" step="0.1" defaultValue={variant?.abv} /></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <button className="button primary wide" disabled={busy || preparing}>Desa l’ampolla</button>
    </form>
  </section>;
}

export function MemoryForm({ view, existing, publication, store, refresh }: {
  view: BottleView; existing?: MemoryEntry; publication?: Publication; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const [memory, setMemory] = useState<Memory>(() => existing ?? {
    id: crypto.randomUUID(), bottleId: view.bottle.id, title: '', comment: '', date: localDate(),
    place: { region: '', exact: '' }, photos: view.bottle.photo ? [view.bottle.photo] : [],
  });
  const savedSharing = existing?.pending ? existing.pending.sharing : publication?.sharing;
  const [sharing, setSharing] = useState(savedSharing ?? defaultSharing);
  const [share, setShare] = useState(Boolean(savedSharing));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { preparing, photoError, upload } = usePhotoUpload((photos) =>
    setMemory((value) => ({ ...value, photos: [...value.photos, ...photos] })));
  const preview = projectMemory(memory, sharing.precision);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preparing) return;
    setBusy(true);
    setError('');
    try {
      const cleanMemory: Memory = { ...memory, title: memory.title.trim(), comment: memory.comment.trim() };
      await saveMemoryAndPublication(store, cleanMemory, share ? sharing : null);
      await refresh();
      location.hash = `#/record/${memory.id}`;
    } catch {
      setError('No s’ha pogut desar el record. Torna-ho a provar.');
    } finally { setBusy(false); }
  }

  return <section className="narrow">
    <BackLink href={existing ? `#/record/${existing.id}` : `#/ampolla/${view.bottle.id}`}>
      {existing ? 'Record' : 'Fitxa de l’ampolla'}
    </BackLink>
    <h1>{existing ? 'Edita el record' : 'Nou record'}</h1>
    <div className="form-bottle"><span className="mini-bottle"><BottleArt view={view} /></span><strong>{bottleName(view)}</strong></div>
    <form className="editor" onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>Fotos</legend>
        <div className="photo-edit">
          {memory.photos.map((photo, index) => <div key={photo.id}>
            <PhotoImage photo={photo} alt={`Foto del record ${index + 1}`} />
            <button type="button" className="icon-button" aria-label={`Treu la foto ${index + 1}`}
              onClick={() => setMemory({ ...memory, photos: memory.photos.filter((item) => item.id !== photo.id) })}>
              <Icon name="close" size={17} />
            </button>
          </div>)}
        </div>
        <FilePicker multiple onFiles={upload} disabled={preparing}><Icon name="plus" size={18} /> Afegeix fotos</FilePicker>
        {preparing && <p role="status">Preparant les fotos…</p>}
        {photoError && <p role="alert">{photoError}</p>}
      </fieldset>
      <label>Títol del record (opcional) <input value={memory.title} maxLength={120}
        onChange={(event) => setMemory({ ...memory, title: event.target.value })} /></label>
      <label>Comentari <textarea rows={3} value={memory.comment} maxLength={2000}
        onChange={(event) => setMemory({ ...memory, comment: event.target.value })} /></label>
      <div className="fields">
        <label>Data <input type="date" required value={memory.date}
          onChange={(event) => setMemory({ ...memory, date: event.target.value })} /></label>
        <label>Valoració (opcional) <select value={memory.rating ?? ''}
          onChange={(event) => setMemory({ ...memory, rating: Number(event.target.value) || undefined })}>
          <option value="">Sense valoració</option>
          {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} / 5</option>)}
        </select></label>
      </div>
      <fieldset>
        <legend>Ubicació (opcional)</legend>
        <div className="fields">
          <label>Regió <input maxLength={100} value={memory.place.region}
            onChange={(event) => setMemory({ ...memory, place: { ...memory.place, region: event.target.value } })} /></label>
          <label>Lloc exacte <input maxLength={160} value={memory.place.exact}
            onChange={(event) => setMemory({ ...memory, place: { ...memory.place, exact: event.target.value } })} /></label>
        </div>
      </fieldset>
      <fieldset className="sharing">
        <legend><label className="checkbox"><input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} /> Compartir al feed</label></legend>
        {share && <>
          <p className="muted">La publicació només es veurà en aquest navegador.</p>
          <div className="fields">
            <label>Audiència <select value={sharing.audience}
              onChange={(event) => setSharing({ ...sharing, audience: event.target.value as Sharing['audience'] })}>
              <option value="followers">Seguidors</option><option value="public">Públic</option>
            </select></label>
            <label>Precisió del lloc <select value={sharing.precision}
              onChange={(event) => setSharing({ ...sharing, precision: event.target.value as Sharing['precision'] })}>
              <option value="none">Cap</option><option value="region">Regió</option><option value="exact">Exacte</option>
            </select></label>
          </div>
          <div className="share-preview">
            <h2>Previsualització</h2>
            <small>{audienceLabels[sharing.audience]}{preview.date ? ` · ${displayDate(preview.date)}` : ''}</small>
            <strong>{preview.title.trim() || bottleName(view)}</strong>
            <Photos photos={preview.photos} />
            {preview.comment && <p className="comment">{preview.comment}</p>}
            <Location value={preview.location} />
            {preview.rating && <span>{preview.rating} / 5</span>}
          </div>
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <button className="button primary wide" disabled={busy || preparing}>{share ? 'Desa i comparteix' : 'Desa el record'}</button>
    </form>
  </section>;
}
