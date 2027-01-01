import { topOf } from '../tops.ts'
import { SHAPES, fitted, radiusAt } from './shapes.js'

// What a bottle looks like, from its category and name only. soak = light absorbed per metre of drink (r, g, b).
const WINE = { rack: 'wine', clear: false }, SPIRIT = { rack: 'spirit', clear: true }
const KIND = {
  red:       { ...WINE, shape: 'bordeaux', glass: [.11, .17, .06], soak: [70, 200, 180], caps: ['#1f4a37', '#74191f', '#7b2427', '#222126', '#8c2a24', '#33272b'] },
  white:     { ...WINE, shape: 'burgundy', glass: [.60, .61, .28], soak: [1.5, 3, 17], caps: ['#c7a552', '#31506a', '#8f9a6a', '#d8d2c0'] },
  rose:      { ...WINE, shape: 'bordeaux', glass: [.86, .86, .82], soak: [1.5, 15, 13], caps: ['#d9a9a0', '#c9c3b4', '#b9975a', '#8c2f3a'] },
  sparkling: { ...WINE, shape: 'sparkling', glass: [.105, .18, .075], soak: [1.5, 4, 18], caps: ['#b9975a', '#8c2f3a', '#2b2b30', '#c9c3b4'] },
  sweet:     { ...WINE, shape: 'bordeaux', glass: [.62, .56, .30], soak: [4, 14, 44], caps: ['#b9975a', '#3a2415', '#7b2427', '#2b2b30'] },
  whisky:    { ...SPIRIT, shape: 'square', soak: [5.5, 19, 50], caps: ['#1b1714', '#3a2415', '#5a4630'], liquid: '#b0651c' },
  rum:       { ...SPIRIT, shape: 'round', soak: [10, 25, 62], caps: ['#4a2a15', '#1b1714'], liquid: '#7a3310' },
  brandy:    { ...SPIRIT, shape: 'round', soak: [6.5, 18, 54], caps: ['#2a1a10', '#4b1f1a'], liquid: '#94481a' },
  tequila:   { ...SPIRIT, shape: 'square', soak: [1.2, 3.6, 12], caps: ['#8a6a3a', '#33413a'], liquid: '#d9b56a' },
  gin:       { ...SPIRIT, shape: 'tall', soak: [1.6, .5, .8], caps: ['#23423c', '#2c3f57'], liquid: '#cfdcd6' },
  vodka:     { ...SPIRIT, shape: 'tall', soak: [.6, .3, .2], caps: ['#3b4450', '#9aa0a4'], liquid: '#dbe2e4' },
  beer:      { rack: 'spirit', clear: false, shape: 'bordeaux', glass: [.33, .16, .04], soak: [4, 14, 40], caps: ['#2b2b30', '#8a2323'] },
  other:     { ...SPIRIT, shape: 'round', soak: [2, 5, 12], caps: ['#33302c'], liquid: '#c7a05c' },
}
const PAPER = [['#e9dfca', '#2b2a26'], ['#ece5d6', '#33261f'], ['#f1ecdd', '#3f4d30'], ['#efe3c4', '#5b431c'], ['#25262a', '#e2cf9f'], ['#eadfcd', '#7a231d'], ['#eef0ea', '#23445f'], ['#ecdfc4', '#3b2412']]
export const ARTS = ['house', 'moon', 'hills', 'peak', 'vine', 'sun', 'boat', 'path', 'juniper', 'drop', 'waves', 'barrel']
export const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619); h = Math.imul(h ^ h >>> 15, 2246822519); return (h ^ h >>> 13) >>> 0 }

const linear = hex => [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 })
const shines = hex => { const c = linear(hex), most = Math.max(...c), warm = c[0] >= c[1] && c[1] > c[2] * 1.25 && c[1] > c[0] * .42; return most > .06 && (Math.min(...c) > .62 * most || warm) ? .9 : .3 }   // tin and gold shine, the rest is satin
const isColor = v => /^#[0-9a-f]{6}$/i.test(v ?? '')

// A cork under foil only where there can be one: the outline decides, and without one the kind of wine does.
const sparkles = (b, shape) => b.category ? b.category === 'sparkling' : shape === 'sparkling'
// These bottles are all alike, because of the pressure: an outline far from that was seen from above, leaning or behind a hand, and the usual one is closer to the truth.
const likely = ({ side, h, r, neck }, usual) => h / r > 6.3 && h / r < 8.8 && neck / r > .27 && neck / r < .46 && side.every((v, i) => i < 100 || i > 320 || Math.abs(v / r - radiusAt(usual, i / (side.length - 1) * usual.h) / usual.r) < .2)
function sealed(family, { profile, neck }) {
  const read = fitted(family, profile), f = read.side && likely(read, family) ? read : fitted(family); if (!f.side) return { ...f, top: 'cork', cork: true }
  const top = topOf(profile.map(([h, r]) => [1 - h, r]).sort((a, b) => a[0] - b[0]), f.r / f.h)
  return top === 'plain' ? f : { ...fitted(family, profile, true), top: neck?.top < .97 ? 'open' : top }
}

// With the foil gone, what was taken for the capsule is the glass of the neck.
const likeGlass = ({ glass, capsule }) => !isColor(capsule) || isColor(glass) && Math.hypot(...[1, 3, 5].map(i => parseInt(glass.slice(i, i + 2), 16) - parseInt(capsule.slice(i, i + 2), 16))) < 70

