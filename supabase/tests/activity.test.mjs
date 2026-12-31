// The activity around a person: what they are told, who else could learn it, and what it costs.
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { openDatabase } from './database.mjs';
import { connect } from './network.mjs';

const uuid = () => crypto.randomUUID();
const denied = { code: '42501' };
let d, me, ada, ben, eva;
before(async () => { d = await openDatabase(); });
after(() => d.close());
beforeEach(async () => {
  await d.db.exec('delete from auth.users');
  me = await d.person('mine');
  [ada, ben, eva] = [await d.person('ada'), await d.person('ben'), await d.person('eva', true)];
});

/** A post of the person, with a bottle of its own. */
async function share(owner, title, audience = 'public') {
  const { id } = await d.call(owner, 'save_bottle', { bottle: { id: uuid(), name: `Wine ${title}` } });
  const memory = { id: uuid(), bottle_id: id, title, comment: 'SECRET', date: '2025-05-01', region: 'SECRET', exact: 'SECRET', audience, precision: 'none' };
  await d.call(owner, 'save_memory', { memory });
  return { memory, id: (await d.db.query('select id from posts where memory_id = $1', [memory.id])).rows[0].id };
}
const like = (who, post, liked = true) => d.call(who, 'set_like', { post, liked });
const say = (who, post, body = 'Hi') => d.call(who, 'add_comment', { post, body });
const list = (who, after = null) => d.call(who, 'get_activity', { after });
const news = (who) => d.call(who, 'get_news');
const brief = (rows) => rows.map(({ kind, person, others }) => [kind, person.handle, ...(kind === 'like' ? [others] : [])].join(' '));
/** Each on its own second, the first the oldest. */
async function age() {
  for (const table of ['likes', 'comments', 'follows']) await d.db.exec(`update ${table} set created_at = created_at - interval '1 second'`);
}

test('likes go together for each post, with comments and followers, newest first', async () => {
  const [one, two] = [await share(me, 'One'), await share(me, '')];
  for (const step of [() => d.call(ada, 'follow_person', { person: me }), () => like(ada, one.id), () => say(ben, one.id, 'x'.repeat(200)), () => like(eva, two.id), () => like(ben, one.id)]) {
    await age();
    await step();
  }
  const rows = await list(me);
  assert.deepEqual(brief(rows), ['like ben 1', 'like eva 0', 'comment ben', 'follow ada']);
  assert.deepEqual([rows[0].post.id, rows[0].post.title, rows[1].post.title], [one.id, 'One', 'Wine ']);
  assert.equal(rows[2].text, `${'x'.repeat(140)}…`);
  assert.deepEqual([rows[3].person.relation, rows[3].person.isPrivate], ['none', false]);
  assert.deepEqual(await news(me), { requests: 0, activity: 4 });
  // Nobody is told what they do themselves.
  await like(me, one.id);
  await say(me, one.id);
  assert.deepEqual(brief(await list(me)), brief(rows));
  assert.equal((await news(me)).activity, 4);
});

test('nobody learns the activity of anybody else, and visitors get nothing', async () => {
  const mine = await share(me, 'Mine');
  await like(ada, mine.id);
  await say(ada, mine.id);
  for (const who of [ada, ben, eva]) {
    assert.deepEqual(await list(who), []);
    assert.deepEqual(await news(who), { requests: 0, activity: 0 });
  }
  for (const [name, args] of [['get_activity', {}], ['get_news', {}], ['see_activity', { until: new Date().toISOString() }]]) {
    await assert.rejects(d.call(null, name, args), denied, name);
    await assert.rejects(d.call(ada, name, { ...args, me }), { message: 'other_person' }, name);
  }
  assert.deepEqual(await d.rows(me, 'select * from likes'), []);
  await d.call(me, 'see_activity', { until: new Date().toISOString() });
  for (const who of [me, ada, null]) await assert.rejects(d.rows(who, 'select * from private.activity_seen'), denied);
  for (const name of ['my_blocks', 'note_acceptance']) {
    const { rows: [{ allowed }] } = await d.db.query(`select has_function_privilege('authenticated', oid, 'execute') as allowed from pg_proc where proname = $1`, [name]);
    assert.equal(allowed, false, name);
  }
  // Times are not for the person to choose.
  await assert.rejects(d.rows(ada, 'insert into likes (post_id, created_at) values ($1, now())', [mine.id]), denied);
  await assert.rejects(d.rows(ada, 'update follows set accepted_at = now()'), denied);
});

