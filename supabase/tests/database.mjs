// A local stand-in for Supabase: Postgres 17 in WebAssembly with the least of auth and storage the migrations need.
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const migrations = new URL('../migrations/', import.meta.url);

const platform = `
  create role anon; create role authenticated; create role service_role bypassrls;
  -- Supabase has long granted everything by default; the migrations must hold even so.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text,
    metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
  create index name_prefix_search on storage.objects (name text_pattern_ops);
  create function storage.foldername(name text) returns text[] language sql immutable
    as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant all on storage.objects, storage.buckets to anon, authenticated;
`;

/** The files, in order: also what is pasted at once in the dashboard. */
export const readMigrations = async () => Promise.all((await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()
  .map((file) => readFile(new URL(file, migrations), 'utf8')));

/** Supabase before any migration. */
export async function openPlatform() {
  const { PGlite } = await load('@electric-sql/pglite');
  const { pg_trgm } = await load('@electric-sql/pglite/contrib/pg_trgm');
  const db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(platform);
  return db;
}

export async function openDatabase({ before = '' } = {}) {
  const db = await openPlatform();
  await db.exec(before);
  for (const file of await readMigrations()) await db.exec(file);

  /** Runs as one signed-in person, or as a visitor when id is null, exactly with their database role. */
  function as(id, work) {
    return db.transaction(async (transaction) => {
      await transaction.query(`select set_config('request.jwt.claim.sub', $1, true)`, [id ?? '']);
      await transaction.exec(`set local role ${id ? 'authenticated' : 'anon'}`);
      return work(transaction);
    });
  }
  const rows = (id, sql, params) => as(id, async (transaction) => (await transaction.query(sql, params)).rows);
  /** Calls a function by name with named arguments, the way the API does. `me`: who the caller believes to be. */
  async function call(id, name, given = {}) {
    const args = { me: id, ...given };
    const names = Object.keys(args);
    const values = Object.values(args).map((value) => value !== null && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : value);
    const { rows: [{ proretset }] } = await db.query(`select proretset from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [name]);
    const result = await rows(id, `select public.${name}(${names.map((key, index) => `${key} => $${index + 1}`).join(', ')}) as value`, values);
    return proretset ? result.map(({ value }) => value) : result[0]?.value ?? null;
  }
  async function person(handle, isPrivate = false) {
    const { rows: [{ id }] } = await db.query('insert into auth.users default values returning id');
    await call(id, 'create_profile', { handle, name: handle });
    await call(id, 'update_profile', { changes: { isPrivate } });
    return id;
  }
  return { db, as, rows, call, person, close: () => db.close() };
}
