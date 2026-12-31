import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isLabel } from '../src/cellar3d/labels.js';
import { displayDate } from '../src/model.ts';
import { byMonth, monthName } from '../src/social/format.ts';

test('the site is served with its protections, and only reaches the servers it needs', async () => {
  const { headers: [{ source, headers }] } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const sent = Object.fromEntries(headers.map(({ key, value }) => [key, value]));
  assert.equal(source, '/(.*)');
  assert.equal(sent['X-Content-Type-Options'], 'nosniff');
  assert.equal(sent['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(sent['Permissions-Policy'], 'camera=(self), geolocation=(self), microphone=()');
  assert.equal(sent['Referrer-Policy'], 'strict-origin-when-cross-origin');

  const policy = Object.fromEntries(sent['Content-Security-Policy'].split('; ').map((rule) => { const [name, ...values] = rule.split(' '); return [name, values]; }));
  assert.deepEqual(policy['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
  for (const name of ['object-src', 'base-uri', 'frame-ancestors']) assert.deepEqual(policy[name], ["'none'"]);
  assert.doesNotMatch(sent['Content-Security-Policy'], /\*|http:|'unsafe-eval'/);
  const hosts = (name) => policy[name].filter((value) => value.startsWith('https:'));
  const project = hosts('img-src');
  assert.equal(project.length, 1);
  assert.match(project[0], /^https:\/\/[a-z]{20}\.supabase\.co$/);
  assert.deepEqual(hosts('connect-src'), ['https://tiles.openfreemap.org', 'https://photon.komoot.io', ...project]);
});

test('an impossible date never stops the page', () => {
  for (const date of ['infinity', '12026-01-01', '', 'x']) {
    assert.equal(displayDate(date), date);
    assert.equal(typeof monthName(byMonth([{ date }])[0][0].date), 'string');
  }
  assert.equal(displayDate('2026-01-01'), '1 de gener del 2026');
});

/** The start of a JPEG of that size. */
const jpeg = (width, height) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);

test('a label is only opened if it is a picture of a sensible size', () => {
  const opens = (bytes) => isLabel(new DataView(new Uint8Array(bytes).buffer));
  const text = (value) => new TextEncoder().encode(value);
  assert.equal(opens(jpeg(640, 480)), true);
  for (const bytes of [jpeg(8000, 8000), jpeg(640, 60000), text('GIF89a'), text('<svg/>'), [0xff, 0xd8], [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0], []]) assert.equal(opens(bytes), false);
});
