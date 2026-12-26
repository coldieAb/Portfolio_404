// The bad camera: takes a sharp chart and returns the small, blurred, noisy picture the network gets to see.
// Same maths as `degrade` in ml/restore/data.py, step for step. tests/restore-parity.mjs compares the two.

/** One degraded pixel covers SCALE x SCALE sharp pixels. */
export const SCALE = 3;
/** Radius of the defocus disc in sharp pixels when the blur control is at 1. */
export const MAX_RADIUS = 6;
/** Longest camera shake the network was trained on, in sharp pixels. */
export const MAX_MOTION = 8;
/** Strongest noise the network was trained on. */
export const MAX_NOISE = 0.03;

export interface Damage {
  /** Defocus, 0 to 1. */
  blur: number;
  /** Length of the camera shake in sharp pixels, 0 to MAX_MOTION. */
  motion: number;
  /** Direction of the shake in degrees. 0 is horizontal, positive turns clockwise, like rotate() in CSS. */
  angle: number;
  /** Standard deviation of the sensor noise, 0 to MAX_NOISE. */
  noise: number;
  /** The same seed always gives the same noise. */
  seed: number;
}

/** A square blur kernel with an odd side. */
interface Kernel {
  side: number;
  data: Float64Array;
}

/** A point that is out of focus lands on the sensor as a flat disc. The rim is anti-aliased. */
function disc(radius: number): Kernel {
  const n = Math.ceil(radius);
  const side = 2 * n + 1;
  const data = new Float64Array(side * side);
  let sum = 0;
  for (let y = -n, i = 0; y <= n; y++) {
    for (let x = -n; x <= n; x++, i++) {
      data[i] = Math.min(1, Math.max(0, radius + 0.5 - Math.sqrt(x * x + y * y)));
      sum += data[i];
    }
  }
  return { side, data: data.map((v) => v / sum) };
}

/** A straight smear, sampled along its length and shared between the nearest four pixels. */
function smear(length: number, degrees: number): Kernel {
  const n = Math.ceil(length / 2) + 1;
  const side = 2 * n + 1;
  const data = new Float64Array(side * side);
  const steps = 4 * Math.ceil(length) + 1;
  const turn = (degrees * Math.PI) / 180;
  for (let i = 0; i < steps; i++) {
    const t = length * (i / (steps - 1) - 0.5);
    const x = n + t * Math.cos(turn);
    const y = n + t * Math.sin(turn);
    const left = Math.floor(x);
    const top = Math.floor(y);
    const fx = x - left;
    const fy = y - top;
    const at = top * side + left;
    data[at] += ((1 - fx) * (1 - fy)) / steps;
    data[at + 1] += (fx * (1 - fy)) / steps;
    data[at + side] += ((1 - fx) * fy) / steps;
    data[at + side + 1] += (fx * fy) / steps;
  }
  return { side, data };
}

/** Two blurs in a row are one blur with a bigger kernel. */
function chain(a: Kernel, b: Kernel): Kernel {
  const side = a.side + b.side - 1;
  const data = new Float64Array(side * side);
  for (let by = 0; by < b.side; by++) {
    for (let bx = 0; bx < b.side; bx++) {
      const v = b.data[by * b.side + bx];
      if (v === 0) continue;
      for (let ay = 0; ay < a.side; ay++) {
        for (let ax = 0; ax < a.side; ax++) {
          data[(by + ay) * side + bx + ax] += v * a.data[ay * a.side + ax];
        }
      }
    }
  }
  return { side, data };
}

/** The generator used across the site: a seed in, an endless row of numbers from 0 to 1 out. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Defocus, then shake, then an area downsample, then sensor noise.
 * `sharp` is w x h with white paper = 1 and ink = 0. The result is w / SCALE x h / SCALE.
 */
