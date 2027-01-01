import { FOIL, paintFoil, relief } from './foil.js'
import { drawLabel, openLabel } from './labels.js'
import { LIGHT, SHOULDER } from './light.js'
import { look } from './look.js'
import { frame, TILT } from './portraits.js'
import { radiusAt } from './shapes.js'

// A small path tracer for one bottle: real glass walls, drink with a level, thick base, tin and paper under studio lights.
// It runs once per bottle and the picture is kept, so it can take the time the live cellar cannot.
const SCALE = 2700, SAMPLES = 72, ENOUGH = 24, PATIENCE = 900       // pixels per metre; samples per pixel, and the least when the device needs longer than this many ms
const ROWS = 1024

const VERT = `#version 300 es
void main() { gl_Position = vec4( vec2( gl_VertexID & 1, gl_VertexID >> 1 ) * 4. - 1., 0., 1. ); }`
const TRACE = `precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D side, paper, grain; uniform vec4 view; uniform vec2 size; uniform vec3 form, label, wall, drink, tin, haze; uniform vec4 base; uniform float metal, square, stopper, seed, tilt, gleam; out vec4 color;
// form: height, where the capsule starts, level of the drink. label: bottom, top, half angle. base: punt height, punt radius, glass under the drink, wall.
const float PI = 3.14159265, EPS = 2e-5;
uint state; float rnd() { state = state * 747796405u + 2891336453u; uint w = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u; return float( ( w >> 22u ) ^ w ) / 4294967296.; }
float noise( vec2 p ) { return textureLod( grain, ( p + .5 ) / 256., 0. ).r; }                                                      // a table: computed noise doubled the time to compile

// ---- shape: a turned outline, read from a table: outer radius, its slope, inner radius, its slope
vec4 at( float y ) { float t = clamp( y / form.x, 0., 1. ) * ${ROWS - 1}.; int i = int( min( floor( t ), ${ROWS - 2}. ) ); return mix( texelFetch( side, ivec2( i, 0 ), 0 ), texelFetch( side, ivec2( i + 1, 0 ), 0 ), t - float( i ) ); }
float power( float y ) { return square > 2. ? mix( square, 2., smoothstep( label.y + .012, label.y + .032, y ) ) : 2.; }
float around( vec3 p, float n ) { return n > 2. ? pow( pow( abs( p.x ), n ) + pow( abs( p.z ), n ), 1. / n ) : length( p.xz ); }
float punt( float q ) { float k = max( 0., 1. - q * q / ( base.y * base.y ) ); return base.x * k * ( 2. - k ) * .5 * ( 1. + k ); }
float outer( vec3 p, float q, vec4 s ) { return max( ( q - s.x ) / sqrt( 1. + s.y * s.y ), max( ( punt( q ) - p.y ) * .7, p.y - form.x ) ); }
float inner( vec3 p, float q, vec4 s ) { return max( ( q - s.z ) / sqrt( 1. + s.w * s.w ), ( punt( q ) + base.z - p.y ) * .7 ); }
vec3 turned( vec3 p, float n, float slope ) { vec3 g = n > 2. ? vec3( sign( p.x ) * pow( abs( p.x ) + 1e-6, n - 1. ), 0., sign( p.z ) * pow( abs( p.z ) + 1e-6, n - 1. ) ) : vec3( p.x, 0., p.z ); g = normalize( g + vec3( 1e-9 ) ); return normalize( vec3( g.x, -slope, g.z ) ); }
vec3 under( vec3 p, float q ) { float d = ( punt( q + 1e-4 ) - punt( q - 1e-4 ) ) / 2e-4; return normalize( vec3( p.x / max( q, 1e-5 ) * d, -1., p.z / max( q, 1e-5 ) * d ) ); }

${LIGHT}
#ifdef SEAL
${FOIL}uniform float loose;
bool capped( vec3 p ) { return foilAt( atan( p.x, p.z ) / 6.2831853, p.y ).a > .5; }
#else
bool capped( vec3 p ) { return p.y > form.y; }
#endif
float fresnel( float c, float ratio ) { float k = 1. - ratio * ratio * ( 1. - c * c ); if ( k < 0. ) return 1.; k = sqrt( k ); float a = ( ratio * c - k ) / ( ratio * c + k ), b = ( c - ratio * k ) / ( c + ratio * k ); return .5 * ( a * a + b * b ); }

vec4 sheet( vec3 p ) { if ( p.y < label.x || p.y > label.y ) return vec4( 0. ); float a = square > 2. ? p.x / label.z : atan( p.x, p.z ) / label.z; if ( abs( a ) > 1. || p.z < 0. ) return vec4( 0. ); vec2 at = vec2( a * .5 + .5, ( p.y - label.x ) / ( label.y - label.x ) ); if ( textureLod( paper, at, 0. ).a < .5 ) return vec4( 0. ); vec4 c = texture( paper, at, -.7 );
  c.rgb = max( c.rgb + .7 * dot( c.rgb - texture( paper, at, 1.6 ).rgb, vec3( .2126, .7152, .0722 ) ), 0. ); return c; }                    // small print stays crisp when the bottle is small; same hues

vec3 capsule( vec3 p, vec3 d, vec3 n, float q ) {
  float a = atan( p.x, p.z ), y = p.y, g = 0., f = 0.; bool top = p.y > form.x - 4e-5; if ( top ) n = vec3( 0., 1., 0. );
  if ( ! top ) {
    if ( stopper < .5 ) for ( int i = 0; i < 2; i ++ ) { float u = ( y - form.x + .0205 + float( i ) * .0032 ) / .0005; g += u * exp( - u * u ) * .55; }
    g += ( noise( vec2( a * 2., y * 2600. ) ) - .5 ) * .30 + ( noise( vec2( a * 3., y * 900. ) ) - .5 ) * .16 + ( noise( vec2( a * 5., y * 210. ) ) - .5 ) * .06; f = ( noise( vec2( a * 9., y * 90. + 7. ) ) - .5 ) * .07;
    n = normalize( n + vec3( 0., g, 0. ) + normalize( vec3( p.z, 0., -p.x ) ) * f );
  }
  float c = max( 0., -dot( d, n ) ), edge = pow( 1. - c, 5. ); vec3 r = reflect( d, n ), F = mix( vec3( .05 ), tin, metal ); F += ( 1. - F ) * edge * .6;
  vec3 shine = light( p, r, .50 ) * .75 + light( p, r, .18 ) * .25; shine = mix( shine, vec3( .62 ), .25 * metal ) * mix( .45, 1., smoothstep( .1, .75, c ) );
  vec3 body = tin * matt( p, n ) * ( 1. - metal * .72 );
  float foot = smoothstep( .0009, 0., p.y - form.y );
  return ( body + F * shine * mix( .8, 1.05, metal ) ) * ( 1. - .35 * foot );
}
vec3 print( vec3 p, vec3 d, vec3 n, vec4 ink ) {
  float a = atan( p.x, p.z ) * length( p.xz ); vec2 m = vec2( a, p.y ) * 1000.; float e = .22;                             // paper fibres, in millimetres
  #define FIBRE( v ) ( noise( ( v ) * 1.5 ) * .55 + noise( ( v ) * 3.7 + 9. ) * .45 )
  vec2 b = vec2( FIBRE( m + vec2( e, 0. ) ) - FIBRE( m - vec2( e, 0. ) ), FIBRE( m + vec2( 0., e ) ) - FIBRE( m - vec2( 0., e ) ) );
  vec3 across = normalize( vec3( p.z, 0., -p.x ) ); n = normalize( n - ( across * b.x + vec3( 0., b.y, 0. ) ) * .16 );
  vec3 r = reflect( d, n ); float F = .035 + .5 * pow( 1. - max( 0., -dot( d, n ) ), 5. );
  float rim = min( min( p.y - label.x, label.y - p.y ), ( label.z - abs( square > 2. ? p.x : atan( p.x, p.z ) ) ) * ( square > 2. ? 1. : length( p.xz ) ) );
  return ink.rgb * matt( p, n ) * mix( .80, 1., smoothstep( 0., .0005, rim ) ) + F * gleam * light( p, r, .45 ) * .25;
}

vec4 trace( vec3 o, vec3 d ) {
  float t = 0., q, n; vec4 s; vec3 p; bool hit = false;
  // outside: walk to the first surface
  float near = o.z - .06; o += d * near;
  for ( int i = 0; i < 90; i ++ ) { p = o + d * t; n = power( p.y ); q = around( p, n ); s = at( p.y );
#ifdef SEAL
    if ( loose > 0. && p.y > form.y ) { float a = atan( p.x, p.z ) / 6.2831853; s.x += loose * .002 * foilRough( a, form.x - p.y ).z * foilAt( a, p.y ).a; }
#endif
    float k = outer( p, q, s ); if ( k < EPS ) { hit = true; break; } t += k * .92; if ( t > .16 ) break; }
  if ( ! hit ) return vec4( 0. );
  vec3 N = p.y > form.x - 4e-5 ? vec3( 0., 1., 0. ) : p.y < punt( q ) + 4e-5 && q < s.x - 2e-4 ? under( p, q ) : turned( p, n, s.y );
#ifdef SEAL
  if ( capped( p ) ) { float a = atan( p.x, p.z ) / 6.2831853; vec4 c = foilAt( a, p.y ); return vec4( foilColor( p, d, N, form.x, a, c.rgb / c.a ), 1. ); }
#else
  if ( capped( p ) ) return vec4( capsule( p, d, N, q ), 1. );
#endif
  vec4 ink = sheet( p ); if ( rnd() < ink.a ) return vec4( print( p, d, N, ink ), 1. );
  // moulded glass is never perfectly even
  vec2 m = vec2( atan( p.x, p.z ) * 2.2, p.y * 22. ); vec3 W = normalize( N + ( vec3( noise( m + 3. ), noise( m * 1.3 + 40. ), noise( m + 90. ) ) - .5 ) * .035 );
  float c = max( 1e-3, -dot( d, W ) ), F = fresnel( c, 1. / 1.52 ); vec3 tint = haze * ( .75 + .5 * smoothstep( -.02, .24, p.y ) ), R0 = reflect( d, W ), sum = F * min( light( p, R0, 0. ), vec3( 14. ) ) * mix( 1., .12, smoothstep( .1, -.6, R0.z ) ), T = vec3( 1. - F );
  float shade = 1.; if ( sheet( p + vec3( 0., .0009, 0. ) ).a > .5 || sheet( p - vec3( 0., .0004, 0. ) ).a > .5 ) shade = .75; T *= shade;
  d = refract( d, W, 1. / 1.52 ); int medium = 0; o = p + d * 6. * EPS;                                                    // 0 glass, 1 drink, 2 air inside
  float alpha = 1.;
  for ( int bounce = 0; bounce < 14; bounce ++ ) {
    t = 0.; float A, B, L = 1.; int what = 0;
    for ( int i = 0; i < 150; i ++ ) {
      p = o + d * t; n = power( p.y ); q = around( p, n ); s = at( p.y ); A = outer( p, q, s ); B = inner( p, q, s ); L = medium == 0 ? 1. : abs( p.y - form.z );
      float k = medium == 0 ? min( -A, B ) : min( -B, L ); if ( k < EPS ) { what = medium == 0 ? ( -A < B ? 1 : 2 ) : ( -B < L ? 2 : 3 ); break; } t += k * .92;
    }
    if ( what == 0 ) what = medium == 0 ? 1 : 2;
    T *= exp( - ( medium == 0 ? wall : medium == 1 ? drink : vec3( 0. ) ) * t );
    if ( max( T.r, max( T.g, T.b ) ) < .004 ) break;
    float from = medium == 0 ? 1.52 : medium == 1 ? 1.345 : 1., to; int next; vec3 G;
    if ( what == 1 ) {                                                                                                      // leaving the bottle
      bool dark = capped( p ); vec4 back = dark ? vec4( 1. ) : sheet( p );                                                                  // under the capsule the light of the neck bounces around
      if ( back.a > .5 ) { sum += T * ( dark ? vec3( 1.9 ) : mix( vec3( .5 ), back.rgb, .35 ) ) * .34 * matt( p, vec3( 0., 0., 1. ) ); T = vec3( 0. ); break; }
      G = p.y > form.x - 4e-5 ? vec3( 0., 1., 0. ) : p.y < punt( q ) + 6e-5 && q < s.x - 2e-4 ? under( p, q ) : turned( p, n, s.y ); to = 1.; next = 3;
    } else if ( what == 2 ) {
      G = p.y < punt( q ) + base.z + 8e-5 ? under( p, q ) : turned( p, n, s.w );
      if ( medium == 0 ) { next = p.y < form.z ? 1 : 2; to = next == 1 ? 1.345 : 1.; } else { next = 0; to = 1.52; }
    } else { G = vec3( 0., 1., 0. ); next = 3 - medium; to = next == 1 ? 1.345 : 1.; }
    if ( dot( d, G ) > 0. ) G = -G;
    float R = fresnel( min( 1., -dot( d, G ) ), from / to );
    if ( rnd() < R ) { d = reflect( d, G ); }
    else {
      d = refract( d, G, from / to );
      if ( next == 3 ) {                                                                                                    // out: the studio, or the page behind clear glass
        float pale = min( T.r, min( T.g, T.b ) ) / max( .001, max( T.r, max( T.g, T.b ) ) ), open = .78 * smoothstep( .1, -.6, d.z ) * smoothstep( .75, .95, pale ) * smoothstep( .3, .8, T.g );
        sum += T * min( light( p, d, .04 ), vec3( 1.7 ) ) * ( 1. - open ); alpha = 1. - open * dot( T, vec3( .2126, .7152, .0722 ) ) * smoothstep( .85, .5, abs( d.x ) ); T = vec3( 0. ); break;
      }
      medium = next; if ( p.y > label.y && stopper < .5 ) d = normalize( d + ( vec3( rnd(), rnd(), rnd() ) - .5 ) * .14 );                       // neck and shoulder are never cast so evenly that they focus the light
    }
    o = p + d * 6. * EPS;
  }
  if ( T.r > 0. ) sum += ( 1. - F ) * shade * tint;                                                                          // light lost inside still makes the drink glow a little
  return vec4( min( sum, vec3( 6. ) ), alpha );
}
void main() {
  state = uint( gl_FragCoord.x ) * 1973u + uint( gl_FragCoord.y ) * 9277u + uint( seed ) * 26699u; rnd();
    vec2 j = vec2( fract( seed * .754877666 + rnd() * .02 ), fract( seed * .569840291 + rnd() * .02 ) ), v = ( gl_FragCoord.xy - .5 + ( j - .5 ) * 1.1 + .5 ) / size;
    vec2 s = mix( view.xz, view.yw, v ); float C = cos( tilt ), S = sin( tilt );
    color = trace( vec3( s.x, form.x * .5 + s.y * C + .3 * S, - s.y * S + .3 * C ), vec3( 0., -S, -C ) ) / 64.;
}`
const SHOW = `#version 300 es
precision highp float; uniform highp sampler2D sum; uniform float gain; out vec4 color;
${SHOULDER}void main() { vec4 c = texelFetch( sum, ivec2( gl_FragCoord.xy ), 0 ) * gain; if ( c.a < .002 ) { color = vec4( 0. ); return; }
  vec3 s = shoulder( c.rgb / c.a ); color = vec4( s * c.a, c.a ); }`

