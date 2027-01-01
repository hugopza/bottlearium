import { hash, look, photographed } from './look.js'
import { READY } from './ready.js'
import { SHAPES, radiusAt } from './shapes.js'
import { isOpening, opened, onOpening } from './turn.js'

// Pictures of single bottles: asked for by the page, drawn one by one, kept on the device. No drawing code until one must be drawn.
const VERSION = 4                                                     // raise it when the drawing changes
const SPARKLING = 1                                                   // the same, for sparkling wines
const MEASURED = 3                                                    // the same, for bottles read from a photo only: the examples keep their files
const KEEP = 12e6, IDLE = 1500, LINKS = 200                           // bytes on disk; ms before the renderer closes; pictures at hand
export const TILT = .05, EDGE = .001

// Metres around the bottle seen slightly from above, measured from its middle.
export const frame = f => {
  const a = Math.atan(TILT); return { width: 2 * (f.r + EDGE), top: f.h / 2 * Math.cos(a) + f.neck * Math.sin(a) + EDGE, bottom: -f.h / 2 * Math.cos(a) - f.r * Math.sin(a) - EDGE }
}
const tall = f => { const { top, bottom } = frame(f); return top - bottom }
const TALLEST = Math.max(...Object.values(SHAPES).map(tall))

// Everything the page needs before the picture exists: its place and a plain silhouette, in a box as tall as the tallest bottle.
export function outline(bottle) {
  const l = look(bottle), { f } = l, { width } = frame(f), mm = v => +(v * 1000).toFixed(1), side = [], steps = 24
  for (let i = 0; i <= steps; i++) side.push(f.shoulder + (f.neckAt - f.shoulder) * i / steps)
  const line = (ys, s) => ys.map(y => `${mm(s * radiusAt(f, y))} ${mm(-y)}`), ys = [0, .002, .006, ...side].filter(y => y < (l.foil ? f.h - .075 : f.capFrom)), cap = l.foil ? Math.max(f.capFrom, f.h - .075) : f.capFrom
  const wide = f.measured ? Math.max(...Array.from({ length: 12 }, (_, i) => radiusAt(f, cap + (f.h - .002 - cap) * i / 11))) : f.neck
  const tint = l.clear ? l.liquid : l.glass.map(v => Math.round(255 * (l.soak[1] > 60 ? v * .2 : v) ** (1 / 2.2)))   // red wine shows almost black
  return {
    ratio: width / TALLEST, height: tall(f) / TALLEST, viewBox: `${mm(-width / 2)} ${mm(-f.h - EDGE)} ${mm(width)} ${mm(tall(f))}`,
    body: `M${line([...ys, cap], -1).join('L')}L${line([...ys, cap].reverse(), 1).join('L')}Z`, fill: l.clear ? tint : `rgb(${tint})`,
    cap: { x: mm(-wide - .001), y: mm(-f.h), width: mm(2 * wide + .002), height: mm(f.h - cap), fill: l.cap },
    label: { x: mm(-f.r * .94), y: mm(-f.label[1]), width: mm(f.r * 1.88), height: l.noFront ? 0 : mm(f.label[1] - f.label[0]), fill: l.paper },
  }
}
export function keyOf(bottle) { const { label, ...rest } = bottle.appearance ?? {}, p = label && [label.id, label.blob?.size, label.bottom, label.top, label.width, label.outline]; return JSON.stringify([VERSION, bottle.name, bottle.vintage ?? '', bottle.origin ?? '', bottle.category ?? '', bottle.shape ?? '', bottle.example ? 1 : 0, p, rest.profile, rest.glass, rest.capsule, rest.capsuleFrom, ...photographed(bottle) ? [MEASURED] : [], ...bottle.category === 'sparkling' || !bottle.category && bottle.shape === 'sparkling' ? [SPARKLING, rest.neck && [rest.neck.id, rest.neck.edge]] : []]) }
// The same bottle without its label: the glass looks the same from every side, so one picture is enough to turn it.
export const bare = bottle => { const { label, backLabel, ...appearance } = bottle.appearance ?? {}, b = { ...bottle, bare: true, appearance: bottle.appearance && appearance }; return [`bare ${keyOf(b)}`, b] }

