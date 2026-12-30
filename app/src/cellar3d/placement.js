const EYE = 1.4, MIN = 2
// The bay in view from the entrance fills first, as a cluster that grows around eye level; the next bay only when it is full.
const bayOrder = n => (n < 2 ? 1 - n : n)
const order = list => {
  const rank = (axis, at) => { const v = [...new Set(list.map(s => s[axis]))].sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || a - b); return s => v.indexOf(s[axis]) }
  const row = rank(2, EYE), col = rank(1, 1.6)
  return list.map((_, i) => i).sort((a, b) => row(list[a]) + col(list[a]) - row(list[b]) - col(list[b]) || row(list[a]) - row(list[b]))
}

// items: [{ id, rack: 'wine' | 'spirit' }]. Slot = { bay, i }. Given the previous slots, nobody already placed ever moves.
export function place(items, sockets, slots = {}) {
  const out = {}, used = new Set(), key = (k, s) => `${k}:${s.bay}:${s.i}`
  const take = (it, s) => { out[it.id] = { bay: s.bay, i: s.i }; used.add(key(it.rack, s)) }
  for (const it of items) {
    const s = Object.hasOwn(slots, it.id) && slots[it.id]
    if (s && Number.isInteger(s.bay) && s.bay >= 0 && sockets[it.rack][s.i] && !used.has(key(it.rack, s))) take(it, s)
  }
  const free = {}
  for (const k in sockets) free[k] = (function* () { const o = order(sockets[k]); for (let n = 0; ; n++) for (const i of o) yield { bay: bayOrder(n), i } })()
  for (const it of items) {
    if (out[it.id]) continue
    let s; do s = free[it.rack].next().value; while (used.has(key(it.rack, s)))
    take(it, s)
  }
  return out
}
export const baysFor = slots => Math.max(MIN, ...Object.values(slots).map(s => s.bay + 1))
