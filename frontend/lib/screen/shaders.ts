/** GLSL for the layers. Shared helpers first, then one program per kind of object. */
const ground = (x: "" | "2") => /* glsl */ `
uniform sampler2D uBands${x}, uBandsLow${x}, uLevel${x};
uniform float uDur${x};
uniform vec4 uGain${x};   // eased fader/mute/solo per layer
uniform vec4 uLive${x};   // what each layer is doing right now

float bandAt${x}(float t, float v, vec4 mask) {
  float x = t / uDur${x};
  float a = dot(texture2D(uBandsLow${x}, vec2(x, v)), mask);
  float b = dot(texture2D(uBands${x}, vec2(x, v)), mask);
  return mix(a, b, uFine);
}
float loudAt${x}(float t, vec4 mask) {
  // a few taps: contours of rock are smooth even when the music is not
  float x = t / uDur${x}, w = mix(1.1, 0.28, uFine) / uDur${x};
  float s = 0.;
  s += dot(texture2D(uLevel${x}, vec2(x - 2. * w, .5)), mask) * .1;
  s += dot(texture2D(uLevel${x}, vec2(x - w, .5)), mask) * .22;
  s += dot(texture2D(uLevel${x}, vec2(x, .5)), mask) * .36;
  s += dot(texture2D(uLevel${x}, vec2(x + w, .5)), mask) * .22;
  s += dot(texture2D(uLevel${x}, vec2(x + 2. * w, .5)), mask) * .1;
  return s;
}
`;
const common = /* glsl */ `
uniform sampler2D uMarks, uClash;
uniform float uT0, uT1, uPlay, uFine, uSolid, uTime, uSplit, uTotal;
uniform vec4 uBoth;       // how audible a layer is in both songs at once
/** Clash of the masked layer at a time, 0 when either side is faded out. */
float clashAt(float t, vec4 mask) { return dot(texture2D(uClash, vec2(t / uTotal, .5)) * uBoth, mask); }
${ground("")}`;

export const slabVertex = /* glsl */ `
${common}
uniform vec4 uMask;
uniform float uLen, uDepth, uBase, uThick, uRelief, uIndex, uShake, uFrom, uTo, uSlide;
attribute float kind;      // 0 top, 1 front face, 2 far cap, 3 near cap
varying vec3 vNormal2, vWorld;
varying float vT, vV, vH, vKind, vLoud;

float lift(float t, float v) {
  float h = bandAt(t, v, uMask);
  h = pow(h, 1.7);
  float near = exp(-abs(t - uPlay) * mix(.10, .9, uFine));
  h *= 1. + dot(uLive, uMask) * near * 1.1;
  float grey = 0.;
  if (uSolid > .001) grey = pow(bandAt(t, v, vec4(.25)), 1.5) * .8 * step(uIndex, .5);
  float own = h * uRelief * (.12 + .88 * dot(uGain, uMask));
  return mix(own, grey * uRelief, uSolid);
}

void main() {
  float u = position.x, v = position.y;
  float t = mix(uT0, uT1, u);
  if (kind > 1.5) t = kind > 2.5 ? max(uT0, uFrom) : min(uT1, uTo);
  float x = (t - mix(uT0, uT1, .5)) / (uT1 - uT0) * uLen + uSlide;
  float z = (.5 - v) * uDepth;
  float rag = (sin(t * 1.9 + uIndex * 5.) * .5 + sin(t * 4.3 + uIndex * 2.) * .3 + sin(t * 9.7) * .2) * mix(1., .35, uFine);
  float top = uBase + uThick * .5, bottom = uBase - uThick * .5 - rag * .16 * (1. - uSolid);
  float h, y;
  vec3 n;
  if (kind < .5) {
    h = lift(t, v);
    float dt = (uT1 - uT0) / 1100., dv = 1. / 27.;
    float hx = lift(t + dt, v) - lift(t - dt, v), hz = lift(t, min(1., v + dv)) - lift(t, max(0., v - dv));
    n = normalize(vec3(-hx / (2. * dt / (uT1 - uT0) * uLen), 1., hz / (2. * dv * uDepth)));
    y = top + h;
  } else {
    float edge = kind < 1.5 ? 0. : u;
    h = lift(t, edge);
    if (kind > 1.5) z = (.5 - u) * uDepth;
    else z = uDepth * .5;
    y = mix(bottom, top + h, v);
    // a broken face is not flat
    float rough = sin(t * 3.1 + v * 9.) * .5 + sin(t * 7.7 - v * 4.) * .3;
    z += (kind < 1.5 ? (rough * .035 + rag * .13 * (1. - v)) : 0.);
    n = kind < 1.5 ? normalize(vec3(cos(t * 3.1 + v * 9.) * .16, .05, 1.)) : vec3(kind > 2.5 ? -1. : 1., 0., 0.);
  }
  vT = t; vV = v; vH = h; vKind = kind; vNormal2 = n;
  vLoud = loudAt(t, uMask);
  vec4 w = modelMatrix * vec4(x, y, z, 1.);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const slabFragment = /* glsl */ `
