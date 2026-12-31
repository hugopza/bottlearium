// The SQL that supabase/README.md gives to the owner, exactly as it is written there.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { openDatabase } from './database.mjs';

let d, readme;
const uuid = () => crypto.randomUUID();
before(async () => { d = await openDatabase(); readme = (await readFile(new URL('../README.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'); });
after(() => d.close());

/** Runs the block that starts with that comment, as the owner does in the dashboard. */
async function run(title, id) {
  const sql = readme.match(new RegExp(`\`\`\`sql\\n-- ${title}[^\\n]*\\n([^\`]+)\`\`\``))?.[1] ?? assert.fail(title);
  assert.equal(/'[A-Z]+_ID'/.test(sql), id !== undefined);
  return (await d.db.query(sql.replace(/'[A-Z]+_ID'/, `'${id}'`))).rows;
}
async function share(person, title) {
  const bottle = uuid(), memory = uuid(), photo = uuid();
  await d.call(person, 'save_bottle', { bottle: { id: bottle, name: title } });
  await d.db.query(`insert into public.photos (owner_id, item_id, id, kind) values ($1, $2, $3, 'memory')`, [person, memory, photo]);
  await d.call(person, 'save_memory', { memory: { id: memory, bottle_id: bottle, title, comment: 'Text', region: '', exact: '', date: '2025-01-01', audience: 'public', precision: 'none' } });
  const { rows: [{ id: post }] } = await d.db.query('select id from posts where memory_id = $1', [memory]);
  return { memory, photo, post };
}
const count = async (table, where, id) => (await d.db.query(`select count(*)::int as n from ${table} where ${where} = $1`, [id])).rows[0].n;

test('the owner sees each report with what it is about, and can withdraw it', async () => {
  const [ada, ben] = [await d.person('ada'), await d.person('ben')];
  await d.db.query(`update auth.users set email = 'ben@site.test' where id = $1`, [ben]);
  await d.call(ada, 'update_profile', { changes: { bio: 'About me', avatarId: uuid() } });
  const { memory, photo, post } = await share(ada, 'Bad title');
  const comment = (await d.call(ben, 'add_comment', { post, body: 'Bad comment' })).id;
  await d.call(ben, 'send_report', { post, reason: 'One' });
  await d.call(ada, 'send_report', { comment, reason: 'Two' });
  await d.call(ben, 'send_report', { person: ada, reason: 'Three' });
  const reports = Object.fromEntries((await run('See the reports')).map((row) => [row.reason, row]));
  assert.deepEqual([reports.One.about, reports.One.reported_by, reports.One.reporter_email, reports.One.text, reports.One.photos], ['ada', 'ben', 'ben@site.test', 'Bad title | Text', [`${ada}/${photo}`]]);
  assert.deepEqual([reports.Two.about, reports.Two.person_email, reports.Two.text, reports.Two.photos], ['ben', 'ben@site.test', 'Bad comment', null]);
  assert.deepEqual([reports.Three.about, reports.Three.text, reports.Three.photos.length], ['ada', 'ada | About me', 1]);

  await run('Close a report', reports.Three.report_id);
  await run('Delete a comment', comment);
  assert.equal(await count('comments', 'id', comment), 0);
  await run('Withdraw a post', post);
  assert.equal((await d.call(ben, 'get_posts', { person: ada })).length, 0);
  assert.deepEqual(await run('See the reports'), []);
  // It is private now, and the devices of its author learn it.
  const [mine] = (await d.call(ada, 'my_collection')).memories;
  assert.deepEqual([mine.id, mine.audience, mine.revision], [memory, null, 2]);
  await run('Empty a profile', ada);
  const profile = await d.call(ben, 'get_person', { handle: 'ada' });
  assert.deepEqual([profile.name, profile.bio, profile.avatarId], ['Perfil', '', null]);
});

test('all of somebody can go while the account stays, to keep them out', async () => {
  const [eva, nil] = [await d.person('eva'), await d.person('nil')];
  const { post } = await share(eva, 'Spam');
  await d.call(nil, 'set_like', { post, liked: true });
  await d.call(nil, 'follow_person', { person: eva });
  await run('Remove everything of somebody', eva);
  for (const [table, column] of [['profiles', 'id'], ['bottles', 'owner_id'], ['memories', 'owner_id'], ['photos', 'owner_id'], ['posts', 'author_id'], ['follows', 'followee_id'], ['likes', 'post_id']]) {
    assert.equal(await count(`public.${table}`, column, table === 'likes' ? post : eva), 0, table);
  }
  assert.equal(await count('auth.users', 'id', eva), 1);
  assert.equal((await d.call(nil, 'my_profile')).handle, 'nil');
});

test('a person can get all of their data, and nothing private of others', async () => {
  const [pau, rita] = [await d.person('pau'), await d.person('rita')];
  const { post } = await share(pau, 'My wine');
  await d.call(rita, 'add_comment', { post, body: 'From Rita' });
  await d.call(pau, 'add_comment', { post, body: 'From Pau' });
  const [{ data }] = await run('Everything about somebody', pau), all = JSON.parse(data);
  assert.deepEqual([all.profile.handle, all.bottles[0].name, all.memories[0].title, all.photos.length, all.posts.length], ['pau', 'My wine', 'My wine', 1, 1]);
  assert.deepEqual(all.comments.map(({ body }) => body), ['From Pau']);
  assert.doesNotMatch(data, /From Rita/);
});
