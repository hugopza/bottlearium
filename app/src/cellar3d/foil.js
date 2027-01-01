// The foil of a sparkling wine: soft metal over a cork, its wire and the ring of the glass. One relief for all, and for each bottle a map of its colours
// that goes once around the neck. The pictures, the bottle that turns and the cellar share everything here.
export const DEEP = .15, ARC = 2.5                                    // metres from the top that the relief covers; radians of the neck that a photo shows
const ACROSS = 256, DOWN = 512, TAU = Math.PI * 2                     // size of the relief

// A table of noise that repeats `n` times around.
let random = 11; const TABLE = Float32Array.from({ length: 4096 }, () => (random = random * 16807 % 2147483647) / 2147483647 - .5)
const mod = (a, n) => (a % n + n) % n, ease = t => t * t * (3 - 2 * t), step = (a, b, x) => ease(Math.min(1, Math.max(0, (x - a) / (b - a))))
function noise(x, y, n) {
  const i = Math.floor(x), j = Math.floor(y), u = ease(x - i), v = ease(y - j), at = (a, b) => TABLE[mod(mod(a, n) + b * 61, 4096)]
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
}
const ridge = v => 1 - Math.min(1, Math.abs(v) * 4)                   // a sharp crest, as folded metal has

// Height of the foil over the glass, in metres. `a`: turns around; `d`: metres from the top.
export function reliefAt(a, d) {
  const mm = d * 1000, head = step(2, 7, mm) * (1 - step(44, 58, mm)), bend = .9 * noise(a * 5, mm * .05 + 9, 5)
  const fold = ridge(noise(a * 17 + bend, mm * .035, 17)) * .55 + ridge(noise(a * 29 + bend * 2, mm * .06 + 30, 29)) * .25
  const dents = ridge(noise(a * 13 + 2 * bend, mm * .22 + 50, 13)) * .22 + noise(a * 36, mm * .5, 36) * .16
  let h = head * (fold * .75 + dents * .8)
  for (let i = 0; i < 4; i++) { const w = mod(a - .125 - i * .25 - .006 * Math.sin(mm * .9) + .5, 1) - .5; h += .55 * Math.exp(-((w / .011) ** 2)) * step(3, 6, mm) * (1 - step(30, 36, mm)) * (1 - .3 * Math.abs(Math.sin(mm * 1.9))) }   // four twisted wires
  h += .5 * Math.exp(-(((mm - 37 - .5 * Math.sin(a * TAU)) / 1.1) ** 2))                                                 // the wire that closes under the ring
  const key = mod(a - .3 + .5, 1) - .5; h += .8 * Math.exp(-((Math.hypot(key / .035, (mm - 33) / 5.5) - 1) ** 2) * 14)   // and its loop, folded up
  h += step(40, 60, mm) * (.34 * ridge(noise(a * 9 + bend, mm * .012 + 70, 9)) + .12 * noise(a * 22, mm * .07 + 80, 22)) + .1 * noise(a * 12, mm * .3, 12)
  return Math.max(0, h) * .001 * step(.2, 2.2, mm)
}
// RGBA bytes: slope around, slope down, height (up to 2 mm), 255.
let table
export function relief() {
  if (table) return table
  const h = new Float32Array(ACROSS * DOWN), data = new Uint8Array(ACROSS * DOWN * 4), round = TAU * .0155 / ACROSS, down = DEEP / DOWN
  for (let j = 0; j < DOWN; j++) for (let i = 0; i < ACROSS; i++) h[j * ACROSS + i] = reliefAt(i / ACROSS, (j + .5) * down)
  const byte = v => Math.max(0, Math.min(255, Math.round(v)))
  for (let j = 0; j < DOWN; j++) for (let i = 0; i < ACROSS; i++) {
    const r = j * ACROSS, x = (h[r + (i + 1) % ACROSS] - h[r + (i + ACROSS - 1) % ACROSS]) / 2 / round, y = (h[Math.min(DOWN - 1, j + 1) * ACROSS + i] - h[Math.max(0, j - 1) * ACROSS + i]) / 2 / down
    data.set([byte(128 + x * 100), byte(128 + y * 100), byte(h[r + i] * 127000), 255], (r + i) * 4)
  }
  return table = { data, width: ACROSS, height: DOWN }
}

