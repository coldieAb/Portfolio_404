// The pictures the dust can form. Each one is a list of points: x, y, z and a brightness.
// Pure data, no WebGL and no DOM, so a worker can do the counting.
import { rng } from '../slide/cells';

export type Rnd = () => number;
type Point = [x: number, y: number, z: number, light: number];
/** `n` is the share of the dust this part gets. */
interface Part {
  n: number;
  at(r: Rnd): Point;
}
/** Shades of grey, 0..1, row by row. */
export interface Grey {
  w: number;
  h: number;
  px: Float32Array;
}

/** Brightness that marks a point as loose, so the renderer lets it run down the slope. */
export const LOOSE = 2;

const TAU = Math.PI * 2;
const gauss = (r: Rnd) => (r() + r() + r() + r() - 2) * 0.7;

/** Deals the dust out over the parts. `used` is how much of it takes part: the rest gets a brightness of -1. */
function cloud(count: number, used: number, parts: Part[], seed: number) {
  const r = rng(seed);
  const out = new Float32Array(count * 4);
  const total = parts.reduce((s, p) => s + p.n, 0);
  let sum = 0;
  const ends = parts.map((p) => (sum += p.n / total));
  for (let i = 0; i < count; i++) {
    if (r() > used) {
      out[i * 4 + 3] = -1;
      continue;
    }
    const t = r();
    const k = ends.findIndex((e) => t <= e);
    out.set(parts[k < 0 ? parts.length - 1 : k].at(r), i * 4);
  }
  return out;
}

const line = (a: number[], b: number[], n: number, w = 0.006, light = 0.9): Part => ({
  n,
  at: (r) => {
    const t = r();
    const p = (k: number) => a[k] + (b[k] - a[k]) * t + (r() + r() - 1) * w;
    return [p(0), p(1), p(2), light];
  },
});

const ring = (x: number, y: number, z: number, rad: number, n: number, light: number, flat = false, w = 0.008): Part => ({
  n,
  at: (r) => {
    const a = r() * TAU;
    const [c, s] = [Math.cos(a) * rad, Math.sin(a) * rad];
    return [x + c + gauss(r) * w, y + (flat ? 0 : s) + gauss(r) * w, z + (flat ? s : 0) + gauss(r) * w, light];
  },
});

/** The outline of a rounded rectangle. */
function frame(w: number, h: number, r: number, z: number, n: number, light = 0.9, soft = 0.006): Part {
  const sx = w - 2 * r;
  const sy = h - 2 * r;
  const arc = (Math.PI / 2) * r;
  const corner = (cx: number, cy: number, a: number) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const sides: [number, (s: number) => number[]][] = [
    [sx, (s) => [r + s, 0]],
    [arc, (s) => corner(w - r, r, -Math.PI / 2 + s / r)],
    [sy, (s) => [w, r + s]],
    [arc, (s) => corner(w - r, h - r, s / r)],
    [sx, (s) => [w - r - s, h]],
    [arc, (s) => corner(r, h - r, Math.PI / 2 + s / r)],
    [sy, (s) => [0, h - r - s]],
    [arc, (s) => corner(r, r, Math.PI + s / r)],
  ];
  const total = 2 * sx + 2 * sy + 4 * arc;
  return {
    n,
    at: (rnd) => {
      let t = rnd() * total;
      const j = () => (rnd() + rnd() - 1) * soft;
      for (const [len, at] of sides) {
        if (t <= len) {
          const [x, y] = at(t);
          return [x - w / 2 + j(), y - h / 2 + j(), z + j(), light];
        }
        t -= len;
      }
      return [0, 0, z, 0];
    },
  };
}

/** Screening: a phone. On its screen a field of dots, with one group picked out. */
export const phone = (count: number) => {
  const [cx, cy] = [0.1, 0.22];
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].flatMap(([a, b]) => [
    line([cx + a * 0.34, cy + b * 0.34, 0.14], [cx + a * 0.22, cy + b * 0.34, 0.14], 1.3, 0.006, 1),
    line([cx + a * 0.34, cy + b * 0.34, 0.14], [cx + a * 0.34, cy + b * 0.22, 0.14], 1.3, 0.006, 1),
  ]);
  const lattice: Part = {
    n: 13,
    at: (r) => {
      const x = (Math.round((r() - 0.5) * 12) / 12) * 0.78;
      const y = (Math.round((r() - 0.5) * 24) / 24) * 1.56 - 0.03;
      const near = Math.hypot(x - cx, y - cy) < 0.3;
      return [x + gauss(r) * 0.008, y + gauss(r) * 0.008, 0.05, near ? 0.95 : 0.26];
    },
  };
  const group: Part = {
    n: 3.4,
    at: (r) => {
      const a = r() * TAU;
      const q = Math.sqrt(r()) * 0.26;
      return [cx + Math.cos(a) * q, cy + Math.sin(a) * q, 0.06 + r() * 0.3, 0.6];
    },
  };
  return cloud(
    count,
    0.72,
    [frame(1, 2, 0.15, 0.06, 15, 0.95), frame(1, 2, 0.15, -0.06, 8, 0.5), frame(0.9, 1.88, 0.1, 0.06, 6, 0.4), line([-0.12, 0.865, 0.06], [0.12, 0.865, 0.06], 1.6, 0.012, 0.8), lattice, group, ...corners],
    11,
  );
};

