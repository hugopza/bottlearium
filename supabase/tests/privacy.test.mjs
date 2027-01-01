import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { bottleIdentityKey } from '../../app/src/model.ts';
import { openDatabase } from './database.mjs';

const secret = 'SECRET';
const uuid = () => crypto.randomUUID();
let d, author, follower, requester, stranger, blocked, visitor = null, bottle, photos;
const denied = { code: '42501' };

before(async () => { d = await openDatabase(); });
after(() => d.close());

const addPhotos = (owner, item, ids, kind = 'memory', removed = false) =>
  d.call(owner, 'save_photos', { photos: JSON.stringify(ids.map((id, position) => ({ item_id: item, id, kind, position, removed }))) });
const revisionOf = async (table, owner, id) => (await d.db.query(`select revision from ${table} where owner_id = $1 and id = $2`, [owner, id])).rows[0]?.revision;
/** Returns its id. */
async function saveBottle(owner, bottle) {
  const id = bottle.id ?? uuid();
  return (await d.call(owner, 'save_bottle', { bottle: { revision: await revisionOf('bottles', owner, id), ...bottle, id } })).id;
}
/** Based on the latest revision unless one is given, as a device that has just read. */
async function addMemory(owner, bottleId, { photo_ids, ...changes } = {}) {
  const memory = {
    id: uuid(), bottle_id: bottleId, title: 'Title', comment: 'Comment', date: '2025-05-01',
    region: 'Priorat', exact: `${secret} street 1`, lat: 41.20471, lon: 0.77412, ...changes,
  };
  if (!('revision' in memory)) {
    memory.revision = await revisionOf('memories', owner, memory.id);
  }
  await d.call(owner, 'save_memory', { memory });
  if (photo_ids) await addPhotos(owner, memory.id, photo_ids);
  return memory.id;
}
const postOf = async (memoryId) => (await d.db.query('select * from posts where memory_id = $1', [memoryId])).rows[0];
const share = async (changes) => postOf(await addMemory(author, bottle, { audience: 'followers', precision: 'none', ...changes }));
const files = async (id) => (await d.rows(id, 'select bucket_id, name from storage.objects')).map(({ name }) => name);
const store = (bucket, name) => d.db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]);

beforeEach(async () => {
  await d.db.exec('delete from auth.users; delete from storage.objects;');
  author = await d.person('author', true);
  follower = await d.person('follower');
  requester = await d.person('requester');
  stranger = await d.person('stranger');
  blocked = await d.person('blocked');
  for (const id of [follower, blocked]) {
    await d.call(id, 'follow_person', { person: author });
    await d.call(author, 'answer_request', { person: id, accept: true });
  }
  await d.call(requester, 'follow_person', { person: author });
  await d.call(author, 'block_person', { person: blocked });
  photos = { original: uuid(), shared: uuid(), unshared: uuid(), label: uuid(), backLabel: uuid() };
  for (const id of [photos.original, photos.shared, photos.unshared]) await store('photos', `${author}/${id}`);
  for (const id of [photos.label, photos.backLabel]) await store('labels', `${author}/${id}`);
  bottle = await saveBottle(author, {
    id: uuid(), name: 'Clos', producer: 'Celler', vintage: '2020',
    appearance: { label: { id: photos.label, bottom: 0.1, top: 0.4, width: 0.9 }, backLabel: { id: photos.backLabel, bottom: 0.1, top: 0.3, width: 0.8 }, glass: '#102030' },
  });
  await addPhotos(author, bottle, [photos.original], 'whole');
});

/** Everything someone can get out of the database by any route open to them. */
async function everything(id) {
  const found = [];
  const attempt = async (work) => { try { found.push(await work()); } catch (error) { found.push([error.message, error.detail, error.hint]); } };
  for (const table of ['profiles', 'bottles', 'photos', 'favorites', 'memories', 'follows', 'likes', 'saves', 'comments', 'blocks', 'reports']) {
    await attempt(() => d.rows(id, `select * from ${table}`));
  }
  await attempt(() => d.rows(id, 'select id, author_id, bottle_id, audience, title, comment, location, region, exact, lat, lon, date, rating, photo_ids, published_at from posts'));
  for (const name of ['get_posts', 'get_cellar', 'get_favorites', 'get_followers', 'get_following']) await attempt(() => d.call(id, name, { person: author }));
  await attempt(() => d.call(id, 'get_feed'));
  await attempt(() => d.call(id, 'get_person', { handle: 'author' }));
  for (const name of ['search_people', 'search_bottles']) await attempt(() => d.call(id, name, { query: '' }));
  await attempt(() => files(id));
  // Without the times: their seconds may look like the start of a coordinate.
  return JSON.stringify(found).replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?/g, 'time');
}

test('every table has row level security and visitors have no rights at all', async () => {
  const { rows: open } = await d.db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`);
  assert.deepEqual(open, []);
  const { rows: tables } = await d.db.query(`select table_name from information_schema.role_table_grants where grantee in ('anon', 'PUBLIC') and table_schema = 'public'`);
  assert.deepEqual(tables, []);
  const { rows: functions } = await d.db.query(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and has_function_privilege('anon', oid, 'execute')`);
  assert.deepEqual(functions, []);
});

