// The infinite-slope model, the textbook test for a shallow soil slip:
//   FS = [c + (g - m*gw) * z * cos²b * tan(phi)] / [g * z * sin(b) * cos(b)]
// b is the angle of the slope and m the share of the soil that is under water. Dividing top
// and bottom by cos²b leaves only t = tan(b), which is exactly the gradient of the ground,
// so neither the processor nor the graphics card needs any trigonometry.

export const SOIL = {
  /** Cohesion, kPa */
  c: 5,
  /** Friction angle, degrees */
  phi: 32,
  /** Unit weight of the soil, kN/m³ */
  gamma: 19,
  /** Unit weight of water, kN/m³ */
  water: 9.81,
  /** Depth of the soil, m */
  z: 2,
};

const tanPhi = Math.tan((SOIL.phi * Math.PI) / 180);

/** FS = (A * (1 + t²) + B - m * C) / t, with everything constant folded together. */
export const FOLD = {
  a: SOIL.c / (SOIL.gamma * SOIL.z),
  b: tanPhi,
  c: (SOIL.water / SOIL.gamma) * tanPhi,
};

/** Factor of safety for ground with gradient t. Below 1 the slope is predicted to slide. */
export const safety = (t: number, m: number) => (FOLD.a * (1 + t * t) + FOLD.b - m * FOLD.c) / Math.max(t, 1e-3);

/** How full the soil is at one spot. Water gathers in the gullies (wet = 1) before the ridges (wet = 0). */
export const saturation = (moisture: number, wet: number) => Math.pow(moisture, 1 - 0.4 * wet);

export interface Critical {
  /** Vertices that fail at some moisture, the first to go first */
  order: Uint32Array;
  /** The moisture at which each of them fails */
  at: Float32Array;
  /** Vertices in the whole grid */
  total: number;
}

/**
 * The same formula turned round: the moisture at which FS reaches 1, for every point of the
 * grid, sorted. Counting how many lie below the slider gives the share that fails.
 */
export function critical(slope: Float32Array, wet: Float32Array): Critical {
  const all = new Float32Array(slope.length);
  const order: number[] = [];
  for (let i = 0; i < slope.length; i++) {
    const t = slope[i];
    const m = (FOLD.a * (1 + t * t) + FOLD.b - t) / FOLD.c; // the saturation that brings FS to 1
    all[i] = m <= 0 ? 0 : Math.pow(m, 1 / (1 - 0.4 * wet[i]));
    if (m < 1) order.push(i);
  }
  order.sort((a, b) => all[a] - all[b]);
  return { order: Uint32Array.from(order), at: Float32Array.from(order, (i) => all[i]), total: slope.length };
}

/** How many points of the grid are below the safety line at this moisture. */
export function failing({ at }: Critical, moisture: number) {
  let a = 0;
  let b = at.length;
  while (a < b) {
    const k = (a + b) >> 1;
    if (at[k] < moisture) a = k + 1;
    else b = k;
  }
  return a;
}
