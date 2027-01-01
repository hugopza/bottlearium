import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Bottle, BottleView, Category, Memory, MemoryEntry, Photo, Publication, Sharing } from './model.ts';
import { bottleName, categories, displayDate, localDate, projectMemory } from './model.ts';
import { BackLink, BottleArt, ConfirmDialog, FilePicker, Icon, PhotoImage, Photos, usePhotoUpload } from './ui.tsx';
import { PlaceField } from './place/PlaceField.tsx';
import { PlaceCard } from './place/PlaceMap.tsx';
import { BottleChoiceError, DuplicateBottleError, MissingEntryError, matchingBottles, saveMemoryAndPublication } from './storage.ts';
import type { CollectionStore, EditTarget } from './storage.ts';
import { closeDraft, openDraft } from './drafts.ts';
import type { Collection } from './pages.tsx';
import { Camera } from './Camera.tsx';
import { BottleImage } from './BottleImage.tsx';
import { finishSharedLook, holdLooks, useLook } from './looks.ts';
import { cleanPhoto } from './photos.ts';
import type { ScanKind, ScanPhotos } from './photos.ts';
import { EditScanStrip, ScanStrip } from './ScanPhotos.tsx';
import { useLabelReading } from './useLabelReading.ts';
import { useSession } from './social/context.ts';
import type { PersonRef } from './social/api.ts';
import { Tasters } from './social/Gathering.tsx';
import type { LabelDraft } from './useLabelReading.ts';
import { meaning, words } from './social/words.ts';

const defaultSharing: Sharing = { audience: 'followers', precision: 'none' };
export const audienceLabels = { followers: words.followers.title, public: 'Públic' };

function field(data: FormData, name: string) {
  return String(data.get(name) ?? '').trim();
}

type RecordDraft = { memory: Memory; sharing: Sharing; share: boolean; tasters: PersonRef[] };
/** A scan or an edit left halfway. The next one goes on from here. */
type BottleDraft = {
  id: string; photos: ScanPhotos; scanned: boolean; fields: Record<string, string>; choice?: string | null;
  look: Pick<Bottle, 'appearance' | 'backRead'>; record: Partial<RecordDraft>; label: Partial<LabelDraft>;
};
/** What the user sees of a saved bottle: its look may be read meanwhile. */
const written = ({ product, edition, variant, bottle }: BottleView) =>
  JSON.stringify([product, edition, variant, bottle.photo?.id, bottle.labels?.front?.id, bottle.labels?.back?.id]);

async function showSaved(refresh: () => Promise<void>, route: string, destination: string) {
  // The write committed. Retry only the read, then let startup reopen the store if necessary.
  try {
    await refresh().catch(() => refresh());
  } catch {
    if (location.hash === route) {
      history.replaceState(null, '', destination);
      location.reload();
    }
    return;
  }
  if (location.hash === route) location.hash = destination;
}

