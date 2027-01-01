import assert from 'node:assert/strict';
import test from 'node:test';
import { openLabel } from '../src/cellar3d/labels.js';

// The start of a small JPEG: its frame header, with the size.
const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 64, 0, 64, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])]);
test('a label that the phone refuses at first is opened a moment later; one that is not a label is never tried', async () => {
  let calls = 0;
  globalThis.createImageBitmap = async () => { if (++calls < 3) throw new Error('no memory'); return 'picture'; };
  try {
    assert.equal(await openLabel(jpeg), 'picture');
    assert.equal(calls, 3);
    await assert.rejects(openLabel(new Blob(['x'])));
    assert.equal(calls, 3);
    globalThis.createImageBitmap = async () => { calls++; throw new Error('broken'); };
    await assert.rejects(openLabel(jpeg), /broken/);
    assert.equal(calls, 6);
  } finally { delete globalThis.createImageBitmap; }
});
