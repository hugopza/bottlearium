import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import test from 'node:test'
import { look } from '../src/cellar3d/look.js'
import { drape, parts } from '../src/cellar3d/bottle.js'
import { edgeAt, relief, reliefAt } from '../src/cellar3d/foil.js'
import { READY } from '../src/cellar3d/ready.js'
import { isBeingRead, toDrawing } from '../src/bottleLook.ts'
import { drawLabel } from '../src/cellar3d/labels.js'
import { exampleBottles } from '../src/examples.ts'
import { examplePeople } from '../src/social/examples.ts'
import { bare, frame, keyOf, outline, readyName } from '../src/cellar3d/portraits.js'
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

test('a round shoulder and a sloping one stay as they were read, in both drawings', () => {
  const read = fall => { const list = [[0, .1], [.013, .11], [.62, .11]]; for (let i = 1; i <= 12; i++) list.push([.62 + .012 * i, .044 + .066 * fall(i / 12)]); return [...list, [.88, .044], [.96, .044], [1, .03]] }
  const shapes = [t => Math.sqrt(1 - t * t), t => 1 - t].map(read), at = (list, y) => { const i = list.findIndex(p => p[0] >= y), [a, b] = [list[i - 1], list[i]]; return a[1] + (b[1] - a[1]) * (y - a[0]) / (b[0] - a[0]) }
  const drawn = shapes.map(p => { const l = look(bottle({ profile: p, capsuleFrom: .85 })); return { l, table: outlineTable(l).data } })
  drawn.forEach(({ l: { f }, table }, k) => {
    for (let i = 636; i <= 740; i += 4) { const y = i / 1000, real = at(shapes[k], y); close(radiusAt(f, y * f.h) / f.h, real, .11 * .03); close(table[Math.round(y * 1023) * 4] / f.h, real, .11 * .03) }
  })
  const [round, sloping] = drawn.map(({ l: { f } }) => radiusAt(f, .7 * f.h) / f.h); assert.ok(round - sloping > .012)
})

test('impossible readings are ignored, part by part', () => {
  const plain = look(bottle())
  for (const bad of [[], [[0, .1], [1, .1]], [[0, NaN], [1, 2]], profile.map(([y]) => [y, .4]), profile.map(([y]) => [y, .1])]) assert.equal(look(bottle({ profile: bad })).f.r, plain.f.r)
  const l = look(bottle({ glass: 'green', capsule: '#12', capsuleFrom: NaN, label: { ...label, top: .1 } }))
  assert.deepEqual([l.glass, l.cap, l.f.capFrom, l.f.label, l.image], [plain.glass, '#26262a', plain.f.capFrom, plain.f.label, undefined])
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
  for (const change of [{ glass: '#101011' }, { capsule: '#c0a051' }, { capsuleFrom: .81 }, { profile: profile.slice(1) }, { label: { ...label, id: 'l2' } }, { label: { ...label, width: .8 } }, { label: { ...label, outline: [[[0, 0], [1, 0], [.5, 1]]] } }, { label: undefined }]) assert.notEqual(keyOf(bottle({ ...base, ...change })), key)
})

test('solid geometry in both drawings', () => {
  for (const b of [...categories.map(category => ({ id: '', name: 'a', category })), bottle({ profile, label, glass: '#7a3205', capsuleFrom: .8 })]) {
    const l = look(b), { data, wall } = outlineTable(l)
    assert.ok(data.every(Number.isFinite)); for (let i = 40; i < 1000; i++) assert.ok(data[i * 4] > data[i * 4 + 2] + wall * .3, `${b.category} ${i}`)
    for (const g of Object.values(parts(l, 16))) { assert.ok(g.attributes.position.array.every(Number.isFinite)); g.dispose() }
  }
})

test('the examples come drawn as small files', () => {
  const folder = new URL('../public/examples/bottles/', import.meta.url), files = readdirSync(folder)
  assert.deepEqual(files.map(f => f.replace('.webp', '')).sort(), [...READY].sort())
  for (const f of files) assert.ok(statSync(new URL(f, folder)).size < 4e4, f)
  for (const view of [...exampleBottles, ...examplePeople.flatMap(p => p.bottles)]) assert.ok(READY.has(readyName(keyOf(toDrawing(view)))), `${view.product.name} is not drawn yet`)
})

test('only examples get an invented label and only bottles without photos get plain paper', () => {
  const written = b => {
    const done = [], c = new Proxy({}, { get: (_, k) => k === 'measureText' ? () => ({ width: 1 }) : (...a) => { done.push(k === 'fillText' ? a[0] : k) }, set: () => true })
    drawLabel(c, b, 0, 0, 256, b.appearance?.label && {}); return done
  }
  const mine = { ...exampleBottles[0], bottle: { id: 'mine', variantId: 'v', addedAt: '' } }, plain = written(toDrawing(mine))
  assert.ok(written(toDrawing(exampleBottles[0])).includes(mine.product.name))
  assert.ok(plain.includes('fillRect'))
  for (const appearance of [{}, { profile }, { backLabel: label }]) {
    const read = bottle(appearance)
    assert.deepEqual(written(read), [])
    assert.equal(outline(read).label.height, 0)
    assert.equal(parts(look(read), 16, true).label, undefined)
    assert.notEqual(keyOf(read), keyOf(bottle()))
  }
  for (const used of ['stroke', 'strokeRect', 'drawImage', mine.product.name]) assert.ok(!plain.includes(used), used)
  const real = written(toDrawing({ ...mine, bottle: { ...mine.bottle, appearance: { label } } })); assert.ok(real.includes('drawImage') && !real.includes(mine.product.name))
  assert.notEqual(keyOf(toDrawing(mine)), keyOf(toDrawing(exampleBottles[0])))
})

