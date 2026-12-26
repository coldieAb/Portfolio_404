// What the miniature phone looks at: a generated smear, drawn only inside its viewfinder.
// Moving the phone moves the view over it, and a small network reads the same pixels.
import gsap from 'gsap';
import { base } from '../../ui/base';
import type { Classifier } from '../../ui/classifier';
import { makeField, rng, type Field, type Placed, type Stain } from '../../engine/slide/cells';
import { SlideRenderer, type Fx } from '../../engine/slide/renderer';

export interface Verdict {
  name: string;
  /** 0..1, straight from the network. */
  p?: number;
  ms?: number;
}
/** "atypical 0.93". Rounded down, so it never claims to be certain when it is not. */
export const caption = (v: Verdict) => (v.p === undefined ? v.name : `${v.name} ${(Math.floor(v.p * 100) / 100).toFixed(2)}`);

/** Positions are css px inside the viewfinder. */
export interface Hit {
  index: number;
  x: number;
  y: number;
  r: number;
}

const TEAL: Stain = [0.02, 0.86, 0.03];
const PINK: Stain = [0.9, 0.04, 0.1];
const GOLD: Stain = [0.12, 0, 0.92];
const SMALL: Stain = [0.12, 0.3, 0.04];
/** Where the phone starts, the cells are placed by hand. Fractions of the viewfinder, sizes as fractions of its width. */
const FIRST: [x: number, y: number, r: number, kind: Placed['kind'], stain: Stain][] = [
  [0.3, 0.27, 0.27, 0, TEAL],
  [0.77, 0.36, 0.25, 0, PINK],
  [0.27, 0.72, 0.24, 1, TEAL],
  [0.56, 0.585, 0.135, 3, [0.18, 0.62, 0.06]],
  [0.8, 0.82, 0.25, 0, GOLD],
  [0.52, 0.12, 0.05, 4, SMALL],
  [0.5, 0.88, 0.05, 4, SMALL],
];
/** How far the smear reaches in every direction. */
const REACH = 1500;

/** A loose grid of cells around the first view. The rest of the smear grows in drifts, and this keeps every view from being empty. */
function scattered(w: number, h: number): Placed[] {
  const r = rng(5);
  const out: Placed[] = [];
  const step = 235;
  const most = Math.floor((REACH - 120) / step);
  for (let j = -most; j <= most; j++)
    for (let i = -most; i <= most; i++) {
      const [x, y, size, kind, stain, depth] = [(i + r() * 0.5 - 0.25) * step, (j + r() * 0.5 - 0.25) * step, 62 + r() * 26, r() < 0.6 ? 0 : 1, [TEAL, PINK, GOLD, TEAL][Math.floor(r() * 4)], r() - 0.5] as const;
      if (Math.abs(x) > w / 2 + size || Math.abs(y) > h / 2 + size) out.push({ x, y, r: size, kind, stain, depth });
    }
  return out;
}

export class Sample {
  /** How far the phone has been moved, css px. */
  offset = { x: 0, y: 0 };
  private renderer: SlideRenderer;
  private field!: Field;
  private net: Classifier | null = null;
  private w = 1;
  private h = 1;
  private last = 0;
  private busyUntil = 0;
  private running = false;
  private fx: Fx = {
    time: 0,
    dark: 0,
    gain: new Float32Array([1, 0.9, 1.12, 0.9]),
    pointer: new Float32Array([0, 0, 100, 0]),
    lens: new Float32Array(4),
    ripples: new Float32Array(16),
    split: -1,
    focus: 0,
    fade: 1,
  };