/** Law Genie: the scales of justice. */
export const scales = (count: number) => {
  const pan = (x: number, y: number): Part[] => [
    ring(x, y, 0, 0.36, 5, 1, true),
    {
      n: 6,
      at: (r) => {
        const a = r() * TAU;
        const q = Math.sqrt(r());
        return [x + Math.cos(a) * q * 0.36, y - (1 - q * q) * 0.13, Math.sin(a) * q * 0.36, 0.5];
      },
    },
    ...[0.3, 0.3 + TAU / 3, 0.3 + (2 * TAU) / 3].map((a) => line([x + Math.cos(a) * 0.36, y, Math.sin(a) * 0.36], [x, y + 0.72, 0], 1.7, 0.004, 0.7)),
  ];
  const post: Part = {
    n: 7,
    at: (r) => {
      const y = -0.86 + r() * 1.74;
      const w = 0.022 + 0.05 * Math.pow(Math.max(0, -0.4 - y) / 0.46, 2);
      const a = r() * TAU;
      return [Math.cos(a) * w, y, Math.sin(a) * w, 0.8];
    },
  };
  const knob: Part = {
    n: 3,
    at: (r) => {
      const a = r() * TAU;
      const b = Math.acos(2 * r() - 1);
      return [Math.sin(b) * Math.cos(a) * 0.07, 0.94 + Math.cos(b) * 0.07, Math.sin(b) * Math.sin(a) * 0.07, 1];
    },
  };
  return cloud(
    count,
    0.72,
    [line([-0.98, 0.7, 0], [0, 0.8, 0], 5, 0.018, 0.95), line([0, 0.8, 0], [0.98, 0.9, 0], 5, 0.018, 0.95), post, knob, ring(0, -0.92, 0, 0.42, 5, 0.9, true), ring(0, -0.86, 0, 0.3, 3, 0.7, true), ...pan(-0.98, -0.02), ...pan(0.98, 0.18)],
    12,
  );
};

function height(x: number, z: number) {
  const peak = (cx: number, cz: number, h: number, w: number) => h * Math.exp(-Math.pow(Math.hypot(x - cx, z - cz) / w, 1.35));
  const rough = 0.05 * Math.sin(x * 7.1 + z * 3.3) + 0.04 * Math.sin(z * 9.7 - x * 4.1) + 0.03 * Math.sin((x + z) * 13);
  const h = peak(-0.12, -0.05, 1.5, 0.62) + peak(0.75, -0.3, 0.72, 0.46) + peak(-0.95, 0.1, 0.62, 0.42);
  return h + rough * Math.min(1, h * 1.6);
}

/** Landslides: a mountain drawn by its contour lines, with a slope that keeps giving way. */
export const mountain = (count: number) => {
  const step = 0.1;
  const contour: Part = {
    n: 40,
    at: (r) => {
      // Walk to the nearest contour level, so the points gather into lines
      for (let tries = 0; tries < 40; tries++) {
        let x = (r() - 0.5) * 3.3;
        let z = (r() - 0.5) * 2;
        const h = height(x, z);
        if (h < 0.09) continue;
        const want = Math.round(h / step) * step;
        for (let i = 0; i < 7; i++) {
          const d = height(x, z) - want;
          if (Math.abs(d) < 0.004) return [x, want - 0.72, z, 0.42 + 0.5 * (want / 1.4)];
          const e = 0.004;
          const gx = (height(x + e, z) - height(x - e, z)) / (2 * e);
          const gz = (height(x, z + e) - height(x, z - e)) / (2 * e);
          const g = gx * gx + gz * gz;
          if (g < 0.02) break;
          x -= ((gx * d) / g) * 0.9;
          z -= ((gz * d) / g) * 0.9;
        }
      }
      return [0, -0.72, 0, 0];
    },
  };
  const slope: Part = {
    n: 7,
    at: (r) => {
      const x = 0.02 + gauss(r) * 0.12;
      const z = 0.1 + gauss(r) * 0.12;
      return [x, height(x, z) - 0.7, z, LOOSE];
    },
  };
  return cloud(count, 0.74, [contour, slope], 13);
};

