import * as THREE from 'three'
import { parts } from './bottle.js'

// Glass and drink without a transmission pass: each pixel follows one ray through the bottle (analytic
// chord of a cylinder or a slab), absorbs light along it and reads what is behind from the panorama.
const VERT = `varying vec3 vP, vN, vD; varying mat3 vLW; attribute vec4 soak; attribute vec2 form; varying vec4 vSoak; varying vec2 vForm;`
const VMAIN = `#include <project_vertex>
  { mat4 m = modelMatrix * instanceMatrix; vLW = mat3( m ); vP = position; vN = normal; vSoak = soak; vForm = form; vD = transpose( vLW ) * ( ( m * vec4( position, 1. ) ).xyz - cameraPosition ); }`
const FRAG = `varying vec3 vP, vN, vD; varying mat3 vLW; varying vec4 vSoak; varying vec2 vForm;
  vec3 behind( float lod, float wetness ) {
    vec3 d = normalize( vD ), r = refract( d, normalize( vN ), .69 ); vec2 h = r.xz, e; float t, q = vSoak.w;
    if ( q > 0. ) { vec2 k = ( sign( h ) * q - vP.xz ) / ( h + sign( h ) * 1e-4 ); t = max( 0., min( k.x, k.y ) ); e = k.x < k.y ? vec2( sign( h.x ), 0. ) : vec2( 0., sign( h.y ) ); }
    else { t = max( 0., -2. * dot( vP.xz, h ) / max( dot( h, h ), 1e-4 ) ); e = normalize( vP.xz + h * t + 1e-6 ); }
    vec3 n = -vec3( e.x, 0., e.y ), o = refract( r, n, 1.45 ); if ( dot( o, o ) < .01 ) o = reflect( r, n );
    vec3 T = exp( - vSoak.rgb * ( t * wetness + .004 ) );
    return T * textureLod( envMap, envMapRotation * ( vLW * o ), lod ).rgb * envMapIntensity;
  }`
// Light from the surroundings. Portraits use plain mipmaps, blocky when rough, so they average a spiral of samples instead.
const soft = wide => THREE.ShaderChunk.envmap_physical_pars_fragment.replace('#ifdef USE_ENVMAP', `#ifdef USE_ENVMAP
  vec4 soft( vec3 d, float lod ) {
    ${wide ? `d = normalize( d ); vec3 t = normalize( cross( d, abs( d.y ) < .9 ? vec3( 0., 1., 0. ) : vec3( 1., 0., 0. ) ) ), b = cross( d, t ); vec4 sum = vec4( 0. ); float k = lod / ENVMAP_MAX_LOD;
    for ( int i = 0; i < 64; i ++ ) { float a = float( i ) * 2.39996, r = sqrt( ( float( i ) + .5 ) / 64. ) * k * k * 1.3; sum += textureLod( envMap, d + ( t * cos( a ) + b * sin( a ) ) * r, lod * .8 ); }
    return sum / 64.;` : 'return textureLod( envMap, d, lod );'}
  }`).replaceAll('vec4 envMapColor = textureLod( envMap,', 'vec4 envMapColor = soft(')
const NV = 'float nv = saturate( dot( normal, geometryViewDir ) );'
const LUM = 'vec3( .2126, .7152, .0722 )'

