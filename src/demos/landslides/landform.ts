// Makes the hillside. A stream crosses the block, the land rises, and running water carves
// it back down for a few dozen steps (stream-power erosion, solved from the stream upwards
// as in Braun and Willett, 2013). That is why the gullies branch the way real ones do, and
// it also tells us where water gathers.

/** Vertices along one side. */
export const N = 161;
/** Side of the block, metres. */
export const SIDE = 160;

export interface Land {
  /** Height, m */
  h: Float32Array;
  /** Gradient along x and z, no unit */
  gx: Float32Array;
  gz: Float32Array;
  /** 0 on ridges, 1 where water gathers */
  wet: Float32Array;
  /** The same two things as they come out at each vertex once the shader has drawn a smooth
      surface through them: the tangent of the slope angle, and the wetness */
  slope: Float32Array;
  damp: Float32Array;
  /** Angle to the skyline in eight directions, as its sine, 0..255. Lets the light cast soft shadows. */
  sky: Uint8Array;
  low: number;
  high: number;
}

const C = 81; // the erosion runs on a coarser grid
const STEP = SIDE / (C - 1);

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise, -1..1 */
function noise(seed: number) {
  const r = random(seed);
  const v = Float32Array.from({ length: 4096 }, () => r() * 2 - 1);
  const s = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x: number, y: number) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const u = s(x - i);
    const w = s(y - j);
    const at = (a: number, b: number) => v[(((b & 63) << 6) | (a & 63)) & 4095];
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
  };
}

/** Repeated 1-4-6-4-1 blur, in place, mirrored at the edges. */
function blur(a: Float32Array, n: number, times: number) {
  const line = new Float32Array(n + 4);
  for (let k = 0; k < times * 2; k++) {
    const step = k & 1 ? n : 1;
    const next = k & 1 ? 1 : n;
    for (let i = 0; i < n; i++) {
      let p = i * next;
      for (let j = 0; j < n; j++, p += step) line[j + 2] = a[p];
      line[0] = line[4];
      line[1] = line[3];
      line[n + 2] = line[n];
      line[n + 3] = line[n - 1];
      p = i * next;
      for (let j = 0; j < n; j++, p += step) a[p] = (line[j] + line[j + 4] + 4 * (line[j + 1] + line[j + 3]) + 6 * line[j + 2]) / 16;
    }
  }
}

function enlarge(a: Float32Array, from: number, to: number) {
  const out = new Float32Array(to * to);
  const s = (from - 1) / (to - 1);
  for (let j = 0; j < to; j++) {
    const y = Math.min(from - 1.0001, j * s);
    const y0 = y | 0;
    const v = y - y0;
    for (let i = 0; i < to; i++) {
      const x = Math.min(from - 1.0001, i * s);
      const x0 = x | 0;
      const u = x - x0;
      const k = y0 * from + x0;
      out[j * to + i] = (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + from] * (1 - u) + a[k + from + 1] * u) * v;
    }
  }
  return out;
}

export const SHAPE = { seed: 9, rise: 0.5, steps: 90, cut: 0.28, talus: 0.8, creep: 1, front: 0.5, back: 12 };