// ---- on the device: own database, oldest use goes first
let database
function open() {
  return database ??= new Promise((done, fail) => {
    const o = indexedDB.open('bottlearium-pictures', 1)
    o.onupgradeneeded = () => o.result.createObjectStore('pictures', { keyPath: 'key' })
    o.onsuccess = () => { o.result.onversionchange = () => { o.result.close(); database = undefined }; done(o.result) }; o.onerror = () => fail(o.error)
  })
}
const wait = r => new Promise((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error) })
async function read(key) {
  try {
    const store = (await open()).transaction('pictures', 'readwrite').objectStore('pictures'), saved = await wait(store.get(key))
    if (saved && Date.now() - saved.used > 864e5) store.put({ ...saved, used: Date.now() })
    return saved?.blob
  } catch { return undefined }                                        // private browsing: drawn again next time
}
// The bottles of the examples come drawn, as small files.
export const readyName = key => hash(key).toString(36)
async function finished(key) {
  const name = readyName(key); if (!READY.has(name)) return undefined
  try { const r = await fetch(`/examples/bottles/${name}.webp`); const b = r.ok ? await r.blob() : undefined; return b?.type.startsWith('image/') ? b : undefined } catch { return undefined }
}
async function save(list) {
  try {
    const store = (await open()).transaction('pictures', 'readwrite').objectStore('pictures')
    for (const p of list) store.put({ ...p, used: Date.now() })
    let bytes = 0; for (const p of (await wait(store.getAll())).sort((a, b) => b.used - a.used)) if ((bytes += p.blob.size) > KEEP) store.delete(p.key)
  } catch { /* full or blocked: the picture is still shown */ }
}

// ---- at hand: object URLs, freed when many are no longer on the page
const links = new Map()
function link(key, blob) { const l = links.get(key) ?? { url: URL.createObjectURL(blob), uses: 0 }; links.set(key, l); return l }
function hold(l) {
  let held = true; l.uses++
  return () => { if (!held) return; held = false; l.uses--; if (links.size > LINKS) for (const [k, o] of links) if (!o.uses) { URL.revokeObjectURL(o.url); links.delete(k); if (links.size <= LINKS) break } }
}
export const ready = key => links.get(key)?.url

// ---- queue: one renderer for all, only while there is work
const queue = new Map(); let working = false, failures = 0, wake
onOpening(() => wake?.())
export function request(key, bottle, show) {                          // returns a function that cancels, or lets the picture go
  let live = true, drop = () => {}
  const give = l => { if (!live) return; if (l) { drop = hold(l); show(l.url) } else show() }
  const now = links.get(key); if (now) give(now)
  else {
    const job = queue.get(key) ?? { bottle, wants: new Set() }; queue.set(key, job); job.wants.add(give); wake?.(); void work()
    drop = () => { job.wants.delete(give); if (!job.wants.size) queue.delete(key) }
  }
  return () => { live = false; drop() }
}
const pause = ms => new Promise(go => setTimeout(go, ms))
async function work() {
  if (working) return
  working = true; let artist, drawn = []
  const close = () => { artist?.dispose(); artist = undefined; if (drawn.length) { void save(drawn); drawn = [] } }
  try {
    for (;;) {
      if (!queue.size) { if (artist) await Promise.race([pause(IDLE), new Promise(go => { wake = go })]); wake = undefined; if (!queue.size) break }
      const [key, job] = queue.entries().next().value
      let blob = links.has(key) ? undefined : await finished(key) ?? await read(key)
      if (!blob && !links.has(key)) {
        if (isOpening()) { close(); await opened() }
        if (failures > 2) { queue.delete(key); for (const give of job.wants) give(); continue }   // no WebGL here: silhouettes stay
        try { artist ??= await start(); blob = await artist.draw(job.bottle); failures = 0; if (!artist.unlabelled) drawn.push({ key, blob }); if (drawn.length > 11) { void save(drawn); drawn = [] } }
        catch { failures++; close(); continue }
      }
      const l = link(key, blob); queue.delete(key); for (const give of job.wants) give(l)
      await pause(0)
    }
  } finally { close(); working = false }
}
async function start() {
  const canvas = document.createElement('canvas'), context = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true })
  if (!context) { failures = 3; throw new Error('no WebGL') }
  try { return await (await import('./portrait.js')).createPortraitist(canvas, context) }
  catch (e) { context.getExtension('WEBGL_lose_context')?.loseContext(); throw e }
}
