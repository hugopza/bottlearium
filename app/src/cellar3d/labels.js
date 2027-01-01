import { look, photographed } from './look.js'

// Original line drawings, in a 100 x 40 box.
const ART = {
  house: c => { tree(c, 20, 32, 13); tree(c, 80, 32, 15); c.strokeRect(41, 19, 22, 13); p(c, 38, 20, 52, 11, 66, 20); c.strokeRect(49, 25, 5, 7); p(c, 5, 33, 95, 33); p(c, 14, 37, 84, 36) },
  moon: c => { c.beginPath(); c.arc(62, 12, 8, 0, 7); c.fill(); p(c, 4, 36, 26, 16, 38, 26, 54, 14, 78, 32, 96, 36); p(c, 12, 36, 28, 22); p(c, 46, 34, 55, 20) },
  hills: c => { for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(4, 18 + i * 6); c.bezierCurveTo(30, 2 + i * 6, 55, 34 + i * 3, 96, 14 + i * 7); c.stroke() } tree(c, 74, 18, 8) },
  peak: c => { p(c, 10, 36, 48, 4, 90, 36, 10, 36); p(c, 48, 4, 42, 18, 52, 24, 46, 36); p(c, 36, 14, 42, 18); p(c, 60, 13, 52, 24) },
  vine: c => { c.beginPath(); c.moveTo(6, 24); c.bezierCurveTo(30, 4, 60, 40, 94, 14); c.stroke(); for (const [x, y] of [[24, 14], [44, 22], [66, 24], [84, 17]]) leaf(c, x, y); for (let i = 0; i < 6; i++) dot(c, 52 + (i % 3) * 5 + (i > 2 ? 2.5 : 0) - (i > 4 ? 5 : 0), 28 + Math.floor(i / 3) * 4.5, 2.3) },
  sun: c => { c.beginPath(); c.arc(50, 34, 13, Math.PI, 0); c.stroke(); for (let i = 1; i < 12; i++) { const a = Math.PI * i / 12; p(c, 50 - 17 * Math.cos(a), 34 - 17 * Math.sin(a), 50 - 27 * Math.cos(a), 34 - 27 * Math.sin(a)) } p(c, 8, 34, 92, 34) },
  boat: c => { p(c, 30, 28, 72, 28, 65, 35, 36, 35, 30, 28); p(c, 50, 28, 50, 4, 68, 24, 50, 24); p(c, 47, 8, 34, 24, 47, 24); p(c, 8, 38, 92, 38) },
  path: c => { p(c, 34, 38, 46, 22, 42, 14, 50, 6); p(c, 66, 38, 58, 22, 50, 14, 53, 6); p(c, 8, 20, 30, 10, 50, 6, 74, 12, 92, 22) },
  juniper: c => { p(c, 50, 38, 50, 4); for (let i = 0; i < 6; i++) { const y = 8 + i * 5; p(c, 50, y + 4, 38 - i, y - 2); p(c, 50, y + 4, 62 + i, y - 2) } for (const [x, y] of [[40, 22], [60, 17], [58, 31], [43, 33]]) dot(c, x, y, 2.6) },
  drop: c => { c.beginPath(); c.moveTo(50, 3); c.bezierCurveTo(66, 24, 62, 36, 50, 36); c.bezierCurveTo(38, 36, 34, 24, 50, 3); c.fill(); p(c, 12, 36, 32, 36); p(c, 68, 36, 88, 36) },
  waves: c => { for (let i = 0; i < 4; i++) { c.beginPath(); for (let x = 6; x <= 94; x += 2) c.lineTo(x, 12 + i * 7 + Math.sin(x / 7 + i) * 2.6); c.stroke() } },
  barrel: c => { c.beginPath(); c.moveTo(28, 8); c.quadraticCurveTo(50, 2, 72, 8); c.quadraticCurveTo(80, 20, 72, 34); c.quadraticCurveTo(50, 39, 28, 34); c.quadraticCurveTo(20, 20, 28, 8); c.stroke(); p(c, 25, 14, 75, 14); p(c, 25, 28, 75, 28); p(c, 42, 6, 40, 36); p(c, 58, 6, 60, 36) },
}
function p(c, ...a) { c.beginPath(); for (let i = 0; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]); c.stroke() }
function dot(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill() }
function leaf(c, x, y) { c.beginPath(); c.ellipse(x, y - 4, 3, 5.5, .5, 0, 7); c.stroke() }
function tree(c, x, y, r) { p(c, x, y, x, y - r); for (let i = 0; i < 26; i++) { const a = i * 2.4, q = r * .62 * Math.sqrt(i / 26); dot(c, x + Math.cos(a) * q, y - r * 1.25 + Math.sin(a) * q * .8, r * .1) } }

