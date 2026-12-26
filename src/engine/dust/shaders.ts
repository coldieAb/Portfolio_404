// The dust: every grain is pulled by a spring towards a target, and light (or ink, on paper) adds up.
import { LOOSE } from './shapes';

/** How many small groups the dust can form around other content, and how many of them are large. */
export const NODES = 9;
export const BIG_NODES = 5;
export const SIGNS = 9;
export const CLEARS = 8;

const NOISE = /* glsl */ `
vec4 perm(vec4 x) { return mod(((x * 34.) + 1.) * x, 289.); }
// Simplex noise, Ian McEwan and Ashima Arts
float snoise(vec3 v) {
  const vec2 C = vec2(1. / 6., 1. / 3.);
  vec3 i = floor(v + dot(v, C.yyy)), x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz), l = 1. - g;
  vec3 i1 = min(g.xyz, l.zxy), i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx, x2 = x0 - i2 + C.yyy, x3 = x0 - .5;
  i = mod(i, 289.);
  vec4 p = perm(perm(perm(i.z + vec4(0, i1.z, i2.z, 1)) + i.y + vec4(0, i1.y, i2.y, 1)) + i.x + vec4(0, i1.x, i2.x, 1));
  vec4 j = p - 49. * floor(p / 49.), x_ = floor(j / 7.), y_ = floor(j - 7. * x_);
  vec4 x = (x_ * 2. + .5) / 7. - 1., y = (y_ * 2. + .5) / 7. - 1., h = 1. - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy), b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2. + 1., s1 = floor(b1) * 2. + 1., sh = -step(h, vec4(0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy, a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x), p1 = vec3(a0.zw, h.y), p2 = vec3(a1.xy, h.z), p3 = vec3(a1.zw, h.w);
  vec4 n = 1.79284291400159 - .85373472095314 * vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3));
  p0 *= n.x; p1 *= n.y; p2 *= n.z; p3 *= n.w;
  vec4 m = max(.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.);
  m *= m;
  return 42. * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}`;

const GRAIN = /* glsl */ `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aVel;
layout(location = 2) in vec4 aSeed;
layout(location = 3) in vec4 aShape0;
layout(location = 4) in vec4 aShape1;
layout(location = 5) in vec4 aShape2;
layout(location = 6) in vec4 aShape3;
layout(location = 7) in vec4 aSign;
uniform int uSel;
uniform float uTime, uShape, uSigns, uNodes;
vec4 chosen() { return uSel == 0 ? aShape0 : uSel == 1 ? aShape1 : uSel == 2 ? aShape2 : aShape3; }
// Grains leave one after the other, so a shape builds up instead of popping
float late(float t) { return smoothstep(0., 1., t * 1.7 - aSeed.w * .7); }
/** Which small group a grain belongs to, or -1. */
int group() {
  if (aSeed.w > .62) return -1;
  return aSeed.x < .85 ? int(aSeed.x / .17) : ${BIG_NODES} + min(3, int((aSeed.x - .85) / .0375));
}`;

