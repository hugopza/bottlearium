import assert from 'node:assert/strict';
import test from 'node:test';
import { HandleTakenError } from '../../app/src/social/errors.ts';
import { createSession } from '../../app/src/social/session.ts';
import { ServerError } from '../../app/src/social/supabase.ts';

function setUp({ signedIn = false, person, hasServer = true, returning = signedIn, failed = false, code = false, ...fakes } = {}) {
  const calls = [];
  let listener;
  const account = {
    signedIn: async () => signedIn ? person?.id ?? 'new' : null, profile: async () => person,
    onSignedIn(value) { listener = value; return () => {}; },
    sendCode: async (email) => { calls.push(['sendCode', email]); },
    enterCode: async (email, code) => { calls.push(['enterCode', email, code]); signedIn = true; },
    withGoogle: async () => {}, handleFree: async (handle) => handle !== 'taken',
    createProfile: async (name, handle) => (person = { id: 'a', name, handle }),
    signOut: async () => { signedIn = false; }, deleteAccount: async () => { calls.push(['delete']); },
    ...fakes,
  };
  account.as = (id) => { calls.push(['as', id]); return account; };
  const session = createSession({
    hasServer, mayBeSignedIn: () => returning, redirectFailed: () => failed, codeRefused: () => { const refused = code; code = false; return refused; },
    openAccount: async () => { calls.push(['open']); return account; },
    storedPerson: () => signedIn ? person?.id ?? 'new' : null,
  });
  return { session, calls, elsewhere: (value) => { signedIn = Boolean(value); if (value) person = value; listener(value?.id ?? null); }, become: (value) => { person = value; } };
}
const failing = (...args) => async () => { throw new ServerError(...args); };
const ada = { id: 'a', name: 'Ada', handle: 'ada' };

test('without a server, or without anybody signed in, the client is not even loaded', async () => {
  for (const [options, status] of [[{ hasServer: false }, 'local'], [{}, 'signedOut']]) {
    const { session, calls } = setUp(options);
    await session.start();
    assert.equal(session.getState().status, status);
    assert.deepEqual(calls, []);
  }
});

test('the same steps let in a known person and sign up a new one', async () => {
  const known = setUp({ person: ada });
  await known.session.start();
  await known.session.sendCode(' ada@site.test ');
  await known.session.enterCode('ada@site.test', '123 456');
  assert.deepEqual(known.session.getState(), { status: 'signedIn', person: ada });
  assert.deepEqual(known.calls.filter(([name]) => name.startsWith('enter') || name.startsWith('send')),
    [['sendCode', 'ada@site.test'], ['enterCode', 'ada@site.test', '123456']]);

  const { session } = setUp();
  await session.enterCode('new@site.test', '123456');
  assert.deepEqual(session.getState(), { status: 'newProfile' });
  assert.deepEqual([await session.checkHandle('a b'), await session.checkHandle('taken'), await session.checkHandle('@Free')], ['invalid', 'taken', 'free']);
  await assert.rejects(session.createProfile(' ', 'free'), { problem: 'badName' });
  await assert.rejects(session.createProfile('New', 'x'), { problem: 'badHandle' });
  await session.createProfile('New', 'free');
  assert.equal(session.getState().status, 'signedIn');
});

test('every failure has a type', async () => {
  const send = (...args) => setUp({ sendCode: failing(...args) }).session.sendCode('a@site.test');
  await assert.rejects(send('', 'over_email_send_rate_limit', 429), { problem: 'tooManyAttempts' });
  await assert.rejects(send('', undefined, 429), { problem: 'tooManyAttempts' });
  await assert.rejects(send('', 'email_address_not_authorized', 400), { problem: 'emailNotAllowed' });
  await assert.rejects(send('Failed to fetch', undefined, 0), { problem: 'offline' });
  await assert.rejects(send('odd', 'odd', 400), { problem: 'unknown' });
  await assert.rejects(setUp().session.sendCode('nope'), { problem: 'badEmail' });
  await assert.rejects(setUp().session.enterCode('a@site.test', '12'), { problem: 'badCode' });
  await assert.rejects(setUp({ enterCode: failing('', 'otp_expired', 403) }).session.enterCode('a@site.test', '123456'), { problem: 'badCode' });
  await assert.rejects(setUp({ withGoogle: failing('', 'provider_disabled', 400) }).session.withGoogle(), { problem: 'googleFailed' });
  await assert.rejects(setUp({ createProfile: async () => { throw new HandleTakenError(); } }).session.createProfile('A', 'abc'), { problem: 'handleTaken' });
  const { session } = setUp({ returning: true, failed: true });
  await session.start();
  assert.deepEqual(session.getState(), { status: 'signedOut', problem: 'googleFailed' });
});

