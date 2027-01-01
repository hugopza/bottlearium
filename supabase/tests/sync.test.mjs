// Two devices and one account: app/src/social/sync.ts over the local database.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { isWaiting, lacksBack } from '../../app/src/bottleLook.ts';
import { exampleBottles } from '../../app/src/examples.ts';
import { openCollection, saveMemoryAndPublication } from '../../app/src/storage.ts';
import { bringTo, openBase, sharedIn } from '../../app/src/social/sync.ts';
import { openDatabase } from './database.mjs';
import { bottle, connect, image, memory } from './network.mjs';

let d;
before(async () => { d = await openDatabase(); });
after(() => d.close());
const uuid = () => crypto.randomUUID();
const own = (id) => !id.startsWith('example-');
const region = { audience: 'public', precision: 'region' }, exact = { audience: 'public', precision: 'exact' };

/** A device of the account, or without anybody signed in. */
async function device(account, name = uuid()) {
  const base = await openBase(account, name);
  return {
    name, base, store: base.store,
    run: (state) => base.sync(connect(d, account, state).own),
    pending: () => base.pending(),
    async remember(entry, sharing = null) {
      assert.ok(await saveMemoryAndPublication(base.store, entry, sharing));
      return entry;
    },
    close: () => base.close(),
  };
}
/** What the person has, in a form that can be compared between devices. */
async function contents({ store }) {
  const { bottles, memories, publications } = await store.snapshot();
  const rank = bottles.filter(({ bottle }) => bottle.favorite !== undefined).sort((a, b) => a.bottle.favorite - b.bottle.favorite);
  return {
    bottles: bottles.filter(({ bottle: { id } }) => own(id)).map((view) => [view, view.bottle]).map(([view, { photo, labels, appearance }]) => [view.product.name, view.product.category,
      view.edition.vintage, view.variant.volume, photo?.id, labels?.front?.id, labels?.back?.id, appearance?.label?.id, appearance?.backLabel?.id, appearance?.glass, rank.indexOf(view)]).sort(),
    memories: memories.filter(({ id }) => own(id)).map(({ id, title, place, photos }) => {
      const publication = publications.find(({ memoryId }) => memoryId === id);
      return [id, title, place.exact, photos.map((photo) => photo.id), publication?.sharing, publication?.content.location, place.point, publication?.content.where];
    }).sort(),
  };
}
const names = async (it) => (await contents(it)).bottles.map(([name]) => name);
const titles = async (it) => (await contents(it)).memories.map(([, title]) => title).sort();
async function pair(handle) {
  const account = await d.person(handle);
  return [await device(account), await device(account), account];
}
/** Does something else right after the first request of that name, or before it. */
function once(call, work, when = 'after') {
  let done = false;
  return { async [when](path) { if (done || !path.endsWith(call)) return; done = true; await work(); } };
}
const settled = async (...devices) => {
  for (const it of devices) assert.deepEqual([(await it.run()).changed, await it.pending()], [false, 0]);
  assert.deepEqual(await contents(devices[0]), await contents(devices.at(-1)));
};

async function fill(it) {
  const front = image();
  const wine = bottle('Alfa', { photo: image(), labels: { front, back: image() }, favorite: 1, appearance: { label: { ...image(), bottom: 0.1, top: 0.4, width: 1 }, backLabel: { ...image(), bottom: 0.1, top: 0.3, width: 0.8 }, glass: '#abcdef' } });
  const rum = bottle('Beta', { favorite: 0 });
  await it.store.saveBottle(wine);
  await it.store.saveBottle(rum);
  const shared = await it.remember(memory(wine.bottle.id, { title: 'Shared', photos: [front, image()] }), region);
  const diary = await it.remember(memory(rum.bottle.id, { title: 'Diary' }));
  // Only the collection of nobody has the examples.
  const { product, edition, variant } = exampleBottles[0], own = bottle(product.name);
  const there = (await it.store.snapshot()).bottles.some(({ bottle: { id } }) => id === exampleBottles[0].bottle.id);
  assert.equal(there, it.base.person === null);
  if (!there) await it.store.saveBottle({ ...own, product: { ...product, id: own.product.id }, edition: { ...edition, id: own.edition.id, productId: own.product.id }, variant: { ...variant, id: own.variant.id, editionId: own.edition.id } });
  await it.remember(memory(there ? exampleBottles[0].bottle.id : own.bottle.id, { title: 'On an example' }));
  return { wine, rum, shared, diary };
}
/** Once it has a memory, it is one more bottle of the person. */
const example = exampleBottles[0].product.name;

test('a new phone gets everything, however often either side is cut short', async () => {
  const [old, phone, account] = await pair('moving');
  const { shared } = await fill(old);
  assert.equal(await old.pending(), 13); // Three bottles, three memories, the favourites and six images.
  for (const it of [old, phone]) {
    for (let cutAfter = 1; ; cutAfter += 1) {
      try { await it.run({ cutAfter }); break; } catch (error) { if (cutAfter > 60) throw error; }
    }
  }
  await settled(old, phone);
  assert.deepEqual(await names(phone), ['Alfa', 'Beta', example]);
  assert.deepEqual(await titles(phone), ['Diary', 'On an example', 'Shared']);
  const { memories, publications, bottles } = await phone.store.snapshot();
  assert.equal(memories.find(({ id }) => id === shared.id).photos.length, 2);
  assert.ok(memories.find(({ id }) => id === shared.id).photos[0].blob instanceof Blob);
  assert.deepEqual([publications[0].sharing, publications[0].content.location], [region, 'Priorat']);
  assert.equal(bottles.filter(({ product }) => product.name === exampleBottles[0].product.name).length, 1);
  const { rows: [count] } = await d.db.query(`select (select count(*)::int from bottles where owner_id = $1) as bottles,
    (select count(*)::int from storage.objects where starts_with(name, $1::text)) as files`, [account]);
  assert.deepEqual(count, { bottles: 3, files: 6 });
});

test('changes and deletions made offline survive closing the app, are counted, and nothing deleted returns', async () => {
  const [a, b, account] = await pair('offline');
  const { wine, diary } = await fill(a);
  await a.run();
  await b.run();
  await a.store.deleteBottle((await a.store.snapshot()).bottles.find(({ bottle: { id } }) => id === wine.bottle.id));
  await a.remember({ ...diary, title: 'Offline' });
  a.close();
  const again = await device(account, a.name);
  assert.equal(await again.pending(), 4); // The bottle, its memory, the edit and the favourites.
  await assert.rejects(again.run({ cutAfter: 2 }));
  await again.run();
  assert.deepEqual(await names(again), ['Beta', example]);
  await b.run();
  await settled(again, b);
  assert.deepEqual([await names(b), await titles(b)], [['Beta', example], ['Offline', 'On an example']]);
});

test('a deletion cut before reaching the notes of this device still wins', async () => {
  const [a, b] = await pair('cutdelete');
  const wine = bottle('Alfa');
  await a.store.saveBottle(wine);
  const note = await a.remember(memory(wine.bottle.id));
  // The memory arrives, but the answer does not.
  await assert.rejects(a.run({ async after(path) { if (path.endsWith('save_memory')) throw new TypeError('fetch failed'); } }));
  await a.store.deleteMemory(note.id);
  await a.run();
  await b.run();
  assert.deepEqual([await titles(a), await titles(b)], [[], []]);
});

test('a save that arrives after its memory was deleted does not bring it back', async () => {
  const [a, b] = await pair('latesave');
  const wine = bottle('Alfa'), held = [];
  await a.store.saveBottle(wine);
  await a.run();
  const note = await a.remember(memory(wine.bottle.id), exact);
  await assert.rejects(a.run({ delay: (path, deliver) => path.endsWith('save_memory') && held.push(deliver) }));
  await a.store.deleteMemory(note.id);
  await a.run();
  await held[0]();
  await b.run();
  await settled(a, b);
  assert.deepEqual(await titles(b), []);
});