export const STEP_VERT = /* glsl */ `
${GRAIN}
out vec3 vPos;
out vec3 vVel;
uniform float uDt, uSince, uScale, uSnap, uZoom;
uniform vec3 uAt;       // where the large shape stands
uniform vec2 uTilt;
uniform vec4 uPose;     // height, slope, place in the noise, width
uniform vec4 uPointer;  // x, y, radius, force
uniform vec2 uDrag;     // pointer velocity
uniform vec4 uBurst;    // x, y, radius, force
uniform vec2 uFlow;     // how far the page moved since the last step
uniform vec2 uCarry;    // the same, for grains that belong to something on the page
uniform vec4 uSign[${SIGNS}]; // x, y, size
uniform vec4 uNode[${NODES}]; // x, y, radius
${NOISE}

/** At rest: a sheet of dust, bent hard enough to fold over itself. The folds are where it gets bright. */
vec3 home() {
  vec2 q = aSeed.xy * 2. - 1.;
  float t = uTime * .05 + uPose.z;
  vec3 a = vec3(q.x * 1.25, q.y * .75, 0.);
  vec3 n = vec3(snoise(a + vec3(0, 0, t)), snoise(a * 1.1 + vec3(7.3, 1.7, t * 1.2)), snoise(a * .9 + vec3(2.1, 9.2, t)));
  vec3 p = vec3((q.x * 5.4 + 1.5) * uPose.w, q.y * 1.15 + q.x * uPose.y + uPose.x, 0.) + n * vec3(1.5 * uPose.w, 1.35, 2.1);
  p += (aSeed.zww - .5) * .1 * (1. + 9. * pow(aSeed.z, 14.));
  p.x += sin(t * 2. + q.y * 2.) * .15;
  return p;
}
vec3 shape(vec4 s) {
  vec3 p = s.xyz;
  if (s.w > ${(LOOSE - 0.5).toFixed(1)}) {
    float t = fract(uTime * .16 + aSeed.z);
    p += vec3(.62, -.74, .5) * t * t * 1.15 + vec3(aSeed.x - .5, aSeed.y * .3, aSeed.w - .5) * .3 * t;
  }
  if (uSel == 3) {
    // The picture comes back from left to right
    float done = smoothstep(0., .5, uSince * 1.5 - (p.x * .5 + .7) - aSeed.x * .25);
    p += (aSeed.xyz - .5) * vec3(1.5, 1.3, 2.4) * (1. - done);
  }
  float a = uTilt.x, b = uTilt.y;
  p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
  p.yz = mat2(cos(b), -sin(b), sin(b), cos(b)) * p.yz;
  return uAt + p * uScale;
}
/** A small globe of evenly spaced dots, slowly turning. */
vec3 globe(int g) {
  float count = g < ${BIG_NODES} ? 210. : 26.;
  float id = floor(aSeed.y * count);
  float y = 1. - 2. * (id + .5) / count, r = sqrt(max(0., 1. - y * y)), a = id * 2.399963 + uTime * .35;
  vec3 d = vec3(cos(a) * r, y, sin(a) * r);
  d.xy = mat2(.94, -.342, .342, .94) * d.xy;
  return vec3(uNode[g].xy, 0.) + d * uNode[g].z + (aSeed.zxz - .5) * uNode[g].z * .03;
}

void main() {
  vec4 s = chosen();
  float m = s.w < -.5 ? 0. : late(uShape);
  vec3 to = mix(home(), shape(s), m);
  float held = m;
  float carried = 0.;
  if (uSigns > 0. && aSign.w > -.5) {
    vec4 at = uSign[int(aSign.z + .5)];
    float k = late(uSigns);
    to = mix(to, vec3(at.xy + aSign.xy * at.z, 0.), k);
    held = max(held, k);
  }
  int g = group();
  if (uNodes > 0. && g >= 0) {
    float k = late(uNodes);
    to = mix(to, globe(g), k);
    held = max(held, k);
    carried = k;
  }
  if (uSnap > .5) { vPos = to; vVel = vec3(0); return; }

  // The page moving by takes the dust with it a little, the near grains more than the far ones
  vec3 pos = aPos;
  pos.xy *= mix(1., uZoom, .35 * (1. - held));
  pos.xy += mix(uFlow * mix(.05, .32, aSeed.z), uCarry, carried);

  float k = mix(9., 26., aSeed.y) * mix(.6, 1.6, held), c = 2. * sqrt(k) * .86;
  vec3 f = (to - pos) * k - aVel * c;
  // The pointer works on the screen, so near and far grains react alike
  float persp = 10. / (10. - pos.z);
  vec2 d = pos.xy * persp - uPointer.xy;
  float l = length(d) + 1e-4, q = exp(-l * l / (uPointer.z * uPointer.z));
  f.xy += (d / l * uPointer.w + vec2(-d.y, d.x) / l * uPointer.w * .55 + uDrag * 5.) * q;
  f.z += uPointer.w * q * (aSeed.z - .5) * 1.4;
  vec2 e = pos.xy * persp - uBurst.xy;
  float r = length(e) + 1e-4;
  vec3 v = aVel + f * uDt;
  v += uBurst.w * exp(-r * r / (uBurst.z * uBurst.z)) * vec3(e / r, (aSeed.x - .5) * 2.) * (.4 + aSeed.z * 1.4);
  vPos = pos + v * uDt;
  vVel = v;
}`;

export const STEP_FRAG = /* glsl */ `out vec4 o; void main() { o = vec4(0); }`;