/** Restoration: a small framed picture, in halftone dots. */
export const picture = (count: number, grey: Grey) => {
  const cells: [x: number, y: number, v: number, sum: number][] = [];
  let sum = 0;
  for (let y = 0; y < grey.h; y++)
    for (let x = 0; x < grey.w; x++) {
      const v = grey.px[y * grey.w + x];
      if (v > 0.07) cells.push([x, y, v, (sum += v * 0.7 + 0.12)]);
    }
  const s = 2.5 / grey.w;
  const dots: Part = {
    n: 40,
    at: (r) => {
      const t = r() * sum;
      let a = 0;
      let b = cells.length - 1;
      while (a < b) {
        const m = (a + b) >> 1;
        if (cells[m][3] < t) a = m + 1;
        else b = m;
      }
      const [x, y, v] = cells[a];
      return [(x + 0.5 - grey.w / 2) * s, (grey.h / 2 - y - 0.5) * s, 0, 0.12 + v * 0.88];
    },
  };
  return cloud(count, 0.8, [dots, frame(2.68, 1.9, 0.05, 0, 5, 0.8, 0.004)], 14);
};

/**
 * One small sign for each section, for the view of everything at once. Here z is the number of
 * the section, in the order of the tour. The four projects borrow their large shapes.
 */
export function signs(count: number, big: { phone: Float32Array; scales: Float32Array; mountain: Float32Array; picture: Float32Array }) {
  const flat = (s: number, part: Part): Part => ({
    n: part.n,
    at: (r) => {
      const [x, y, z, l] = part.at(r);
      return [x, y + z * s, 0, l];
    },
  });
  const wave: Part = {
    n: 1,
    at: (r) => {
      const x = r() * 2 - 1;
      const row = Math.floor(r() * 7) / 6 - 0.5;
      return [x * 1.5, row * 0.9 + 0.22 * Math.sin(x * 3.2 + row * 4), 0, 0.35 + 0.6 * (0.5 - row)];
    },
  };
  const dial: Part[] = [ring(0, 0, 0, 0.8, 5, 0.6), ...[0, 1, 2, 3].map((k) => ring(Math.cos((k + 0.5) * (TAU / 4)) * 0.8, Math.sin((k + 0.5) * (TAU / 4)) * 0.8, 0, 0.17, 2.4, 1, false, 0.04))];
  const table: Part = {
    n: 1,
    at: (r) => {
      const [i, j] = [Math.floor(r() * 7), Math.floor(r() * 4)];
      return [(i - 3) * 0.4 + (r() - 0.5) * 0.24, (j - 1.5) * 0.4 + (r() - 0.5) * 0.24, 0, (i * 3 + j * 5) % 7 < 2 ? 1 : 0.4];
    },
  };
  const stairs: [number, number][] = [[-1.4, -0.7], [-0.7, -0.35], [-0.1, -0.4], [0.5, 0.25], [1.4, 0.75]];
  const road: Part[] = stairs.flatMap(([x, y], i) => [
    ring(x, y, 0, 0.07, 1.4, 1, false, 0.05),
    ...(i ? [line([...stairs[i - 1], 0], [x, y, 0], 2.4, 0.014, 0.6)] : []),
  ]);
  const letter: Part[] = [frame(2, 1.3, 0.1, 0, 6, 0.8, 0.016), line([-0.96, 0.6, 0], [0, -0.12, 0], 2, 0.016, 1), line([0, -0.12, 0], [0.96, 0.6, 0], 2, 0.016, 1)];
  const borrowed = (from: Float32Array, size: number, tilt: number): Part => ({
    n: 1,
    at: (r) => {
      for (;;) {
        const i = Math.floor(r() * (from.length / 4)) * 4;
        const l = from[i + 3];
        if (l > 0) return [from[i] * size, (from[i + 1] + from[i + 2] * tilt) * size, 0, Math.min(1, l)];
      }
    },
  });
  const sets: Part[][] = [[wave], dial, [borrowed(big.phone, 1, 0)], [borrowed(big.scales, 1, -0.24)], [borrowed(big.mountain, 0.95, -0.3)], [borrowed(big.picture, 0.86, 0)], [table], road, letter];
  const out = new Float32Array(count * 4);
  const each = sets.map((parts, i) => cloud(Math.ceil(count / sets.length), 0.94, parts.map((p) => flat(0, p)), 30 + i));
  for (let i = 0; i < count; i++) {
    const k = i % sets.length;
    const from = each[k].subarray(Math.floor(i / sets.length) * 4);
    out.set([from[0], from[1], k, from[3]], i * 4);
  }
  return out;
}