test('a deletion on another device also reaches one whose upload was cut before noting it', async () => {
  const [a, b] = await pair('cutupload');
  const wine = bottle('Alfa');
  await a.store.saveBottle(wine);
  await a.remember(memory(wine.bottle.id));
  await assert.rejects(a.run({ async after(path) { if (path.endsWith('save_memory')) throw new TypeError('fetch failed'); } }));
  await b.run();
  await b.store.deleteMemory((await b.store.snapshot()).memories.find(({ id }) => own(id)).id);
  await b.run();
  await a.run();
  assert.deepEqual([await titles(a), await titles(b)], [[], []]);
});

test('edited on both: the last to sync stays; deleted on one: deleted', async () => {
  const [a, b] = await pair('conflict');
  const { rum, diary, shared } = await fill(a);
  await a.run();
  await b.run();
  await a.remember({ ...diary, title: 'From A' });
  await b.remember({ ...diary, title: 'From B' });
  await a.run();
  await b.run();
  await a.run();
  assert.ok((await titles(a)).includes('From B'));
  await settled(a, b);

  await a.store.deleteMemory(shared.id);
  await b.remember({ ...shared, title: 'Too late' });
  await a.run();
  await b.run();
  assert.ok(!(await titles(b)).includes('Too late'));
  await a.run();
  await settled(a, b);

  // A bottle deleted on A had got a new memory on B: only that one stays.
  await b.remember(memory(rum.bottle.id, { title: 'Unseen' }));
  await b.run();
  await a.store.deleteBottle((await a.store.snapshot()).bottles.find(({ bottle: { id } }) => id === rum.bottle.id));
  await a.run();
  await b.run();
  await settled(a, b);
  assert.deepEqual([await names(a), await titles(a)], [['Alfa', 'Beta', example], ['On an example', 'Unseen']]);

  // The same, when the new memory had not been uploaded yet.
  await b.remember(memory(rum.bottle.id, { title: 'Not yet' }));
  await a.store.deleteBottle((await a.store.snapshot()).bottles.find(({ bottle: { id } }) => id === rum.bottle.id));
  await a.run();
  await b.run();
  await a.run();
  assert.deepEqual([await names(a), await titles(a)], [['Alfa', 'Beta', example], ['Not yet', 'On an example']]);
  await settled(a, b);
});

test('in a conflict the more private sharing stays, and an old device never widens it', async () => {
  const [a, b, account] = await pair('sharing');
  const { shared } = await fill(a);
  const post = async () => (await d.db.query('select title, location from posts where author_id = $1 and title <> $2', [account, 'Diary'])).rows;
  await a.remember(shared, exact);
  await a.run();
  await b.run();
  await a.remember(shared, region);
  await a.run();
  await b.remember({ ...shared, title: 'Edited on B' }, exact);
  await b.run();
  assert.deepEqual(await post(), [{ title: 'Edited on B', location: 'Priorat' }]);
  await a.run();
  await settled(a, b);
  await a.remember({ ...shared, title: 'Edited on B' });
  await b.remember({ ...shared, title: 'Again' }, { audience: 'followers', precision: 'none' });
  await a.run();
  await b.run();
  assert.deepEqual(await post(), []);
  await a.run();
  await settled(a, b);
});

test('a change by another device in the middle is read again, not written over', async () => {
  const [a, b, account] = await pair('middle');
  const { shared } = await fill(a);
  await a.remember(shared, exact);
  await a.run();
  await b.run();
  await b.remember({ ...shared, title: 'Edited on B' }, exact);
  let once = true;
  await b.run({ async before(path) {
    if (!path.endsWith('save_memory') || !once) return;
    once = false;
    await a.remember(shared);
    await a.run();
  } });
  assert.deepEqual((await d.db.query('select 1 from posts where author_id = $1', [account])).rows, []);
  await a.run();
  assert.ok((await titles(a)).includes('Edited on B'));
  await settled(a, b);
});

test('an edit made here while syncing is never lost', async () => {
  const [a, b] = await pair('typing');
  const { diary, rum } = await fill(a);
  await a.run();
  await b.run();
  await a.remember({ ...diary, title: 'From A' });
  await a.store.saveBottle({ ...rum, product: { ...rum.product, origin: 'Cuba' } });
  await a.run();
  await b.run();
  await a.remember({ ...diary, title: 'Second' });
  await a.run();
  await b.run(once('my_collection', () => b.remember({ ...diary, title: 'Typed on B' })));
  assert.deepEqual([(await titles(b)).includes('Typed on B'), await b.pending()], [true, 0]);
  // While it is being saved: that text is for the next time.
  await b.remember({ ...diary, title: 'Third' });
  await b.run(once('save_memory', () => b.remember({ ...diary, title: 'Typed on B' })));
  assert.deepEqual([(await titles(b)).includes('Typed on B'), await b.pending()], [true, 1]);
  await b.run();
  await a.run();
  assert.ok((await titles(a)).includes('Typed on B'));
  await settled(a, b);
});

test('the same bottle added on two devices is one, completed with both', async () => {
  const [a, b] = await pair('twins');
  const first = bottle('Gamma'), second = bottle(' GÀMMA ');
  first.product.origin = 'Priorat';
  second.variant.abv = 13.5;
  await a.store.saveBottle(first);
  await b.store.saveBottle(second);
  await b.remember(memory(second.bottle.id, { title: 'Mine' }));
  await a.run();
  await b.run();
  await a.run();
  await b.run();
  for (const it of [a, b]) {
    const bottles = (await it.store.snapshot()).bottles.filter(({ bottle: { id } }) => own(id));
    assert.deepEqual(bottles.map(({ product, variant }) => [product.origin, variant.abv]), [['Priorat', 13.5]]);
    assert.deepEqual(await titles(it), ['Mine']);
  }
  await settled(a, b);
});

test('favourites follow the last change, and on a new device those of both are kept', async () => {
  const [a, b] = await pair('stars');
  const { wine, rum } = await fill(a);
  await a.run();
  const own = bottle('Own', { favorite: 0 });
  await b.store.saveBottle(own);
  await b.run();
  const order = async ({ store }) => (await store.snapshot()).bottles.filter(({ bottle }) => bottle.favorite !== undefined)
    .sort((x, y) => x.bottle.favorite - y.bottle.favorite).map(({ product }) => product.name);
  assert.deepEqual(await order(b), ['Beta', 'Alfa', 'Own']);
  await b.store.setFavorites([wine.bottle.id, own.bottle.id]);
  assert.equal(await b.pending(), 1);
  await b.run();
  await a.run();
  assert.deepEqual(await order(a), ['Alfa', 'Own']);
  await a.store.setFavorites([rum.bottle.id]);
  await a.run();
  await b.run();
  assert.deepEqual(await order(b), ['Beta']);
  await settled(a, b);
});

test('a browser that loses its collection gets it back instead of deleting it everywhere', async () => {
  const [a, b, account] = await pair('evicted');
  await fill(a);
  await a.run();
  a.close();
  await new Promise((resolve, reject) => { const gone = indexedDB.deleteDatabase(a.name); gone.onsuccess = resolve; gone.onerror = reject; });
  const again = await device(account, a.name);
  await again.run();
  await b.run();
  assert.deepEqual(await names(again), ['Alfa', 'Beta', example]);
  assert.deepEqual((await contents(again)).bottles, (await contents(b)).bottles);
});

