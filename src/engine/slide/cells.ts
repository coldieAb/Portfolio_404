// Decides where every cell on the slide sits, what kind it is and how it is stained.
// Pure data, no WebGL. The same seed always gives the same slide.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Stain = readonly [eosin: number, lightGreen: number, orangeG: number];

/** Pulls the staining of nearby cells towards one colour. */
export interface Tint {
  x: number;
  y: number;
  r: number;
  stain: Stain;
}

/** Text lives here, so cells keep out. `soft` is the width of the fade at the edge. */
export interface Clear extends Rect {
  soft: number;
  /** How much of a cell's radius must stay outside. Near 0, only its nucleus has to. */
  body: number;
}

export const KINDS = ['superficial', 'intermediate', 'parabasal', 'atypical', 'neutrophil'] as const;
export type Kind = 0 | 1 | 2 | 3 | 4;

/** A cell placed by hand. */
export interface Placed {
  x: number;
  y: number;
  r: number;
  kind: Kind;
  stain: Stain;
  depth?: number;
  /** Counts towards the atypical cells a visitor can find. */
  hunt?: boolean;
}

/** The cells inside `from` show up a second time, moved by dx, dy. Nothing else grows there. */
export interface Echo {
  from: Rect;
  dx: number;
  dy: number;
}

export interface FieldSpec {
  area: Rect;
  echoes?: Echo[];
  placed: Placed[];
  clears: Clear[];
  tints: Tint[];
  /** One atypical cell is hidden near the middle of each of these. */
  hideouts: Rect[];
  seed: number;
  /** 1 is a normal smear. Phones use less. */
  density: number;
  /** Multiplies every radius. */
  size: number;
}