test('a block in either direction takes away both activities', async () => {
  for (const [blocker, blocked] of [[me, ada], [ada, me]]) {
    const [mine, theirs] = [await share(me, 'Mine'), await share(ada, 'Theirs')];
    for (const [who, person, post] of [[ada, me, mine], [me, ada, theirs]]) {
      await d.call(who, 'follow_person', { person });
      await like(who, post.id);
      await say(who, post.id);
    }
    assert.deepEqual([(await list(me)).length, (await list(ada)).length], [3, 3]);
    await d.call(blocker, 'block_person', { person: blocked });
    assert.deepEqual([await list(me), await list(ada), (await news(me)).activity, (await news(ada)).activity], [[], [], 0, 0]);
    // Even if something had been left behind.
    await d.db.query('insert into likes (post_id, user_id) values ($1, $2)', [mine.id, ada]);
    await d.db.query('insert into comments (post_id, author_id, body) values ($1, $2, $3)', [mine.id, ada, 'x']);
    await d.db.query('insert into follows (follower_id, followee_id, accepted) values ($1, $2, true)', [ada, me]);
    assert.deepEqual([await list(me), (await news(me)).activity], [[], 0]);
    await d.db.exec('delete from blocks; delete from follows; delete from likes; delete from comments');
  }
});

test('what is undone, withdrawn or deleted is no longer told', async () => {
  const [one, two] = [await share(me, 'One'), await share(me, 'Two')];
  await like(ada, one.id);
  await like(ada, two.id);
  const { id } = await say(ada, one.id);
  await d.call(ada, 'follow_person', { person: me });
  await like(ben, two.id);
  assert.equal((await list(me)).length, 4);
  await like(ada, one.id, false);
  await d.call(ada, 'delete_comment', { comment: id });
  await d.call(ada, 'unfollow_person', { person: me });
  assert.deepEqual(brief(await list(me)).map((row) => row.split(' ')[0]), ['like']);
  await d.call(ada, 'delete_account');
  assert.deepEqual(brief(await list(me)), ['like ben 0']);
  await d.call(me, 'remove_memory', { memory: two.memory.id });
  assert.deepEqual([await list(me), (await news(me)).activity], [[], 0]);
});

test('requests count until they are answered, and only a yes is told to who asked', async () => {
  await d.call(ada, 'follow_person', { person: eva });
  await d.call(ben, 'follow_person', { person: eva });
  assert.deepEqual([await news(eva), await list(eva)], [{ requests: 2, activity: 0 }, []]);
  await d.call(eva, 'see_activity', { until: new Date().toISOString() });
  assert.equal((await news(eva)).requests, 2);
  await d.call(eva, 'answer_request', { person: ada, accept: true });
  await d.call(eva, 'answer_request', { person: ben, accept: false });
  assert.equal((await news(eva)).requests, 0);
  assert.deepEqual([brief(await list(eva)), brief(await list(ada)), await list(ben)], [['follow ada'], ['accepted eva'], []]);
  // A public profile accepts by itself.
  await d.call(ada, 'follow_person', { person: me });
  assert.deepEqual(brief(await list(ada)), ['accepted eva']);
  // Nor when it became public and the person asked again.
  await d.call(ben, 'follow_person', { person: eva });
  await d.call(eva, 'update_profile', { changes: { isPrivate: false } });
  await d.call(ben, 'follow_person', { person: eva });
  assert.deepEqual(await list(ben), []);
});

