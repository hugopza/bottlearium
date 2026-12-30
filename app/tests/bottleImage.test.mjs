import assert from 'node:assert/strict'
import test from 'node:test'
import { look } from '../src/cellar3d/look.js'
import { parts } from '../src/cellar3d/bottle.js'
import { frame, keyOf, outline } from '../src/cellar3d/portraits.js'
import { outlineTable } from '../src/cellar3d/portrait.js'
import { SHAPES, radiusAt } from '../src/cellar3d/shapes.js'

const categories = ['red', 'white', 'sparkling', 'whisky', 'rum', 'gin', 'tequila', 'vodka', 'brandy', 'beer', 'other', undefined, 'toString']
const profile = [[0, .1], [.013, .11], [.62, .11], [.66, .105], [.69, .09], [.73, .055], [.76, .045], [.86, .043], [.93, .043], [.97, .045], [.99, .035], [1, .02]]
const label = { id: 'l1', blob: new Blob(['x']), bottom: .2, top: .5, width: .9 }
const bottle = appearance => ({ id: '', name: 'Synthetic', category: 'red', appearance })
const close = (a, b, by = 1e-3) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`)

test('every category reserves its place, with the real relative heights', () => {
  for (const category of categories) {
    const b = { id: '', name: 'Synthetic', category }, o = outline(b), { top, bottom } = frame(look(b).f)
    assert.ok(o.ratio > 0 && o.ratio < 1 && o.height > .5 && o.height <= 1, category)
    assert.doesNotMatch(JSON.stringify(o), /NaN|undefined|null/)
    close(o.height / (top - bottom), outline(bottle()).height / (h => h.top - h.bottom)(frame(look(bottle()).f)), 1e-6)
  }
  assert.equal(Math.max(...Object.keys(SHAPES).map(shape => outline({ id: '', name: 'a', shape }).height)), 1)
})

test('the real outline replaces the family and hand tremor goes away', () => {
  const shaken = Array.from({ length: 60 }, (_, i) => { const y = i / 59, j = Math.max(1, profile.findIndex(p => p[0] >= y)), [a, b] = [profile[j - 1], profile[j]]; return [y, a[1] + (b[1] - a[1]) * (y - a[0]) / (b[0] - a[0]) + (i % 2 ? .001 : -.001)] })
  const { f } = look(bottle({ profile: shaken }))
  close(f.r / f.h, .11, .002); close(f.neck / f.h, .043, .002); assert.ok(f.shoulder / f.h > .55 && f.neckAt / f.h < .82)
  for (let y = .1; y < .5; y += .05) close(radiusAt(f, y * f.h), f.r, 2e-4)
})

test('impossible readings are ignored, part by part', () => {
  const plain = look(bottle())
  for (const bad of [[], [[0, .1], [1, .1]], [[0, NaN], [1, 2]], profile.map(([y]) => [y, .4]), profile.map(([y]) => [y, .1])]) assert.equal(look(bottle({ profile: bad })).f.r, plain.f.r)
  const l = look(bottle({ glass: 'green', capsule: '#12', capsuleFrom: NaN, label: { ...label, top: .1 } }))
  assert.deepEqual([l.glass, l.cap, l.f.capFrom, l.f.label, l.image], [plain.glass, plain.cap, plain.f.capFrom, plain.f.label, undefined])
  const one = look(bottle({ capsule: '#c0a050' })); assert.equal(one.cap, '#c0a050'); assert.deepEqual(one.glass, plain.glass)
})

test('colours tell dark glass, green glass and clear glass with an amber drink', () => {
  const amber = look(bottle({ glass: '#7a3205', profile })), green = look(bottle({ glass: '#8e8a10' })), dark = look(bottle({ glass: '#10100d' }))
  assert.ok(amber.clear && !amber.stopper && amber.soak[2] > amber.soak[1] && amber.soak[1] > amber.soak[0])
  assert.ok(!green.clear && green.soak[1] < 20); assert.ok(!dark.clear && dark.soak[1] > 100)
})

test('the label keeps its place and never climbs over the shoulder', () => {
  const { f, image } = look(bottle({ profile, label })); assert.equal(image, label.blob)
  close(f.label[0] / f.h, .2); close(f.label[1] / f.h, .5); close(Math.sin(f.span / 2), .9)
  const high = look(bottle({ profile, label: { ...label, top: .9 } })).f; assert.ok(high.label[1] < high.neckAt)
})

test('the picture is drawn again only when its content changes', () => {
  const base = { profile, label, glass: '#101010', capsule: '#c0a050', capsuleFrom: .8 }, key = keyOf(bottle(base))
  assert.equal(keyOf(bottle(structuredClone(base))), key)
  for (const change of [{ glass: '#101011' }, { capsule: '#c0a051' }, { capsuleFrom: .81 }, { profile: profile.slice(1) }, { label: { ...label, id: 'l2' } }, { label: { ...label, width: .8 } }, { label: undefined }]) assert.notEqual(keyOf(bottle({ ...base, ...change })), key)
})

test('solid geometry in both drawings', () => {
  for (const b of [...categories.map(category => ({ id: '', name: 'a', category })), bottle({ profile, label, glass: '#7a3205', capsuleFrom: .8 })]) {
    const l = look(b), { data, wall } = outlineTable(l)
    assert.ok(data.every(Number.isFinite)); for (let i = 40; i < 1000; i++) assert.ok(data[i * 4] > data[i * 4 + 2] + wall * .3, `${b.category} ${i}`)
    for (const g of Object.values(parts(l, 16))) { assert.ok(g.attributes.position.array.every(Number.isFinite)); g.dispose() }
  }
})
