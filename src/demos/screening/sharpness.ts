// How sharp a picture is: blur the pixels by the current focus error, then measure how
// quickly brightness changes from one pixel to the next (variance of the Laplacian).
// The result is a share of the same picture's sharpness when it is in focus.

const N = 32;

function density(patch: Uint8Array) {
  const out = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) out[i] = patch[i * 4] * 1.4 + (patch[i * 4 + 1] + patch[i * 4 + 2] + patch[i * 4 + 3]) * 0.6;
  return out;
}

export function gaussian(src: Float32Array, w: number, h: number, sigma: number) {
  if (sigma < 0.05) return src;
  const r = Math.max(1, Math.ceil(sigma * 2.6));
  const k = Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const pass = (from: Float32Array, dx: number, dy: number) => {
    const to = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = 0;
        for (let i = -r; i <= r; i++) {
          const xx = Math.min(w - 1, Math.max(0, x + i * dx));
          const yy = Math.min(h - 1, Math.max(0, y + i * dy));
          v += from[yy * w + xx] * k[i + r];
        }
        to[y * w + x] = v / sum;
      }
    return to;
  };
  return pass(pass(src, 1, 0), 0, 1);
}

export function laplacian(p: Float32Array, w: number, h: number) {
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = p[i - 1] + p[i + 1] + p[i - w] + p[i + w] - 4 * p[i];
      sum += v;
      sq += v * v;
      n++;
    }
  return sq / n - (sum / n) ** 2;
}

/** 0 to 100 */
export function sharpness(patch: Uint8Array, sigma: number) {
  const d = density(patch);
  const best = laplacian(d, N, N);
  if (best < 1e-6) return 0;
  return Math.min(100, 100 * Math.sqrt(laplacian(gaussian(d, N, N, sigma), N, N) / best));
}