const linear = hex => [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 })
const pause = () => new Promise(go => setTimeout(go, 4))

// Outer and inner outline by height, with their slopes.
export function outlineTable(l, bare = false) {
  const { f } = l, wall = l.stopper ? .0032 : .0027, floor = l.clear ? .013 : .006, t = new Float32Array(ROWS * 4), y = i => i / (ROWS - 1) * f.h
  for (let i = 0; i < ROWS; i++) {
    const covered = y(i) >= f.capFrom && !(y(i) > l.foil?.to), r = radiusAt(f, y(i), !l.stopper) + (covered && bare && l.foil ? -.0008 : covered ? l.stopper ? .0045 : f.side ? .0002 : .0006 : 0), low = Math.max(0, 1 - Math.max(0, y(i) - floor) / .008)
    t[i * 4] = r; t[i * 4 + 2] = Math.max(.002, radiusAt(f, Math.max(.007, y(i))) - wall - .004 * low * low)
  }
  // A blower leaves no sharp corner where the shoulder meets the neck.
  const from = Math.ceil(f.shoulder / f.h * ROWS), to = Math.min(Math.floor((f.capFrom - .001) / f.h * ROWS), Math.ceil((f.neckAt + .016) / f.h * ROWS))
  const soften = (k, from, to, n) => { while (n--) for (let i = from, last = t[(from - 1) * 4 + k]; i < to; i++) { const own = t[i * 4 + k]; t[i * 4 + k] = (last + 2 * own + t[(i + 1) * 4 + k]) / 4; last = own } }
  const n = f.side ? 24 : 160; soften(0, from, to, n); soften(2, from, to, n)
  soften(0, Math.ceil(f.capFrom / f.h * ROWS) + 2, ROWS - 1, 24)
  for (let i = 0; i < ROWS; i++) { const edge = 1 - Math.min(1, (f.h - y(i)) / .0045); t[i * 4] -= .0045 * (1 - Math.sqrt(1 - edge * edge)) }
  for (const k of [0, 2]) for (let i = 0; i < ROWS; i++) { const a = Math.max(0, i - 2), b = Math.min(ROWS - 1, i + 2); t[i * 4 + k + 1] = Math.max(-6, Math.min(6, (t[b * 4 + k] - t[a * 4 + k]) / (y(b) - y(a)))) }
  return { data: t, wall, floor }
}

