import { SHAPES } from './bottle.js'

// What a bottle looks like, from its category and name only. soak = light absorbed per metre of drink (r, g, b).
const WINE = { rack: 'wine', clear: false }, SPIRIT = { rack: 'spirit', clear: true }
const KIND = {
  red:       { ...WINE, shape: 'bordeaux', glass: [.11, .17, .06], soak: [70, 200, 180], caps: ['#1f4a37', '#74191f', '#7b2427', '#222126', '#8c2a24', '#33272b'] },
  white:     { ...WINE, shape: 'burgundy', glass: [.36, .41, .15], soak: [2, 3, 10], caps: ['#c7a552', '#31506a', '#8f9a6a', '#d8d2c0'] },
  sparkling: { ...WINE, shape: 'sparkling', glass: [.055, .095, .03], soak: [2, 3, 10], caps: ['#b9975a', '#8c2f3a', '#2b2b30', '#c9c3b4'] },
  whisky:    { ...SPIRIT, shape: 'square', soak: [5.5, 19, 50], caps: ['#1b1714', '#3a2415', '#5a4630'], liquid: '#b0651c' },
  rum:       { ...SPIRIT, shape: 'round', soak: [10, 25, 62], caps: ['#4a2a15', '#1b1714'], liquid: '#7a3310' },
  brandy:    { ...SPIRIT, shape: 'round', soak: [6.5, 18, 54], caps: ['#2a1a10', '#4b1f1a'], liquid: '#94481a' },
  tequila:   { ...SPIRIT, shape: 'square', soak: [1.2, 3.6, 12], caps: ['#8a6a3a', '#33413a'], liquid: '#d9b56a' },
  gin:       { ...SPIRIT, shape: 'tall', soak: [1.6, .5, .8], caps: ['#23423c', '#2c3f57'], liquid: '#cfdcd6' },
  vodka:     { ...SPIRIT, shape: 'tall', soak: [.6, .3, .2], caps: ['#3b4450', '#9aa0a4'], liquid: '#dbe2e4' },
  beer:      { rack: 'spirit', clear: false, shape: 'bordeaux', glass: [.36, .13, .03], soak: [4, 14, 40], caps: ['#2b2b30', '#8a2323'] },
  other:     { ...SPIRIT, shape: 'round', soak: [2, 5, 12], caps: ['#33302c'], liquid: '#c7a05c' },
}
const PAPER = [['#e9dfca', '#2b2a26'], ['#ece5d6', '#33261f'], ['#f1ecdd', '#3f4d30'], ['#efe3c4', '#5b431c'], ['#25262a', '#e2cf9f'], ['#eadfcd', '#7a231d'], ['#eef0ea', '#23445f'], ['#ecdfc4', '#3b2412']]
export const ARTS = ['house', 'moon', 'hills', 'peak', 'vine', 'sun', 'boat', 'path', 'juniper', 'drop', 'waves', 'barrel']
export const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619); h = Math.imul(h ^ h >>> 15, 2246822519); return (h ^ h >>> 13) >>> 0 }

export function look(b) {
  const k = Object.hasOwn(KIND, b.category) ? KIND[b.category] : KIND.other, h = hash(b.name + 713947), pick = (a, n) => a[(h >>> n) % a.length]
  const shape = Object.hasOwn(SHAPES, b.shape) ? b.shape : k.shape, [paper, ink] = pick(PAPER, 3)
  return { ...k, shape, f: SHAPES[shape], cap: pick(k.caps, 7), art: pick(ARTS, 12), paper, ink }
}