test('a code of Google that is not accepted says so and leaves the address clean; a good one, or without a connection, does not', async () => {
  const refused = setUp({ returning: true, code: true });
  await refused.session.start();
  assert.deepEqual(refused.session.getState(), { status: 'signedOut', problem: 'googleFailed' });
  await refused.session.start();
  assert.deepEqual(refused.session.getState(), { status: 'signedOut' });
  const known = setUp({ signedIn: true, person: ada, code: true });
  await known.session.start();
  assert.equal(known.session.getState().status, 'signedIn');
  const offline = setUp({ signedIn: true, person: ada, code: true, profile: async () => { throw new TypeError('Failed to fetch'); } });
  await offline.session.start();
  assert.equal(offline.session.getState().status, 'offline');
});

test('an account that was already deleted counts as deleted', async () => {
  const { session } = setUp({ signedIn: true, person: ada, deleteAccount: failing('no_profile', 'P0001', 400) });
  await session.start();
  let confirmed = false;
  await session.deleteAccount('a', () => { confirmed = true; });
  assert.deepEqual([confirmed, session.getState().status], [true, 'signedOut']);
});

test('being offline is not being signed out', async () => {
  let online = false;
  const { session } = setUp({ signedIn: true, person: ada, profile: async () => { if (!online) throw new TypeError('Failed to fetch'); return ada; } });
  await session.start();
  assert.deepEqual([session.getState().status, session.person()], ['offline', 'a']);
  online = true;
  await session.start();
  assert.equal(session.getState().status, 'signedIn');
  online = false;
  await session.start();
  assert.deepEqual([session.getState().status, session.person()], ['offline', 'a']);
  await session.signOut();
  assert.equal(session.person(), null);
});

test('signing out or in from another tab is noticed', async () => {
  const { session, elsewhere } = setUp({ signedIn: true, person: ada });
  await session.start();
  const changed = () => new Promise((resolve) => { const stop = session.subscribe(() => { stop(); resolve(session.getState().status); }); });
  let next = changed();
  elsewhere(null);
  assert.equal(await next, 'signedOut');
  next = changed();
  elsewhere(ada);
  assert.equal(await next, 'signedIn');
  next = changed();
  elsewhere({ id: 'b', name: 'Ben', handle: 'ben' });
  await next;
  assert.equal(session.getState().person.id, 'b');
});

test('each person has a collection of their own, and the one without anybody is opened when nobody is signed in', async () => {
  const { session, calls, become } = setUp({ person: ada });
  assert.equal(session.person(), null);
  await assert.rejects(session.social(), { problem: 'unknown' });
  await session.enterCode('a@site.test', '123456');
  assert.equal(session.person(), 'a');
  await session.signOut();
  assert.equal(session.person(), null);
  become({ id: 'b', name: 'Ben', handle: 'ben' });
  await session.enterCode('b@site.test', '123456');
  assert.equal(session.person(), 'b');
  // A base still open from before asks for its own person, and the server refuses.
  calls.length = 0;
  await session.sync({ person: 'a', sync: async () => 'synced' });
  assert.deepEqual(calls.filter(([name]) => name === 'as'), [['as', 'a']]);
  await session.deleteAccount('b');
  assert.deepEqual([session.getState().status, session.person()], ['signedOut', null]);
});

test('when the server finds somebody else, the state catches up and nothing is repeated', async () => {
  const { session, become } = setUp({ signedIn: true, person: ada, deleteAccount: failing('other_person', 'P0001', 400) });
  await session.start();
  become({ id: 'b', name: 'Ben', handle: 'ben' });
  await assert.rejects(session.sync({ person: 'a', sync: failing('other_person', 'P0001', 400) }), { problem: 'otherPerson' });
  assert.deepEqual([session.getState().person.id, session.person()], ['b', 'b']);
  become(ada);
  await assert.rejects(session.deleteAccount('b'), { problem: 'otherPerson' });
  assert.equal(session.getState().person.id, 'a');
});

test('deleting refuses anybody but the person expected, without asking the server', async () => {
  const ben = { id: 'b', name: 'Ben', handle: 'ben' };
  for (const now of [{ signedIn: true, person: ben }, { signedIn: true }, { returning: true }]) {
    const { session, calls } = setUp(now);
    await session.start();
    calls.length = 0;
    let confirmed = false;
    await assert.rejects(session.deleteAccount('a', () => { confirmed = true; }), { problem: 'otherPerson' });
    assert.deepEqual([confirmed, calls, session.isGone('a')], [false, [], false]);
  }
});