// Draws bottles one at a time over nothing, with real alpha. Takes over the given WebGL2 context; dispose() gives it back.
export async function createPortraitist(canvas, gl) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float targets')
  const later = gl.getExtension('KHR_parallel_shader_compile'), shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s }
  const program = text => { const p = gl.createProgram(), parts = [shader(gl.VERTEX_SHADER, VERT), shader(gl.FRAGMENT_SHADER, text)]; for (const s of parts) gl.attachShader(p, s); gl.linkProgram(p); return { p, parts } }
  const build = async text => {
    const { p, parts } = program(text)
    if (later) while (!gl.getProgramParameter(p, later.COMPLETION_STATUS_KHR) && !gl.isContextLost()) await pause()
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(parts.map(s => gl.getShaderInfoLog(s)).join() || 'no program')
    const at = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const { name } = gl.getActiveUniform(p, i); at[name] = gl.getUniformLocation(p, name) }
    return { p, at }
  }
  const plain = '#version 300 es\n', traces = [build(plain + TRACE)], [, show] = await Promise.all([traces[0], build(SHOW)])   // the one with foil waits until there is a sparkling wine
  const texture = (unit, filter) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? filter : gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t }
  const side = texture(0, gl.NEAREST), paper = texture(1, gl.LINEAR_MIPMAP_LINEAR), sum = texture(2, gl.NEAREST), target = gl.createFramebuffer(), done = async () => {
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush()
    while (!gl.isContextLost() && gl.clientWaitSync(f, 0, 0) === gl.TIMEOUT_EXPIRED) await pause()
    gl.deleteSync(f); if (gl.isContextLost()) throw new Error('context lost')
  }
  texture(3, gl.LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.REPEAT)
  let random = 7; gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from({ length: 65536 }, () => (random = random * 16807 % 2147483647) >> 8 & 255))
  gl.bindVertexArray(gl.createVertexArray()); gl.disable(gl.DEPTH_TEST); gl.disable(gl.DITHER)
  // The foil: its map and the relief, made once.
  const wrap = () => gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); let map, rough
  async function seal(l, at, bare) {
    if (!rough) { const r = relief(); rough = texture(5, gl.LINEAR); wrap(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, r.width, r.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, r.data); map = texture(4, gl.LINEAR); wrap() }
    const { foil } = l, c = document.createElement('canvas'), image = foil.neck?.blob && !bare && await openLabel(foil.neck.blob).catch(() => undefined); c.width = 512; c.height = 1024
    paintFoil(c.getContext('2d', { willReadFrequently: true }), bare && foil.neck ? { ...l, foil: { ...foil, neck: { ...foil.neck, edge: [0, 0].fill(Math.max(...foil.neck.edge)) } } } : l, image, 512, 1024); image?.close?.()
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, map); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); c.width = c.height = 0
    gl.uniform1i(at.foilMap, 4); gl.uniform1i(at.foilRelief, 5); gl.uniform4f(at.uFoil, foil.from, foil.to, foil.turn, l.metal); gl.uniform1f(at.loose, bare ? 0 : 1)
  }
  return {
    /** The last picture lacks a label that could not be opened: not one to keep. */
    unlabelled: false,
    async draw(bottle, scale = SCALE) {
      const l = look(bottle), { f } = l, { width, top, bottom } = frame(f), w = canvas.width = Math.round(width * scale), h = canvas.height = Math.round((top - bottom) * scale)
      const image = l.image && await openLabel(l.image).catch(() => undefined), c = document.createElement('canvas'); c.width = c.height = 1024
      drawLabel(c.getContext('2d', { willReadFrequently: true }), bottle, 0, 0, 1024, image); image?.close(); this.unlabelled = !!l.image && !image
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, paper); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); c.width = c.height = 0
      const trace = await (traces[l.foil ? 1 : 0] ??= build(`${plain}#define SEAL\n${TRACE}`)), table = outlineTable(l, bottle.bare); gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, ROWS, 1, 0, gl.RGBA, gl.FLOAT, table.data)
      gl.activeTexture(gl.TEXTURE2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sum, 0); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      const { p, at } = trace, glass = l.clear ? [3.2, 1.6, 2.6] : l.glass.map(v => -Math.log(Math.min(.98, v)) / (table.wall * 2.1))
      gl.useProgram(p); gl.uniform1i(at.side, 0); gl.uniform1i(at.paper, 1); gl.uniform1i(at.grain, 3); gl.uniform4f(at.view, -width / 2, width / 2, bottom, top); gl.uniform2f(at.size, w, h)
      gl.uniform3f(at.form, f.h, f.capFrom, f.level); const [from, to] = bottle.bare ? [9, 9] : f.label; gl.uniform3f(at.label, from, to, f.square > 2 ? .036 : f.span / 2); gl.uniform3fv(at.wall, glass); gl.uniform3fv(at.drink, l.soak); gl.uniform3fv(at.tin, linear(l.cap)); gl.uniform3fv(at.haze, (l.clear ? l.soak.map(v => .5 * Math.exp(-v * 1.7 * f.r)) : l.glass.map((v, i) => v * Math.exp(-l.soak[i] * f.r))).map(v => v * .5))
      gl.uniform4f(at.base, l.clear ? .003 : .016, f.r * .72, table.floor, table.wall); gl.uniform1f(at.metal, l.metal); gl.uniform1f(at.square, f.square); gl.uniform1f(at.stopper, l.stopper ? 1 : 0); gl.uniform1f(at.tilt, Math.atan(TILT)); gl.uniform1f(at.gleam, 1)
      if (l.foil) await seal(l, at, bottle.bare)
      // As many samples as the device manages without a wait; the page keeps its thread meanwhile.
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); const start = performance.now(); let n = 0
      while (n < SAMPLES && (n < ENOUGH || performance.now() - start < PATIENCE)) { gl.uniform1f(at.seed, n++); gl.drawArrays(gl.TRIANGLES, 0, 3); if (n % 8 === 0) await done() }
      gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(show.p); gl.uniform1i(show.at.sum, 2); gl.uniform1f(show.at.gain, 64 / n); gl.drawArrays(gl.TRIANGLES, 0, 3)
      const blob = await new Promise(go => canvas.toBlob(go, 'image/webp', .9))   // PNG where WebP cannot be written
      if (!blob || gl.isContextLost()) throw new Error('no portrait')
      return blob
    },
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext() },
  }
}
