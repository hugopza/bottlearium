// What a deleted account leaves on the device: app/src/social/leaving.ts.
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { forgetNotes, leavingNotes, removeForgotten, removeLeft, sendDeletion } from '../../app/src/social/leaving.ts';
import { createSession } from '../../app/src/social/session.ts';
import { saveMemoryAndPublication } from '../../app/src/storage.ts';
import { bringTo, openBase } from '../../app/src/social/sync.ts';
import { openDatabase } from './database.mjs';
import { bottle, connect, image, memory } from './network.mjs';

let d, notes, kept, forget;
before(async () => { d = await openDatabase(); });
after(() => d.close());
beforeEach(() => {
  kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  notes = leavingNotes(storage);
  forget = forgetNotes(storage);
});

const stored = async () => (await indexedDB.databases()).map(({ name }) => name);
const namesOf = (person) => [`bottlearium-${person}`, `bottlearium-${person}-sync`];
async function add(person, name) {
  const base = await openBase(person);
  await base.store.saveBottle(bottle(name, { photo: image(), labels: { front: image() } }));
  base.close();
}
async function bottlesOf(person) {
  const base = await openBase(person), { bottles } = await base.store.snapshot();
  base.close();
  return bottles.filter(({ bottle: { id } }) => !id.startsWith('example-')).map(({ product, bottle: { photo } }) => [product.name, photo?.blob instanceof Blob]).sort();
}
/** Three collections on one device, all with something. */
async function people(handle) {
  const [ada, ben] = [await d.person(handle), await d.person(`${handle}2`)];
  await add(ada, `Of ${handle}`);
  await add(ben, 'Of Ben');
  await add(null, `Of nobody, ${handle}`);
  return { ada, ben, nobody: await bottlesOf(null) };
}
/** Deletes the account through the session, like the screen does. `state`: what happens to the connection while deleting. */
async function remove(person, state = {}, keep = false) {
  const { session } = sessionOf(person, state);
  await session.start();
  notes.note(person, 'asked', keep);
  await use(person, (base) => sendDeletion(session, base, notes));
}
function sessionOf(person, state = {}) {
  const server = connect(d, person, state);
  const session = createSession({
    hasServer: true, mayBeSignedIn: () => true, redirectFailed: () => false, codeRefused: () => false, storedPerson: () => person,
    openAccount: async () => ({ as: () => server, signedIn: async () => person, onSignedIn: () => () => {}, signOut: async () => {} }),
  });
  return { session, server };
}
const use = async (person, work) => { const base = await openBase(person); try { return await work(base); } finally { base.close(); } };
const sync = (person) => use(person, (base) => base.sync(connect(d, person).own));
const remember = (person, entry) => use(person, async ({ store }) => { assert.ok(await saveMemoryAndPublication(store, entry, null)); return entry; });
/** Everything nobody has, as [bottle, its edition, its photos] and [memory, its bottle, its photos]. */
const guestHas = () => use(null, async ({ store }) => {
  const { bottles, memories } = await store.snapshot(), own = ({ id }) => !id.startsWith('example-');
  return {
    bottles: bottles.filter(({ bottle: it }) => own(it)).map(({ product, edition, bottle: it }) => [product.name, edition.name, [it.photo, it.labels?.front, it.labels?.back].map((photo) => photo?.id)]).sort((a, b) => String(a).localeCompare(String(b))),
    memories: memories.filter(own).map(({ title, bottleId, photos }) => [title, bottles.find(({ bottle: { id } }) => id === bottleId).product.name, photos.map(({ id }) => id)]).sort((a, b) => String(a).localeCompare(String(b))),
  };
});
const clear = async () => { for (const name of await stored()) await new Promise((resolve) => { indexedDB.deleteDatabase(name).onsuccess = resolve; }); };
const label = 'Còpia del compte';

test('without a copy, the collection of that person goes with its photos and its queue, and no other', async () => {
  const { ada, ben, nobody } = await people('gone');
  await remove(ada);
  await removeLeft(notes);
  const left = await stored();
  for (const name of namesOf(ada)) assert.ok(!left.includes(name));
  for (const name of [...namesOf(ben), 'bottlearium', 'bottlearium-sync']) assert.ok(left.includes(name));
  assert.deepEqual([await bottlesOf(ben), await bottlesOf(null)], [[['Of Ben', true]], nobody]);
  assert.equal(kept.size, 0);
});