test('one rejected item stays here, counted, and does not stop the rest', async () => {
  const [a, b] = await pair('rejected');
  const bad = bottle('x'.repeat(200)), good = bottle('Good', { photo: image('broken') });
  await a.store.saveBottle(bad);
  await a.store.saveBottle(good);
  const lost = await a.remember(memory(bad.bottle.id));
  const { failed } = await a.run();
  assert.deepEqual([...failed].sort(), [bad.bottle.id, good.bottle.photo.id, lost.id].sort());
  assert.equal(await a.pending(), 3);
  await b.run();
  assert.deepEqual(await names(b), ['Good']);
  assert.ok((await a.store.snapshot()).bottles.find(({ bottle: { id } }) => id === good.bottle.id).bottle.photo);
});

const posts = async (account) => (await d.db.query('select title, location, photo_ids from posts where author_id = $1 order by title', [account])).rows;
const lose = (call) => ({ async after(path) { if (path.endsWith(call)) throw new TypeError('fetch failed'); } });
const bottleOf = async ({ store }, id) => (await store.snapshot()).bottles.find((view) => view.bottle.id === id);

test('nothing is written for another person, whoever signs in halfway', async () => {
  const [a, , account] = await pair('halfway');
  const other = await d.person('intruder');
  await fill(a);
  const rows = async () => (await d.db.query(`select (select count(*)::int from bottles where owner_id = $1) + (select count(*)::int from memories where owner_id = $1)
    + (select count(*)::int from storage.objects where starts_with(name, $1::text)) + (select count(*)::int from favorites where owner_id = $1)
    + (select count(*)::int from photos where owner_id = $1) as count`, [other])).rows[0].count;
  // The session changes before each of the requests in turn, uploads included.
  for (let turn = 0; ; turn += 1) {
    const mine = connect(d, account).own, theirs = connect(d, other, {}, account).own;
    let calls = 0, switched = false;
    const own = Object.fromEntries(Object.keys(mine).map((name) => [name, (...args) => {
      switched ||= calls++ === turn;
      return (switched ? theirs : mine)[name](...args);
    }]));
    const run = a.base.sync(own);
    if (turn > 60) assert.fail();
    const failed = await run.then(() => false, (error) => { assert.equal(error.message, 'other_person'); return true; });
    assert.equal(await rows(), 0);
    if (!failed) break;
  }
});

test('a lost answer never brings back what was withdrawn, there or here', async () => {
  const [a, b, account] = await pair('lostanswer');
  const { diary, shared } = await fill(a);
  await a.remember(shared);
  await a.run();
  await b.run();
  for (const [withdrawer, other] of [[b, a], [a, b]]) {
    await a.remember(diary, exact);
    await assert.rejects(a.run(lose('save_memory')));
    assert.equal((await posts(account)).length, 1);
    if (withdrawer === b) await b.run();
    await withdrawer.remember(diary);
    await withdrawer.run();
    assert.deepEqual(await posts(account), []);
    await other.run();
    assert.deepEqual(await posts(account), []);
    await withdrawer.run();
    await settled(a, b);
  }
});

test('sharing is still possible after another device edits the text or an answer is lost', async () => {
  const [a, b, account] = await pair('stillshares');
  const { diary, shared } = await fill(a);
  await a.remember(shared);
  await a.run();
  await b.run();
  await b.remember({ ...diary, title: 'Edited on B' });
  await b.run();
  await a.remember({ ...diary, title: 'Shared on A' }, region);
  await a.run();
  assert.deepEqual((await posts(account)).map(({ title }) => title), ['Shared on A']);
  await b.run();
  await settled(a, b);
  await a.remember({ ...diary, title: 'Again' });
  await assert.rejects(a.run(lose('save_memory')));
  await a.run();
  await a.remember({ ...diary, title: 'Again' }, region);
  await assert.rejects(a.run(lose('save_memory')));
  // Its own save is not somebody else's narrower choice.
  await a.remember({ ...diary, title: 'Again' }, exact);
  await a.run();
  assert.deepEqual((await posts(account)).map(({ location }) => location), ['Secret 1, Priorat']);
});

test('no original is ever shared: replaced before the first sync, on a rejected bottle, or scanned for one already here', async () => {
  const [a, , account] = await pair('originals');
  const [first, front, scanned, plain] = [image(), image(), image(), image()];
  const wine = bottle('Alfa', { photo: first });
  await a.store.saveBottle(wine);
  await a.store.saveBottle({ ...wine, bottle: { ...wine.bottle, photo: image() } });
  await a.store.saveScan(bottle('Alfa', { photo: scanned }), memory(wine.bottle.id, { title: 'Scan', photos: [scanned] }), region, null);
  const bad = bottle('Beta');
  await a.store.saveBottle(bad);
  await a.remember(memory(wine.bottle.id, { title: 'First', photos: [first, plain] }), region);
  await a.run();
  await a.store.saveBottle({ ...bad, product: { ...bad.product, name: 'y'.repeat(200) }, bottle: { ...bad.bottle, labels: { front } } });
  await a.remember(memory(bad.bottle.id, { title: 'Second', photos: [front, plain] }), region);
  await a.run();
  assert.deepEqual((await posts(account)).map(({ title, photo_ids }) => [title, photo_ids]), [['First', [plain.id]], ['Scan', []], ['Second', [plain.id]]]);
  const stranger = await d.person('stranger');
  const visible = (await d.rows(stranger, 'select name from storage.objects where starts_with(name, $1)', [account])).map(({ name }) => name);
  assert.deepEqual(visible, [`${account}/${plain.id}`]);
});

test('an original stays private when its bottle goes, or when it is removed from it, before or during the first sync', async () => {
  const [a, , account] = await pair('goneoriginals');
  const [first, second, third] = [image(), image(), image()];
  const gone = bottle('Alfa', { photo: first }), kept = bottle('Beta', { photo: second });
  await a.store.saveBottle(gone);
  await a.store.saveBottle(kept);
  await a.store.saveBottle({ ...kept, bottle: { ...kept.bottle, photo: third } });
  await a.base.removePhotos(kept.bottle.id, [second.id]);
  await a.store.deleteBottle(gone);
  await a.remember(memory(kept.bottle.id, { photos: [first, second, third] }), region);
  // Removed while the list of photos is on its way.
  await a.run(once('save_photos', () => a.base.removePhotos(kept.bottle.id, [third.id])));
  await a.run();
  assert.equal((await bottleOf(a, kept.bottle.id)).bottle.photo, undefined);
  assert.deepEqual((await posts(account))[0].photo_ids, []);
  assert.deepEqual((await d.db.query('select distinct removed from photos where owner_id = $1 and kind <> $2', [account, 'memory'])).rows, [{ removed: true }]);
});

test('a bottle deleted here just as it joins its twin leaves nothing broken', async () => {
  const [a, b] = await pair('jointwin');
  await b.store.saveBottle(bottle('Alfa'));
  const mine = bottle('Alfa');
  await a.store.saveBottle(mine);
  await a.run({
    ...once('save_bottle', () => b.run(), 'before'), ...once('save_bottle', () => a.store.deleteBottle(mine)),
  });
  await b.run();
  await settled(a, b);
  assert.deepEqual(await names(a), ['Alfa']);
});

test('deleting a bottle never takes a memory nobody had seen, there or here', async () => {
  const [a, b, account] = await pair('unseen');
  const wine = bottle('Alfa');
  await a.store.saveBottle(wine);
  await a.run();
  await b.run();
  await a.store.deleteBottle(await bottleOf(a, wine.bottle.id));
  await a.run(once('remove_bottle', async () => {
    await b.remember(memory(wine.bottle.id, { title: 'From B' }));
    await b.run();
  }, 'before'));
  await settled(a, b);
  assert.deepEqual([await names(a), await titles(a)], [['Alfa'], ['From B']]);
  await a.store.deleteBottle(await bottleOf(a, wine.bottle.id));
  await a.run();
  await b.run(once('my_collection', () => b.remember(memory(wine.bottle.id, { title: 'Just typed' }))));
  assert.deepEqual(await titles(b), ['Just typed']);
  await b.run();
  await a.run();
  await settled(a, b);
  assert.deepEqual([await names(a), await titles(a)], [['Alfa'], ['Just typed']]);
  assert.equal((await d.db.query('select 1 from bottles where owner_id = $1', [account])).rows.length, 1);
});

