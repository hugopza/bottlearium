import { Connection } from './database.ts';
import { exampleBottles, exampleMemories, isExampleBottle } from './examples.ts';
import { bottleIdentityKey, bottleMatch, projectMemory } from './model.ts';
import type { Appearance, Bottle, BottleView, Edition, GeometryFamily, LabelPicture, Memory, MemoryEntry, Photo, Product, Publication, Sharing, Variant } from './model.ts';
import { samePoint } from './place/place.ts';

const catalog = ['geometries', 'products', 'editions', 'variants', 'bottles'];
const stores = [...catalog, 'memories', 'publications'];
const publicationKey = (memoryId: string) => `publication-${memoryId}`;
type Collection = { bottles: BottleView[]; memories: MemoryEntry[]; publications: Publication[]; aliases: Map<string, string> };
export class DuplicateBottleError extends Error {}
export class BottleChoiceError extends Error {}
export class MissingEntryError extends Error {}
export type EditTarget = 'memory' | 'publication' | 'pending';

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

/** Whether the look of both is read from the same photos. */
export const samePictures = (a: Pick<Bottle, 'photo' | 'labels'>, b: Pick<Bottle, 'photo' | 'labels'>) =>
  a.photo?.id === b.photo?.id && a.labels?.front?.id === b.labels?.front?.id;

/** The bottle with the back label of its own back photo, which `source` may already have read. Otherwise it is still to be read. */
export function withBack(bottle: Bottle, source: Bottle = bottle): Bottle {
  const back = bottle.labels?.back?.id, { backLabel: _, ...look } = bottle.appearance ?? {};
  // Without a mark it came with its look, from another device: perhaps even without the photo.
  const own = back === source.labels?.back?.id && (!source.backRead || source.backRead === back);
  const backLabel = own ? source.appearance?.backLabel : undefined;
  return { ...bottle, backRead: own ? source.backRead : undefined, appearance: bottle.appearance && (backLabel ? { ...look, backLabel } : look) };
}

/** What was already saved, as it is there: a picture held by a form for a while may no longer be readable on iOS. */
const saved = <T extends Photo>(given?: T, ...had: (Photo | undefined)[]): T | undefined => {
  const same = given && had.find((photo) => photo?.id === given.id);
  return same ? { ...given, blob: same.blob } : given;
};
function withSaved(bottle: Bottle, had?: Bottle): Bottle {
  if (!had) return bottle;
  const { labels, appearance } = bottle;
  return { ...bottle, photo: saved(bottle.photo, had.photo),
    labels: labels && { ...labels, front: saved(labels.front, had.labels?.front), back: saved(labels.back, had.labels?.back) },
    appearance: appearance && { ...appearance, ...(appearance.label && { label: saved(appearance.label, had.appearance?.label) }),
      ...(appearance.backLabel && { backLabel: saved(appearance.backLabel, had.appearance?.backLabel) }) } };
}

/** Which of the two gives the label behind when a bottle is completed with another. */
export const backSource = (own: Bottle, other: Bottle) => own.labels?.back || (own.appearance?.backLabel && !other.labels?.back) ? own : other;

function writeBottle(transaction: IDBTransaction, view: BottleView) {
  if (view.geometry) transaction.objectStore('geometries').put(view.geometry);
  transaction.objectStore('products').put(view.product);
  transaction.objectStore('editions').put(view.edition);
  transaction.objectStore('variants').put(view.variant);
  transaction.objectStore('bottles').put(view.bottle);
}

function all<T>(transaction: IDBTransaction, store: string): Promise<T[]> {
  return request(transaction.objectStore(store).getAll());
}

async function readBottles(transaction: IDBTransaction): Promise<BottleView[]> {
  const [geometries, products, editions, variants, bottles] = await Promise.all([
    all<GeometryFamily>(transaction, 'geometries'), all<Product>(transaction, 'products'),
    all<Edition>(transaction, 'editions'), all<Variant>(transaction, 'variants'), all<Bottle>(transaction, 'bottles'),
  ]);
  const productsById = new Map(products.map((product) => [product.id, product]));
  const editionsById = new Map(editions.map((edition) => [edition.id, edition]));
  const variantsById = new Map(variants.map((variant) => [variant.id, variant]));
  const geometriesById = new Map(geometries.map((geometry) => [geometry.id, geometry]));
  return bottles.flatMap((bottle) => {
    const variant = variantsById.get(bottle.variantId);
    const edition = variant && editionsById.get(variant.editionId);
    const product = edition && productsById.get(edition.productId);
    if (!variant || !edition || !product) return [];
    const geometry = variant.geometryId ? geometriesById.get(variant.geometryId) : undefined;
    return [{ bottle, variant, edition, product, geometry }];
  });
}