test('with a copy, that of nobody has it with its photos, and that of the person goes too', async () => {
  const { ada, nobody } = await people('copied');
  await remove(ada, {}, true);
  await removeLeft(notes);
  assert.ok(!(await stored()).some((name) => name.includes(ada)));
  assert.deepEqual(await bottlesOf(null), [...nobody, ['Of copied', true]].sort());
});

test('nothing goes until the server has confirmed it', async () => {
  const { ada } = await people('unsure');
  for (const cutAfter of [1, 2]) {
    await assert.rejects(remove(ada, { cutAfter }));
    await removeLeft(notes);
    assert.deepEqual([notes.of(ada).step, await bottlesOf(ada)], ['asked', [['Of unsure', true]]]);
  }
  await remove(ada);
  await removeLeft(notes);
  assert.ok(!(await stored()).some((name) => name.includes(ada)));
});

test('if another tab holds it, it goes the next time that the app opens', async () => {
  const { ada, ben } = await people('held');
  const tab = await new Promise((resolve) => { const opening = indexedDB.open(`bottlearium-${ada}`); opening.onsuccess = () => resolve(opening.result); });
  await remove(ada);
  await removeLeft(notes);
  assert.equal(notes.of(ada).step, 'deleted');
  tab.close();
  await removeLeft(notes);
  assert.equal(notes.of(ada), undefined);
  assert.ok(!(await stored()).some((name) => name.includes(ada)));
  assert.deepEqual(await bottlesOf(ben), [['Of Ben', true]]);
});

test('only ids of people are ever removed', async () => {
  const { ada } = await people('strange');
  for (const strange of ['', 'sync', 'null', `${ada}-sync`]) notes.note(strange, 'deleted', false);
  const before = (await stored()).sort();
  await removeLeft(notes);
  assert.deepEqual((await stored()).sort(), before);
});

/** One bottle with a memory, both with photos, brought from the device to a new account. */
async function brought(handle) {
  await clear();
  const ada = await d.person(handle), wine = bottle('Alfa', { photo: image(), labels: { front: image() } });
  await use(null, ({ store }) => store.saveBottle(wine));
  const diary = await remember(null, memory(wine.bottle.id, { title: 'Diary', photos: [image()] }));
  await use(null, (guest) => use(ada, (base) => bringTo(base, guest, [])));
  await sync(ada);
  const photos = [wine.bottle.photo.id, wine.bottle.labels.front.id, undefined], picture = diary.photos[0].id;
  return { ada, wine, diary, photos, picture };
}
const change = (person, work) => use(person, async ({ store }) => {
  const { bottles, memories } = await store.snapshot();
  await work(store, bottles.find(({ product }) => product.name === 'Alfa'), memories.find(({ title }) => title === 'Diary'));
});

test('what was brought and then deleted from the device returns with the copy', async () => {
  const { ada, photos, picture } = await brought('emptied');
  await change(null, (store, view) => store.deleteBottle(view));
  assert.deepEqual(await guestHas(), { bottles: [], memories: [] });
  await remove(ada, {}, true);
  const all = { bottles: [['Alfa', undefined, photos]], memories: [['Diary', 'Alfa', [picture]]] };
  assert.deepEqual(await guestHas(), all);
  await removeLeft(notes);
  assert.deepEqual(await guestHas(), all);
});

test('only the memory was deleted from the device: it returns to its bottle', async () => {
  const { ada, photos, picture } = await brought('emptied2');
  await change(null, (store, _, entry) => store.deleteMemory(entry.id));
  await remove(ada, {}, true);
  assert.deepEqual(await guestHas(), { bottles: [['Alfa', undefined, photos]], memories: [['Diary', 'Alfa', [picture]]] });
});

test('changed on both: both versions stay, with their photos; changed only in the account: the copy is brought up to date', async () => {
  const both = await brought('both'), added = image();
  const rename = (person, name, title, photo) => change(person, async (store, view, entry) => {
    await store.saveBottle({ ...view, product: { ...view.product, name } });
    await saveMemoryAndPublication(store, { ...entry, title, photos: photo ? [...entry.photos, photo] : entry.photos }, null);
  });
  await rename(both.ada, 'Of the account', 'Theirs', added);
  await rename(null, 'Of the device', 'Mine');
  await remove(both.ada, {}, true);
  const kept = await guestHas();
  assert.deepEqual(kept, {
    bottles: [['Of the account', undefined, both.photos], ['Of the device', undefined, both.photos]],
    memories: [['Mine', 'Of the device', [both.picture]], ['Theirs', 'Of the account', [both.picture, added.id]]],
  });
  await removeLeft(notes);
  assert.deepEqual(await guestHas(), kept);

  const one = await brought('onlythere'), more = image();
  await rename(one.ada, 'Newer', 'Later', more);
  await remove(one.ada, {}, true);
  assert.deepEqual(await guestHas(), { bottles: [['Newer', undefined, one.photos]], memories: [['Later', 'Newer', [one.picture, more.id]]] });
});

