import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { sweep } from './bottle.js'
import { look, hash } from './look.js'
import { atlas, drawLabel } from './labels.js'
import { bottleMaterials, labelMaterial, buildBottles, freeBottles, studioScene } from './glass.js'
import { place, baysFor } from './placement.js'
import { safe, route, along, length } from './nav.js'
import { opening } from './turn.js'

const EYE = 1.55, EXPOSURE = .7, PIXELS = 1.6e6                      // most pixels drawn, whatever the screen
const lum = 'vec3( .2126, .7152, .0722 )'
const V = (x, y, z) => new THREE.Vector3(x, z, -y)                    // cellar metres -> three

export function hasWebGL() {
  const gl = document.createElement('canvas').getContext('webgl2'); gl?.getExtension('WEBGL_lose_context')?.loseContext(); return !!gl
}

// See index.d.ts for the contract. No UI of its own: only a canvas inside `container`.
export async function createCellar(container, options = {}) {
  const canvas = document.createElement('canvas'), stop = new AbortController(), { signal } = stop
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none'; canvas.setAttribute('aria-hidden', 'true')
  let renderer
  const trash = new Set(), keep = o => { trash.add(o); return o }
  let dead = false, raf = 0
  const opened = opening()                                            // bottle portraits wait until the cellar is up
  const release = () => {
    if (dead) return
    dead = true; stop.abort(); cancelAnimationFrame(raf)
    for (const o of trash) o.dispose()
    trash.clear(); if (renderer) { renderer.dispose(); renderer.forceContextLoss() } canvas.remove()
  }
  try {
    container.append(canvas)
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' })
    return await build()
  } catch (e) { release(); throw e } finally { opened() }

  async function build() {
  const BASE = options.assets ?? '/', on = { select() {}, view() {}, slots() {}, ...Object.fromEntries([['select', options.onSelect], ['view', options.onView], ['slots', options.onSlots]].filter(x => x[1])) }
  const media = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => options.reducedMotion ?? media.matches
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .04, 60); camera.rotation.order = 'YXZ'

  // ---- assets
  // Pictures stay in memory compressed: each one is decoded, uploaded and let go, also when a lost context is rebuilt.
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy()), pictures = []
  async function upload([t, blob]) {
    const image = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); if (dead) return image.close()
    t.image = image; t.needsUpdate = true; renderer.initTexture(t); image.close()
  }
  const uploadAll = async () => { for (const p of pictures) { await upload(p); renderer.getContext().finish(); await new Promise(go => setTimeout(go, 30)) } }
  const tex = async (url, srgb, repeat) => {
    const r = await fetch(BASE + url, { signal }); if (!r.ok) throw new Error(url + ' ' + r.status)
    const t = keep(new THREE.Texture()); t.flipY = false; pictures.push([t, await r.blob()])
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.offset.y = 1 - repeat; t.anisotropy = aniso }
    return t
  }
  const surface = async (n, r) => { const [map, normalMap, arm] = await Promise.all([tex(`tex/${n}_c.webp`, true, r), tex(`tex/${n}_n.webp`, false, r), tex(`tex/${n}_r.webp`, false, r)]); return { map, normalMap, roughnessMap: arm, aoMap: arm } }
  const json = u => fetch(BASE + u, { signal }).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json() })
  const pieces = ['bay_shell', 'bay_furniture', 'end', 'entry']
  const [layout, gltf, hdr, light, wall, vault, floor, wood, picture, ...maps] = await Promise.all([
    json('cellar/layout.json'), new GLTFLoader().loadAsync(BASE + 'cellar/cellar.glb'), new HDRLoader().loadAsync(BASE + 'cellar/env.hdr'), json('cellar/light.json'),
    surface('wall', .5), surface('vault', 1), surface('floor', .5), surface('wood', 1), tex('tex/picture.webp', true),
    ...pieces.map(n => tex(`cellar/${n}.webp`, true).then(t => { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; return t })),
  ])
  // kept to rebuild the reflections if the browser drops the WebGL context
  keep(hdr).mapping = THREE.EquirectangularReflectionMapping
  let envs = []                                                       // [cellar, studio]; the studio is made on the first inspection
  function studioLight() {
    const pmrem = new THREE.PMREMGenerator(renderer), room = studioScene(); envs[1] = keep(pmrem.fromScene(room, 0, .1, 50, { size: 256 })); studio.environment = envs[1].texture
    room.traverse(o => { o.geometry?.dispose(); o.material?.dispose() }); pmrem.dispose()
  }
  function reflections() {
    const pmrem = new THREE.PMREMGenerator(renderer), again = envs.length > 1; envs.forEach(e => { e.dispose(); trash.delete(e) })
    envs = [keep(pmrem.fromEquirectangular(hdr))]; scene.environment = envs[0].texture; hdr.dispose(); pmrem.dispose()
    if (again) studioLight()
  }
  scene.environmentRotation.y = Math.PI / 2                           // Blender panoramas look along +Y at their centre

  // ---- cellar materials: baked light for diffuse, panorama only for reflections
  const LOOK = {
    wall: { ...wall, color: '#f2e2cd', normalScale: new THREE.Vector2(1.1, 1.1) }, floor: { ...floor, color: '#e4dacd', normalScale: new THREE.Vector2(.9, .9), envMapIntensity: .7 },
    vault: { ...vault, color: '#f2e2cd', normalScale: new THREE.Vector2(.8, .8) }, wood: { ...wood, color: '#e6e2da', envMapIntensity: .7 }, crate: { map: wood.map, color: '#ffe0b8', roughness: .8 }, pot: { color: '#4b423b', roughness: .75 }, picture: { map: picture, roughness: .6 },
  }
  const baked = (name, piece) => keep(material(name, piece)), material = (name, piece) => {
    if (name === 'led') return new THREE.MeshBasicMaterial({ color: new THREE.Color(1, .74, .46).multiplyScalar(5) })
    if (name === 'leaf' || piece < 0) return new THREE.MeshStandardMaterial({ color: name === 'leaf' ? '#5b6b3a' : '#4a3828', roughness: .7, envMapIntensity: .55, side: THREE.DoubleSide })
    maps[piece].channel = 1
    const m = new THREE.MeshStandardMaterial({ ...LOOK[name], lightMap: maps[piece], lightMapIntensity: Math.PI * light[pieces[piece]] })
    m.onBeforeCompile = s => {
      if (name === 'vault') s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 w = vec4( position, 1. );
        #ifdef USE_INSTANCING
          w = instanceMatrix * w;
        #endif
        vMapUv = vNormalMapUv = vRoughnessMapUv = vAoMapUv = vec2( - ( modelMatrix * w ).z / 6., ( 1. - uv.y - 2.25 ) / 3.42 ); }`)
      s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps
        .replace('irradiance += lightMapIrradiance;', name === 'wood' || name === 'crate' ? `lightMapIrradiance *= min( 5., pow( max( dot( lightMapIrradiance, ${lum} ), .001 ) / 6., -.42 ) ); irradiance += lightMapIrradiance;` : 'irradiance += lightMapIrradiance;')
        .replace('irradiance += getIBLIrradiance( geometryNormal );', '')
        .replace('radiance += iblRadiance;', `radiance += iblRadiance * min( 1., dot( lightMapIrradiance, ${lum} ) * .22 );`))
      if (name === 'crate') s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\nfloat g = dot( sampledDiffuseColor.rgb, vec3( .333 ) ); diffuseColor.rgb = diffuse * mix( .16, .62, smoothstep( .0, .13, g ) );')
    }
    m.customProgramCacheKey = () => 'baked' + (['wood', 'crate', 'vault'].includes(name) ? name : '')
    return m
  }
  const shell = [], fixed = []                                        // repeated per bay; once
  gltf.scene.updateMatrixWorld(true)
  gltf.scene.traverse(o => {
    if (!o.isMesh) return
    let root = o; while (root.parent !== gltf.scene) root = root.parent
    const piece = pieces.findIndex(n => root.name.startsWith(n)), g = keep(o.geometry)
    keep(o.material)
    const mesh = piece === 0 || piece === 1 ? keep(new THREE.InstancedMesh(g, baked(o.material.name, piece), 64)) : new THREE.Mesh(g, baked(o.material.name, piece))
    mesh.name = o.material.name; mesh.frustumCulled = !mesh.isInstancedMesh
    if (piece === 2 || piece < 0) mesh.userData.end = true
    if (mesh.isInstancedMesh) for (let i = 0; i < 64; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, 0, -i * layout.bay))
    if (o.material.name === 'picture') {                              // the photo of the frame uses metres; map it to the canvas
      const p = g.attributes.position, uv = g.attributes.uv
      for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + .36) / .72, 1 - (p.getY(i) - 1.48) / .46)
    }
    ;(mesh.isInstancedMesh ? shell : fixed).push(mesh); scene.add(mesh)
  })

  // ---- bottles
  const canvasTexture = c => { const t = keep(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; renderer.initTexture(t); c.width = c.height = 0; return t }   // the canvas is let go once uploaded
  const rackMats = bottleMaterials(false), studioMats = bottleMaterials(true); for (const m of [...Object.values(rackMats), ...Object.values(studioMats)]) keep(m)
  const blob = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 6, 32, 32, 32); g.addColorStop(0, '#000e'); g.addColorStop(.55, '#0008'); g.addColorStop(1, '#0000'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return keep(new THREE.CanvasTexture(c)) })()
  const blobMat = keep(new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }))
  const blobGeo = keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2))
  const drop = (...a) => { for (const o of a) if (o) { o.dispose(); trash.delete(o) } }

  const sign = ({ l, src: { name, vintage, origin, appearance } }) => JSON.stringify([l, name, vintage, origin, appearance?.label?.id, appearance?.backLabel?.id])   // all that the inspection shows
  let bottles = [], slots = options.slots ?? {}, L = 4, bays = 0, group = null, shadows = null, label = null, labelKey = ''
  const images = new Map()                                            // bottle id -> { src, image }: labels supplied by the app
  const labelOf = b => look(b).image ?? b.label
  const read = async src => { const r = typeof src === 'string' ? await fetch(src, { signal }) : null; if (r && !r.ok) throw r; return r ? r.blob() : src }
  let painting = 0; keep({ dispose: () => clearTimeout(painting) })
  const pictureOf = b => { const i = images.get(b.id); return i && i.src === labelOf(b) ? i.image : null }
  function loadLabels(items) {
    const ids = new Set(items.map(b => b.id)); for (const [id, i] of images) if (!ids.has(id)) { i.image?.close(); images.delete(id) }
    for (const b of items) {
      const src = labelOf(b), old = images.get(b.id); if (old?.src === src) continue
      old?.image?.close(); images.delete(b.id); if (!src) continue
      const entry = { src, image: null }; images.set(b.id, entry)
      read(src).then(blob => createImageBitmap(blob, { resizeWidth: 256, resizeHeight: 256, resizeQuality: 'high' })).then(image => {   // as large as its place on the shelf; the inspection reads the original
        if (dead || images.get(b.id) !== entry) return image.close()
        entry.image = image; painting ||= setTimeout(() => { painting = 0; if (!lost) paintLabels() }, 80);
      }).catch(() => {})                                              // unreadable image: plain paper stays
    }
  }
  function paintLabels() {
    const { canvas: c, cols } = atlas(bottles.map(b => b.src), pictureOf)
    const old = label; label = keep(labelMaterial(canvasTexture(c), cols, false))
    group?.traverse(o => { if (o.material === old) o.material = label })
    if (old) drop(old.map, old); invalidate()
  }
  function update(items) {
    const seen = new Set(); items = items.filter(b => b && !seen.has(b.id) && seen.add(b.id))    // one bottle per id
    slots = place(items.map(b => ({ id: b.id, rack: look(b).rack })), layout.sockets, slots); on.slots(slots)
    bays = baysFor(slots); if (bays > 64) throw new RangeError('too many bottles'); L = bays * layout.bay
    for (const m of shell) m.count = bays
    for (const m of fixed) if (m.userData.end) m.position.z = -L
    bottles = items.map(src => {
      const l = look(src), f = l.f, sp = l.rack === 'spirit', s = slots[src.id], [x, y, z] = layout.sockets[l.rack][s.i], j = hash(src.id) % 1000 / 1000 - .5, yy = y + s.bay * layout.bay
      const m = new THREE.Matrix4()
      if (sp) m.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)).multiply(new THREE.Matrix4().makeRotationY(j * .5)).setPosition(V(x + j * .02, yy, z + .001))
      else m.makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)).multiply(new THREE.Matrix4().makeRotationY(-.16 + j * .24)).setPosition(V(x + j * .02, yy - f.h / 2 + j * .02, z + f.r + .003))
      return { id: src.id, src, l, f, sp, m, inv: m.clone().invert(), centre: new THREE.Vector3(0, f.h / 2, 0).applyMatrix4(m), shelf: z, box: new THREE.Box3(new THREE.Vector3(-f.r, 0, -f.r), new THREE.Vector3(f.r, f.h, f.r)) }
    })
    loadLabels(items)
    const key = JSON.stringify(bottles.map(b => [b.id, b.src.name, b.src.vintage, b.src.origin, b.src.category, b.src.example, b.l.shape, b.l.f.label, b.l.f.span, !!pictureOf(b.src)]))
    if (key !== labelKey || !label) { labelKey = key; paintLabels() }
    if (group) freeBottles(group); drop(shadows); shadows?.removeFromParent(); shadows = null
    scene.add(group = buildBottles(bottles, rackMats, label, 40))
    if (bottles.length) {
      shadows = keep(new THREE.InstancedMesh(blobGeo, blobMat, bottles.length)); shadows.renderOrder = 1
      bottles.forEach((b, i) => shadows.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(b.centre.x, b.shelf + .0015, b.centre.z), new THREE.Quaternion(), b.sp ? new THREE.Vector3(b.f.r * 3, 1, b.f.r * 3) : new THREE.Vector3(b.f.r * 2.5, 1, b.f.h * 1.12))))
      shadows.computeBoundingSphere(); scene.add(shadows)
    }
    if (arrived) { const q = safe(pose, L); pose.x = q.x; pose.y = q.y } else entrance()
    if (move) go(move.goal)
    if (inspect) { const b = bottles.find(b => b.id === inspect.b.id); if (!b) closeInspector(); else if (sign(b) !== sign(inspect.b)) openInspector(b, inspect.angle) }
    if (selected) { const id = selected; mark(id); if (!selected) on.select(null) }
    invalidate()
  }
  keep({ dispose: () => { if (group) freeBottles(group); for (const i of images.values()) i.image?.close() } })

  // ---- selection outline
  const halo = new THREE.Mesh(new THREE.BufferGeometry(), keep(new THREE.MeshBasicMaterial({ color: '#5fe0ae', side: THREE.BackSide, toneMapped: false, transparent: true, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc })))
  const mask = new THREE.Mesh(new THREE.BufferGeometry(), keep(new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, depthWrite: false, depthTest: false, stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp })))
  halo.renderOrder = 4; mask.renderOrder = 3; halo.matrixAutoUpdate = mask.matrixAutoUpdate = false; halo.visible = mask.visible = false; scene.add(mask, halo)
  keep({ dispose: () => { halo.geometry.dispose(); mask.geometry.dispose() } })
  let selected = null
  function mark(id) {
    const b = bottles.find(b => b.id === id); selected = b ? id : null; halo.visible = mask.visible = !!b
    if (b) { halo.geometry.dispose(); mask.geometry.dispose(); halo.geometry = outline(b, b.sp ? .003 : .0024); mask.geometry = outline(b, .0004); halo.matrix.copy(b.m); mask.matrix.copy(b.m) }
    invalidate()
  }
  const choose = id => { const was = selected; mark(id); if (selected !== was) on.select(selected) }           // by touch: tell the app
  function outline(b, o) {
    const g = sweep(b.f, { segs: 32, caps: true, offset: b.sp ? o + .0002 : o }), p = g.attributes.position
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + (p.getY(i) < 1e-4 ? -o : p.getY(i) > b.f.h - 1e-4 ? o : 0))
    return g
  }

  // ---- moving
  const pose = { x: 0, y: .3, h: EYE, yaw: 0, pitch: -.07 }
  let move = null, from = null, arrived = false                       // arrived: the person has already looked around
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clampPitch = p => Math.min(1.05, Math.max(-1.05, p))
  // First sight: a full cellar from the door; a young collection from the opposite side, its bottles and the arch in frame.
  function entrance() {
    Object.assign(pose, { x: 0, y: .3, h: EYE, yaw: 0, pitch: -.07 }); if (!bottles.length || bottles.length > 20) return
    const sp = bottles.filter(b => b.sp).length * 2 > bottles.length, group = bottles.filter(b => b.sp === sp), side = sp ? -1 : 1
    const near = Math.min(...group.map(b => -b.centre.z - (sp ? b.f.r : b.f.h / 2))), at = safe({ x: side * .25, y: near - 1.15 }, L)
    const bearing = Math.atan2(Math.abs(group[0].centre.x - at.x), near - at.y)
    Object.assign(pose, at, { yaw: side * Math.max(0, bearing - hfov() / 2 + .12) })
  }
  function go(to) {
    arrived = true
    const path = route(pose, to, L), start = { ...pose }, dyaw = to.yaw === undefined ? 0 : wrap(to.yaw - pose.yaw)
    const end = { h: EYE, pitch: pose.pitch, ...to }, d = length(path)
    if (d < .01 && Math.abs(dyaw) < .01 && Math.abs(end.h - start.h) < .01 && Math.abs(end.pitch - start.pitch) < .01) return
    move = { goal: to, path, from: start, dyaw, end, turn: to.yaw !== undefined, t: 0, ms: calm() ? 0 : Math.min(3200, 650 + d * 420) }; last = performance.now(); invalidate()
  }
  function step(dt) {
    if (!move) return
    move.t = move.ms ? Math.min(1, move.t + dt / move.ms) : 1
    const t = move.t, k = t * t * t * (t * (t * 6 - 15) + 10), q = along(move.path, k)
    pose.x = q.x; pose.y = q.y; pose.h = move.from.h + (move.end.h - move.from.h) * k
    if (move.turn) { pose.yaw = move.from.yaw + move.dyaw * k; pose.pitch = move.from.pitch + (move.end.pitch - move.from.pitch) * k }
    if (t === 1) move = null
  }
  function approach(x, y, h) {                                        // stand in front of a rack point and face it
    if (!from) { from = { ...pose }; on.view('near') }
    const wine = x < 0, dist = Math.min(1.25, Math.max(wine ? .72 : .85, .30 / Math.tan(hfov() / 2))), px = wine ? x + dist : x - dist
    const at = safe({ x: px, y: y - .10 }, L), hh = Math.min(2.05, Math.max(.75, h + .05)), dx = x - at.x, dy = y - at.y
    go({ ...at, h: hh, yaw: Math.atan2(-dx, dy), pitch: Math.atan2(h - hh, Math.hypot(dx, dy)) })
  }
  const hfov = () => 2 * Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect)
  const aisle = () => { if (from) { from = null; on.view('aisle') } }
  function focus(b) { mark(b.id); prepare(b); approach(b.centre.x, -b.centre.z, b.centre.y) }
  // Highlights a bottle and walks up to it. null only clears the highlight.
  function select(id) { if (id === selected) return; const b = bottles.find(b => b.id === id); closeInspector(); if (b) focus(b); else mark(null) }
  // One step back: inspection -> rack -> where the person stood. false when there is nothing to undo.
  function goBack() {
    if (inspect) { closeInspector(); return true }
    if (!from) return false
    const to = from; choose(null); aisle(); go(to); return true
  }

  // ---- tap and drag
  const ray = new THREE.Raycaster(), hitV = new THREE.Vector3(); let picked = null
  function tap(cx, cy, now) {
    if (picked && now - picked.now < 450 && Math.hypot(cx - picked.cx, cy - picked.cy) < 24 && selected === picked.id) { picked = null; inspectBottle(); return }   // two quick taps: it is already moving under the finger
    picked = null
    const r = canvas.getBoundingClientRect(); sync()
    ray.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, 1 - (cy - r.top) / r.height * 2), camera)
    const hit = ray.intersectObjects([...shell, ...fixed], false)[0]; let best = null, bd = (hit?.distance ?? 50) + .02
    for (const b of bottles) {
      const l = ray.ray.clone().applyMatrix4(b.inv); if (!l.intersectBox(b.box, hitV)) continue
      const d = hitV.applyMatrix4(b.m).distanceTo(ray.ray.origin); if (d < bd) { bd = d; best = b }
    }
    if (best) { if (from && bd < 1.7) { if (best.id === selected) inspectBottle(); else choose(best.id) } else { const was = selected; focus(best); if (was !== best.id) on.select(best.id) } picked = { id: best.id, cx, cy, now }; return }
    if (!hit) return
    const { x, y: h, z } = hit.point, y = -z
    if (hit.object.name === 'floor' || y > L + .2) { choose(null); aisle(); go({ x, y, ...(pose.h !== EYE && { yaw: pose.yaw, pitch: -.06 }) }); return }
    if (y < L && Math.abs(x) > layout.halfWidth - layout.rack - .05 && h < 2.3) { choose(null); if (!from || Math.hypot(x - pose.x, y - pose.y) > 1.7 || Math.abs(y - pose.y) > .3 || Math.abs(h - pose.h) > .3) approach(Math.sign(x) * (layout.halfWidth - .3), y, Math.min(2, Math.max(.6, h))) }
    else choose(null)
  }
  const pts = new Map(); let drag = null, tapped = 0
  const listen = (el, k, f, o) => el.addEventListener(k, f, { signal, ...o })
  listen(canvas, 'pointerdown', e => { spin = null; pts.set(e.pointerId, [e.clientX, e.clientY]); drag = pts.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: e.timeStamp, moved: false } : null; canvas.setPointerCapture(e.pointerId) })
  listen(canvas, 'pointermove', e => {
    if (inspect && pts.size === 2 && pts.has(e.pointerId)) {
      const apart = () => { const [a, b] = pts.values(); return Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) }, was = apart(), old = pts.get(e.pointerId)
      pts.set(e.pointerId, [e.clientX, e.clientY]); closer(inspect.zoom * apart() / was, inspect.at + (e.clientY - old[1]) / 2 * perPixel()); return
    }
    if (!drag || e.pointerId !== drag.id) return
    if (inspect) {
      drag.moved ||= Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6
      if (inspect.zoom > 1) closer(inspect.zoom, inspect.at + (e.clientY - drag.y) * perPixel())
      const by = (e.clientX - drag.x) / canvas.clientWidth / inspect.zoom * Math.PI * 1.6, ms = Math.max(1, e.timeStamp - (drag.when ?? drag.t)); drag.v = ((drag.v ?? 0) + by / ms) / 2; drag.when = e.timeStamp
      rotate(inspect.angle + by); drag.x = e.clientX; drag.y = e.clientY; return
    }
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 9) return
    drag.moved = arrived = true; if (move) move.turn = false
    const k = camera.fov * Math.PI / 180 / canvas.clientHeight * 1.15
    pose.yaw = wrap(pose.yaw + (e.clientX - drag.x) * k); pose.pitch = clampPitch(pose.pitch + (e.clientY - drag.y) * k); drag.x = e.clientX; drag.y = e.clientY; invalidate()
  })
  const up = e => { pts.delete(e.pointerId); if (drag?.id !== e.pointerId) return; const d = drag; drag = null; if (e.type === 'pointerup' && inspect && !d.moved) { if (e.timeStamp - tapped < 350) { closer(inspect.zoom > 1 ? 1 : 3, middle()); tapped = 0 } else tapped = e.timeStamp }
    if (e.type === 'pointerup' && inspect && d.moved && !calm() && e.timeStamp - d.when < 80 && Math.abs(d.v) > 4e-4) { spin = { v: Math.max(-.012, Math.min(.012, d.v)) }; last = performance.now(); invalidate() }
    if (e.type === 'pointerup' && !d.moved && !inspect && e.timeStamp - d.t < 600) tap(e.clientX, e.clientY, e.timeStamp) }
  listen(canvas, 'pointerup', up); listen(canvas, 'pointercancel', up)
  listen(canvas, 'wheel', e => { if (!inspect) return; spin = null; e.preventDefault(); closer(inspect.zoom * Math.exp(-e.deltaY * .0015)) }, { passive: false })
  listen(canvas, 'touchmove', e => e.preventDefault(), { passive: false })   // otherwise Chrome swallows the tap after a fast swipe

  // ---- inspection: the same model under studio light
  const studio = new THREE.Scene(), eye = new THREE.PerspectiveCamera(20, 1, .1, 10); studio.background = new THREE.Color(options.background ?? '#f3eee5')
  let inspect = null, spin = null                                     // spin: { v } keeps turning after a flick; { at, ms, t } follows a path
  // The studio is made ready on the way to the first bottle: the driver compiles meanwhile, and opening does not stutter.
  let ready = null
  function prepare(b) {
    if (ready || lost) return
    if (!envs[1]) studioLight()
    ready = keep(labelMaterial(blob, 1, true)); const g = buildBottles([{ l: b.l, m: new THREE.Matrix4() }], studioMats, ready, 8)
    renderer.toneMapping = THREE.NeutralToneMapping; renderer.compile(g, eye, studio); renderer.toneMapping = THREE.ACESFilmicToneMapping; freeBottles(g)
  }
  function openInspector(b, angle = 0) {
    const { zoom = 1, at = (b.f.label[0] + b.f.label[1]) / 2 } = inspect?.b.id === b.id ? inspect : {}; freeInspector()
    if (!envs[1]) studioLight()
    const mat = labelMaterial(null, 1, true), back = b.l.back && labelMaterial(null, 1, true), g = buildBottles([{ l: b.l, m: new THREE.Matrix4() }], studioMats, mat, 96, back)
    const paint = (m, image) => {
      const c = document.createElement('canvas'), size = v => Math.min(2048, Math.max(1024, v ?? 0)), old = m.map; c.width = size(image?.width); c.height = size(image?.height)   // every detail of the photo
      drawLabel(c.getContext('2d', { willReadFrequently: true }), b.src, 0, 0, c.width, image, c.height, m === back)
      m.map = canvasTexture(c); m.needsUpdate = !old; m.visible = true; drop(old); invalidate()
    }
    paint(mat, pictureOf(b.src)); if (back) back.visible = false         // only glass until the real one is there
    const sh = new THREE.Mesh(blobGeo, blobMat.clone()); sh.material.opacity = .38; sh.scale.set(b.f.r * 3.1, 1, b.f.r * 2.7); sh.position.y = -.0005
    studio.add(sh, g); inspect = { b, g, sh, mats: back ? [mat, back] : [mat], h: b.f.h, angle, zoom, at }; invalidate()
    const mine = inspect
    for (const [m, src] of [[mat, labelOf(b.src)], [back, b.l.back?.image]]) if (src) read(src).then(blob => inspect === mine ? createImageBitmap(blob) : undefined).then(image => { if (!image) return; if (!dead && !lost && inspect === mine) paint(m, image); image.close() }).catch(() => {})
  }
  function freeInspector() { if (!inspect) return; freeBottles(inspect.g); for (const m of inspect.mats) { drop(m.map); m.dispose() } inspect.sh.material.dispose(); inspect.sh.removeFromParent(); inspect = null }
  function closeInspector() { if (!inspect) return; spin = null; freeInspector(); invalidate(); on.view(from ? 'near' : 'aisle') }
  function inspectBottle(id = selected) {
    const b = bottles.find(b => b.id === id); if (!b) return false
    if (selected !== id) focus(b); openInspector(b); on.view('inspect')
    // One look around, to show that it turns and that there is something behind.
    const far = b.l.back ? 1.9 : 1.2; if (!calm()) follow(t => far * Math.sin(Math.PI * ease(t)) ** 2, 2600)
    return true
  }
  const ease = t => t * t * (3 - 2 * t), follow = (at, ms) => { spin = { at, ms, t: 0 }; last = performance.now(); invalidate() }
  const middle = () => { const [a, z] = Math.cos(inspect.angle) < 0 && inspect.b.l.back?.label || inspect.b.f.label; return (a + z) / 2 }   // of the label in view
  // Half a turn, to the side that is not in view.
  function turn() {
    if (!inspect) return
    const start = inspect.angle, half = Math.PI * (Math.round(start / Math.PI) + 1); if (calm()) rotate(half); else follow(t => start + (half - start) * ease(t), 900)
  }
  function spinOn(dt) {
    if (!spin || !inspect) return
    if (spin.at) { spin.t = Math.min(1, spin.t + dt / spin.ms); inspect.angle = spin.at(spin.t); if (spin.t === 1) spin = null }
    else { inspect.angle += spin.v * dt; spin.v *= Math.exp(-dt / 300); if (Math.abs(spin.v) < 5e-5) spin = null }
    options.onRotate?.(inspect.angle)
  }
  // Closer, to read the small print; `at` is the height looked at.
  function closer(zoom, at = inspect.at) { inspect.zoom = Math.min(5, Math.max(1, zoom)); inspect.at = Math.min(inspect.h, Math.max(0, at)); invalidate() }
  const perPixel = () => inspect.h / (.9 * canvas.clientHeight * inspect.zoom)
  function rotate(a) { if (!inspect) return; spin = null; inspect.angle = a; invalidate(); options.onRotate?.(a) }
  keep({ dispose: freeInspector })

  // ---- frame: requested only when something changed
  function sync() {
    camera.position.copy(V(pose.x, pose.y, pose.h)); camera.rotation.set(pose.pitch, pose.yaw, 0); camera.updateMatrixWorld()
  }
  function resize() {
    const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(PIXELS / (w * h)))); renderer.setSize(w, h, false)
    camera.aspect = w / h; camera.fov = w < h ? 76 : 56; camera.updateProjectionMatrix(); if (!arrived) entrance(); cancelAnimationFrame(raf); raf = 0; frame(performance.now())
  }
  function draw() {
    if (inspect) {
      const w = canvas.clientWidth, H = canvas.clientHeight, { top = 0, bottom = 0 } = options.inspectInsets?.() ?? {}, room = Math.max(80, H - top - bottom), h = inspect.h
      const d = Math.max(h * H / room, inspect.b.f.r * 2.6 * H / w) / (2 * Math.tan(eye.fov * Math.PI / 360)) / .9
      const free = h / 2 * (1 - 1 / inspect.zoom), y = Math.min(h / 2 + free, Math.max(h / 2 - free, inspect.at))
      eye.aspect = w / H; eye.zoom = inspect.zoom; eye.position.set(0, y + d * .07, d); eye.lookAt(0, y, 0)
      eye.setViewOffset(w, H, 0, H / 2 - (top + room / 2), w, H)
      inspect.g.rotation.y = inspect.angle; renderer.toneMappingExposure = 1; renderer.toneMapping = THREE.NeutralToneMapping; renderer.render(studio, eye); renderer.toneMapping = THREE.ACESFilmicToneMapping
    } else { sync(); renderer.toneMappingExposure = EXPOSURE; renderer.render(scene, camera) }
  }
  let last = 0, lost = false
  const asleep = () => dead || lost || document.hidden || !container.clientWidth
  function invalidate() { if (!raf && !asleep()) raf = requestAnimationFrame(frame) }
  function frame(now) {
    raf = 0; if (asleep()) return
    step(Math.min(50, Math.max(0, now - last))); spinOn(Math.min(50, Math.max(0, now - last))); last = now; draw(); if (move || spin) invalidate()
  }
  listen(document, 'visibilitychange', () => { last = performance.now(); invalidate() })
  listen(canvas, 'webglcontextlost', e => { e.preventDefault(); lost = true; options.onContext?.('lost') })
  listen(canvas, 'webglcontextrestored', async () => { await uploadAll(); if (dead || renderer.getContext().isContextLost()) return; lost = false; reflections(); paintLabels(); if (inspect) openInspector(inspect.b, inspect.angle); invalidate(); options.onContext?.('restored') })

  await uploadAll()
  reflections(); update(options.bottles ?? [])
  const size = new ResizeObserver(resize); size.observe(container); keep({ dispose: () => size.disconnect() }); resize()
  return {
    update, select, inspect: inspectBottle, rotate, turn, back: goBack, dispose: release,
    get selected() { return selected }, get view() { return inspect ? 'inspect' : from ? 'near' : 'aisle' }, get angle() { return inspect?.angle ?? 0 },
    debug: { renderer, camera, pose, go, draw, invalidate, get L() { return L }, get moving() { return !!move }, get bottles() { return bottles } },
  }
  }
}
