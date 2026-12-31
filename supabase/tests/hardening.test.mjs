// What an ordinary account with the public key could try against the project itself, and what it costs to serve many people.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { categories } from '../../app/src/model.ts';
import { openDatabase, openPlatform, readMigrations } from './database.mjs';

let d;
const uuid = () => crypto.randomUUID();
// The dashboard can add this one to a new project, before any migration.
const theirs = `create function public.rls_auto_enable() returns event_trigger language plpgsql security definer set search_path = '' as $$ begin end $$;`;
before(async () => { d = await openDatabase({ before: theirs }); });
after(() => d.close());

const roles = ['anon', 'authenticated'];

test('a function that was already in the project is not opened to anybody', async () => {
  for (const role of roles) {
    const { rows: [{ open }] } = await d.db.query(`select has_function_privilege($1, 'public.rls_auto_enable()', 'execute') as open`, [role]);
    assert.equal(open, false, role);
  }
});

test('what a later migration adds is closed until it says otherwise', async () => {
  await d.db.exec(`create table public.later (id int generated always as identity); create sequence public.later_count;
    create function public.later_call() returns int language sql as 'select 1'; create function private.later_help() returns int language sql as 'select 1';`);
  for (const role of roles) {
    const { rows: [open] } = await d.db.query(`select has_table_privilege($1, 'public.later', 'select, insert, update, delete, truncate') as table,
      has_sequence_privilege($1, 'public.later_count', 'usage, select, update') as sequence,
      has_function_privilege($1, 'public.later_call()', 'execute') as call, has_function_privilege($1, 'private.later_help()', 'execute') as help`, [role]);
    assert.deepEqual(open, { table: false, sequence: false, call: false, help: false }, role);
  }
  await d.db.exec('drop table public.later; drop sequence public.later_count; drop function public.later_call(), private.later_help();');
});

test('helpers that answer about anybody are not for people, and the hidden table has row level security too', async () => {
  for (const name of ['post_photos(uuid, uuid)', 'is_original(uuid, uuid)', 'lock_people(uuid, uuid, boolean)']) {
    const { rows: [{ open }] } = await d.db.query(`select has_function_privilege('authenticated', $1, 'execute') as open`, [`private.${name}`]);
    assert.equal(open, false, name);
  }
  const { rows } = await d.db.query(`select relname from pg_class where relnamespace = 'private'::regnamespace and relkind = 'r' and not relrowsecurity`);
  assert.deepEqual(rows, []);
});

test('one account cannot fill the database', async () => {
  const id = await d.person('hoarder');
  const tooMany = { code: '23514', message: 'too_many' };
  const bottles = (count) => d.rows(id, `insert into bottles (id, name) select gen_random_uuid(), gen_random_uuid()::text from generate_series(1, $1::int)`, [count]);
  await assert.rejects(bottles(3001), tooMany);
  await bottles(3000);
  await assert.rejects(d.call(id, 'save_bottle', { bottle: { id: uuid(), name: 'One more' } }), tooMany);
  const memories = (count) => d.rows(id, `insert into memories (id, bottle_id, date) select gen_random_uuid(), (select id from bottles where owner_id = $2 limit 1), '2025-01-01'
    from generate_series(1, $1::int)`, [count, id]);
  await assert.rejects(memories(5001), tooMany);
  await memories(5000);
  // Changing what there is still works, and so does making room.
  const { rows: [bottle] } = await d.db.query('select id, revision from bottles where owner_id = $1 and not exists (select from memories where bottle_id = bottles.id) limit 1', [id]);
  await d.call(id, 'save_bottle', { bottle: { ...bottle, name: 'Renamed' } });
  await d.call(id, 'remove_bottle', { bottle: bottle.id });
  await d.call(id, 'save_bottle', { bottle: { id: uuid(), name: 'One more' } });
  // Nor with the trace of what is deleted.
  await d.db.query('insert into private.removed select $1, gen_random_uuid() from generate_series(1, 99999)', [id]);
  await assert.rejects(d.call(id, 'remove_memory', { memory: uuid() }), tooMany);
  await d.call(id, 'delete_account');
});

test('one account cannot fill the files either, whatever their number', async () => {
  const id = await d.person('uploader'), other = await d.person('neighbour');
  const upload = (person) => d.rows(person, `insert into storage.objects (bucket_id, name) values ('photos', $1)`, [`${person}/${uuid()}`]);
  await d.db.query(`insert into storage.objects (bucket_id, name, metadata) select 'photos', $1 || '/' || gen_random_uuid(), '{"size": 1048576}' from generate_series(1, 299)`, [id]);
  await upload(id);
  await d.db.query(`insert into storage.objects (bucket_id, name, metadata) values ('photos', $1 || '/' || gen_random_uuid(), '{"size": 1048576}')`, [id]);
  await assert.rejects(upload(id), { code: '42501' });
  await upload(other);
});