export interface Field {
  count: number;
  place: Float32Array; // x, y, radius, rotation
  stain: Float32Array; // eosin, light green, orange G, haematoxylin
  misc: Float32Array; // atlas tile, depth, phase, presence
  kind: Uint8Array;
  atypical: number[];
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(seed: number) {
  const hash = (x: number, y: number) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  return (x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * fx;
    const b = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  };
}

const inside = (x: number, y: number, r: Rect) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Distance from a point to a rectangle, negative inside. */
export function boxDistance(x: number, y: number, r: Rect) {
  const dx = Math.abs(x - r.x - r.w / 2) - r.w / 2;
  const dy = Math.abs(y - r.y - r.h / 2) - r.h / 2;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}

// Which atlas tiles hold which kind of cell (see renderer.ts)
export const TILE_KINDS: Kind[] = [0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4];
const tilesOf = (k: Kind) => TILE_KINDS.flatMap((t, i) => (t === k ? [i] : []));
const TILES = ([0, 1, 2, 3, 4] as Kind[]).map(tilesOf);

export function makeField(spec: FieldSpec): Field {
  const rand = rng(spec.seed);
  const noise = valueNoise(spec.seed);
  const { area } = spec;
  const place: number[] = [];
  const stain: number[] = [];
  const misc: number[] = [];
  const kind: number[] = [];
  const atypical: number[] = [];

  const bin = 220 * spec.size;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / bin)},${Math.floor(y / bin)}`;

  const crowded = (x: number, y: number, r: number, slack: number) => {
    const gx = Math.floor(x / bin);
    const gy = Math.floor(y / bin);
    for (let j = gy - 1; j <= gy + 1; j++)
      for (let i = gx - 1; i <= gx + 1; i++)
        for (const n of grid.get(`${i},${j}`) ?? []) {
          const d = Math.hypot(place[n * 4] - x, place[n * 4 + 1] - y);
          if (d < (place[n * 4 + 2] + r) * slack) return true;
        }
    return false;
  };

  const echoes = spec.echoes ?? [];
  const presenceAt = (x: number, y: number, r: number) => {
    for (const e of echoes) if (inside(x - e.dx, y - e.dy, e.from)) return 0;
    let p = 1;
    for (const c of spec.clears) p = Math.min(p, smooth(-c.soft * 0.15, c.soft, boxDistance(x, y, c) - r * c.body));
    const edge = -boxDistance(x, y, area);
    return p * smooth(0, 60, edge - r * 0.7);
  };

  const tintAt = (x: number, y: number): Stain | null => {
    for (const t of spec.tints) {
      const d = Math.hypot(x - t.x, y - t.y) / t.r;
      if (rand() < Math.exp(-d * d * 1.4) * 0.86) return t.stain;
    }
    return null;
  };

  const jitter = (s: Stain): Stain => {
    const v = 0.72 + rand() * 0.5;
    return [s[0] * v + rand() * 0.05, s[1] * v + rand() * 0.05, s[2] * v + rand() * 0.05];
  };

  const add = (x: number, y: number, r: number, k: Kind, s: Stain, h: number, presence: number, depth?: number) => {
    const n = kind.length;
    place.push(x, y, r, rand() * Math.PI * 2);
    stain.push(s[0], s[1], s[2], h);
    const tiles = TILES[k];
    misc.push(tiles[Math.floor(rand() * tiles.length)], depth ?? (rand() * 2 - 1) * 0.85, rand(), presence);
    kind.push(k);
    const at = key(x, y);
    const list = grid.get(at);
    if (list) list.push(n);
    else grid.set(at, [n]);
    return n;
  };

  const NUCLEUS = [1.75, 1.15, 1.35, 1.75, 1.05];
  for (const c of spec.placed) {
    const n = add(c.x, c.y, c.r, c.kind, c.stain, NUCLEUS[c.kind], 1, c.depth ?? 0);
    if (c.hunt) atypical.push(n);
  }

  // Atypical cells go in next so nothing crowds them out
  for (const spot of spec.hideouts) {
    for (let i = 0; i < 300; i++) {
      const x = spot.x + rand() * spot.w;
      const y = spot.y + rand() * spot.h;
      const r = (44 + rand() * 12) * spec.size;
      if (presenceAt(x, y, r) < 0.97) continue;
      atypical.push(add(x, y, r, 3, [0.18, 0.62, 0.06], 1.75, 1, 0));
      break;
    }
  }

  // Sheets of squamous cells, in drifts
  const tries = ((area.w * area.h) / (96 * 96 * spec.size * spec.size)) * 2.4 * spec.density;
  for (let i = 0; i < tries; i++) {
    const x = area.x + rand() * area.w;
    const y = area.y + rand() * area.h;
    const drift = noise(x / (760 * spec.size), y / (520 * spec.size)) * 0.62 + noise(x / (260 * spec.size) + 40, y / (260 * spec.size)) * 0.38;
    if (rand() > smooth(0.26, 0.66, drift)) continue;
    const patch = noise(x / (420 * spec.size) + 90, y / (420 * spec.size) + 13);
    const u = rand();
    const k: Kind = patch > 0.74 && u < 0.7 ? 2 : u < 0.56 ? 0 : 1;
    const r = (k === 0 ? 92 + rand() * 46 : k === 1 ? 76 + rand() * 40 : 40 + rand() * 16) * spec.size;
    if (crowded(x, y, r, k === 2 ? 0.8 : rand() < 0.3 ? 0.42 : 0.66)) continue;
    const presence = presenceAt(x, y, r);
    if (presence < 0.03) continue;

    let s: Stain;
    const t = tintAt(x, y);
    const c = rand();
    if (t) s = jitter(t);
    else if (k === 0) s = jitter(c < 0.42 ? [0.92, 0.03, 0.12] : c < 0.62 ? [0.14, 0, 0.9] : [0.02, 0.84, 0.04]);
    else if (k === 1) s = jitter(c < 0.74 ? [0.03, 0.88, 0.02] : [0.6, 0.3, 0.05]);
    else s = jitter([0.06, 0.95, 0.08]);
    add(x, y, r, k, s, NUCLEUS[k], presence);
  }

  // Small stuff between the sheets
  const small = ((area.w * area.h) / (70 * 70 * spec.size * spec.size)) * 0.9 * spec.density;
  for (let i = 0; i < small; i++) {
    const x = area.x + rand() * area.w;
    const y = area.y + rand() * area.h;
    const swarm = noise(x / (330 * spec.size) + 7, y / (330 * spec.size) + 71);
    if (rand() > smooth(0.5, 0.86, swarm)) continue;
    const r = (rand() < 0.25 ? 5 + rand() * 5 : 12 + rand() * 6) * spec.size;
    const presence = presenceAt(x, y, r + 14);
    if (presence < 0.03) continue;
    add(x, y, r, 4, jitter([0.12, 0.3, 0.04]), 1.05, presence);
  }

  for (const e of echoes)
    for (let n = 0, end = kind.length; n < end; n++) {
      const [x, y, r, a] = place.slice(n * 4, n * 4 + 4);
      if (!inside(x, y, e.from)) continue;
      place.push(x + e.dx, y + e.dy, r, a);
      stain.push(...stain.slice(n * 4, n * 4 + 4));
      misc.push(...misc.slice(n * 4, n * 4 + 4));
      kind.push(kind[n]);
    }

  return {
    count: kind.length,
    place: new Float32Array(place),
    stain: new Float32Array(stain),
    misc: new Float32Array(misc),
    kind: new Uint8Array(kind),
    atypical,
  };
}