test('the internal tables are out of reach', async () => {
  for (const table of ['removed']) {
    for (const id of [author, visitor]) await assert.rejects(d.rows(id, `select * from private.${table}`), denied);
  }
});

test('elevated functions are private and have a fixed search path', async () => {
  const { rows } = await d.db.query(`select proname, pronamespace::regnamespace::text as schema, proconfig from pg_proc
    where prosecdef and pronamespace in ('public'::regnamespace, 'private'::regnamespace)`);
  assert.ok(rows.length > 5);
  for (const { proname, schema, proconfig } of rows) {
    assert.equal(schema, 'private', proname);
    assert.ok(proconfig?.includes('search_path=""'), proname);
  }
});

/** The exact place that addMemory writes: its name and its point, however rounded. */
const hidden = /SECRET|41\.2|0\.77/;

test('an unshared memory and the exact place reach nobody else, by any route', async () => {
  await addMemory(author, bottle, { title: `${secret} diary`, photo_ids: [photos.unshared] });
  await share({ precision: 'region' });
  assert.match(await everything(author), /SECRET diary/);
  for (const id of [follower, requester, stranger, blocked, visitor]) {
    const found = await everything(id);
    assert.doesNotMatch(found, hidden);
    assert.ok(!found.includes(photos.unshared));
    assert.ok(!found.includes(photos.original));
  }
  assert.match(await everything(follower), /Priorat/);
});

test('the place is reduced on the server to the chosen precision', async () => {
  const of = ({ location, region, exact, lat, lon }) => [location, region, exact, lat, lon];
  assert.deepEqual(of(await share({ precision: 'none' })), [null, null, null, null, null]);
  assert.deepEqual(of(await share({ precision: 'region' })), ['Priorat', 'Priorat', null, null, null]);
  assert.deepEqual(of(await share({ precision: 'exact' })), ['SECRET street 1, Priorat', 'Priorat', 'SECRET street 1', 41.20471, 0.77412]);
  assert.deepEqual(of(await share({ precision: 'exact', region: ' ', exact: '' })), [null, null, null, 41.20471, 0.77412]);
  assert.deepEqual(of(await share({ precision: 'region', region: ' ' })), [null, null, null, null, null]);
});

test('the point and the exact place reach others only while shared exactly, and leave the post when it is reduced', async () => {
  const everybody = { follower, requester, stranger, blocked, visitor };
  const id = uuid(), save = (precision, audience = 'followers') => addMemory(author, bottle, { id, precision, audience });
  /** Who finds the zone, and who the exact place, by any route. */
  async function who() {
    const found = await Promise.all(Object.entries(everybody).map(async ([name, person]) => [name, await everything(person)]));
    return [/Priorat/, /SECRET/, /41\.20471/, /0\.77412/, hidden].map((what) => found.filter(([, text]) => what.test(text)).map(([name]) => name).join());
  }
  const nobody = ['', '', '', '', ''], zone = ['follower', '', '', '', ''], all = ['follower', 'follower', 'follower', 'follower', 'follower'];
  await addMemory(author, bottle, { id });
  assert.deepEqual(await who(), nobody);
  for (const [precision, seen] of [['none', nobody], ['region', zone], ['exact', all], ['region', zone], ['exact', all], ['none', nobody]]) {
    await save(precision);
    assert.deepEqual(await who(), seen, precision);
  }
  // Written straight into the table, without the function.
  for (const [precision, seen] of [['exact', all], ['region', zone], ['none', nobody]]) {
    await d.rows(author, 'update memories set precision = $1, lat = 41.20471, lon = 0.77412 where id = $2', [precision, id]);
    assert.deepEqual(await who(), seen, precision);
  }
  await save('exact');
  await addMemory(author, bottle, { id });
  assert.deepEqual(await who(), nobody);

  // Public, on an open profile: whoever is blocked still sees nothing, nor do visitors.
  await d.call(author, 'update_profile', { changes: { isPrivate: false } });
  await save('region', 'public');
  assert.deepEqual(await who(), ['follower,requester,stranger', '', '', '', '']);
  await save('exact', 'public');
  assert.deepEqual(await who(), Array(5).fill('follower,requester,stranger'));
  // The same post, by its own address.
  const { id: post } = await postOf(id), { exact, region, lat, lon } = await d.call(stranger, 'get_post', { post });
  assert.deepEqual([exact, region, lat, lon], ['SECRET street 1', 'Priorat', 41.20471, 0.77412]);
  await save('region', 'public');
  const reduced = await d.call(stranger, 'get_post', { post });
  assert.deepEqual([reduced.exact, reduced.region, reduced.lat, reduced.lon], [null, 'Priorat', null, null]);
  await save('exact', 'followers');
  assert.deepEqual(await who(), all);
});

test('a point has both numbers, within range, or none', async () => {
  const at = (lat, lon) => addMemory(author, bottle, { lat, lon });
  for (const [lat, lon] of [[90, 180], [-90, -180], [0, 0], [null, null]]) {
    const id = await at(lat, lon), { memories } = await d.call(author, 'my_collection'), its = memories.find((memory) => memory.id === id);
    assert.deepEqual([its.lat, its.lon], [lat, lon]);
  }
  for (const [lat, lon] of [[90.00001, 0], [-90.00001, 0], [0, 180.00001], [0, -180.00001], [41, null], [null, 1], ['NaN', 0], [0, 'NaN'], ['Infinity', 0], [0, '-Infinity']]) {
    await assert.rejects(at(lat, lon), { code: '23514' }, `${lat} ${lon}`);
  }
});

