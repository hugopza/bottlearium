import * as THREE from 'three'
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

// Dark glass holds its drink out of sight; clear glass needs a separate liquid.
export function parts({ f, clear, stopper, back }, segs = 48, behind = false) {
  const { capFrom } = f
  const p = {
    glass: sweep(f, { segs, to: capFrom + .002, caps: true }),
    cap: sweep(f, { segs, from: capFrom, offset: stopper ? .0045 : f.side ? .0003 : .0007, caps: true, lip: !stopper }),
    label: sweep(f, { segs: Math.ceil(segs * .6), from: f.label[0], to: f.label[1], span: f.span, offset: .0004 }),
  }
  if (behind && back) p.back = sweep(f, { segs: Math.ceil(segs * .6), from: back.label[0], to: back.label[1], span: back.span, offset: .0004 }).rotateY(Math.PI)
  if (clear) p.liquid = sweep(f, { segs, from: .009, to: f.level, offset: -.0011, caps: true })
  return p
}
