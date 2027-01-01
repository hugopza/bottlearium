import { BottleChoiceError, DuplicateBottleError, openCollection, saveMemoryAndPublication } from '../src/storage.ts';
import { cleanPhoto } from '../src/photos.ts';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryForm } from '../src/forms.tsx';
import { SessionContext } from '../src/social/context.ts';

const name = `bottlearium-test-${crypto.randomUUID()}`;
const legacyName = `${name}-legacy`;
const result = document.getElementById('result');
let store;
const passed = [];

function assert(value, message) {
  if (!value) throw new Error(message);
}

function legacyCollection(first, duplicate, memory, ...others) {
  const opening = indexedDB.open(legacyName, 1);
  opening.onupgradeneeded = () => {
    const database = opening.result;
    for (const name of ['geometries', 'products', 'editions', 'variants', 'bottles', 'memories', 'publications']) {
      database.createObjectStore(name, { keyPath: 'id' });
    }
    const transaction = opening.transaction;
    const memories = transaction.objectStore('memories');
    memories.createIndex('bottleId', 'bottleId');
    for (const view of [first, duplicate, ...others]) {
      transaction.objectStore('products').put(view.product);
      transaction.objectStore('editions').put(view.edition);
      transaction.objectStore('variants').put(view.variant);
      transaction.objectStore('bottles').put(view.bottle);
      memories.put({ ...memory, id: `memory-${view.bottle.id}`, bottleId: view.bottle.id });
    }
    const memoryId = `memory-${duplicate.bottle.id}`;
    transaction.objectStore('publications').put({ id: `publication-${memoryId}`, memoryId, bottleId: duplicate.bottle.id });
  };
  return new Promise((resolve, reject) => {
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => { opening.result.close(); resolve(); };
  });
}