test('the author cannot be tricked by a hidden column and nobody writes posts directly', async () => {
  const post = await share();
  await assert.rejects(d.rows(follower, 'select memory_id from posts'), denied);
  await assert.rejects(d.rows(follower, 'select * from posts'), denied);
  await assert.rejects(d.rows(author, `update posts set title = 'x' where id = $1`, [post.id]), denied);
  await assert.rejects(d.rows(stranger, `delete from posts where id = $1`, [post.id]), denied);
});

test('a private profile shows followers its content and everyone else a card', async () => {
  const post = await share({ audience: 'public' });
  for (const id of [author, follower]) {
    assert.equal((await d.call(id, 'get_post', { post: post.id })).id, post.id);
    assert.equal((await d.call(id, 'get_cellar', { person: author })).length, 1);
  }
  await d.call(author, 'update_profile', { changes: { bio: `${secret} bio` } });
  for (const id of [requester, stranger]) {
    assert.equal(await d.call(id, 'get_post', { post: post.id }), null);
    assert.deepEqual(await d.call(id, 'get_cellar', { person: author }), []);
    assert.deepEqual(await d.call(id, 'get_followers', { person: author }), []);
    assert.deepEqual(await d.call(id, 'search_bottles', { query: 'clos' }), []);
    const card = await d.call(id, 'get_person', { handle: 'author' });
    assert.equal(card.visible, false);
    assert.equal(card.bio, '');
    assert.deepEqual(card.preview, []);
    assert.equal(card.bottles, 1);
  }
  assert.equal((await d.call(requester, 'get_person', { handle: 'author' })).relation, 'requested');
});

test('a public profile still keeps posts for followers', async () => {
  const forFollowers = await share();
  const forAll = await share({ audience: 'public' });
  await d.call(author, 'update_profile', { changes: { isPrivate: false } });
  assert.deepEqual((await d.call(stranger, 'get_posts', { person: author })).map(({ id }) => id), [forAll.id]);
  assert.equal(await d.call(stranger, 'get_post', { post: forFollowers.id }), null);
  assert.equal((await d.call(follower, 'get_posts', { person: author })).length, 2);
  await d.call(author, 'update_profile', { changes: { isPrivate: true } });
  assert.deepEqual(await d.call(stranger, 'get_posts', { person: author }), []);
});

test('a request cannot accept itself', async () => {
  await assert.rejects(d.rows(stranger, 'insert into follows (follower_id, followee_id, accepted) values ($1, $2, true)', [stranger, author]), denied);
  await d.rows(requester, 'update follows set accepted = true where follower_id = $1', [requester]);
  await d.call(requester, 'answer_request', { person: author, accept: true });
  assert.equal(await d.call(requester, 'follow_person', { person: author }), 'requested');
  assert.deepEqual((await d.call(author, 'get_requests')).map(({ handle }) => handle), ['requester']);
  await d.call(author, 'answer_request', { person: requester, accept: false });
  assert.deepEqual(await d.call(author, 'get_requests'), []);
  assert.equal(await d.call(stranger, 'follow_person', { person: follower }), 'following');
});

test('a block works both ways, ends the follows and looks like nobody is there', async () => {
  await d.call(author, 'update_profile', { changes: { isPrivate: false } });
  const post = await share({ audience: 'public' });
  await saveBottle(blocked, { id: uuid(), name: 'Clos' });
  for (const [viewer, other, handle] of [[blocked, author, 'author'], [author, blocked, 'blocked']]) {
    assert.equal(await d.call(viewer, 'get_person', { handle }), null);
    assert.deepEqual(await d.call(viewer, 'get_cellar', { person: other }), []);
    assert.ok(!(await d.call(viewer, 'search_people', { query: '' })).some(({ id }) => id === other));
    assert.ok(!(await d.call(viewer, 'search_bottles', { query: 'clos' })).some(({ owner }) => owner.id === other));
    await assert.rejects(d.call(viewer, 'follow_person', { person: other }), { message: 'not_found' });
  }
  await assert.rejects(d.call(blocked, 'follow_person', { person: uuid() }), { message: 'not_found' });
  for (const target of [author, uuid()]) {
    await d.call(blocked, 'block_person', { person: target });
    await d.call(blocked, 'send_report', { reason: 'x', person: target });
  }
  assert.equal(await d.call(blocked, 'get_post', { post: post.id }), null);
  assert.equal((await d.call(author, 'get_person', { handle: 'author' })).followers, 1);
  assert.deepEqual(await d.rows(blocked, 'select * from blocks where blocker_id <> $1', [blocked]), []);
});

test('a hidden post and a missing one answer the same to likes, saves, comments and reports', async () => {
  const post = await share();
  for (const target of [post.id, uuid()]) {
    await assert.rejects(d.call(stranger, 'set_like', { post: target, liked: true }), denied);
    await assert.rejects(d.call(stranger, 'set_saved', { post: target, saved: true }), denied);
    await assert.rejects(d.call(stranger, 'add_comment', { post: target, body: 'Hi' }), denied);
    await assert.rejects(d.call(stranger, 'send_report', { reason: 'x', post: target }), denied);
    assert.deepEqual(await d.call(stranger, 'get_comments', { post: target }), []);
  }
});