export function degrade(sharp: Float32Array, w: number, h: number, damage: Damage): Float32Array {
  let kernel = disc(damage.blur * MAX_RADIUS);
  if (damage.motion > 0) kernel = chain(kernel, smear(damage.motion, damage.angle));

  // Only the part of the kernel that is not zero.
  const n = kernel.side >> 1;
  const stride = w + 2 * n;
  const reach: number[] = [];
  const share: number[] = [];
  kernel.data.forEach((v, i) => {
    if (v === 0) return;
    reach.push(Math.floor(i / kernel.side) * stride + (i % kernel.side));
    share.push(v);
  });
  const offsets = Int32Array.from(reach);
  const weights = Float64Array.from(share);

  // Work on ink, not brightness. Bare paper is then zero, so only the few dark pixels have to be spread out,
  // and everything beyond the edge of the page counts as paper.
  const spread = new Float64Array(stride * (h + 2 * n));
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const ink = 1 - sharp[i];
      if (ink === 0) continue;
      const at = y * stride + x;
      for (let k = 0; k < offsets.length; k++) spread[at + offsets[k]] += ink * weights[k];
    }
  }

  const sw = Math.floor(w / SCALE);
  const sh = Math.floor(h / SCALE);
  const small = new Float32Array(sw * sh);
  const random = mulberry32(damage.seed);
  let spare = 0;
  for (let y = 0, i = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++, i++) {
      let ink = 0;
      for (let v = 0; v < SCALE; v++) {
        const at = (y * SCALE + v + n) * stride + x * SCALE + n;
        for (let u = 0; u < SCALE; u++) ink += spread[at + u];
      }
      let value = 1 - ink / (SCALE * SCALE);
      if (damage.noise > 0) {
        // Box-Muller turns two even numbers into two bell-curve ones. The second is kept for the next pixel.
        if (i % 2 === 0) {
          const r = Math.sqrt(-2 * Math.log(1 - random()));
          const turn = 2 * Math.PI * random();
          value += damage.noise * r * Math.cos(turn);
          spare = r * Math.sin(turn);
        } else {
          value += damage.noise * spare;
        }
      }
      small[i] = Math.min(1, Math.max(0, value));
    }
  }
  return small;
}

/** For every output position along one axis: the first of four input pixels, and their weights. */
function cubicTaps(size: number) {
  const first = new Int32Array(size * SCALE);
  const weights = new Float64Array(size * SCALE * 4);
  const curve = (t: number) => {
    const x = Math.abs(t);
    if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
    return x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0;
  };
  for (let i = 0; i < first.length; i++) {
    const centre = (i + 0.5) / SCALE - 0.5;
    const start = Math.min(size - 4, Math.max(0, Math.floor(centre) - 1));
    first[i] = start;
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += weights[4 * i + k] = curve(start + k - centre);
    for (let k = 0; k < 4; k++) weights[4 * i + k] /= sum;
  }
  return { first, weights };
}

/**
 * Bicubic enlargement by SCALE, the same as Pillow. This is what an ordinary image viewer would show, and what
 * the network has to beat. The result is not clipped, because the network adds its corrections to it.
 */
export function bicubic(small: Float32Array, w: number, h: number): Float32Array {
  const across = cubicTaps(w);
  const down = cubicTaps(h);
  const big = w * SCALE;
  const rows = new Float64Array(big * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < big; x++) {
      const i = y * w + across.first[x];
      const k = 4 * x;
      const t = across.weights;
      rows[y * big + x] = small[i] * t[k] + small[i + 1] * t[k + 1] + small[i + 2] * t[k + 2] + small[i + 3] * t[k + 3];
    }
  }
  const out = new Float32Array(big * h * SCALE);
  for (let y = 0; y < h * SCALE; y++) {
    const i = down.first[y] * big;
    const [a, b, c, d] = down.weights.subarray(4 * y, 4 * y + 4);
    for (let x = 0; x < big; x++) {
      out[y * big + x] = rows[i + x] * a + rows[i + big + x] * b + rows[i + 2 * big + x] * c + rows[i + 3 * big + x] * d;
    }
  }
  return out;
}

/** Sum of squared differences, with `image` clipped to the 0 to 1 a screen can show. */
export function squaredError(image: Float32Array, sharp: Float32Array, offset = 0): number {
  let sum = 0;
  for (let i = 0; i < image.length; i++) {
    const d = Math.min(1, Math.max(0, image[i])) - sharp[offset + i];
    sum += d * d;
  }
  return sum;
}

/** Peak signal-to-noise ratio in decibels. Higher is closer to the original. */
export function psnr(error: number, pixels: number): number {
  return -10 * Math.log10(Math.max(error / pixels, 1e-12));
}
