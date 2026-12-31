// app/src/social/supabase.ts against the local database.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { projectMemory } from '../../app/src/model.ts';
import { HandleTakenError } from '../../app/src/social/errors.ts';
import { linksOf } from '../../app/src/social/links.ts';
import { openBase } from '../../app/src/social/sync.ts';
import { saveMemoryAndPublication } from '../../app/src/storage.ts';
import { openDatabase } from './database.mjs';
import { bottle, connect as connectTo, image, memory } from './network.mjs';

const uuid = () => crypto.randomUUID();
let d;
before(async () => { d = await openDatabase(); });
after(() => d.close());
const connect = (id) => connectTo(d, id);

/** Uploads through a device of its own. */
async function upload(server, bottles, memories = [], sharing = null) {
  const base = await openBase(server.id, uuid());
  for (const view of bottles) await base.store.saveBottle(view);
  for (const entry of memories) await saveMemoryAndPublication(base.store, entry, sharing);
  const result = await base.sync(server.own);
  base.close();
  return result;
}

test('the social calls work end to end', async () => {
  const [ada, ben] = [await d.person('ada', true), await d.person('ben')];
  const a = connect(ada), b = connect(ben);
  await assert.rejects(b.social.updateMe({ handle: '@ADA' }), HandleTakenError);
  const face = await a.social.updateMe({ name: ' Ada ', bio: 'Hello', avatar: new Blob(['x']) });
  assert.deepEqual([face.name, face.bio, face.relation, typeof face.avatar], ['Ada', 'Hello', 'self', 'string']);
  const wine = bottle('Epsilon');
  const note = memory(wine.bottle.id);
  await upload(a, [wine], [note], { audience: 'followers', precision: 'none' });

  assert.equal((await b.social.person('ada')).visible, false);
  assert.equal(await b.social.follow(ada), 'requested');
  assert.deepEqual((await a.social.requests()).map(({ handle }) => handle), ['ben']);
  await a.social.answerRequest(ben, true);
  const { items: [post], next } = await b.social.feed();
  assert.equal(next, undefined);
  await b.social.like(post.id, true);
  await b.social.save(post.id, true);
  const comment = await b.social.addComment(post.id, 'Bon vi');
  assert.equal(comment.mine, true);
  assert.equal((await a.social.comments(post.id)).items[0].mine, false);
  assert.equal((await b.social.saved()).items[0].likes, 1);
  assert.equal((await b.social.searchBottles('EPSILÓN')).items[0].owner.handle, 'ada');
  assert.equal((await b.social.searchPeople('@ada')).items[0].relation, 'following');
  assert.equal((await b.social.followers(ada)).items[0].relation, 'self');
  assert.equal((await b.social.following(ben)).items[0].handle, 'ada');
  await b.social.report({ commentId: comment.id }, 'Test');
  await b.social.deleteComment(comment.id);
  await b.social.like(post.id, false);
  await b.social.unfollow(ada);
  assert.equal(await b.social.post(post.id), undefined);
  assert.equal(await b.social.post('publication-old'), undefined);
  await a.social.block(ben);
  assert.equal(await b.social.person('ada'), undefined);
  assert.deepEqual((await a.social.blocked()).map(({ handle }) => handle), ['ben']);
  await a.social.unblock(ben);
  assert.equal((await b.social.person('ada')).relation, 'none');
  await a.social.block(ben);
  await a.deleteAccount();
  assert.equal((await d.db.query('select 1 from storage.objects where starts_with(name, $1)', [ada])).rows.length, 0);
  assert.equal(await b.social.person('ada'), undefined);
});

test('somebody new chooses a free handle before anything else', async () => {
  await d.person('taken');
  const { rows: [{ id }] } = await d.db.query('insert into auth.users default values returning id');
  const server = connect(id);
  assert.equal(await server.profile(), undefined);
  await assert.rejects(upload(server, [bottle('Early')]), { message: 'no_profile' });
  assert.deepEqual([await server.handleFree('@Taken'), await server.handleFree('newbie')], [false, true]);
  await assert.rejects(server.createProfile('Me', 'taken'), HandleTakenError);
  assert.equal((await server.createProfile(' Me ', '@Newbie')).handle, 'newbie');
  assert.equal((await server.profile()).name, 'Me');
});

test('lists continue after the first page', async () => {
  const me = await d.person('pages');
  const server = connect(me);
  const wine = bottle('Zeta');
  const notes = Array.from({ length: 23 }, () => memory(wine.bottle.id));
  await upload(server, [wine], notes, { audience: 'public', precision: 'none' });
  const first = await server.social.feed();
  const second = await server.social.feed(first.next);
  assert.deepEqual([first.items.length, second.items.length, second.next], [20, 3, undefined]);
});

test('images no longer used are found, but not those just uploaded', async () => {
  const me = await d.person('unused');
  const server = connect(me);
  const wine = bottle('Eta', { photo: image(), appearance: { label: { ...image(), bottom: 0, top: 1, width: 1 } } });
  await upload(server, [wine]);
  const names = () => d.db.query('select name from storage.objects where starts_with(name, $1)', [me]).then(({ rows }) => rows.length);
  await d.db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', ['photos', `${me}/${uuid()}`]);
  await server.removeUnusedFiles();
  assert.equal(await names(), 3);
  await d.db.exec(`update storage.objects set created_at = now() - interval '2 days'`);
  await server.removeUnusedFiles();
  assert.equal(await names(), 2);
});