test('likes, saves and comments work, and nobody acts as somebody else', async () => {
  const post = await share();
  for (let time = 0; time < 2; time += 1) {
    await d.call(follower, 'set_like', { post: post.id, liked: true });
    await d.call(follower, 'set_saved', { post: post.id, saved: true });
  }
  const comment = await d.call(follower, 'add_comment', { post: post.id, body: ' Nice ' });
  assert.equal(comment.text, 'Nice');
  const seen = await d.call(follower, 'get_post', { post: post.id });
  assert.deepEqual([seen.likes, seen.liked, seen.saved, seen.comments], [1, true, true, 1]);
  const own = await d.call(author, 'get_post', { post: post.id });
  assert.deepEqual([own.likes, own.liked, own.saved], [1, false, false]);
  assert.deepEqual(await d.rows(author, 'select * from likes'), []);
  assert.deepEqual(await d.rows(author, 'select * from saves'), []);
  await assert.rejects(d.rows(follower, 'insert into likes (post_id, user_id) values ($1, $2)', [post.id, author]), denied);
  await d.call(stranger, 'delete_comment', { comment: comment.id });
  assert.equal((await d.call(author, 'get_comments', { post: post.id })).length, 1);
  await d.call(author, 'delete_comment', { comment: comment.id });
  assert.equal((await d.call(author, 'get_comments', { post: post.id })).length, 0);
  assert.equal((await d.call(follower, 'get_saved')).length, 1);
  await d.rows(author, 'delete from follows where follower_id = $1', [follower]);
  assert.deepEqual(await d.call(follower, 'get_saved'), []);
  assert.equal(await d.call(follower, 'get_post', { post: post.id }), null);
});

test('a block clears what each left on the other\'s posts, and unblocking brings nothing back', async () => {
  const post = await share();
  const other = await d.person('other');
  await d.call(other, 'follow_person', { person: author });
  await d.call(author, 'answer_request', { person: other, accept: true });
  const theirs = await saveBottle(other, { id: uuid(), name: 'Theirs' });
  const back = await postOf(await addMemory(other, theirs, { audience: 'public', precision: 'none' }));
  for (const [id, target] of [[other, post.id], [follower, post.id], [author, back.id]]) {
    await d.call(id, 'add_comment', { post: target, body: 'Hi' });
    await d.call(id, 'set_like', { post: target, liked: true });
  }
  await d.call(author, 'block_person', { person: other });
  assert.deepEqual((await d.db.query('select author_id from comments')).rows, [{ author_id: follower }]);
  assert.deepEqual((await d.db.query('select user_id from likes')).rows, [{ user_id: follower }]);
  await assert.rejects(d.call(other, 'add_comment', { post: post.id, body: 'Hi' }), denied);
  assert.deepEqual((await d.call(author, 'get_blocked')).map(({ handle }) => handle), ['other', 'blocked']);
  assert.deepEqual(await d.call(other, 'get_blocked'), []);
  await d.call(other, 'unblock_person', { person: author });
  assert.equal((await d.call(author, 'get_blocked')).length, 2);
  await d.call(author, 'unblock_person', { person: other });
  assert.equal((await d.call(author, 'get_person', { handle: 'other' })).relation, 'none');
  assert.equal((await d.call(other, 'get_person', { handle: 'author' })).relation, 'none');
});

test('a late request never shares again what was reduced, withdrawn or deleted', async () => {
  const id = await addMemory(author, bottle, { audience: 'followers', precision: 'exact' });
  const late = { id, audience: 'followers', precision: 'exact' };
  await addMemory(author, bottle, { id, audience: 'followers', precision: 'region' });
  for (const revision of [null, 1, 3]) await assert.rejects(addMemory(author, bottle, { ...late, revision }), { message: 'stale' });
  assert.equal((await postOf(id)).location, 'Priorat');
  await addMemory(author, bottle, { id });
  await assert.rejects(addMemory(author, bottle, { ...late, revision: 2 }), { message: 'stale' });
  assert.equal(await postOf(id), undefined);
  await d.call(author, 'remove_memory', { memory: id });
  for (const revision of [null, 1, 3]) await assert.rejects(addMemory(author, bottle, { ...late, revision }), { message: 'stale' });
  // Also when it went with its bottle, which does not come back either.
  const other = await saveBottle(author, { id: uuid(), name: 'Other' });
  const gone = await addMemory(author, other);
  await assert.rejects(d.call(author, 'remove_bottle', { bottle: other }), { message: 'stale' });
  await d.rows(author, 'delete from bottles where id = $1', [other]);
  await assert.rejects(addMemory(author, bottle, { id: gone, revision: null }), { message: 'stale' });
  for (const revision of [null, 1]) await assert.rejects(saveBottle(author, { id: other, name: 'Other', revision }), { message: 'stale' });
  for (const revision of [null, 0, 2]) await assert.rejects(saveBottle(author, { id: bottle, name: 'Late', revision }), { message: 'stale' });
  assert.deepEqual((await d.call(author, 'my_collection')).removed.sort(), [id, gone, other].sort());
  assert.deepEqual((await d.call(follower, 'my_collection')).removed, []);
});