// Shared by the two that draw with light.js. map: colours around, from uFoil.x up to uFoil.y; alpha 0 is glass. uFoil: both heights, turn of the relief, how metallic.
export const FOIL = `uniform sampler2D foilMap, foilRelief; uniform vec4 uFoil;
vec4 foilRough( float a, float top ) { return textureLod( foilRelief, vec2( a + uFoil.z, clamp( top / ${DEEP}, .002, .998 ) ), 0. ); }
vec4 foilAt( float a, float y ) { return y < uFoil.x || y > uFoil.y + .002 ? vec4( 0. ) : textureLod( foilMap, vec2( a + .5, clamp( ( y - uFoil.x ) / ( uFoil.y - uFoil.x ), .001, .999 ) ), 0. ); }
vec3 foilColor( vec3 p, vec3 d, vec3 n, float high, float a, vec3 base ) {
  vec4 bump = foilRough( a, high - p.y );
  vec3 across = normalize( vec3( p.z, 0., -p.x ) + vec3( 1e-6 ) ); vec2 s = ( bump.xy - .50196 ) * 2.55; n = normalize( n - ( across * s.x - vec3( 0., s.y, 0. ) ) * ( n.y > .9 ? .2 : .8 ) );
  float c = max( 0., -dot( d, n ) ), edge = pow( 1. - c, 5. ); vec3 r = reflect( d, n ), F = mix( vec3( .05 ), base, uFoil.w ); F += ( 1. - F ) * edge * .5;
  vec3 shine = light( p, r, .32 ) * .7 + light( p, r, .08 ) * .3; shine = mix( shine, vec3( .62 ), .22 * uFoil.w ) * mix( .5, 1., smoothstep( .1, .75, c ) );
  return ( base * matt( p, n ) * ( 1. - uFoil.w * .6 ) + F * shine * mix( .8, 1., uFoil.w ) ) * mix( .72, 1., clamp( bump.z * 2.5 + .55, 0., 1. ) );   // folds keep some shade at the bottom
}
`

// Paints the map: the colours by height all around, over them what the photo shows of the front, and the edge cut out.
export function paintFoil(c, l, image, width, height) {
  const { foil, f } = l, { from, to, neck } = foil, row = y => (1 - (y - from) / (to - from)) * height, wide = width * ARC / TAU
  c.clearRect(0, 0, width, height); c.fillStyle = l.cap
  if (neck) { const g = c.createLinearGradient(0, height, 0, 0); const at = h => Math.min(1, Math.max(0, (h * f.h - from) / (to - from))); neck.colours.forEach(([h, color], i, all) => { const a = all[i - 1]?.[0] ?? h, b = all[i + 1]?.[0] ?? h; g.addColorStop(at(h - (h - a) * .42), color); g.addColorStop(at(h + (b - h) * .42), color) }); c.fillStyle = g }
  c.fillRect(0, 0, width, height)
  if (image && neck) {                                                // it fades out towards the sides, which a photo hardly sees
    const top = row(neck.top * f.h), t = document.createElement('canvas'), x = t.getContext('2d'); t.width = Math.ceil(wide); t.height = Math.ceil(row(neck.bottom * f.h) - top)
    x.drawImage(image, 0, 0, t.width, t.height); x.globalCompositeOperation = 'destination-in'
    const g = x.createLinearGradient(0, 0, t.width, 0); for (const [at, color] of [[0, 'transparent'], [.22, '#000'], [.78, '#000'], [1, 'transparent']]) g.addColorStop(at, color)
    x.fillStyle = g; x.fillRect(0, 0, t.width, t.height); c.drawImage(t, (width - wide) / 2, top); t.width = t.height = 0
  }
  c.globalCompositeOperation = 'destination-out'; c.fillStyle = '#000'; c.beginPath(); c.moveTo(0, height + 2)
  for (let i = 0; i <= 128; i++) c.lineTo(i / 128 * width, row(edgeAt(l, i / 128 - .5)))
  c.lineTo(width, height + 2); c.closePath(); c.fill(); c.globalCompositeOperation = 'source-over'
}
// Height of the lower edge `a` turns from the front: as in the photo, or a little uneven.
export function edgeAt({ foil, f }, a) {
  const e = foil.neck?.edge, angle = Math.abs(a * TAU)
  if (!e) return foil.from + .0011 + .0005 * Math.sin(a * TAU + foil.turn * 9) + .0002 * Math.sin(a * TAU * 5 + 1) + .00015 * Math.sin(a * TAU * 13 + foil.turn * 20)
  const t = Math.min(1, Math.max(0, a * TAU / ARC + .5)) * (e.length - 1), i = Math.min(e.length - 2, Math.floor(t)), sides = (e[0] + e.at(-1)) / 2, y = e[i] + (e[i + 1] - e[i]) * (t - i)
  return (sides + (y - sides) * Math.max(0, 1 - Math.max(0, angle - ARC / 2) * 2)) * f.h
}
