// One parametric generator for every family. Metres. Profile: [height, radius] from the base up.
// `square` > 2 squares the body off (superellipse exponent); the neck always stays round.
export const SHAPES = {
  bordeaux:  { h: .300, r: .0375, shoulder: .185, neckAt: .222, neck: .0142, curve: 1.9, square: 2, label: [.055, .150], span: 2.5 },
  burgundy:  { h: .296, r: .0410, shoulder: .130, neckAt: .232, neck: .0145, curve: 1.05, square: 2, label: [.035, .118], span: 2.3 },
  sparkling: { h: .310, r: .0440, shoulder: .140, neckAt: .245, neck: .0150, curve: 1.15, square: 2, label: [.045, .120], span: 2.0 },
  round:     { h: .270, r: .0430, shoulder: .165, neckAt: .195, neck: .0160, curve: 2.4, square: 2, label: [.045, .135], span: 2.4 },
  square:    { h: .245, r: .0430, shoulder: .150, neckAt: .172, neck: .0165, curve: 2.8, square: 6, label: [.035, .125], span: 1.35 },
  tall:      { h: .325, r: .0380, shoulder: .225, neckAt: .255, neck: .0150, curve: 2.2, square: 2, label: [.070, .180], span: 2.4 },
}
const BASE = .006
// What a cork, its wire and the ring of the glass add to the neck, by metres from the top. The same in every size of bottle.
const CORK = [[0, -.0024], [.0015, -.0002], [.004, .0008], [.010, .0012], [.020, .0011], [.029, .0012], [.033, .0021], [.038, .0027], [.042, .0024], [.047, .0008], [.053, .0001], [.060, 0]]
const cork = d => { const i = CORK.findIndex(p => p[0] > d); if (i < 1) return 0; const [a, b] = [CORK[i - 1], CORK[i]]; return a[1] + (b[1] - a[1]) * (d - a[0]) / (b[0] - a[0]) }

export function radiusAt(f, y, lip = false) {
  const ring = !lip || f.measured ? 0 : f.side ? y > f.h - .0115 ? .0010 : 0 : y > f.h - .0165 && y < f.h - .0055 ? .0014 : 0
  if (y < BASE) return (f.side ? f.side[Math.round(BASE / f.h * (f.side.length - 1))] : f.r) * (.90 + .10 * Math.sqrt(1 - (1 - Math.max(0, y) / BASE) ** 2))
  if (f.side) { const t = Math.min(1, y / f.h) * (f.side.length - 1), i = Math.min(f.side.length - 2, Math.floor(t)); return f.side[i] + (f.side[i + 1] - f.side[i]) * (t - i) + ring - (y > f.h - .001 ? .0012 : 0) }
  if (y <= f.shoulder) return f.r
  if (y >= f.neckAt) return f.cork ? f.neck + cork(f.h - y) : f.neck + ring - (y > f.h - .001 ? .0012 : 0)
  const t = (y - f.shoulder) / (f.neckAt - f.shoulder)
  const s = f.curve > 1.5 ? (1 - t ** f.curve) ** (1 / f.curve) : (1 + Math.cos(Math.PI * t ** (1 / f.curve))) / 2
  return f.neck + (f.r - f.neck) * s
}

// The family f with the outline read from a photo ([height, radius], fractions of the height). An outline that no bottle has is ignored.
export function fitted(f, profile, kept = false) {
  const points = (profile ?? []).filter(p => Array.isArray(p) && p.every(Number.isFinite)).sort((a, b) => a[0] - b[0])
  if (points.length < 8 || points[0][0] > .1 || points.at(-1)[0] < .9) return f
  // A curve through the few points that never overshoots them: straight pieces would show as facets in the reflections.
  const N = 400, raw = [], slopes = points.slice(1).map((p, i) => (p[1] - points[i][1]) / Math.max(1e-6, p[0] - points[i][0]))
  const bend = points.map((_, i) => { const a = slopes[i - 1] ?? slopes[0], b = slopes[i] ?? slopes.at(-1); return a * b > 0 ? 2 * a * b / (a + b) : 0 })
  for (let i = 0, j = 0; i <= N; i++) {
    const y = i / N; while (j < points.length - 2 && points[j + 1][0] < y) j++
    const [a, b] = [points[j], points[j + 1]], w = Math.max(1e-6, b[0] - a[0]), t = Math.min(1, Math.max(0, (y - a[0]) / w)), u = 1 - t
    raw.push(u * u * (1 + 2 * t) * a[1] + t * t * (3 - 2 * t) * b[1] + t * u * w * (u * bend[j] - t * bend[j + 1]))
  }
  const median = (from, to) => { const s = raw.slice(Math.round(from * N), Math.round(to * N) + 1).sort((a, b) => a - b); return s[s.length >> 1] }
  const body = median(.12, .4), neck = median(.84, .94)
  if (!(body > .07 && body < .55 && neck > .02 && neck < body * .8)) return f
  // Hand tremor and pixels out, and nothing else: what nearly is a straight line becomes one, and every other curve stays.
  const smooth = (list, n) => { for (; n--;) list = list.map((r, i) => i && i < N ? (list[i - 1] + 2 * r + list[i + 1]) / 4 : r); return list }
  const calm = (r, to) => { const d = Math.abs(r / to - 1), t = Math.min(1, Math.max(0, (d - .01) / .015)); return to + (r - to) * t * t * (3 - 2 * t) }
  const clean = smooth(raw, 6), most = Math.max(...clean.slice(Math.round(.1 * N), Math.round(.7 * N)))
  let shoulder = Math.round(.3 * N); while (shoulder < N * .85 && Math.max(...clean.slice(shoulder)) > most * .97) shoulder++
  let level = Math.round(.3 * N); while (level < shoulder && clean[level] > body * .99) level++                     // the last of the curve belongs to the shoulder
  let neckAt = Math.round(.9 * N); while (neckAt > shoulder && clean[neckAt - 1] < neck * 1.05) neckAt--
  // A plain mouth is as even as the neck under it. A cork, a ball or a wide cap is not, and it is drawn as it was measured.
  const top = clean.slice(Math.round(.88 * N), Math.round(.985 * N)), measured = kept || top.some(r => Math.abs(r / neck - 1) > .05)
  const side = smooth(clean.map((r, i) => i < level ? i < N * .05 && Math.abs(r / clean[Math.round(.05 * N)] - 1) < .08 ? clean[Math.round(.05 * N)] : calm(r, body) : i > neckAt && i > N * .88 && !measured ? neck : r), measured ? 3 : 12)
  return { ...f, side: side.map(r => r * f.h), measured, r: Math.max(...side) * f.h, neck: neck * f.h, shoulder: (shoulder / N - .019) * f.h, neckAt: neckAt / N * f.h }
}
