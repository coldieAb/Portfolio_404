// GLSL for the slide.
//
// 1. ATLAS draws 16 cell shapes once, at start-up, into a texture.
// 2. CELL draws thousands of them as instanced quads. Each pixel adds *stain amounts*
//    (haematoxylin, eosin, light green, orange G) into a floating point buffer.
// 3. COMPOSITE turns stain into light. Brightfield uses Beer-Lambert absorption, so
//    overlapping cells darken the way real stained glass does. Darkfield lights the
//    places where stain changes quickly, which is what scatters light in a real
//    darkfield microscope.

export const ATLAS_FRAG = /* glsl */ `
in vec2 vUv;
// Every shape parameter is worked out in atlas.ts. Keeping loops and branches out of
// this shader takes a cold compile on Windows from several seconds to a blink.
uniform vec4 uEdge[9];                 // outline, one segment per entry: from.xy, to.xy
uniform float uRound;
uniform vec3 uFold[2];                 // fold line: normal x, normal y, distance from centre
uniform vec4 uNuc;                     // centre x, y, radius, stretch
uniform vec3 uNucB;                    // rotation, wobble, phase
uniform vec3 uLobe[4];                 // x, y, radius
uniform vec4 uBody;                    // base thickness, cloudiness, wrinkles, rim
uniform vec3 uTone;                    // halo tightness, chromatin scale, dots
uniform vec2 uOff;
uniform sampler2D uGrain;
out vec4 o;

float n(vec2 p) { return texture(uGrain, p / 16. + uOff).r; }

float body(vec2 p) {
  float d = 1e3, s = 1.;
  for (int i = 0; i < 9; i++) {
    vec2 a = uEdge[i].xy, b = uEdge[i].zw;
    vec2 e = b - a, w = p - a;
    vec2 c = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-6), 0., 1.);
    d = min(d, dot(c, c));
    vec3 t = vec3(step(a.y, p.y), step(p.y, b.y - 1e-7), step(e.y * w.x, e.x * w.y));
    float k = t.x + t.y + t.z;
    s *= (k > 2.5 || k < .5) ? -1. : 1.;
  }
  return s * sqrt(d) - uRound;
}

float cover(float d) { return smoothstep(.007, -.007, d); }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }

void main() {
  vec2 p = (vUv * 2. - 1.) * 1.06;
  vec2 q = p
    + .150 * (vec2(n(p * 1.7), n(p * 1.7 + 5.3)) - .5)
    + .034 * (vec2(n(p * 7. + 2.1), n(p * 7. + 9.4)) - .5);

  // A thin sheet of cytoplasm folds over at its edge like paper. Reflect across the
  // fold line to find the flap that now lies on top of the sheet.
  float d0 = body(q);
  float bend = .05 * (n(q * 3.) - .5);
  float s0 = dot(q, uFold[0].xy) - uFold[0].z + bend;
  float s1 = dot(q, uFold[1].xy) - uFold[1].z - bend;
  float f0 = max(body(q - 2. * s0 * uFold[0].xy), max(s0, s1));
  float f1 = max(body(q - 2. * s1 * uFold[1].xy), max(s0, s1));
  float sheet = max(d0, max(s0, s1));
  float sil = min(sheet, min(f0, f1));

  vec2 e = p - uNuc.xy;
  float ang = atan(e.y, e.x);
  float cr = cos(uNucB.x), sr = sin(uNucB.x);
  e = mat2(cr, sr, -sr, cr) * e;
  float nd = length(e * vec2(1., uNuc.w)) - uNuc.z * (1. + uNucB.y * (sin(ang * 3. + uNucB.z) + .6 * sin(ang * 5. - uNucB.z * 2.)));
  float lobes = 1e3;
  lobes = smin(lobes, length(q - uLobe[0].xy) - uLobe[0].z, .14);
  lobes = smin(lobes, length(q - uLobe[1].xy) - uLobe[1].z, .14);
  lobes = smin(lobes, length(q - uLobe[2].xy) - uLobe[2].z, .14);
  lobes = smin(lobes, length(q - uLobe[3].xy) - uLobe[3].z, .14);
  nd = min(nd, lobes);

  float cloud = n(q * 2.1 + 3.);
  float ridge = 1. - abs(2. * n(q * 3.3 + 7.) - 1.);
  float pleat = 1. - abs(2. * n(vec2(q.x * .9 + q.y * .5, q.y * 5. - q.x * 3.) + 11.) - 1.);
  float base = uBody.x + uBody.y * cloud + uBody.z * (.75 * pow(ridge, 9.) + .55 * pow(pleat, 12.));
  float rim = uBody.w * (exp(-abs(sheet) * 24.) + .8 * exp(-abs(min(f0, f1)) * 32.));
  float dens = cover(sheet) * (base + rim) + (cover(f0) + cover(f1)) * base * .82
    + (exp(-abs(s0) * 70.) + exp(-abs(s1) * 70.)) * cover(d0) * .30;
  dens *= 1. - .34 * exp(-pow(max(nd, 0.) * uTone.x, 2.));

  // Fine grain: keratohyalin dots in the sheet, chromatin in the nucleus
  float speck = smoothstep(.70, .80, n(q * 21. + 4.)) * smoothstep(.62, .12, length(p - uNuc.xy)) * uTone.z;
  float detail = mix(.5 + .5 * speck, n(p * uTone.y), step(nd, 0.));

  o = vec4(dens / 2.6, clamp(.5 - nd * 2., 0., 1.), clamp(.5 - sil * 2., 0., 1.), detail);
}`;