export function BottleForm({ existing, collection, store, refresh }: {
  existing?: BottleView; collection?: Collection; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const { account } = useSession();
  const draftKey = existing ? `bottle|${existing.bottle.id}` : 'scan';
  const [kept] = useState(() => openDraft<BottleDraft>(draftKey, existing && written(existing)));
  const [id] = useState(() => existing?.bottle.id ?? (kept.id ??= crypto.randomUUID()));
  const [photos, setPhotos] = useState<ScanPhotos>(() => kept.photos ?? (existing ? { ...existing.bottle.labels, whole: existing.bottle.photo } : {}));
  /** What was in the fields, for the first time they are shown. */
  const [fields] = useState(kept.fields);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanned, setScanned] = useState(Boolean(existing ?? kept.scanned));
  /** 'scan' asks for the three pictures; a kind takes only that one again. */
  const [camera, setCamera] = useState<'scan' | ScanKind | undefined>(scanned ? undefined : 'scan');
  const [leaving, setLeaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [draft, setDraft] = useState<BottleView>();
  const [choice, setChoice] = useState(kept.choice);
  const record = useMemoryDraft(id, kept.record ??= {});
  const { memory } = record;
  const { bottle, product, edition, variant, geometry } = existing ?? {};
  const detail = `#/ampolla/${id}`;
  const form = useRef<HTMLFormElement>(null);
  const { look, appearance, backRead } = useLook(photos, !camera, kept.photos ? kept.look : bottle);
  /** What the drawing shows: not every letter that is typed. */
  const [drawn, setDrawn] = useState(existing);
  const label = useLabelReading({
    form, photos, active: !existing && !camera, bottles: collection?.bottles ?? [], look, draft: kept.label ??= {},
    onFill: () => { const view = readBottle(readFields(form.current!)); setDraft(view); setDrawn(view); setChoice(undefined); },
  });
  useEffect(() => {
    if (!fields || !form.current) return;
    const view = readBottle(new FormData(form.current));
    setDrawn(view);
    if (collection) setDraft(view);
  }, []);
  useEffect(() => { kept.choice = choice; }, [choice]);
  useEffect(() => { if (appearance) kept.look = { appearance, backRead }; else delete kept.look; }, [appearance, backRead]);
  useEffect(() => camera ? holdLooks() : undefined, [camera]);
  const matches = draft && collection ? matchingBottles(draft, collection.bottles, label.similar) : undefined;

  function addPhoto(kind: ScanKind, photo?: Photo) {
    kept.photos = { ...kept.photos ?? photos, [kind]: photo };
    setPhotos(kept.photos);
  }

  function readFields(from: HTMLFormElement) {
    const data = new FormData(from);
    kept.fields = Object.fromEntries([...data].map(([name, value]) => [name, String(value)]));
    return data;
  }

  function finishScan() {
    kept.scanned = true;
    setScanned(true);
    setCamera(undefined);
  }

  function closeCamera() {
    if (scanned) setCamera(undefined);
    else if (Object.keys(photos).length) setLeaving(true);
    else location.hash = '#/inici';
  }

  async function chooseFile(kind: ScanKind, file: File) {
    setPreparing(true);
    setPhotoError('');
    try { addPhoto(kind, await cleanPhoto(file)); }
    catch { setPhotoError('Alguna foto no s’ha pogut obrir. Prova un altre fitxer.'); }
    finally { setPreparing(false); }
  }

  function readBottle(data: FormData): BottleView {
    const variantId = variant?.id ?? `${id}-variant`;
    const editionId = edition?.id ?? `${id}-edition`;
    const productId = product?.id ?? `${id}-product`;
    return {
      product: {
        id: productId, name: field(data, 'name'), producer: field(data, 'producer') || undefined,
        origin: field(data, 'origin') || undefined, category: (field(data, 'category') || undefined) as Category | undefined,
      },
      edition: { id: editionId, productId, name: field(data, 'edition') || undefined, vintage: field(data, 'vintage') || undefined },
      variant: {
        id: variantId, editionId, geometryId: variant?.geometryId,
        volume: field(data, 'volume') ? Number(field(data, 'volume')) : undefined,
        abv: field(data, 'abv') ? Number(field(data, 'abv')) : undefined,
      },
      bottle: { id, variantId, addedAt: bottle?.addedAt ?? new Date().toISOString(), photo: photos.whole, appearance, backRead, favorite: bottle?.favorite,
        labels: photos.front || photos.back ? { front: photos.front, back: photos.back } : undefined },
      geometry,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preparing || record.preparing || !scanned || camera) return;
    const view = readBottle(new FormData(event.currentTarget));
    if (!view.product.name) {
      const input = event.currentTarget.elements.namedItem('name') as HTMLInputElement;
      input.setCustomValidity('Introdueix el nom de l’ampolla.');
      input.reportValidity();
      return;
    }
    label.cancel();
    setBusy(true);
    setError('');
    const route = location.hash;
    try {
      if (existing) {
        await store.saveBottle(view);
        const kept = Object.values(photos).map((photo) => photo?.id);
        const gone = [bottle?.photo, bottle?.labels?.front, bottle?.labels?.back].flatMap((photo) => photo && !kept.includes(photo.id) ? [photo.id] : []);
        if (gone.length) await account?.removePhotos(id, gone);
      } else await store.saveScan(view, trimmedMemory(memory), record.share ? record.sharing : null, choice, label.similar);
    } catch (failure) {
      if (failure instanceof BottleChoiceError) {
        setChoice(undefined);
        setError('Revisa les coincidències i torna a desar.');
        await refresh().catch(() => {});
      } else {
        setError(failure instanceof DuplicateBottleError ? 'Ja tens una altra ampolla idèntica.'
          : existing ? 'No s’ha pogut desar l’ampolla. Torna-ho a provar.' : 'No s’han pogut desar l’ampolla i el record. Torna-ho a provar.');
      }
      setBusy(false);
      return;
    }
    closeDraft(draftKey);
    if (!existing) await record.invite();
    await showSaved(refresh, route, existing ? detail : `#/record/${memory.id}`);
  }

  return <>
    {camera && <Camera photos={photos} only={camera === 'scan' ? undefined : camera} onPhoto={addPhoto} onDone={finishScan} onClose={closeCamera} />}
    {leaving && <ConfirmDialog label="Surt" question="Si surts ara, es perdran les fotos que has fet."
      onConfirm={() => { closeDraft(draftKey); location.hash = '#/inici'; }} onClose={() => setLeaving(false)} />}
    {scanned && <section className="narrow" hidden={Boolean(camera)}>
      {existing ? <span onClick={() => closeDraft(draftKey)}><BackLink href={detail} /></span>
        : <a className="back-link" href="#/inici" aria-label="Torna" onClick={(event) => { event.preventDefault(); if (!busy) setLeaving(true); }}><Icon name="back" /></a>}
      <h1>{existing ? 'Edita l’ampolla' : 'Escaneja'}</h1>
      <form ref={form} className="editor" onSubmit={submit} onInvalid={(event) => {
        const details = (event.target as HTMLElement).closest('details');
        if (details) details.open = true;
      }} onChange={(event) => {
        const changed = event.target as EventTarget;
        if (!(changed instanceof HTMLInputElement || changed instanceof HTMLSelectElement) || !changed.name) return;
        label.touch(changed.name);
        const data = readFields(event.currentTarget);
        if (changed.name === 'category') setDrawn(readBottle(data));
        if (collection && ['name', 'producer', 'edition', 'vintage', 'volume', 'category', 'abv'].includes(changed.name)) {
          setDraft(readBottle(data));
          setChoice(undefined);
        }
      }}>
        <fieldset className="editor" disabled={busy}>
        {matches?.exact && <p className="status-panel" role="status"><strong>Ja la tens</strong> · {recordCount(matches.exact)}</p>}
        {matches && !matches.exact && matches.possible.length > 0 && <fieldset className="status-panel">
          <legend>Coincidències possibles</legend>
          {matches.possible.map((candidate) => <label className="checkbox" key={candidate.bottle.id}>
            <input required type="radio" name="bottleChoice" checked={choice === candidate.bottle.id}
              onChange={() => { setChoice(candidate.bottle.id); setError(''); }} />
            <span>{[candidate.product.producer, bottleName(candidate), candidate.variant.volume && `${candidate.variant.volume} ml`, recordCount(candidate)].filter(Boolean).join(' · ')}</span>
          </label>)}
          <label className="checkbox"><input required type="radio" name="bottleChoice" checked={choice === null}
            onChange={() => { setChoice(null); setError(''); }} /> Crea una ampolla nova</label>
        </fieldset>}
        <div className="scan-panel">
          {(photos.front ?? photos.whole) && <div className="scan-drawing"><BottleImage view={preview()} /></div>}
          {existing ? <EditScanStrip photos={photos} disabled={busy || preparing} onCamera={setCamera} onRemove={(kind) => addPhoto(kind)}
            onFile={(kind, file) => void chooseFile(kind, file)} /> : <ScanStrip photos={photos} disabled={busy} onSelect={setCamera} />}
          {!existing && <p role="status">{label.message}</p>}
          {preparing && <p role="status">Preparant les fotos…</p>}
          {photoError && <p role="alert">{photoError}</p>}
        </div>
        {!existing && <h2>Ampolla</h2>}
        <label><span>Nom{mark('name')}</span> <input required name="name" defaultValue={fields?.name ?? product?.name} maxLength={100}
          onChange={(event) => event.currentTarget.setCustomValidity('')} /></label>
        {suggestions('name', 'Nom')}
        <label><span>Marca{mark('producer')}</span> <input name="producer" defaultValue={fields?.producer ?? product?.producer} maxLength={100} /></label>
        {suggestions('producer', 'Marca')}
        <details className="editor-details" open={existing || (fields && ['category', 'origin', 'edition', 'vintage', 'volume', 'abv'].some((name) => fields[name])) ? true : undefined}>
          <summary>Més dades de l’ampolla</summary>
          <div className="fields">
            <label><span>Categoria{mark('category')}</span> <select name="category" defaultValue={fields?.category ?? product?.category ?? ''}>
              <option value="">Sense especificar</option>
              {Object.entries(categories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </select></label>
            <label><span>Regió d’origen{mark('origin')}</span> <input name="origin" defaultValue={fields?.origin ?? product?.origin} maxLength={100} /></label>
          </div>
          <div className="fields">
            <label>Edició <input name="edition" defaultValue={fields?.edition ?? edition?.name} maxLength={80} /></label>
            <label><span>Anyada{mark('vintage')}</span> <input name="vintage" type="number" min="1" max="9999" defaultValue={fields?.vintage ?? edition?.vintage} /></label>
          </div>
          <div className="fields">
            <label><span>Volum (ml){mark('volume')}</span> <input name="volume" type="number" min="1" step="1" defaultValue={fields?.volume ?? variant?.volume} /></label>
            <label><span>Graduació (% vol.){mark('abv')}</span> <input name="abv" type="number" min="0" max="100" step="0.1" defaultValue={fields?.abv ?? variant?.abv} /></label>
          </div>
        </details>
        {!existing && <><h2>Record</h2><MemoryFields record={record}
          bottleLabel={matches?.exact ? bottleName(matches.exact) : draft?.product.name ? bottleName(draft) : 'Record'} busy={busy} compact /></>}
        {error && <p role="alert">{error}</p>}
        <button className="button primary wide" disabled={busy || preparing || record.preparing}>
          {existing ? 'Desa l’ampolla' : record.share ? 'Desa i comparteix' : 'Desa'}
        </button>
        </fieldset>
      </form>
    </section>}
  </>;

  function preview(): BottleView {
    const ids = { variantId: `${id}-variant`, editionId: `${id}-edition`, productId: `${id}-product` };
    const view = drawn ?? { bottle: { id, variantId: ids.variantId, addedAt: '' }, product: { id: ids.productId, name: '' },
      edition: { id: ids.editionId, productId: ids.productId }, variant: { id: ids.variantId, editionId: ids.editionId } };
    return { ...view, bottle: { ...view.bottle, photo: photos.whole, labels: { front: photos.front }, appearance } };
  }

  function suggestions(target: 'name' | 'producer', title: string) {
    const texts = label.suggestions(target);
    if (!texts.length) return null;
    return <div className="label-options" role="group" aria-label={title}>
      {texts.map(text => <button key={text} type="button" aria-label={`${title} · ${text}`}
        onClick={(event) => label.choose(target, text, event.detail === 0)}><span>{text}</span></button>)}
    </div>;
  }

  function mark(name: string) {
    return label.review.has(name) && <em className="review"> Revisa-ho</em>;
  }

  function recordCount(view: BottleView) {
    const count = collection?.memories.filter(({ bottleId }) => bottleId === view.bottle.id).length ?? 0;
    return count === 1 ? '1 record' : `${count} records`;
  }
}

function useMemoryDraft(bottleId: string, kept: Partial<RecordDraft>, existing?: MemoryEntry, publication?: Publication) {
  const { account, notify } = useSession();
  const [memory, setMemory] = useState<Memory>(() => kept.memory ?? existing ?? {
    id: crypto.randomUUID(), bottleId, title: '', comment: '', date: localDate(),
    place: { region: '', exact: '' }, photos: [],
  });
  const savedSharing = existing?.pending ? existing.pending.sharing : publication?.sharing;
  const [sharing, setSharing] = useState(kept.sharing ?? savedSharing ?? defaultSharing);
  const [share, setShare] = useState(kept.share ?? Boolean(savedSharing));
  const [tasters, setTasters] = useState(kept.tasters ?? []);
  // Only what the user changes: an untouched form starts afresh.
  const [first] = useState({ memory, sharing, share, tasters });
  useEffect(() => {
    if (memory !== first.memory || sharing !== first.sharing || share !== first.share || tasters !== first.tasters) {
      Object.assign(kept, { memory, sharing, share, tasters });
    }
  }, [memory, sharing, share, tasters]);
  const photoUpload = usePhotoUpload((additional) =>
    setMemory((value) => ({ ...value, photos: [...value.photos, ...additional] })));
  // Invitations are sent only after the memory is safely stored. They never travel with a copy of the memory.
  async function invite() {
    if (!account?.api || !tasters.length) return;
    const synced = await finishSharedLook(account.store, memory.id).then(() => account.sync!(memory.id)).catch(() => false);
    let failed = !synced;
    if (synced) for (const person of tasters) {
      try { await account.api.inviteTaster!(memory.id, person.id, crypto.randomUUID()); }
      catch { failed = true; }
    }
    if (failed) notify('Record desat. No s’han pogut enviar totes les invitacions.');
  }
  return { memory, setMemory, sharing, setSharing, share, setShare, tasters, setTasters, editing: Boolean(existing), invite, ...photoUpload };
}

function trimmedMemory(memory: Memory) {
  return { ...memory, title: memory.title.trim(), comment: memory.comment.trim() };
}

export function MemoryForm({ view, existing, publication, store, refresh }: {
  view: BottleView; existing?: MemoryEntry; publication?: Publication; store: CollectionStore; refresh: () => Promise<void>;
}) {
  const { account } = useSession();
  const draftKey = existing ? `record|${existing.id}` : `new-record|${view.bottle.id}`;
  const [kept] = useState(() => openDraft<RecordDraft>(draftKey, existing && JSON.stringify([existing, publication?.sharing])));
  const record = useMemoryDraft(view.bottle.id, kept, existing, publication);
  const { memory, preparing, share, sharing } = record;
  const [editing] = useState<EditTarget | undefined>(() => {
    if (!existing) return;
    if (publication) return 'publication';
    return existing.pending?.sharing ? 'pending' : 'memory';
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preparing) return;
    setBusy(true);
    setError('');
    const route = location.hash;
    try {
      const gone = existing?.photos.flatMap(({ id }) => memory.photos.some((photo) => photo.id === id) ? [] : [id]) ?? [];
      if (gone.length) await account?.removePhotos(memory.id, gone);
      await saveMemoryAndPublication(store, trimmedMemory(memory), share ? sharing : null, undefined, editing);
    } catch (failure) {
      setError(failure instanceof MissingEntryError ? failure.message : 'No s’ha pogut desar el record. Torna-ho a provar.');
      setBusy(false);
      return;
    }
    closeDraft(draftKey);
    await record.invite();
    await showSaved(refresh, route, `#/record/${memory.id}`);
  }

  return <section className="narrow">
    {/* Going back from what is already saved leaves it as it was. A new one is kept. */}
    <span onClick={existing && (() => closeDraft(draftKey))}><BackLink href={existing ? `#/record/${existing.id}` : `#/ampolla/${view.bottle.id}`} /></span>
    <h1>{existing ? 'Edita el record' : 'Nou record'}</h1>
    <div className="form-bottle"><span className="mini-bottle"><BottleArt view={view} /></span><strong>{bottleName(view)}</strong></div>
    <form className="editor" onSubmit={submit}>
      <fieldset className="editor" disabled={busy}>
        <MemoryFields record={record} bottleLabel={bottleName(view)} busy={busy} />
        {error && <p role="alert">{error}</p>}
        <button className="button primary wide" disabled={busy || preparing}>{share ? 'Desa i comparteix' : 'Desa el record'}</button>
      </fieldset>
    </form>
  </section>;
}

function MemoryFields({ record, bottleLabel, busy, compact }: {
  record: ReturnType<typeof useMemoryDraft>; bottleLabel: string; busy: boolean; compact?: boolean;
}) {
  const { account } = useSession();
  const { memory, setMemory, sharing, setSharing, share, setShare, preparing, photoError, upload } = record;
  const preview = projectMemory(memory, sharing.precision);
  const photos = <fieldset disabled={busy}>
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
  </fieldset>;
  const details = <>
    <div className="fields">
      <label>Data <input type="date" required max="9999-12-31" value={memory.date}
        onChange={(event) => setMemory({ ...memory, date: event.target.value })} /></label>
      <label>Valoració (opcional) <select value={memory.rating ?? ''}
        onChange={(event) => setMemory({ ...memory, rating: Number(event.target.value) || undefined })}>
        <option value="">Sense valoració</option>
        {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} / 5</option>)}
      </select></label>
    </div>
    <PlaceField place={memory.place} onChange={(place) => setMemory((now) => ({ ...now, place }))} />
  </>;

  return <>
    {!compact && photos}
    <label>Títol del record (opcional) <input value={memory.title} maxLength={120}
      onChange={(event) => setMemory({ ...memory, title: event.target.value })} /></label>
    <label>Comentari <textarea rows={3} value={memory.comment} maxLength={2000}
      onChange={(event) => setMemory({ ...memory, comment: event.target.value })} /></label>
    {compact ? <details className="editor-details"><summary>Data, lloc, valoració i fotos</summary>
      {details}{photos}
    </details> : details}
    {account?.api && <Tasters memory={record.editing ? memory.id : undefined} selected={record.tasters} onChange={record.setTasters} />}
    <fieldset className="sharing">
      <legend><label className="switch"><input type="checkbox" role="switch" checked={share} onChange={(event) => setShare(event.target.checked)} /> Compartir al feed</label></legend>
      {share && <>
        {!account?.api && <p className="muted">La publicació només es veurà en aquest navegador.</p>}
        <div className="fields">
          <label>Audiència <select value={sharing.audience}
            onChange={(event) => setSharing({ ...sharing, audience: event.target.value as Sharing['audience'] })}>
            {Object.entries(audienceLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>{sharing.audience === 'followers' && <small>{meaning.followers()}</small>}</label>
          <label>Precisió del lloc <select value={sharing.precision}
            onChange={(event) => setSharing({ ...sharing, precision: event.target.value as Sharing['precision'] })}>
            <option value="none">Cap</option><option value="region">Població</option><option value="exact">Exacte</option>
          </select></label>
        </div>
        <div className="share-preview">
          <h2>Previsualització</h2>
          <small>{audienceLabels[sharing.audience]}{preview.date ? ` · ${displayDate(preview.date)}` : ''}</small>
          <strong>{preview.title.trim() || bottleLabel}</strong>
          <Photos photos={preview.photos} />
          {preview.comment && <p className="comment">{preview.comment}</p>}
          <PlaceCard place={preview.where} />
          {preview.rating && <span>{preview.rating} / 5</span>}
        </div>
      </>}
    </fieldset>
  </>;
}
