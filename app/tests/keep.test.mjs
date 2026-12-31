import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { keepSynced } from '../src/social/keep.ts';

const page = globalThis.document = new EventTarget();
globalThis.window = new EventTarget();
mock.timers.enable({ apis: ['setTimeout'] });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setUp() {
  let time = 0, pending = 0, listener, status = 'signedIn';
  const did = { reads: 0, sent: 0, tidied: 0, started: 0 };
  let fails = false;
  const base = { pending: async () => pending, onChange(value) { listener = value; return () => { listener = undefined; }; } };
  const session = {
    async sync() { did.reads += 1; if (fails) throw new Error('offline'); pending = 0; return { changed: false, failed: [] }; },
    tidy: async () => { did.tidied += 1; }, getState: () => ({ status }), start: async () => { did.started += 1; },
  };
  const sync = keepSynced(base, session, () => { did.sent += 1; }, () => time);
  return {
    sync, did,
    pass(seconds) { time += seconds * 1000; },
    change() { pending += 1; listener(); },
    note() { pending += 1; },
    fail(value) { fails = value; }, become(value) { status = value; },
    async back() { page.dispatchEvent(new Event('visibilitychange')); mock.timers.tick(700); for (let i = 0; i < 5; i += 1) await settle(); },
    async wait() { mock.timers.tick(700); for (let i = 0; i < 5; i += 1) await settle(); },
  };
}

test('coming back to the app reads the collection at most once a minute', async () => {
  const it = setUp();
  assert.equal(await it.sync.fresh(), true);
  await it.back(); await it.back();
  assert.equal(it.did.reads, 1);
  it.pass(59); await it.back();
  assert.equal(it.did.reads, 1);
  it.pass(1); await it.back();
  assert.equal(it.did.reads, 2);
  assert.equal(it.did.tidied, 1);
  it.sync.stop();
});

test('what changed here goes up at once, also if coming back gets in between', async () => {
  const it = setUp();
  await it.sync.fresh();
  it.change();
  await it.back();
  assert.deepEqual([it.did.reads, it.did.sent], [2, 1]);
  it.change();
  await it.wait();
  assert.equal(it.did.reads, 3);
  // Noted by another tab.
  it.note();
  assert.equal(await it.sync.fresh(), true);
  assert.equal(it.did.reads, 4);
  it.sync.stop();
});

test('one that failed is tried again without waiting', async () => {
  const it = setUp();
  it.fail(true);
  assert.equal(await it.sync.fresh(), false);
  assert.equal(it.did.tidied, 0);
  it.fail(false);
  await it.back();
  assert.deepEqual([it.did.reads, it.did.tidied], [2, 1]);
  it.become('offline');
  await it.back();
  assert.deepEqual([it.did.reads, it.did.started], [2, 1]);
  it.sync.stop();
});
