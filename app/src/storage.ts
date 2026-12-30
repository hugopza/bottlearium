import { exampleBottles, exampleMemories } from './examples.ts';
import { projectMemory } from './model.ts';
import type { Bottle, BottleView, Edition, GeometryFamily, Memory, MemoryEntry, Product, Publication, Sharing, Variant } from './model.ts';

const catalog = ['geometries', 'products', 'editions', 'variants', 'bottles'];
const stores = [...catalog, 'memories', 'publications'];
const publicationKey = (memoryId: string) => `publication-${memoryId}`;
type Collection = { bottles: BottleView[]; memories: MemoryEntry[]; publications: Publication[] };

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

function writeBottle(transaction: IDBTransaction, view: BottleView) {
  if (view.geometry) transaction.objectStore('geometries').put(view.geometry);
  transaction.objectStore('products').put(view.product);
  transaction.objectStore('editions').put(view.edition);
  transaction.objectStore('variants').put(view.variant);
  transaction.objectStore('bottles').put(view.bottle);
}

export async function openCollection(name = 'bottlearium'): Promise<CollectionStore> {
  const opening = indexedDB.open(name, 1);
  opening.onupgradeneeded = () => {
    const database = opening.result;
    for (const store of stores) database.createObjectStore(store, { keyPath: 'id' });
    const transaction = opening.transaction!;
    transaction.objectStore('memories').createIndex('bottleId', 'bottleId');
    for (const view of exampleBottles) writeBottle(transaction, view);
    for (const memory of exampleMemories) transaction.objectStore('memories').put(memory);
  };
  const database = await request(opening);
  database.onversionchange = () => database.close();
  return new CollectionStore(database);
}

export class CollectionStore {
  private database: IDBDatabase;

  constructor(database: IDBDatabase) {
    this.database = database;
  }

  close() {
    this.database.close();
  }

  private async transact<T>(names: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => T | Promise<T>) {
    const transaction = this.database.transaction(names, mode);
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('Transaction aborted'));
    });
    try {
      const [result] = await Promise.all([work(transaction), done]);
      return result;
    } catch (error) {
      try { transaction.abort(); } catch { /* The transaction already ended. */ }
      await done.catch(() => {});
      throw error;
    }
  }

  snapshot(): Promise<Collection> {
    return this.transact(stores, 'readonly', async (transaction) => {
      function all<T>(store: string): Promise<T[]> {
        return request(transaction.objectStore(store).getAll());
      }
      const [geometries, products, editions, variants, bottles, memories, publications] = await Promise.all([
        all<GeometryFamily>('geometries'), all<Product>('products'), all<Edition>('editions'),
        all<Variant>('variants'), all<Bottle>('bottles'), all<MemoryEntry>('memories'), all<Publication>('publications'),
      ]);
      const productsById = new Map(products.map((product) => [product.id, product]));
      const editionsById = new Map(editions.map((edition) => [edition.id, edition]));
      const variantsById = new Map(variants.map((variant) => [variant.id, variant]));
      const geometriesById = new Map(geometries.map((geometry) => [geometry.id, geometry]));
      return {
        bottles: bottles.flatMap((bottle) => {
          const variant = variantsById.get(bottle.variantId);
          const edition = variant && editionsById.get(variant.editionId);
          const product = edition && productsById.get(edition.productId);
          if (!variant || !edition || !product) return [];
          const geometry = variant.geometryId ? geometriesById.get(variant.geometryId) : undefined;
          return [{ bottle, variant, edition, product, geometry }];
        }),
        memories,
        publications,
      };
    });
  }

  saveBottle(view: BottleView) {
    return this.transact(catalog, 'readwrite', (transaction) => writeBottle(transaction, view));
  }

  saveMemory(memory: Memory, sharing: Sharing | null, token: string) {
    return this.transact(['bottles', 'memories', 'publications'], 'readwrite', async (transaction) => {
      const bottle = await request(transaction.objectStore('bottles').get(memory.bottleId));
      if (!bottle) throw new Error('Bottle missing');
      const publication = await request(transaction.objectStore('publications').get(publicationKey(memory.id)));
      const pending = sharing || publication ? { token, sharing } : undefined;
      transaction.objectStore('memories').put({ ...memory, pending });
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
      const keys = await request(memories.index('bottleId').getAllKeys(view.bottle.id));
      for (const key of keys) {
        memories.delete(key);
        transaction.objectStore('publications').delete(publicationKey(String(key)));
      }
      transaction.objectStore('bottles').delete(view.bottle.id);
      transaction.objectStore('variants').delete(view.variant.id);
      transaction.objectStore('editions').delete(view.edition.id);
      transaction.objectStore('products').delete(view.product.id);
    });
  }
}

export async function saveMemoryAndPublication(
  store: Pick<CollectionStore, 'saveMemory' | 'finishPublication'>,
  memory: Memory,
  sharing: Sharing | null,
  token = crypto.randomUUID(),
) {
  await store.saveMemory(memory, sharing, token);
  try {
    await store.finishPublication(memory.id, token);
    return true;
  } catch {
    return false;
  }
}
