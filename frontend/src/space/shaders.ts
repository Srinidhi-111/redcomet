// All the GLSL used by the space scene. Sky and planet textures are drawn ONCE on the graphics card
// into a texture, so they cost nothing per frame.

export const quadVert = `varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`

// 3D noise: the same pattern is found for every direction, so a sky or planet has no seams.
const noise = `
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x), mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x), mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 6; i++){ s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }
vec3 dirOf(vec2 uv){
  float lon = (uv.x - .5) * 6.2831853, lat = (uv.y - .5) * 3.1415927;
  return vec3(cos(lat) * sin(lon), sin(lat), -cos(lat) * cos(lon));
}`

// The light nebula band: a soft diagonal cloud with dark dust lanes and a warm glow.
export const skyFrag = `varying vec2 vUv;
${noise}
void main(){
  vec3 d = dirOf(vUv);
  vec3 n = normalize(vec3(-.45, .89, .08));
  vec3 q = d * 2.0;
  vec3 w = vec3(fbm(q * 1.4), fbm(q * 1.4 + 7.3), fbm(q * 1.4 + 3.7));
  float dist = dot(d, n) + (w.x - .5) * .30 + (fbm(q * 3. + w * 1.5) - .5) * .12;
  float band = exp(-dist * dist / .016), wide = exp(-dist * dist / .09);
  float cl = smoothstep(.28, .78, fbm(q * 3.6 + w * 1.6));
  float fine = fbm(q * 11. + w * 2.);
  float lane = smoothstep(.46, .68, fbm(q * 5. + w * 2. + 4.)) * exp(-pow(dist + .012, 2.) / .006);
  vec3 c = vec3(.010, .016, .034);
  c += vec3(.018, .034, .075) * wide * (.5 + fine);
  c = mix(c, vec3(.095, .155, .32), clamp(band * cl * 1.1, 0., 1.));
  vec3 cd = normalize(vec3(.82, .42, -.40));
  float core = exp(-(1. - dot(d, cd)) * 55.);
  c += vec3(.62, .50, .40) * core * (.3 + cl * fine) * .55;
  c += vec3(.35, .46, .72) * pow(fine, 5.) * band * 1.3;
  c *= 1. - lane * .8;
  gl_FragColor = vec4(pow(c, vec3(2.2)), 1.);
}`

// One shader for every planet surface. uMode: 0 = land and ocean, 1 = glowing cracks, 2 = gas giant bands, 3 = craters.
export const planetFrag = `varying vec2 vUv;
uniform vec3 uC[5]; uniform float uP[5]; uniform float uScale; uniform float uBand; uniform float uMode; uniform float uPolar;
${noise}
vec3 ramp(float v){
  vec3 c = uC[0];
  for (int i = 0; i < 4; i++){ float t = clamp((v - uP[i]) / (uP[i+1] - uP[i]), 0., 1.); c = mix(c, uC[i+1], t); }
  return c;
}
// craters: x = dark bowl, y = bright rim
vec2 craters(vec3 p){
  vec3 i = floor(p), f = fract(p); vec2 acc = vec2(0.);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++){
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 o = vec3(hash13(i + g), hash13(i + g + 7.1), hash13(i + g + 13.7));
    float rad = .16 + .3 * hash13(i + g + 3.3);
    float t = length(g + o - f) / rad;
    acc.x = max(acc.x, smoothstep(1., .7, t) * (.5 + .5 * hash13(i + g + 5.5)));
    acc.y = max(acc.y, exp(-pow((t - 1.) * 5., 2.)) * .8);
  }
  return acc;
}
void main(){
  vec3 d = dirOf(vUv);
  if (uMode > .5 && uMode < 1.5){
    float e = pow(max(0., 1. - abs(fbm(d * uScale) - .5) * 14.), 2.);
    gl_FragColor = vec4(e, .35 * e, .43 * e, 1.);
    return;
  }
  if (uMode > 2.5){
    float base = fbm(d * 3.);
    vec2 cr = craters(d * 3.2) * .6 + craters(d * 8.) * .4;
    vec3 col = ramp(clamp(base * 1.5 - .15, 0., 1.));
    col *= 1. - cr.x * .55; col += cr.y * .16;
    gl_FragColor = vec4(col, 1.);
    return;
  }
  if (uMode > 1.5){
    float t = fbm(d * vec3(3., 9., 3.));
    float lat = d.y * uBand + (fbm(d * 3. + 5.) - .5) * .8 + (t - .5) * .35;
    float v = .5 + .5 * sin(lat * 6.2831853);
    v = mix(v, fbm(d * vec3(5., 24., 5.)), .35);
    v = clamp((v - .5) * 1.3 + .5, 0., 1.);
    gl_FragColor = vec4(ramp(v), 1.);
    return;
  }
  vec3 w = vec3(fbm(d * 1.6), fbm(d * 1.6 + 4.3), fbm(d * 1.6 + 9.1));
  float e = fbm(d * uScale + w * 1.3) * .75 + fbm(d * uScale * 3. + w) * .25;
  e = clamp((e - .5) * 2.2 + .5, 0., 1.);
  vec3 col = ramp(e);
  float pol = smoothstep(.80, .93, abs(d.y) + (fbm(d * 6.) - .5) * .15) * uPolar;
  col = mix(col, vec3(.86, .9, .95), pol);
  gl_FragColor = vec4(col, 1.);
}`