test('nothing is done for a person who is not the one signed in any more', async () => {
  const [ada, ben, eva] = [await d.person('ada2', true), await d.person('ben2'), await d.person('eva2')];
  const wine = bottle('Theta');
  await upload(connect(eva), [wine], [memory(wine.bottle.id)], { audience: 'public', precision: 'none' });
  const [post] = (await connect(ada).social.posts(eva)).items;
  // The screen is still that of Ada, and in another tab Ben has signed in.
  const { social, own, ...server } = connectTo(d, ben, {}, ada);
  const row = { id: uuid(), name: 'x' };
  const calls = {
    updateMe: () => social.updateMe({ name: 'Ada', isPrivate: false }), addComment: () => social.addComment(post.id, 'Hi'), like: () => social.like(post.id, true),
    save: () => social.save(post.id, true), follow: () => social.follow(eva), unfollow: () => social.unfollow(eva), block: () => social.block(eva), unblock: () => social.unblock(eva),
    report: () => social.report({ personId: eva }, 'x'), answerRequest: () => social.answerRequest(eva, true), setFavorites: () => social.setFavorites([wine.bottle.id]),
    feed: () => social.feed(), read: () => own.read(), bottle: () => own.save('bottle', row), memory: () => own.save('memory', row), remove: () => own.remove('bottle', row.id),
    photos: () => own.savePhotos([]), favorites: () => own.setFavorites([]), profile: () => server.profile(), deleteAccount: () => server.deleteAccount(),
  };
  for (const [name, call] of Object.entries(calls)) await assert.rejects(call(), { message: 'other_person' }, name);
  // Files say whose they are in their path.
  assert.equal(await own.upload('photos', image(), 'memory'), false);
  assert.equal((await d.db.query('select 1 from storage.objects where starts_with(name, $1) or starts_with(name, $2)', [ada, ben])).rows.length, 0);
  assert.deepEqual((await d.db.query('select name, is_private from profiles where id = $1', [ben])).rows, [{ name: 'ben2', is_private: false }]);
  assert.equal((await connect(eva).social.post(post.id)).comments, 0);
});

test('favourites chosen on the network side are saved', async () => {
  const me = await d.person('stars2'), server = connect(me), wine = bottle('Iota');
  await upload(server, [wine]);
  await server.social.setFavorites([wine.bottle.id]);
  assert.deepEqual((await server.own.read()).favorites, [wine.bottle.id]);
});

test('a post says where in parts, exactly as the app does without a server', async () => {
  const [ada, ben] = [await d.person('whereada'), await d.person('whereben')], a = connect(ada), b = connect(ben);
  const place = { region: 'Priorat', exact: 'Secret 1', point: { lat: 41.20471, lon: 0.77412 }, picture: new Blob(['map']) };
  await b.social.follow(ada);
  for (const [index, precision] of ['none', 'region', 'exact'].entries()) for (const its of [place, { region: '', exact: '', point: place.point }]) {
    const wine = bottle(`Where ${index} ${its.region}`), note = memory(wine.bottle.id, { place: its });
    await upload(a, [wine], [note], { audience: 'public', precision });
    const post = (await b.social.feed()).items.find(({ bottle: { product } }) => product.name === wine.product.name);
    const { location, where } = projectMemory(note, precision);
    assert.deepEqual([post.location, post.where], [location, where], precision);
  }
});

test('opening the app again signs nothing that is still good, and a block or a withdrawal leaves nothing to look at', async () => {
  const [ada, ben] = [await d.person('linkada'), await d.person('linkben')], kept = new Map();
  const storage = { get length() { return kept.size; }, key: (index) => [...kept.keys()][index], getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  const state = {}, signed = [];
  state.before = (path) => { if (path.includes('/object/sign/')) signed.push(path); };
  const open = () => connectTo(d, ben, state, ben, linksOf(ben, storage)), a = connect(ada), wine = bottle('Links');
  await a.social.updateMe({ avatar: new Blob(['x']) });
  const note = memory(wine.bottle.id, { photos: [image()] });
  await upload(a, [wine], [note], { audience: 'public', precision: 'none' });
  await open().social.follow(ada);
  const [first] = (await open().social.feed()).items;
  assert.equal(first.photos.length, 1);
  const before = signed.length;
  const [again] = (await open().social.feed()).items;
  assert.deepEqual([again.photos, again.author.avatar, signed.length], [first.photos, first.author.avatar, before]);
  await open().social.block(ada);
  assert.doesNotMatch(kept.get(`bottlearium-links-${ben}`), new RegExp(ada));
  assert.deepEqual((await open().social.feed()).items, []);
  await open().social.unblock(ada);
  await open().social.follow(ada);
  await open().social.feed();
  // On the other side of a block, the addresses are still kept, but nothing says that there is a photo.
  await a.social.block(ben);
  assert.deepEqual([(await open().social.feed()).items, await open().social.person('linkada'), await open().social.post(first.id)], [[], undefined, undefined]);
});