export function landform(o = SHAPE): Land {
  const size = C * C;
  const h = new Float32Array(size).fill(1e9);
  const n1 = noise(o.seed);
  const rnd = random(o.seed + 5);

  // Two streams leave the block, one in front of the ridge and one behind it
  const river = new Uint8Array(size);
  const front = (u: number) => 0.76 + 0.07 * Math.sin(u * 6.2 + 0.6) - 0.03 * Math.sin(u * 13 + 1);
  const behind = (u: number) => 0.1 + 0.16 * u + 0.05 * Math.sin(u * 7 + 2) - 0.1;
  const run = (z: (u: number) => number, y0: number, fall: number) => {
    let last = -1;
    for (let i = 0; i < C; i++) {
      const j = Math.round(z(i / (C - 1)) * (C - 1));
      if (j < 0) continue;
      if (last < 0) last = j;
      for (let k = Math.min(last, j); k <= Math.max(last, j); k++) {
        river[k * C + i] = 1;
        h[k * C + i] = y0 - (fall * i) / (C - 1);
      }
      last = j;
    }
  };
  run(front, 4, 4);
  run(behind, o.back + 3, 3);

  // Flood outwards from the stream with uneven steps. Every point then has a lower
  // neighbour, so no hollow can trap the water.
  const heap: number[] = [];
  const push = (n: number) => {
    let k = heap.push(n) - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (h[heap[p]] <= h[n]) break;
      heap[k] = heap[p];
      k = p;
    }
    heap[k] = n;
  };
  const pop = () => {
    const top = heap[0];
    const n = heap.pop()!;
    if (heap.length) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && h[heap[c + 1]] < h[heap[c]]) c++;
        if (h[heap[c]] >= h[n]) break;
        heap[k] = heap[c];
        k = c;
      }
      heap[k] = n;
    }
    return top;
  };
  const DX = [-1, 0, 1, -1, 1, -1, 0, 1];
  const DY = [-1, -1, -1, 0, 0, 1, 1, 1];
  const DIST = DX.map((d, k) => Math.hypot(d, DY[k]) * STEP);
  for (let i = 0; i < size; i++) if (river[i]) push(i);
  while (heap.length) {
    const n = pop();
    const x = n % C;
    const y = (n / C) | 0;
    for (let k = 0; k < 8; k++) {
      const X = x + DX[k];
      const Y = y + DY[k];
      if (X < 0 || Y < 0 || X >= C || Y >= C) continue;
      const q = Y * C + X;
      if (h[q] < 1e8) continue;
      h[q] = h[n] + DIST[k] * (0.02 + 0.3 * rnd());
      push(q);
    }
  }
  const bed = h.slice();

  // Where the land rises fastest: a ridge behind the stream, a lower shoulder in front of it
  const up = new Float32Array(size);
  const hard = new Float32Array(size);
  for (let j = 0; j < C; j++)
    for (let i = 0; i < C; i++) {
      const u = i / (C - 1);
      const v = j / (C - 1);
      const ahead = v > front(u);
      const k = j * C + i;
      up[k] = (ahead ? o.front : 1) * (1 + 0.6 * n1(u * 3.1 + 3, v * 3.1)) * o.rise;
      hard[k] = 1 + 0.5 * n1(u * 5 + 20, v * 5 + 9);
    }

  // Rise and erode
  const to = new Int32Array(size);
  const gap = new Float32Array(size);
  const head = new Int32Array(size);
  const next = new Int32Array(size);
  const order = new Int32Array(size);
  const area = new Float32Array(size);
  for (let s = 0; s < o.steps; s++) {
    head.fill(-1);
    for (let j = 0; j < C; j++)
      for (let i = 0; i < C; i++) {
        const n = j * C + i;
        to[n] = n;
        if (river[n]) continue;
        let best = 0;
        for (let k = 0; k < 8; k++) {
          const X = i + DX[k];
          const Y = j + DY[k];
          if (X < 0 || Y < 0 || X >= C || Y >= C) continue;
          const q = Y * C + X;
          const g = (h[n] - h[q]) / DIST[k];
          if (g > best) {
            best = g;
            to[n] = q;
            gap[n] = DIST[k];
          }
        }
        if (to[n] !== n) {
          next[n] = head[to[n]];
          head[to[n]] = n;
        }
      }
    // Downstream first
    let count = 0;
    for (let n = 0; n < size; n++) if (to[n] === n) order[count++] = n;
    for (let k = 0; k < count; k++) for (let d = head[order[k]]; d >= 0; d = next[d]) order[count++] = d;
    area.fill(STEP * STEP);
    for (let k = count - 1; k >= 0; k--) if (to[order[k]] !== order[k]) area[to[order[k]]] += area[order[k]];
    for (let k = 0; k < count; k++) {
      const n = order[k];
      if (river[n]) continue;
      const r = to[n];
      if (r === n) continue;
      const f = (o.cut * Math.pow(area[n], 0.45) * hard[n]) / gap[n];
      h[n] = Math.min((h[n] + up[n] + f * h[r]) / (1 + f), h[r] + o.talus * gap[n]);
    }
    // Soil creep rounds the crests
    blur(h, C, o.creep);
    for (let n = 0; n < size; n++) if (river[n]) h[n] = bed[n];
  }

  // Water gathers where a lot of land drains through gentle ground
  const w = new Float32Array(size);
  for (let n = 0; n < size; n++) w[n] = Math.min(1, Math.max(0, (Math.log(area[n]) - 1.2) / 6.2));
  blur(w, C, 2);
  blur(h, C, 1);
  const H = enlarge(h, C, N);
  const wet = enlarge(w, C, N);
  blur(H, N, 3);
  blur(wet, N, 3);

  const total = N * N;
  const gx = new Float32Array(total);
  const gz = new Float32Array(total);
  const d = SIDE / (N - 1);
  let low = 1e9;
  let high = -1e9;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const n = j * N + i;
      const a = Math.max(0, i - 1);
      const b = Math.min(N - 1, i + 1);
      const c = Math.max(0, j - 1);
      const e = Math.min(N - 1, j + 1);
      // Averaged over three rows, so the edge of a failing slope runs smoothly between vertices
      const dx = (r: number) => H[r * N + b] - H[r * N + a];
      const dz = (r: number) => H[e * N + r] - H[c * N + r];
      gx[n] = (dx(c) + 2 * dx(j) + dx(e)) / (4 * (b - a) * d);
      gz[n] = (dz(a) + 2 * dz(i) + dz(b)) / (4 * (e - c) * d);
      wet[n] = Math.min(1, Math.max(0, wet[n]));
      low = Math.min(low, H[n]);
      high = Math.max(high, H[n]);
    }
  // The shader interpolates with cubic B-splines, which at a vertex means weights of 1, 4, 1.
  // Doing the same here makes the counted share and the picture agree.
  const spline = (a: Float32Array) => {
    const mid = new Float32Array(total);
    const out = new Float32Array(total);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) mid[j * N + i] = (a[j * N + Math.max(0, i - 1)] + 4 * a[j * N + i] + a[j * N + Math.min(N - 1, i + 1)]) / 6;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) out[j * N + i] = (mid[Math.max(0, j - 1) * N + i] + 4 * mid[j * N + i] + mid[Math.min(N - 1, j + 1) * N + i]) / 6;
    return out;
  };
  const slope = spline(gx);
  const across = spline(gz);
  for (let n = 0; n < total; n++) slope[n] = Math.hypot(slope[n], across[n]);
  const damp = spline(wet);

  // Skyline in eight directions, on every fourth point, then smoothed
  const M = (N - 1) / 4 + 1;
  const sky = new Uint8Array(total * 8);
  for (let k = 0; k < 8; k++) {
    const ax = Math.cos((k * Math.PI) / 4);
    const az = Math.sin((k * Math.PI) / 4);
    const part = new Float32Array(M * M);
    for (let j = 0; j < M; j++)
      for (let i = 0; i < M; i++) {
        const h0 = H[j * 4 * N + i * 4];
        let best = 0;
        for (let r = 3; r < 170; r *= 1.22) {
          const X = Math.round(i * 4 + ax * r);
          const Y = Math.round(j * 4 + az * r);
          if (X < 0 || Y < 0 || X >= N || Y >= N) break;
          const g = (H[Y * N + X] - h0) / (r * d);
          if (g > best) best = g;
        }
        part[j * M + i] = best / Math.hypot(1, best);
      }
    blur(part, M, 1);
    const full = enlarge(part, M, N);
    for (let n = 0; n < total; n++) sky[n * 8 + k] = Math.min(255, Math.max(0, full[n] * 255));
  }

  return { h: H, gx, gz, wet, slope, damp, sky, low, high };
}