test('a file lost on the server takes no photo from any device, and goes up again from the one that has it', async () => {
  for (const healed of [false, true]) {
    const [a, b, account] = await pair(`files${healed}`);
    const { wine, shared } = await fill(a);
    await a.run();
    const before = await contents(a);
    await d.db.query('delete from storage.objects where starts_with(name, $1)', [account]);
    await b.run();
    assert.ok((await titles(b)).includes('Shared'));
    assert.equal((await b.run()).changed, false);
    if (healed) await a.run();
    const view = await bottleOf(b, wine.bottle.id);
    await b.store.saveBottle({ ...view, product: { ...view.product, origin: 'Priorat' } });
    const mine = (await b.store.snapshot()).memories.find(({ id }) => id === shared.id);
    await b.remember({ ...mine, title: 'Shared' , comment: 'Edited on B' }, region);
    await b.run();
    await a.run();
    assert.equal((await bottleOf(a, wine.bottle.id)).product.origin, 'Priorat');
    assert.deepEqual(await contents(a), before);
    await b.run();
    await settled(a, b);
    assert.deepEqual(await contents(b), before);
  }
});

test('a photo removed on purpose stays removed, also after a lost answer', async () => {
  const [a, b] = await pair('unphoto');
  const { wine, shared, diary } = await fill(a);
  await a.run();
  await b.run();
  // Saving without it is not removing it: it may have arrived while the form was open.
  await b.remember({ ...shared, photos: shared.photos.slice(1) }, region);
  assert.equal((await contents(b)).memories.find(([id]) => id === shared.id)[3].length, 2);
  const view = await bottleOf(b, wine.bottle.id);
  await b.store.saveBottle({ ...view, bottle: { ...view.bottle, photo: undefined, labels: undefined } });
  assert.deepEqual((await contents(b)).bottles, (await contents(a)).bottles);
  await b.base.removePhotos(shared.id, [shared.photos[0].id]);
  assert.equal(await b.pending(), 1);
  await b.run();
  await a.run();
  assert.equal((await contents(a)).memories.find(([id]) => id === shared.id)[3].length, 1);
  const photo = image();
  await a.remember({ ...diary, photos: [photo] });
  await assert.rejects(a.run(lose('save_photos')));
  await a.base.removePhotos(diary.id, [photo.id]);
  await a.run();
  await b.run();
  await settled(a, b);
  assert.equal((await contents(b)).memories.find(([id]) => id === diary.id)[3].length, 0);
});


test('a photo that is refused for good stops neither its text nor what the other device writes', async () => {
  const [a, b] = await pair('refused');
  const wine = bottle('Alfa', { photo: image('broken') });
  await a.store.saveBottle(wine);
  const note = await a.remember(memory(wine.bottle.id, { title: 'Old', photos: [image('broken')] }));
  assert.equal((await a.run()).failed.length, 2);
  await b.run();
  const view = await bottleOf(b, wine.bottle.id), mine = (await b.store.snapshot()).memories.find(({ id }) => id === note.id);
  await b.store.saveBottle({ ...view, product: { ...view.product, origin: 'From B' } });
  await b.remember({ ...mine, title: 'Edited on B' });
  await b.run();
  await a.run();
  for (const it of [a, b]) assert.deepEqual([(await bottleOf(it, wine.bottle.id)).product.origin, await titles(it)], ['From B', ['Edited on B']]);
  // The only one who has them keeps them, and says so.
  assert.deepEqual([(await contents(a)).memories[0][3].length, Boolean((await bottleOf(a, wine.bottle.id)).bottle.photo), await a.pending(), await b.pending()], [1, true, 2, 0]);
});

test('a photo that the other device adds in the middle of a save stays', async () => {
  const [a, b] = await pair('race');
  const wine = bottle('Alfa');
  await a.store.saveBottle(wine);
  await a.run();
  await b.run();
  await a.store.saveBottle({ ...wine, product: { ...wine.product, origin: 'From A' } });
  const photo = image();
  await a.run(once('save_bottle', async () => {
    const view = await bottleOf(b, wine.bottle.id);
    await b.store.saveBottle({ ...view, bottle: { ...view.bottle, photo } });
    await b.run();
  }, 'before'));
  await b.run();
  await a.run();
  await settled(a, b);
  const { product, bottle: { photo: kept } } = await bottleOf(b, wine.bottle.id);
  assert.deepEqual([kept.id, product.origin], [photo.id, 'From A']);
});

test('two devices that gave the same bottle different photos keep their own, and a new one gets the latest', async () => {
  const [a, b, account] = await pair('ownphotos');
  const [first, second] = [image(), image()];
  await a.store.saveBottle(bottle('Alfa', { photo: first }));
  await b.store.saveBottle(bottle('Alfa', { photo: second }));
  for (const it of [a, b, a, b]) await it.run();
  const c = await device(account);
  await c.run();
  const photoOf = async (it) => (await contents(it)).bottles[0][4];
  assert.deepEqual([await photoOf(a), await photoOf(b), await photoOf(c)], [first.id, second.id, second.id]);
  // Replacing one on purpose does reach the others that had it.
  const third = image(), [view] = (await c.store.snapshot()).bottles.filter(({ bottle: { id } }) => own(id));
  await c.base.removePhotos(view.bottle.id, [second.id]);
  await c.store.saveBottle({ ...view, bottle: { ...view.bottle, photo: third } });
  for (const it of [c, a, b]) await it.run();
  assert.deepEqual([await photoOf(a), await photoOf(b), await photoOf(c)], [first.id, third.id, third.id]);
});

test('two devices that always race end with the text of one of them', async () => {
  const [a, b] = await pair('racing');
  const { diary } = await fill(a);
  await a.run();
  await b.run();
  await a.remember({ ...diary, title: 'A' });
  let turn = 0;
  await a.run({ async before(path) {
    if (!path.endsWith('save_memory') || turn > 7) return;
    turn += 1;
    await b.remember({ ...diary, title: `B${turn}` });
    await b.run();
  } });
  for (const it of [b, a, b]) await it.run();
  assert.equal(turn > 4, true);
  assert.ok((await titles(a)).includes('A'));
  await settled(a, b);
});

test('without anybody signed in nothing is of any account, and passing it to one shares only what is chosen', async () => {
  const [ada, ben] = [await d.person('handada'), await d.person('handben')];
  const guest = await device(null), mine = await device(ada), theirs = await device(ben);
  const { wine, rum, shared, diary } = await fill(guest);
  await guest.remember(diary, exact);
  const photo = image();
  await guest.store.saveBottle(bottle('Alone', { photo, favorite: 2 }));
  // One that this person already had, with a memory of its own.
  const same = bottle('Alfa');
  await mine.store.saveBottle(same);
  await mine.remember(memory(same.bottle.id, { title: 'Before' }));
  await mine.run();
  await theirs.run();
  await assert.rejects(guest.base.sync(connect(d, ada).own));
  assert.deepEqual((await sharedIn(guest.base)).map(({ memory: { title }, sharing }) => [title, sharing]).sort(), [['Diary', exact], ['Shared', region]]);
  assert.deepEqual([await posts(ada), await names(theirs)], [[], []]);

  // Cut short, and repeated.
  const before = await contents(guest);
  await assert.rejects(cutting(mine, 'setFavorites', () => bringTo(mine.base, guest.base, [shared.id])), /closed/);
  await bringTo(mine.base, guest.base, [shared.id]);
  await mine.run();
  assert.deepEqual((await posts(ada)).map(({ title, photo_ids }) => [title, photo_ids]), [['Shared', [shared.photos[1].id]]]);
  assert.deepEqual([await names(mine), await titles(mine)], [['Alfa', 'Alone', 'Beta', example], ['Before', 'Diary', 'On an example', 'Shared']]);
  assert.deepEqual(await contents(guest), before);
  const again = await device(ada);
  await again.run();
  await settled(mine, again);
  const stars = (await again.store.snapshot()).bottles.filter(({ bottle: { favorite } }) => favorite !== undefined).sort((x, y) => x.bottle.favorite - y.bottle.favorite);
  assert.deepEqual(stars.map(({ product }) => product.name), ['Beta', 'Alfa', 'Alone']);
  assert.ok(wine && rum);
  await theirs.run();
  assert.deepEqual([await names(theirs), await posts(ben)], [[], []]);
});