test('withdrawing a memory removes its post; editing keeps the post and its likes', async () => {
  const id = await addMemory(author, bottle, { audience: 'followers', precision: 'none' });
  const post = await postOf(id);
  await d.call(follower, 'set_like', { post: post.id, liked: true });
  await addMemory(author, bottle, { id, title: 'New', audience: 'followers', precision: 'none' });
  assert.deepEqual([(await postOf(id)).id, (await postOf(id)).title], [post.id, 'New']);
  await addMemory(author, bottle, { id });
  assert.equal(await postOf(id), undefined);
});

test('a photo file follows its post; the original of the bottle never leaves its owner', async () => {
  const path = (id) => `${author}/${id}`;
  // The app offers the front photo of the bottle as the first photo of the memory.
  const post = await share({ photo_ids: [photos.original, photos.shared] });
  assert.deepEqual(post.photo_ids, [photos.shared]);
  assert.equal((await files(author)).length, 5);
  assert.deepEqual((await files(follower)).sort(), [path(photos.shared), path(photos.label), path(photos.backLabel)].sort());
  for (const id of [requester, stranger, blocked, visitor]) assert.deepEqual(await files(id), []);
  // Neither if it becomes the bottle's photo after being shared, nor as an avatar.
  await d.call(author, 'update_profile', { changes: { avatarId: photos.original } });
  await addPhotos(author, bottle, [photos.shared], 'front');
  assert.deepEqual((await postOf(post.memory_id)).photo_ids, []);
  assert.ok(!(await files(follower)).includes(path(photos.shared)));
  assert.ok(!(await files(stranger)).includes(path(photos.original)));
});

test('a photo that was once the original stays private when it is removed or the bottle changes, joins another or goes', async () => {
  const id = await addMemory(author, bottle, { photo_ids: [photos.original, photos.shared], audience: 'followers', precision: 'none' });
  const check = async () => {
    await addMemory(author, bottle, { id, title: uuid(), audience: 'followers', precision: 'none' });
    assert.deepEqual((await postOf(id)).photo_ids, [photos.shared]);
    assert.ok(!(await files(follower)).includes(`${author}/${photos.original}`));
  };
  for (const kind of ['whole', 'front', 'back']) {
    photos.original = uuid();
    await store('photos', `${author}/${photos.original}`);
    await addPhotos(author, bottle, [photos.original], kind);
    await addPhotos(author, id, [photos.original]);
    await check();
    await addPhotos(author, bottle, [photos.original], kind, true);
    await check();
  }
  const old = bottle;
  bottle = await saveBottle(author, { name: 'Other' });
  await check();
  await d.call(author, 'remove_bottle', { bottle: old });
  await check();
});

test('photos are only added, removing one is final, and it reaches the post at once', async () => {
  const [first, second] = [uuid(), uuid()];
  const id = await addMemory(author, bottle, { photo_ids: [first, second], audience: 'followers', precision: 'none' });
  await addPhotos(author, id, [second]);
  assert.deepEqual((await postOf(id)).photo_ids, [first, second]);
  await addPhotos(author, id, [first], 'memory', true);
  await addPhotos(author, id, [first]);
  assert.deepEqual((await postOf(id)).photo_ids, [second]);
  await d.call(author, 'remove_memory', { memory: id });
  await addPhotos(author, id, [uuid()]);
  assert.ok((await d.rows(author, 'select removed from photos where item_id = $1', [id])).every(({ removed }) => removed));
  for (const sql of ['insert into photos (item_id, id, kind) values (gen_random_uuid(), gen_random_uuid(), \'memory\')', 'update photos set removed = false', 'delete from photos']) {
    await assert.rejects(d.rows(author, sql), denied);
  }
  assert.deepEqual(await d.rows(follower, 'select * from photos'), []);
});

test('every function a person can call checks who they believe to be', async () => {
  const { rows } = await d.db.query(`select proname, proargnames as names, proargtypes::regtype[]::text[] as types from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'
    and has_function_privilege('authenticated', oid, 'execute') and not exists (select from pg_depend where objid = pg_proc.oid and deptype = 'e')`);
  assert.ok(rows.length > 30);
  for (const { proname, names, types } of rows) {
    assert.equal(names?.[0], 'me', proname);
    const values = types.map((type, index) => index ? { jsonb: '{}', uuid: uuid(), 'uuid[]': [], boolean: true, text: 'x' }[type] : author);
    for (const me of [author, null]) {
      values[0] = me;
      await assert.rejects(d.rows(follower, `select public.${proname}(${types.map((type, index) => `$${index + 1}::${type}`).join(', ')})`, values), { message: 'other_person' }, proname);
    }
  }
});

test('nobody reaches a file by naming it in their own post or bottle', async () => {
  const mine = await saveBottle(stranger, { id: uuid(), name: 'Trap',
    appearance: { label: { id: photos.label, bottom: 0, top: 1, width: 1 }, backLabel: { id: photos.backLabel, bottom: 0, top: 1, width: 1 } } });
  await addPhotos(stranger, mine, [photos.original], 'whole');
  await addMemory(stranger, mine, { photo_ids: [photos.shared, photos.original], audience: 'public', precision: 'none' });
  assert.deepEqual(await files(stranger), []);
});