// `similar` lists owned bottles whose label reads like the new one. They are only offered as a choice, and never
// when a vintage, edition or volume written on both differs.
export function matchingBottles(view: BottleView, bottles: BottleView[], similar: string[] = []) {
  const matches = bottles.filter(({ bottle }) => !bottle.canonicalId && !isExampleBottle(bottle.id) && bottle.id !== view.bottle.id);
  const details = ({ edition, variant }: BottleView) => [edition.vintage, edition.name?.trim().toLowerCase(), variant.volume];
  const compatible = (other: BottleView) => details(view).every((value, index) => {
    const owned = details(other)[index];
    return !value || !owned || value === owned;
  });
  return {
    exact: matches.find((other) => bottleMatch(view, other) === 'exact'),
    possible: matches.filter((other) => {
      const match = bottleMatch(view, other);
      return match === 'possible' || (!match && similar.includes(other.bottle.id) && compatible(other));
    }),
  };
}

async function groupLegacyBottles(transaction: IDBTransaction) {
  const views = await readBottles(transaction);
  const canonical = new Map<string, BottleView[]>();
  const aliases = new Map<string, string>();
  const bottles = transaction.objectStore('bottles');
  // Keep the original bottle data and resolve old links to the oldest bottle.
  for (const view of views.sort((a, b) => a.bottle.addedAt.localeCompare(b.bottle.addedAt))) {
    if (isExampleBottle(view.bottle.id) || !view.product.name.trim()) continue;
    const key = bottleIdentityKey(view);
    const candidates = canonical.get(key) ?? [];
    const match = candidates.find((candidate) => bottleMatch(view, candidate) === 'exact');
    if (match) {
      // Remember known values so a blank in the oldest bottle cannot bridge two conflicting ones.
      match.product.category ??= view.product.category;
      match.variant.abv ??= view.variant.abv;
      const canonicalId = match.bottle.id;
      bottles.put({ ...view.bottle, canonicalId });
      aliases.set(view.bottle.id, canonicalId);
    } else {
      candidates.push({ ...view, product: { ...view.product }, variant: { ...view.variant } });
      canonical.set(key, candidates);
    }
  }
  if (!aliases.size) return;
  await Promise.all(['memories', 'publications'].map(async (name) => {
    const entries = await all<MemoryEntry | Publication>(transaction, name);
    const store = transaction.objectStore(name);
    for (const entry of entries) {
      const bottleId = aliases.get(entry.bottleId);
      if (bottleId) store.put({ ...entry, bottleId });
    }
  }));
}

/** Only the collection of nobody starts with examples. */
export async function openCollection(name = 'bottlearium', examples = true): Promise<CollectionStore> {
  const opening = indexedDB.open(name, 2);
  opening.onupgradeneeded = (event) => {
    const database = opening.result;
    const transaction = opening.transaction!;
    if (event.oldVersion === 1) {
      void groupLegacyBottles(transaction).catch(() => transaction.abort());
      return;
    }
    for (const store of stores) database.createObjectStore(store, { keyPath: 'id' });
    transaction.objectStore('memories').createIndex('bottleId', 'bottleId');
    if (!examples) return;
    for (const view of exampleBottles) writeBottle(transaction, view);
    for (const memory of exampleMemories) transaction.objectStore('memories').put(memory);
  };
  const database = await request(opening);
  return new CollectionStore(new Connection(database));
}

export class CollectionStore {
  private database: Connection;

  constructor(database: Connection) {
    this.database = database;
  }

  close() {
    this.database.close();
  }

  private transact<T>(names: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => T | Promise<T>) {
    return this.database.transact(names, mode, work);
  }

  snapshot(): Promise<Collection> {
    return this.transact(stores, 'readonly', async (transaction) => {
      const [bottles, memories, publications] = await Promise.all([
        readBottles(transaction), all<MemoryEntry>(transaction, 'memories'), all<Publication>(transaction, 'publications'),
      ]);
      const aliases = new Map(bottles.flatMap(({ bottle }) => bottle.canonicalId ? [[bottle.id, bottle.canonicalId]] : []));
      return { bottles: bottles.filter(({ bottle }) => !bottle.canonicalId), memories, publications, aliases };
    });
  }

