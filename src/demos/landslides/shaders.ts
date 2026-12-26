// All colours are the page's own tokens, already in display space, so nothing converts them.
// The height field, skyline and speckle come from JavaScript: no loops or noise in here,
// which keeps the first compile short on Windows.
import { N } from './landform';
import { FOLD } from './science';

const n = (v: number) => v.toFixed(6);

/** Height of the flat slab the hills grow out of, and the underside of the block. */
export const FLAT = 0.35;
export const BASE = -1.15;

const COMMON = /* glsl */ `
precision highp float;
uniform vec3 uGlass, uInk, uLow, uHigh, uTeal, uTealFill, uOrange, uOrangeFill, uSheet;
uniform vec3 uSun, uEye;
uniform float uMoist, uDark, uSat;
float saturation(float wet) { return pow(uMoist, 1. - .4 * wet); }
// How far the ground is steeper than it can bear: FS = holds / t, so this is above 0 exactly
// where FS is below 1. It stays smooth on flat ground, where FS itself runs off to infinity.
float over(float t, float m) { return t - (${n(FOLD.a)} * (1. + t * t) + ${n(FOLD.b)} - m * ${n(FOLD.c)}); }
`;

export const groundVertex = /* glsl */ `
in vec3 position;
in vec4 aSkyA, aSkyB;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec4 uSunA, uSunB;
uniform float uGrow, uLift;
out vec3 vPos;
out vec2 vLight;
void main() {
  vec3 p = position;
  p.y = mix(${n(FLAT)}, p.y, uGrow) + uLift;
  vPos = position;
  vLight = vec2(dot(aSkyA, uSunA) + dot(aSkyB, uSunB), 1. - dot(aSkyA + aSkyB, vec4(.125)));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

export const groundFragment = /* glsl */ `
${COMMON}
in vec3 vPos;
in vec2 vLight;
uniform sampler2D uSpeckle, uLand;
uniform float uGrow, uDraw, uScan;
uniform vec3 uRadar;
out vec4 frag;

/** Gradient, wetness and height, through a cubic B-spline. Four filtered reads do the work of sixteen,
    and the edge of a failing slope comes out as a smooth curve instead of a row of facets. */
vec4 land(vec2 at) {
  vec2 p = (at * .1 + .5) * ${n(N - 1)};
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 g = 1. - f;
  vec2 a = g * g * g;
  vec2 d = f * f * f;
  vec2 b = 4. - 6. * f * f + 3. * d;
  vec2 ab = (a + b) / 6.;
  vec2 cd = 1. - ab;
  vec2 lo = (i - .5 + b / (6. * ab)) / ${n(N)};
  vec2 hi = (i + 1.5 + d / (6. * cd)) / ${n(N)};
  return ab.y * (ab.x * texture(uLand, lo) + cd.x * texture(uLand, vec2(hi.x, lo.y)))
       + cd.y * (ab.x * texture(uLand, vec2(lo.x, hi.y)) + cd.x * texture(uLand, hi));
}