test('the same bottle with another photo on the device, and with another in the account from a second phone: all of them stay', async () => {
  await clear();
  const ada = await d.person('manyphotos'), [mine, theirs, second] = [image(), image(), image()];
  const wine = (photo) => bottle('Alfa', { photo });
  await use(ada, ({ store }) => store.saveBottle(wine(theirs)));
  const phone = await openBase(ada, 'second-phone');
  await phone.store.saveBottle(wine(second));
  await sync(ada);
  for (let i = 0; i < 2; i += 1) await phone.sync(connect(d, ada).own);
  phone.close();
  await sync(ada);
  await use(null, ({ store }) => store.saveBottle(wine(mine)));
  await remember(ada, memory((await use(ada, ({ store }) => store.snapshot())).bottles[0].bottle.id, { title: 'Theirs' }));
  // Cut before reaching the server, and again: nothing is copied twice.
  await assert.rejects(remove(ada, { before: async (path) => { if (path.endsWith('delete_account')) throw new TypeError('fetch failed'); } }, true));
  const all = await guestHas();
  const photoOf = new Map(all.bottles.map(([, edition, [whole]]) => [edition, whole]));
  assert.deepEqual([all.bottles.length, photoOf.get(undefined)], [3, mine.id]);
  assert.deepEqual([photoOf.get(label), photoOf.get(`${label} 2`)].sort(), [theirs.id, second.id].sort());
  assert.deepEqual(all.memories, [['Theirs', 'Alfa', []]]);
  await remove(ada, {}, true);
  await removeLeft(notes);
  assert.deepEqual(await guestHas(), all);
});

test('an account with something that could not be brought here is not deleted', async () => {
  const { ada } = await brought('incomplete');
  const far = bottle('Far');
  await use(ada, async (base) => {
    // Another phone adds a bottle right after this one has synced.
    const { own } = connect(d, ada);
    await base.sync(own);
    const phone = await openBase(ada, 'far-phone');
    await phone.store.saveBottle(far);
    await phone.sync(connect(d, ada).own);
    phone.close();
    await assert.rejects(base.photosElsewhere(own), /Not everything/);
  });
  for (const cutAfter of [0, 1]) {
    await use(ada, (base) => assert.rejects(sessionOf(ada, { cutAfter }).session.bringAll(base), { problem: 'offline' }));
  }
  await remove(ada, {}, true);
  assert.ok((await guestHas()).bottles.some(([name]) => name === 'Far'));
});

test('the answer to the deletion is lost: trying again works, and what was changed meanwhile is kept', async () => {
  const { ada, photos, picture } = await brought('lostanswer');
  const lose = { after: async (path) => { if (path.endsWith('delete_account')) throw new TypeError('fetch failed'); } };
  await assert.rejects(remove(ada, lose, true), { problem: 'offline' });
  assert.deepEqual([notes.of(ada), (await d.rows(ada, 'select id from profiles')).filter(({ id }) => id === ada)], [{ step: 'asked', keep: true }, []]);
  // Another tab that was still open.
  const late = image();
  await change(ada, (store, view) => saveMemoryAndPublication(store, memory(view.bottle.id, { title: 'Late', photos: [late] }), null));
  await removeLeft(notes);
  assert.ok((await stored()).includes(`bottlearium-${ada}`));
  // The same screen tries again: its state is still that of before.
  const { session } = sessionOf(ada), server = connect(d, ada);
  await use(ada, (base) => assert.rejects(session.bringAll(base), { problem: 'noProfile' }));
  const again = createSession({
    hasServer: true, mayBeSignedIn: () => true, redirectFailed: () => false, codeRefused: () => false, storedPerson: () => ada,
    openAccount: async () => ({ as: () => ({ ...server, profile: async () => ({ id: ada }) }), signedIn: async () => ada, onSignedIn: () => () => {}, signOut: async () => {} }),
  });
  await again.start();
  await use(ada, (base) => sendDeletion(again, base, notes));
  assert.equal(again.getState().status, 'signedOut');
  await removeLeft(notes);
  assert.ok(!(await stored()).some((name) => name.includes(ada)));
  assert.deepEqual(await guestHas(), { bottles: [['Alfa', undefined, photos]], memories: [['Diary', 'Alfa', [picture]], ['Late', 'Alfa', [late.id]]] });
});