// Only bottles without photos and the examples get paper of our own.
export const photographed = b => !!b.appearance && !b.example

// What was read from the real bottle goes over the family.
export function look(b) {
  const k = Object.hasOwn(KIND, b.category) ? KIND[b.category] : KIND.other, h = hash(b.name + 713947), pick = (a, n) => a[(h >>> n) % a.length]
  const shape = Object.hasOwn(SHAPES, b.shape) ? b.shape : k.shape, [paper, ink] = pick(PAPER, 3), real = b.appearance ?? {}, base = sparkles(b, shape) ? sealed(SHAPES[shape], real) : fitted(SHAPES[shape], real.profile)
  const l = { ...k, shape, cap: b.appearance ? '#26262a' : pick(k.caps, 7), art: pick(ARTS, 12), paper: b.example ? paper : '#efeae0', ink: b.example ? ink : '#2b2a26', stopper: k.clear && !base.side, metal: .35 }, f = l.f = { ...base }
  if (isColor(real.glass)) {
    const c = linear(real.glass).map(v => Math.min(.97, Math.max(.0015, v))), [r, g, u] = c, most = Math.max(...c), light = .2126 * r + .7152 * g + .0722 * u
    // Amber, pink or colourless: clear glass around the drink. Anything else is coloured glass.
    if (b.category !== 'beer' && (r > 2.5 * g && light > .012 || Math.min(...c) > .6 * most && light > .2)) { const warm = r > 2.5 * g, w = warm ? (m => [m, Math.max(g * m / r, .17 * m), Math.max(u * m / r, .01 * m)])(r < .14 ? r : Math.max(.14, .5 * r)) : c   // light from behind shows amber wine redder than it is
      l.clear = true; l.soak = w.map(v => -Math.log(Math.min(.97, 1.05 * v * (v / most) ** .3)) * (warm ? 1.6 : 1) / (2.4 * f.r)); l.liquid = real.glass; l.rich = warm ? .95 : 1.3
    }
    else { l.clear = false; l.glass = c; l.soak = photographed(b) && u > g * 1.15 && u > r ? KIND.vodka.soak : light > .03 ? [1.5, 3, 14] : k.clear ? [70, 200, 180] : k.soak }
  } else if (photographed(b) && k === KIND.other && f.side) {
    // Neither the photo nor the category gives the drink a tint.
    l.soak = KIND.vodka.soak; l.liquid = KIND.vodka.liquid
  }
  if (isColor(real.capsule)) { l.cap = real.capsule; l.metal = shines(real.capsule) }
  const from = real.capsuleFrom * f.h
  f.usual = l.stopper ? f.h - .034 : f.neckAt + (f.h - f.neckAt) * .12; f.capFrom = from > f.shoulder && from < f.h * .97 ? from : f.usual
  if (f.top) {                                                        // the foil of a cork goes far down; an open bottle keeps what is left of it, under a glass mouth
    const ends = real.neck?.edge?.length > 1 && real.neck.colours?.length && Math.min(...real.neck.edge) * f.h > f.shoulder * 1.1 ? real.neck : undefined, low = ends ? Math.min(...ends.edge) * f.h - .001 : from, usual = f.h - Math.min(.118, .62 * (f.h - f.shoulder)), cork = f.top === 'cork'
    l.bald = !cork && !(ends || !likeGlass(real) && low > f.shoulder * .8 && low < f.h - .03); l.metal = Math.max(.6, shines(ends ? ends.colours[ends.colours.length >> 1][1] : l.cap))   // this foil is always metal
    f.usual = usual; f.capFrom = l.bald ? f.h : ends ? low : low > f.shoulder * .8 && low < f.h - (cork ? .06 : .03) ? low : usual
    if (!l.bald) l.foil = { from: f.capFrom, to: cork ? f.h : ends ? ends.top * f.h : f.h - .026, turn: (h >>> 5) % 97 / 97, neck: ends }
  }
  f.level = l.stopper ? f.neckAt + .006 : f.top ? f.h - .065 : l.clear || f.side ? f.capFrom + .004 : f.neckAt + .002
  // Each label covers less than half of the bottle, so the two never meet.
  const put = p => p?.blob && p.top - p.bottom > .03 && p.bottom >= 0 && p.top <= 1 && p.width > .1 ? {
    label: [p.bottom * f.h, Math.min(p.top * f.h, f.shoulder + .3 * (f.neckAt - f.shoulder))], image: p.blob, outline: Array.isArray(p.outline) && p.outline.length ? p.outline : undefined,
    span: f.square > 2 ? 1.5 * Math.min(1, p.width) : 2 * Math.asin(Math.min(.985, p.width)) } : undefined
  const front = real.label?.blob?.size && put(real.label), back = b.example ? undefined : put(real.backLabel); if (back) l.back = back
  // Keep the family's dimensions for the shoulder and zoom even when there is no label.
  if (!front && !b.label && photographed(b)) l.noFront = true
  if (front) { f.label = front.label; f.span = front.span; l.image = front.image; if (front.outline) l.outline = front.outline }
  else if (f.side) { const [a, z] = SHAPES[shape].label, tall = Math.min(z, f.shoulder - .008); f.label = [Math.min(a, tall - .05), tall] }
  return l
}