export const NOISE_FRAG = /* glsl */ `
in vec2 vUv;
out vec4 o;
float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// Tileable value noise, four octaves
float tn(vec2 p, float per) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  #define H(x) h12(mod(i + x, per) + per * 3.7)
  return mix(mix(H(vec2(0)), H(vec2(1, 0)), f.x), mix(H(vec2(0, 1)), H(vec2(1, 1)), f.x), f.y);
}
void main() {
  float a = tn(vUv * 16., 16.) * .5 + tn(vUv * 32., 32.) * .27 + tn(vUv * 64., 64.) * .15 + tn(vUv * 128., 128.) * .08;
  o = vec4(a, h12(floor(vUv * 256.) + 3.), 0., 1.);
}`;

export const CELL_VERT = /* glsl */ `
layout(location = 0) in vec4 aPlace;   // x, y, radius, rotation (world px)
layout(location = 1) in vec4 aStain;   // eosin, light green, orange G, haematoxylin
layout(location = 2) in vec4 aMisc;    // atlas tile, depth -1..1, phase, presence
uniform vec3 uCam;                     // world x, world y, scale
uniform vec2 uView;                    // css px
uniform float uTime;
uniform vec4 uPtr;                     // world x, world y, radius, push
uniform float uFocus;                  // 0 sharp, 1 fully out of focus
out vec2 vTile;
flat out vec4 vStain;
flat out vec4 vMisc;                   // blur, presence, detail amount, hue shift

void main() {
  vec2 quad = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float ph = aMisc.z * 6.2831853;
  vec2 c = aPlace.xy + 5. * vec2(sin(uTime * .23 + ph), cos(uTime * .19 + ph * 1.7));

  vec2 d = c - uPtr.xy;
  float f = exp(-dot(d, d) / (uPtr.z * uPtr.z));
  c += normalize(d + 1e-3) * f * uPtr.w * (.4 + .6 * (1. - smoothstep(20., 160., aPlace.z)));

  float a = aPlace.w + .05 * sin(uTime * .11 + ph * 3.) + f * .2 * sign(d.x) * step(.01, uPtr.w);
  mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
  float depth = aMisc.y;
  float k = uCam.z * (1. + depth * .09);
  vec2 s = (c - uCam.xy) * k + r * (quad * aPlace.z * 1.06) * k;

  gl_Position = vec4(s / (uView * .5) * vec2(1., -1.), 0., 1.);
  if (aMisc.w < .004) gl_Position = vec4(2., 2., 2., 1.);

  vec2 tile = vec2(mod(aMisc.x, 4.), floor(aMisc.x / 4.));
  vTile = (tile + quad * .5 + .5) / 4.;
  vStain = aStain;
  float px = aPlace.z * k;
  float shift = smoothstep(.62, .98, fract(aMisc.z * 7.31)) * step(30., aPlace.z);
  vMisc = vec4(abs(depth) * 1.2 * smoothstep(60., 300., px) + uFocus * 5., aMisc.w, smoothstep(120., 420., px), shift);
}`;

export const CELL_FRAG = /* glsl */ `
in vec2 vTile;
flat in vec4 vStain;
flat in vec4 vMisc;
uniform sampler2D uAtlas;
uniform sampler2D uGrain;
out vec4 o;                            // stain amounts: H, E, LG, OG

void main() {
  vec4 t = texture(uAtlas, vTile, vMisc.x);
  float soft = .004 + .022 * vMisc.x;
  float sil = (.5 - t.b) * .5;
  float w = max(fwidth(sil) * .8, soft);
  float inside = smoothstep(w, -w, sil);
  if (inside < .003) discard;
  float nd = (.5 - t.g) * .5;
  float wn = max(fwidth(nd) * .8, soft * .8);
  float nuc = smoothstep(wn, -wn, nd);

  float grain = mix(.5, texture(uGrain, vTile * 13.).r, vMisc.z);
  float cyt = t.r * 2.6 * inside * (.78 + .44 * grain);
  cyt *= 1. + (t.a - .5) * .5 * (1. - nuc);

  float membrane = exp(-abs(nd) * 90.) * .35 * inside;
  float chroma = .62 + .72 * mix(t.a, grain, .35 * vMisc.z);
  float h = (nuc * chroma + membrane * nuc) * vStain.a + cyt * .035;

  vec2 local = fract(vTile * 4.) - .5;
  float blush = vMisc.w * smoothstep(.40, .06, length(local) + .22 * (t.r - .3));
  vec3 mixd = mix(vStain.xyz, vStain.yxz * vec3(.9, .7, 1.), blush);
  o = vec4(h, cyt * mixd) * vMisc.y;
}`;

