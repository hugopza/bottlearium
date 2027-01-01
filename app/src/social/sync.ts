import { Connection } from '../database.ts';
import { bottleMatch } from '../model.ts';
import type { Appearance, Bottle, BottleView, GeometryFamily, Memory, Photo, Place, Sharing } from '../model.ts';
import { samePoint } from '../place/place.ts';
import { backSource, DuplicateBottleError, openCollection, samePictures, saveMemoryAndPublication, withBack } from '../storage.ts';
import { cleanAppearance, isId, labelSides, pointOf, ServerError } from './supabase.ts';
import type { OwnBottle, OwnMemory, PhotoKind, PhotoRow, Server } from './supabase.ts';

// Each person has a collection of their own on this device, and so has nobody. What is written without anybody signed in stays in
// the latter until somebody brings it to their account (bringTo). The others are kept the same as the account's, with three rules:
//
// 1. Texts. Whatever the person changes is noted, by parts, with the revision of the server it was based on. The server refuses
//    a save based on an old one; then it is read again and merged: each part comes from who changed it, and from the last to sync
//    if both did. Except sharing, where the more private stays. What is deleted stays deleted; but a bottle with a memory that the
//    one deleting it had not seen comes back with it.
// 2. Photos are only ever added, one by one. That one is not here never means that it was removed: that is only removePhotos.
//    When two devices gave the same bottle different photos, each keeps its own, and new devices get the latest.
// 3. Every call names the person, so it does nothing if somebody else has signed in meanwhile.

type Own = Server['own'];
type Kind = 'bottle' | 'memory';
type Item = OwnBottle | OwnMemory;
type Part = 'text' | 'look' | 'sharing';
/** What is known of an item, or of the favourites. `dirty` names a change yet to be uploaded; `sent`, the last one that was. */
type Entry = { id: string; revision: number; dirty?: string; sent?: string; parts?: Part[]; removed?: boolean };
type State = {
  bottles: Map<string, BottleView>; memories: Map<string, Memory>; sharing: Map<string, Sharing | null>;
  favorites: string[]; aliases: Map<string, string>;
};
/** The parts of each item, as text to compare. */
type Marks = Map<string, Partial<Record<Part, string>> & { photos?: string[] }>;

export type SyncResult = {
  /** Something changed on this device: read it again. */
  changed: boolean;
  /** Ids of bottles, memories and photos the server did not accept. They stay here, are tried again and count as pending. */
  failed: string[];
};

/** What became of an item brought to the collection `base`. `mark`: how both were the last time that they were the same, if ever. */
type Copy = { base: string; id: string; copy: string; mark?: string; done: boolean };

/** With each memory that is read goes its sharing by then, as nothing visible, so that a form that was open gives it back on saving. */
const opened = Symbol('sharing');
const sameSharing = (a?: Sharing | null, b?: Sharing | null) => a?.audience === b?.audience && a?.precision === b?.precision;
const favoritesId = 'favorites';
const catalog = ['geometries', 'products', 'editions', 'variants', 'bottles'];
const slots = ['whole', 'front', 'back'] as const;

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}
const transact = <T>(database: Connection, stores: string[], work: (store: (name: string) => IDBObjectStore) => T | Promise<T>) =>
  database.transact(stores, 'readwrite', (transaction) => work((name) => transaction.objectStore(name)));
/** One at a time, also among tabs. */
function lock(name: string) {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    if (navigator.locks) return navigator.locks.request(name, work) as Promise<T>;
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
}

const photosOf = (bottle?: Bottle): Record<(typeof slots)[number], Photo | undefined> =>
  ({ whole: bottle?.photo, front: bottle?.labels?.front, back: bottle?.labels?.back });
function withPhotos(bottle: Bottle, { whole, front, back }: ReturnType<typeof photosOf>): Bottle {
  return { ...bottle, photo: whole, labels: front || back ? { front, back } : undefined };
}
const photoRow = (item_id: string, id: string, kind: PhotoKind, position = 0, removed = false): PhotoRow => ({ item_id, id, kind, position, removed });

function bottleRow({ bottle, product, edition, variant, geometry }: BottleView): OwnBottle {
  return {
    id: bottle.id, name: product.name, producer: product.producer || null, edition: edition.name || null, vintage: edition.vintage || null,
    volume: variant.volume === undefined ? null : Math.round(variant.volume), abv: variant.abv ?? null, category: product.category ?? null,
    origin: product.origin || null, shape: geometry?.shape ?? null, added_on: bottle.addedAt.slice(0, 10),
    appearance: (bottle.appearance && cleanAppearance(bottle.appearance)) ?? null, revision: null, change: null,
  };
}
function memoryRow(memory: Memory, sharing: Sharing | null): OwnMemory {
  return {
    id: memory.id, bottle_id: memory.bottleId, title: memory.title, comment: memory.comment, date: memory.date, region: memory.place.region,
    exact: memory.place.exact, lat: memory.place.point?.lat ?? null, lon: memory.place.point?.lon ?? null, rating: memory.rating ?? null, audience: sharing?.audience ?? null, precision: sharing?.precision ?? null,
    revision: null, change: null,
  };
}
/** The picture of the map never travels: the one that is here stays while the point is the same. */
function withPicture(place: Place, current?: Place): Place {
  const picture = place.picture ?? (samePoint(place.point, current?.point) ? current?.picture : undefined);
  return picture ? { ...place, picture } : place;
}
/** The text of the server over what is here. The images stay as they are. */
function bottleView(row: OwnBottle, current?: BottleView): BottleView {
  const productId = current?.product.id ?? `${row.id}-product`, editionId = current?.edition.id ?? `${row.id}-edition`;
  const variantId = current?.variant.id ?? `${row.id}-variant`;
  const geometry: GeometryFamily | undefined = !row.shape ? undefined
    : current?.geometry?.shape === row.shape ? current.geometry : { id: `family-${row.shape}`, shape: row.shape };
  const { label: _, backLabel: __, ...look } = row.appearance ?? {};
  const labels = labelSides.map((side) => {
    const place = row.appearance?.[side], label = current?.bottle.appearance?.[side];
    return place && label?.id === place.id ? { [side]: { ...place, blob: label.blob } } : {};
  });
  // The foil is only here: it goes on while the rest of the top is the same.
  const had = current?.bottle.appearance, top = had?.neck && cleanAppearance(had), neck = top && top.capsule === look.capsule && top.capsuleFrom === look.capsuleFrom ? { neck: had!.neck } : {};
  return {
    product: { id: productId, name: row.name, producer: row.producer ?? undefined, category: row.category ?? undefined, origin: row.origin ?? undefined },
    edition: { id: editionId, productId, name: row.edition ?? undefined, vintage: row.vintage ?? undefined },
    variant: { id: variantId, editionId, geometryId: geometry?.id, volume: row.volume ?? undefined, abv: row.abv ?? undefined },
    bottle: { addedAt: `${row.added_on}T12:00:00.000Z`, ...current?.bottle, id: row.id, variantId,
      appearance: row.appearance ? Object.assign(look, neck, ...labels) as Appearance : undefined,
      labelComing: row.appearance?.label && !('label' in labels[0]) ? true : undefined },
    geometry,
  };
}