try {
  store = await openCollection(name);
  const [view] = (await store.snapshot()).bottles;
  const photo = { id: 'photo-test', blob: new Blob(['fixture'], { type: 'image/jpeg' }) };
  await store.saveBottle({ ...view, bottle: { ...view.bottle, photo } });
  const memory = {
    id: 'memory-test', bottleId: view.bottle.id, title: '', date: '2025-05-19', comment: 'Fixture',
    place: { region: 'Priorat', exact: 'Exact fixture' }, photos: [photo],
  };
  await saveMemoryAndPublication(store, memory, null, 'private');
  assert(!(await store.snapshot()).publications.length, 'Private save created a publication');
  passed.push('Private save');

  const sharing = { audience: 'followers', precision: 'region' };
  const completed = await saveMemoryAndPublication({
    saveMemory: store.saveMemory.bind(store),
    async finishPublication() { throw new Error('Simulated failure'); },
  }, memory, sharing, 'retry');
  assert(!completed, 'Unexpected publication success');
  store.close();
  store = await openCollection(name);
  let snapshot = await store.snapshot();
  const stored = snapshot.memories.find(({ id }) => id === memory.id);
  assert(await stored.photos[0].blob.text() === 'fixture', 'Memory photo did not persist');
  assert(await snapshot.bottles[0].bottle.photo.blob.text() === 'fixture', 'Bottle photo did not persist');
  assert(stored.pending.token === 'retry', 'Pending operation did not persist');
  assert(!snapshot.publications.length, 'Publication exists after failed attempt');
  passed.push('Persisted record, blobs and retry intent after reopening');

  await Promise.all([store.finishPublication(memory.id, 'retry'), store.finishPublication(memory.id, 'retry')]);
  snapshot = await store.snapshot();
  assert(snapshot.publications.length === 1, 'Retry duplicated the publication');
  assert(snapshot.publications[0].content.location === 'Priorat', 'Location projection is incorrect');
  assert(!snapshot.memories.find(({ id }) => id === memory.id).pending, 'Retry remains pending');
  passed.push('Concurrent retries create one publication');

  await store.saveMemory({ ...memory, title: 'Edited' }, { ...sharing, precision: 'exact' }, 'edit');
  await store.finishPublication(memory.id, 'retry');
  assert((await store.snapshot()).publications[0].content.title === '', 'Stale retry exposed draft');
  await store.finishPublication(memory.id, 'edit');
  snapshot = await store.snapshot();
  assert(snapshot.publications.length === 1 && snapshot.publications[0].content.title === 'Edited', 'Edit did not update publication');
  assert(snapshot.publications[0].content.location === 'Exact fixture, Priorat', 'Exact location missing');
  const publicExact = { audience: 'public', precision: 'exact' };
  for (const restriction of [{ ...publicExact, precision: 'region' }, { ...publicExact, audience: 'followers' },
    { ...publicExact, precision: 'none' }, null]) {
    await saveMemoryAndPublication(store, memory, publicExact, 'public');
    await store.saveMemory(memory, restriction, 'restrict');
    snapshot = await store.snapshot();
    assert(!snapshot.publications.length, 'Previous projection visible between transactions');
    let stale;
    try { await store.saveMemory(memory, publicExact, 'stale', 'publication'); }
    catch (error) { stale = error; }
    assert(stale?.message === 'La publicació ja no existeix.', 'Old publication edit replaced a pending restriction');
    await store.finishPublication(memory.id, 'restrict');
    const [updated] = (await store.snapshot()).publications;
    assert(restriction ? updated.sharing.audience === restriction.audience && updated.sharing.precision === restriction.precision
      : !updated, 'Retry did not respect restricted sharing');
  }
  passed.push('Restrictions take effect before publication completes');
  await store.saveMemory(memory, sharing, 'withdrawn');
  await store.withdraw(memory.id);
  await store.finishPublication(memory.id, 'withdrawn');
  snapshot = await store.snapshot();
  assert(!snapshot.publications.length, 'Withdrawn publication recreated');
  assert(snapshot.memories.some(({ id }) => id === memory.id), 'Withdrawal removed the record');
  passed.push('Editing, stale retry protection and withdrawal');

  await saveMemoryAndPublication(store, memory, sharing, 'delete');
  const other = await openCollection(name);
  try {
    for (const target of ['publication', 'memory']) {
      if (target === 'publication') await other.withdraw(memory.id);
      else await other.deleteMemory(memory.id);
      let failure;
      try {
        await saveMemoryAndPublication(store, { ...memory, title: 'Stale' }, sharing, 'stale', target);
      } catch (error) { failure = error; }
      assert(failure?.message === (target === 'memory' ? 'El record ja no existeix.' : 'La publicació ja no existeix.'),
        `Stale edit recreated a deleted ${target}`);
      snapshot = await store.snapshot();
      const current = snapshot.memories.find(({ id }) => id === memory.id);
      assert(!snapshot.publications.length && (target === 'memory' ? !current : current?.title === '' && !current.pending),
        'Stale edit wrote data');
    }
  } finally { other.close(); }
  passed.push('Stale edits after withdrawal and deletion in another tab');
  await saveMemoryAndPublication(store, memory, sharing, 'delete');
  await store.deleteMemory(memory.id);
  snapshot = await store.snapshot();
  assert(!snapshot.publications.length && !snapshot.memories.some(({ id }) => id === memory.id), 'Memory deletion left linked data');
  await saveMemoryAndPublication(store, memory, sharing, 'cascade');
  await store.deleteBottle(view);
  snapshot = await store.snapshot();
  assert(!snapshot.publications.length && !snapshot.memories.some(({ bottleId }) => bottleId === view.bottle.id),
    'Bottle deletion left linked data');
  passed.push('Deletion operations cascade');

  function scan(id, vintage, origin) {
    return {
      product: { id: `${id}-product`, name: 'Cuvée de prova', producer: 'Marca de prova', origin },
      edition: { id: `${id}-edition`, productId: `${id}-product`, vintage },
      variant: { id: `${id}-variant`, editionId: `${id}-edition`, volume: 750 },
      bottle: { id, variantId: `${id}-variant`, photo, addedAt: '2025-05-19' },
    };
  }
  const first = scan('scan-first', '2024', 'Original');
  const repeat = scan('scan-repeat', '2024', 'Different');
  const firstMemory = { ...memory, id: 'scan-memory-first' };
  const repeatMemory = { ...memory, id: 'scan-memory-repeat' };
  const finish = store.finishPublication;
  store.finishPublication = async () => { throw new Error('Simulated publication failure'); };
  await Promise.all([store.saveScan(first, firstMemory, sharing), store.saveScan(repeat, repeatMemory, sharing)]);
  snapshot = await store.snapshot();
  assert(snapshot.bottles.some(({ bottle, product }) => bottle.id === first.bottle.id && product.origin === 'Original'), 'Original bottle changed');
  assert(!snapshot.bottles.some(({ bottle }) => bottle.id === repeat.bottle.id), 'Concurrent scans duplicated a bottle');
  assert(snapshot.memories.filter(({ bottleId }) => bottleId === first.bottle.id).length === 2, 'Repeated scan lost a memory');
  assert(snapshot.memories.find(({ id }) => id === repeatMemory.id).pending, 'Failed publication lost its retry intent');
  store.finishPublication = finish;
  await Promise.all([store.saveScan(repeat, repeatMemory, sharing), store.saveScan(repeat, repeatMemory, sharing)]);
  snapshot = await store.snapshot();
  assert(snapshot.memories.filter(({ bottleId }) => bottleId === first.bottle.id).length === 2, 'Retry duplicated a memory');
  assert(snapshot.publications.filter(({ memoryId }) => memoryId === repeatMemory.id).length === 1, 'Retry duplicated publication');

  const another = scan('scan-another', '2023');
  await store.saveScan(another, { ...memory, id: 'scan-memory-another' }, null);
  try {
    await store.saveBottle({ ...another, edition: { ...another.edition, vintage: '2024' } });
    throw new Error('Duplicate edit succeeded');
  } catch (error) {
    assert(error instanceof DuplicateBottleError, 'Duplicate edit failed for the wrong reason');
  }
  const incomplete = scan('scan-incomplete');
  const incompleteMemory = { ...memory, id: 'scan-memory-incomplete' };
  try {
    await store.saveScan(incomplete, incompleteMemory, null);
    throw new Error('Unconfirmed candidate succeeded');
  } catch (error) {
    assert(error instanceof BottleChoiceError, 'Unconfirmed candidate failed for the wrong reason');
  }
  snapshot = await store.snapshot();
  assert(!snapshot.bottles.some(({ bottle }) => bottle.id === incomplete.bottle.id), 'Failed save left a bottle');
  assert(!snapshot.memories.some(({ id }) => id === incompleteMemory.id), 'Failed save left a memory');
  await store.saveScan(incomplete, incompleteMemory, null, another.bottle.id);
  assert((await store.snapshot()).memories.find(({ id }) => id === incompleteMemory.id).bottleId === another.bottle.id,
    'Explicit choice did not attach the memory');
  await store.saveScan(incomplete, { ...incompleteMemory, id: 'scan-memory-new' }, null, null);
  assert((await store.snapshot()).bottles.some(({ bottle }) => bottle.id === incomplete.bottle.id), 'Explicit new bottle was not saved');
  const atomic = scan('scan-atomic', '2022');
  const add = IDBObjectStore.prototype.add;
  try {
    IDBObjectStore.prototype.add = function () { throw new Error('Simulated record write failure'); };
    await store.saveScan(atomic, { ...memory, id: 'scan-memory-atomic' }, null, null);
    throw new Error('Unexpected successful scan');
  } catch (error) {
    assert(error.message === 'Simulated record write failure', 'Unexpected atomic scan error');
  } finally {
    IDBObjectStore.prototype.add = add;
  }
  assert(!(await store.snapshot()).bottles.some(({ bottle }) => bottle.id === atomic.bottle.id),
    'Failed record write left its new bottle');
  passed.push('Atomic scans, concurrent matches, retries, vintage, duplicate edit and explicit choices');

  const rootElement = document.createElement('div');
  const root = createRoot(rootElement);
  const existing = (await store.snapshot()).memories.find(({ id }) => id === firstMemory.id);
  const attempted = Promise.withResolvers();
  let reads = 0;
  async function refresh() {
    if (++reads === 1) {
      await store.saveMemory({ ...existing, title: 'Later edit' }, null, 'later');
      attempted.resolve();
      throw new Error('Simulated read failure');
    }
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(() => root.render(createElement(SessionContext, { value: {} }, createElement(MemoryForm, { view: first, existing, store, refresh }))));
    await act(async () => {
      rootElement.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await attempted.promise;
    });
    assert(!rootElement.querySelector('[role="alert"]') && reads === 2, 'Read failure reported as a failed save');
    assert((await store.snapshot()).memories.find(({ id }) => id === existing.id).title === 'Later edit',
      'Retry overwrote a later edit');
  } finally {
    act(() => root.unmount());
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
  passed.push('Refresh retry does not resubmit a saved form');

  const white = scan('white', '2024');
  const strong = scan('strong', '2024');
  white.product.category = 'white';
  white.variant.abv = 0;
  strong.product.category = 'red';
  strong.variant.abv = 14;
  first.product.category = 'red';
  first.variant.abv = 0;
  await legacyCollection(first, { ...repeat, bottle: { ...repeat.bottle, addedAt: '2025-05-20' } }, memory, white, strong);
  const legacy = await openCollection(legacyName);
  try {
    const before = await legacy.snapshot();
    for (const view of [white, strong]) {
      assert(before.bottles.some(({ bottle }) => bottle.id === view.bottle.id), 'Legacy conflict merged');
      await legacy.deleteBottle(view);
    }
    const migrated = await legacy.snapshot();
    assert(migrated.bottles.length === 1 && migrated.bottles[0].product.origin === 'Original', 'Legacy bottles were not grouped');
    assert(migrated.aliases.get(repeat.bottle.id) === first.bottle.id, 'Legacy link did not resolve');
    assert(migrated.memories.length === 2 && migrated.memories.every(({ bottleId }) => bottleId === first.bottle.id),
      'Legacy memories were not kept together');
    assert(migrated.publications[0].bottleId === first.bottle.id, 'Legacy publication lost its bottle');
    await legacy.deleteBottle(migrated.bottles[0]);
    const deleted = await legacy.snapshot();
    assert(!deleted.bottles.length && !deleted.aliases.size && !deleted.memories.length && !deleted.publications.length,
      'Deleting a legacy group left linked data');
  } finally { legacy.close(); }
  passed.push('Legacy duplicates retain links, records and publications');

  const favorites = await openCollection(`${name}-favorites`);
  try {
    const order = async () => (await favorites.snapshot()).bottles.filter(({ bottle }) => bottle.favorite !== undefined)
      .sort((one, other) => one.bottle.favorite - other.bottle.favorite).map(({ bottle }) => bottle.id).join();
    const [one, two, three] = (await favorites.snapshot()).bottles;
    await favorites.setFavorites([three.bottle.id, one.bottle.id, 'missing']);
    assert(await order() === `${three.bottle.id},${one.bottle.id}`, 'Favourites lost their order');
    await favorites.setFavorites([one.bottle.id, two.bottle.id, three.bottle.id]);
    await favorites.deleteBottle(two);
    assert(await order() === `${one.bottle.id},${three.bottle.id}`, 'A deleted bottle stayed as a favourite');
  } finally { favorites.close(); indexedDB.deleteDatabase(`${name}-favorites`); }
  passed.push('Favourites keep their order and leave with their bottle');

  const labelled = await openCollection(`${name}-labels`);
  try {
    const picture = (id) => ({ id, blob: new Blob([id], { type: 'image/jpeg' }) });
    const scan = (id, bottle) => ({
      product: { id: `${id}-product`, name: 'Labels fixture', category: 'wine' }, edition: { id: `${id}-edition`, productId: `${id}-product` },
      variant: { id: `${id}-variant`, editionId: `${id}-edition` }, bottle: { id, variantId: `${id}-variant`, addedAt: '2025-05-19', ...bottle },
    });
    const note = (id) => ({ id, bottleId: 'old', title: '', comment: '', date: '2025-05-19', place: { region: '', exact: '' }, photos: [] });
    const read = async () => (await labelled.snapshot()).bottles.find(({ bottle }) => bottle.id === 'old');
    await labelled.saveBottle(scan('old', { photo: picture('own') }));
    assert(!(await read()).bottle.labels, 'A bottle without labels gained them');
    await labelled.saveScan(scan('again', { photo: picture('new'), labels: { front: picture('front') } }), note('labels-one'), null);
    await labelled.saveScan(scan('more', { labels: { front: picture('other'), back: picture('back') } }), note('labels-two'), null);
    const kept = await read();
    assert(kept.bottle.photo.id === 'own' && kept.bottle.labels.front.id === 'front' && await kept.bottle.labels.back.blob.text() === 'back',
      'A repeated scan replaced or lost pictures');
    assert((await labelled.snapshot()).memories.every(({ photos }) => !photos.length), 'Label pictures reached the records');
    await labelled.saveBottle({ ...kept, bottle: { ...kept.bottle, labels: { front: picture('edited') } } });
    const edited = (await read()).bottle.labels;
    assert(edited.front.id === 'edited' && !edited.back, 'Edited labels did not persist');
    const { bottle: photographed } = await read(), look = { glass: '#102030' };
    await labelled.setAppearance(kept.bottle, { glass: '#ffffff' });
    assert(!(await read()).bottle.appearance, 'The look of an earlier photo was kept');
    await labelled.setAppearance(photographed, look);
    const { appearance: _, ...edit } = (await read()).bottle;
    await labelled.saveBottle({ ...await read(), bottle: { ...edit, favorite: 0 } });
    assert((await read()).bottle.appearance.glass === look.glass, 'Editing lost the look that was read meanwhile');
    await labelled.saveScan(scan('same', { photo: picture('third') }), note('labels-three'), null);
    assert((await read()).bottle.appearance.glass === look.glass, 'A repeated scan lost the look');
    await labelled.saveBottle({ ...await read(), bottle: { ...edit, photo: picture('retaken') } });
    assert(!(await read()).bottle.appearance, 'A new photo kept the old look');
    const behind = { ...picture('flat-back'), bottom: 0.2, top: 0.5, width: 0.8 }, label = { ...picture('flat-front'), bottom: 0.2, top: 0.5, width: 0.8 };
    const put = async (change) => { const view = await read(); await labelled.saveBottle({ ...view, bottle: { ...view.bottle, ...change } }); };
    const backOf = async () => { const { appearance, backRead } = (await read()).bottle; return `${appearance?.backLabel?.id}/${backRead}/${appearance?.label?.id}`; };
    await put({ labels: { front: picture('edited'), back: picture('b1') }, appearance: { label } });
    const { bottle: before } = await read();
    await labelled.setBackLabel(before, behind);
    assert(await backOf() === 'flat-back/b1/flat-front' && await (await read()).bottle.appearance.backLabel.blob.text() === 'flat-back', 'The label behind was not added to the look');
    await labelled.saveBottle({ ...await read(), bottle: { ...before, favorite: 1 } });
    assert(await backOf() === 'flat-back/b1/flat-front', 'Editing lost the label behind that was read meanwhile');
    await put({ labels: { front: picture('edited'), back: picture('b2') } });
    assert(await backOf() === 'undefined/undefined/flat-front', 'Another back photo kept the label of the earlier one');
    await labelled.setBackLabel(before, behind);
    assert(await backOf() === 'undefined/undefined/flat-front', 'The label of an earlier back photo was added');
    await labelled.setBackLabel((await read()).bottle);
    assert(await backOf() === 'undefined/b2/flat-front', 'A back that cannot be read would be tried for ever');
    await labelled.forgetBackRead(['other']);
    assert(await backOf() === 'undefined/b2/flat-front', 'The back of another bottle was forgotten');
    await labelled.forgetBackRead();
    assert(await backOf() === 'undefined/undefined/flat-front', 'A back without a label would not be looked at again');
    await labelled.setBackLabel((await read()).bottle, behind);
    await labelled.forgetBackRead();
    assert(await backOf() === 'flat-back/b2/flat-front', 'A label behind that was found was forgotten');
    await labelled.saveScan(scan('fourth', { labels: { back: picture('b3') } }), note('labels-four'), null);
    assert(await backOf() === 'flat-back/b2/flat-front', 'A repeated scan lost the label behind');
    await put({ labels: { front: picture('edited') } });
    assert(await backOf() === 'undefined/undefined/flat-front', 'The label behind outlived its photo');
    await labelled.deleteBottle(kept);
    assert(!await read(), 'A deleted bottle kept its labels');
    await labelled.setAppearance(photographed, look);
    assert(!await read(), 'A look brought a deleted bottle back');
  } finally { labelled.close(); indexedDB.deleteDatabase(`${name}-labels`); }
  passed.push('The look stays with its photos');
  passed.push('Label pictures persist, edit and leave with their bottle, and old bottles work without them');

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  const metadata = Uint8Array.from([255, 225, 0, 16, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 0, 0, 0, 0]);
  const input = new File([bytes.slice(0, 2), metadata, bytes.slice(2)], 'fixture.jpg', { type: 'image/jpeg' });
  assert((await input.text()).includes('Exif'), 'Fixture lacks EXIF marker');
  const cleaned = await cleanPhoto(input);
  assert(cleaned.blob.type === 'image/jpeg' && !(await cleaned.blob.text()).includes('Exif'), 'EXIF marker survived recoding');
  passed.push('JPEG recoding strips EXIF');

  result.dataset.status = 'passed';
  result.textContent = passed.join('\n');
} catch (error) {
  result.dataset.status = 'failed';
  result.textContent = error.stack;
} finally {
  store?.close();
  indexedDB.deleteDatabase(name);
  indexedDB.deleteDatabase(legacyName);
}
