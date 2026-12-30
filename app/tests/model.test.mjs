import assert from 'node:assert/strict';
import test from 'node:test';
import { bottleMatch, projectMemory, publishableLocation } from '../src/model.ts';
import { matchingBottles, saveMemoryAndPublication } from '../src/storage.ts';
import { exampleBottles } from '../src/examples.ts';

const place = { region: ' Priorat ', exact: ' Pati interior ' };
const memory = { id: 'memory-test', bottleId: 'bottle-test', title: '', comment: 'Text', date: '2025-05-01', photos: [], place };

const bottle = {
  bottle: { id: 'bottle-test' },
  product: { name: 'Gran Reserva', producer: 'Celler de l’Àvia' },
  edition: { name: 'Edició 1', vintage: '2024' },
  variant: { volume: 750 },
};

test('identical bottles match regardless of case, accents, punctuation and spaces', () => {
  assert.equal(bottleMatch(bottle, structuredClone(bottle)), 'exact');
  assert.equal(bottleMatch(bottle, {
    ...bottle,
    product: { name: ' GRAN-RESERVA ', producer: 'Celler de l Avia' },
    edition: { name: 'edicio.1', vintage: '2024' },
  }), 'exact');
});

test('only conflicting known categories or alcohol strengths downgrade an exact match', () => {
  for (const [part, field, first, second] of [['product', 'category', 'red', 'white'], ['variant', 'abv', 0, 12.5]]) {
    const a = { ...bottle, [part]: { ...bottle[part], [field]: first } };
    const b = { ...bottle, [part]: { ...bottle[part], [field]: second } };
    assert.equal(bottleMatch(a, b), 'possible');
    assert.equal(bottleMatch(a, a), 'exact');
    assert.equal(bottleMatch(a, bottle), 'exact');
    assert.equal(bottleMatch(bottle, a), 'exact');
  }
});

test('different vintages do not match, even with other missing fields', () => {
  assert.equal(bottleMatch(bottle, { ...bottle, edition: { vintage: '2023' } }), undefined);
});

test('a discriminating field blank on only one bottle requires a choice', () => {
  for (const [part, field] of [['product', 'producer'], ['edition', 'name'], ['edition', 'vintage'], ['variant', 'volume']]) {
    const incomplete = { ...bottle, [part]: { ...bottle[part], [field]: undefined } };
    assert.equal(bottleMatch(bottle, incomplete), 'possible');
    assert.equal(bottleMatch(incomplete, bottle), 'possible');
    assert.equal(bottleMatch(incomplete, incomplete), 'exact');
  }
});

test('fictional examples are excluded from matching', () => {
  const [example] = exampleBottles;
  assert.deepEqual(matchingBottles({ ...example, bottle: { id: 'draft' } }, exampleBottles), {
    exact: undefined, possible: [],
  });
});

test('precision never substitutes exact text for an absent region', () => {
  assert.equal(publishableLocation(place, 'none'), undefined);
  assert.equal(publishableLocation(place, 'region'), 'Priorat');
  assert.equal(publishableLocation(place, 'exact'), 'Pati interior, Priorat');
  assert.equal(publishableLocation({ ...place, region: '' }, 'region'), undefined);
  assert.equal(publishableLocation({ region: '', exact: '' }, 'exact'), undefined);
});

test('the projection only contains opted-in data', () => {
  const projection = projectMemory(memory, 'region');
  assert.equal(projection.title, '');
  assert.equal(projection.location, 'Priorat');
  assert.equal('place' in projection, false);
  assert.doesNotMatch(JSON.stringify(projection), /Pati interior/);
});

test('a publication failure leaves the memory saved', async () => {
  const calls = [];
  const sharing = { audience: 'followers', precision: 'none' };
  const succeeded = await saveMemoryAndPublication({
    async saveMemory(saved, options, token) { calls.push(['saved', saved.id, options, token]); },
    async finishPublication() {
      assert.deepEqual(calls, [['saved', memory.id, sharing, 'token']]);
      throw new Error('Simulated publication failure');
    },
  }, memory, sharing, 'token');
  assert.equal(succeeded, false);
});

test('saving failure stops publication', async () => {
  let published = false;
  await assert.rejects(saveMemoryAndPublication({
    async saveMemory() { throw new Error('Simulated storage failure'); },
    async finishPublication() { published = true; },
  }, memory, null, 'token'));
  assert.equal(published, false);
});

test('a bottle with a similar label is offered, never across vintages or volumes', () => {
  const owned = { ...bottle, bottle: { id: 'owned' } };
  const draft = { ...bottle, bottle: { id: 'draft' }, product: { name: 'Gran Reserv', producer: undefined } };
  assert.deepEqual(matchingBottles(draft, [owned]).possible, []);
  assert.deepEqual(matchingBottles(draft, [owned], ['owned']), { exact: undefined, possible: [owned] });
  for (const change of [{ edition: { vintage: '2023' } }, { variant: { volume: 1500 } }]) {
    assert.deepEqual(matchingBottles({ ...draft, ...change }, [owned], ['owned']).possible, []);
  }
});