test('a change cut by closing the app before it was noted is noted by the next one', async () => {
  const [a, b] = await pair('closed');
  const { diary, shared } = await fill(a);
  await a.run();
  const journal = await new Promise((resolve) => { const opening = indexedDB.open(`${a.name}-sync`); opening.onsuccess = () => resolve(opening.result); });
  await new Promise((resolve) => {
    const transaction = journal.transaction('notes', 'readwrite');
    transaction.objectStore('notes').put({ id: 'changing', before: new Map() });
    transaction.oncomplete = resolve;
  });
  journal.close();
  const store = await openCollection(a.name);
  await saveMemoryAndPublication(store, { ...diary, title: 'Written' }, null);
  store.close();
  await a.remember({ ...shared, comment: 'Next' }, region);
  await a.run();
  await b.run();
  assert.ok((await titles(b)).includes('Written'));
});

test('what is typed while a change arrives is never written over, at any moment', async () => {
  const [a, b] = await pair('moments');
  const { diary } = await fill(a);
  await a.run();
  await b.run();
  for (let turn = 0; turn < 40; turn += 1) {
    await a.remember({ ...diary, title: `A${turn}` });
    await a.run();
    let typed;
    await b.run(once('my_collection', () => { typed = new Promise((resolve) => { setTimeout(resolve, turn / 2); }).then(() => b.remember({ ...diary, title: `B${turn}` })); }));
    await typed;
    assert.ok((await titles(b)).includes(`B${turn}`), `turn ${turn}`);
    await b.run();
    await a.run();
    assert.ok((await titles(a)).includes(`B${turn}`), `turn ${turn}`);
  }
});

/** The app closes on calling that. */
async function cutting({ store }, name, work) {
  const real = store[name];
  store[name] = async () => { throw new Error('closed'); };
  try { return await work(); } finally { store[name] = real; }
}

test('going to another collection and back loses nothing and repeats nothing, on any device', async () => {
  const [a, b] = await pair('roundtrip');
  const guest = await device(null);
  await fill(a);
  await a.run();
  await b.run();
  const before = await contents(a);
  await bringTo(guest.base, a.base, []);
  assert.deepEqual(await titles(guest), await titles(a));
  assert.deepEqual((await sharedIn(guest.base)), []);
  await a.run();
  await bringTo(a.base, guest.base, []);
  await a.run();
  await b.run();
  await settled(a, b);
  assert.deepEqual([await contents(a), await contents(b)], [before, before]);
  // What was deleted here meanwhile does not come back, and a new account can still have it all.
  const [, , fresh] = await pair('freshaccount');
  const c = await device(fresh);
  await a.store.deleteMemory(before.memories.find(([, title]) => title === 'Diary')[0]);
  await bringTo(a.base, guest.base, []);
  assert.deepEqual(await titles(a), ['On an example', 'Shared']);
  await bringTo(c.base, guest.base, []);
  await c.run();
  assert.deepEqual([await names(c), await titles(c), await posts(fresh)], [await names(b), await titles(b), []]);
});

test('passing it to a collection that has the same bottle leaves each its photo, and no original is ever shared', async () => {
  const account = await d.person('samebottle'), a = await device(account), guest = await device(null);
  const [mine, theirs, front, old, plain] = [image(), image(), image(), image(), image()];
  await a.store.saveBottle(bottle('Alfa', { photo: mine }));
  const wine = bottle('Alfa', { photo: old });
  await guest.store.saveBottle(wine);
  await guest.store.saveBottle({ ...wine, bottle: { ...wine.bottle, photo: theirs, labels: { front } } });
  const note = await guest.remember(memory(wine.bottle.id, { title: 'Guest', photos: [old, mine, theirs, front, plain] }), region);
  for (let time = 0; time < 2; time += 1) {
    await bringTo(a.base, guest.base, [note.id]);
    await a.run();
    const photosOf = async (it) => (await contents(it)).bottles.map(([, , , , photo, label]) => [photo, label]);
    assert.deepEqual([await photosOf(a), await photosOf(guest)], [[[mine.id, front.id]], [[theirs.id, front.id]]]);
    assert.deepEqual((await posts(account)).map(({ photo_ids }) => photo_ids), [[plain.id]]);
  }
  // Nor when the one who knew that it was one was an account that had already synced.
  const [other, , second] = await pair('knownoriginal');
  const kept = bottle('Beta', { photo: old });
  await other.store.saveBottle(kept);
  await other.run();
  await other.base.removePhotos(kept.bottle.id, [old.id]);
  await other.remember(memory(kept.bottle.id, { title: 'Beta', photos: [old] }), region);
  await other.run();
  assert.ok(second);
  const middle = await device(null), last = await d.person('lastaccount'), c = await device(last);
  await bringTo(middle.base, other.base, []);
  const copy = (await middle.store.snapshot()).memories.find(({ title }) => title === 'Beta');
  await middle.remember(copy, region);
  await bringTo(c.base, middle.base, [copy.id]);
  await c.run();
  assert.deepEqual((await posts(last)).map(({ photo_ids }) => photo_ids), [[]]);
});

test('an original replaced before the first and only sync stays private in the next account too', async () => {
  const [a] = await pair('onesync'), last = await d.person('onesynclast'), c = await device(last), old = image();
  const wine = bottle('Alfa', { photo: old });
  await a.store.saveBottle(wine);
  await a.store.saveBottle({ ...wine, bottle: { ...wine.bottle, photo: image() } });
  const note = await a.remember(memory(wine.bottle.id, { photos: [old] }), region);
  await a.run();
  await bringTo(c.base, a.base, [note.id]);
  await c.run();
  assert.deepEqual((await posts(last)).map(({ photo_ids }) => photo_ids), [[]]);
});