test('while another tab holds the collection, what is deleted from the copy does not return', async () => {
  const { ada } = await brought('heldcopy');
  const tab = await new Promise((resolve) => { const opening = indexedDB.open(`bottlearium-${ada}`); opening.onsuccess = () => resolve(opening.result); });
  await remove(ada, {}, true);
  await removeLeft(notes);
  await change(null, (store, view) => store.deleteBottle(view));
  tab.close();
  await removeLeft(notes);
  assert.deepEqual([await guestHas(), notes.of(ada)], [{ bottles: [], memories: [] }, undefined]);
});

test('another device adds something between two attempts: it is in the copy before the account goes', async () => {
  const { ada, photos } = await brought('between'), added = image();
  const { session } = sessionOf(ada, { before: async (path) => { if (path.endsWith('delete_account') && !again) throw new TypeError('fetch failed'); } });
  let again = false;
  await session.start();
  notes.note(ada, 'asked', true);
  await use(ada, async (base) => {
    await assert.rejects(sendDeletion(session, base, notes), { problem: 'offline' });
    const phone = await openBase(ada, 'between-phone');
    await phone.sync(connect(d, ada).own);
    const far = bottle('Far', { photo: added });
    await phone.store.saveBottle(far);
    await saveMemoryAndPublication(phone.store, memory(far.bottle.id, { title: 'There' }), null);
    await phone.sync(connect(d, ada).own);
    phone.close();
    again = true;
    await sendDeletion(session, base, notes);
  });
  const all = await guestHas();
  assert.deepEqual(all.bottles, [['Alfa', undefined, photos], ['Far', undefined, [added.id, undefined, undefined]]]);
  assert.deepEqual(all.memories.map(([title]) => title), ['Diary', 'There']);
  assert.equal(notes.of(ada).step, 'deleted');
});

test('if the copy cannot be made again, the account is not deleted', async () => {
  const { ada } = await brought('nocopy');
  const paths = [], { session } = sessionOf(ada, { before: async (path) => { paths.push(path); if (path.endsWith('my_collection')) throw new TypeError('fetch failed'); } });
  await session.start();
  notes.note(ada, 'asked', true);
  await use(ada, (base) => assert.rejects(sendDeletion(session, base, notes), { problem: 'offline' }));
  assert.deepEqual([paths.some((path) => /delete_account|my_files/.test(path)), notes.of(ada).step], [false, 'asked']);
});

test('on recovering the connection somebody else is signed in, with or without a profile: nobody is deleted', async () => {
  const { ada } = await brought('expected'), ben = await d.person('expected2'), fresh = crypto.randomUUID();
  for (const other of [ben, fresh]) for (const keep of [true, false]) {
    let down = true;
    const asked = [];
    const session = createSession({
      hasServer: true, mayBeSignedIn: () => true, redirectFailed: () => false, codeRefused: () => false, storedPerson: () => down ? ada : other,
      openAccount: async () => {
        if (down) throw new TypeError('fetch failed');
        const as = (id) => { asked.push(id); return { ...connect(d, other, {}, id), profile: async () => other === ben ? { id: ben } : null }; };
        return { as, signedIn: async () => other, onSignedIn: () => () => {}, signOut: async () => { asked.push('out'); } };
      },
    });
    await session.start();
    assert.equal(session.person(), ada);
    down = false;
    notes.note(ada, 'asked', keep);
    await use(ada, (base) => assert.rejects(sendDeletion(session, base, notes), { problem: 'otherPerson' }));
    assert.deepEqual([asked, notes.of(ada)], [[other], { step: 'asked', keep }]);
  }
  for (const person of [ada, ben]) assert.equal((await d.rows(person, 'select id from profiles where id = $1', [person])).length, 1);
});

test('the copy has the points of the memories with their pictures, and both when it was moved on both', async () => {
  await clear();
  const ada = await d.person('points'), wine = bottle('Alfa'), map = (text) => new Blob([text]);
  const place = (lat, picture) => ({ region: 'Priorat', exact: '', point: { lat, lon: 1 }, ...(picture && { picture: map(picture) }) });
  await use(null, ({ store }) => store.saveBottle(wine));
  const entry = await remember(null, memory(wine.bottle.id, { title: 'Moved', place: place(1, 'one') }));
  await remember(null, memory(wine.bottle.id, { title: 'Same', place: place(5) }));
  await use(null, (guest) => use(ada, (base) => bringTo(base, guest, [])));
  await use(ada, async ({ store }) => {
    for (const it of (await store.snapshot()).memories) await saveMemoryAndPublication(store, { ...it, place: it.title === 'Same' ? place(5, 'five') : place(2, 'two') }, null);
  });
  await remember(null, { ...entry, place: place(3, 'three') });
  await remove(ada, {}, true);
  const { memories } = await use(null, ({ store }) => store.snapshot());
  const own = memories.filter(({ id }) => !id.startsWith('example-'));
  assert.deepEqual((await Promise.all(own.map(async ({ title, place: { point, picture } }) => [point.lat, title, await picture?.text()]))).sort(),
    [[2, 'Moved', 'two'], [3, 'Moved', 'three'], [5, 'Same', 'five']]);
});

