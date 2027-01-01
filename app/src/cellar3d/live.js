import * as THREE from 'three'
import { drape, parts } from './bottle.js'
import { FOIL, paintFoil, relief } from './foil.js'
import { bottleMaterials, buildBottles, freeBottles, studioScene } from './glass.js'
import { drawLabel, openLabel } from './labels.js'
import { LIGHT, SHOULDER } from './light.js'
import { look } from './look.js'
import { bare, frame, request, TILT } from './portraits.js'
import { opening } from './turn.js'

const PIXELS = 1.6e6                                                  // most pixels drawn, whatever the screen
// Paper under the light of the pictures: same formulas as there, so nothing changes when the label starts to move.
const VERT = `varying vec3 vP, vN; varying vec2 vAt; void main() { vec4 p = modelMatrix * vec4( position, 1. ); vP = p.xyz; vN = mat3( modelMatrix ) * normal; vAt = uv; gl_Position = projectionMatrix * viewMatrix * p; }`
const FRAG = `uniform sampler2D map; uniform vec2 size; uniform vec3 look; varying vec3 vP, vN; varying vec2 vAt;
${LIGHT}${SHOULDER}void main() {
  vec4 c = texture( map, vAt, -.3 ); float a = clamp( ( c.a - .5 ) / max( fwidth( c.a ), 1e-3 ) + .5, 0., 1. ); if ( a <= 0. ) discard;
  c.rgb = max( c.rgb + .25 * dot( c.rgb - texture( map, vAt, 1.6 ).rgb, vec3( .2126, .7152, .0722 ) ), 0. );
  vec3 n = normalize( vN ); vec2 edge = min( vAt, 1. - vAt ) * size;
  float F = .035 + .5 * pow( 1. - max( 0., - dot( look, n ) ), 5. );
  gl_FragColor = vec4( shoulder( c.rgb * matt( vP, n ) * mix( .80, 1., smoothstep( 0., .0005, min( edge.x, edge.y ) ) ) + F * light( vP, reflect( look, n ), .45 ) * .25 ), a );
}`

// The foil turns too: the folds and what is printed on it are not the same from every side.
const WRAP = `uniform float high; uniform vec3 look; varying vec3 vP, vN, vAt;
${LIGHT}${SHOULDER}${FOIL}void main() {
  float a = atan( vAt.x, vAt.z ) / 6.2831853; vec4 c = foilAt( a, vAt.y ); float s = clamp( ( c.a - .5 ) / max( fwidth( c.a ), 1e-3 ) + .5, 0., 1. ); if ( s <= 0. ) discard;
  gl_FragColor = vec4( shoulder( foilColor( vP, look, normalize( vN ), high, a, c.rgb / max( c.a, .01 ) ) ), s );
}`

