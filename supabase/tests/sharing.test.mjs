// Real permissions and RPCs on the local Postgres, including Storage and the sync of a second device.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { saveMemoryAndPublication } from '../../app/src/storage.ts';
import { openBase } from '../../app/src/social/sync.ts';
import { openDatabase } from './database.mjs';
import { connect } from './network.mjs';

let d, sequence = 0;
before(async () => { d = await openDatabase(); });
after(() => d.close());

const uuid = () => crypto.randomUUID();
const person = (hidden = false) => d.person(`taster_${++sequence}`, hidden);
const follow = (me, person) => d.call(me, 'follow_person', { person });
async function mutual(a, b) {
  for (const [me, other] of [[a, b], [b, a]]) {
    if (await follow(me, other) === 'requested') await d.call(other, 'answer_request', { person: me, accept: true });
  }
}
const cellar = (me) => d.call(me, 'my_collection');
const posts = (me, person) => d.call(me, 'get_posts', { person });
const invite = (me, memory, person, request = uuid()) => d.call(me, 'invite_taster', { memory, person, request });
const invitations = (me) => d.call(me, 'get_invitations');
const answer = (me, invitation, accept = true) => d.call(me, 'answer_invitation', { invitation, accept });
const remove = (me, memory, invitation) => d.call(me, 'remove_taster', { memory, invitation });
const gathering = (me, memory) => d.call(me, 'get_gathering', { memory });
const ids = (people = []) => people.map(({ id }) => id).sort();
const members = (group) => ids(group?.members.map(({ person }) => person));
const companions = async (viewer, author) => ids((await posts(viewer, author))[0].companions);
const files = async (me, owner, bucket = 'photos') => (await d.rows(me,
  'select name from storage.objects where bucket_id = $1 and starts_with(name, $2)', [bucket, `${owner}/`]))
  .map(({ name }) => name.split('/')[1]).sort();