export const COMPOSITE_FRAG = /* glsl */ `
in vec2 vUv;
uniform sampler2D uAcc;                // stain amounts
uniform sampler2D uGrain;
uniform vec2 uView;                    // css px
uniform vec3 uCam;
uniform float uTime;
uniform float uDark;                   // 0 brightfield, 1 darkfield
uniform vec4 uGain;                    // per-stain strength
uniform vec4 uSlide;                   // slide rect: centre x, y, half w, half h (world px)
uniform vec4 uCover;                   // cover slip rect
uniform float uLabel;                  // width of the frosted label end, world px (negative: at the top)
uniform vec4 uLens;                    // css px x, y, radius, strength
uniform vec4 uRip[4];                  // css px x, y, age, strength
uniform float uSplit;                  // -1 none, else css px x: right side shows the model view
uniform float uBlur;
uniform float uFade;
out vec4 o;

const vec3 H = vec3(.92, .86, .34);
const vec3 E = vec3(.05, .78, .40);
const vec3 L = vec3(.98, .20, .30);
const vec3 G = vec3(.05, .42, 1.02);

float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

vec4 stain(vec2 uv) { return texture(uAcc, uv) * uGain; }

vec4 stainBlur(vec2 uv, float b) {
  if (b < .02) return stain(uv);
  vec2 r = b * 14. / uView;
  vec4 s = stain(uv) * .2;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * .785398 + .3;
    s += stain(uv + r * vec2(cos(a), sin(a)) * (i % 2 == 0 ? 1. : .55)) * .1;
  }
  return s;
}

void main() {
  vec2 px = vec2(vUv.x, 1. - vUv.y) * uView;          // css px, y down
  vec2 bend = vec2(0.);
  float glint = 0.;

  // Ripples travel through the mounting medium when the slide is tapped
  for (int i = 0; i < 4; i++) {
    if (uRip[i].w <= 0.) continue;
    vec2 d = px - uRip[i].xy;
    float l = length(d), front = uRip[i].z * 620.;
    float w = exp(-pow((l - front) / 46., 2.)) * uRip[i].w * exp(-uRip[i].z * 2.1);
    bend += d / max(l, 1.) * w * 18.;
    glint += w * .5;
  }

  // The lens: magnifies and switches to what the model sees
  vec2 ld = px - uLens.xy;
  float lr = length(ld);
  float inLens = uLens.w * smoothstep(uLens.z, uLens.z - 1.5, lr);
  if (uLens.w > .001 && lr < uLens.z) {
    float t = lr / uLens.z;
    bend -= ld * (.34 * (1. - pow(t, 5.)) - .10 * pow(t, 9.)) * uLens.w;
  }
  float model = inLens;
  if (uSplit >= 0.) model = max(model, step(uSplit, px.x));

  vec2 sp = px + bend;
  vec2 uv = vec2(sp.x, uView.y - sp.y) / uView;
  vec2 world = (sp - uView * .5) / uCam.z + uCam.xy;

  // Slide geometry
  float r = 26.;
  float dS = box(world - uSlide.xy, uSlide.zw, r) * uCam.z;
  float dC = box(world - uCover.xy, uCover.zw, 14.) * uCam.z;
  float onSlide = smoothstep(.8, -.8, dS);
  float onCover = smoothstep(.8, -.8, dC);
  vec2 lo = uSlide.xy - uSlide.zw;
  float dL = uLabel > 0. ? world.x - (lo.x + uLabel) : world.y - (lo.y - uLabel);
  float onLabel = smoothstep(.8, -.8, dL * uCam.z) * onSlide;

  vec4 s = stainBlur(uv, uBlur);
  s *= smoothstep(3., -3., dC);
  vec2 e = 1.15 / uView;
  vec4 sx = stain(uv + vec2(e.x, 0.)) - stain(uv - vec2(e.x, 0.));
  vec4 sy = stain(uv + vec2(0., e.y)) - stain(uv - vec2(0., e.y));
  float cyt = s.g + s.b + s.a;
  vec2 grad = vec2(dot(sx.gba, vec3(1.)), dot(sy.gba, vec3(1.)));
  float edge = length(grad);
  float nedge = length(vec2(sx.r, sy.r));

  float vig = length((px - uView * .5) / max(uView.x, uView.y));
  float g = texture(uGrain, px / 256.).g - .5;

  // Brightfield
  vec3 lamp = mix(vec3(.972, .982, .974), vec3(.906, .936, .930), smoothstep(.12, .72, vig));
  vec3 table = vec3(.835, .872, .864) * (1. - .18 * smoothstep(.2, .8, vig));
  vec3 glass = lamp * mix(.985, 1., onCover);
  vec3 od = s.r * H + s.g * E + s.b * L + s.a * G;
  vec3 light = glass * exp(-od);
  // relief: folds catch a little light from the upper left
  light += (grad.x * -.10 + grad.y * .10) * .55 * onCover;

  // Darkfield
  vec3 hueSum = s.r * vec3(.46, .44, 1.) * .9 + s.g * vec3(1., .40, .62) + s.b * vec3(.30, .93, .86) + s.a * vec3(1., .66, .28);
  vec3 hue = hueSum / max(s.r * .9 + cyt, 1e-3);
  vec3 night = mix(vec3(.030, .034, .066), vec3(.012, .013, .028), smoothstep(.0, .8, vig));
  vec3 dark = night * mix(.86, 1., onCover)
    + hue * (min(edge * 1.9, .95) * (.62 + .38 * dot(grad / max(edge, 1e-3), vec2(.6, -.8))) + min(cyt, 2.6) * .15)
    + vec3(.62, .64, 1.) * min(nedge * .75, .8) + vec3(.34, .33, .92) * min(s.r, 1.6) * .22;

  // What the model sees: outlines and filled nuclei on plain paper
  float line = smoothstep(.10, .34, edge / (1. + cyt * .5));
  float nline = smoothstep(.10, .5, s.r);
  vec3 cls = s.g > max(s.b, s.a) ? vec3(.90, .28, .47) : s.a > s.b ? vec3(.93, .52, .12) : vec3(.07, .52, .50);
  vec3 paper = mix(vec3(.985, .99, .985), vec3(.045, .05, .10), uDark);
  vec3 ink = mix(vec3(.11, .10, .28), vec3(.86, .88, 1.), uDark);
  vec3 seen = mix(paper, mix(paper, cls, .16), smoothstep(.05, .3, cyt));
  seen = mix(seen, cls, line * .95);
  seen = mix(seen, ink, nline);

  vec3 col = mix(light, dark, uDark);
  col = mix(col, seen, model);

  // Glass edges, label and table
  vec3 frost = mix(vec3(.995, .998, .996), vec3(.105, .112, .185), uDark) + (texture(uGrain, world / 90.).r - .5) * .035;
  col = mix(col, frost, onLabel);
  float rimS = exp(-abs(dS + 1.6) * .75), rimC = exp(-abs(dC) * 1.3) * onSlide * (1. - onLabel);
  col = mix(col, mix(vec3(1.), vec3(.50, .58, .84), uDark), rimS * mix(.95, .62, uDark));
  col = mix(col, mix(vec3(.70, .79, .77), vec3(.34, .40, .62), uDark), rimC * .55);
  vec3 off = mix(table, vec3(.018, .020, .040), uDark);
  float shade = exp(-max(box(world - uSlide.xy - vec2(10., 26.) / uCam.z * .9, uSlide.zw, r) * uCam.z, 0.) / 34.);
  off *= 1. - shade * mix(.20, .5, uDark);
  col = mix(off, col, onSlide);

  // Lens rim
  if (uLens.w > .001) {
    float rim = exp(-abs(lr - uLens.z) * 1.1);
    float side = .5 + .5 * dot(normalize(ld + 1e-3), vec2(-.55, -.83));
    col = mix(col, mix(vec3(.11, .10, .28), vec3(.92, .95, 1.), uDark), rim * uLens.w * (.55 + .35 * side));
    col += (1. - uDark) * .0 + smoothstep(uLens.z - 16., uLens.z, lr) * inLens * side * .07;
  }

  col += glint * mix(vec3(.10), vec3(.16, .20, .34), uDark);
  col += g * mix(.016, .020, uDark);
  o = vec4(mix(mix(vec3(.955, .967, .960), vec3(.020, .022, .044), uDark), col, uFade), 1.);
}`;

/** Copies one patch of the stain buffer into a tiny target the classifier can read. */
export const PATCH_FRAG = /* glsl */ `
in vec2 vUv;
uniform sampler2D uAcc;
uniform vec4 uRect;                    // uv origin, uv size
out vec4 o;
void main() {
  vec4 s = vec4(0.);
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++)
    s += texture(uAcc, uRect.xy + (vUv + (vec2(x, y) - 1.) / 96.) * uRect.zw);
  o = min(s / 9. * vec4(.55, .5, .5, .5), 1.);
}`;
