import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleBottles } from '../src/examples.ts';
import { projectMemory } from '../src/model.ts';
import { findZone, nameOf, propose, searchPlaces } from '../src/place/geocoder.ts';
import { publicPlace, samePoint } from '../src/place/place.ts';
import { LocalSocial } from '../src/social/local.ts';
import { openCollection } from '../src/storage.ts';

const point = { lat: 42.37371, lon: 3.15304 };
const place = { region: ' Llançà, Alt Empordà ', exact: ' Terrassa del port ', point, picture: new Blob(['map']) };
const memory = { id: 'memory-map', bottleId: 'example-1', title: 'Prova', comment: '', date: '2026-12-01', photos: [], place };
/** Any trace of the point, however much it is rounded, or of its name. */
const trace = /42\.\d|3\.1|"(point|picture|lat|lon|exact)"|Terrassa/;

const feature = (lon, lat, properties) => ({
  geometry: { coordinates: [lon, lat] }, properties: { osm_type: 'N', osm_id: 1, city: 'Llançà', county: 'Alt Empordà', countrycode: 'ES', ...properties },
});
/** Answers instead of the provider and keeps what was asked. */
function provider(t, features) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { asked.push({ url: new URL(url), options }); return Response.json({ features }); });
  return asked;
}

test('others get only what the precision allows', () => {
  assert.equal(publicPlace(place, 'none'), undefined);
  assert.deepEqual(publicPlace(place, 'region'), { region: 'Llançà, Alt Empordà' });
  assert.deepEqual(publicPlace(place, 'exact'), { region: 'Llançà, Alt Empordà', exact: 'Terrassa del port', point });
  assert.equal(publicPlace({ ...place, region: '' }, 'region'), undefined);
  assert.deepEqual(publicPlace({ region: 'Priorat', exact: '' }, 'exact'), { region: 'Priorat' });
});

test('a memory from before the map is projected as always', () => {
  const { where, ...content } = projectMemory({ ...memory, place: { region: 'Priorat', exact: 'Pati' } }, 'exact');
  assert.equal(content.location, 'Pati, Priorat');
  assert.deepEqual(where, { region: 'Priorat', exact: 'Pati' });
  assert.equal('where' in projectMemory(memory, 'none'), false);
});

test('neither the stored publication nor the post has any trace of the point unless it is exact', async () => {
  const store = await openCollection();
  const kept = new Map();
  const api = new LocalSocial(store, { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } });
  const share = async (precision) => {
    await store.saveMemory(memory, { audience: 'public', precision }, precision);
    await store.finishPublication(memory.id, precision);
    const publication = (await store.snapshot()).publications.find(({ memoryId }) => memoryId === memory.id);
    return { publication, post: await api.post(publication.id) };
  };
  try {
    const exact = await share('exact');
    assert.deepEqual(exact.post.where.point, point);
    assert.equal('picture' in exact.publication.content.where, false);
    // The same post, now with less precision: nothing of the first one may stay.
    const zone = await share('region');
    assert.deepEqual(zone.post.where, { region: 'Llançà, Alt Empordà' });
    assert.doesNotMatch(JSON.stringify([zone.publication.content, zone.post.where, zone.post.location]), trace);
    const none = await share('none');
    assert.equal(none.post.where, undefined);
    assert.doesNotMatch(JSON.stringify(none.publication.content), /Llançà|42\.\d|3\.1/);
    // The owner keeps everything.
    assert.deepEqual((await store.snapshot()).memories.find(({ id }) => id === memory.id).place.point, point);
  } finally { store.close(); }
});

