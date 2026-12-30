import assert from 'node:assert/strict';
import test from 'node:test';
import { projectMemory, publishableLocation } from '../src/model.ts';
import { saveMemoryAndPublication } from '../src/storage.ts';

const place = { region: ' Priorat ', exact: ' Pati interior ' };
const memory = { id: 'memory-test', bottleId: 'bottle-test', title: '', comment: 'Text', date: '2025-05-01', photos: [], place };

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