  saveBottle(view: BottleView) {
    return this.transact(catalog, 'readwrite', async (transaction) => {
      const bottles = await readBottles(transaction);
      if (matchingBottles(view, bottles).exact) throw new DuplicateBottleError();
      // The look of these same photos may have arrived while the form was open.
      const stored = bottles.find(({ bottle }) => bottle.id === view.bottle.id)?.bottle;
      const same = stored && samePictures(stored, view.bottle);
      const appearance = view.bottle.appearance ?? (same ? stored.appearance : undefined);
      const bottle = withSaved({ ...view.bottle, appearance }, stored);
      writeBottle(transaction, { ...view, bottle: withBack(bottle, same && !bottle.backRead && !bottle.appearance?.backLabel ? stored : bottle) });
    });
  }

  /** Adds the look read from the photos of `from`, unless the bottle is gone or has other photos by now. */
  setAppearance(from: Bottle, appearance: Appearance) {
    return this.transact(['bottles'], 'readwrite', async (transaction) => {
      const store = transaction.objectStore('bottles');
      const bottle: Bottle | undefined = await request(store.get(from.id));
      if (bottle && samePictures(bottle, from)) store.put(withBack({ ...bottle, appearance, backRead: appearance.backLabel ? bottle.backRead : undefined }));
    });
  }

  /** Adds the label read from the back photo of `from`, or notes that it cannot be read. Nothing else changes. */
  setBackLabel(from: Bottle, backLabel?: LabelPicture) {
    return this.transact(['bottles'], 'readwrite', async (transaction) => {
      const store = transaction.objectStore('bottles'), backRead = from.labels?.back?.id;
      const bottle: Bottle | undefined = await request(store.get(from.id));
      if (!backRead || !bottle || !samePictures(bottle, from) || bottle.labels?.back?.id !== backRead) return;
      const { backLabel: _, ...look } = bottle.appearance ?? {};
      store.put({ ...bottle, backRead, appearance: backLabel ? { ...look, backLabel } : bottle.appearance && look });
    });
  }

  /** The backs of these bottles, or of all, whose label was not found are to be looked at again. */
  forgetBackRead(bottleIds?: string[]) {
    return this.transact(['bottles'], 'readwrite', async (transaction) => {
      const store = transaction.objectStore('bottles');
      for (const bottle of await request<Bottle[]>(store.getAll())) {
        if (bottle.backRead && !bottle.appearance?.backLabel && (!bottleIds || bottleIds.includes(bottle.id))) store.put({ ...bottle, backRead: undefined });
      }
    });
  }

  /** Replaces the favourites, in the given order. */
  setFavorites(bottleIds: string[]) {
    return this.transact(['bottles'], 'readwrite', async (transaction) => {
      const store = transaction.objectStore('bottles');
      for (const { favorite: previous, ...bottle } of await all<Bottle>(transaction, 'bottles')) {
        const position = bottleIds.indexOf(bottle.id);
        const favorite = position < 0 ? undefined : position;
        if (favorite !== previous) store.put({ ...bottle, favorite });
      }
    });
  }

  async saveScan(view: BottleView, memory: Memory, sharing: Sharing | null, choice?: string | null, similar?: string[]) {
    const token = memory.id;
    await this.transact([...catalog, 'memories'], 'readwrite', async (transaction) => {
      const memories = transaction.objectStore('memories');
      if (await request(memories.get(memory.id))) return;
      const { exact, possible } = matchingBottles(view, await readBottles(transaction), similar);
      const selected = exact ?? possible.find(({ bottle }) => bottle.id === choice);
      if (!selected && ((choice === undefined && possible.length) || typeof choice === 'string')) {
        throw new BottleChoiceError();
      }
      if (!selected) writeBottle(transaction, view);
      else {
        // A bottle that was already there keeps its pictures and gains the ones it lacked.
        const { photo, labels } = view.bottle;
        const own = selected.bottle;
        const front = own.labels?.front ?? labels?.front, back = own.labels?.back ?? labels?.back;
        const next = { ...own, photo: own.photo ?? photo, labels: front || back ? { front, back } : undefined };
        // With other pictures the look has to be read again, unless the scan brings that of these same ones.
        const appearance = samePictures(next, own) && own.appearance ? own.appearance : samePictures(next, view.bottle) ? view.bottle.appearance : undefined;
        transaction.objectStore('bottles').put(withBack({ ...next, appearance }, backSource(own, view.bottle)));
      }
      memories.add({
        ...memory, bottleId: selected?.bottle.id ?? view.bottle.id,
        pending: sharing ? { token, sharing } : undefined,
      });
    });
    if (sharing) {
      try { await this.finishPublication(memory.id, token); }
      catch { /* The saved memory retains the pending publication. */ }
    }
  }