test('the copy has the labels behind, also without the photo that they were read from', async () => {
  await clear();
  const ada = await d.person('labelsbehind'), part = () => ({ ...image(), bottom: 0.1, top: 0.3, width: 0.8 });
  const [alone, read, blank, photo] = [part(), part(), image(), image()], back = image(), front = part();
  await use(ada, async ({ store }) => {
    await store.saveBottle(bottle('Alone', { photo, appearance: { label: front, backLabel: alone } }));
    await store.saveBottle(bottle('Read', { photo: image(), labels: { back }, appearance: { label: part(), backLabel: read }, backRead: back.id }));
    await store.saveBottle(bottle('Blank', { photo: image(), labels: { back: blank }, appearance: { label: part() }, backRead: blank.id }));
  });
  // One that was already here, with nothing behind.
  await use(null, ({ store }) => store.saveBottle(bottle('Alone', { photo, appearance: { label: front } })));
  await remove(ada, {}, true);
  await removeLeft(notes);
  const { bottles } = await use(null, ({ store }) => store.snapshot());
  const of = (name) => { const { bottle: it } = bottles.find(({ product }) => product.name === name); return [it.labels?.back?.id, it.appearance.backLabel?.id, it.backRead]; };
  assert.deepEqual([of('Alone'), of('Read'), of('Blank')], [[undefined, alone.id, undefined], [back.id, read.id, back.id], [blank.id, undefined, blank.id]]);
});

test('signing out can take the collection of that person off this device, and no other; signing in brings it back', async () => {
  const { ada, ben, nobody } = await people('tidyada');
  await sync(ada);
  forget.add(ada);
  await removeForgotten(null, forget);
  const left = await stored();
  for (const name of namesOf(ada)) assert.ok(!left.includes(name));
  assert.deepEqual([await bottlesOf(ben), await bottlesOf(null), forget.all()], [[['Of Ben', true]], nobody, []]);
  await sync(ada);
  assert.deepEqual(await bottlesOf(ada), [['Of tidyada', true]]);
});

test('what is not in the account yet never goes, even if it was changed after asking', async () => {
  const { ada, ben } = await people('lateada');
  // Never uploaded.
  forget.add(ben);
  await sync(ada);
  forget.add(ada);
  // In another tab, before it closed.
  await add(ada, 'Late');
  await removeForgotten(null, forget);
  assert.deepEqual([await bottlesOf(ada), await bottlesOf(ben)], [[['Late', true], ['Of lateada', true]], [['Of Ben', true]]]);
  // Nor is it asked again on its own once it has gone up.
  assert.deepEqual(forget.all(), []);
  await sync(ada);
  await removeForgotten(null, forget);
  assert.equal((await bottlesOf(ada)).length, 2);
});

test('a photo that the server refused keeps the collection here too', async () => {
  const ada = await d.person('refusedada');
  await use(ada, (base) => base.store.saveBottle(bottle('Refused', { photo: image('broken') })));
  await sync(ada);
  forget.add(ada);
  await removeForgotten(null, forget);
  assert.deepEqual(await bottlesOf(ada), [['Refused', true]]);
});

test('whoever is back before it goes keeps it, and if another tab holds it, it goes later', async () => {
  const ada = await d.person('backada');
  await add(ada, 'Back');
  await sync(ada);
  forget.add(ada);
  await removeForgotten(ada, forget);
  assert.deepEqual([await bottlesOf(ada), forget.all()], [[['Back', true]], []]);
  const tab = await new Promise((resolve) => { const opening = indexedDB.open(`bottlearium-${ada}`); opening.onsuccess = () => resolve(opening.result); });
  forget.add(ada);
  await removeForgotten(null, forget);
  assert.deepEqual(forget.all(), [ada]);
  tab.close();
  await removeForgotten(null, forget);
  assert.deepEqual([forget.all(), (await stored()).some((name) => name.includes(ada))], [[], false]);
});