export const GRAIN_VERT = /* glsl */ `
${GRAIN}
out vec4 vCol;
uniform vec2 uLens;  // the camera: focal length over aspect, focal length
uniform float uPx, uSize, uLit, uGain;
uniform vec3 uLow, uHigh, uSpark, uTint, uSignCol[${SIGNS}], uNodeCol[${NODES}];
void main() {
  float away = max(1., 10. - aPos.z), persp = 10. / away;
  gl_Position = vec4(aPos.xy * uLens, .5 * away, away);
  vec4 s = chosen();
  float m = late(uShape), on = s.w < -.5 ? 0. : 1.;

  float near = smoothstep(-2.5, 2., aPos.z);
  vec3 rest = mix(uLow, uHigh, near);
  rest = mix(rest, uSpark, step(.93, aSeed.w));
  rest += uHigh * .5 * min(1., length(aVel) * .22);
  rest *= (.2 + .62 * near * aSeed.z) * uGain;
  float big = .75 + 1.15 * pow(aSeed.y, 6.) + .5 * near;

  float light = min(s.w, 1.);
  vec3 shaped = mix(uTint, uSpark, smoothstep(.85, 1., light) * .22) * light * (.3 + .5 * aSeed.x) * uLit;
  vec3 col = mix(rest, mix(rest * .3, shaped, on), m);
  float size = mix(big, mix(big, .95 + .5 * aSeed.y, on), m);

  if (uSigns > 0.) {
    float k = late(uSigns);
    int i = int(aSign.z + .5);
    vec3 c = aSign.w < -.5 ? rest * .4 : uSignCol[i] * aSign.w * (.25 + .4 * aSeed.x);
    col = mix(col, c, k);
    size = mix(size, .85 + .3 * aSeed.y, k);
  }
  int g = group();
  if (uNodes > 0. && g >= 0) {
    float k = late(uNodes);
    col = mix(col, uNodeCol[g] * (.13 + .3 * smoothstep(-.6, .6, aPos.z)) * (g < ${BIG_NODES} ? 1. : .5), k);
    size = mix(size, 1.05 + .5 * aSeed.x, k);
  }
  float px = uSize * uPx * persp * size;
  // Points smaller than a pixel get fainter instead, so nothing flickers
  gl_PointSize = max(px, 1.2);
  vCol = vec4(col, min(1., px * px / 1.44));
}`;

export const GRAIN_FRAG = /* glsl */ `
in vec4 vCol;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - .5);
  o = vec4(vCol.rgb * smoothstep(.5, .16, d) * vCol.a, 1);
}`;

export const DOWN_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uStep;
void main() {
  vec3 c = texture(uTex, vUv).rgb * .25;
  for (int i = 0; i < 4; i++) {
    vec2 d = vec2(i & 1, i >> 1) * 2. - 1.;
    c += texture(uTex, vUv + d * uStep).rgb * .125;
    c += texture(uTex, vUv + (i < 2 ? vec2(d.x, 0) : vec2(0, d.x)) * 2. * uStep).rgb * .0625;
  }
  o = vec4(min(c, vec3(12)), 1);
}`;

export const UP_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uStep;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 4.;
  for (int i = 0; i < 4; i++) {
    vec2 d = vec2(i & 1, i >> 1) * 2. - 1.;
    c += texture(uTex, vUv + d * uStep).rgb;
    c += texture(uTex, vUv + (i < 2 ? vec2(d.x, 0) : vec2(0, d.x)) * uStep).rgb * 2.;
  }
  o = vec4(c / 16. * .85, 1);
}`;

/** In the dark the dust is light on black. On paper the same amounts are ink that takes light away. */
export const FINISH_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex, uGlow;
uniform float uDark, uFade, uSoft;
uniform vec2 uView, uBloom;            // bloom in the dark, bloom on paper
uniform vec3 uNight, uPaper;
uniform vec4 uClear[${CLEARS}];        // centre x, y and half size, css px
uniform vec4 uDim[${CLEARS / 4}];      // how much stays, one number for each
uniform int uClears;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main() {
  vec3 c = texture(uTex, vUv).rgb + texture(uGlow, vUv).rgb * mix(uBloom.y, uBloom.x, uDark);
  c *= uFade;
  vec2 p = vec2(vUv.x, 1. - vUv.y) * uView;
  float keep = 1.;
  for (int i = 0; i < uClears; i++) {
    vec2 q = abs(p - uClear[i].xy) - uClear[i].zw;
    float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
    keep = min(keep, mix(uDim[i >> 2][i & 3], 1., smoothstep(-uSoft * .3, uSoft, d)));
  }
  vec3 night = (1. - exp(-c * 1.2)) * keep;
  night = uNight * (1. - night) + night;
  vec3 paper = uPaper * exp(-c * keep);
  o = vec4(mix(paper, night, uDark) + (grain(gl_FragCoord.xy) - .5) / 255., 1);
}`;
