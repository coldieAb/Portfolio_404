// Turns a scroll position into a camera position.
//
// The page is a list of stops. At a stop the camera holds still, or pans down a region
// that is taller than the screen. Between stops it flies, following the curve of
// van Wijk and Nuij ("Smooth and efficient zooming and panning", 2003): zoom out just
// far enough to cross the distance, then zoom back in.
//
// On a phone there are no flights. The stops lie one below the other and the camera moves
// exactly as far as the finger does, like any other page.

export interface Cam {
  x: number;
  y: number;
  /** css pixels per world pixel */
  k: number;
}

export interface Stop {
  id: string;
  from: Cam;
  /** Same as `from` unless the region is taller than the screen. */
  to: Cam;
  /** css pixels of scrolling spent panning from `from` to `to`. */
  pan: number;
  /** css pixels of scrolling spent holding still. */
  hold: number;
}

export interface Segment {
  /** flow: moving straight on to the next stop, pixel for pixel. */
  kind: 'stay' | 'fly' | 'flow';
  /** Index of the stop, or of the stop being left. */
  stop: number;
  a: number;
  b: number;
  at(t: number): Cam;
}

export interface Located {
  seg: Segment;
  index: number;
  t: number;
  cam: Cam;
}

export interface Path {
  length: number;
  segments: Segment[];
  /** Scroll position where each stop begins. */
  starts: number[];
  locate(s: number): Located;
}

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

export function flight(a: Cam, b: Cam, viewW: number, rho = 1.15): { S: number; at(t: number): Cam } {
  const w0 = viewW / a.k;
  const w1 = viewW / b.k;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const rho2 = rho * rho;
  if (d2 < 1e-6) {
    const S = Math.log(w1 / w0) / rho;
    return { S: Math.abs(S), at: (t) => ({ x: a.x, y: a.y, k: viewW / (w0 * Math.exp(rho * t * S)) }) };
  }
  const d1 = Math.sqrt(d2);
  const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * d2) / (2 * w0 * rho2 * d1);
  const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * d2) / (2 * w1 * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  const ch = Math.cosh(r0);
  const sh = Math.sinh(r0);
  return {
    S,
    at(t) {
      if (t <= 0) return { ...a };
      if (t >= 1) return { ...b };
      const s = rho * t * S + r0;
      const u = (w0 / (rho2 * d1)) * (ch * Math.tanh(s) - sh);
      return { x: a.x + u * dx, y: a.y + u * dy, k: (viewW * Math.cosh(s)) / (w0 * ch) };
    },
  };
}

/** One continuous page. `folds` says how far the camera jumps to reach a stop at the top of the next column. */
export function buildFlow(stops: Stop[], folds: ReadonlyMap<string, { x: number; y: number }>): Path {
  const segments: Segment[] = [];
  const starts: number[] = [];
  let s = 0;
  stops.forEach((stop, i) => {
    starts.push(s);
    segments.push({
      kind: 'stay',
      stop: i,
      a: s,
      b: s + stop.pan,
      at: (t) => ({ x: stop.from.x, y: lerp(stop.from.y, stop.to.y, t), k: stop.from.k }),
    });
    s += stop.pan;
    const next = stops[i + 1];
    if (!next) return;
    // Up to the fold the camera looks at the copy below this stop. The real place looks the same.
    const fold = folds.get(next.id) ?? { x: 0, y: 0 };
    const y = next.from.y - fold.y;
    const len = (y - stop.to.y) * stop.to.k;
    segments.push({
      kind: 'flow',
      stop: i,
      a: s,
      b: s + len,
      at: (t) => (t >= 1 ? { ...next.from } : { x: stop.to.x, y: lerp(stop.to.y, y, t), k: stop.to.k }),
    });
    s += len;
  });
  return finish(segments, starts, s);
}

export function buildPath(stops: Stop[], viewW: number, viewH: number): Path {
  const segments: Segment[] = [];
  const starts: number[] = [];
  let s = 0;
  stops.forEach((stop, i) => {
    starts.push(s);
    const stay = stop.hold + stop.pan;
    const lead = stop.pan > 0 ? stop.hold * 0.35 : 0;
    segments.push({
      kind: 'stay',
      stop: i,
      a: s,
      b: s + stay,
      at: (t) => {
        const p = stop.pan > 0 ? clamp((t * stay - lead) / stop.pan) : 0;
        return { x: lerp(stop.from.x, stop.to.x, p), y: lerp(stop.from.y, stop.to.y, p), k: lerp(stop.from.k, stop.to.k, p) };
      },
    });
    s += stay;
    const next = stops[i + 1];
    if (!next) return;
    const f = flight(stop.to, next.from, viewW);
    const len = clamp(0.62 + f.S * 0.24, 0.8, 1.5) * viewH;
    segments.push({ kind: 'fly', stop: i, a: s, b: s + len, at: (t) => f.at(smooth(t)) });
    s += len;
  });
  return finish(segments, starts, s);
}

function finish(segments: Segment[], starts: number[], length: number): Path {
  return {
    length,
    segments,
    starts,
    locate(pos) {
      const p = clamp(pos, 0, length);
      let lo = 0;
      let hi = segments.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (p > segments[mid].b) lo = mid + 1;
        else hi = mid;
      }
      const seg = segments[lo];
      const t = seg.b > seg.a ? clamp((p - seg.a) / (seg.b - seg.a)) : 0;
      return { seg, index: lo, t, cam: seg.at(t) };
    },
  };
}
