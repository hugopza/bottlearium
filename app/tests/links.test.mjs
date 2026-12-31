import assert from 'node:assert/strict';
import test from 'node:test';
import { forgetLinks, linksOf } from '../src/social/links.ts';

function storage() {
  const kept = new Map();
  return {
    get length() { return kept.size; }, key: (index) => [...kept.keys()][index] ?? null,
    getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: (key) => { kept.delete(key); },
  };
}
const link = (url, until) => ({ url, until });

test('an address is reused on opening again, until it is about to expire', () => {
  const kept = storage();
  let time = 1000;
  const open = (person = 'ada') => linksOf(person, kept, () => true, () => time);
  open().add([['x/1', link('one', 2000)], ['y/2', link('two', 3000)]]);
  assert.deepEqual([open().get('x/1'), open().get('y/2'), open('ben').get('x/1')], ['one', 'two', undefined]);
  const before = open();
  time = 2000;
  assert.deepEqual([before.get('x/1'), open().get('x/1'), open().get('y/2')], [undefined, undefined, 'two']);
  // The expired ones do not pile up.
  open().add([['z/3', link('three', 4000)]]);
  assert.doesNotMatch(kept.getItem('bottlearium-links-ada'), /one/);
});

test('two tabs do not lose what the other added, and what cannot be read counts as nothing', () => {
  const kept = storage(), a = linksOf('ada', kept), b = linksOf('ada', kept), later = Date.now() + 1e6;
  a.add([['x/1', link('one', later)]]);
  b.add([['x/2', link('two', later)]]);
  assert.deepEqual(['x/1', 'x/2'].map((path) => linksOf('ada', kept).get(path)), ['one', 'two']);
  kept.setItem('bottlearium-links-ada', 'broken');
  assert.equal(linksOf('ada', kept).get('x/1'), undefined);
});

test('blocking somebody drops the addresses of their photos, and leaving drops them all', () => {
  const kept = storage(), later = Date.now() + 1e6;
  let here = true;
  const links = linksOf('ada', kept, () => here);
  links.add([['ben/1', link('one', later)], ['eva/2', link('two', later)]]);
  links.forget('ben');
  for (const its of [links, linksOf('ada', kept)]) assert.deepEqual([its.get('ben/1'), its.get('eva/2')], [undefined, 'two']);
  kept.setItem('other', '1');
  linksOf('ben', kept).add([['eva/2', link('two', later)]]);
  forgetLinks('ada', kept);
  assert.deepEqual([linksOf('ada', kept).get('eva/2'), linksOf('ben', kept).get('eva/2')], ['two', undefined]);
  forgetLinks(null, kept);
  // An answer that arrives after leaving is not kept either.
  here = false;
  links.add([['eva/3', link('three', later)]]);
  assert.deepEqual([kept.length, kept.getItem('other')], [1, '1']);
});