// One bottle that turns, over its picture. Round glass is the same from every side: its picture without label stays still and only the labels move.
// Square glass is drawn whole. Draws only when asked. See live.d.ts.
export async function createLive(bottle, wanted = () => true) {
  const canvas = document.createElement('canvas'), l = look(bottle), { f } = l, box = frame(f), square = f.square > 2
  const reach = square ? 1.45 : 1, low = square ? (reach - 1) * f.r * TILT + .001 : 0                   // the corners of a square bottle come out of its picture
  const trash = [], keep = o => { trash.push(o); return o }; let renderer, glass, opened = () => {}
  const dispose = () => { for (const o of trash.splice(0)) o.dispose(); renderer?.dispose(); renderer?.forceContextLoss(); renderer = undefined; canvas.remove(); glass?.remove() }
  try {
    if (!square) {
      const url = await new Promise(done => keep({ dispose: request(...bare(bottle), done) })); if (!url) throw new Error('no picture')
      glass = new Image(); glass.src = url; glass.alt = ''; glass.draggable = false; await glass.decode()
    }
    if (!wanted()) throw new Error('left')
    opened = opening()                                                // the renderer of the pictures leaves first
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); renderer.toneMapping = THREE.NeutralToneMapping
    const scene = new THREE.Scene(), eye = new THREE.OrthographicCamera(-box.width / 2 * reach, box.width / 2 * reach, box.top, box.bottom - low, .1, 20), a = Math.atan(TILT), away = 6, turning = new THREE.Group()
    eye.position.set(0, f.h / 2 + away * Math.sin(a), away * Math.cos(a)); eye.lookAt(0, f.h / 2, 0); scene.add(turning)
    const paper = async (geometry, { label, span }, src, behind) => {
      const image = src?.size ? await openLabel(src).catch(() => undefined) : undefined; if (behind && !image && src.size) return   // an empty one is plain paper, until the real one is read
      const c = document.createElement('canvas'), size = v => Math.min(2048, Math.max(1024, v ?? 0)); c.width = size(image?.width); c.height = size(image?.height)   // every detail of the photo
      drawLabel(c.getContext('2d', { willReadFrequently: true }), bottle, 0, 0, c.width, image, c.height, behind); image?.close()
      const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); renderer.initTexture(map); c.width = c.height = 0
      const uniforms = { map: { value: map }, size: { value: new THREE.Vector2(span * f.r, label[1] - label[0]) }, look: { value: new THREE.Vector3(0, -Math.sin(a), -Math.cos(a)) } }
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, transparent: true }))
      turning.add(mesh); return keep({ dispose() { turning.remove(mesh); geometry.dispose(); map.dispose(); mesh.material.dispose() } })
    }
    const { back: behind, ...shapes } = parts(l, 96, true); for (const g of Object.values(shapes)) keep(g)
    if (shapes.label) await paper(shapes.label, f, l.image)
    let back = l.back && await paper(behind, l.back, l.back.image, true); if (!back) behind?.dispose()
    if (l.foil && !square) {
      const c = document.createElement('canvas'), image = l.foil.neck?.blob && await openLabel(l.foil.neck.blob).catch(() => undefined), r = relief(); c.width = 512; c.height = 1024
      paintFoil(c.getContext('2d', { willReadFrequently: true }), l, image, 512, 1024); image?.close?.()
      const foilMap = keep(new THREE.CanvasTexture(c)), foilRelief = keep(new THREE.DataTexture(r.data, r.width, r.height)); foilMap.colorSpace = THREE.SRGBColorSpace; foilRelief.minFilter = foilRelief.magFilter = THREE.LinearFilter; foilMap.minFilter = THREE.LinearFilter; foilMap.generateMipmaps = false
      for (const t of [foilMap, foilRelief]) { t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true; renderer.initTexture(t) } c.width = c.height = 0
      const uniforms = { foilMap: { value: foilMap }, foilRelief: { value: foilRelief }, uFoil: { value: new THREE.Vector4(l.foil.from, l.foil.to, l.foil.turn, l.metal) }, high: { value: f.h }, look: { value: new THREE.Vector3(0, -Math.sin(a), -Math.cos(a)) } }
      turning.add(new THREE.Mesh(keep(drape(l, 128, 72, .0003, true)), keep(new THREE.ShaderMaterial({ vertexShader: VERT.replace('varying vec2 vAt;', 'varying vec3 vAt;').replace('vAt = uv', 'vAt = position'), fragmentShader: WRAP, uniforms, transparent: true }))))
    }
    if (square) {
      const pmrem = new THREE.PMREMGenerator(renderer), room = studioScene(); scene.environment = keep(pmrem.fromScene(room, 0, .1, 50, { size: 256 })).texture
      room.traverse(o => { o.geometry?.dispose(); o.material?.dispose() }); pmrem.dispose()
      const mats = bottleMaterials(true); for (const m of Object.values(mats)) keep(m)
      const group = buildBottles([{ l, m: new THREE.Matrix4() }], mats, null, 96); keep({ dispose: () => freeBottles(group) }); turning.add(group)
    }
    await renderer.compileAsync(scene, eye)                           // the driver compiles aside, the page keeps moving
    if (renderer.getContext().isContextLost()) throw new Error('context lost')
    Object.assign(canvas.style, { width: `${reach * 100}%`, left: `${(1 - reach) * 50}%` }); if (square) canvas.className = 'whole'
    const tall = box.top - box.bottom
    return {
      canvas, get back() { return !!back }, dispose,
      // Another label behind, or none, while it turns.
      async renew(next) {
        const other = look(next).back, geometry = other && parts({ ...l, back: other }, 96, true).back, before = back
        bottle = next; l.back = other; const now = other && await paper(geometry, other, other.image, true)
        if (!renderer) { now?.dispose(); return }
        before?.dispose(); back = now; if (!now) geometry?.dispose()
      },
      show(over, height) {
        canvas.style.height = `${height * (1 + low / tall)}%`; canvas.style.bottom = `${-height * low / tall}%`
        if (glass) { glass.className = 'glass'; glass.style.height = `${height}%`; over.append(glass) } over.append(canvas)
      },
      label: angle => (Math.cos(angle) < 0 && back ? l.back.label : f.label).map(y => (y + f.r * TILT + low) / (tall + low)),
      draw(angle, zoom = 1) {
        const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h || !renderer) return
        const ratio = Math.min(devicePixelRatio * zoom, Math.sqrt(PIXELS / (w * h))), size = renderer.getSize(new THREE.Vector2())
        if (size.x !== w || size.y !== h || renderer.getPixelRatio() !== ratio) { renderer.setPixelRatio(ratio); renderer.setSize(w, h, false) }
        turning.rotation.y = angle; renderer.render(scene, eye)
      },
    }
  } catch (e) { dispose(); throw e } finally { opened() }
}