function morePrivate(a: Pick<OwnMemory, 'audience' | 'precision'>, b: typeof a): typeof a {
  if (!a.audience || !b.audience) return { audience: null, precision: null };
  const precisions = ['none', 'region', 'exact'] as const;
  return {
    audience: a.audience === 'followers' ? a.audience : b.audience,
    precision: precisions[Math.min(precisions.indexOf(a.precision!), precisions.indexOf(b.precision!))],
  };
}
/** What to save, of what is here and what is there. */
function merge<T extends Item>(mine: T, there: T | undefined, { revision, parts }: Entry): T {
  if (!there) return mine;
  const own = (part: Part) => !parts || parts.includes(part);
  const text = own('text') ? mine : there;
  if ('bottle_id' in mine && 'bottle_id' in there) {
    const { audience, precision } = !own('sharing') ? there : (there.shared_revision ?? 0) > revision ? morePrivate(mine, there) : mine;
    return { ...text, audience, precision };
  }
  const merged = { ...text, appearance: (own('look') ? mine as OwnBottle : there as OwnBottle).appearance };
  // The same bottle, added on both: each completes the other.
  return revision ? merged : Object.fromEntries(Object.entries(merged).map(([key, value]) => [key, value ?? there[key as keyof T]])) as T;
}

/** The collection of one person on this device, or of nobody. Use only its `store`: that is how changes are noticed. */
export async function openBase(person: string | null, name = person ? `bottlearium-${person}` : 'bottlearium') {
  const store = await openCollection(name, !person);
  /** Told of each change that the person makes. */
  const listeners = new Set<() => void>();
  const tell = () => { for (const listener of listeners) listener(); };
  const raw = {
    snapshot: store.snapshot.bind(store), saveBottle: store.saveBottle.bind(store), setAppearance: store.setAppearance.bind(store), setBackLabel: store.setBackLabel.bind(store),
    setFavorites: store.setFavorites.bind(store), saveScan: store.saveScan.bind(store), saveMemory: store.saveMemory.bind(store),
    finishPublication: store.finishPublication.bind(store), withdraw: store.withdraw.bind(store),
    deleteMemory: store.deleteMemory.bind(store), deleteBottle: store.deleteBottle.bind(store),
  };
  const collection = new Connection(await request(indexedDB.open(name)));
  const opening = indexedDB.open(`${name}-sync`, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('entries', { keyPath: 'id' });
    // Photos to tell the server about besides those here: removed, or an original of a bottle that was replaced.
    opening.result.createObjectStore('photos', { keyPath: ['item_id', 'id'] });
    opening.result.createObjectStore('notes', { keyPath: 'id' });
    opening.result.createObjectStore('copies', { keyPath: ['base', 'id'] });
  };
  const journal = new Connection(await request(opening));
  /** Around each local change, so that what is read and what is written belong together. */
  const exclusive = lock(`${name}-write`), alone = lock(`${name}-sync`);

  const write = <T>(kind: string, work: (items: IDBObjectStore) => T | Promise<T>) => transact(journal, [kind], (at) => work(at(kind)));
  const putEntry = (entry: Entry) => write('entries', (items) => { items.put(entry); });
  const dropEntry = (id: string) => write('entries', (items) => { items.delete(id); });
  const readEntries = async () => new Map((await write('entries', (items) => request<Entry[]>(items.getAll()))).map((entry) => [entry.id, entry]));

  const notedPhotos = () => write('photos', (items) => request<PhotoRow[]>(items.getAll()));

  async function readState(): Promise<State> {
    const { bottles, memories, publications, aliases } = await raw.snapshot();
    const shared = new Map(publications.map(({ memoryId, sharing }) => [memoryId, sharing]));
    return {
      aliases, bottles: new Map(bottles.map((view) => [view.bottle.id, view])),
      memories: new Map(memories.map(({ pending: _, ...memory }) => [memory.id, { ...memory, bottleId: aliases.get(memory.bottleId) ?? memory.bottleId }])),
      sharing: new Map(memories.map(({ id, pending }) => [id, pending ? pending.sharing : shared.get(id) ?? null])),
      favorites: bottles.filter(({ bottle }) => bottle.favorite !== undefined).sort((a, b) => a.bottle.favorite! - b.bottle.favorite!).map(({ bottle }) => bottle.id),
    };
  }
  function marksOf({ bottles, memories, sharing, favorites }: State): Marks {
    const marks: Marks = new Map([[favoritesId, { text: favorites.join() }]]);
    for (const [id, view] of bottles) {
      const { appearance, ...text } = bottleRow(view);
      const photos = [...Object.values(photosOf(view.bottle)), ...labelSides.map((side) => view.bottle.appearance?.[side])].flatMap((photo) => photo?.id ?? []);
      marks.set(id, { text: JSON.stringify(text), look: JSON.stringify(appearance), photos });
    }
    for (const [id, memory] of memories) {
      marks.set(id, { text: JSON.stringify(memoryRow(memory, null)), sharing: JSON.stringify(sharing.get(id)), photos: memory.photos.map((photo) => photo.id) });
    }
    return marks;
  }

  /** Notes what changed since those marks. */
  async function noteChanges(before: Marks) {
    const after = marksOf(await readState());
    await transact(journal, ['entries', 'notes'], async (at) => {
      const entries = at('entries');
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        const was = before.get(id), is = after.get(id);
        const parts = (['text', 'look', 'sharing'] as const).filter((part) => was?.[part] !== is?.[part]);
        if (!parts.length) continue;
        const entry = await request<Entry | undefined>(entries.get(id)) ?? { id, revision: 0 };
        entries.put(!is ? { ...entry, removed: true } : {
          ...entry, removed: undefined, dirty: crypto.randomUUID(), parts: was ? [...new Set([...entry.dirty ? entry.parts ?? [] : [], ...parts])] : undefined,
        } satisfies Entry);
      }
      const had = new Set([...before.values()].flatMap(({ photos }) => photos ?? []));
      const added = [...after.values()].flatMap(({ photos }) => photos ?? []).filter((id) => !had.has(id));
      const unsent = await request<{ ids: string[] } | undefined>(at('notes').get('unsent'));
      at('notes').put({ id: 'unsent', ids: [...new Set([...unsent?.ids ?? [], ...added])] });
      at('notes').delete('changing');
    });
  }
  /** If the app closed in the middle of a change, it is noted now. */
  async function recover() {
    const note = await write('notes', (notes) => request<{ before: Marks } | undefined>(notes.get('changing')));
    if (note) await noteChanges(note.before);
  }
  /** A change made by the person. */
  const change = <T>(work: (state: State) => Promise<T>) => exclusive(async () => {
    await recover();
    const state = await readState(), before = marksOf(state);
    await write('notes', (notes) => { notes.put({ id: 'changing', before }); });
    try { return await work(state); } finally { await noteChanges(before); tell(); }
  });
  /** The bottle that took its place, for a form that was open meanwhile. */
  const current = (view: BottleView, { aliases }: State) => ({ ...view, bottle: { ...view.bottle, id: aliases.get(view.bottle.id) ?? view.bottle.id } });
  const notePhotos = (rows: PhotoRow[]) => rows.length ? write('photos', (items) => { for (const row of rows) items.put(row); }) : undefined;

  // Saving something without a photo it has does not remove it: it may have arrived while the form was open.
  store.saveBottle = (changed) => change(async (state) => {
    const view = current(changed, state), { id } = view.bottle, had = photosOf(state.bottles.get(id)?.bottle), given = photosOf(view.bottle);
    await notePhotos(slots.flatMap((kind) => had[kind] && given[kind] && had[kind].id !== given[kind].id ? [photoRow(id, had[kind].id, kind)] : []));
    await raw.saveBottle({ ...view, bottle: withPhotos(view.bottle, { whole: given.whole ?? had.whole, front: given.front ?? had.front, back: given.back ?? had.back }) });
  });
  store.snapshot = async () => {
    const collection = await raw.snapshot(), shared = new Map(collection.publications.map(({ memoryId, sharing }) => [memoryId, sharing]));
    return { ...collection, memories: collection.memories.map((memory) => ({ ...memory, [opened]: memory.pending ? memory.pending.sharing : shared.get(memory.id) ?? null })) };
  };
  // Unless the person changed the sharing in that form, it stays as it is by now.
  store.saveMemory = (memory: Memory & { [opened]?: Sharing | null }, chosen, ...rest) => change(async ({ memories, aliases, sharing }) => {
    const untouched = memory[opened] !== undefined && memories.has(memory.id) && sameSharing(memory[opened], chosen);
    const had = memories.get(memory.id)?.photos.filter(({ id }) => !memory.photos.some((photo) => photo.id === id)) ?? [];
    await raw.saveMemory({ ...memory, bottleId: aliases.get(memory.bottleId) ?? memory.bottleId, photos: [...memory.photos, ...had] }, untouched ? sharing.get(memory.id) ?? null : chosen, ...rest);
  });
  store.saveScan = (view, memory, ...rest) => change(async () => {
    await raw.saveScan(view, memory, ...rest);
    // The scanned photos that the bottle did not take, because it had its own, are originals all the same.
    const { bottles, memories } = await readState(), id = memories.get(memory.id)!.bottleId;
    const kept = photosOf(bottles.get(id)?.bottle), given = photosOf(view.bottle);
    await notePhotos(slots.flatMap((kind) => given[kind] && given[kind].id !== kept[kind]?.id ? [photoRow(id, given[kind].id, kind, 0, true)] : []));
  });
  store.setAppearance = (...args) => change(() => raw.setAppearance(...args));
  store.setBackLabel = (...args) => change(() => raw.setBackLabel(...args));
  store.setFavorites = (ids) => change(({ aliases }) => raw.setFavorites(ids.map((id) => aliases.get(id) ?? id)));
  store.withdraw = (id) => change(() => raw.withdraw(id));
  store.deleteMemory = (id) => change(() => raw.deleteMemory(id));
  store.deleteBottle = (view) => change(async (state) => {
    const { bottle, ...rest } = current(view, state), photos = photosOf(state.bottles.get(bottle.id)?.bottle);
    await notePhotos(slots.flatMap((kind) => photos[kind] ? [photoRow(bottle.id, photos[kind].id, kind, 0, true)] : []));
    await raw.deleteBottle({ ...rest, bottle });
  });

  // Writes that are not the person's: they are not noted. Only within `exclusive`.
  async function putMemory(memory: Memory, sharing: Sharing | null, publishedAt?: string | null) {
    const token = crypto.randomUUID();
    await raw.saveMemory(memory, sharing, token);
    await raw.finishPublication(memory.id, token, publishedAt ?? undefined);
  }
  const putBottle = (view: BottleView) => transact(collection, catalog, (at) => {
    if (view.geometry) at('geometries').put(view.geometry);
    at('products').put(view.product);
    at('editions').put(view.edition);
    at('variants').put(view.variant);
    at('bottles').put(view.bottle);
  });
  async function setPhotos(id: string, change: (photos: Map<string, { kind: PhotoKind; photo: Photo }>) => void) {
    const { bottles, memories, sharing } = await readState();
    const view = bottles.get(id), memory = memories.get(id), photos = new Map<string, { kind: PhotoKind; photo: Photo }>();
    for (const photo of memory?.photos ?? []) photos.set(photo.id, { kind: 'memory', photo });
    for (const [kind, photo] of Object.entries(photosOf(view?.bottle))) if (photo) photos.set(photo.id, { kind: kind as PhotoKind, photo });
    change(photos);
    const all = [...photos.values()], slot = (kind: PhotoKind) => all.find((entry) => entry.kind === kind)?.photo;
    if (memory) await putMemory({ ...memory, photos: all.map(({ photo }) => photo) }, sharing.get(id) ?? null);
    if (view) {
      const bottle = withPhotos(view.bottle, { whole: slot('whole'), front: slot('front'), back: slot('back') });
      // The label behind goes with its photo. One that arrived before the photo is of it, and it is not read again.
      await putBottle({ ...view, bottle: view.bottle.labels?.back ? withBack(bottle, view.bottle) : bottle });
    }
  }
  /** The old id still leads to the bottle, for a form that was open. */
  async function rename(from: string, to: string, entry?: Entry) {
    await transact(collection, ['bottles', 'memories', 'publications'], async (at) => {
      const bottles = at('bottles'), all = await request<Bottle[]>(bottles.getAll());
      const old = all.find(({ id }) => id === from)!, there = all.find(({ id }) => id === to) ?? { ...old, id: to };
      const own = photosOf(there), other = photosOf(old);
      bottles.put({ ...withPhotos(there, { whole: own.whole ?? other.whole, front: own.front ?? other.front, back: own.back ?? other.back }), favorite: there.favorite ?? old.favorite });
      for (const bottle of all) if (bottle.id === from || bottle.canonicalId === from) bottles.put({ ...withPhotos(bottle, photosOf()), canonicalId: to, favorite: undefined });
      for (const kind of ['memories', 'publications']) {
        for (const item of await request<{ bottleId: string }[]>(at(kind).getAll())) if (item.bottleId === from) at(kind).put({ ...item, bottleId: to });
      }
    });
    await transact(journal, ['entries', 'photos'], async (at) => {
      at('entries').delete(from);
      if (entry) at('entries').put({ ...entry, id: to });
      for (const row of await request<PhotoRow[]>(at('photos').getAll())) {
        if (row.item_id !== from) continue;
        at('photos').delete([from, row.id]);
        at('photos').put({ ...row, item_id: to });
      }
    });
  }

  /** Whether it has to be done again, because the server had changed or two bottles were joined. */
  async function reconcile(server: Own, result: SyncResult, onProgress?: (done: number, total: number) => void): Promise<boolean> {
    const remote = await server.read();
    if (remote.owner !== person) throw new ServerError('other_person');
    let again = false;
    const there = { bottle: new Map(remote.bottles.map((row) => [row.id, row])), memory: new Map(remote.memories.map((row) => [row.id, row])) };
    const removedThere = new Set(remote.removed), missing = new Set(remote.missing);
    const key = (row: { item_id: string; id: string }) => `${row.item_id} ${row.id}`;

    await exclusive(async () => {
      await recover();
      const { bottles } = await readState(), entries = await readEntries();
      // Added on both: the same bottle takes the id of the server.
      for (const row of remote.bottles) {
        if (bottles.has(row.id) || entries.get(row.id)?.removed) continue;
        const twin = [...bottles.values()].find(({ bottle }) => !there.bottle.has(bottle.id) && bottleMatch(bottleView(row), bottles.get(bottle.id)!) === 'exact');
        if (!twin) continue;
        const entry = entries.get(twin.bottle.id);
        await rename(twin.bottle.id, row.id, entry && { ...entry, revision: 0 });
        bottles.delete(twin.bottle.id);
      }
    });

    // Deleted here.
    const entries = await readEntries();
    for (const kind of ['memory', 'bottle'] as const) for (const { id, removed, sent } of entries.values()) {
      if (!removed || (kind === 'memory' && there.bottle.has(id))) continue;
      // If it was sent, it may still arrive.
      if (there[kind].has(id) || sent) {
        try { await server.remove(kind, id); } catch (error) {
          if (!(error instanceof ServerError && error.message === 'stale')) throw error;
          again = true; // It has a memory that had not been seen here: it comes back.
        }
        there[kind].delete(id);
        removedThere.add(id);
      }
      entries.delete(id);
      await dropEntry(id);
    }
    // Deleted there.
    await exclusive(async () => {
      const { memories } = await readState();
      for (const id of memories.keys()) if (removedThere.has(id)) { await raw.deleteMemory(id); await dropEntry(id); result.changed = true; }
    });

    // Photos, before the texts, so that no original is ever shared. Only which ones: the files go at the end.
    const known = new Set(remote.photos.map(key)), noted = await notedPhotos();
    const rowsOf = ({ bottles, memories }: State) => [
      ...[...bottles.values()].flatMap(({ bottle }) => isId(bottle.id) ? slots.flatMap((kind) => {
        const photo = photosOf(bottle)[kind];
        return photo ? [{ ...photoRow(bottle.id, photo.id, kind), photo }] : [];
      }) : []),
      ...[...memories.values()].flatMap(({ id, photos }) => isId(id) ? photos.map((photo, index) => ({ ...photoRow(id, photo.id, 'memory', index), photo })) : []),
    ];
    // Those of an example that was never the person's own still count as originals.
    const fresh = [
      ...noted.map((row) => isId(row.item_id) ? row : { ...row, item_id: crypto.randomUUID(), removed: true }),
      ...rowsOf(await readState()).filter((row) => !known.has(key(row)) && !noted.some((other) => key(other) === key(row))).map(({ photo: _, ...row }) => row),
    ];
    if (fresh.length) await server.savePhotos(fresh);
    await write('photos', async (items) => {
      // Unless it has been removed meanwhile.
      for (const row of await request<PhotoRow[]>(items.getAll())) if (noted.some((other) => key(other) === key(row) && other.removed === row.removed)) items.delete([row.item_id, row.id]);
    });
    await write('notes', (notes) => { notes.put({ id: 'originals', ids: [...remote.photos, ...fresh].flatMap(({ id, kind }) => kind === 'memory' ? [] : [id]) }); });
    const rows = new Map([...remote.photos, ...fresh].map((row) => [key(row), row]));
    for (const row of rowsOf(await readState())) {
      if (!rows.get(key(row))?.removed) continue;
      await exclusive(() => setPhotos(row.item_id, (photos) => { photos.delete(row.id); }));
      result.changed = true;
    }

    /** Writes here what the server has. Only within `exclusive`. */
    async function adopt(row: Item) {
      const state = await readState();
      if ('bottle_id' in row) {
        if (!state.bottles.has(row.bottle_id)) return;
        const { audience, precision } = row, current = state.memories.get(row.id), point = pointOf(row);
        await putMemory({
          id: row.id, bottleId: row.bottle_id, title: row.title, comment: row.comment, date: row.date,
          place: withPicture({ region: row.region, exact: row.exact, ...(point && { point }) }, current?.place), rating: row.rating ?? undefined, photos: current?.photos ?? [],
        }, audience && precision ? { audience, precision } : null, row.published_at);
        await putEntry({ id: row.id, revision: row.revision! });
      } else {
        const current = state.bottles.get(row.id), view = bottleView(row, current), back = current?.bottle.labels?.back?.id;
        if (missing.has(row.appearance?.label?.id ?? '')) view.bottle.labelComing = undefined; // Nobody has sent it.
        const had = current && bottleRow(current).appearance?.backLabel, lost = had && !row.appearance?.backLabel;
        // Nobody can read it better than from this photo: another device sent a look without it, and it goes up again.
        const good = lost && row.appearance && back && [...rows.values()].filter((photo) => photo.item_id === row.id && photo.kind === 'back' && !photo.removed).at(-1)?.id === back;
        const { appearance } = view.bottle, backLabel = current?.bottle.appearance?.backLabel;
        await putBottle(!lost ? view : { ...view, bottle: { ...view.bottle, ...(good ? { appearance: { ...appearance, backLabel } } : { backRead: undefined }) } });
        await putEntry({ id: row.id, revision: row.revision!, ...(good && { dirty: crypto.randomUUID(), parts: ['look'] }) });
        if (good) again = true;
      }
      result.changed = true;
    }
    /** Unless it is being changed here: then it is for the next time. */
    const pull = (kind: Kind, row: Item) => exclusive(async () => {
      const entry = (await readEntries()).get(row.id), { bottles, memories } = await readState();
      if (entry?.dirty || entry?.removed || ((kind === 'bottle' ? bottles : memories).has(row.id) && entry?.revision === row.revision)) return;
      await adopt(row);
    });
    async function push(kind: Kind, id: string) {
      const sending = await exclusive(async () => {
        const state = await readState(), view = state.bottles.get(id), memory = state.memories.get(id), row = there[kind].get(id);
        const entry: Entry = { ...(await readEntries()).get(id) ?? { id, revision: 0, ...(!row && { dirty: crypto.randomUUID() }) } };
        if (!entry.dirty || (!view && !memory)) return undefined;
        // It had arrived, even if the answer did not.
        if (row?.change && row.change === entry.sent) entry.revision = row.revision!;
        const mine = view ? bottleRow(view) : memoryRow(memory!, state.sharing.get(id) ?? null);
        const item = { ...merge<Item>(mine, row, entry), revision: row?.revision ?? null, change: entry.dirty };
        await putEntry({ ...entry, sent: entry.dirty });
        return item;
      });
      if (!sending) return;
      let saved;
      try { saved = await server.save(kind, sending); } catch (error) {
        if (!(error instanceof ServerError)) throw error;
        if (error.message === 'stale') again = true;
        else if (/^2[23]/.test(error.code ?? '')) result.failed.push(id);
        else throw error;
        return;
      }
      const { id: savedId, revision } = saved;
      await exclusive(async () => {
        const entry = (await readEntries()).get(id);
        if (!entry) return;
        if (savedId !== id) {
          again = true;
          if (entry.removed) { await dropEntry(id); return; }
          await rename(id, savedId, { ...entry, revision: 0, ...(entry.dirty === sending.change && { dirty: undefined, parts: undefined, sent: undefined }) });
          return;
        }
        const row = { ...there[kind].get(id), ...sending, revision } as Item;
        (there[kind] as Map<string, Item>).set(id, row);
        // Changed here meanwhile: that is still to go.
        if (entry.dirty === sending.change) await adopt(row);
        else await putEntry({ ...entry, revision });
      });
    }

    for (const id of (await readState()).bottles.keys()) if (isId(id) && !removedThere.has(id)) await push('bottle', id);
    for (const row of there.bottle.values()) await pull('bottle', row);
    for (const row of there.memory.values()) await pull('memory', row);
    // A bottle deleted there goes, unless it has a memory by now: then it is a new one.
    await exclusive(async () => {
      const { bottles, memories } = await readState();
      for (const [id, view] of bottles) {
        if (!removedThere.has(id)) continue;
        result.changed = true;
        if ([...memories.values()].some(({ bottleId }) => bottleId === id)) { await rename(id, crypto.randomUUID()); again = true; }
        else { await raw.deleteBottle(view); await dropEntry(id); }
      }
    });
    if (again) return true;
    for (const id of (await readState()).memories.keys()) if (isId(id)) await push('memory', id);

    // Favourites: the list of the last to change it.
    const favorites = async () => ({ all: (await readState()).favorites, entry: (await readEntries()).get(favoritesId) });
    const stored = ({ all }: Awaited<ReturnType<typeof favorites>>) => all.filter((id) => there.bottle.has(id));
    const before = await favorites(), theirs = remote.favorites.filter((id) => there.bottle.has(id));
    // The first time, those of this device are added to the ones there.
    const next = !before.entry?.dirty ? theirs : before.entry.revision ? stored(before) : [...new Set([...theirs, ...stored(before)])];
    if (next.join() !== theirs.join()) await server.setFavorites(next);
    await exclusive(async () => {
      const now = await favorites();
      if (now.entry?.dirty !== before.entry?.dirty) return;
      if (stored(now).join() !== next.join()) { await raw.setFavorites([...next, ...now.all.filter((id) => !there.bottle.has(id))]); result.changed = true; }
      await putEntry({ id: favoritesId, revision: 1 });
    });

    // Files, one by one: a failed one stops nothing else, and is tried again the next time.
    const state = await readState(), here = rowsOf(state);
    const labels = [...state.bottles.values()].flatMap(({ bottle: { id, appearance } }) => isId(id) ? labelSides.flatMap((side) => appearance?.[side] ? [{ id, side, label: appearance[side] }] : []) : []);
    const labelThere = new Map(remote.bottles.map(({ id, appearance }) => [id, appearance]));
    const uploads = [
      ...here.filter((row) => rows.has(key(row)) && (!known.has(key(row)) || missing.has(row.id))).map(({ photo, kind }) => ({ bucket: 'photos' as const, photo, kind })),
      ...labels.filter(({ id, side, label }) => there.bottle.get(id)?.appearance?.[side]?.id === label.id && (labelThere.get(id)?.[side]?.id !== label.id || missing.has(label.id)))
        .map(({ label }) => ({ bucket: 'labels' as const, photo: label as Photo, kind: 'label' as const })),
    ];
    const local = new Set(here.map(key)), latest = new Map([...rows.values()].filter(({ removed }) => !removed).map((row) => [`${row.item_id} ${row.kind}`, row.id]));
    const downloads = [...rows.values()].filter((row) => {
      if (row.removed || local.has(key(row)) || missing.has(row.id)) return false;
      if (row.kind === 'memory') return state.memories.has(row.item_id);
      const view = state.bottles.get(row.item_id);
      return view && !photosOf(view.bottle)[row.kind] && latest.get(`${row.item_id} ${row.kind}`) === row.id;
    });
    const wanted = [...there.bottle.values()].flatMap(({ id, appearance }) => labelSides.flatMap((side) => {
      const place = appearance?.[side], view = state.bottles.get(id);
      return place && !missing.has(place.id) && view && view.bottle.appearance?.[side]?.id !== place.id ? [{ id, side, place }] : [];
    }));
    const unsent = new Set<string>();
    let done = 0;
    const step = () => onProgress?.(++done, uploads.length + downloads.length + wanted.length);
    for (const { bucket, photo, kind } of uploads) { if (!await server.upload(bucket, photo, kind)) unsent.add(photo.id); step(); }
    result.failed.push(...unsent);
    await exclusive(async () => {
      const seen = new Set([...here.map(({ id }) => id), ...labels.map(({ label }) => label.id)]);
      await write('notes', async (notes) => {
        const old = await request<{ ids: string[] } | undefined>(notes.get('unsent'));
        notes.put({ id: 'unsent', ids: [...unsent, ...(old?.ids ?? []).filter((id) => !seen.has(id))] });
      });
    });
    // Labels first: a photo of the back without its label is one still to be read.
    for (const { id, side, place } of wanted) {
      const blob = await server.download('labels', place.id);
      if (blob) await exclusive(async () => {
        const view = (await readState()).bottles.get(id);
        if (!view || (await readEntries()).get(id)?.dirty) return;
        await putBottle({ ...view, bottle: { ...view.bottle, ...(side === 'label' && { labelComing: undefined }), appearance: { ...view.bottle.appearance, [side]: { ...place, blob } } } });
        result.changed = true;
      });
      step();
    }
    for (const row of downloads) {
      const blob = await server.download('photos', row.id);
      if (blob) await exclusive(async () => {
        if (await write('photos', (items) => request(items.get([row.item_id, row.id])))) return; // Removed meanwhile.
        await setPhotos(row.item_id, (photos) => {
          if (row.kind !== 'memory' && [...photos.values()].some(({ kind }) => kind === row.kind)) return;
          photos.set(row.id, { kind: row.kind, photo: { id: row.id, blob } });
          const place = (id: string) => rows.get(`${row.item_id} ${id}`)?.position ?? Infinity;
          const sorted = [...photos].sort(([a], [b]) => place(a) - place(b) || 0);
          photos.clear();
          for (const [id, photo] of sorted) photos.set(id, photo);
        });
        result.changed = true;
      });
      step();
    }
    return again;
  }

  return {
    person, store,
    /** A sync can succeed while an invalid edit stays local. Never invite someone to the old version. */
    syncedMemory: (id: string) => exclusive(async () => {
      await recover();
      const { memories } = await readState(), memory = memories.get(id);
      if (!memory) return false;
      const entries = await readEntries();
      return [id, memory.bottleId].every((key) => {
        const entry = entries.get(key);
        return Boolean(entry?.revision && !entry.dirty && !entry.removed);
      });
    }),
    /** The only way to take a photo away: from a bottle or a memory, by id. Call it before saving the rest of the form. */
    removePhotos: (id: string, ids: string[]) => change(async ({ bottles, aliases }) => {
      const item = aliases.get(id) ?? id;
      // Of a bottle, any slot will do: it only matters that it is an original.
      await notePhotos(ids.map((photo) => photoRow(item, photo, bottles.has(item) ? 'whole' : 'memory', 0, true)));
      await setPhotos(item, (photos) => { for (const id of ids) photos.delete(id); });
    }),
    /** After each change, to sync it. Returns the function that stops listening. */
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** How many changes and photos the account does not have yet. Works offline; read it before signing out or deleting the account. */
    async pending() {
      await exclusive(recover);
      const marks = marksOf(await readState()), here = new Set([...marks.values()].flatMap(({ photos }) => photos ?? []));
      const [entries, photos, unsent] = await Promise.all([readEntries(), notedPhotos(),
        write('notes', (notes) => request<{ ids: string[] } | undefined>(notes.get('unsent')))]);
      return [...entries.values()].filter(({ id, dirty, removed }) => removed || (dirty && marks.has(id))).length
        + photos.filter(({ item_id, removed }) => removed && marks.has(item_id)).length + (unsent?.ids ?? []).filter((id) => here.has(id)).length;
    },
    /** Safe to repeat and to cut short. Call it through session.sync. */
    sync: (server: Own, onProgress?: (done: number, total: number) => void) => alone(async (): Promise<SyncResult> => {
      const result: SyncResult = { changed: false, failed: [] };
      // What is still changing after a few turns stays noted for the next time.
      for (let turn = 0; turn < 5; turn += 1) {
        result.failed = [];
        if (!await reconcile(server, result, onProgress)) break;
      }
      return result;
    }),
    /**
     * The photos that the account has of its bottles and this device does not, because another one gave it others. Right after a
     * sync: it fails if anything else of the account is not here.
     */
    async photosElsewhere(server: Own) {
      const remote = await server.read(), { bottles, memories } = await readState(), entries = await readEntries();
      const here = new Set([...marksOf(await readState()).values()].flatMap(({ photos }) => photos ?? [])), missing = new Set(remote.missing);
      const whole = remote.owner === person && [...remote.bottles, ...remote.memories].every(({ id, revision }) =>
        (bottles.has(id) || memories.has(id)) && entries.get(id)?.revision === revision);
      const items = new Set([...remote.bottles, ...remote.memories].map(({ id }) => id));
      const rows = remote.photos.filter((row) => items.has(row.item_id) && !row.removed && !here.has(row.id) && !missing.has(row.id));
      const found: { bottle: string; kind: typeof slots[number]; photo: Photo }[] = [];
      for (const { item_id, id, kind } of rows) {
        const blob = whole && kind !== 'memory' ? await server.download('photos', id) : undefined;
        if (!blob || kind === 'memory') throw new Error('Not everything is on this device');
        found.push({ bottle: item_id, kind, photo: { id, blob } });
      }
      if (!whole) throw new Error('Not everything is on this device');
      return found;
    },
    // For bringTo and keepAll.
    name, notePhotos, read: readState,
    /** Every photo known to be, or to have been, an original of a bottle. */
    async originals() {
      const [{ bottles }, noted, told] = await Promise.all([readState(), notedPhotos(), write('notes', (notes) => request<{ ids: string[] } | undefined>(notes.get('originals')))]);
      return new Set([...told?.ids ?? [], ...noted.flatMap(({ id, kind }) => kind === 'memory' ? [] : [id]),
        ...[...bottles.values()].flatMap(({ bottle }) => Object.values(photosOf(bottle)).flatMap((photo) => photo?.id ?? []))]);
    },
    wasDeleted: async (id: string) => Boolean((await readEntries()).get(id)?.removed),
    copies: async (base: string) => (await write('copies', (items) => request<Copy[]>(items.getAll()))).filter((copy) => copy.base === base),
    noteCopy: (copy: Copy) => write('copies', (items) => { items.put(copy); }),
    close() { store.close(); collection.close(); journal.close(); },
  };
}
export type Base = Awaited<ReturnType<typeof openBase>>;

