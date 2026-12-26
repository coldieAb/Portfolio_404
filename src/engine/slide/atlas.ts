// Works out the outline, folds and nucleus of each of the 16 cell shapes.
// The shader only draws what is described here.
import { rng, type Kind } from './cells';
import type { Program } from './gl';

const TAU = Math.PI * 2;

export function setShape(p: Program, seed: number, kind: Kind) {
  const r = rng(seed);
  const between = (a: number, b: number) => a + (b - a) * r();

  // Outline
  const [n, radius, jitterA, jitterR, round] = (
    [
      [5 + Math.floor(r() * 3), 0.84, 0.62, 0.3, between(0.04, 0.12)],
      [6 + Math.floor(r() * 3), 0.76, 0.55, 0.22, between(0.08, 0.17)],
      [8, 0.58, 0.3, 0.1, 0.24],
      [7, 0.64, 0.6, 0.34, 0.16],
      [7, 0.44, 0.5, 0.2, 0.3],
    ] as const
  )[kind];
  const radii = Array.from({ length: n }, () => radius * (1 - jitterR * r()));
  const angles = Array.from({ length: n }, (_, i) => ((i + (r() - 0.5) * jitterA) / n) * TAU);
  const at = (i: number) => [radii[i] * Math.cos(angles[i]), radii[i] * Math.sin(angles[i])];
  const edge = new Float32Array(36);
  for (let i = 0; i < 9; i++) {
    // Shapes with fewer than nine corners repeat the last one as a zero-length edge
    const from = at(Math.min(i, n - 1));
    const to = i < n ? at((i + n - 1) % n) : from;
    edge.set([...from, ...to], i * 4);
  }

  // Folds
  const folds = kind <= 1 ? Math.floor(r() * 2.9) : 0;
  const fold = (on: boolean) => {
    const a = r() * TAU;
    return [Math.cos(a), Math.sin(a), on ? between(0.44, 0.66) : 9];
  };

  // Nucleus
  const off = kind <= 1 ? 0.11 : 0.05;
  const size = [0.088, 0.165, 0.335, 0.43, -9][kind];
  const lobes = new Float32Array(12).map((_, i) => (i % 3 === 2 ? -9 : 0));
  if (kind === 4) {
    // Neutrophils: three or four uneven lobes strung along an arc
    const start = r() * TAU;
    const count = 3 + Math.floor(r() * 2);
    for (let i = 0; i < count; i++) {
      const a = start + i * between(0.95, 1.35);
      const d = between(0.24, 0.36);
      lobes.set([d * Math.cos(a), d * Math.sin(a), between(0.12, 0.2)], i * 3);
    }
  }

  p.v4('uEdge', edge)
    .f('uRound', round)
    .f('uNuc', between(-off, off), between(-off, off), size, kind === 3 ? 1.28 : 1.14)
    .f('uNucB', r() * TAU, kind === 3 ? 0.16 : 0.035, r() * TAU)
    .f('uTone', kind <= 1 ? 17 : 26, kind === 3 ? 11 : 15, kind <= 1 ? 1 : 0)
    .f('uOff', r(), r());
  p.v3('uFold', new Float32Array([...fold(folds > 0), ...fold(folds > 1)])).v3('uLobe', lobes);
  const body = [
    [between(0.3, 0.44), 0.44, between(0.16, 0.4), 0.26],
    [between(0.3, 0.42), 0.42, between(0.12, 0.3), 0.24],
    [0.76, 0.36, 0.05, 0.24],
    [0.56, 0.42, 0.1, 0.24],
    [0.1, 0.16, 0, 0.05],
  ][kind];
  p.f('uBody', body[0], body[1], body[2], body[3]);
}