// A label may come from somebody else, and a tiny file can open into gigabytes and close the page. Every label is a small JPEG: nothing else is opened.
const MOST = 2048
export async function openLabel(blob, options) {
  // A phone short of memory may refuse at first a picture that it opens a moment later.
  for (const pause of [250, 1000, 0]) {
    try {
      if (!isLabel(new DataView(await blob.arrayBuffer()))) break
      return await createImageBitmap(blob, options)
    } catch (e) { if (!pause) throw e; await new Promise(go => setTimeout(go, pause)) }
  }
  throw new Error('not a label')
}
export function isLabel(bytes) {
  if (bytes.byteLength < 4 || bytes.getUint16(0) !== 0xffd8) return false
  for (let at = 2; at + 9 <= bytes.byteLength; at += 2 + bytes.getUint16(at + 2)) {
    const marker = bytes.getUint16(at)
    if (marker >= 0xffc0 && marker <= 0xffcf && ![0xffc4, 0xffc8, 0xffcc].includes(marker)) return Math.max(bytes.getUint16(at + 5), bytes.getUint16(at + 7)) <= MOST   // the frame header has the size
    if (marker < 0xffc0 || marker === 0xffda) return false
  }
  return false
}

// Drawn in millimetres, so nothing is stretched once it wraps the bottle. behind: the label of the back, only ever a real one.
export function drawLabel(c, b, x, y, S, image, T = S, behind = false) {
  if (!behind && !image && photographed(b)) return
  const l = look(b), f = l.f, { label, span, outline } = behind ? l.back : { label: f.label, span: f.span, outline: l.outline }, w = f.square > 2 ? 72 : span * f.r * 1000, h = (label[1] - label[0]) * 1000
  c.save(); c.translate(x, y); c.scale(S / w, T / h); c.beginPath(); c.rect(0, 0, w, h); c.clip()
  if (image) {
    if (outline) { c.beginPath(); for (const line of outline) { line.forEach(([u, v], i) => c[i ? 'lineTo' : 'moveTo'](u * w, v * h)); c.closePath() } c.clip() }   // outside its shape there is only glass
    c.drawImage(image, 0, 0, w, h); c.restore(); return
  }
  c.fillStyle = l.paper; c.fillRect(0, 0, w, h)
  c.globalAlpha = .05; c.fillStyle = l.ink                              // paper fibre
  for (let i = 0, n = S / 1.2; i < n; i++) c.fillRect((i * 37.7) % w, (i * 53.3 + (i * i) % 7) % h, 1.6, .18)
  if (!b.example) { c.restore(); return }                               // a real bottle never gets an invented label
  c.globalAlpha = 1; c.strokeStyle = c.fillStyle = l.ink; c.lineWidth = .3; c.strokeRect(2.5, 2.5, w - 5, h - 5)
  const k = w * .62 / 100, serif = 'Georgia, "Times New Roman", serif'
  c.save(); c.translate(w * .19, h * .10); c.scale(k, k); c.lineWidth = 1; c.lineJoin = c.lineCap = 'round'; ART[l.art](c); c.restore()
  c.textAlign = 'center'
  const fit = (t, size, yy, font, sp = '0px') => { c.letterSpacing = sp; c.font = `${size}px ${font}`; const m = c.measureText(t).width; if (m > w * .84) c.font = `${size * w * .84 / m}px ${font}`; c.fillText(t, w / 2, yy) }
  fit(b.name, w * .145, h * .60, serif)
  if (b.vintage) fit(String(b.vintage), w * .085, h * .74, serif, '.6px')
  if (b.origin) fit(b.origin.replace(/^DOQ? /, '').toUpperCase(), w * .05, h * (b.vintage ? .88 : .76), '"Segoe UI", system-ui, sans-serif', '1px')
  c.restore()
}
// One texture for every label in view; cells shrink as the collection grows.
export function atlas(list, pictureOf, max = 2560) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(list.length))), S = Math.min(256, Math.floor(max / cols))
  const cv = document.createElement('canvas'); cv.width = cv.height = cols * S
  const c = cv.getContext('2d', { willReadFrequently: true }); list.forEach((b, i) => drawLabel(c, b, i % cols * S, Math.floor(i / cols) * S, S, pictureOf(b)))
  return { canvas: cv, cols }
}