test('repeating it brings what changed since, and never writes over what was changed there', async () => {
  const account = await d.person('repeated'), a = await device(account), guest = await device(null);
  const wine = bottle('Alfa'), photo = image();
  await guest.store.saveBottle(wine);
  const one = await guest.remember(memory(wine.bottle.id, { title: 'One', photos: [photo] }), exact), two = await guest.remember(memory(wine.bottle.id, { title: 'Two' }));
  await assert.rejects(cutting(a, 'finishPublication', () => cutting(a, 'saveMemory', () => bringTo(a.base, guest.base, [one.id]))), /closed/);
  await bringTo(a.base, guest.base, [one.id]);
  await guest.remember({ ...one, title: 'One again' }, exact);
  await guest.base.removePhotos(one.id, [photo.id]);
  await guest.store.saveBottle({ ...wine, product: { ...wine.product, origin: 'Priorat' } });
  assert.deepEqual(await bringTo(a.base, guest.base, []), []);
  await a.run();
  const find = async (title) => (await a.store.snapshot()).memories.find((entry) => entry.title === title);
  assert.deepEqual([await titles(a), (await find('One again')).photos], [['One again', 'Two'], []]);
  assert.deepEqual([(await a.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa').product.origin, (await posts(account)).length], ['Priorat', 1]);
  // Changed on both: each keeps its own, and it is said.
  await a.remember({ ...await find('Two'), title: 'Two there' });
  await guest.remember({ ...two, title: 'Two here' });
  await a.store.withdraw((await find('One again')).id);
  assert.deepEqual(await bringTo(a.base, guest.base, [one.id, two.id]), [two.id]);
  assert.deepEqual([await titles(a), await titles(guest)], [['One again', 'Two there'], ['One again', 'Two here']]);
  await a.run();
  assert.deepEqual(await posts(account), []);
  // Cut right after copying one, and deleted there.
  const four = await guest.remember(memory(wine.bottle.id, { title: 'Four' })), { noteCopy } = guest.base;
  guest.base.noteCopy = async (copy) => { if (copy.done && copy.id === four.id) throw new Error('closed'); await noteCopy(copy); };
  await assert.rejects(bringTo(a.base, guest.base, []), /closed/);
  guest.base.noteCopy = noteCopy;
  await a.store.deleteMemory((await find('Four')).id);
  await bringTo(a.base, guest.base, [four.id]);
  assert.equal(await find('Four'), undefined);
  // Two at once are one.
  const three = await guest.remember(memory(wine.bottle.id, { title: 'Three' }));
  await Promise.all([bringTo(a.base, guest.base, [three.id]), bringTo(a.base, guest.base, [])]);
  assert.deepEqual(await titles(a), ['One again', 'Three', 'Two there']);
});

test('a form opened before the sharing was reduced does not share more again, unless the person chooses it there', async () => {
  const [a, b, account] = await pair('staleform');
  const { diary } = await fill(a);
  await a.remember(diary, exact);
  await a.run();
  await b.run();
  const place = async (title) => (await posts(account)).filter((post) => post.title === title).map(({ location }) => location);
  const form = (await b.store.snapshot()).memories.find(({ id }) => id === diary.id);
  await a.remember(diary, region);
  await a.run();
  await b.run();
  await saveMemoryAndPublication(b.store, { ...form, title: 'Typo' }, exact, uuid(), 'publication');
  await b.run();
  assert.deepEqual(await place('Typo'), ['Priorat']);
  // Withdrawn meanwhile.
  await a.run();
  await a.remember({ ...diary, title: 'Typo' });
  await a.run();
  await b.run();
  await saveMemoryAndPublication(b.store, { ...form, title: 'Typo 2' }, exact);
  await b.run();
  assert.deepEqual(await place('Typo 2'), []);
  // Touched: the choice of the person.
  await saveMemoryAndPublication(b.store, { ...form, title: 'Typo 3' }, region);
  await b.run();
  assert.deepEqual(await place('Typo 3'), ['Priorat']);
});

test('what another tab writes while this one was closed halfway is not lost either', async () => {
  const account = await d.person('tabs');
  const one = await device(account), two = await device(account, one.name);
  const wine = bottle('Alfa');
  await one.store.saveBottle(wine);
  await Promise.all([one.run(), two.run(), two.remember(memory(wine.bottle.id, { title: 'Two' })), one.remember(memory(wine.bottle.id, { title: 'One' }))]);
  await Promise.all([one.run(), two.run()]);
  const other = await device(account);
  await other.run();
  assert.deepEqual(await titles(other), ['One', 'Two']);
  await settled(one, two, other);
});

test('the label behind goes up, comes down, is replaced alone, and others see it without the original photo', async () => {
  const [a, b, id] = await pair('behind'), other = await d.person('behindonlooker');
  const { wine } = await fill(a);
  const { label, backLabel } = wine.bottle.appearance;
  await a.run();
  await b.run();
  const lookIn = async (it) => (await it.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa').bottle;
  assert.deepEqual([(await lookIn(b)).appearance.label.id, (await lookIn(b)).appearance.backLabel.id], [label.id, backLabel.id]);
  assert.ok((await lookIn(b)).appearance.backLabel.blob instanceof Blob);
  // The text changes there and the label behind here, by one with an outline.
  const view = (await b.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa');
  await b.store.saveBottle({ ...view, product: { ...view.product, origin: 'Priorat' } });
  await b.run();
  const next = { ...image(), bottom: 0.2, top: 0.5, width: 0.7, outline: [[[0, 0], [1, 0], [0.5, 1]]] };
  await a.store.setAppearance((await lookIn(a)), { ...(await lookIn(a)).appearance, backLabel: next });
  assert.ok(await a.pending() >= 2);
  for (const it of [a, b, a]) await it.run();
  for (const it of [a, b]) assert.deepEqual([(await lookIn(it)).appearance.label.id, (await lookIn(it)).appearance.backLabel.id, (await lookIn(it)).appearance.backLabel.outline], [label.id, next.id, next.outline]);
  await settled(a, b);
  const seen = (await connect(d, other).social.cellar(id)).find(({ product }) => product.name === 'Alfa').bottle;
  assert.deepEqual([seen.appearance.label.id, seen.appearance.backLabel.id, seen.labels, seen.photo], [label.id, next.id, undefined, undefined]);
  // The one that was replaced is no longer used by anything, so nobody else can read it and it is cleaned.
  const names = async (as) => (await d.rows(as, "select name from storage.objects where bucket_id = 'labels' and starts_with(name, $1)", [id])).map(({ name }) => name.split('/')[1]);
  assert.ok(!(await names(other)).includes(backLabel.id) && (await names(other)).includes(next.id));
  await d.db.exec("update storage.objects set created_at = now() - interval '2 days'");
  await connect(d, id).removeUnusedFiles();
  assert.deepEqual((await names(id)).sort(), [label.id, next.id].sort());
});

test('the outline of a label reaches the other device, a copy and whoever sees the bottle; one that is too complex is simplified', async () => {
  const id = await d.person('outlines'), other = await d.person('onlooker');
  const { cleanAppearance } = await import('../../app/src/social/supabase.ts');
  const outline = [[[0, 0.1], [1, 0], [0.9, 1]], [[0.2, 0.2], [0.4, 0.2], [0.3, 0.4]]];
  const [a, b, guest] = [await device(id), await device(id), await device(null)];
  const look = (lines) => ({ label: { ...image(), bottom: 0.1, top: 0.4, width: 1, outline: lines } });
  const wine = bottle('Alfa', { appearance: look(outline) });
  await guest.store.saveBottle(wine);
  await bringTo(a.base, guest.base, []);
  await a.run();
  await b.run();
  const outlineIn = async (it) => (await it.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa').bottle.appearance.label.outline;
  for (const it of [a, b]) assert.deepEqual(await outlineIn(it), outline);
  // Only the text is changed there, and only the outline here.
  const view = (await b.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa');
  await b.store.saveBottle({ ...view, product: { ...view.product, origin: 'Priorat' } });
  await b.run();
  const mine = (await a.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa');
  await a.store.setAppearance(mine.bottle, { label: { ...mine.bottle.appearance.label, outline: outline.slice(0, 1) } });
  for (const it of [a, b, a]) await it.run();
  for (const it of [a, b]) assert.deepEqual(await outlineIn(it), outline.slice(0, 1));
  await settled(a, b);
  const [seen] = await connect(d, other).social.cellar(id);
  assert.deepEqual([seen.product.origin, seen.bottle.appearance.label.outline], ['Priorat', outline.slice(0, 1)]);

  // A square with 4 corners and 400 points more, five smaller ones, and nonsense.
  const side = Array.from({ length: 101 }, (_, i) => i / 101);
  const large = [...side.map((v) => [v, 0]), ...side.map((v) => [1, v]), ...side.map((v) => [1 - v, 1]), ...side.map((v) => [0, 1 - v])];
  const small = Array.from({ length: 5 }, (_, i) => [[0, 0], [0.1 * (i + 1), 0], [0, 0.1]]);
  const { label } = cleanAppearance(look([large, ...small, [[0, 0], [1, 1]], 'x', [[NaN, 0], [2, 0], [0, 0], [0, 3]]]));
  assert.equal(label.outline.length, 4);
  assert.equal(label.outline[0].length, 96);
  for (const corner of [[0, 0], [1, 0], [1, 1], [0, 1]]) assert.ok(label.outline[0].some((point) => String(point) === String(corner)));
  assert.deepEqual(label.outline.at(-1), [[1, 0], [0, 0], [0, 1]]);
  assert.deepEqual(cleanAppearance({ label }).label, label);
  for (const nothing of [undefined, null, 'x', [], [[]], [[[0, 0], [1, 1]]], [[[0, 0], [NaN, 1], [1, Infinity]]]]) assert.ok(!('outline' in cleanAppearance(look(nothing)).label));
  await a.store.setAppearance((await a.store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa').bottle, look([large, ...small]));
  assert.deepEqual((await a.run()).failed, []);
  await b.run();
  assert.deepEqual((await outlineIn(b)).map((line) => line.length), [96, 3, 3, 3]);
});

const here = { lat: 41.20471, lon: 0.77412 }, elsewhere = { lat: -33.45012, lon: -70.66693 };
const placeOf = async ({ store }, id) => (await store.snapshot()).memories.find((entry) => entry.id === id).place;
const pictureOf = async (it, id) => (await placeOf(it, id)).picture?.text();
const placed = (point, picture = 'map') => ({ region: 'Priorat', exact: 'Secret 1', point, ...(picture && { picture: new Blob([picture]) }) });

test('the point on the map reaches the other device and moving or removing it does too; its picture stays where it was made', async () => {
  const [a, b, account] = await pair('mapped');
  const wine = bottle('Alfa'), sent = [];
  await a.store.saveBottle(wine);
  const { id } = await a.remember(memory(wine.bottle.id, { title: 'Here', place: placed(here) }));
  const { own } = connect(d, account), save = own.save;
  await a.base.sync({ ...own, save: (kind, item) => { sent.push(item); return save(kind, item); } });
  assert.ok(sent.length && !/picture|blob/i.test(JSON.stringify(sent)));
  await b.run();
  assert.deepEqual(await placeOf(b, id), { region: 'Priorat', exact: 'Secret 1', point: here });
  assert.equal(await pictureOf(a, id), 'map');

  // The text changes on the other one: the point and the picture stay.
  const change = async (it, changes) => it.remember({ ...(await it.store.snapshot()).memories.find((entry) => entry.id === id), ...changes });
  await change(b, { title: 'Later' });
  await b.run();
  await a.run();
  assert.deepEqual([(await placeOf(a, id)).point, await pictureOf(a, id), await titles(a)], [here, 'map', ['Later']]);
  // Only the point changes: it counts as a change, and the old picture goes.
  await change(b, { place: { ...await placeOf(b, id), point: elsewhere } });
  assert.equal(await b.pending(), 1);
  await b.run();
  await a.run();
  assert.deepEqual(await placeOf(a, id), { region: 'Priorat', exact: 'Secret 1', point: elsewhere });
  await change(a, { place: { region: 'Priorat', exact: 'Secret 1' } });
  await a.run();
  await b.run();
  assert.equal((await placeOf(b, id)).point, undefined);
  await settled(a, b);
});

test('a point out of range stays here, counted, and does not stop the rest', async () => {
  const [a, b] = await pair('outofrange'), wine = bottle('Alfa');
  await a.store.saveBottle(wine);
  const wrong = await a.remember(memory(wine.bottle.id, { title: 'Wrong', place: placed({ lat: 91, lon: 0 }) }));
  await a.remember(memory(wine.bottle.id, { title: 'Right', place: placed(here) }));
  assert.deepEqual((await a.run()).failed, [wrong.id]);
  await b.run();
  assert.deepEqual([await titles(b), await a.pending()], [['Right'], 1]);
});

test('bringing a collection keeps the points and their pictures, and brings a point moved since', async () => {
  const [guest, mine] = [await device(null), await device(await d.person('placesbrought'))], wine = bottle('Alfa');
  await guest.store.saveBottle(wine);
  const entry = await guest.remember(memory(wine.bottle.id, { title: 'Here', place: placed(here) }));
  await bringTo(mine.base, guest.base, []);
  const { id } = (await mine.store.snapshot()).memories.find(({ title }) => title === 'Here');
  assert.deepEqual([(await placeOf(mine, id)).point, await pictureOf(mine, id)], [here, 'map']);
  await mine.run();
  // The copy made there has the only picture.
  await guest.remember({ ...entry, title: 'Again', place: placed(here, null) });
  await bringTo(mine.base, guest.base, []);
  assert.deepEqual([await titles(mine), await pictureOf(mine, id)], [['Again'], 'map']);
  await guest.remember({ ...entry, title: 'Again', place: placed(elsewhere, 'other') });
  await bringTo(mine.base, guest.base, []);
  assert.deepEqual([(await placeOf(mine, id)).point, await pictureOf(mine, id)], [elsewhere, 'other']);
});

const behind = () => ({ ...image(), bottom: 0.1, top: 0.3, width: 0.8 });
const alfa = async ({ store }) => (await store.snapshot()).bottles.find(({ product }) => product.name === 'Alfa');
/** [photo of the back, label behind, whether it is still to be read]. */
const backOf = async (it) => { const view = await alfa(it); return [view.bottle.labels?.back?.id, view.bottle.appearance?.backLabel?.id, lacksBack(view)]; };
/** Like the form of a bottle does. */
async function replaceBack(it, back) {
  const { bottle: { appearance, backRead: _, labels, ...bottle }, ...view } = await alfa(it), { backLabel: __, ...look } = appearance;
  await it.store.saveBottle({ ...view, bottle: { ...bottle, appearance: look, labels: { ...labels, back } } });
  await it.base.removePhotos(bottle.id, [labels.back.id]);
}
async function scanned(handle) {
  const [a, b, account] = await pair(handle), back = image(), label = behind();
  await a.store.saveBottle(bottle('Alfa', { photo: image(), labels: { front: image(), back }, appearance: { label: { ...image(), bottom: 0.1, top: 0.4, width: 1 }, glass: '#102030' } }));
  return { a, b, account, back, label };
}

test('a label behind that is read after saving goes up, and the other device does not read it again, not even halfway', async () => {
  const { a, b, account, back, label } = await scanned('readlater');
  await a.run();
  assert.deepEqual(await backOf(a), [back.id, undefined, true]);
  let told = 0;
  a.base.onChange(() => { told += 1; });
  await a.store.setBackLabel((await alfa(a)).bottle, label);
  assert.ok(told && await a.pending());
  await a.run();
  // Whatever arrives first, it never looks as if it had to be read.
  const { own } = connect(d, account), seen = [];
  await b.base.sync({ ...own, download: async (...args) => { const view = await alfa(b); if (view) seen.push(lacksBack(view)); return own.download(...args); } });
  assert.ok(seen.length && !seen.includes(true));
  for (const it of [a, b]) assert.deepEqual(await backOf(it), [back.id, label.id, false]);
  await settled(a, b);
});

test('replacing or removing the photo of the back takes its label from the account and from the other device', async () => {
  const { a, b, back, label } = await scanned('replacedback');
  await a.store.setBackLabel((await alfa(a)).bottle, label);
  await a.run();
  await b.run();
  const next = image(), newer = behind();
  await replaceBack(b, next);
  assert.deepEqual(await backOf(b), [next.id, undefined, true]);
  await b.run();
  await a.run();
  assert.deepEqual(await backOf(a), [next.id, undefined, true]);
  await b.store.setBackLabel((await alfa(b)).bottle, newer);
  await b.run();
  await a.run();
  // The device that had read the old one does not read the new one, which came read.
  for (const it of [a, b]) assert.deepEqual(await backOf(it), [next.id, newer.id, false]);
  await settled(a, b);

  await replaceBack(a, undefined);
  assert.deepEqual(await backOf(a), [undefined, undefined, false]);
  await a.run();
  await b.run();
  for (const it of [a, b]) assert.deepEqual(await backOf(it), [undefined, undefined, false]);
  assert.equal((await connect(d, a.base.person).own.read()).bottles[0].appearance.backLabel, undefined);
  await settled(a, b);
  assert.ok(back.id);
});

test('a device without the photo of the back keeps its label when it edits the bottle, or adds a scan to it', async () => {
  const { a, b, account, back, label } = await scanned('noback');
  await a.store.setBackLabel((await alfa(a)).bottle, label);
  await a.run();
  await d.db.query('delete from storage.objects where name = $1', [`${account}/${back.id}`]);
  await b.run();
  assert.deepEqual(await backOf(b), [undefined, label.id, false]);
  const { bottle: { appearance, ...it }, ...view } = await alfa(b), { backLabel: _, ...look } = appearance;
  await b.store.saveBottle({ ...view, product: { ...view.product, origin: 'Priorat' }, bottle: { ...it, appearance: look } });
  assert.equal((await alfa(b)).bottle.appearance.backLabel.id, label.id);
  const scan = bottle('Alfa');
  await b.store.saveScan(scan, memory(scan.bottle.id), null);
  assert.equal((await alfa(b)).bottle.appearance.backLabel.id, label.id);
  for (const device of [b, a, b]) await device.run();
  for (const device of [a, b]) assert.deepEqual(await backOf(device), [back.id, label.id, false]);
});

test('a look that arrives without the label behind does not take a good one, and both end the same', async () => {
  const { a, b, back, label } = await scanned('otherlook');
  await a.run();
  await b.run();
  await a.store.setBackLabel((await alfa(a)).bottle, label);
  await a.run();
  // The other one, still without it, reads the front again.
  const { bottle: mine } = await alfa(b), { label: front } = mine.appearance;
  await b.store.setAppearance(mine, { label: front, glass: '#405060' });
  let saves = 0;
  const count = { before: async (path) => { if (path.endsWith('save_bottle')) saves += 1; } };
  for (const it of [b, a, b, a, b]) await it.run(count);
  for (const it of [a, b]) assert.deepEqual([await backOf(it), (await alfa(it)).bottle.appearance.glass], [[back.id, label.id, false], '#405060']);
  assert.ok(saves <= 3, `${saves} saves`);
  await settled(a, b);

  // One that the server would not take is not tried again and again.
  await a.store.setBackLabel((await alfa(a)).bottle, { ...label, id: uuid(), bottom: 0.9 });
  for (const it of [a, b, a]) await it.run();
  assert.equal(await a.pending(), 0);
});

test('bringing a bottle takes its label behind, and that it was already looked at', async () => {
  const [guest, mine] = [await device(null), await device(await d.person('broughtback'))];
  const read = image(), blank = image(), label = behind();
  const look = () => ({ label: { ...image(), bottom: 0.1, top: 0.4, width: 1 } });
  const wine = bottle('Alfa', { photo: image(), labels: { back: read }, appearance: { ...look(), backLabel: label }, backRead: read.id });
  await guest.store.saveBottle(wine);
  await guest.store.saveBottle(bottle('Beta', { photo: image(), labels: { back: blank }, appearance: look(), backRead: blank.id }));
  // It was already there, without the photo of the back.
  await mine.store.saveBottle(bottle('Alfa', { photo: wine.bottle.photo, appearance: look() }));
  await bringTo(mine.base, guest.base, []);
  assert.deepEqual(await backOf(mine), [read.id, label.id, false]);
  const beta = (await mine.store.snapshot()).bottles.find(({ product }) => product.name === 'Beta');
  assert.deepEqual([beta.bottle.labels.back.id, beta.bottle.appearance.backLabel, lacksBack(beta)], [blank.id, undefined, false]);
});

test('on another device the bottle waits for its label, instead of being drawn as if it had none', async () => {
  const { a, b, account } = await scanned('labelcoming');
  await a.run();
  const { own } = connect(d, account), seen = [];
  await b.base.sync({ ...own, download: async (bucket, id) => { const view = await alfa(b); if (bucket === 'labels' && view) seen.push(isWaiting(view)); return undefined; } });
  assert.deepEqual([seen, isWaiting(await alfa(b))], [[true], true]);
  await b.run();
  assert.equal(isWaiting(await alfa(b)), false);
  assert.ok((await alfa(b)).bottle.appearance.label.blob);
});

test('saving goes on after the system cuts the connections with the database', async () => {
  const account = await d.person('cutoff'), one = await device(account), view = bottle('Abans');
  await one.store.saveBottle(view);
  await one.run();
  one.store.database.database.close();
  await one.store.saveBottle({ ...view, product: { ...view.product, name: 'Després' } });
  one.store.database.database.close();
  assert.deepEqual((await one.store.snapshot()).bottles.filter(({ bottle: { id } }) => own(id)).map(({ product }) => product.name), ['Després']);
  await one.run();
  assert.equal(await one.pending(), 0);
  one.close();
});

test('a collection closed on purpose does not come back, nor one that was deleted', async () => {
  const name = uuid(), store = await openCollection(name);
  store.close();
  await assert.rejects(store.snapshot());
  const other = await openCollection(name);
  other.database.database.close();
  await new Promise((resolve, reject) => { const removing = indexedDB.deleteDatabase(name); removing.onsuccess = resolve; removing.onerror = reject; });
  await assert.rejects(other.snapshot());
  assert.ok(!(await indexedDB.databases()).some((database) => database.name === name));
});

test('a form that was open saves the pictures as they are stored, not its old hold of them', async () => {
  const store = await openCollection(uuid()), view = bottle('Foto');
  view.bottle.photo = image();
  await store.saveBottle(view);
  const dead = { ...view, product: { ...view.product, name: 'Canviat' }, bottle: { ...view.bottle, photo: { ...view.bottle.photo, blob: new Blob([]) } } };
  await store.saveBottle(dead);
  const saved = (await store.snapshot()).bottles.find(({ bottle: { id } }) => id === view.bottle.id);
  assert.equal(saved.product.name, 'Canviat');
  assert.ok(saved.bottle.photo.blob.size > 0);
  store.close();
});

test('the foil of a sparkling wine stays on its device when the account changes the text, until the top changes', async () => {
  const account = await d.person('foil'), a = await device(account), b = await device(account), view = bottle('Escumós');
  const neck = { ...image(), bottom: 0.7, top: 1, edge: [0.7, 0.7], colours: [[0.7, '#c0a050'], [1, '#c0a050']] };
  view.bottle.appearance = { capsule: '#c0a050', capsuleFrom: 0.71234567, glass: '#102010' };
  await a.store.saveBottle(view);
  const first = (await a.store.snapshot()).bottles.find(({ bottle: { id } }) => id === view.bottle.id);
  await a.store.setAppearance(first.bottle, { ...view.bottle.appearance, neck });
  await a.run(); await b.run();
  const find = async (device) => (await device.store.snapshot()).bottles.find(({ bottle: { id } }) => id === view.bottle.id);
  const there = await find(b);
  assert.equal(there.bottle.appearance.neck, undefined);
  await b.store.saveBottle({ ...there, product: { ...there.product, name: 'Altre nom' } });
  await b.run(); await a.run();
  const here = await find(a);
  assert.equal(here.product.name, 'Altre nom');
  assert.equal(here.bottle.appearance.neck?.id, neck.id);
  await b.store.saveBottle({ ...await find(b), bottle: { ...(await find(b)).bottle, appearance: { ...there.bottle.appearance, capsule: '#202020' } } });
  await b.run(); await a.run();
  assert.equal((await find(a)).bottle.appearance.neck, undefined);
  a.close(); b.close();
});