test('requests at the same time wait for each other before counting', async () => {
  const id = await d.person('hasty'), writer = await d.person('patient');
  const [bottle, memory] = [uuid(), uuid()];
  await d.call(writer, 'save_bottle', { bottle: { id: bottle, name: 'Clos' } });
  await d.call(writer, 'save_memory', { memory: { id: memory, bottle_id: bottle, title: '', comment: '', region: '', exact: '', date: '2025-01-01', audience: 'public', precision: 'none' } });
  const post = (await d.db.query('select id from posts where author_id = $1', [writer])).rows[0].id;
  for (const [name, sql] of Object.entries({
    comment: `select public.add_comment('${id}', '${post}', 'x')`, report: `select public.send_report('${id}', 'x', '${writer}')`,
    upload: `insert into storage.objects (bucket_id, name) values ('photos', '${id}/${uuid()}')`,
    bottle: `insert into bottles (id, name) values ('${uuid()}', 'x')`,
  })) {
    const held = await d.as(id, async (transaction) => {
      await transaction.query(sql);
      return (await transaction.query(`select from pg_locks where locktype = 'advisory' and granted`)).rows.length;
    });
    assert.ok(held > 0, name);
  }
});

test('blocking back whoever blocked them tells nobody anything, and the list of blocks keeps what was known', async () => {
  const me = await d.person('curious'), first = await d.person('known'), hidden = await d.person('secretive');
  await d.call(me, 'block_person', { person: first });
  for (const person of [first, hidden]) await d.call(person, 'block_person', { person: me });
  for (const person of [first, hidden]) await d.call(person, 'update_profile', { changes: { handle: `new_${(await d.call(person, 'my_profile')).handle}`, name: 'New' } });
  for (const person of [hidden, uuid()]) await d.call(me, 'block_person', { person });
  const list = async () => (await d.call(me, 'get_blocked')).map(({ handle }) => handle).sort();
  assert.deepEqual(await list(), ['known']);
  assert.deepEqual((await d.rows(me, 'select blocked_id from blocks')).map((row) => row.blocked_id), [first]);
  assert.equal((await d.rows(me, 'delete from blocks where blocked_id = $1 returning blocked_id', [hidden])).length, 0);
  // It holds all the same, and shows once there is nothing to hide.
  await d.call(hidden, 'unblock_person', { person: me });
  assert.deepEqual(await list(), ['known', 'new_secretive']);
  assert.equal(await d.call(hidden, 'get_person', { handle: 'curious' }), null);
  await d.call(me, 'unblock_person', { person: hidden });
  assert.equal((await d.call(hidden, 'get_person', { handle: 'curious' })).handle, 'curious');
});

test('a date is one of four figures, by any route', async () => {
  const id = await d.person('timeless'), bottle = uuid();
  const save = (added_on, key = uuid()) => d.call(id, 'save_bottle', { bottle: { id: key, name: `Clos ${added_on}`, added_on } });
  const remember = (date) => d.call(id, 'save_memory', { memory: { id: uuid(), bottle_id: bottle, title: '', comment: '', region: '', exact: '', date, audience: 'public', precision: 'none' } });
  await save('2025-01-01', bottle);
  for (const date of ['infinity', '-infinity', '10000-01-01', '0999-12-31', '2025-01-01 BC']) {
    for (const work of [() => save(date), () => remember(date), () => d.rows(id, 'insert into bottles (id, name, added_on) values ($1, gen_random_uuid()::text, $2::text::date)', [uuid(), date]),
      () => d.rows(id, 'insert into memories (id, bottle_id, date) values ($1, $2, $3::text::date)', [uuid(), bottle, date])]) await assert.rejects(work(), { code: '23514' }, date);
  }
  for (const date of ['1000-01-01', '9999-12-31']) { await save(date); await remember(date); }
});

/** How many times each function ran for one call. */
async function countCalls(id, sql) {
  await d.db.exec(`set track_functions = 'all'`);
  try {
    return await d.as(id, async (transaction) => {
      const read = async () => Object.fromEntries((await transaction.query('select funcname, calls::int from pg_stat_xact_user_functions')).rows
        .map(({ funcname, calls }) => [funcname, calls]));
      const before = await read();
      await transaction.query(sql);
      return Object.fromEntries(Object.entries(await read()).map(([name, calls]) => [name, calls - (before[name] ?? 0)]).filter(([, calls]) => calls));
    });
  } finally { await d.db.exec('reset track_functions'); }
}

