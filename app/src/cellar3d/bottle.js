import * as THREE from 'three'
import { edgeAt, reliefAt } from './foil.js'
import { radiusAt } from './shapes.js'

function heights(f, from, to) {
  const all = [0, .0015, .0035, .006, f.shoulder, f.h - .017, f.h - .016, f.h - .006, f.h - .005, f.h - .0012]
  const n = f.side ? 24 : 14; for (let i = 1; i <= n; i++) all.push(f.shoulder + (f.neckAt - f.shoulder) * (i / n))
  if (f.side) { all.push(f.h - .0125, f.h - .0114, f.h - .0035); for (let y = .08; y < 1; y += .06) all.push(f.h * y) }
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

// The foil around the neck, folds included. `soft`: even normals, for a shader that adds the folds by itself.
export function drape(l, segs = 40, rows = 26, over = .0005, soft = false) {
  const { f, foil: { from, to, turn, neck } } = l, closed = to === f.h, pos = [], tone = [], normal = [], idx = [], w = segs + 1, c = new THREE.Color()
  const round = y => { const k = 1 - Math.min(1, (to - y) / .0045); return closed ? .0045 * (1 - Math.sqrt(1 - k * k)) : 0 }, radius = y => radiusAt(f, Math.min(y, f.h - .0011), true) + over - round(y)
  const shade = h => { const list = neck.colours, i = list.findIndex(p => p[0] >= h), b = list.at(i), a = i < 0 ? b : list[i - 1] ?? b; return c.set(a[1]).lerp(new THREE.Color(b[1]), (h - a[0]) / (b[0] - a[0] || 1)) }
  for (let j = 0; j <= rows + (closed ? 1 : 0); j++) for (let i = 0; i <= segs; i++) {
    const t = Math.min(1, j / rows), a = i / segs - .5, low = soft ? from : edgeAt(l, a), y = low + (to - low) * (1 - (1 - t) ** 1.25), r = j > rows ? 1e-5 : radius(y) + reliefAt(a + turn, f.h - y)
    pos.push(Math.sin(a * 2 * Math.PI) * r, y, Math.cos(a * 2 * Math.PI) * r); if (neck) tone.push(...shade(y / f.h).toArray()); else tone.push(1, 1, 1)
    if (soft) { const s = j > rows ? -1e3 : (radius(Math.min(to, y + 2e-4)) - radius(y - 2e-4)) / (Math.min(to, y + 2e-4) - y + 2e-4), n = Math.hypot(1, s); normal.push(Math.sin(a * 2 * Math.PI) / n, -s / n, Math.cos(a * 2 * Math.PI) / n) }
    if (i < segs && j < rows + (closed ? 1 : 0)) { const k = j * w + i; idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w) }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(tone, 3)); g.setIndex(idx)
  if (soft) g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); else g.computeVertexNormals()
  return g
}

// Dark glass holds its drink out of sight; clear glass needs a separate liquid.
export function parts(l, segs = 48, behind = false) {
  const { f, clear, stopper, back, foil, bald } = l, open = f.top === 'open'
  const { capFrom } = f
  const p = {
    glass: sweep(f, { segs, to: open ? f.h : capFrom + .002, caps: true }),
    ...foil ? { foil: drape(l, segs) } : bald ? {} : { cap: sweep(f, { segs, from: capFrom, offset: stopper ? .0045 : f.side ? .0003 : .0007, caps: true, lip: !stopper }) },
  }
  if (!l.noFront) p.label = sweep(f, { segs: Math.ceil(segs * .6), from: f.label[0], to: f.label[1], span: f.span, offset: .0004 })
  if (behind && back) p.back = sweep(f, { segs: Math.ceil(segs * .6), from: back.label[0], to: back.label[1], span: back.span, offset: .0004 }).rotateY(Math.PI)
  if (clear) p.liquid = sweep(f, { segs, from: .009, to: f.level, offset: -.0011, caps: true })
  return p
}