test('a private person is told by name, never by what they have', async () => {
  await share(eva, 'Hidden', 'followers');
  await d.call(eva, 'update_profile', { changes: { bio: 'SECRET bio' } });
  await d.call(eva, 'follow_person', { person: me });
  await like(eva, (await share(me, 'Mine')).id);
  const rows = await list(me);
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /SECRET|Hidden/);
  assert.deepEqual(Object.keys(rows[0].person).sort(), ['avatarId', 'handle', 'id', 'isPrivate', 'name', 'relation']);
});

test('seen goes up to what was shown, never back nor into the future', async () => {
  const post = await share(me, 'Mine');
  await like(ada, post.id);
  await age();
  const [{ at }] = await list(me);
  await say(ada, post.id); // It arrives while the list is being read.
  await d.call(me, 'see_activity', { until: at });
  assert.equal((await news(me)).activity, 1);
  await d.call(me, 'see_activity', { until: '2999-01-01T00:00:00Z' });
  assert.equal((await news(me)).activity, 0);
  await d.call(me, 'see_activity', { until: at });
  await d.call(me, 'see_activity', { until: null });
  assert.equal((await news(me)).activity, 0);
  await like(ben, post.id);
  assert.equal((await news(me)).activity, 1);
  assert.equal((await list(me)).length, 2);
});

test('pages neither repeat nor skip, also with equal times and all kinds together', async () => {
  const posts = [];
  for (let index = 0; index < 12; index += 1) posts.push((await share(me, `Post ${index}`)).id);
  for (const post of posts) {
    await like(ada, post);
    for (const who of [ada, ben, eva]) await say(who, post);
  }
  for (const who of [ada, ben, eva]) await d.call(who, 'follow_person', { person: me });
  for (const spread of [`'2026-01-01'`, `timestamptz '2026-01-01' + (random() * 5)::int * interval '1 second'`]) {
    for (const table of ['likes', 'comments', 'follows']) await d.db.exec(`update ${table} set created_at = ${spread}`);
    const seen = [];
    let after = null;
    do {
      const rows = await list(me, after);
      assert.ok(rows.length <= 21);
      seen.push(...rows.slice(0, 20));
      after = rows.length > 20 ? rows[19].cursor : null;
    } while (after);
    assert.equal(seen.length, 12 + 36 + 3);
    assert.equal(new Set(seen.map(({ id }) => id)).size, seen.length);
    const times = seen.map(({ at }) => at);
    assert.deepEqual(times, [...times].sort().reverse());
  }
  assert.equal((await news(me)).activity, 51);
});

test('the app reads it through its own client', async () => {
  const mine = connect(d, me).social, theirs = connect(d, ada).social;
  const post = await share(me, 'Mine');
  await theirs.like(post.id, true);
  await theirs.addComment(post.id, 'Bon vi');
  await theirs.follow(me);
  const { items, next } = await mine.activity();
  assert.equal(next, undefined);
  const { like: liked, comment, follow } = Object.fromEntries(items.map((item) => [item.kind, item]));
  assert.deepEqual([liked.others, liked.post.title, liked.post.bottle.product.name, comment.text], [0, 'Mine', 'Wine Mine', 'Bon vi']);
  assert.deepEqual([follow.person.handle, follow.person.relation], ['ada', 'none']);
  assert.deepEqual(await mine.news(), { requests: 0, activity: 3 });
  await mine.seeActivity(items[0].at);
  assert.equal((await mine.news()).activity, 0);
});