test('files can only be added and removed in the own folder', async () => {
  const add = (id, bucket, name) => d.rows(id, 'insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]);
  await add(follower, 'photos', `${follower}/${uuid()}`);
  await assert.rejects(add(follower, 'photos', `${author}/${uuid()}`), denied);
  await assert.rejects(add(follower, 'labels', `${follower}/../${author}/${uuid()}`), denied);
  await assert.rejects(add(follower, 'photos', `${follower}/page.html`), denied);
  await assert.rejects(add(follower, 'photos', `${follower}/${'-'.repeat(36)}`), denied);
  await assert.rejects(add(visitor, 'photos', `${author}/${uuid()}`), denied);
  await d.rows(follower, 'delete from storage.objects');
  await d.rows(author, `update storage.objects set name = 'x'`);
  assert.equal((await files(author)).length, 5);
  const { rows } = await d.db.query('select public, file_size_limit::int as size, allowed_mime_types as types from storage.buckets order by id');
  assert.deepEqual(rows, [{ public: false, size: 262144, types: ['image/jpeg'] }, { public: false, size: 1048576, types: ['image/jpeg'] }]);
});

test('whoever sees the bottle sees how it looks, and only well-formed values are kept', async () => {
  const [seen] = await d.call(follower, 'get_cellar', { person: author });
  assert.equal(seen.appearance.glass, '#102030');
  assert.ok(!('photoId' in seen));
  const id = uuid();
  const label = { id: uuid(), bottom: 0.1, top: 0.5, width: 1 };
  const save = (appearance) => saveBottle(author, { id, name: 'Look', appearance });
  const square = [[0, 0], [1, 0], [1, 1], [0, 1]], most = Array.from({ length: 96 }, (_, i) => [0.1234, +(i / 96).toFixed(4)]);
  const full = { profile: Array.from({ length: 64 }, () => [0.1234, 0.1234]), glass: '#ffffff', capsule: '#ffffff', capsuleFrom: 0.1234 };
  for (const good of [{ label: { ...label, outline: [square, [[0, 0], [1, 0], [0.5, 1]]] } }, ...['label', 'backLabel'].map((side) => ({ ...full, [side]: { ...label, outline: [most, most, most, most] } })),
    { ...full, label: { ...label, outline: [most, most, most, most] }, backLabel: { ...label, id: uuid(), outline: [most, most, most, most] } }, {}, { profile: [[0, 0.12], [1, 0.04]], capsule: '#ffffff', capsuleFrom: 0.8 }, { label }]) await save(good);
  for (const bad of [
    [], 'x', { extra: 1 }, { glass: 'red' }, { glass: '#FFF' }, { glass: null }, { capsule: 3 }, { capsuleFrom: 2 }, { capsuleFrom: '0.5' },
    { profile: [] }, { profile: [[0, 0]] }, { profile: [[0, 0], [1]] }, { profile: [[0, 0], [1, 5]] }, { profile: [[0, 0], [1, '1']] }, { profile: {} },
    { profile: Array.from({ length: 65 }, () => [0.5, 0.5]) }, { label: 'x' }, { label: null }, { backLabel: 'x' }, { backLabel: null }, { backLabel: { ...label, id: '../x' } }, { backLabel: { ...label, bottom: 0.6 } }, { backLabel: { ...label, photo: label.id } },
    { backLabel: { ...label, outline: [square.slice(0, 2)] } }, { label, backLabel: { id: label.id } }, { label: { ...label, id: '../x' } },
    { label: { ...label, bottom: 0.6 } }, { label: { ...label, url: 'x' } }, { picture: { id: label.id } }, { label: { id: label.id } },
    ...[null, 'x', {}, [], [[]], ['x'], [null], [square.slice(0, 2)], [[...square, [0.5]]], [[...square, [0.5, 0.5, 0.5]]], [[...square, [0.5, 1.1]]], [[...square, [-0.1, 0]]],
      [[...square, ['0', 0]]], [[...square, [null, 0]]], [square, square, square, square, square], [[...most, [0, 0]]]].map((outline) => ({ label: { ...label, outline } })),
    { profile: Array.from({ length: 64 }, () => [Number(`0.${'1'.repeat(16)}`), 0]), label: { ...label, outline: Array.from({ length: 4 }, () => most.map(() => [Number(`0.${'1'.repeat(16)}`), 0])) },
      backLabel: { ...label, outline: Array.from({ length: 4 }, () => most.map(() => [Number(`0.${'1'.repeat(16)}`), 0])) } },
  ]) await assert.rejects(save(bad), { code: '23514' }, JSON.stringify(bad).slice(0, 80));
});

test('identical bottles are one, with the same reading as the app, and another vintage is another', async () => {
  const save = (changes) => saveBottle(author, { id: uuid(), name: 'Clos', producer: 'Celler', vintage: '2020', ...changes });
  assert.equal(await save({ name: ' CLÒS. ' }), bottle);
  assert.notEqual(await save({ vintage: '2021' }), bottle);
  assert.notEqual(await saveBottle(stranger, { name: 'Clos', producer: 'Celler', vintage: '2020' }), bottle);
  await assert.rejects(d.rows(author, `insert into bottles (id, name, producer, vintage) values ($1, 'clos', 'CELLER', '2020')`, [uuid()]), { code: '23505' });
  const samples = ['Gran Reserva', ' GRAN-RESERVA ', 'Celler de l’Àvia', 'Celler de l Avia', 'Col·lecció', 'coleccio', 'A&B "x" (1)', 'Nº 5', 'Ünico—1', 'a+b', 'a_b', '¡Olé!', 'ole'];
  const key = (name) => bottleIdentityKey({ product: { name }, edition: {}, variant: {} });
  const { rows } = await d.db.query('select private.identity_part(name) as part from unnest($1::text[]) with ordinality as list (name, place) order by place', [samples]);
  for (let a = 0; a < samples.length; a += 1) for (let b = 0; b < a; b += 1) {
    assert.equal(rows[a].part === rows[b].part, key(samples[a]) === key(samples[b]), `${samples[a]} / ${samples[b]}`);
  }
});

test('a bottle edited into another one joins it and keeps its memories', async () => {
  const other = await saveBottle(author, { id: uuid(), name: 'Other' });
  const photo = uuid();
  await addPhotos(author, other, [photo], 'front');
  const memory = await addMemory(author, other, { audience: 'followers', precision: 'none' });
  assert.equal(await saveBottle(author, { id: other, name: 'Clos', producer: 'Celler', vintage: '2020' }), bottle);
  assert.equal((await d.rows(author, 'select bottle_id from memories where id = $1', [memory]))[0].bottle_id, bottle);
  assert.equal((await postOf(memory)).bottle_id, bottle);
  assert.deepEqual((await d.rows(author, 'select item_id from photos where id = $1', [photo]))[0], { item_id: bottle });
  assert.equal((await d.call(author, 'get_cellar', { person: author })).length, 1);
});

test('nobody writes in somebody else\'s collection, and the same ids do not collide', async () => {
  const memory = await addMemory(author, bottle);
  await assert.rejects(d.rows(stranger, `insert into bottles (owner_id, name) values ($1, 'x')`, [author]), denied);
  await d.rows(stranger, `update bottles set name = 'x'`);
  await d.call(requester, 'remove_bottle', { bottle });
  await d.call(requester, 'remove_memory', { memory });
  await assert.rejects(addMemory(stranger, bottle), { code: '23503' });
  assert.equal(await saveBottle(stranger, { id: bottle, name: 'Mine' }), bottle);
  await addMemory(stranger, bottle, { id: memory, title: 'Mine' });
  assert.equal((await d.call(author, 'get_cellar', { person: author }))[0].name, 'Clos');
  assert.equal((await d.rows(author, 'select title from memories'))[0].title, 'Title');
});

test('favourites: own order, own bottles only, all or nothing, and cleaned with the bottle', async () => {
  const ids = [bottle];
  for (const name of ['B', 'C', 'D']) ids.push(await saveBottle(author, { id: uuid(), name }));
  const names = async (viewer) => (await d.call(viewer, 'get_favorites', { person: author })).map(({ name }) => name);
  await d.call(author, 'set_favorites', { bottles: [ids[2], ids[0], ids[3], ids[0]] });
  assert.deepEqual(await names(author), ['C', 'Clos', 'D']);
  assert.deepEqual(await names(follower), ['C', 'Clos', 'D']);
  assert.deepEqual((await d.call(follower, 'get_person', { handle: 'author' })).preview.map(({ name }) => name), ['C', 'Clos', 'D']);
  for (const id of [requester, stranger, blocked]) {
    assert.deepEqual(await names(id), []);
    assert.deepEqual(await d.rows(id, 'select * from favorites'), []);
  }
  const foreign = await saveBottle(stranger, { id: uuid(), name: 'Foreign' });
  await assert.rejects(d.call(author, 'set_favorites', { bottles: [ids[1], foreign] }), { code: '23503' });
  assert.deepEqual(await names(author), ['C', 'Clos', 'D']);
  await assert.rejects(d.rows(stranger, 'insert into favorites (owner_id, bottle_id, position) values ($1, $2, 9)', [author, ids[1]]), denied);
  await d.call(author, 'remove_bottle', { bottle: ids[0] });
  assert.deepEqual(await names(author), ['C', 'D']);
  await d.call(author, 'set_favorites', { bottles: [] });
  assert.deepEqual(await names(author), []);
});

test('search ignores accents and case and treats wildcards as text', async () => {
  await saveBottle(author, { id: uuid(), name: 'Àmfora 100%' });
  const find = async (query) => (await d.call(follower, 'search_bottles', { query })).map(({ bottle }) => bottle.name);
  assert.deepEqual(await find('AMFORA'), ['Àmfora 100%']);
  assert.deepEqual(await find('0%'), ['Àmfora 100%']);
  assert.deepEqual(await find('_'), []);
  assert.deepEqual(await find('\\'), []);
  assert.deepEqual((await d.call(stranger, 'search_people', { query: 'AUTH' })).map(({ handle }) => handle), ['author']);
});

test('the feed holds own and followed posts, and pages neither repeat nor skip on equal times', async () => {
  for (let index = 0; index < 45; index += 1) await share({ title: String(index) });
  await d.db.query(`update posts set published_at = date_trunc('day', now()) - (random() * 3)::int * interval '1 day'`);
  const seen = [];
  for (let after = null; ;) {
    const page = await d.call(follower, 'get_feed', { after });
    seen.push(...page.slice(0, 20).map(({ id }) => id));
    if (page.length <= 20) break;
    after = page[19].cursor;
  }
  assert.equal(seen.length, 45);
  assert.equal(new Set(seen).size, 45);
  assert.equal((await d.call(author, 'get_feed')).length, 21);
  assert.deepEqual(await d.call(stranger, 'get_feed'), []);
});

test('a new profile is private, reveals no email, and a handle belongs to one person', async () => {
  const { rows: [{ id }] } = await d.db.query(`insert into auth.users (email) values ('someone@example.com') returning id`);
  assert.equal(await d.call(id, 'my_profile'), null);
  assert.equal(await d.call(id, 'handle_free', { handle: 'author' }), false);
  assert.equal(await d.call(id, 'handle_free', { handle: 'newcomer' }), true);
  await assert.rejects(d.call(id, 'create_profile', { handle: 'author', name: 'x' }), { message: 'handle_taken' });
  await assert.rejects(d.call(id, 'create_profile', { handle: 'No spaces', name: 'x' }), { code: '23514' });
  const card = await d.call(id, 'create_profile', { handle: 'newcomer', name: 'New' });
  assert.equal(card.isPrivate, true);
  assert.doesNotMatch(JSON.stringify(card), /someone|example/);
  assert.equal((await d.call(id, 'create_profile', { handle: 'second_try', name: 'Again' })).handle, 'newcomer');
  await assert.rejects(d.call(visitor, 'handle_free', { handle: 'x' }), denied);
  await assert.rejects(d.call(id, 'update_profile', { changes: { handle: 'author' } }), { message: 'handle_taken' });
  await d.rows(stranger, `update profiles set name = 'x' where id = $1`, [author]);
  assert.equal((await d.call(author, 'my_profile')).name, 'author');
});

test('reports are sent and never read back', async () => {
  await d.call(follower, 'send_report', { reason: 'Rude', person: author });
  await assert.rejects(d.rows(follower, 'select * from reports'), denied);
  await assert.rejects(d.rows(author, 'select * from reports'), denied);
  assert.equal((await d.db.query('select reason from reports')).rows[0].reason, 'Rude');
});

test('there are limits: one report of each thing, and so many comments, reports and files', async () => {
  const post = await share();
  const { id: comment } = await d.call(author, 'add_comment', { post: post.id, body: 'Hi' });
  for (let time = 0; time < 3; time += 1) for (const target of [{ person: author }, { post: post.id }, { comment }]) {
    await d.call(follower, 'send_report', { reason: 'x', ...target });
  }
  assert.equal((await d.db.query('select 1 from reports')).rows.length, 3);
  await assert.rejects(d.rows(follower, 'insert into reports (person_id, reason) values ($1, $2)', [author, 'x']), denied);
  // One request with many rows counts them all.
  const many = (id, sql, params) => assert.rejects(d.rows(id, sql, params), denied);
  await many(follower, `insert into comments (post_id, body) select $1, 'x' from generate_series(1, 61)`, [post.id]);
  await d.rows(follower, `insert into comments (post_id, body) select $1, 'x' from generate_series(1, 60)`, [post.id]);
  await assert.rejects(d.call(follower, 'add_comment', { post: post.id, body: 'x' }), denied);
  await d.db.query(`update comments set created_at = now() - interval '2 hours'`);
  await d.call(follower, 'add_comment', { post: post.id, body: 'x' });
  await many(follower, `insert into reports (comment_id, reason) select id, 'x' from comments where author_id = $1`, [follower]);
  await many(follower, `insert into storage.objects (bucket_id, name) select 'photos', $1 || '/' || gen_random_uuid()  from generate_series(1, 3001)`, [follower]);
});

test('deleting the account leaves nothing about it', async () => {
  const post = await share({ photo_ids: [photos.shared] });
  await d.call(author, 'set_favorites', { bottles: [bottle] });
  await d.call(follower, 'add_comment', { post: post.id, body: 'Hi' });
  await d.call(follower, 'set_like', { post: post.id, liked: true });
  await d.call(follower, 'send_report', { reason: 'x', post: post.id });
  await assert.rejects(d.call(author, 'delete_account'), { message: 'files_left' });
  await d.rows(author, 'delete from storage.objects where bucket_id in ($1, $2)', ['photos', 'labels']);
  await d.call(author, 'delete_account');
  const { rows: tables } = await d.db.query(`select oid::regclass::text as relname from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind = 'r'`);
  for (const { relname } of tables) {
    assert.ok(!JSON.stringify((await d.db.query(`select * from ${relname}`)).rows).includes(author), relname);
  }
  assert.equal((await d.db.query('select 1 from auth.users where id = $1', [author])).rows.length, 0);
  // The old session lasts up to an hour, and it is of no use to write.
  await assert.rejects(saveBottle(author, { name: 'x' }));
  await assert.rejects(d.rows(author, 'insert into storage.objects (bucket_id, name) values ($1, $2)', ['photos', `${author}/${uuid()}`]), denied);
  await assert.rejects(d.call(visitor, 'delete_account'), denied);
});