/** What an item says and shows, whatever its ids: the same for a copy until one of the two is changed. */
function markOf({ bottles, memories }: State, id: string) {
  const view = bottles.get(id), memory = memories.get(id);
  if (view) return JSON.stringify([{ ...bottleRow(view), id: '', appearance: null }, Object.values(photosOf(view.bottle)).map((photo) => photo?.id ?? null)]);
  return memory && JSON.stringify([{ ...memoryRow(memory, null), id: '', bottle_id: '' }, memory.photos.map((photo) => photo.id).sort()]);
}

/** What is shared in a collection and was not brought yet, to ask which of it should be shared from the account it is brought to. */
export async function sharedIn(source: Base, target?: Base) {
  const [{ memories, sharing }, copies] = await Promise.all([source.read(), target ? source.copies(target.name) : []]);
  return [...memories.values()].flatMap((memory) => {
    const its = sharing.get(memory.id);
    return its && isId(memory.id) && !copies.some(({ id, done }) => done && id === memory.id) ? [{ memory, sharing: its }] : [];
  });
}

const bringing = lock('bottlearium-bring');
/**
 * Copies everything from one collection to another, normally from that of nobody to that of who has just signed in. Only when the
 * person asks. It never deletes nor changes anything in the first. The memories listed in `publish` are shared as they were, and the
 * rest are private. Repeating it, also in the opposite direction, only brings what is new or changed. What was changed or deleted
 * in the second since then stays that way. Returns the ids of what changed in both, and so was not brought.
 */