void main() {
  vec4 ground = land(vPos.xz);
  vec3 nor = normalize(vec3(-ground.x * uGrow, 1., -ground.y * uGrow));
  float t = length(ground.xy);
  float wet = ground.z;
  float m = saturation(wet);

  // Light
  float open = mix(1., vLight.y, uGrow);
  float sun = max(dot(nor, uSun), 0.) * smoothstep(-.10, .16, uSun.y - vLight.x * uGrow);
  float lit = clamp(.10 + .30 * open * open + sun * .78, 0., 1.);
  vec3 view = normalize(uEye - vPos);
  float gloss = pow(max(dot(nor, normalize(uSun + view)), 0.), 46.);

  vec3 col = mix(uLow, uHigh, lit);

  // Water darkens the ground and gives it a shine, gullies first
  float damp = uMoist * smoothstep(.10, 1.05, m * (.42 + .78 * wet));
  vec3 pool = uTealFill * (.62 + .52 * lit) + uDark * uTeal * .10 * lit;
  col = mix(col, pool, damp * .82);
  col += (gloss * (.05 + .40 * damp)) * mix(vec3(1.), uTeal, uDark * .5) * (1. - .45 * uDark);

  // Mist lies in the low ground
  float mist = smoothstep(1.05, -.05, vPos.y) * .34 * uGrow;
  col = mix(col, mix(uGlass, uTeal, .10 + .08 * uDark), mist);

  // Contours: one line every 2 m, a stronger one every 10 m
  float level = ground.w * 8.;
  float px = max(fwidth(level), 1e-4);
  float id = floor(level + .5);
  float d = abs(level - id) / px;
  float major = 1. - step(.5, mod(id + .25, 5.));
  float line = (1. - smoothstep(.35 + .3 * major, 1.15 + .45 * major, d)) * mix(.30, .62, major);
  line *= 1. - smoothstep(.22, .55, px);
  float turn = fract(atan(vPos.z, vPos.x) * .1591549 + id * .381);
  line *= 1. - smoothstep(uDraw * 1.08 - .08, uDraw * 1.08, turn);

  // Slopes below the safety line
  float o = over(t, m);
  float w = clamp(fwidth(o), 1e-5, .035); // capped, or crests seen edge-on would all light up
  float fail = smoothstep(-w, w, o) * uGrow;
  float rim = (1. - smoothstep(.6, 1.7, abs(o) / w)) * uGrow;
  float near = exp(min(o, 0.) * 26.) * (1. - fail) * uGrow * smoothstep(.0, .2, uMoist);
  float deep = clamp(o * 6., 0., 1.);
  // By day the fill grows richer, not darker, as the slope gets worse. By night it glows.
  vec3 rich = uOrange / max(uOrange.r, .01);
  vec3 hot = mix(uOrangeFill * mix(vec3(1.02), rich, .16 + .26 * deep), mix(uOrangeFill, uOrange, .06 + .50 * deep), uDark);
  hot *= mix(.86 + .30 * lit, .62 + .66 * lit, uDark);
  col = mix(col, uOrangeFill, near * .30);
  col = mix(col, hot, fail);
  vec3 lineColour = mix(uInk, mix(uOrange, uSheet, uDark * .35), fail * .85);
  col = mix(col, lineColour, line * mix(1., .8, uDark));
  col = mix(col, uOrange, rim * .95);

  // Simulated radar: bright where the ground faces the satellite or holds water
  float along = vPos.x * .94 + vPos.z * .34;
  float seen = smoothstep(uScan + .01, uScan - .01, along);
  if (uSat > 0.) {
    vec4 grain = texture(uSpeckle, vPos.xz * .1 + .5);
    float face = max(dot(nor, uRadar), 0.);
    float back = (.035 + .80 * face * face * face * face) * (.40 + .95 * m * (.7 + .3 * wet));
    float grey = pow(clamp(back * (grain.r * 2.6), 0., 1.), .55);
    vec3 sar = mix(vec3(.055, .058, .075), vec3(.95, .96, .97), grey) * mix(1., .86, uDark);
    sar = mix(sar, mix(uOrangeFill, uOrange, uDark * .6) * (.46 + .85 * grey), fail * .74);
    sar = mix(sar, mix(uOrangeFill, uOrange, uDark), rim);
    col = mix(col, sar, seen);
    float beam = exp(-abs(along - uScan) * 9.) + .8 * exp(-abs(along - uScan) * 60.);
    col = mix(col, mix(uTeal, vec3(1.), uDark * .6), clamp(beam, 0., 1.) * .75);
  }

  // A fine bright edge where the block was cut
  vec2 e = (5. - abs(vPos.xz)) / fwidth(vPos.xz);
  float cut = 1. - smoothstep(.6, 1.8, min(e.x, e.y));
  col = mix(col, mix(uSheet, uInk, uDark * .75), cut * .8);

  frag = vec4(col, 1.);
}`;

export const wallVertex = /* glsl */ `
in vec3 position;
in vec4 aCut; // surface height, slope, wetness, 1 at the top
in vec2 aFace;
uniform mat4 viewMatrix, projectionMatrix;
uniform float uGrow, uLift;
out vec3 vPos;
out vec3 vCut;
flat out vec2 vFace;
void main() {
  float top = mix(${n(FLAT)}, aCut.x, uGrow);
  vec3 p = vec3(position.x, mix(${n(BASE)}, top, aCut.w), position.z);
  vPos = p;
  vCut = vec3(top, aCut.yz);
  vFace = aFace;
  p.y += uLift;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

export const wallFragment = /* glsl */ `
${COMMON}
in vec3 vPos, vCut;
flat in vec2 vFace;
uniform float uGrow;
out vec4 frag;
void main() {
  float depth = vCut.x - vPos.y;
  float px = fwidth(vPos.y);
  float facing = dot(vec3(vFace.x, 0., vFace.y), uSun);
  float lit = .30 + .42 * max(facing, 0.) + .10 * facing;

  // Rock: bedding planes that dip gently and run on round the corners
  float bed = vPos.y * 2.1 + vPos.x * .13 - vPos.z * .09 + .20 * sin(vPos.x * .62 + vPos.z * .41);
  bed += .30 * sin(bed * 2.4);
  float k = floor(bed);
  float tone = fract(sin(k * 12.9898) * 43.7585);
  float seam = 1. - smoothstep(.4, 1.4, abs(bed - k - .5) / fwidth(bed) );
  vec3 col = mix(uLow, uHigh, clamp(lit + (tone - .5) * .20, 0., 1.));
  col = mix(col, uInk, (1. - smoothstep(.3, 1.2, min(bed - k, k + 1. - bed) / fwidth(bed))) * .26);
  col = mix(col, uInk, seam * .07);

  // Weathered rock, then the 2 m of soil that can slide
  float rot = .42 + .07 * sin(vPos.x * 1.7 + vPos.z * 2.1);
  float weathered = 1. - smoothstep(rot - px, rot + px, depth);
  col = mix(col, mix(uLow, uHigh, clamp(lit + .20, 0., 1.)), weathered * .72);
  float soil = 1. - smoothstep(.125 - px * .7, .125 + px * .7, depth);

  // Ground water climbs from deep in the rock to the surface
  float deepest = mix(${n(BASE)} + .22, vCut.x, .16);
  float table = mix(deepest, vCut.x, saturation(vCut.z));
  float under = smoothstep(px, -px, vPos.y - table);
  float seep = step(.004, uMoist);
  float fade = exp(-max(table - vPos.y, 0.) * 1.15);
  vec3 water = mix(uTealFill * (.78 + .42 * lit), uTealFill * (.55 + .7 * lit) + uTeal * .06, uDark);
  col = mix(col, water, under * seep * (.16 + .50 * fade));
  float brim = 1. - smoothstep(.5, 1.6, abs(vPos.y - table) / px);

  float fail = smoothstep(-.004, .004, over(vCut.y, saturation(vCut.z))) * uGrow;
  vec3 earth = mix(mix(uLow, uInk, mix(.42, .16, uDark)), uTealFill * (.5 + .5 * lit), under * seep * .55);
  earth = mix(earth, mix(uOrangeFill, uOrange, .35), fail);
  col = mix(col, earth, soil);
  col = mix(col, uTeal, brim * seep * .9 * (1. - fail * soil));

  // Cut edges
  vec2 along = vec2(vFace.x == 0. ? vPos.x : vPos.z, vPos.y);
  float side = (5. - abs(along.x)) / fwidth(along.x);
  float edge = (1. - smoothstep(.4, 1.5, side)) * .55;
  float foot = (1. - smoothstep(.4, 1.5, (vPos.y - (${n(BASE)})) / px)) * .4;
  col = mix(col, mix(uSheet, uInk, uDark * .75), max(edge, foot));

  frag = vec4(col, 1.);
}`;

/** Soft shadow under the floating block. */
export const shadowVertex = /* glsl */ `
in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
out vec2 vAt;
void main() {
  vAt = position.xz;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;
export const shadowFragment = /* glsl */ `
precision highp float;
in vec2 vAt;
uniform vec4 uShade;
uniform vec3 uSun;
out vec4 frag;
void main() {
  vec2 q = abs(vAt + uSun.xz * 1.1) - vec2(3.9);
  float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
  float a = 1. - smoothstep(-1.6, 2.6, d);
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
  frag = vec4(uShade.rgb, clamp(a * a * uShade.a + grain / 255., 0., 1.));
}`;

/** The sheet of light that passes over the hill when the view changes. */
export const sheetVertex = /* glsl */ `
in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
uniform float uScan;
out vec2 vAt;
void main() {
  vAt = position.xy;
  // Same direction as "along" in the ground shader, clipped to the block
  vec2 dir = vec2(.94, .34);
  vec2 side = vec2(-.34, .94);
  vec2 o = dir * uScan;
  vec2 lo = (-5. * sign(side) - o) / side;
  vec2 hi = (5. * sign(side) - o) / side;
  float a = max(lo.x, lo.y);
  float b = max(a, min(hi.x, hi.y));
  vec2 p = o + side * mix(a, b, position.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, position.y, p.y, 1.);
}`;
export const sheetFragment = /* glsl */ `
precision highp float;
in vec2 vAt;
uniform vec3 uTeal;
uniform float uGlow;
out vec4 frag;
void main() {
  float up = clamp(1. - (vAt.y - .2) / 4.4, 0., 1.);
  float ends = smoothstep(0., .06, vAt.x) * smoothstep(1., .94, vAt.x);
  frag = vec4(uTeal, up * up * up * ends * .34 * uGlow);
}`;

export const debrisVertex = /* glsl */ `
in vec3 position;
in vec4 aAt; // where, and size
in vec4 aSpin; // axis, angle
uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 uSun;
out float vLit;
out float vTone;
vec3 turn(vec3 v) { return v * cos(aSpin.w) + cross(aSpin.xyz, v) * sin(aSpin.w) + aSpin.xyz * dot(aSpin.xyz, v) * (1. - cos(aSpin.w)); }
void main() {
  vec3 p = turn(position);
  vLit = dot(normalize(p), uSun) * .5 + .5;
  vTone = fract(aSpin.x * 7.3 + aSpin.y * 3.1);
  gl_Position = projectionMatrix * viewMatrix * vec4(aAt.xyz + p * aAt.w, 1.);
}`;
export const debrisFragment = /* glsl */ `
precision highp float;
in float vLit;
in float vTone;
uniform vec3 uOrange, uOrangeFill, uInk, uLow;
uniform float uDark;
out vec4 frag;
void main() {
  vec3 c = mix(mix(uOrange, uInk, .35 * (1. - uDark)), uOrangeFill, vTone * .7);
  frag = vec4(c * mix(.62, 1.22, vLit), 1.);
}`;