test('opening a shared zone only asks for its name, and nothing is added about who asks', async (t) => {
  const asked = provider(t, [feature(3.15, 42.36, { type: 'city', name: 'Llançà', extent: [3.07, 42.4, 3.18, 42.34] })]);
  const shared = publicPlace(place, 'region');
  assert.deepEqual(await findZone(shared.region, AbortSignal.timeout(1000)), [3.07, 42.34, 3.18, 42.4]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url.origin, 'https://photon.komoot.io');
  assert.equal(asked[0].url.searchParams.get('q'), 'Llançà, Alt Empordà');
  assert.deepEqual([...new Set(asked[0].url.searchParams.keys())], ['q', 'limit', 'lang', 'layer']);
  assert.doesNotMatch(decodeURIComponent(asked[0].url.href), /42\.\d|3\.1|Terrassa/);
  assert.equal(asked[0].options.credentials, 'omit');
  // Known answers are not asked for again.
  await findZone(shared.region, AbortSignal.timeout(1000));
  assert.equal(asked.length, 1);
});

test('a zone nobody knows is not swapped for another place', async (t) => {
  provider(t, [feature(1, 41, { type: 'city', name: 'Un altre poble' })]);
  assert.equal(await findZone('Zona inventada', AbortSignal.timeout(1000)), undefined);
});

test('the search only sends the view to the nearest tenth of a degree, and leaves bus stops out', async (t) => {
  const asked = provider(t, [
    feature(3.15, 42.36, { type: 'house', name: 'Parada', osm_value: 'bus_stop' }),
    feature(0.81, 41.21, { type: 'county', name: 'Priorat', city: undefined, county: undefined, state: 'Catalunya', country: 'España', osm_id: 2 }),
  ]);
  const found = await searchPlaces(' Priorat ', point, AbortSignal.timeout(1000));
  assert.deepEqual([asked[0].url.searchParams.get('lat'), asked[0].url.searchParams.get('lon')], ['42.4', '3.2']);
  assert.deepEqual(found.map(({ title, detail, exact, region, broad }) => ({ title, detail, exact, region, broad })),
    [{ title: 'Priorat', detail: 'Catalunya, Espanya', exact: '', region: 'Priorat', broad: true }]);
});

test('a provider that fails is an error to show, never an empty answer', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }));
  await assert.rejects(nameOf({ lat: 1, lon: 1 }, AbortSignal.timeout(1000)));
});

test('a far venue does not name the point, and the zone is never smaller than the town', () => {
  const camp = feature(3.1544, 42.37178, { type: 'house', name: 'Càmping', locality: 'Setcases' });
  const street = feature(3.1532, 42.3736, { type: 'street', name: 'Carrer del Mar' });
  assert.deepEqual(propose(point, [camp, street]), { exact: 'Carrer del Mar', region: 'Llançà, Alt Empordà' });
  assert.deepEqual(propose(point, [camp]), { exact: '', region: 'Llançà, Alt Empordà' });
  assert.deepEqual(propose(point, []), { exact: '', region: '' });
  assert.equal(propose(point, [feature(3.15304, 42.37371, { type: 'house', name: 'Bar', city: 'Barcelona', county: 'Barcelonès' })]).region, 'Barcelona');
});

test('the name of a point is asked for to some 10 m, and still chosen from the exact point', async (t) => {
  const asked = provider(t, [feature(3.15312, 42.37378, { type: 'house', name: 'Del costat' }), feature(3.15304, 42.37372, { type: 'house', name: 'El bar' })]);
  assert.equal((await nameOf(point, AbortSignal.timeout(1000))).exact, 'El bar');
  assert.deepEqual([asked[0].url.searchParams.get('lat'), asked[0].url.searchParams.get('lon')], ['42.3737', '3.1530']);
  assert.doesNotMatch(asked[0].url.href, /42\.37371|3\.15304/);
});

test('tiny camera noise is the same point', () => {
  assert.ok(samePoint(point, { lat: 42.37372, lon: 3.15303 }));
  assert.ok(!samePoint(point, { lat: 42.374, lon: 3.15304 }));
  assert.ok(exampleBottles.some(({ bottle }) => bottle.id === memory.bottleId));
});
