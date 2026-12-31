// The real supabase-js client over the local database, with a small stand-in for the network and Storage.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createServer } from '../../app/src/social/supabase.ts';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const { createClient } = await import(pathToFileURL(require.resolve('@supabase/supabase-js')).href);
await import(pathToFileURL(require.resolve('fake-indexeddb/auto')).href);
const uuid = () => crypto.randomUUID();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The server for `me`, while the session is that of `id`. `cutAfter` drops the connection after that many requests; `before` and `after` run around each. */
export function connect(d, id, state = {}, me = id, links = undefined) {
  state.requests = 0;
  async function fetch(input, { method = 'GET', body } = {}) {
    state.requests += 1;
    if (state.requests > (state.cutAfter ?? Infinity)) throw new TypeError('fetch failed');
    const path = decodeURIComponent(new URL(input).pathname);
    await state.before?.(path);
    // Lost on the way, and perhaps delivered later.
    if (state.delay?.(path, () => reply(path, method, body))) throw new TypeError('fetch failed');
    const answer = await reply(path, method, body);
    await state.after?.(path);
    return answer;
  }
  async function reply(path, method, body) {
    const rpc = path.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpc) {
      try { return json(await d.call(id, rpc[1], JSON.parse(body))); }
      catch ({ message, code }) { return json({ message, code }, 400); }
    }
    const [, sign, bucket, name] = path.match(/^\/storage\/v1\/object\/(sign\/)?(?:authenticated\/)?(photos|labels)\/?(.*)$/) ?? assert.fail(path);
    const find = async (names) => (await d.rows(id, 'select name from storage.objects where bucket_id = $1 and name = any($2)', [bucket, names])).map((row) => row.name);
    if (sign) {
      const { paths } = JSON.parse(body);
      const found = await find(paths);
      return json(paths.map((file) => found.includes(file) ? { path: file, signedURL: `/object/sign/${bucket}/${file}?token=x` } : { path: file, error: 'Not found', signedURL: null }));
    }
    if (method === 'POST') {
      try { await d.rows(id, 'insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]); }
      catch ({ code }) { return code === '23505' ? json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400) : json({ statusCode: '403', message: 'Denied' }, 400); }
      return json({ Id: uuid(), Key: `${bucket}/${name}` });
    }
    if (method === 'DELETE') {
      await d.rows(id, 'delete from storage.objects where bucket_id = $1 and name = any($2)', [bucket, JSON.parse(body).prefixes]);
      return json([]);
    }
    return (await find([name])).length ? new Response(new Blob(['label'], { type: 'image/jpeg' })) : json({ statusCode: '404', message: 'Not found' }, 400);
  }
  const client = createClient('https://example.supabase.co', 'public-key', { global: { fetch }, accessToken: async () => 'token' });
  return Object.assign(createServer(client, me, async (blob) => {
    if (blob.type === 'broken') throw new Error('Cannot decode');
    return blob;
  }, links), { id, state });
}

export const image = (type = 'image/jpeg') => ({ id: uuid(), blob: new Blob(['x'], { type }) });
export function bottle(name, changes = {}) {
  const id = uuid();
  return {
    product: { id: `${id}-product`, name, category: 'red' }, edition: { id: `${id}-edition`, productId: `${id}-product`, vintage: '2020' },
    variant: { id: `${id}-variant`, editionId: `${id}-edition`, volume: 750 },
    bottle: { id, variantId: `${id}-variant`, addedAt: '2025-05-14T12:00:00Z', ...changes },
  };
}
export const memory = (bottleId, changes = {}) => ({
  id: uuid(), bottleId, title: '', comment: 'Text', date: '2025-05-01', place: { region: 'Priorat', exact: 'Secret 1' }, photos: [], ...changes,
});