  constructor(
    private canvas: HTMLCanvasElement,
    private finder: HTMLElement,
  ) {
    this.renderer = new SlideRenderer(canvas);
    const dark = () => (document.documentElement.dataset.theme === 'dark' ? 1 : 0);
    this.fx.dark = dark();
    new MutationObserver(() => {
      gsap.to(this.fx, { dark: dark(), duration: 0.8, ease: 'power2.inOut' });
      this.wake(900);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  async init() {
    await this.renderer.init();
    this.size();
    // The first picture is slow to draw, so it is drawn now and not while the page is flying
    this.renderer.render(this.cam, this.fx);
    new ResizeObserver(() => this.size()).observe(this.finder);
    const { loadClassifier } = await import('../../ui/classifier');
    loadClassifier(base).then(
      (net) => (this.net = net),
      (err) => console.warn('The cells will go unread, the network did not load:', err),
    );
  }

  private size() {
    const [w, h] = [this.finder.clientWidth, this.finder.clientHeight];
    if (!w || (w === this.w && h === this.h)) return;
    [this.w, this.h] = [w, h];
    const area = { x: -REACH, y: -REACH, w: REACH * 2, h: REACH * 2 };
    const first = { x: -w / 2, y: -h / 2, w, h, soft: 8, body: 0.95 };
    this.field = makeField({
      area,
      placed: [...FIRST.map(([x, y, r, kind, stain]) => ({ x: (x - 0.5) * w, y: (y - 0.5) * h, r: r * w, kind, stain, depth: 0 })), ...scattered(w, h)],
      clears: [first],
      tints: [{ x: 0, y: 0, r: 900, stain: [0.02, 0.92, 0.02] }],
      hideouts: [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ x: a * 420 - 60, y: b * 380 - 60, w: 120, h: 120 }))),
      seed: 20,
      density: 1.12,
      size: 0.78,
    });
    this.renderer.setField(this.field, { slide: area, cover: area, label: 0 });
    this.renderer.resize(w, h, Math.min(devicePixelRatio || 1, 1.5));
    this.wake(400);
  }

  start() {
    if (this.running) return;
    this.running = true;
    gsap.ticker.add(this.draw);
  }
  stop() {
    this.running = false;
    gsap.ticker.remove(this.draw);
  }
  /** Draw at full rate for a while. */
  wake(ms: number) {
    this.busyUntil = Math.max(this.busyUntil, performance.now() + ms);
  }

  private get cam() {
    return { x: clampTo(this.offset.x, REACH - 200), y: clampTo(this.offset.y, REACH - 260), k: 1 };
  }

  private draw = () => {
    const now = performance.now();
    const quiet = now > this.busyUntil;
    if (quiet && (now - this.last < 32 || now - this.busyUntil > 12000)) return;
    this.fx.time += Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.renderer.render(this.cam, this.fx);
    this.canvas.dataset.drawn ??= '';
  };

  /** Where a cell is right now. Mirrors the vertex shader. */
  at(i: number) {
    const { place, misc } = this.field;
    const t = this.fx.time;
    const ph = misc[i * 4 + 2] * Math.PI * 2;
    const k = 1 + misc[i * 4 + 1] * 0.09;
    const cam = this.cam;
    const x = place[i * 4] + 5 * Math.sin(t * 0.23 + ph);
    const y = place[i * 4 + 1] + 5 * Math.cos(t * 0.19 + ph * 1.7);
    return { x: (x - cam.x) * k + this.w / 2, y: (y - cam.y) * k + this.h / 2, r: place[i * 4 + 2] * k };
  }

  /** Every cell whose centre is in view, largest first. */
  inView(): Hit[] {
    const out: Hit[] = [];
    for (let index = 0; index < this.field.count; index++) {
      if (this.field.misc[index * 4 + 3] < 0.35) continue;
      const c = this.at(index);
      if (c.x > 0 && c.x < this.w && c.y > 0 && c.y < this.h && c.r > 8) out.push({ index, ...c });
    }
    return out.sort((a, b) => b.r - a.r);
  }

  /** 32x32 stain values around a cell. Null when the pixels could not be read. */
  pixels(c: { x: number; y: number; r: number }) {
    return this.renderer.readPatch(c.x, c.y, c.r * 2.2);
  }

  /** Reads a cell with the network. Null until it has loaded: nothing is ever made up. */
  async read(index: number): Promise<Verdict | null> {
    if (!this.net) return null;
    const patch = await this.pixels(this.at(index));
    if (!patch) return null;
    const { name, p, ms } = this.net.run(patch);
    return { name, p, ms };
  }
}

const clampTo = (v: number, most: number) => Math.max(-most, Math.min(most, v));
