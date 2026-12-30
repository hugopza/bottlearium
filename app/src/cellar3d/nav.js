// Where a person can stand, in cellar metres: x across, y along the corridor; L = corridor length.
// Three overlapping rectangles, so a straight step inside one never crosses a wall or a rack.
export const zones = L => ({ corridor: [-.6, .6, .3, L - .3], arch: [-.42, .42, L - .4, L + .75], room: [-.42, .75, L + .6, L + 1.6] })
const within = (p, [a, b, c, d], e = 1e-6) => p.x >= a - e && p.x <= b + e && p.y >= c - e && p.y <= d + e
export const inside = (p, L) => Object.values(zones(L)).some(z => within(p, z))
const clamp = (p, [a, b, c, d]) => ({ x: Math.min(b, Math.max(a, p.x)), y: Math.min(d, Math.max(c, p.y)) })
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
export const safe = (p, L) => Object.values(zones(L)).map(z => clamp(p, z)).sort((a, b) => dist(a, p) - dist(b, p))[0]
export function route(from, to, L) {
  const z = zones(L), a = safe(from, L), b = safe(to, L)
  if (Object.values(z).some(r => within(a, r) && within(b, r))) return [a, b]
  const near = { x: 0, y: L - .35 }, far = { x: 0, y: L + .68 }, [p, q] = a.y < b.y ? [near, far] : [far, near], out = [a]
  if (!within(a, z.arch)) out.push(p)
  if (!within(b, z.arch)) out.push(q)
  return [...out, b]
}
export function along(path, t) {
  const seg = path.slice(1).map((p, i) => dist(path[i], p)), total = seg.reduce((a, b) => a + b, 0)
  let d = t * total
  for (let i = 0; i < seg.length; i++) { if (d <= seg[i] || i === seg.length - 1) { const k = seg[i] ? Math.min(1, d / seg[i]) : 1; return { x: path[i].x + (path[i + 1].x - path[i].x) * k, y: path[i].y + (path[i + 1].y - path[i].y) * k } } d -= seg[i] }
}
export const length = path => path.slice(1).reduce((s, p, i) => s + dist(path[i], p), 0)
