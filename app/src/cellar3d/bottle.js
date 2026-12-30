import * as THREE from 'three'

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

export function radiusAt(f, y, lip = false) {
  const base = .006
  if (y < base) return f.r * (.90 + .10 * Math.sqrt(1 - (1 - y / base) ** 2))
  if (y <= f.shoulder) return f.r
  if (y >= f.neckAt) return f.neck + (lip && y > f.h - .0165 && y < f.h - .0055 ? .0014 : 0) - (y > f.h - .001 ? .0012 : 0)
  const t = (y - f.shoulder) / (f.neckAt - f.shoulder)
  const s = f.curve > 1.5 ? (1 - t ** f.curve) ** (1 / f.curve) : (1 + Math.cos(Math.PI * t ** (1 / f.curve))) / 2
  return f.neck + (f.r - f.neck) * s
}

function heights(f, from, to) {
  const all = [0, .0015, .0035, .006, f.shoulder, f.h - .017, f.h - .016, f.h - .006, f.h - .005, f.h - .0012]
  for (let i = 1; i <= 14; i++) all.push(f.shoulder + (f.neckAt - f.shoulder) * (i / 14))
  all.sort((a, b) => a - b)
  return [from, ...all.filter(y => y > from + 1e-5 && y < to - 1e-5), to]
}

// Surface between two heights and over an angular span centred on +Z (the front).
export function sweep(f, { from = 0, to = f.h, span = Math.PI * 2, offset = 0, segs = 28, caps = false, lip = false } = {}) {
  const ys = heights(f, from, to), pos = [], uv = [], idx = []
  const ring = (y, r) => {
    const body = Math.min(1, Math.max(0, (r - f.neck) / (f.r - f.neck))), n = 2 + (f.square - 2) * body
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs - .5) * span, s = Math.sin(a), c = Math.cos(a)
      const k = r / (Math.abs(s) ** n + Math.abs(c) ** n) ** (1 / n)
      pos.push(s * k, y, c * k); uv.push(i / segs, (y - from) / (to - from))
    }
  }
  if (caps) { ring(from, 1e-5); ring(from, radiusAt(f, from, lip) + offset) }         // rims are doubled so they stay crisp
  for (const y of ys) ring(y, radiusAt(f, y, lip) + offset)
  if (caps) { ring(to, radiusAt(f, to, lip) + offset); ring(to, 1e-5) }
  const rows = ys.length + (caps ? 4 : 0), w = segs + 1
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < segs; i++) {
    const a = j * w + i; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx); g.computeVertexNormals()
  if (span > 6.28) {                                   // weld the seam's normals
    const N = g.attributes.normal
    for (let j = 0; j < rows; j++) {
      const v = new THREE.Vector3().fromBufferAttribute(N, j * w).add(new THREE.Vector3().fromBufferAttribute(N, j * w + segs)).normalize()
      N.setXYZ(j * w, v.x, v.y, v.z); N.setXYZ(j * w + segs, v.x, v.y, v.z)
    }
  }
  return g
}

// Dark glass holds its drink out of sight; clear glass needs a separate liquid.
export const fillLevel = (f, clear) => clear ? f.neckAt + .006 : f.neckAt + .002
export function parts(shape, clear, segs = 48) {
  const f = SHAPES[shape], capFrom = clear ? f.h - .034 : f.neckAt + (f.h - f.neckAt) * .12
  const p = {
    glass: sweep(f, { segs, to: capFrom + .002, caps: true }),
    cap: sweep(f, { segs, from: capFrom, offset: clear ? .0045 : .0007, caps: true, lip: !clear }),
    label: sweep(f, { segs: Math.ceil(segs * .6), from: f.label[0], to: f.label[1], span: f.span, offset: .0004 }),
  }
  if (clear) p.liquid = sweep(f, { segs, from: .009, to: fillLevel(f, true), offset: -.0011, caps: true })
  return p
}
