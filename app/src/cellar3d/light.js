// The studio of the pictures, shared by the labels that turn over them.
export const LIGHT = `// ---- light: two softboxes, a pale wall behind and black flags that draw the edges
float box( vec3 o, vec3 d, vec3 c, vec2 half_, float soft, float blur, float inner_ ) {
  vec3 n = normalize( vec3( 0., .15, 0. ) - c ), r = normalize( cross( vec3( 0., 1., 0. ), n ) ), u = cross( n, r ); float t = dot( c - o, n ) / dot( d, n ); if ( t < 0. || dot( d, n ) > 0. ) return 0.;
  vec3 h = o + d * t - c; vec2 e = abs( vec2( dot( h, r ), dot( h, u ) ) ), w = vec2( soft, .05 ) + blur * t; vec2 k = smoothstep( half_ + w, half_ - w, e ) * half_ / max( half_, w * .8 );
  return k.x * k.y * mix( inner_, 1., smoothstep( half_.x, 0., e.x ) );
}
const vec3 KEY = vec3( -.80, .32, .62 ), RIM = vec3( .86, .30, .10 );
vec3 light( vec3 o, vec3 d, float blur ) {
  float back = smoothstep( -.05, .75, -d.z ), aside = abs( d.x );
  float glow = exp( - 4.2 * ( d.x - .14 ) * ( d.x - .14 ) - .9 * d.y * d.y ) * mix( .62, 1.12, smoothstep( -.02, .24, o.y ) );
  vec3 c = mix( vec3( .17, .165, .16 ) * ( .7 + 1.6 * smoothstep( .1, .9, d.y ) + 1.8 * smoothstep( .1, .7, d.x ) ), vec3( 1.62, 1.58, 1.50 ) * glow, back ) * mix( 1., .06, smoothstep( .30 - blur, .80 + blur, aside ) );
  c = mix( c, vec3( .95, .92, .87 ), smoothstep( .3, .9, -d.y ) );
  c += vec3( 1., .985, .96 ) * 10. * box( o, d, KEY, vec2( .17, .66 ), .11, blur, .30 );
  c += vec3( 1., .97, .93 ) * 8. * box( o, d, RIM, vec2( .07, .66 ), .05, blur, .5 );
  return c;
}
// What a matt surface receives: about 1 when it looks at the camera.
vec3 matt( vec3 p, vec3 n ) { return vec3( .50 + .10 * n.y ) + vec3( 1., .985, .965 ) * ( .66 * max( 0., dot( n, normalize( KEY - p + vec3( .25, 0., .25 ) ) ) ) + .14 * max( 0., dot( n, normalize( RIM - p ) ) ) ); }
`
// Straight colours up to the brightest tenth, then a soft shoulder, as film does.
export const SHOULDER = `vec3 shoulder( vec3 v ) { vec3 s = mix( v, .72 + .28 * ( 1. - exp( ( .72 - v ) / .28 ) ), step( .72, v ) ); s = mix( s * 12.92, 1.055 * pow( max( s, 1e-4 ), vec3( 1. / 2.4 ) ) - .055, step( .0031308, s ) ); return s; }
`