export const bringTo = (target: Base, source: Base, publish: string[]) => bringing(async () => {
  const from = await source.read(), copies = new Map<string, Copy>(), left: string[] = [];
  for (const copy of await source.copies(target.name)) copies.set(from.aliases.get(copy.id) ?? copy.id, copy);
  let to = await target.read();
  const own = [...from.memories.values()].filter(({ id }) => isId(id));
  const there = (id: string) => { const copy = copies.get(id)?.copy; return copy && (to.aliases.get(copy) ?? copy); };
  /** In both, so that going back does not repeat it either. */
  async function note(id: string, copy: string, mark: string | undefined, done = true) {
    const entry = { base: target.name, id, copy, mark, done };
    await source.noteCopy(entry);
    await target.noteCopy({ base: source.name, id: copy, copy: id, mark, done: true });
    copies.set(id, entry);
  }
  /** Whether to create or update the copy. Otherwise there is nothing to do, or nothing that can be done. */
  async function plan(id: string, needed = false) {
    const mark = markOf(from, id)!, its = copies.has(id) ? markOf(to, there(id)!) : undefined;
    // Cut right after copying it, and deleted there since.
    if (!its && copies.get(id)?.done === false && await target.wasDeleted(there(id)!)) await note(id, there(id)!, mark);
    const copy = copies.get(id);
    if (!copy || (!its && (!copy.done || needed))) return 'create';
    if (its === mark) { if (copy.mark !== mark || !copy.done) await note(id, there(id)!, mark, copy.done); }
    else if (its && copy.mark === its) return 'update';
    else if (its && copy.mark && copy.mark !== mark) left.push(id);
    return undefined;
  }

  // First of all, which photos must never be shared. They are of no item there.
  const known = await target.originals();
  await target.notePhotos([...await source.originals()].filter((id) => !known.has(id)).map((id) => photoRow(id, id, 'whole', 0, true)));

  const added: string[] = [];
  for (const [id, view] of from.bottles) {
    const its = own.filter(({ bottleId }) => bottleId === id);
    if (!isId(id) && !its.length) continue;
    const what = await plan(id, its.some((memory) => !copies.get(memory.id)?.done));
    if (!copies.get(id)?.done || what === 'create') added.push(id);
    if (!what) continue;
    const twin = what === 'create' ? [...to.bottles.values()].find((other) => bottleMatch(view, other) === 'exact') : undefined;
    const given = photosOf(view.bottle);
    if (twin) {
      // It keeps its photos and gains the ones it lacked.
      const has = photosOf(twin.bottle), bottle = withPhotos(twin.bottle, { whole: has.whole ?? given.whole, front: has.front ?? given.front, back: has.back ?? given.back });
      if (slots.some((kind) => !has[kind] && given[kind])) {
        const appearance = samePictures(bottle, twin.bottle) ? twin.bottle.appearance : undefined;
        await target.store.saveBottle({ ...twin, bottle: withBack({ ...bottle, appearance }, backSource(twin.bottle, view.bottle)) });
        to = await target.read();
      }
      const mark = markOf(to, twin.bottle.id);
      await note(id, twin.bottle.id, mark === markOf(from, id) ? mark : undefined, false);
      continue;
    }
    const copy = what === 'update' ? there(id)! : copies.get(id)?.done === false ? there(id)! : crypto.randomUUID(), old = to.bottles.get(copy);
    if (!old) await note(id, copy, markOf(from, id), false);
    const next = bottleView({ ...bottleRow(view), id: copy }, old);
    try {
      await target.store.saveBottle({ ...next, bottle: { ...withPhotos(next.bottle, given), addedAt: view.bottle.addedAt, appearance: view.bottle.appearance, backRead: view.bottle.backRead } });
    } catch (error) {
      if (!(error instanceof DuplicateBottleError)) throw error;
      left.push(id); // Changed until it became another one that is there too.
      continue;
    }
    const gone = Object.values(photosOf(old?.bottle)).flatMap((photo) => photo && !Object.values(given).some((other) => other?.id === photo.id) ? [photo.id] : []);
    if (gone.length) await target.removePhotos(copy, gone);
    if (old) await note(id, copy, markOf(from, id), copies.get(id)!.done);
    to = await target.read();
  }

  const favorites = from.favorites.flatMap((id) => added.includes(id) ? there(id) ?? [] : []);
  if (favorites.some((id) => !to.favorites.includes(id))) await target.store.setFavorites([...new Set([...to.favorites, ...favorites])]);
  for (const id of added) { const { copy, mark } = copies.get(id)!; await note(id, copy, mark); }

  for (const memory of own) {
    const what = await plan(memory.id), mark = markOf(from, memory.id);
    if (!what) { const copy = copies.get(memory.id)!; if (!copy.done) await note(memory.id, copy.copy, copy.mark); continue; }
    const copy = there(memory.id) ?? crypto.randomUUID(), old = to.memories.get(copy);
    if (!old) await note(memory.id, copy, mark, false);
    const sharing = old ? to.sharing.get(copy) : publish.includes(memory.id) ? from.sharing.get(memory.id) : null;
    await saveMemoryAndPublication(target.store, { ...memory, id: copy, bottleId: old?.bottleId ?? there(memory.bottleId)!, place: withPicture(memory.place, old?.place) }, sharing ?? null);
    const gone = old?.photos.flatMap(({ id }) => memory.photos.some((photo) => photo.id === id) ? [] : [id]) ?? [];
    if (gone.length) await target.removePhotos(copy, gone);
    await note(memory.id, copy, mark);
  }
  return left;
});

