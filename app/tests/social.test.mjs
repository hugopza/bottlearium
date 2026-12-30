import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleBottles } from '../src/examples.ts';
import { projectMemory } from '../src/model.ts';
import { HandleTakenError } from '../src/social/errors.ts';
import { examplePeople } from '../src/social/examples.ts';
import { byMonth, monthName, timeAgo } from '../src/social/format.ts';
import { LocalSocial } from '../src/social/local.ts';
import { plural, words } from '../src/social/words.ts';

const [laia, marc, , pau, nora] = examplePeople;

function setup() {
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
  let bottles = structuredClone(exampleBottles);
  const memory = {
    id: 'memory-1', bottleId: 'example-1', title: 'Prova', comment: '', date: '2026-12-01', photos: [],
    place: { region: 'Priorat', exact: 'Pati interior' },
  };
  const publication = {
    id: 'publication-memory-1', memoryId: 'memory-1', bottleId: 'example-1', publishedAt: '2026-12-29T10:00:00Z',
    sharing: { audience: 'followers', precision: 'region' }, content: projectMemory(memory, 'region'),
  };
  const store = {
    async snapshot() { return { bottles, memories: [memory], publications: [publication], aliases: new Map() }; },
    async setFavorites(ids) {
      bottles = bottles.map((view) => {
        const position = ids.indexOf(view.bottle.id);
        return { ...view, bottle: { ...view.bottle, favorite: position < 0 ? undefined : position } };
      });
    },
  };
  return { api: new LocalSocial(store, storage), reopen: () => new LocalSocial(store, storage), remove: (id) => { bottles = bottles.filter(({ bottle }) => bottle.id !== id); } };
}
const idsOf = ({ items }) => items.map(({ id }) => id);

test('the feed holds own posts and those of the people followed, newest first', async () => {
  const { api } = setup();
  const { items } = await api.feed();
  assert.equal(items[0].id, 'publication-memory-1');
  assert.deepEqual(items.map(({ publishedAt }) => publishedAt), items.map(({ publishedAt }) => publishedAt).sort().reverse());
  assert.ok(items.every(({ author }) => ![pau.id, nora.id].includes(author.id)));
  await api.follow(pau.id);
  assert.ok((await api.feed()).items.some(({ author }) => author.id === pau.id));
});

test('locations keep the precision each author chose', async () => {
  const { api } = setup();
  const { items } = await api.feed();
  assert.equal(items[0].location, 'Priorat');
  assert.doesNotMatch(JSON.stringify(items), /Pati interior|Terrassa del far/);
});

test('posts for followers disappear for the rest', async () => {
  const { api } = setup();
  assert.ok(idsOf(await api.posts(laia.id)).includes('example-post-patio'));
  await api.unfollow(laia.id);
  assert.ok(!idsOf(await api.posts(laia.id)).includes('example-post-patio'));
  assert.equal(await api.post('example-post-patio'), undefined);
  assert.ok(await api.post('example-post-terrace'));
});

test('a private profile only shows its name and counts, and is asked for permission', async () => {
  const { api } = setup();
  assert.equal(await api.follow(nora.id), 'requested');
  const person = await api.person(nora.handle);
  assert.deepEqual([person.visible, person.relation, person.preview.length, person.bio, person.bottles], [false, 'requested', 0, undefined, 4]);
  for (const list of [await api.cellar(nora.id), await api.favorites(nora.id), (await api.posts(nora.id)).items, (await api.followers(nora.id)).items]) {
    assert.deepEqual(list, []);
  }
  const { items } = await api.searchBottles('');
  assert.ok(items.every(({ owner }) => owner.id !== nora.id));
  await api.unfollow(nora.id);
  assert.equal((await api.person(nora.handle)).relation, 'none');
});

test('likes, saves, comments and follows are counted from what is stored, and stay after reopening', async () => {
  const { api, reopen } = setup();
  const before = await api.post('example-post-terrace');
  const followers = (await api.person(pau.handle)).followers;
  await api.like(before.id, true);
  await api.like(before.id, true);
  await api.save(before.id, true);
  await api.follow(pau.id);
  const comment = await api.addComment(before.id, '  Bona taula  ');
  const again = reopen();
  const after = await again.post(before.id);
  assert.deepEqual([after.likes, after.liked, after.saved, after.comments], [before.likes + 1, true, true, before.comments + 1]);
  assert.deepEqual(idsOf(await again.saved()), [before.id]);
  assert.equal((await again.person(pau.handle)).followers, followers + 1);
  assert.equal((await again.followers(pau.id)).items.length, followers + 1);
  const { items } = await again.comments(before.id);
  assert.deepEqual([items.at(-1).text, items.at(-1).mine], ['Bona taula', true]);
  await again.deleteComment(comment.id);
  await again.like(before.id, false);
  const undone = await again.post(before.id);
  assert.deepEqual([undone.likes, undone.comments], [before.likes, before.comments]);
});

