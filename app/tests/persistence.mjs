import { openCollection, saveMemoryAndPublication } from '../src/storage.ts';
import { cleanPhoto } from '../src/photos.ts';

const name = `bottlearium-test-${crypto.randomUUID()}`;
const result = document.getElementById('result');
let store;
const passed = [];

function assert(value, message) {
  if (!value) throw new Error(message);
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
  await store.saveMemory(memory, sharing, 'withdrawn');
  await store.withdraw(memory.id);
  await store.finishPublication(memory.id, 'withdrawn');
  snapshot = await store.snapshot();
  assert(!snapshot.publications.length, 'Withdrawn publication recreated');
  assert(snapshot.memories.some(({ id }) => id === memory.id), 'Withdrawal removed the record');
  passed.push('Editing, stale retry protection and withdrawal');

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
}