test('the feed, the search and a much commented post do not check one by one what they will not show', async () => {
  const me = await d.person('reader'), people = [];
  for (let index = 0; index < 4; index += 1) people.push(await d.person(`writer${index}`, index === 1));
  const [open, closed, strange, hostile] = people;
  await d.db.exec('alter table comments disable trigger check_contact');
  for (const person of people) {
    await d.db.query(`insert into bottles (owner_id, id, name) select $1, gen_random_uuid(), 'Common ' || n from generate_series(1, 200) n`, [person]);
    await d.db.query(`insert into memories (owner_id, id, bottle_id, date, audience, precision) select owner_id, gen_random_uuid(), id, '2025-01-01', 'followers', 'none' from bottles where owner_id = $1`, [person]);
  }
  for (const person of [open, closed]) await d.call(me, 'follow_person', { person });
  await d.call(closed, 'answer_request', { person: me, accept: true });
  await d.call(hostile, 'block_person', { person: me });
  const feed = await countCalls(me, `select public.get_feed('${me}')`);
  assert.ok((feed.can_view_post ?? 0) < 200, JSON.stringify(feed));
  const search = await countCalls(me, `select public.search_bottles('${me}', 'common')`);
  assert.ok((search.can_view_profile ?? 0) + (search.blocked_with ?? 0) < 100 && search.like_pattern === 1, JSON.stringify(search));
  const post = (await d.db.query('select id from posts where author_id = $1 limit 1', [open])).rows[0].id;
  await d.db.query(`insert into comments (post_id, author_id, body) select $1, $2, 'x' from generate_series(1, 500)`, [post, strange]);
  await d.db.query(`insert into comments (post_id, author_id, body) values ($1, $2, 'x')`, [post, hostile]);
  await d.db.exec('alter table comments enable trigger check_contact');
  const one = await countCalls(me, `select public.get_post('${me}', '${post}')`);
  assert.ok((one.blocked_with ?? 0) < 100, JSON.stringify(one));
  assert.equal((await d.call(me, 'get_post', { post })).comments, 500);

  // And they show the same as asking the rules about each.
  const all = async (name, args, key) => {
    const found = [];
    for (let after; ;) {
      const page = await d.call(me, name, { ...args, ...(after && { after }) });
      found.push(...page.slice(0, 20).map(key));
      if (page.length < 21) return found.sort();
      after = page[19].cursor;
    }
  };
  const seen = async (sql) => (await d.rows(me, sql)).map(({ id }) => id).sort();
  assert.deepEqual(await all('get_feed', {}, ({ id }) => id), await seen('select id from posts where author_id in (select followee_id from follows)'));
  assert.deepEqual(await all('search_bottles', { query: 'common' }, ({ bottle }) => bottle.id), await seen(`select id from bottles where name like 'Common%'`));
});

test('everything can be pasted at once by the role of the dashboard, and a failure leaves nothing', async () => {
  const db = await openPlatform();
  try {
    // Not a superuser. Supabase lets it write policies on its tables although it does not own them, imitated here with a membership.
    await db.exec(`create role storage_owner; create role dashboard createrole createdb bypassrls; grant storage_owner to dashboard;
      alter table storage.objects owner to storage_owner; grant all on schema public, storage, auth to dashboard with grant option;
      grant all on storage.buckets, auth.users to dashboard; grant anon, authenticated to dashboard;
      `);
    await db.exec(`do $$ begin execute format('alter database %I owner to dashboard', current_database()); end $$; set role dashboard;`);
    const script = ['begin;', ...await readMigrations(), 'commit;'].join('\n');
    const count = async () => (await db.query(`select (select count(*) from pg_class where relnamespace = 'public'::regnamespace)::int as tables,
      (select count(*) from pg_namespace where nspname = 'private')::int as private, (select count(*) from storage.buckets)::int as buckets,
      (select count(*) from pg_policies)::int as policies, (select count(*) from pg_default_acl)::int as defaults`)).rows[0];
    const empty = await count();
    await assert.rejects(db.exec(script.replace('revoke execute on function private.post_photos', 'revoke execute on function private.missing')), /missing/);
    await db.exec('rollback');
    assert.deepEqual(await count(), empty);
    await db.exec(script);
    const full = await count();
    assert.ok(full.tables > 12 && full.private === 1 && full.buckets === 2);
    // Pasting it again changes nothing.
    await assert.rejects(db.exec(script), /already exists/);
    await db.exec('rollback');
    assert.deepEqual(await count(), full);
    // A person signs up and leaves, with the functions owned by that role.
    const { rows: [{ id }] } = await db.query('reset role').then(() => db.query('insert into auth.users default values returning id'));
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [id]);
    await db.exec('set role authenticated');
    await db.query(`select public.create_profile($1, 'someone', 'Someone')`, [id]);
    await db.query(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [`${id}/${uuid()}`]);
    await assert.rejects(db.query('select public.delete_account($1)', [id]), /files_left/);
    await db.exec('delete from storage.objects');
    await db.query('select public.delete_account($1)', [id]);
    await db.exec('reset role');
    assert.equal((await db.query('select from auth.users')).rows.length, 0);
  } finally { await db.close(); }
});

test('every category of the app can be saved, and nothing else', async () => {
  const id = await d.person('categories');
  const save = (category) => d.rows(id, 'insert into bottles (id, name, category) values (gen_random_uuid(), $1::text, $1::text)', [category]);
  for (const category of Object.keys(categories)) await save(category);
  await assert.rejects(save('water'), /bottles_category_check/);
});
