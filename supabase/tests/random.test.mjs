// Random days of two people, each on the same two devices, one of them with two tabs, who also pass things to and from the collection of nobody, over a network that loses, delays and cuts.
// More of them: ROUNDS=500 SEED=7 node --test --test-timeout=0 supabase/tests/random.test.mjs. To repeat one: SEED=7 ROUND=123 ROUNDS=1.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { saveMemoryAndPublication } from '../../app/src/storage.ts';
import { bringTo, openBase, sharedIn } from '../../app/src/social/sync.ts';
import { openDatabase } from './database.mjs';
import { bottle, connect, image, memory } from './network.mjs';

let d;
before(async () => { d = await openDatabase(); });
after(() => d.close());

let seed;
function random() {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const levels = ['none', 'region', 'exact'];
const choices = [null, ...['followers', 'public'].flatMap((audience) => levels.map((precision) => ({ audience, precision })))];
const within = (it, choice) => choice && (choice.audience === 'public' || it.audience === 'followers') && levels.indexOf(it.precision) <= levels.indexOf(choice.precision);
const same = (a, b) => a?.audience === b?.audience && a?.precision === b?.precision;

async function round(number) {
  const log = [], tag = `r${number}s${seed >>> 0}`.slice(0, 20);
  const people = [];
  for (const name of ['a', 'b']) {
    const id = await d.person(`${name}${tag}`);
    // `consents`: what this person has chosen to share the first memory as, since the last time that a narrower choice was synced.
    people.push({ id, name, consents: [], photos: new Set(), removed: new Set(), memories: new Set(), deleted: new Set(),
      // What came from the collection of nobody, that others may have filled: whose it was, its photos, and the titles chosen to be shared.
      from: new Set([name]), foreign: new Set(), chosen: new Set() });
  }
  // Screens 0 and 1 are two tabs of one device; screen 2 is another device.
  const screens = [];
  for (const deviceName of ['x', 'x', 'y']) {
    const bases = [];
    for (const person of [...people, null]) bases.push(await openBase(person?.id ?? null, `${tag}-${deviceName}-${person?.name ?? 'nobody'}`));
    screens.push({ device: deviceName, bases, person: 0 });
  }
  const nobody = { from: new Set(['nobody']), photos: new Set() };
  const session = { x: 0, y: 0 }, held = [];
  const read = async (base) => {
    const { memories, publications } = await base.store.snapshot();
    return memories.filter(({ id }) => !id.startsWith('example-')).map(({ pending: _, ...entry }) => ({ ...entry, sharing: publications.find(({ memoryId }) => memoryId === entry.id)?.sharing ?? null }));
  };
  const save = async (base, { sharing, ...entry }) => { await saveMemoryAndPublication(base.store, entry, sharing); };
  const sync = async (screen, state = {}) => {
    const person = people[screen.person];
    await screen.bases[screen.person].sync(connect(d, people[session[screen.device]].id, state, person.id).own);
  };
  let failure = '';
  const check = (fine, text) => { if (!fine && !failure) failure = `${text}\n${log.join(' ')}`; };
  const checkServer = async () => {
    for (const person of people) {
      const { rows } = await d.db.query('select id, title, audience, precision from memories where owner_id = $1', [person.id]);
      for (const row of rows) {
        check(person.from.has(row.title.split('-')[0]), `${row.title} is with ${person.name}`);
        if (row.audience && row.id === person.main) check(person.consents.some(({ sharing }) => within(row, sharing)), `shared wider than chosen: ${row.audience} ${row.precision}`);
        if (row.id !== person.main) check(!row.audience || person.chosen.has(row.title), 'shared without choosing it');
      }
      const { rows: photos } = await d.db.query('select id from photos where owner_id = $1', [person.id]);
      for (const { id } of photos) check(person.photos.has(id) || person.foreign.has(id), `a photo of somebody else is with ${person.name}`);
    }
  };

  for (const [index, person] of people.entries()) {
    const wine = bottle(`${person.name}-wine`), first = memory(wine.bottle.id, { title: `${person.name}-first`, photos: [image()] });
    person.main = first.id;
    person.memories.add(first.id);
    person.photos.add(first.photos[0].id);
    await screens[index * 2].bases[index].store.saveBottle(wine);
    await save(screens[index * 2].bases[index], { ...first, sharing: null });
  }

  let time = 0;
  for (let turn = 0; turn < 24 && !failure; turn += 1) {
    time += 1;
    const screen = pick(screens), person = people[screen.person], base = screen.bases[screen.person];
    const op = pick(['sync', 'sync', 'sync', 'sync', 'lost', 'lost', 'cut', 'late', 'deliver', 'share', 'share', 'share', 'edit', 'photo', 'unphoto', 'add', 'delete', 'person', 'look', 'nobody', 'nobody', 'bring', 'bring', 'back']);
    log.push(`${op}${screens.indexOf(screen)}${person.name}`);
    const mine = await read(base), main = mine.find(({ id }) => id === person.main);
    if (op === 'share' && main) {
      const sharing = pick(choices);
      log.push(`(${sharing ? sharing.audience + sharing.precision : 'none'})`);
      if (same(sharing, main.sharing)) continue;
      person.consents.push({ time, sharing, device: screen.device, fresh: true });
      await save(base, { ...main, sharing });
    } else if (op === 'edit' && main) await save(base, { ...main, title: `${person.name}-${turn}` });
    else if (op === 'photo' && main) {
      const photo = image(random() < 0.2 ? 'broken' : undefined);
      person.photos.add(photo.id);
      // As a form that was opened before some of the others arrived.
      await save(base, { ...main, photos: [...main.photos.slice(0, 1), photo] });
    } else if (op === 'unphoto' && main?.photos.length) {
      const { id } = pick(main.photos);
      person.removed.add(id);
      await base.removePhotos(main.id, [id]);
    } else if (op === 'add' && main) {
      const entry = memory(main.bottleId, { title: `${person.name}-added${turn}` });
      person.memories.add(entry.id);
      await save(base, { ...entry, sharing: null });
    } else if (op === 'delete') {
      const entry = mine.find(({ id }) => id !== person.main);
      if (entry) { person.deleted.add(entry.id); await base.store.deleteMemory(entry.id); }
    } else if (op === 'person') session[screen.device] = 1 - session[screen.device]; // In another tab: this one has not noticed.
    else if (op === 'look') screen.person = session[screen.device];
    else if (op === 'nobody') {
      const guest = screen.bases[2], wine = bottle('nobody-wine');
      await guest.store.saveBottle(wine).catch(() => {});
      const { bottles } = await guest.store.snapshot();
      const entries = (await read(guest)).filter(({ title }) => title.startsWith('nobody'));
      if (entries.length && random() < 0.4) await save(guest, { ...pick(entries), comment: `Text ${turn}` });
      else await save(guest, { ...memory(bottles.find(({ product }) => product.name === 'nobody-wine').bottle.id, { title: `nobody-${screen.device}${turn}` }), sharing: choices[6] });
    } else if ((op === 'bring' || op === 'back') && screen.device === 'x') {
      const guest = screen.bases[2], [target, source] = op === 'bring' ? [base, guest] : [guest, base];
      const [had, before] = [new Set((await read(target)).map(({ id }) => id)), JSON.stringify(await read(source))];
      const publish = op === 'bring' ? (await sharedIn(source, target)).filter(() => random() < 0.5).map(({ memory }) => memory) : [];
      const [to, of] = op === 'bring' ? [{ from: person.from, photos: person.foreign }, nobody] : [nobody, { from: person.from, photos: new Set([...person.photos, ...person.foreign]) }];
      for (const value of of.from) to.from.add(value);
      for (const value of of.photos) to.photos.add(value);
      for (const { title } of publish) person.chosen.add(title);
      // The app closes halfway, sometimes right after writing.
      const real = {}, count = random() < 0.5 ? Infinity : 1 + Math.floor(random() * 5);
      let calls = 0;
      for (const name of ['saveBottle', 'saveMemory', 'setFavorites', 'finishPublication']) {
        real[name] = target.store[name];
        target.store[name] = async (...args) => {
          if (++calls === count && random() < 0.5) throw new Error('closed');
          const result = await real[name].apply(target.store, args);
          if (calls === count) throw new Error('closed');
          return result;
        };
      }
      try { await bringTo(target, source, publish.map(({ id }) => id)); } catch (error) { check(error.message === 'closed', `not brought: ${error.message}`); }
      Object.assign(target.store, real);
      check(JSON.stringify(await read(source)) === before, 'the first collection changed');
      const now = await read(target);
      check([...had].every((id) => now.some((entry) => entry.id === id)), 'the second collection lost something');
      check(new Set(now.map(({ title }) => title)).size === now.length, `brought twice: ${now.map(({ title }) => title)}`);
    } else if (op === 'deliver') { for (const deliver of held.splice(0)) await deliver(); }
    else if (['sync', 'lost', 'cut', 'late'].includes(op)) {
      const count = 1 + Math.floor(random() * 6), call = pick(['save_memory', 'save_bottle', 'save_photos', 'remove_memory']);
      const state = {
        sync: {}, cut: { cutAfter: count }, lost: { async after(path) { if (path.endsWith(call)) throw new TypeError('fetch failed'); } },
        late: { delay: (path, deliver) => path.endsWith(call) && held.push(deliver) },
      }[op];
      const last = person.consents.filter(({ device }) => device === screen.device).at(-1);
      const other = person !== people[session[screen.device]];
      const stored = async () => (await d.db.query('select audience, precision from memories where id = $1', [person.main])).rows[0];
      const was = await stored();
      let error;
      try { await sync(screen, state); } catch (caught) { error = caught; }
      check(!error || /fetch failed/.test(error.message) || (other && error.message === 'other_person'), `failed: ${error?.message}`);
      check(!other || error, 'worked for another person');
      // From here on only this choice counts, and whatever was chosen later.
      // A choice that changes nothing on the server is no news for the other device.
      const news = last?.fresh && !same(was, await stored());
      if (!error && last) last.fresh = false;
      if (!error && news) person.consents = person.consents.filter((consent) => consent.time >= last.time);
    }
    await checkServer();
  }

  // Everything calms down.
  for (const deliver of held.splice(0)) await deliver();
  await checkServer();
  for (const index of [0, 1]) {
    const person = people[index];
    session.x = session.y = index;
    for (const screen of screens) screen.person = index;
    for (let time = 0; time < 2; time += 1) for (const screen of screens) await sync(screen);
    await checkServer();
    const seen = [];
    for (const screen of screens) {
      const { changed } = await screen.bases[index].sync(connect(d, person.id).own), mine = await read(screen.bases[index]);
      check(!changed, 'never settles');
      const main = mine.find(({ id }) => id === person.main);
      const broken = (photo) => photo.blob.type === 'broken';
      check(mine.every(({ id }) => !person.deleted.has(id)), 'a deleted memory came back');
      check([...person.memories].every((id) => person.deleted.has(id) || mine.some((entry) => entry.id === id)), 'a memory was lost');
      check(main?.photos.every(({ id }) => !person.removed.has(id)), 'a removed photo came back');
      seen.push(JSON.stringify([main?.title, main?.sharing, main?.photos.filter((photo) => !broken(photo)).map(({ id }) => id).sort(), mine.map(({ id, comment }) => id + comment).sort()]));
      const pending = await screen.bases[index].pending();
      check(pending === new Set(mine.flatMap(({ photos }) => photos).filter(broken).map(({ id }) => id)).size, `pending: ${pending}`);
      check(new Set(mine.map(({ title }) => title)).size === mine.length, `twice: ${mine.map(({ title }) => title)}`);
      person.kept = new Set([...person.kept ?? [], ...main?.photos.map(({ id }) => id) ?? []]);
    }
    check([...person.photos].every((id) => person.removed.has(id) || person.kept.has(id)), 'a photo was lost');
    check(new Set(seen).size === 1, `the devices differ: ${seen.join(' / ')}`);
  }
  for (const { bases } of screens) for (const base of bases) base.close();
  return { failure, log: log.join(' ') };
}

test('random days end with everything in place, nothing shared beyond what was chosen and nobody mixed with anybody', async () => {
  const first = Number(process.env.SEED ?? 1), rounds = Number(process.env.ROUNDS ?? 25), seen = new Set();
  const from = Number(process.env.ROUND ?? 0);
  for (let number = from; number < from + rounds; number += 1) {
    seed = Math.imul(first * 100003 + number, 2654435761);
    const { failure, log } = await round(number);
    assert.ok(!failure, `SEED=${first} ROUND=${number}: ${failure}`);
    seen.add(log);
  }
  assert.equal(seen.size, rounds);
});
