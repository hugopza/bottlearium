import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { place, baysFor } from '../src/cellar3d/placement.js'
import { parts } from '../src/cellar3d/bottle.js'
import { SHAPES } from '../src/cellar3d/shapes.js'
import { route, along, inside } from '../src/cellar3d/nav.js'
import { look } from '../src/cellar3d/look.js'
import { categories } from '../src/model.ts'
const { sockets } = JSON.parse(readFileSync(new URL('../public/cellar/layout.json', import.meta.url)))
const mk = n => Array.from({ length: n }, (_, i) => ({ id: 'b' + i, rack: i % 3 ? 'wine' : 'spirit' }))
const uniq = (items, s) => new Set(items.map(it => `${it.rack}:${s[it.id].bay}:${s[it.id].i}`)).size
test('every category of the app has its own look', () => {
  const other = look({ id: 'a', name: 'A', category: 'other' })
  for (const category of Object.keys(categories)) { const l = look({ id: 'a', name: 'A', category }); assert.ok(SHAPES[l.shape], category); if (category !== 'other') assert.notDeepEqual(l, other, category) }
})
test('every bottle gets its own socket at 12, 48, 150 and 600', () => {
  for (const n of [12, 48, 150, 600]) { const it = mk(n), s = place(it, sockets); assert.equal(Object.keys(s).length, n); assert.equal(uniq(it, s), n) }
})
test('a small collection stays together in one bay at eye level', () => {
  const s = Object.values(place(mk(12), sockets)); assert.equal(new Set(s.map(x => x.bay)).size, 1); assert.equal(baysFor(s), 2)
})
test('growing, removing and adding keeps everyone else in place', () => {
  const it = mk(60), s = place(it.slice(0, 9), sockets), all = place(it, sockets, s); for (const b of it.slice(0, 9)) assert.deepEqual(all[b.id], s[b.id])
  const less = it.filter((_, i) => i !== 7), s2 = place(less, sockets, all); for (const b of less) assert.deepEqual(s2[b.id], all[b.id])
  assert.deepEqual(place([...less, { id: 'new', rack: 'wine' }], sockets, s2).new, all.b7)
})
test('a duplicated or broken stored slot is repaired without losing a bottle', () => {
  const it = mk(4), s = place(it, sockets, { b1: { bay: 0, i: 3 }, b2: { bay: 0, i: 3 }, b3: { bay: -1, i: 'x' } })
  assert.equal(uniq(it, s), 4); assert.deepEqual(s.b1, { bay: 0, i: 3 })
})
test('bottle parts are finite and face outwards', () => {
  for (const k in SHAPES) for (const category of ['gin', 'red']) for (const g of Object.values(parts(look({ name: 'a', shape: k, category })))) {
    const p = g.attributes.position, n = g.attributes.normal; let out = 0
    for (let i = 0; i < p.count; i++) { assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + n.getX(i))); if (p.getX(i) * n.getX(i) + p.getZ(i) * n.getZ(i) < -1e-6) out++ }
    assert.ok(out < p.count * .05, k + ' inverted normals ' + out)
  }
})

test('no walk ever leaves the safe floor, whatever is tapped', () => {
  let r = 1; const rnd = (a, b) => { r = r * 16807 % 2147483647; return a + (b - a) * r / 2147483647 }
  for (const L of [4, 6, 12]) for (let i = 0; i < 3000; i++) {
    const path = route({ x: rnd(-3, 3), y: rnd(-3, L + 5) }, { x: rnd(-3, 3), y: rnd(-3, L + 5) }, L)
    for (let t = 0; t <= 1; t += .02) { const p = along(path, t); assert.ok(inside(p, L), JSON.stringify([L, path, p])) }
  }
})

test('the label behind sits on the opposite side, readable, and never meets the one in front', () => {
  const real = { blob: new Blob(['x']), bottom: .2, top: .5, width: 1 }
  for (const shape in SHAPES) for (const width of [.4, 1]) {
    const l = look({ name: 'a', shape, category: 'red', appearance: { label: real, backLabel: { ...real, width } } }), P = parts(l, 48, true), angles = g => Array.from({ length: g.attributes.position.count }, (_, i) => Math.atan2(g.attributes.position.getX(i), g.attributes.position.getZ(i)))
    const front = Math.max(...angles(P.label).map(Math.abs)), back = Math.min(...angles(P.back).map(Math.abs)); assert.ok(back - front > .2, `${shape} ${back - front}`)
    const { position: p, normal: n, uv } = P.back.attributes, left = Array.from({ length: p.count }, (_, i) => i).filter(i => uv.getX(i) === 0)
    for (const i of left) assert.ok(p.getX(i) > 0)                     // seen from behind, the left of the picture is on the left
    for (let i = 0; i < p.count; i++) assert.ok(p.getX(i) * n.getX(i) + p.getZ(i) * n.getZ(i) > 0)
  }
})
test('no label behind unless a real one was read', () => {
  const real = { blob: new Blob(['x']), bottom: .2, top: .5, width: .8 }
  for (const b of [{}, { appearance: {} }, { appearance: { label: real } }, { appearance: { backLabel: { ...real, blob: undefined } } }, { appearance: { backLabel: { ...real, top: .1 } } }, { example: true, appearance: { backLabel: real } }]) { const l = look({ name: 'a', category: 'red', ...b }); assert.equal(l.back, undefined); assert.equal(parts(l, 16, true).back, undefined) }
  const l = look({ name: 'a', category: 'red', appearance: { backLabel: real } }); assert.equal(l.image, undefined); assert.ok(parts(l, 16, true).back && !parts(l, 16).back)
})