  saveMemory(memory: Memory, sharing: Sharing | null, token: string, editing?: EditTarget) {
    return this.transact(['bottles', 'memories', 'publications'], 'readwrite', async (transaction) => {
      const memories = transaction.objectStore('memories');
      const publications = transaction.objectStore('publications');
      const had: MemoryEntry | undefined = await request(memories.get(memory.id)), current = editing ? had : undefined;
      if (editing && !current) throw new MissingEntryError('El record ja no existeix.');
      const bottle = await request(transaction.objectStore('bottles').get(memory.bottleId));
      if (!bottle) throw new Error('Bottle missing');
      const publication: Publication | undefined = await request(publications.get(publicationKey(memory.id)));
      if (!publication && (editing === 'publication' || (editing === 'pending' && !current?.pending?.sharing))) {
        throw new MissingEntryError('La publicació ja no existeix.');
      }
      const precision = ['none', 'region', 'exact'];
      if (publication && (!sharing || (publication.sharing.audience === 'public' && sharing.audience === 'followers')
        || precision.indexOf(sharing.precision) < precision.indexOf(publication.sharing.precision))) {
        publications.delete(publication.id);
      }
      const photos = memory.photos.map((photo) => saved(photo, ...had?.photos ?? [])!);
      const place = memory.place?.picture && had?.place?.picture && samePoint(memory.place.point, had.place.point) ? { ...memory.place, picture: had.place.picture } : memory.place;
      memories.put({ ...memory, photos, place, pending: sharing ? { token, sharing } : undefined });
    });
  }

  finishPublication(memoryId: string, token: string, now = new Date().toISOString()) {
    return this.transact(['memories', 'publications'], 'readwrite', async (transaction) => {
      const memories = transaction.objectStore('memories');
      const publications = transaction.objectStore('publications');
      const memory: MemoryEntry | undefined = await request(memories.get(memoryId));
      if (!memory?.pending || memory.pending.token !== token) return;
      const { sharing } = memory.pending;
      const id = publicationKey(memoryId);
      if (sharing) {
        const previous: Publication | undefined = await request(publications.get(id));
        const publication: Publication = {
          id, memoryId, bottleId: memory.bottleId, sharing,
          publishedAt: previous?.publishedAt ?? now,
          content: projectMemory(memory, sharing.precision),
        };
        publications.put(publication);
      } else {
        publications.delete(id);
      }
      const { pending: _, ...saved } = memory;
      memories.put(saved);
    });
  }

  withdraw(memoryId: string) {
    return this.transact(['memories', 'publications'], 'readwrite', async (transaction) => {
      const memories = transaction.objectStore('memories');
      const memory: MemoryEntry | undefined = await request(memories.get(memoryId));
      if (memory) {
        const { pending: _, ...saved } = memory;
        memories.put(saved);
      }
      transaction.objectStore('publications').delete(publicationKey(memoryId));
    });
  }

  deleteMemory(memoryId: string) {
    return this.transact(['memories', 'publications'], 'readwrite', (transaction) => {
      transaction.objectStore('memories').delete(memoryId);
      transaction.objectStore('publications').delete(publicationKey(memoryId));
    });
  }

  deleteBottle(view: BottleView) {
    return this.transact(stores, 'readwrite', async (transaction) => {
      const memories = transaction.objectStore('memories');
      const [keys, bottles] = await Promise.all([
        request(memories.index('bottleId').getAllKeys(view.bottle.id)),
        readBottles(transaction),
      ]);
      for (const key of keys) {
        memories.delete(key);
        transaction.objectStore('publications').delete(publicationKey(String(key)));
      }
      for (const { bottle, variant, edition, product } of [view, ...bottles.filter(({ bottle }) => bottle.canonicalId === view.bottle.id)]) {
        transaction.objectStore('bottles').delete(bottle.id);
        transaction.objectStore('variants').delete(variant.id);
        transaction.objectStore('editions').delete(edition.id);
        transaction.objectStore('products').delete(product.id);
      }
    });
  }
}

export async function saveMemoryAndPublication(
  store: Pick<CollectionStore, 'saveMemory' | 'finishPublication'>,
  memory: Memory,
  sharing: Sharing | null,
  token: string = crypto.randomUUID(),
  editing?: EditTarget,
) {
  await store.saveMemory(memory, sharing, token, editing);
  try {
    await store.finishPublication(memory.id, token);
    return true;
  } catch {
    return false;
  }
}