test('with thousands of rows it goes by index, and the numbers stop at 100', async (t) => {
  await d.db.exec(`
    insert into auth.users (id) select gen_random_uuid() from generate_series(1, 1500);
    insert into profiles (id, handle, name) select id, 'person' || row_number() over (), 'P' from auth.users u where not exists (select from profiles where id = u.id);
    insert into bottles (owner_id, name) select id, 'Wine' from profiles;
    insert into memories (owner_id, id, bottle_id, date, audience, precision)
      select b.owner_id, gen_random_uuid(), b.id, date '2025-01-01', 'public', 'none' from bottles b, generate_series(1, 3)
      union all select b.owner_id, gen_random_uuid(), b.id, date '2025-01-01', 'public', 'none' from bottles b, generate_series(1, 150) where b.owner_id = '${me}';
    insert into likes (post_id, user_id, created_at) select p.id, u.id, now() - random() * interval '90 days'
      from (select id, author_id, row_number() over () as n from posts) p cross join generate_series(1, 6) k
      join (select id, row_number() over () as n from profiles) u on u.n = (p.n * 7 + k * 13) % 1500 + 1 where u.id <> p.author_id;
    insert into comments (post_id, author_id, body, created_at) select post_id, user_id, 'Hi', created_at from likes;
    insert into follows (follower_id, followee_id, accepted, created_at) select a.id, '${me}', a.id::text > '2', now() - random() * interval '90 days' from profiles a where a.id <> '${me}';
    insert into follows (follower_id, followee_id, accepted) select f.a, f.b, true from (select id as a, lead(id, 7) over (order by id) as b from profiles) f where f.b is not null and f.b <> '${me}' and f.a <> '${me}';
    analyze;`);
  const { rows: [{ likes }] } = await d.db.query('select count(*)::int as likes from likes');
  assert.ok(likes > 20000, String(likes));
  const time = async (work) => { const start = performance.now(); const value = await work(); return [value, performance.now() - start]; };
  const [page, pageTime] = await time(() => list(me));
  const [deep, deepTime] = await time(() => list(me, page[19].cursor));
  const [count, countTime] = await time(() => news(me));
  await d.call(me, 'see_activity', { until: page[0].at });
  const [seen, seenTime] = await time(() => news(me));
  assert.deepEqual([page.length, deep.length, count, seen.activity], [21, 21, { requests: 100, activity: 100 }, 0]);
  // The plans of the very queries inside the functions, with these values and with any.
  const body = async (name) => (await d.db.query('select prosrc from pg_proc where proname = $1', [name])).rows[0].prosrc.match(/return (?:query)?([\s\S]*);\s*end/)[1];
  const queries = { my_activity: await body('my_activity'), my_news: `select ${await body('my_news')}` };
  const values = {
    self: ['uuid', `'${me}'`], hidden: ['uuid[]', `'{${ada}}'`], until: ['timestamptz', 'now()'], last_kind: ['text', `'like'`], last_id: ['uuid', `'${ada}'`],
    seen: ['timestamptz', `now() - interval '1 day'`],
  };
  const fill = (sql, of) => Object.entries(values).reduce((text, [name, value], index) => text.replace(new RegExp(`\\b${name}\\b`, 'g'), `(${of(value, index)})`), sql);
  for (const [name, sql] of Object.entries(queries)) for (const [option, of] of [
    ['analyze', ([type, value]) => `(${value})::${type}`], ['generic_plan', ([type], index) => `$${index + 1}::${type}`],
  ]) {
    // Without protocol parameters, as a generic plan has none to give.
    const plan = (await d.db.exec(`explain (${option}) ${fill(sql, of)}`))[0].rows.map((row) => row['QUERY PLAN']).join('\n');
    if (process.env.PLANS) console.error(plan);
    assert.doesNotMatch(plan, /Seq Scan on (posts|likes|comments|follows)/, `${name} ${option}\n${plan}`);
    for (const index of ['likes_recent', 'comments_recent', 'follows_followee', 'follows_accepted']) assert.ok(plan.includes(index), `${index} in ${name} ${option}\n${plan}`);
  }
  t.diagnostic(`${likes} likes: page ${pageTime.toFixed()} ms, next ${deepTime.toFixed()} ms, news ${countTime.toFixed()} ms, news once seen ${seenTime.toFixed()} ms`);
});
