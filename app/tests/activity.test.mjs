import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleBottles, exampleMemories } from '../src/examples.ts';
import { projectMemory } from '../src/model.ts';
import { examplePeople } from '../src/social/examples.ts';
import { LocalSocial } from '../src/social/local.ts';
import { bellLabel, currentNews, learnNews, markSeen, refreshNews, sentence } from '../src/social/news.ts';

const [laia, marc, , , nora] = examplePeople;
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

/** `shared`: how many minutes ago each memory was shared, by id. */
function setup(shared = {}) {
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
  const own = { ...exampleMemories[0], id: 'own' };
  const store = {
    async snapshot() {
      return { bottles: exampleBottles, memories: [...exampleMemories, own], aliases: new Map(), publications: [...exampleMemories, own].filter(({ id }) => id in shared).map((memory) => ({
        id: `publication-${memory.id}`, memoryId: memory.id, bottleId: memory.bottleId, publishedAt: minutesAgo(shared[memory.id]),
        sharing: { audience: 'followers', precision: 'none' }, content: projectMemory(memory, 'none'),
      })) };
    },
  };
  return { api: new LocalSocial(store, storage), reopen: () => new LocalSocial(store, storage), shared };
}
const kinds = ({ items }) => items.map(({ kind, person }) => `${kind} ${person.id}`);

test('the likes of a post go together, and every count of the post agrees', async () => {
  const { api } = setup({ 'example-memory-1': 10 });
  const { items } = await api.activity();
  const [like, comment] = items;
  assert.deepEqual([like.kind, like.person.id, like.others, like.post.title], ['like', marc.id, 1, 'Un vespre entre vinyes']);
  assert.deepEqual([comment.kind, comment.person.id], ['comment', marc.id]);
  assert.ok(items.every(({ person }) => person.example));
  assert.deepEqual(items.map(({ at }) => at), items.map(({ at }) => at).sort().reverse());
  const post = await api.post(like.post.id);
  assert.deepEqual([post.likes, post.comments], [2, 1]);
  assert.deepEqual((await api.comments(post.id)).items.map(({ text }) => text), [comment.text]);
});

test('the examples only react to example memories, and not before their time', async () => {
  assert.deepEqual(kinds(await setup({ own: 10 }).api.activity()), [`follow ${laia.id}`, `follow ${marc.id}`]);
  assert.deepEqual(kinds(await setup({ 'example-memory-1': 0 }).api.activity()), [`follow ${laia.id}`, `follow ${marc.id}`]);
});

test('own likes, comments and follows are no news', async () => {
  const { api } = setup({ 'example-memory-1': 10 });
  const before = await api.news();
  await api.like('publication-example-memory-1', true);
  await api.addComment('publication-example-memory-1', 'Meu');
  await api.follow('example-pau');
  assert.deepEqual(await api.news(), before);
  assert.equal((await api.activity()).items[0].others, 1);
});

test('what is withdrawn or blocked leaves the activity', async () => {
  const { api, shared } = setup({ 'example-memory-1': 10 });
  await api.block(marc.id);
  assert.deepEqual(kinds(await api.activity()), [`like ${laia.id}`, `follow ${laia.id}`]);
  assert.equal((await api.activity()).items[0].others, 0);
  delete shared['example-memory-1'];
  assert.deepEqual(kinds(await api.activity()), [`follow ${laia.id}`]);
});

test('seen activity stays seen after reopening; a request waits until it is answered', async () => {
  const { api, reopen, shared } = setup();
  await api.updateMe({ isPrivate: true });
  assert.deepEqual(await api.news(), { requests: 1, activity: 2 });
  await api.seeActivity((await api.activity()).items[0].at);
  await api.seeActivity('2020-01-01T00:00:00Z');
  assert.deepEqual(await reopen().news(), { requests: 1, activity: 0 });
  shared['example-memory-2'] = 5;
  assert.deepEqual(await reopen().news(), { requests: 1, activity: 2 });
  await api.answerRequest(nora.id, true);
  assert.equal((await api.news()).requests, 0);
  assert.ok(kinds(await api.activity()).includes(`follow ${nora.id}`));
});

test('the bell does not ask again at once, and keeps what it knew when it fails', async () => {
  let asked = 0, answer = { requests: 0, activity: 3 }, seen = [];
  const api = { async news() { asked += 1; if (!answer) throw new Error('offline'); return answer; }, async seeActivity(until) { seen.push(until); } };
  await refreshNews(api, 60_000, 1000);
  await refreshNews(api, 60_000, 60_999);
  assert.deepEqual([asked, currentNews()], [1, answer]);
  answer = undefined;
  await refreshNews(api, 60_000, 61_000);
  assert.deepEqual([asked, currentNews().activity], [2, 3]);
  await markSeen(api, 'a');
  await markSeen(api, 'a');
  assert.deepEqual([seen, currentNews().activity], [['a'], 0]);
  // An answer that was asked for before looking does not bring the mark back.
  let arrive;
  api.news = () => new Promise((resolve) => { arrive = resolve; });
  const late = refreshNews(api, 60_000, 200_000);
  learnNews({ requests: 0 });
  arrive({ requests: 0, activity: 3 });
  await late;
  assert.equal(currentNews().activity, 0);
  // Somebody else on this browser starts from nothing.
  await refreshNews({ async news() { throw new Error('offline'); } }, 60_000, 200_001);
  assert.equal(currentNews(), undefined);
});

test('the bell says how many and each notice reads naturally', () => {
  assert.equal(bellLabel(), 'Avisos');
  assert.equal(bellLabel({ requests: 0, activity: 0 }), 'Avisos');
  assert.equal(bellLabel({ requests: 1, activity: 2 }), 'Avisos: 1 sol·licitud pendent i 2 novetats');
  assert.equal(bellLabel({ requests: 0, activity: 100 }), 'Avisos: més de 99 novetats');
  const read = (item) => sentence(item).join('Laia');
  assert.equal(read({ kind: 'like', others: 0 }), 'A Laia li agrada el teu record');
  assert.equal(read({ kind: 'like', others: 1 }), 'A Laia i 1 persona més els agrada el teu record');
  assert.equal(read({ kind: 'like', others: 3 }), 'A Laia i 3 persones més els agrada el teu record');
});