const upload = (owner, id, bucket = 'photos') => d.rows(owner, 'insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, `${owner}/${id}`]);
const addPhotos = (me, rows) => d.call(me, 'save_photos', { photos: JSON.stringify(rows) });
const bottle = { name: 'Ampolla de prova', vintage: '2021', origin: 'Vall de prova', category: 'sweet', volume: 750, abv: 12.5, shape: 'round' };
const entry = { title: 'Private title', comment: 'Private text', rating: 4, date: '2025-12-01', region: 'Private region', exact: 'Private spot', lat: 1.23, lon: -4.56 };
async function setup({ look, share = {}, hidden = false } = {}) {
  const a = await person(hidden), b = await person();
  await mutual(a, b);
  const wine = { ...bottle, id: uuid(), appearance: look };
  await d.call(a, 'save_bottle', { bottle: wine });
  const memory = { ...entry, ...share, id: uuid(), bottle_id: wine.id };
  await d.call(a, 'save_memory', { memory });
  return { a, b, m: memory.id, wine, memory };
}
const join = async (a, m, b) => answer(b, await invite(a, m, b));

test('only accepted mutual follows can be invited, only by the owner, never by a visitor or another session', async () => {
  const { a, b, m } = await setup();
  const c = await person(true);
  await follow(c, a);
  await assert.rejects(invite(a, m, c), /not_found/);
  assert.equal(await follow(a, c), 'requested');
  for (const other of [a, c, uuid()]) await assert.rejects(invite(a, m, other), /not_found/);
  await assert.rejects(invite(b, m, a), /not_found/);
  assert.deepEqual(ids(await d.call(a, 'get_mutuals')), [b]);
  await d.call(c, 'answer_request', { person: a, accept: true });
  assert.deepEqual(ids(await d.call(a, 'get_mutuals')), [b, c].sort());
  const { handle } = await d.call(c, 'my_profile');
  assert.deepEqual(ids(await d.call(a, 'get_mutuals', { query: handle })), [c]);
  const id = await invite(a, m, b);
  for (const [name, args] of [
    ['get_mutuals', {}], ['get_invitations', {}], ['get_gathering', { memory: m }],
    ['invite_taster', { memory: m, person: c }], ['answer_invitation', { invitation: id, accept: true }],
    ['remove_taster', { memory: m, invitation: id }], ['leave_gathering', { memory: m }],
  ]) {
    await assert.rejects(d.call(null, name, args), { code: '42501' }, name);
    await assert.rejects(d.call(c, name, { ...args, me: a }), /other_person/, name);
  }
  assert.deepEqual(ids(await invitations(b)), [id]);
  assert.deepEqual(await invitations(c), []);
  for (const table of ['tastings', 'invite_log']) {
    for (const viewer of [a, b, c, null]) await assert.rejects(d.rows(viewer, `select * from private.${table}`), { code: '42501' });
  }
  const { rows } = await d.db.query(`select proname from pg_proc where pronamespace = 'private'::regnamespace
    and proname in ('copied_look', 'receive_bottle') and has_function_privilege('authenticated', oid, 'execute')`);
  assert.deepEqual(rows, []);
});

test('the bell shows only the invitation, rejection is silent and a late acceptance cannot undo it', async () => {
  const { a, b, m, wine } = await setup();
  const c = await person(), news = await d.call(a, 'get_news'), activity = await d.call(a, 'get_activity');
  const request = uuid(), id = await invite(a, m, b, request);
  assert.equal(await invite(a, m, b, request), id);
  assert.equal((await d.call(b, 'get_news')).invitations, 1);
  const pending = await invitations(b);
  assert.deepEqual(ids(pending), [id]);
  assert.equal(pending[0].person.id, a);
  assert.equal(pending[0].bottle.name, wine.name);
  assert.doesNotMatch(JSON.stringify(pending), /Private/);
  assert.deepEqual((await cellar(b)).bottles, []);
  assert.deepEqual((await cellar(b)).memories, []);
  assert.deepEqual(ids((await gathering(a, m)).pending), [id]);
  for (const viewer of [b, c]) {
    assert.equal(await gathering(viewer, m), null);
    assert.deepEqual(await d.rows(viewer, 'select * from memories where owner_id = $1', [a]), []);
  }
  assert.equal(await answer(c, id), null);
  assert.equal(await answer(c, id, false), null);
  assert.deepEqual(ids(await invitations(b)), [id]);
  assert.equal(await answer(b, id, false), null);
  assert.equal(await answer(b, id), null);
  assert.deepEqual(await invitations(b), []);
  assert.equal((await d.call(b, 'get_news')).invitations ?? 0, 0);
  assert.deepEqual(await d.call(a, 'get_news'), news);
  assert.deepEqual(await d.call(a, 'get_activity'), activity);
  assert.deepEqual((await cellar(b)).bottles, []);
});

test('accepting twice keeps one private memory, even with late answers and a collision between owners’ local ids', async () => {
  const { a, b, m, wine } = await setup();
  await d.call(b, 'save_bottle', { bottle: { id: wine.id, name: 'Other' } });
  await d.call(b, 'save_memory', { memory: { ...entry, id: m, bottle_id: wine.id, comment: 'Other' } });
  const invitation = await invite(a, m, b);
  const first = await answer(b, invitation);
  assert.ok(first && first !== m);
  assert.equal(await answer(b, invitation), first);
  await answer(b, invitation, false);
  const { memories, bottles, photos } = await cellar(b);
  assert.deepEqual(ids(memories), [m, first].sort());
  assert.equal(bottles.length, 2);
  const copy = memories.find(({ id }) => id === first);
  assert.notEqual(copy.bottle_id, wine.id);
  assert.deepEqual([copy.title, copy.comment, copy.rating, copy.region, copy.exact, copy.lat, copy.lon, copy.audience, copy.date],
    ['', '', null, '', '', null, null, null, entry.date]);
  assert.equal(memories.find(({ id }) => id === m).comment, 'Other');
  assert.deepEqual(photos, []);
  assert.deepEqual(await posts(a, b), []);
  assert.equal(await gathering(b, m), null);
  assert.deepEqual(members(await gathering(b, first)), [a]);
  assert.deepEqual(members(await gathering(a, m)), [b]);
  assert.deepEqual(await invitations(b), []);
});

test('the same identity adds a memory without overwriting the guest’s bottle, but a conflicting category stays apart', async () => {
  const { a, b, m } = await setup();
  for (const [guest, changes, same] of [[b, {}, true], [await person(), { category: null, abv: null }, true],
    [await person(), { category: 'white' }, false], [await person(), { abv: 13 }, false]]) {
    if (guest !== b) await mutual(a, guest);
    const own = { ...bottle, id: uuid(), name: 'AMPÓLLA-de.prova', origin: 'My origin', appearance: { glass: '#abbccc' }, ...changes };
    await d.call(guest, 'save_bottle', { bottle: own });
    await d.call(guest, 'save_memory', { memory: { ...entry, id: uuid(), bottle_id: own.id } });
    const accepted = await join(a, m, guest);
    const { bottles, memories } = await cellar(guest);
    assert.equal(bottles.length, same ? 1 : 2);
    assert.equal(memories.length, 2);
    assert.equal(memories.find(({ id }) => id === accepted).bottle_id === own.id, same);
    assert.deepEqual(bottles.find(({ id }) => id === own.id).appearance, own.appearance);
  }
});

test('all members can contribute, but the post names only visible participants and never contains another’s contribution', async () => {
  const { a, b, m } = await setup({ share: { audience: 'public', precision: 'none' } });
  const c = await person(), viewer = await person();
  await mutual(a, c);
  const mine = await join(a, m, b);
  const pending = await invite(a, m, c);
  assert.deepEqual((await gathering(b, mine)).pending, []);
  assert.deepEqual(await companions(viewer, a), [b]);
  assert.deepEqual(await companions(c, a), [b]);
  const theirs = await answer(c, pending);
  const copy = (await cellar(b)).memories[0];
  await d.call(b, 'save_memory', { memory: { ...copy, title: 'Guest title', rating: 2, comment: 'Guest comment' } });
  const photo = uuid();
  await upload(b, photo);
  await addPhotos(b, [{ id: photo, item_id: mine, kind: 'memory' }]);
  for (const [who, id] of [[a, m], [c, theirs]]) {
    const guest = (await gathering(who, id)).members.find(({ person }) => person.id === b);
    assert.deepEqual([guest.title, guest.comment, guest.rating], ['Guest title', 'Guest comment', 2]);
    assert.deepEqual(guest.photoIds, [photo]);
    assert.deepEqual(await files(who, b), [photo]);
    assert.deepEqual(await d.rows(who, "update memories set comment = 'Overwrite' where owner_id = $1 returning id", [b]), []);
  }
  const [post] = await posts(viewer, a);
  assert.deepEqual(ids(post.companions), [b, c].sort());
  assert.deepEqual([post.title, post.comment, post.rating], [entry.title, entry.comment, entry.rating]);
  assert.doesNotMatch(JSON.stringify(post), /Guest/);
  assert.deepEqual(post.photoIds, []);
  assert.deepEqual(await files(viewer, b), []);
  assert.deepEqual(ids(await posts(viewer, b)), [post.id]);
  assert.equal(await gathering(viewer, mine), null);
  await d.call(b, 'update_profile', { changes: { isPrivate: true } });
  assert.deepEqual(await companions(viewer, a), [c]);
  assert.deepEqual(await companions(a, a), [b, c].sort());
  await d.call(viewer, 'block_person', { person: c });
  assert.deepEqual(await companions(viewer, a), []);
  await d.call(viewer, 'block_person', { person: a });
  assert.equal(await d.call(viewer, 'get_post', { post: post.id }), null);
});

test('the current precision, including withdrawal, filters each contribution, and no location is stored in the copy', async () => {
  const { a, b, m, memory } = await setup({ share: { audience: 'followers', precision: 'exact' } });
  const mine = await join(a, m, b);
  let revision = 1;
  for (const precision of ['exact', 'region', 'none', null]) {
    if (precision !== 'exact') {
      await d.call(a, 'save_memory', { memory: { ...memory, revision: revision++, audience: precision ? 'followers' : null, precision } });
    }
    const group = await gathering(b, mine);
    const [host] = group.members;
    const { region, exact, lat, lon } = entry;
    assert.deepEqual([host.region, host.exact, host.lat, host.lon],
      precision === 'exact' ? [region, exact, lat, lon] : [precision === 'region' ? region : null, null, null, null]);
    if (precision !== 'exact') assert.doesNotMatch(JSON.stringify(group), /Private spot|1\.23|-4\.56/);
    if (!precision || precision === 'none') assert.doesNotMatch(JSON.stringify(group), /Private region/);
    assert.doesNotMatch(JSON.stringify(await cellar(b)), /Private/);
  }
});

test('only actual memory photos travel, never originals, including ones removed or registered later', async () => {
  const { a, b, m, wine } = await setup();
  const c = await person(), original = ['whole', 'front', 'back'].map((kind) => ({ id: uuid(), item_id: wine.id, kind }));
  const shared = uuid(), later = uuid();
  const pictures = [shared, ...original.map(({ id }) => id), later];
  for (const id of pictures) await upload(a, id);
  await addPhotos(a, [...original, ...pictures.map((id, position) => ({ item_id: m, id, kind: 'memory', position }))]);
  const invitation = await invite(a, m, b);
  assert.deepEqual(await files(b, a), []);
  const mine = await answer(b, invitation);
  assert.deepEqual(await files(b, a), [shared, later].sort());
  assert.deepEqual((await gathering(b, mine)).members[0].photoIds, [shared, later]);
  const client = connect(d, b);
  const [contribution] = (await client.social.gathering(mine)).members;
  assert.equal(contribution.photos.length, 2);
  assert.ok(contribution.photos.every((photo) => photo instanceof Blob));
  assert.deepEqual((await client.social.gathering(mine, false)).members[0].photos, []);
  assert.deepEqual(await d.rows(b, 'select * from photos where owner_id = $1', [a]), []);
  assert.deepEqual(await files(c, a), []);
  assert.deepEqual(await files(null, a), []);
  await addPhotos(a, [...original.map((row) => ({ ...row, removed: true })), { id: later, item_id: wine.id, kind: 'front' }]);
  assert.deepEqual(await files(b, a), [shared]);
  assert.deepEqual((await gathering(b, mine)).members[0].photoIds, [shared]);
  await addPhotos(a, [{ item_id: m, id: shared, kind: 'memory', removed: true }]);
  assert.deepEqual(await files(b, a), []);
  assert.deepEqual((await gathering(b, mine)).members[0].photoIds, []);
});

test('acceptance copies both flattened labels into the guest’s own Storage, and sync keeps an independent drawing and diary', async () => {
  const label = () => ({ id: uuid(), bottom: 0.1, top: 0.6, width: 0.9 });
  const look = { label: label(), backLabel: label(), glass: '#aabbcc', capsule: '#abcdef', profile: [[0, 0.2], [1, 0.1]] };
  const { a, b, m, wine } = await setup({ hidden: true, look });
  const client = connect(d, b), sides = ['label', 'backLabel'];
  const originals = ['front', 'back', 'whole'].map((kind) => ({ id: uuid(), kind, item_id: wine.id }));
  await addPhotos(a, originals);
  for (const { id } of originals) await upload(a, id);
  await invite(a, m, b);
  await d.call(b, 'unfollow_person', { person: a });
  assert.deepEqual(await d.call(b, 'get_cellar', { person: a }), []);
  const [unready] = await client.social.invitations();
  await assert.rejects(client.social.answerInvitation(unready, true));
  assert.deepEqual((await cellar(b)).bottles, []);
  for (const side of sides) await upload(a, look[side].id, 'labels');
  const [ready] = await client.social.invitations();
  const mine = await client.social.answerInvitation(ready, true);
  assert.ok(mine);
  assert.equal(await client.social.answerInvitation(ready, true), mine);
  assert.deepEqual(await files(b, a), []);
  assert.deepEqual(await files(b, b), []);
  const { bottles: [copy], photos } = await cellar(b);
  assert.deepEqual(photos, []);
  for (const [field, value] of Object.entries(bottle)) assert.equal(copy[field], value, field);
  for (const key of ['glass', 'capsule', 'profile']) assert.deepEqual(copy.appearance[key], look[key]);
  assert.deepEqual(await files(b, b, 'labels'), sides.map((side) => copy.appearance[side].id).sort());
  for (const side of sides) {
    assert.notEqual(copy.appearance[side].id, look[side].id);
    assert.deepEqual(copy.appearance[side], { ...look[side], id: copy.appearance[side].id });
  }
  await connect(d, a).deleteAccount();
  const base = await openBase(b, uuid());
  try {
    assert.deepEqual((await base.sync(client.own)).failed, []);
    const { bottles: [{ bottle: saved }], memories: [memory] } = await base.store.snapshot();
    assert.equal(memory.id, mine);
    assert.equal(await base.syncedMemory(mine), true);
    assert.equal(saved.photo, undefined);
    assert.equal(saved.labels, undefined);
    for (const side of sides) assert.ok(saved.appearance[side].blob instanceof Blob);
    await saveMemoryAndPublication(base.store, { ...memory, comment: 'Offline', rating: 5 }, null);
    assert.ok(await base.pending());
    assert.equal(await base.syncedMemory(mine), false);
    await base.sync(client.own);
    assert.equal(await base.syncedMemory(mine), true);
    assert.equal((await cellar(b)).memories[0].comment, 'Offline');
    assert.equal(await base.pending(), 0);
    await saveMemoryAndPublication(base.store, { ...memory, rating: 9 }, null);
    assert.deepEqual((await base.sync(client.own)).failed, [mine]);
    assert.equal(await base.syncedMemory(mine), false);
  } finally { base.close(); }
});

test('unfollowing only closes new invitations, a block revokes mutual access including Storage and cancels pending invitations', async () => {
  const { a, b, m, memory } = await setup();
  const c = await person(), another = uuid();
  await mutual(a, c);
  await d.call(a, 'save_memory', { memory: { ...memory, id: another } });
  const mine = await join(a, m, b), theirs = await join(a, m, c);
  const pending = await invite(a, another, b);
  const photo = uuid();
  await upload(b, photo);
  await addPhotos(b, [{ id: photo, kind: 'memory', item_id: mine }]);
  await d.call(b, 'unfollow_person', { person: a });
  assert.deepEqual(members(await gathering(b, mine)), [a, c].sort());
  assert.deepEqual(ids(await invitations(b)), [pending]);
  assert.deepEqual(await files(a, b), [photo]);
  const third = uuid();
  await d.call(a, 'save_memory', { memory: { ...memory, id: third } });
  await assert.rejects(invite(a, third, b), /not_found/);
  await d.call(b, 'block_person', { person: a });
  assert.deepEqual(await files(a, b), []);
  assert.deepEqual(await files(c, b), [photo]);
  assert.deepEqual(members(await gathering(b, mine)), [c]);
  assert.deepEqual(members(await gathering(a, m)), [c]);
  assert.deepEqual(members(await gathering(c, theirs)), [a, b].sort());
  assert.deepEqual(await invitations(b), []);
  assert.equal(await answer(b, pending), null);
  await assert.rejects(invite(a, third, b), /not_found/);
  await d.call(b, 'unblock_person', { person: a });
  assert.deepEqual(await invitations(b), []);
  assert.equal(await answer(b, pending), null);
  assert.deepEqual(ids((await cellar(b)).memories), [mine]);
});

test('a concurrent bottle edit prevents accepting a different drawing, even when the new label has already arrived', async () => {
  const { a, b, m, wine } = await setup();
  const invitation = await invite(a, m, b);
  const [before] = await invitations(b);
  const label = { id: uuid(), bottom: 0.1, top: 0.6, width: 0.9 }, copy = uuid();
  await upload(a, label.id, 'labels');
  await upload(b, copy, 'labels');
  await d.call(a, 'save_bottle', { bottle: { ...wine, revision: before.revision, appearance: { label } } });
  const accept = (revision, source) => d.call(b, 'answer_invitation', {
    invitation, accept: true, bottle: wine.id, revision: String(revision), labels: { label: { source, id: copy } },
  });
  await assert.rejects(accept(before.revision, label.id), /stale/);
  const [now] = await invitations(b);
  await assert.rejects(accept(now.revision, uuid()), /label_missing/);
  assert.deepEqual((await cellar(b)).bottles, []);
  assert.ok(await accept(now.revision, label.id));
  assert.equal((await cellar(b)).bottles[0].appearance.label.id, copy);
});

test('a late acceptance or withdrawal cannot affect a new invitation, and guests cannot remove or invite others', async () => {
  const { a, b, m } = await setup();
  const c = await person();
  await mutual(a, c);
  await mutual(b, c);
  const request = uuid(), withdrawn = await invite(a, m, b, request);
  const otherTab = uuid();
  assert.equal(await invite(a, m, b, otherTab), withdrawn);
  await remove(a, m, withdrawn);
  assert.equal(await answer(b, withdrawn), null);
  await invite(a, m, b, request);
  await invite(a, m, b, otherTab);
  assert.deepEqual(await invitations(b), []);
  const id = await invite(a, m, b);
  assert.notEqual(id, withdrawn);
  await remove(a, m, withdrawn);
  assert.deepEqual(ids(await invitations(b)), [id]);
  const mine = await answer(b, id);
  await assert.rejects(invite(b, mine, c), /not_found/);
  const pending = await invite(a, m, c);
  await remove(b, mine, pending);
  assert.deepEqual(ids(await invitations(c)), [pending]);
  const theirs = await answer(c, pending);
  await remove(a, m, id);
  assert.deepEqual(members(await gathering(a, m)), [c]);
  assert.equal(await gathering(b, mine), null);
  assert.equal(await answer(b, id), null);
  assert.deepEqual(ids((await cellar(b)).memories), [mine]);
  await d.call(c, 'leave_gathering', { memory: theirs });
  assert.equal(await gathering(c, theirs), null);
  assert.deepEqual(members(await gathering(a, m)), []);
  assert.deepEqual(ids((await cellar(c)).memories), [theirs]);
});

test('deleting the original memory, bottle or account cancels pending invitations but keeps the other participants together', async () => {
  for (const action of ['memory', 'bottle', 'account', 'leave']) {
    const { a, b, m, wine } = await setup();
    const c = await person(), other = await person();
    await mutual(a, c);
    await mutual(a, other);
    const mine = await join(a, m, b), theirs = await join(a, m, c), pending = await invite(a, m, other);
    const before = await cellar(b);
    if (action === 'memory') await d.call(a, 'remove_memory', { memory: m });
    if (action === 'bottle') await d.rows(a, 'delete from bottles where id = $1', [wine.id]);
    if (action === 'account') await d.call(a, 'delete_account');
    if (action === 'leave') await d.call(a, 'leave_gathering', { memory: m });
    assert.deepEqual(await invitations(other), [], action);
    assert.equal(await answer(other, pending), null, action);
    assert.deepEqual(await cellar(b), before, action);
    assert.deepEqual(members(await gathering(b, mine)), [c], action);
    assert.deepEqual(members(await gathering(c, theirs)), [b], action);
    await d.call(b, 'remove_memory', { memory: mine });
    assert.deepEqual(members(await gathering(c, theirs)), []);
    assert.deepEqual(ids((await cellar(c)).memories), [theirs]);
  }
});

test('pending and accepted count towards ten, identical deliveries use one slot, withdrawn invitations still count per hour', async () => {
  const { a, b, m } = await setup();
  const guests = [b];
  for (let i = 0; i < 10; i++) {
    const next = await person();
    await mutual(a, next);
    guests.push(next);
  }
  // PGlite has one connection. Check the cross-request lock directly, then replay both delivery orders.
  const request = uuid();
  const first = await d.as(a, async (transaction) => {
    const { rows: [row] } = await transaction.query('select public.invite_taster($1, $2, $3, $4) as id', [a, m, b, request]);
    assert.ok((await transaction.query("select from pg_locks where locktype = 'advisory' and granted")).rows.length);
    return row.id;
  });
  assert.equal(await invite(a, m, b, request), first);
  await answer(b, first);
  for (const guest of guests.slice(1, 10)) await invite(a, m, guest);
  await assert.rejects(invite(a, m, guests[10]), /too_many/);
  const { pending } = await gathering(a, m);
  assert.equal(pending.length, 9);
  for (const row of pending) await remove(a, m, row.id);
  for (let i = 10; i < 60; i++) await remove(a, m, await invite(a, m, guests[10]));
  await assert.rejects(invite(a, m, guests[10]), /too_many/);
  assert.deepEqual(await invitations(guests[10]), []);
});

test('the post of the host belongs to all who accepted: their profiles, their followers and nobody else', async () => {
  const label = uuid(), original = uuid(), photo = uuid();
  const { a, b, m, wine } = await setup({ hidden: true, look: { label: { id: label, bottom: 0.1, top: 0.4, width: 0.9 } }, share: { audience: 'followers', precision: 'region' } });
  await upload(a, label, 'labels');
  for (const id of [original, photo]) await upload(a, id);
  await addPhotos(a, [{ id: original, item_id: wine.id, kind: 'whole' }, { id: photo, item_id: m, kind: 'memory' }]);
  const fan = await person(), stranger = await person();
  await follow(fan, b);
  const feed = async (me) => ids(await d.call(me, 'get_feed'));
  const sees = async (me) => [await feed(me), ids(await posts(me, b)), await files(me, a), await files(me, a, 'labels')];
  const nothing = [[], [], [], []];

  // Nothing before accepting.
  const invitation = await invite(a, m, b);
  assert.deepEqual(await sees(fan), nothing);
  const copy = uuid();
  await upload(b, copy, 'labels');
  const theirs = await d.call(b, 'answer_invitation', { invitation, accept: true, labels: { label: { source: label, id: copy } } });
  const [post] = await posts(a, a);
  assert.deepEqual(await sees(fan), [[post.id], [post.id], [photo], [label]]);
  const [seen] = await d.call(fan, 'get_feed');
  assert.deepEqual([seen.joint, ids(seen.companions), seen.bottle.name, seen.region, seen.exact, seen.lat], [true, [b], wine.name, entry.region, null, null]);
  assert.deepEqual(await sees(stranger), nothing);
  assert.deepEqual(await feed(b), [post.id]);
  await assert.rejects(d.rows(null, 'select * from posts'), { code: '42501' });

  // They can take part, but the private profile of the host stays closed.
  await d.call(fan, 'set_like', { post: post.id, liked: true });
  await d.call(fan, 'add_comment', { post: post.id, body: 'Salut' });
  const again = await d.call(fan, 'get_post', { post: post.id });
  assert.deepEqual([again.likes, again.comments], [1, 1]);
  assert.deepEqual(await d.call(fan, 'get_cellar', { person: a }), []);
  assert.deepEqual(await posts(fan, a), [seen].map(({ cursor, ...rest }) => ({ ...rest, likes: 1, liked: true, comments: 1, cursor })));

  // Following both, it comes once.
  await mutual(fan, a);
  assert.deepEqual(await feed(fan), [post.id]);
  await d.call(fan, 'unfollow_person', { person: a });

  // What the guest publishes is not on the profile of the host.
  const mine = (await cellar(b)).memories.find(({ id }) => id === theirs);
  await d.call(b, 'save_memory', { memory: { ...mine, audience: 'public', precision: 'none' } });
  assert.equal((await posts(a, a)).length, 1);
  const own = (await posts(fan, b)).find(({ author }) => author.id === b);
  assert.equal(own.joint ?? false, false);

  // A private guest shows it to their followers only; a block or leaving ends it at once.
  await d.call(b, 'update_profile', { changes: { isPrivate: true } });
  assert.deepEqual(await posts(stranger, b), []);
  assert.equal((await feed(fan)).length, 2);
  await d.call(a, 'block_person', { person: fan });
  assert.deepEqual(await feed(fan), [own.id]);
  assert.deepEqual([await files(fan, a), await files(fan, a, 'labels')], [[], []]);
  await d.call(a, 'unblock_person', { person: fan });
  assert.equal((await feed(fan)).length, 2);
  await d.call(b, 'leave_gathering', { memory: theirs });
  assert.deepEqual(await feed(fan), [own.id]);
  assert.deepEqual(await files(fan, a), []);
});