${common}
uniform vec4 uMask;
uniform vec3 uColour;
uniform sampler2D uRock;
uniform float uIndex, uCrack, uThick, uLen, uFrom, uTo, uGuest, uFog;
varying vec3 vNormal2, vWorld;
varying float vT, vV, vH, vKind, vLoud;

void main() {
  if (vT < uFrom - .001 || vT > uTo + .001) discard;
  float gain = dot(uGain, uMask), live = dot(uLive, uMask);
  vec3 n = normalize(vNormal2);
  vec2 ruv = vKind < .5 ? vec2(vWorld.x * .16, vWorld.z * .22) : vec2(vWorld.x * .16 + vWorld.z * .1, vWorld.y * .34 + uIndex * .37 * (1. - uSolid));
  float rock = texture2D(uRock, ruv).r;
  float fine = texture2D(uRock, ruv * 3.7).r;
  float stone = mix(rock, fine, .4);

  vec3 key = normalize(vec3(-.25, 1., .55));
  float dif = clamp(dot(n, key), 0., 1.);
  float rim = pow(clamp(1. - abs(dot(n, normalize(cameraPosition - vWorld))), 0., 1.), 3.);
  vec3 grey = vec3(.36, .355, .35);
  vec3 tint = mix(uColour, vec3(dot(uColour, vec3(.33))), .15);
  vec3 deep = pow(tint, vec3(1.45)) * .29 + tint * .02;   // squaring keeps the hue when the stone is in shadow
  vec3 base = mix(deep, grey * .34, uSolid) * pow(stone * 1.62, 1.7);
  base *= mix(.32, 1., gain);

  float ao = vKind < .5 ? mix(.45, 1.15, smoothstep(0., .55, vH)) : mix(mix(.22, 1., uSolid), 1., smoothstep(0., .6, vV));
  vec3 col = base * (dif * 1.5 + .10) * ao + tint * rim * .10 * (1. - uSolid) + base * rim * .4;

  float d = vT - uPlay;
  float past = smoothstep(.02, -.02, d);
  float near = exp(-abs(d) * mix(.35, 1.6, uFine));
  float heat = vKind < .5 ? pow(clamp(vH * 1.5, 0., 1.), 1.4) : pow(bandAt(vT, vV, uMask), 2.2) * .85;
  vec3 glow = uColour * heat * (.10 + .42 * past + near * (.55 + 1.7 * live));
  // the seam along the top of the broken face carries the loudness of the layer
  if (vKind > .5) glow += uColour * smoothstep(.92, 1., vV) * (.10 + vLoud * 1.1) * (.35 + .75 * past + near * live * 2.);
  // pale layers would burn out long before dark ones; give each the same headroom
  glow *= min(1., .58 / max(.2, dot(uColour, vec3(.3, .55, .15))));
  col += glow * gain * (1. - uSolid);

  // playhead: a blade of light through every layer
  float w = (uT1 - uT0) / uLen;
  float blade = smoothstep(w * .045, 0., abs(d));
  col += mix(uColour, vec3(1.), .6) * blade * (1. - uSolid * .55) * (.6 + live);

  // the second song is cut with hatching, as a different rock is drawn on a geologist's section
  if (uGuest > .5 && vKind > .5) col *= .62 + .38 * smoothstep(.32, .5, abs(fract(vWorld.x * 1.5 + vWorld.y * 1.5) - .5) * 1.6);

  // where the two songs fight, the faces that look at each other burn red
  float cl = clashAt(vT, uMask);
  if (cl > .003) {
    float facing = uGuest > .5 ? (vKind < .5 ? .75 : smoothstep(.2, 1., vV)) : (vKind < .5 ? .12 : smoothstep(.8, 0., vV));
    vec3 red = vec3(1., .10, .06);
    col = mix(col, red * (.10 + .9 * dot(col, vec3(.4, .5, .2))), min(1., cl * 1.4) * facing);
    col += red * cl * facing * (.30 + .5 * near + 1.6 * near * live);
  }

  vec4 m = texture2D(uMarks, vec2(vT / uDur, .5));
  if (vKind < .5) col = mix(col, vec3(.85, .8, .72) * .55, m.r * .55 * (1. - uSolid));
  else col = mix(col, vec3(.02), m.r * .8 * (1. - uSolid));
  col += vec3(.5, .46, .4) * m.g * .10 * uFine * (1. - uSolid);

  // fissures between the layers, running outwards from the playhead just before the break
  if (uCrack > 0. && vKind > .5) {
    float wx = vWorld.x + uIndex * 13.;
    float jag = abs(fract(wx * .37) - .5) * .5 + abs(fract(wx * .83 + .3) - .5) * .34 + (texture2D(uRock, vec2(wx * .13, .3)).r - .5) * .5 - .2;
    float line = 1. - smoothstep(0., .055, abs(vV - max(.012, jag * .5)));
    float twig = 1. - smoothstep(0., .03, abs(fract(wx * .29 + vV * .35 * sign(sin(wx))) - .5) * .9);
    line = max(line, twig * smoothstep(.62, .1, vV) * .7);
    float reach = smoothstep(0., .12, uCrack * 1.25 - abs(vWorld.x) / (uLen * .5));
    float hot = line * reach * uCrack;
    col += vec3(1., .52, .14) * hot * 3.2 + vec3(1.) * pow(hot, 3.) * 2.;
  }
  float dist = length(cameraPosition - vWorld) * uFog;   // measured in framings, so a tall screen is not a foggy one
  col = mix(vec3(.004, .0045, .005), col, exp(-pow(dist * mix(.012, .034, uFine), 2.)));
  gl_FragColor = vec4(col, 1.);
}`;

/** The upright sheet of light that stands where a drop is. */
export const gateVertex = /* glsl */ `
uniform float uT0, uT1, uLen, uDepth, uLow, uHigh, uAt;
varying vec2 vUv2;
varying float vX;
void main() {
  float x = (uAt - mix(uT0, uT1, .5)) / (uT1 - uT0) * uLen;
  vUv2 = uv;
  vX = x;
  vec4 w = modelMatrix * vec4(x, mix(uLow, uHigh, uv.y), (uv.x - .5) * uDepth, 1.);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
export const gateFragment = /* glsl */ `
uniform float uShow, uAt, uPlay, uTime, uDur, uFine;
varying vec2 vUv2;
varying float vX;
void main() {
  float ahead = uAt - uPlay;
  vec2 e = min(vUv2, 1. - vUv2);
  float frame = smoothstep(.03, .0, e.x) + smoothstep(.02, .0, e.y);
  float body = pow(1. - vUv2.y, 1.6) * .22 + .04;
  float loom = mix(.7, .25 + 1.5 * exp(-max(ahead, 0.) * .16), uFine);
  float gone = mix(1., smoothstep(-1.2, 0., ahead), uFine);
  float hit = exp(-abs(ahead) * 2.5);
  vec3 c = vec3(1., .54, .12) * (frame * .9 + body) * loom + vec3(1., .85, .6) * hit * (.25 + frame);
  gl_FragColor = vec4(c * uShow * gone, 1.);
}`;

export const shardVertex = /* glsl */ `
uniform float uAge, uSpread;
attribute vec3 origin, velocity, axis;
attribute float size, delay;
varying float vHot;
varying vec3 vN;
mat3 turn(vec3 a, float s, float c) {
  float o = 1. - c;
  return mat3(o*a.x*a.x+c, o*a.x*a.y+a.z*s, o*a.z*a.x-a.y*s, o*a.x*a.y-a.z*s, o*a.y*a.y+c, o*a.y*a.z+a.x*s, o*a.z*a.x+a.y*s, o*a.y*a.z-a.x*s, o*a.z*a.z+c);
}
void main() {
  float a = max(0., uAge - delay);
  float grow = smoothstep(0., .04, a) * (1. - smoothstep(1.3, 2.3, a));
  mat3 r = turn(normalize(axis), sin(a * length(velocity) * 1.7), cos(a * length(velocity) * 1.7));
  vec3 p = origin + velocity * (1. - exp(-a * 1.5)) / 1.5 - vec3(0., 2.6, 0.) * a * a * .5;
  vN = r * normal;
  vHot = exp(-a * 3.2);
  gl_Position = projectionMatrix * viewMatrix * vec4(p + r * position * size * grow, 1.);
}`;
export const shardFragment = /* glsl */ `
varying float vHot;
varying vec3 vN;
void main() {
  float d = clamp(dot(normalize(vN), normalize(vec3(-.25, 1., .55))), 0., 1.);
  gl_FragColor = vec4(vec3(.23, .225, .22) * (d * 1.3 + .12) + vec3(1., .5, .13) * vHot * .9, 1.);
}`;

export const moteVertex = /* glsl */ `
uniform float uTime, uPix, uBurst, uPull;
attribute float seed;
varying float vA;
void main() {
  vec3 p = position;
  p.x += sin(uTime * .05 + seed * 40.) * 1.2 - uPull;
  p.x = mod(p.x + 24., 48.) - 24.;
  p.y += sin(uTime * .09 + seed * 17.) * .7;
  p += normalize(vec3(p.x * .2, sin(seed * 91.), cos(seed * 53.))) * uBurst * (1.5 + seed * 3.);
  vec4 v = viewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * v;
  gl_PointSize = uPix * (1.2 + seed * 2.6 + uBurst * 3.) * 9. / max(1., -v.z);
  vA = (.10 + .32 * fract(seed * 7.3)) * (1. + uBurst * 2.) * smoothstep(1., 4., -v.z);
}`;
export const moteFragment = /* glsl */ `
varying float vA;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  gl_FragColor = vec4(vec3(1., .88, .72) * vA * pow(max(0., 1. - d), 2.), 1.);
}`;

/** One song's layers face-on. `y` is the height above its own floor: the second song hangs from the ceiling, so its floor is up there. */
const paint = (x: "" | "2") => /* glsl */ `
vec4 thickness${x}(float t) {
  vec4 l = vec4(loudAt${x}(t, vec4(1.,0.,0.,0.)), loudAt${x}(t, vec4(0.,1.,0.,0.)), loudAt${x}(t, vec4(0.,0.,1.,0.)), loudAt${x}(t, vec4(0.,0.,0.,1.)));
  l = pow(l, vec4(1.25));
  return (.018 + l * vec4(.27, .27, .24, .30)) * (.10 + .90 * uGain${x}) * mix(1., .56, uStack);
}
/** Height of the whole stack in the last component. */
vec4 paint${x}(float t, float y, float px, float solid) {
  vec4 th = thickness${x}(t);
  float y3 = th.a, y2 = y3 + th.b, y1 = y2 + th.g, y0 = y1 + th.r;   // tops: drums, bass, other, vocals
  float lo, hi; vec3 c; vec4 mask; float gain; float idx;
  if (y < y3)      { lo = 0.; hi = y3; c = uCol[3]; mask = vec4(0.,0.,0.,1.); gain = uGain${x}.a; idx = 3.; }
  else if (y < y2) { lo = y3; hi = y2; c = uCol[2]; mask = vec4(0.,0.,1.,0.); gain = uGain${x}.b; idx = 2.; }
  else if (y < y1) { lo = y2; hi = y1; c = uCol[1]; mask = vec4(0.,1.,0.,0.); gain = uGain${x}.g; idx = 1.; }
  else             { lo = y1; hi = y0; c = uCol[0]; mask = vec4(1.,0.,0.,0.); gain = uGain${x}.r; idx = 0.; }
  if (y < 0. || y >= y0) return vec4(0., 0., 0., y0);
  float d = t - uPlay, past = smoothstep(px, -px, d);
  float live = dot(uLive${x}, mask), near = exp(-abs(d) / (uT1 - uT0) * 60.);
  float v = (y - lo) / max(1e-4, hi - lo);
  float h = (hi - lo) * uSize.y;
  // bedding follows the contour of the layer instead of running flat across it
  float along = vUv2.x * uSize.x / 420. + uScroll, bed = (y * .55 + v * (hi - lo) * .45) * uSize.y / 300. + idx * .31;
  float rock = mix(texture2D(uRock, vec2(along, bed)).r, texture2D(uRock, vec2(along * 3.1, bed * 3.3)).r, .4);
  float ore = pow(bandAt${x}(t, v, mask), 1.6);
  vec3 stone = mix(c, vec3(.42, .41, .40), solid);
  float body = mix(.20 + ore * .95, .30 + .5 * pow(bandAt${x}(t, y / max(.01, y0), vec4(.25)), 1.4), solid);
  vec3 col = stone * body * (rock * 1.35);
  ${x ? "col *= .66 + .34 * smoothstep(.3, .5, abs(fract((vUv2.x * uSize.x + vUv2.y * uSize.y) / 9.) - .5) * 1.6);" : ""}
  // lit from above: top lip catches light, foot of the layer sits in shadow
  float lip = smoothstep(2.6, 0., (hi - y) * uSize.y), foot = smoothstep(min(14., h * .5), 0., (y - lo) * uSize.y);
  col = mix(col, stone * 1.15 + .12, lip * mix(.85, idx < .5 ? .6 : 0., solid));
  col *= 1. - foot * mix(.72, idx > 2.5 ? .7 : 0., solid);
  col *= mix(.50, 1., past) * mix(.35, 1., mix(gain, 1., solid));
  col += c * (ore * .9 + lip * .5) * near * (.25 + live * 2.2) * gain * (1. - solid) * min(1., .55 / max(.2, dot(c, vec3(.3, .55, .15))));
  float cl = clashAt(t, mask);
  vec3 red = vec3(1., .10, .06);
  col = mix(col, red * (.08 + 1.1 * dot(col, vec3(.4, .5, .2))), min(.92, cl * 1.5));
  col += red * cl * (.05 + near * (.3 + live));
  return vec4(col, y0);
}
`;

/** The cross-section: the same layers face-on, drawn per pixel so every contour is sharp. */
export const sectionFragment = /* glsl */ `
${common}
${ground("2")}
uniform vec3 uCol[4];
uniform sampler2D uRock;
uniform vec2 uSize;
uniform float uOpacity, uScroll, uStack, uSlide2, uFrom2, uTo2;
varying vec2 vUv2;
${paint("")}
${paint("2")}
void main() {
  float t = mix(uT0, uT1, vUv2.x), px = (uT1 - uT0) / uSize.x, y = vUv2.y - .055;
  vec3 col = vec3(.0045, .005, .0055);
  float roof = 1. - 36. / uSize.y, top = 0., low = roof;
  if (t >= 0. && t <= uDur) {
    vec4 a = paint(t, y, px, uSolid);
    top = a.w;
    // air above the ground, with a little light spilling off the surface
    if (y >= top) a.rgb = uCol[0] * exp(-(y - top) * uSize.y / 26.) * .035 * (1. - uSolid);
    if (y >= 0.) col += a.rgb;
  }
  float t2 = t - uSlide2;
  if (uStack > .001 && t2 >= uFrom2 && t2 <= uTo2) {
    float hang = roof + (1. - uStack) * .6 - vUv2.y;
    vec4 b = paint2(t2, hang, px, 0.);
    low = roof - b.w;
    if (hang >= 0. && hang < b.w && (y >= top || y < 0.)) col = b.rgb;
    // between them the air glows where they clash
    float any = max(clashAt(t, vec4(1.,0.,0.,0.)), max(clashAt(t, vec4(0.,1.,0.,0.)), clashAt(t, vec4(0.,0.,1.,0.))));
    if (y >= top && hang >= b.w) col += vec3(1., .10, .06) * any * (.035 + .06 * exp(-abs(t - uPlay) / (uT1 - uT0) * 60.));
  }
  gl_FragColor = vec4(col, uOpacity);
}`;
export const quadVertex = /* glsl */ `
varying vec2 vUv2;
void main() { vUv2 = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