test('every count matches its list', async () => {
  const { api } = setup();
  for (const handle of [laia.handle, marc.handle, pau.handle, 'convidat']) {
    const person = await api.person(handle);
    assert.equal((await api.followers(person.id)).items.length, person.followers, handle);
    assert.equal((await api.following(person.id)).items.length, person.following, handle);
    assert.equal((await api.cellar(person.id)).length, person.bottles, handle);
  }
});

test('blocking hides the person and everything they wrote', async () => {
  const { api } = setup();
  await api.block(marc.id);
  assert.equal(await api.person(marc.handle), undefined);
  assert.ok((await api.feed()).items.every(({ author }) => author.id !== marc.id));
  assert.ok((await api.comments('example-post-terrace')).items.every(({ author }) => author.id !== marc.id));
  assert.equal((await api.post('example-post-terrace')).comments, 1);
  assert.equal((await api.searchPeople('marc')).items.length, 0);
});

test('favourites keep their order, only belong to the user and leave with their bottle', async () => {
  const { api, remove } = setup();
  await api.setFavorites(['example-3', 'example-1', laia.favorites[0]]);
  const own = async () => (await api.favorites('me')).map(({ bottle }) => bottle.id);
  assert.deepEqual(await own(), ['example-3', 'example-1']);
  assert.deepEqual((await api.me()).preview.map(({ bottle }) => bottle.id), ['example-3', 'example-1', 'example-2']);
  assert.deepEqual((await api.favorites(laia.id)).map(({ bottle }) => bottle.id), laia.favorites);
  await api.setFavorites(['example-1', 'example-3']);
  assert.deepEqual(await own(), ['example-1', 'example-3']);
  remove('example-1');
  assert.deepEqual(await own(), ['example-3']);
});

test('a private user answers the people who ask', async () => {
  const { api } = setup();
  assert.deepEqual(await api.requests(), []);
  const { followers } = await api.updateMe({ isPrivate: true, name: 'Prova', handle: 'prova', avatar: new Blob(['x'], { type: 'image/jpeg' }) });
  assert.deepEqual((await api.requests()).map(({ id }) => id), [nora.id]);
  await api.answerRequest(nora.id, true);
  const me = await api.me();
  assert.deepEqual([me.followers, me.handle, me.avatar], [followers + 1, 'prova', 'data:image/jpeg;base64,eA==']);
  assert.deepEqual(await api.requests(), []);
  await assert.rejects(api.updateMe({ handle: laia.handle }), HandleTakenError);
});

test('example profiles are complete and point to things that exist', () => {
  const people = new Set(examplePeople.map(({ id }) => id));
  for (const person of examplePeople) {
    const bottles = new Set(person.bottles.map(({ bottle }) => bottle.id));
    assert.ok(person.favorites.length && person.favorites.every((id) => bottles.has(id)));
    assert.ok(person.follows.every((id) => people.has(id) && id !== person.id));
    for (const post of person.posts) {
      assert.ok(person.bottles[post.bottle]);
      assert.ok([...post.likes, ...post.comments.map(({ by }) => by)].every((id) => people.has(id)));
    }
  }
});

test('dates and counts read naturally', () => {
  const now = new Date(2026, 11, 30, 12);
  assert.equal(timeAgo(new Date(2026, 11, 30, 10).toISOString(), now), 'fa 2 hores');
  assert.equal(timeAgo(new Date(2026, 11, 29, 23).toISOString(), now), 'ahir');
  assert.equal(monthName('2026-06-03', now), 'Juny');
  assert.match(monthName('2025-05-18', now), /^Maig.*2025$/);
  assert.deepEqual(byMonth([{ date: '2026-05-01' }, { date: '2026-06-02' }, { date: '2026-05-09' }]).map((month) => month.length), [1, 2]);
  assert.equal(plural(1, words.followers), '1 tastador');
  assert.equal(plural(2, words.following), '2 cellers');
});