test('a bottle waits only while its photos are being read', () => {
  const view = bottle => ({ ...exampleBottles[0], bottle: { id: 'mine', variantId: 'v', addedAt: '', ...bottle } }), photo = { id: 'p', blob: new Blob(['x']) }
  assert.deepEqual([{}, { photo }, { labels: { front: photo } }, { photo, appearance: {} }].map(b => isBeingRead(view(b))), [false, true, true, false])
})

test('one picture of the glass serves every label, and never mixes with the pictures that have one', () => {
  const label = { id: 'a', blob: new Blob(['x']), bottom: .2, top: .5, width: .8 }, bottle = { name: 'a', category: 'red', appearance: { glass: '#202010', label } }
  const [key, plain] = bare(bottle); assert.equal(plain.appearance.label, undefined); assert.equal(plain.appearance.glass, '#202010'); assert.equal(bottle.appearance.label, label)
  assert.equal(bare({ ...bottle, appearance: { ...bottle.appearance, label: { ...label, id: 'b' }, backLabel: label } })[0], key)
  assert.notEqual(bare({ ...bottle, appearance: { ...bottle.appearance, glass: '#303010' } })[0], key); assert.notEqual(keyOf(plain), key)
})

/** Outline of a sparkling wine: its neck, and over it whatever [height, radius] says. */
const sparkling = top => [[0, .125], [.013, .135], [.4, .135], [.5, .12], [.6, .085], [.7, .058], [.78, .049], ...top]
const CORKED = sparkling([[.845, .047], [.86, .052], [.885, .054], [.905, .049], [.95, .048], [1, .046]]), OPEN = sparkling([[.94, .045], [.95, .053], [.985, .053], [1, .05]]), PLAIN = sparkling([[.9, .046], [1, .046]])

test('the outline of a sparkling wine tells its cork, its open mouth or a plain capsule', () => {
  const top = (profile, category = 'sparkling', more = {}) => look({ ...bottle({ profile, glass: '#1c2a14', capsule: '#c9a24a', ...more }), category }).f.top
  assert.deepEqual([CORKED, OPEN, PLAIN].map(p => top(p)), ['cork', 'open', undefined])
  for (const category of categories.filter(c => c !== 'sparkling')) { const l = look({ ...bottle({ profile: CORKED }), category }); assert.ok(!l.f.top && !l.foil, category); assert.ok(!look({ id: '', name: 'a', category }).foil, category) }
  const unseen = look({ id: '', name: 'a', category: 'sparkling' }); assert.equal(unseen.f.top, 'cork')             // with no outline the kind of wine decides
  assert.ok(radiusAt(unseen.f, unseen.f.h - .038) > unseen.f.neck * 1.1 && radiusAt(unseen.f, unseen.f.h - .065) < unseen.f.neck * 1.02)
})

test('an open sparkling wine keeps its glass mouth, and its foil only when there is some left', () => {
  const draw = appearance => look({ ...bottle({ profile: OPEN, glass: '#1c2a14', ...appearance }), category: 'sparkling' })
  assert.ok(draw({}).bald && !draw({}).foil); assert.ok(draw({ capsule: '#20301a', capsuleFrom: .93 }).bald, 'the glass of the neck is not a capsule')
  const left = draw({ capsule: '#c9a24a', capsuleFrom: .6 }); assert.ok(!left.bald && left.foil.to < left.f.h - .02)
})

test('the foil follows the edge, the colours and the height of its photo', () => {
  const neck = { id: 'n', blob: new Blob(['x']), bottom: .55, top: 1, edge: [.6, .58, .55, .58, .6], colours: [[.57, '#101010'], [.7, '#d0b060'], [.95, '#d0b060']] }
  const l = look({ ...bottle({ profile: CORKED, neck }), category: 'sparkling' }); close(edgeAt(l, 0), .55 * l.f.h); close(edgeAt(l, .5), .6 * l.f.h); assert.ok(l.foil.from < .55 * l.f.h)
  const foil = drape(l, 24, 20), { position, color } = foil.attributes; assert.ok(position.array.every(Number.isFinite)); assert.ok(position.count < 700)
  assert.ok(color.getX(0) < .2 && color.getX(24 * 20) > .3); foil.dispose()
  const key = b => keyOf({ ...bottle({ profile: CORKED, neck: b }), category: 'sparkling' }); assert.notEqual(key(neck), key({ ...neck, id: 'm' })); assert.notEqual(key(neck), key())
})

test('the relief of the foil closes around the neck and stays thin', () => {
  for (let d = .001; d < .14; d += .003) close(reliefAt(0, d), reliefAt(1, d), 1e-9)
  const { data, width, height } = relief(); assert.equal(data.length, width * height * 4); assert.ok(Math.max(...Array.from({ length: 200 }, (_, i) => reliefAt(i * .137, i * .0006))) < .0025)
})

test('a sparkling wine seen from a bad angle gets the usual shape, upright, with the colours it has', () => {
  const draw = p => look({ ...bottle({ profile: p, capsule: '#c9a24a', capsuleFrom: .6, glass: '#1c2a14' }), category: 'sparkling' })
  const squat = CORKED.map(([h, r]) => [h, r * 1.5]), held = CORKED.map(([h, r]) => [h, h === .6 ? .13 : r]), wide = CORKED.map(([h, r]) => [h, h > .65 ? r * 1.5 : r])
  for (const p of [squat, held, wide]) { const l = draw(p); assert.ok(!l.f.side && l.f.top === 'cork' && l.foil); assert.equal(l.cap, '#c9a24a') }
  assert.ok(draw(CORKED).f.side)
})