function patch(m, name, reps, cutout) {
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT).replace('#include <project_vertex>', VMAIN)
    s.fragmentShader = s.fragmentShader.replace('#include <envmap_physical_pars_fragment>', soft(cutout) + '\n' + FRAG)
    for (const [a, b] of reps) s.fragmentShader = s.fragmentShader.replace(a, b)
  }
  m.customProgramCacheKey = () => name
  return m
}
// cutout: the bottle alone over a transparent page, so pale glass and drinks let some of the page through.
export function bottleMaterials(studio, cutout = false) {
  const side = (studio ? 's' : 'r') + (cutout ? 'c' : ''), see = a => cutout ? [['#include <opaque_fragment>', `diffuseColor.a = ${a};\n#include <opaque_fragment>`]] : [], std = o => new THREE.MeshStandardMaterial(o), glassy = (m, name, reps) => patch(m, name, reps, cutout)
  return {
    dark: glassy(std({ transparent: cutout, roughness: studio ? .05 : .2, envMapIntensity: studio ? 1 : 1.1 }), 'dark' + side, [['#include <lights_fragment_end>', `#include <lights_fragment_end>
      ${NV} float wet = 1. - smoothstep( vForm.x - .001, vForm.x, vP.y );
      reflectedLight.indirectDiffuse *= .02;
      float open = 1. - smoothstep( 20., 60., vSoak.y ), rise = clamp( vP.y / vForm.x, 0., 1. );   // open: pale drink, light crosses the bottle
      float most = max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ) + 1e-4, thick = 1.1 * ( 1. / max( nv, .26 ) - 1. );
      vec3 wall = mix( pow( diffuseColor.rgb, vec3( 1. + .8 * pow( 1. - nv, 2. ) ) ), pow( diffuseColor.rgb / most, vec3( 1. + .2 * thick ) ) * pow( most, 1. + thick ), open );   // darker towards the edge, in the same hue
      totalEmissiveRadiance += wall * behind( mix( 2.5, 1.5, open ), wet ) * mix( 1., 1.12 - .3 * rise * wet, open );
      totalEmissiveRadiance += ${studio ? "0." : ".55"} * open * wall * soft( envMapRotation * ( vLW * normalize( vN ) ), 5. ).rgb * envMapIntensity;   // pale wine gathers the light of the room
      totalEmissiveRadiance += diffuseColor.rgb * ( .05 + 1.3 * pow( 1. - nv, 2.2 ) ) * saturate( vSoak.y * .01 - .6 ) * wet * soft( envMapRotation * ( vLW * normalize( vN ) ), 5. ).rgb * envMapIntensity;   // green of the wall itself, thicker towards the edge
      `], ...see( `1. - open * .5 * dot( wall, ${LUM} )` )]),
    clear: glassy(std({ roughness: studio ? .03 : .08, transparent: true, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1 }), 'clear' + side, [
      ['#include <lights_fragment_end>', `#include <lights_fragment_end>
      float nv = abs( dot( normal, geometryViewDir ) ), base = smoothstep( .0105, .0065, vP.y );
      reflectedLight.indirectDiffuse *= 0.; vec3 seen = behind( 1.5, 0. );
      totalEmissiveRadiance += seen * vec3( .80, .86, .82 ) * mix( 1., .55, pow( 1. - nv, 2. ) ) * mix( 1., .35 + .5 * smoothstep( .0, .011, vP.y ), base );`],
      ['#include <opaque_fragment>', `diffuseColor.a = saturate( .015 + .8 * pow( 1. - nv, 2.6 ) + .7 * base + dot( totalSpecular, ${LUM} ) );\n#include <opaque_fragment>`]]),
    liquid: glassy(std({ transparent: cutout, roughness: .06, envMapIntensity: 1 }), 'liquid' + side, [['#include <lights_fragment_end>', `#include <lights_fragment_end>
      ${NV} float top = smoothstep( vForm.x - .0026, vForm.x - .0008, vP.y ), up = step( .9, vN.y );
      reflectedLight.indirectDiffuse *= 0.; reflectedLight.indirectSpecular *= .2 + .8 * up;
      vec3 deep = behind( 2.5, ${studio ? '1.' : '.4'} ); float q = vSoak.w, across = q > 0. ? abs( abs( vN.x ) > abs( vN.z ) ? vP.z : vP.x ) / q : 0.;
      float height = clamp( ( vP.y - .009 ) / ( vForm.x - .009 ), 0., 1. );             // light pools low and in the middle, corners go deep
      deep = pow( deep, vec3( 1. ) + vec3( .10, .32, .5 ) * ( pow( across, 4. ) * 1.6 + height * .9 ) ) * ( 1.12 - .30 * height - .30 * pow( across, 5. ) );
      totalEmissiveRadiance += deep * mix( .5, 1., smoothstep( .0, .45, nv ) ) * mix( 1., .5, top * ( 1. - up ) ) * mix( 1., .8, smoothstep( .03, .009, vP.y ) );`], ...see( '1. - .7 * exp( - max( vSoak.r, max( vSoak.g, vSoak.b ) ) * .07 )' )]),
    cap: glassy(std({ roughness: .44, metalness: studio ? .35 : .25, envMapIntensity: studio ? 1.3 : 1 }), cutout ? 'capc' : 'cap', [['#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      if ( vForm.x > 0. ) { // tin capsule: two pressed rings, a side pleat and faint creases
        float y = vP.y - vForm.y, a = atan( vP.x, - vP.z ), g = 0.;
        for ( int i = 0; i < 2; i ++ ) { float u = ( y + .0205 + float( i ) * .0032 ) / .0006; g += u * exp( - u * u ) * .9; }
        float by = vP.y * 1900.; g += ( fract( sin( floor( by ) * 12.9898 ) * 43758.5453 ) - .5 ) * .22 * max( 0., 1. - fwidth( by ) );   // turned on a lathe
        float s = ( abs( a ) - 1.95 - .03 * sin( vP.y * 300. ) ) / .035, c = step( a, 0. ) * s * exp( - s * s ) * .7;
        float f = .012 * sin( vP.y * 900. + 3. * sin( a * 5. ) ) * sin( a * 9. + vP.y * 260. );
        vec3 side = normalize( vec3( vP.z, 0., - vP.x ) ), dn = ( abs( vN.y ) < .5 ? 1. : 0. ) * ( vec3( 0., g + f, 0. ) + side * ( c + f ) );
        normal = normalize( normal + mat3( viewMatrix ) * ( vLW * dn ) );
      }`], ['#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nmetalnessFactor = max( metalnessFactor, vForm.x - 1. );`], ['#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor += .02 * sin( vP.y * 700. + 4. * sin( atan( vP.x, vP.z ) * 6. ) );`]]),
  }
}
export function labelMaterial(map, cols, studio, cutout = false) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: .85, envMapIntensity: studio ? 1.15 : .8, alphaTest: .5 })   // labels cut to a shape
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float cell; uniform float cols;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nfloat row = floor( ( cell + .5 ) / cols ); vMapUv = ( vec2( cell - row * cols, cols - 1. - row ) + mix( vec2( .004 ), vec2( .996 ), uv ) ) / cols;')
    if (cutout) s.fragmentShader = s.fragmentShader.replace('#include <envmap_physical_pars_fragment>', soft(true))
    s.uniforms.cols = { value: cols }
  }
  m.customProgramCacheKey = () => cutout ? 'labelc' : 'label'
  return m
}

