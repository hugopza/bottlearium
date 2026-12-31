import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDraft, openDraft } from '../src/drafts.ts';

test('a form left halfway goes on where it was, until it is saved or discarded', () => {
  const first = openDraft('new-record|a');
  first.title = 'Dinar';
  assert.equal(openDraft('new-record|a').title, 'Dinar');
  closeDraft('new-record|a');
  first.title = 'Too late'; // A photo or a reading that ends after saving.
  assert.deepEqual(openDraft('new-record|a'), {});
});

test('drafts are not mixed between bottles, nor between new and saved', () => {
  openDraft('new-record|b').title = 'Nou';
  for (const key of ['new-record|c', 'record|b', 'bottle|b', 'scan']) assert.deepEqual(openDraft(key), {}, key);
  closeDraft('record|b');
  assert.equal(openDraft('new-record|b').title, 'Nou');
});

test('a draft of something that has changed since does not come back', () => {
  openDraft('record|d', 'one').title = 'Vell';
  assert.deepEqual(openDraft('record|d', 'two'), {});
  assert.deepEqual(openDraft('record|d', 'one'), {});
});
