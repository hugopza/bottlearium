import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { contactOf, legalPage, legalPages, licences } from '../scripts/pages.mjs';

const app = new URL('../', import.meta.url);
/** Builds as Vercel does, with these variables. */
async function build(t, variables) {
  const folder = await mkdtemp(join(tmpdir(), 'bottlearium-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const output = await new Promise((resolve, reject) => execFile(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', folder], {
    cwd: app, env: { ...process.env, VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'public', VITE_CONTACT_NAME: '', VITE_CONTACT_EMAIL: '', ...variables },
  }, (error, stdout, stderr) => error ? reject(error) : resolve(stdout + stderr)));
  const account = (await readdir(join(folder, 'assets'))).find((name) => /^Account-.*\.js$/.test(name));
  return { output, files: await readdir(folder), read: (name) => readFile(join(folder, name), 'utf8'), account: await readFile(join(folder, 'assets', account), 'utf8') };
}

test('a contact needs a name and an address that makes sense', () => {
  assert.deepEqual(contactOf({ VITE_CONTACT_NAME: ' Prova ', VITE_CONTACT_EMAIL: ' prova@example.org ' }), { name: 'Prova', email: 'prova@example.org' });
  for (const given of [{}, { VITE_CONTACT_NAME: 'Prova' }, { VITE_CONTACT_EMAIL: 'prova@example.org' }, { VITE_CONTACT_NAME: ' ', VITE_CONTACT_EMAIL: 'prova@example.org' },
    { VITE_CONTACT_NAME: 'Prova', VITE_CONTACT_EMAIL: 'prova' }, { VITE_CONTACT_NAME: 'Prova', VITE_CONTACT_EMAIL: 'a b@example.org' }]) assert.equal(contactOf(given), undefined);
});

test('the legal pages say who is responsible, and nothing in them can run', () => {
  for (const page of legalPages) {
    const html = legalPage(page, { name: 'Prova & <b>Co</b> $&', email: 'prova@example.org' });
    assert.match(html, /Prova &#38; &#60;b&#62;Co&#60;\/b&#62; \$&#38;/);
    assert.match(html, /href="mailto:prova@example\.org"/);
    assert.doesNotMatch(html, /\{\{|<script|style=| on\w+=/);
    // Each leads to the other and to the app.
    assert.match(html, new RegExp(`href="/${legalPages.find((other) => other !== page)}"`));
    assert.match(html, /href="\/"/);
  }
});

test('with a contact, the pages are published and the entry leads to them', async (t) => {
  const { files, read, account, output } = await build(t, { VITE_CONTACT_NAME: 'Prova Inventada', VITE_CONTACT_EMAIL: 'prova@example.org' });
  for (const page of legalPages) { assert.ok(files.includes(`${page}.html`)); assert.match(await read(`${page}.html`), /Prova Inventada/); }
  for (const text of ['/privacitat', '/condicions', 'majors de 18 anys', 'Tinc 18 anys']) assert.ok(account.includes(text), text);
  assert.doesNotMatch(output, /NOT READY/);
});

test('without it, or with half of it, neither is there, and the rest is built with a warning', async (t) => {
  const { files, account, output } = await build(t, { VITE_CONTACT_NAME: 'Prova Inventada' });
  assert.ok(files.includes('index.html') && files.includes('llicencies.txt'));
  for (const page of legalPages) assert.ok(!files.includes(`${page}.html`));
  for (const text of ['/privacitat', '/condicions', '18 anys']) assert.ok(!account.includes(text), text);
  assert.match(output, /NOT READY FOR THE PUBLIC/);
});

test('the licences have the text of everything the app is made of', () => {
  const text = licences();
  for (const part of ['react 19', 'react-dom 19', 'three 0', 'maplibre-gl 6', '@supabase/supabase-js 2', 'zustand', 'Copyright (c) Microsoft Corporation', 'Daniel Gatis', 'TERMS AND CONDITIONS FOR USE']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /\{\{/);
});

test('only the entry and the legal pages are for search engines, with what they need', async () => {
  const rules = (await readFile(new URL('public/robots.txt', app), 'utf8')).split(/\r?\n/).flatMap((line) => line.match(/^(Allow|Disallow): (.+)$/)?.slice(1, 3) ? [line.split(': ')] : []);
  /** The longest rule that fits wins. */
  const open = (path) => rules.filter(([, rule]) => rule.endsWith('$') ? path === rule.slice(0, -1) : path.startsWith(rule))
    .sort(([, a], [, b]) => b.length - a.length)[0][0] === 'Allow';
  for (const path of ['/', '/privacitat', '/condicions', '/og.png', '/logo.svg', '/legal.css', '/assets/index.js']) assert.ok(open(path), path);
  for (const path of ['/?code=1', '/llicencies.txt', '/models/det.onnx', '/examples/deck.webp', '/privacitat/x']) assert.ok(!open(path), path);
});