type Elsewhere = Awaited<ReturnType<Base['photosElsewhere']>>;
const fieldsOf = (view: BottleView) => { const { id: _, added_on: __, appearance: ___, revision: ____, change: _____, ...fields } = bottleRow(view); return Object.entries(fields); };
const known = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined)) as T;
const textOf = (memory: Memory) => JSON.stringify([memory.title, memory.comment, memory.date, memory.place.region, memory.place.exact,
  memory.place.point?.lat ?? null, memory.place.point?.lon ?? null, memory.rating ?? null]);

/**
 * Before the account of `source` is deleted: everything in it ends up in `target`, privately. Unlike bringTo, it does not matter
 * what was brought before, nor what was deleted in `target`. A copy that was not touched there since is brought up to date; when
 * both changed, both stay, and no photo is ever replaced. Two identical bottles cannot be in one collection, so the second one says
 * where it is from in its edition. It can be repeated. If anything could not be kept, it fails.
 */
export const keepAll = (target: Base, source: Base, elsewhere: Elsewhere = []) => bringing(async () => {
  const from = await source.read();
  let to = await target.read();
  const copies = new Map((await source.copies(target.name)).map((copy) => [from.aliases.get(copy.id) ?? copy.id, copy]));
  const copyOf = (id: string) => { const copy = copies.get(id)?.copy; return copy && (to.aliases.get(copy) ?? copy); };
  const untouched = (id: string) => copies.get(id)?.mark !== undefined && markOf(to, copyOf(id)!) === copies.get(id)!.mark;
  async function note(id: string, copy: string) {
    const its = markOf(from, id), mark = its === markOf(to, copy) ? its : undefined;
    await source.noteCopy({ base: target.name, id, copy, mark, done: true });
    await target.noteCopy({ base: source.name, id: copy, copy: id, mark, done: true });
  }

  const originals = await target.originals();
  await target.notePhotos([...await source.originals()].filter((id) => !originals.has(id)).map((id) => photoRow(id, id, 'whole', 0, true)));

  /** Completes a bottle with what this one has. False if something would be lost. */
  async function complete(there: BottleView, view: BottleView, newer = false) {
    const has = photosOf(there.bottle), given = photosOf(view.bottle), old = new Map(fieldsOf(there));
    if (slots.some((kind) => has[kind] && given[kind] && has[kind].id !== given[kind].id)) return false;
    if (!newer && fieldsOf(view).some(([key, value]) => value !== null && old.get(key) !== null && old.get(key) !== value)) return false;
    // Without its photo, a label behind cannot be read again.
    const behind = backSource(there.bottle, view.bottle), only = view.bottle.appearance?.backLabel && !there.bottle.appearance?.backLabel && !has.back;
    if (!only && slots.every((kind) => !given[kind] || has[kind]) && fieldsOf(view).every(([key, value]) => value === null || value === old.get(key))) return true;
    const bottle = withPhotos(there.bottle, { whole: has.whole ?? given.whole, front: has.front ?? given.front, back: has.back ?? given.back });
    const look = [there.bottle, view.bottle].find((other) => other.appearance && samePictures(other, bottle));
    const geometry = view.geometry ?? there.geometry;
    try {
      await target.store.saveBottle({
        product: { ...there.product, ...known(view.product), id: there.product.id },
        edition: { ...there.edition, ...known(view.edition), id: there.edition.id, productId: there.product.id },
        variant: { ...there.variant, ...known(view.variant), id: there.variant.id, editionId: there.edition.id, geometryId: geometry?.id },
        bottle: withBack({ ...bottle, appearance: look?.appearance }, behind), geometry,
      });
    } catch (error) {
      if (error instanceof DuplicateBottleError) return false;
      throw error;
    }
    to = await target.read();
    return true;
  }
  const done: { id: string; view: BottleView }[] = [];
  /** Where the bottle is in the target, once it has all of it. */
  async function place(view: BottleView) {
    const copy = to.bottles.get(copyOf(view.bottle.id) ?? '');
    if (copy && await complete(copy, view, untouched(view.bottle.id))) { done.push({ id: copy.bottle.id, view }); return copy.bottle.id; }
    for (let count = 0; ; count += 1) {
      const origin = count > 1 ? `Còpia del compte ${count}` : 'Còpia del compte', { name } = view.edition;
      const next = count ? { ...view, edition: { ...view.edition, name: name ? `${name.slice(0, 76 - origin.length)} · ${origin}` : origin } } : view;
      const twin = [...to.bottles.values()].find((other) => isId(other.bottle.id) && bottleMatch(next, other) === 'exact');
      if (twin) { if (!await complete(twin, next)) continue; done.push({ id: twin.bottle.id, view: next }); return twin.bottle.id; }
      const id = crypto.randomUUID(), productId = `${id}-product`, editionId = `${id}-edition`, variantId = `${id}-variant`;
      await target.store.saveBottle({
        ...next, product: { ...next.product, id: productId }, edition: { ...next.edition, id: editionId, productId },
        variant: { ...next.variant, id: variantId, editionId }, bottle: { ...next.bottle, id, variantId, favorite: undefined, canonicalId: undefined },
      });
      to = await target.read();
      done.push({ id, view: next });
      return id;
    }
  }

  const placed = new Map<string, string>();
  for (const [id, view] of from.bottles) {
    const copy = await place(view);
    placed.set(id, copy);
    await note(id, copy);
    // The other photos of the same bottle, as many to each as it can have.
    const others = elsewhere.filter(({ bottle }) => bottle === id), of = (kind: typeof slots[number]) => others.filter((other) => other.kind === kind).map(({ photo }) => photo);
    const [whole, front, back] = slots.map(of);
    for (let i = 0; i < Math.max(whole.length, front.length, back.length); i += 1) {
      await place({ ...view, bottle: { ...withPhotos(view.bottle, { whole: whole[i], front: front[i], back: back[i] }), id: `${id}-other`, appearance: undefined } });
    }
  }
  const favorites = from.favorites.map((id) => placed.get(id)!).filter((id) => !to.favorites.includes(id));
  if (favorites.length) await target.store.setFavorites([...to.favorites, ...new Set(favorites)]);

  const placedMemories = new Map<string, string>();
  for (const [id, memory] of from.memories) {
    const bottleId = placed.get(memory.bottleId)!, copy = to.memories.get(copyOf(id) ?? '');
    const has = (other?: Memory) => other !== undefined && textOf(other) === textOf(memory) && memory.photos.every((photo) => other.photos.some((its) => its.id === photo.id));
    const same = has(copy) ? copy : [...to.memories.values()].find((other) => other.bottleId === bottleId && has(other));
    const old = same ?? (copy && (untouched(id) || textOf(copy) === textOf(memory)) ? copy : undefined), its = old?.id ?? crypto.randomUUID();
    // A copy that is the same may still lack the picture of its map.
    if (!same || (memory.place.picture && !same.place.picture)) {
      const photos = [...memory.photos, ...(old?.photos ?? []).filter((photo) => !memory.photos.some((other) => other.id === photo.id))];
      await saveMemoryAndPublication(target.store, { ...memory, id: its, bottleId, photos, place: withPicture(memory.place, old?.place) }, old ? to.sharing.get(its) ?? null : null);
      to = await target.read();
    }
    placedMemories.set(id, its);
    await note(id, its);
  }

  // Nothing is deleted on trust.
  to = await target.read();
  const kept = done.every(({ id, view }) => {
    const its = to.bottles.get(id), photos = photosOf(its?.bottle), given = photosOf(view.bottle), fields = its && new Map(fieldsOf(its));
    return fields && fieldsOf(view).every(([key, value]) => value === null || fields.get(key) === value) && slots.every((kind) => !given[kind] || photos[kind]?.id === given[kind].id);
  }) && [...from.memories].every(([id, memory]) => {
    const its = to.memories.get(placedMemories.get(id)!);
    return its && textOf(its) === textOf(memory) && (!memory.place.picture || its.place.picture) && memory.photos.every((photo) => its.photos.some((other) => other.id === photo.id));
  });
  if (!kept) throw new Error('Not everything could be kept');
});