// Wispy cloud layer for the ocean world. Used as a see-through map on a second sphere.
export const cloudFrag = `varying vec2 vUv;
${noise}
void main(){
  vec3 d = dirOf(vUv);
  float w = fbm(d * 2. + 3.);
  float c = fbm(d * vec3(2.2, 5.5, 2.2) * 1.6 + w * 1.5);
  c = smoothstep(.5, .78, c);
  gl_FragColor = vec4(vec3(c), 1.);
}`

// A soft cloud puff. Several of these make the nebula you can fly into.
export const puffFrag = `varying vec2 vUv;
uniform float uSeed;
${noise}
void main(){
  vec2 p = vUv * 2. - 1.;
  float r = length(p);
  vec3 q = vec3(p * 1.8, uSeed);
  float w = fbm(q * 1.5);
  float v = fbm(q * 2.6 + w * 2.);
  float m = smoothstep(.28, .8, v) * smoothstep(1., .15, r);
  gl_FragColor = vec4(vec3(m), 1.);
}`

export const galaxyVert = `varying vec2 u;
void main(){ u = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`

// A spiral galaxy drawn on a flat disc: spiral arms, dust lanes, pink star-forming knots, bright core.
export const galaxyFrag = `varying vec2 u;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + 1.), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 7; i++){ s += a * n(p); p = m * p; a *= .53; } return s; }
void main(){
  float r = length(u); if (r > 1.) discard;
  float lr = log(r + .02);
  float tw = lr * 3.6;
  vec2 q = mat2(cos(tw), -sin(tw), sin(tw), cos(tw)) * u;
  float w = fbm(q * 4.) - .5, w2 = fbm(q * 11. + 3.) - .5;
  float a = atan(q.y, q.x) + w * 1.5 + w2 * .6;
  float arm = pow(.5 + .5 * cos(a * 2.), 3.4);
  float minor = pow(.5 + .5 * cos(a * 4. + 1.7), 5.) * .25;
  float arms = clamp(arm + minor, 0., 1.);
  float fall = exp(-r * 2.6) * smoothstep(1., .55, r);
  float clump = smoothstep(.34, .74, fbm(q * 9. + w * 3.));
  float grain = fbm(q * 38.);
  float dust = smoothstep(.42, .68, fbm(q * 13. + w * 4. + 8.)) * pow(.5 + .5 * cos(a * 2. + .95), 3.) * smoothstep(.06, .2, r) * smoothstep(.95, .5, r);
  vec3 c = vec3(.10, .15, .36) * fall * .9;
  c += mix(vec3(.40, .52, .95), vec3(.20, .38, 1.), smoothstep(.1, .6, r)) * arms * (.2 + clump * 1.5) * (.4 + grain * 1.1) * fall * 1.8;
  float knot = smoothstep(.66, .80, fbm(q * 17. + 11.)) * arms * smoothstep(.12, .3, r) * smoothstep(.85, .5, r);
  c += vec3(1., .35, .6) * knot * .8;
  c *= 1. - dust * .95;
  c += vec3(1., .78, .52) * exp(-r * r / .022) * .40 * (.7 + grain * .6) * (1. - dust * .55);
  c += vec3(1., .95, .86) * exp(-r * r / .0018) * .5;
  vec2 g = floor(u * 330.); float st = step(.975 - .05 * arms * fall * 3., h(g)) * smoothstep(.5, 0., length(fract(u * 330.) - .5));
  c += mix(vec3(.65, .78, 1.), vec3(1., .86, .66), step(.65, h(g + 3.))) * st * smoothstep(1., .3, r) * (.3 + h(g + 9.)) * (.3 + arms);
  gl_FragColor = vec4(c, 1.);
}`

export const glowVert = `varying vec3 n; varying vec3 v; varying vec3 w;
void main(){
  n = normalize(normalMatrix * normal); w = normalize(mat3(modelMatrix) * normal);
  vec4 p = modelViewMatrix * vec4(position, 1.); v = -p.xyz; gl_Position = projectionMatrix * p;
}`

export const glowFrag = `uniform vec3 c; uniform vec3 L; uniform float k; varying vec3 n; varying vec3 v; varying vec3 w;
void main(){
  float f = pow(1. - abs(dot(n, normalize(v))), 3.);
  float lit = clamp(dot(w, L) + .45, 0., 1.);
  gl_FragColor = vec4(c * f * lit * k, 1.);
}`