// list: [{ l: look, m: Matrix4 }] -> one draw per shape and part. Owns its geometries, not the materials.
// back: material of the labels behind; without it they are left out, as on the shelves, where nobody sees them.
export function buildBottles(list, mats, label, segs, back) {
  const group = new THREE.Group(), kinds = new Map()
  list.forEach((b, cell) => { const k = b.l.f.side || b.l.image || b.l.f.capFrom !== b.l.f.usual ? cell : `${b.l.shape}:${b.l.clear}:${b.l.stopper}`; kinds.has(k) || kinds.set(k, []); kinds.get(k).push({ ...b, cell }) })
  const inst = (own, size, fn) => new THREE.InstancedBufferAttribute(new Float32Array(own.flatMap(fn)), size)
  for (const own of kinds.values()) {
    const { clear, stopper, f } = own[0].l, P = parts(own[0].l, segs, !!back), color = new THREE.Color()
    for (const part in P) {
      const g = P[part], im = new THREE.InstancedMesh(g, part === 'label' ? label : part === 'back' ? back : part === 'glass' ? (clear ? mats.clear : mats.dark) : mats[part], own.length)
      own.forEach((b, i) => {
        im.setMatrixAt(i, b.m)
        if (part === 'cap') im.setColorAt(i, color.set(b.l.cap)); else if (part === 'glass' && !clear) im.setColorAt(i, color.setRGB(...b.l.glass))
      })
      if (part === 'label' || part === 'back') g.setAttribute('cell', inst(own, 1, b => [b.cell]))
      else {
        g.setAttribute('soak', inst(own, 4, b => part === 'glass' && clear ? [0, 0, 0, f.square > 2 ? f.r : 0] : [...b.l.soak.map(v => v * (b.l.rich ?? 1)), f.square > 2 ? f.r - .001 : 0]))
        g.setAttribute('form', inst(own, 2, b => part === 'cap' ? [stopper ? 0 : 1 + b.l.metal * .9, f.h] : [f.level, f.h]))
      }
      if (part === 'glass' && clear) im.renderOrder = 2
      im.computeBoundingSphere(); group.add(im)
    }
  }
  return group
}
export const freeBottles = g => { for (const o of g.children) { o.geometry.dispose(); o.dispose() } g.removeFromParent() }

// Photo studio: pale room, a tall soft light to the left, a strip to the right and black cards that draw the glass edges.
export function studioScene() {
  const s = new THREE.Scene(), add = (g, c, k, x, y, z) => { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m) }
  s.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ece9e4').multiplyScalar(.85), side: THREE.BackSide })))
  add(new THREE.CircleGeometry(5.5, 40), '#fffaf4', 1.3, 0, -1, -14)                 // glow behind the bottle
  for (const [i, k] of [1.5, 2.6, 3.9, 5.4, 7].entries()) { const n = 1 - i * .012; add(new THREE.PlaneGeometry(3.4 - i * .7, 11 - i * .5), '#fffaf3', k, -6.4 * n, 1 * n, 6.8 * n) }   // brighter towards its middle
  add(new THREE.PlaneGeometry(.8, 7), '#fff1df', 6, 8.5, 1.5, 3.2)
  for (const x of [-1, 1]) add(new THREE.PlaneGeometry(3.2, 14), '#0b0a09', 1, x * 9, 0, -1.8)
  add(new THREE.PlaneGeometry(14, 6), '#3b352e', 1, 0, -9, 3)
  return s
}
