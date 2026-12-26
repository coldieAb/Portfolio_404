// Loose stones that slip when a slope gives way. They follow the gradient of the same
// ground everything else is computed from.
import { N } from './landform';
import type { Land } from './landform';

const MAX = 320;
const UNIT = 10 / (N - 1);

export class Debris {
  /** x, y, z, size for every stone */
  at = new Float32Array(MAX * 4);
  /** axis and angle */
  spin = new Float32Array(MAX * 4);
  alive = 0;
  private v = new Float32Array(MAX * 2);
  private age = new Float32Array(MAX);
  private rest = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private slot = 0;

  constructor(
    private land: Land,
    private scale: number, // metres to scene units
  ) {}

  /** Drop a stone at a vertex of the grid. */
  add(vertex: number) {
    const i = this.slot;
    this.slot = (i + 1) % MAX;
    const x = (vertex % N) * UNIT - 5 + (Math.random() - 0.5) * 0.12;
    const z = Math.floor(vertex / N) * UNIT - 5 + (Math.random() - 0.5) * 0.12;
    this.at[i * 4] = Math.min(4.95, Math.max(-4.95, x));
    this.at[i * 4 + 2] = Math.min(4.95, Math.max(-4.95, z));
    this.size[i] = 0.02 + 0.045 * Math.random() ** 2.2;
    this.v[i * 2] = this.v[i * 2 + 1] = 0;
    this.age[i] = 1e-3;
    this.rest[i] = 0;
    const a = Math.random() * 6.283;
    const u = Math.random() * 2 - 1;
    const s = Math.sqrt(1 - u * u);
    this.spin.set([Math.cos(a) * s, u, Math.sin(a) * s, Math.random() * 6], i * 4);
  }

  step(dt: number) {
    const { at, v, age, rest, size, land } = this;
    let alive = 0;
    for (let i = 0; i < MAX; i++) {
      if (!age[i]) continue;
      alive++;
      age[i] += dt;
      const p = i * 4;
      const fx = Math.min(N - 1.001, Math.max(0, (at[p] + 5) / UNIT));
      const fz = Math.min(N - 1.001, Math.max(0, (at[p + 2] + 5) / UNIT));
      const x0 = fx | 0;
      const z0 = fz | 0;
      const u = fx - x0;
      const w = fz - z0;
      const k = z0 * N + x0;
      const mix = (a: Float32Array) => (a[k] * (1 - u) + a[k + 1] * u) * (1 - w) + (a[k + N] * (1 - u) + a[k + N + 1] * u) * w;
      const gx = mix(land.gx);
      const gz = mix(land.gz);
      const steep = Math.hypot(gx, gz);
      // Gravity pulls downhill, the ground holds back, and flat ground stops everything
      const speed = Math.hypot(v[i * 2], v[i * 2 + 1]);
      const hold = Math.exp(-dt * (steep > 0.36 ? 1.5 : 4.2));
      v[i * 2] = (v[i * 2] - gx * 2.3 * dt) * hold;
      v[i * 2 + 1] = (v[i * 2 + 1] - gz * 2.3 * dt) * hold;
      at[p] += v[i * 2] * dt;
      at[p + 2] += v[i * 2 + 1] * dt;
      this.spin[p + 3] += speed * dt * 14;
      if ((speed < 0.1 && age[i] > 0.7) || age[i] > 5 || Math.abs(at[p]) > 4.98 || Math.abs(at[p + 2]) > 4.98) rest[i] += dt;
      const grown = Math.min(1, age[i] / 0.22);
      const left = Math.max(0, 1 - rest[i] / 0.9);
      at[p + 3] = size[i] * grown * left;
      at[p + 1] = mix(land.h) * this.scale + size[i] * 0.45;
      if (!left) {
        age[i] = 0;
        at[p + 3] = 0;
      }
    }
    this.alive = alive;
  }
}

export const STONES = MAX;
