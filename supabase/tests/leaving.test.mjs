// What a deleted account leaves on the device: app/src/social/leaving.ts.
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { leavingNotes, removeLeft } from '../../app/src/social/leaving.ts';
import { createSession } from '../../app/src/social/session.ts';
import { bringTo, openBase } from '../../app/src/social/sync.ts';
import { openDatabase } from './database.mjs';
import { bottle, connect, image } from './network.mjs';

let d, notes, kept;
before(async () => { d = await openDatabase(); });
after(() => d.close());
beforeEach(() => {
  kept = new Map();
  notes = leavingNotes({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) });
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
/** Deletes the account through the session, like the screen does. */
async function remove(person, state = {}) {
  const server = connect(d, person, state);
  const session = createSession({
    hasServer: true, mayBeSignedIn: () => true, redirectFailed: () => false, storedPerson: () => person,
    openAccount: async () => ({ as: () => server, signedIn: async () => person, onSignedIn: () => () => {}, signOut: async () => {} }),
  });
  await session.start();
  notes.note(person, 'asked');
  await session.deleteAccount(() => notes.note(person, 'deleted'));
}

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
  const [guest, base] = [await openBase(null), await openBase(ada)];
  await bringTo(guest, base, []);
  guest.close();
  base.close();
  await remove(ada);
  await removeLeft(notes);
  assert.ok(!(await stored()).some((name) => name.includes(ada)));
  assert.deepEqual(await bottlesOf(null), [...nobody, ['Of copied', true]].sort());
});

test('nothing goes until the server has confirmed it', async () => {
  const { ada } = await people('unsure');
  for (const cutAfter of [1, 2]) {
    await assert.rejects(remove(ada, { cutAfter }));
    await removeLeft(notes);
    assert.deepEqual([notes.step(ada), await bottlesOf(ada)], ['asked', [['Of unsure', true]]]);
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
  assert.equal(notes.step(ada), 'deleted');
  tab.close();
  await removeLeft(notes);
  assert.equal(notes.step(ada), undefined);
  assert.ok(!(await stored()).some((name) => name.includes(ada)));
  assert.deepEqual(await bottlesOf(ben), [['Of Ben', true]]);
});

test('only ids of people are ever removed', async () => {
  const { ada } = await people('strange');
  for (const strange of ['', 'sync', 'null', `${ada}-sync`]) notes.note(strange, 'deleted');
  const before = (await stored()).sort();
  await removeLeft(notes);
  assert.deepEqual((await stored()).sort(), before);
});
