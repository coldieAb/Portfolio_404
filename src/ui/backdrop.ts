// The dust behind the page. It gathers into the project someone points at, or is flying to,
// makes room for the pointer, and stays quiet wherever there is text.
import { DustRenderer, freshState, HALF } from '../engine/dust/renderer';
import { CLEARS, NODES, SIGNS } from '../engine/dust/shaders';
import { clamp, smooth } from '../engine/path';
import type { Frame, Region, Stage } from '../engine/stage';

export type Stain = 'ink' | 'teal' | 'violet' | 'orange' | 'pink';
type Rgb = [number, number, number];

/** A small globe of dust. x, y and radius are fractions of the element it belongs to. */
export interface Orb {
  x: number;
  y: number;
  r: number;
  stain: Stain;
}

/** What a section may ask of the dust. */
export interface Dust {
  /** Keep drawing at full rate for a while. */
  wake(ms: number): void;
  /** Gathers dust into small globes inside an element, for as long as its section is on screen. */
  orbs(el: HTMLElement, list: Orb[]): void;
}

/** The projects the dust has a picture of, in the order the engine keeps them. */
const SHAPES = ['screening', 'law', 'landslides', 'restoration'];
/** How wide each picture is when it is 2.12 high, how much of its room it fills, and how bright it is when drawn at SIZE css px per unit. */
const WIDE = [1.1, 2.5, 2.7, 2.72];
const FILL = [0.94, 0.88, 0.86, 0.84];
const LIT = [0.75, 0.62, 0.72, 0.95];
const SIZE = [210, 168, 152, 148];

/** far, near, and the colour of a finished picture. In the dark these are light, on paper they are how much ink takes away. */
const NIGHT: Record<Stain, [Rgb, Rgb, Rgb]> = {
  ink: [[0.12, 0.33, 0.62], [0.42, 0.92, 0.9], [0.66, 0.74, 1]],
  teal: [[0.06, 0.34, 0.42], [0.38, 0.92, 0.82], [0.38, 0.87, 0.81]],
  violet: [[0.17, 0.16, 0.58], [0.66, 0.62, 1], [0.67, 0.65, 1]],
  orange: [[0.4, 0.16, 0.16], [1, 0.7, 0.42], [1, 0.71, 0.41]],
  pink: [[0.32, 0.13, 0.42], [1, 0.56, 0.72], [1, 0.56, 0.71]],
};
const PAPER: Record<Stain, [Rgb, Rgb, Rgb]> = {
  ink: [[0.62, 0.55, 0.22], [1, 0.42, 0.34], [0.95, 1, 0.5]],
  teal: [[0.7, 0.36, 0.2], [1, 0.26, 0.28], [1, 0.24, 0.25]],
  violet: [[0.62, 0.55, 0.16], [0.86, 1, 0.3], [0.86, 1, 0.3]],
  orange: [[0.34, 0.5, 0.52], [0.13, 0.46, 1], [0.14, 0.44, 1]],
  pink: [[0.46, 0.58, 0.24], [0.16, 1, 0.52], [0.16, 1, 0.52]],
};
const SPARK: [paper: Rgb, night: Rgb] = [[0.95, 1, 0.5], [0.95, 0.97, 1]];

/** How the dust lies behind each stop: height, slope, place in the noise, brightness. */
const POSE: Record<string, [number, number, number, number]> = {
  start: [-0.1, 0.75, 0, 1],
  map: [-0.2, 0.5, 0.8, 0.5],
  why: [-1.1, 0.4, 1.5, 0.6],
  screening: [0.2, -0.55, 2.2, 0.6],
  law: [-0.5, 0.6, 2.9, 0.6],
  landslides: [-0.9, -0.35, 3.6, 0.6],
  restoration: [0.1, 0.6, 4.3, 0.6],
  toolkit: [-1, 0.3, 5, 0.6],
  path: [0.2, -0.45, 5.7, 0.6],
  contact: [-0.4, 0.7, 6.4, 0.75],
  end: [-0.2, 0.5, 7.1, 0.5],
};

const COARSE = matchMedia('(pointer: coarse)').matches;
const USABLE = 'a,button,input,textarea,select,label,summary,[role="slider"],[data-solid],canvas';

interface Box {
  region: Region;
  x: number;
  y: number;
  w: number;
  h: number;
  keep: number;
}
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export class Backdrop implements Dust {
  readonly renderer: DustRenderer;
  readonly state = freshState();
  private small = COARSE || innerWidth < 800;
  private links: HTMLElement[] = [];
  private pointer = { x: 0, y: 0, sx: 0, sy: 0, live: false, on: 0 };
  private pushed: { x: number; y: number; force: number } | null = null;
  /** The project someone points at on the first screen, or -1. */
  private held = -1;
  private leaving = 0;
  /** Someone is pointing at a project right now. */
  private pointing = false;
  /** Where a picture has room on the first screen, css px inside that section. */
  private room = { x: 0, y: 0, w: 1, h: 1 };
  /** On a tall or narrow screen a picture has to stand behind the words, so they need more quiet. */
  private behind = false;
  private boxes: Box[] = [];
  private globes: { el: HTMLElement; box: Box; list: Orb[]; last: [number, number] | null } | null = null;
  private pointedSign = -1;
  private cam = { x: 0, y: 0, k: 1, scroll: 0 };
  private lastDraw = 0;
  private busyUntil = 0;
  private lastTouch = performance.now();
  private samples: number[] = [];
  private refresh = 16.7;
  private settledAt = 0;
  private darkGoal: number;
  /** The first screen is going through the projects by itself. */
  private showing = false;

  constructor(
    private stage: Stage,
    private canvas: HTMLCanvasElement,
  ) {
    this.renderer = new DustRenderer(canvas, this.small ? 18000 : 84000, this.small ? 1.7 : 1.45);
    this.state.dark = document.documentElement.dataset.theme === 'dark' ? 1 : 0;
    this.darkGoal = this.state.dark;
  }

  async start() {
    await this.renderer.init();
    this.measure();
    const { stage } = this;
    stage.on('layout', () => this.measure());
    stage.on('active', () => this.wake(1800));
    stage.on('frame', (f) => this.frame(f));
    this.listen();
    this.wake(2500);
  }

  /** Keep drawing at full rate for a while. */
  wake(ms: number) {
    this.busyUntil = Math.max(this.busyUntil, performance.now() + ms);
  }

  setTheme(dark: boolean) {
    this.darkGoal = dark ? 1 : 0;
    this.wake(1500);
  }

  /** A small push away from a point on screen. */
  burst(x: number, y: number, force = 9) {
    this.pushed = { x, y, force };
    this.wake(2600);
  }

  orbs(el: HTMLElement, list: Orb[]) {
    if (this.globes?.el !== el) {
      const region = this.stage.regions.find((r) => r.el.contains(el));
      if (!region) return;
      this.globes = { el, list, box: this.boxOf(el, region), last: null };
      new ResizeObserver(() => this.globes && (this.globes.box = this.boxOf(el, region))).observe(el);
    }
    this.globes.list = list;
    this.wake(500);
  }

  /** The picture someone asked for on the first screen, by the id of its project. */
  show(id: string | null) {
    clearTimeout(this.leaving);
    const i = id ? SHAPES.indexOf(id) : -1;
    if (i === this.held) return;
    this.held = i;
    for (const a of this.links) a.toggleAttribute('data-lit', i >= 0 && a.dataset.form === id);
    this.wake(1600);
  }

  /* ---------- What the visitor does ---------- */

  private listen() {
    const p = this.pointer;
    this.links = [...document.querySelectorAll<HTMLElement>('[data-form]')];
    const touched = () => (this.lastTouch = performance.now());
    for (const a of this.links) {
      const soon = () => {
        this.pointing = false;
        clearTimeout(this.leaving);
        this.leaving = window.setTimeout(() => this.show(null), 130);
      };
      const on = () => {
        if (this.stage.active !== 'start') return;
        this.pointing = true;
        this.show(a.dataset.form!);
      };
      a.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && on());
      a.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && soon());
      a.addEventListener('focus', () => a.matches(':focus-visible') && on());
      a.addEventListener('blur', soon);
    }
    for (const f of document.querySelectorAll<HTMLElement>('[data-frame]')) {
      const i = this.stage.regions.findIndex((r) => r.id === f.dataset.frame);
      f.addEventListener('pointerenter', () => ((this.pointedSign = i), this.wake(900)));
      f.addEventListener('pointerleave', () => ((this.pointedSign = -1), this.wake(900)));
    }
    addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch') return;
        if (!p.live) [p.sx, p.sy] = [e.clientX, e.clientY];
        [p.x, p.y, p.live] = [e.clientX, e.clientY, true];
        touched();
        this.wake(900);
      },
      { passive: true },
    );
    addEventListener('touchstart', touched, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => (p.live = false));

    const ground = document.querySelector<HTMLElement>('#stage')!;
    const poke = (e: PointerEvent) => (e.target as HTMLElement).closest(USABLE) || this.burst(e.clientX, e.clientY);
    let down: PointerEvent | null = null;
    ground.addEventListener('pointerdown', (e) => (e.pointerType === 'touch' ? (down = e) : e.button === 0 && poke(e)));
    // A finger may be about to scroll, so wait until it lifts in the same place. Scrolling cancels the pointer.
    ground.addEventListener('pointerup', (e) => {
      if (down?.pointerId === e.pointerId && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 10) poke(e);
      down = null;
    });
    ground.addEventListener('pointercancel', () => (down = null));
  }

  /** With nobody pointing at anything, the first screen goes through the projects once by itself. */
  private demonstrate(now: number, moving: boolean) {
    if (this.stage.active !== 'start') {
      this.pointing = false;
      if (this.held >= 0) this.show(null);
    }
    if (this.stage.active !== 'start' || this.pointing || moving) this.lastTouch = now;
    const t = (now - this.lastTouch - 4500) / 1000;
    const turn = 5.4;
    const i = Math.floor(t / turn);
    if (t < 0 || i >= SHAPES.length) {
      if (this.showing && !this.pointing) this.show(null);
      this.showing = false;
      return;
    }
    this.showing = true;
    this.show(t % turn < 3.9 ? SHAPES[i] : null);
    this.wake(300);
  }

  /* ---------- Where things are ---------- */

  private boxOf(el: Element, region: Region, pad = 0, keep = 1): Box {
    const at = region.el.getBoundingClientRect();
    const s = at.width / region.cssW || 1;
    const b = el.getBoundingClientRect();
    return { region, x: (b.left - at.left) / s - pad, y: (b.top - at.top) / s - pad, w: b.width / s + pad * 2, h: b.height / s + pad * 2, keep };
  }

  private measure() {
    const { stage } = this;
    const { view } = stage;
    this.boxes = [];
    for (const region of stage.regions)
      for (const el of region.el.querySelectorAll<HTMLElement>('[data-clear]')) {
        const box = this.boxOf(el, region, 6, el.dataset.clear === 'soft' ? 0.82 : 0.3);
        if (box.w > 12) this.boxes.push(box);
      }
    const start = stage.region('start')!;
    const at = (q: string) => {
      const b = this.boxOf(start.el.querySelector(q)!, start);
      return { l: b.x, r: b.x + b.w, t: b.y, b: b.y + b.h };
    };
    const [head, about, quick] = [at('.headline'), at('.about'), at('.quick')];
    const tall = quick.t > about.b;
    const narrow = !tall && quick.l - about.r < 180;
    this.behind = tall || narrow;
    const box = tall ? { l: 16, r: view.w - 16, t: head.b + 4, b: about.t - 4 } : { l: about.r - 20, r: quick.l + 10, t: head.b - 40, b: start.cssH - 92 };
    if (narrow) Object.assign(box, { l: 16, r: view.w - 16, t: head.t });
    if (tall && box.b - box.t < 120) Object.assign(box, { t: head.t, b: Math.max(about.t, head.t + 260) });
    // Pictures may reach a little past the open column, never past the screen
    this.room = { x: (box.l + box.r) / 2, y: (box.t + box.b) / 2, w: (box.r - box.l) * (this.behind ? 1 : 1.24), h: box.b - box.t };
    if (this.globes) this.globes.box = this.boxOf(this.globes.el, this.globes.box.region);
    this.renderer.resize(view.w, view.full, Math.min(devicePixelRatio || 1, COARSE ? 1.25 : 1.5));
    this.canvas.dataset.grains = String(this.renderer.count);
    this.cam.k = 0;
    this.wake(500);
  }

  /** How much of a section's text shows, as the stage fades it. */
  private opacity({ screen: { visible, s } }: Region) {
    if (!visible) return 0;
    return s < 1 ? smooth(clamp((s - 0.4) / 0.42)) : 1 - smooth(clamp((s - 1.5) / 1.6));
  }

  /** css px to the units of the dust. */
  private get unit() {
    return (2 * HALF) / this.stage.view.full;
  }
  private at(x: number, y: number): [number, number] {
    const { w, full } = this.stage.view;
    return [(x - w / 2) * this.unit, (full / 2 - y) * this.unit];
  }

  /* ---------- Every frame ---------- */

  private frame(f: Frame) {
    const { state: s, stage, renderer } = this;
    if (!renderer.ready) return;
    this.demonstrate(f.now, f.moving);
    const busy = f.moving || f.now < this.busyUntil;
    // At rest the dust only drifts: 30 frames a second, then nothing once the visitor has gone quiet
    if (!busy && (f.now - this.lastDraw < 32 || f.now - this.busyUntil > 12000)) return;
    const dt = clamp((f.now - this.lastDraw) / 1000 || 0.016, 0.001, 0.05);
    this.lastDraw = f.now;
    const ease = (rate: number) => 1 - Math.exp(-dt * rate);
    const toward = (v: number, goal: number, up: number, off = up) => v + clamp(goal - v, -dt / off, dt / up);
    const id = stage.active ?? 'start';
    const { view } = stage;
    const u = this.unit;

    s.time += dt;
    s.since += dt;
    s.fade = Math.min(1, s.fade + dt / 0.8);
    s.dark = toward(s.dark, this.darkGoal, 0.6);

    this.motion(f);
    this.point(dt, ease);

    /* Which picture, and where */
    const travel = stage.travel;
    const ahead = travel ? SHAPES.indexOf(travel.to) : -1;
    const home = stage.region('start')!.screen;
    const asked = !travel && id === 'start' && home.visible ? this.held : -1;
    const want = ahead >= 0 ? ahead : asked;
    if (want >= 0) {
      if (want !== s.sel || s.shape < 0.02) s.since = 0;
      s.sel = want;
      const spot = asked >= 0 ? { x: home.x + this.room.x * home.s, y: home.y + this.room.y * home.s, w: this.room.w, h: this.room.h } : { x: view.w / 2, y: view.h * 0.47, w: view.w * 0.8, h: view.h * 0.62 };
      const scale = FILL[want] * Math.min((spot.h * u) / 2.12, (spot.w * u) / WIDE[want]);
      const [x, y] = this.at(spot.x, spot.y);
      const q = s.shape < 0.02 ? 1 : ease(6);
      s.at[0] += (x - s.at[0]) * q;
      s.at[1] += (y - s.at[1]) * q;
      s.scale += (scale - s.scale) * q;
    }
    // The picture of where a flight leads stays until the text there comes up. One that is already there travels along
    const under = travel && ahead >= 0 ? (s.shape > 0.3 ? 1 : clamp((travel.t - 0.04) / 0.16)) * clamp(1.25 - this.opacity(stage.region(travel.to)!) * 1.6) : 0;
    s.shape = asked >= 0 ? toward(s.shape, 1, 0.75) : toward(s.shape, under, 0.5, 0.7);
    const nx = (this.pointer.sx / view.w) * 2 - 1;
    const ny = 1 - (this.pointer.sy / view.h) * 2;
    s.tilt[0] = 0.42 * Math.sin(s.time * 0.42) * (s.sel === 3 ? 0.35 : 1) + nx * 0.28 * this.pointer.on;
    s.tilt[1] = 0.14 - ny * 0.16 * this.pointer.on + (s.sel === 2 ? 0.16 : 0) - (s.sel === 3 ? 0.1 : 0);

    this.overview(ease);
    this.gather(ease, dt);

    /* Colour and lie of the land */
    const lead = travel && travel.t > 0.3 ? travel.to : id;
    const pose = POSE[lead] ?? POSE.start;
    const stain = (stage.region(lead)?.el.dataset.stain ?? 'ink') as Stain;
    const q = ease(2.6);
    s.pose[0] += (pose[0] - s.pose[0]) * q;
    s.pose[1] += (pose[1] - s.pose[1]) * q;
    s.pose[2] += (pose[2] - s.pose[2]) * ease(1.4);
    s.pose[3] = this.small ? 0.52 : 1;
    s.gain += (pose[3] * (0.62 + 0.38 * s.dark) - s.gain) * q;
    // The same dust in a smaller picture lies closer together, so each grain has to shine less
    const spread = clamp(Math.pow(s.scale / u / (SIZE[s.sel] * (this.small ? 0.62 : 1)), 1.5), 0.3, 2);
    s.lit = LIT[s.sel] * spread * (this.small ? 1.9 : 1) * (0.7 + 0.3 * s.dark);
    this.tint(s.low, stain, 0, q);
    this.tint(s.high, stain, 1, q);
    this.tint(s.tint, (stage.region(SHAPES[s.sel])!.el.dataset.stain ?? 'teal') as Stain, 2, s.shape < 0.1 ? 1 : ease(7));
    s.spark = mix(SPARK[0], SPARK[1], s.dark);

    this.quiet();
    renderer.render(s, dt);
    this.canvas.dataset.drawn ??= '';
    this.canvas.dataset.shape = s.shape > 0.5 ? SHAPES[s.sel] : '';
    this.adapt(f, busy);
  }

  private tint(c: Rgb, stain: Stain, part: 0 | 1 | 2, q: number) {
    const goal = mix(PAPER[stain][part], NIGHT[stain][part], this.state.dark);
    for (let i = 0; i < 3; i++) c[i] += (goal[i] - c[i]) * q;
  }

  /** How far the page moved since the last picture. */
  private motion(f: Frame) {
    const { state: s, cam } = this;
    const u = this.unit;
    s.flow = [0, 0];
    s.zoom = 1;
    if (cam.k) {
      let dx = (cam.x - f.cam.x) * f.cam.k;
      let dy = (cam.y - f.cam.y) * f.cam.k;
      // On narrow screens the camera steps over to the next column, which looks like nothing happened
      if (this.stage.flow && f.cam.k === cam.k && Math.abs(dx) > 1) [dx, dy] = [0, cam.scroll - f.scroll];
      s.flow = [clamp(dx * u, -1.4, 1.4), clamp(-dy * u, -1.4, 1.4)];
      s.zoom = clamp(f.cam.k / cam.k, 0.86, 1.16);
    }
    Object.assign(cam, f.cam, { scroll: f.scroll });
  }

  private point(dt: number, ease: (rate: number) => number) {
    const { state: s, pointer: p } = this;
    const q = ease(18);
    const [ox, oy] = this.at(p.sx, p.sy);
    p.sx += (p.x - p.sx) * q;
    p.sy += (p.y - p.sy) * q;
    p.on += ((p.live ? 1 : 0) - p.on) * ease(5);
    if (p.on < 0.004) p.on = 0;
    const [x, y] = this.at(p.sx, p.sy);
    s.drag[0] += ((x - ox) / dt - s.drag[0]) * ease(14);
    s.drag[1] += ((y - oy) / dt - s.drag[1]) * ease(14);
    s.pointer = [x, y, 0.62, p.on * 8 * (1 - Math.max(s.shape, s.signs) * 0.65)];
    const b = this.pushed;
    this.pushed = null;
    const [bx, by] = b ? this.at(b.x, b.y) : [0, 0];
    s.burst = [bx, by, 1.15, b?.force ?? 0];
  }

  /** Seen from far away, the dust draws a small sign for every section. */
  private overview(ease: (rate: number) => number) {
    const { state: s, stage } = this;
    const near = stage.cam.k / stage.map.from.k;
    s.signs = 1 - smooth(clamp((near - 1.3) / 1.7));
    if (s.signs <= 0) return;
    const u = this.unit;
    stage.regions.slice(0, SIGNS).forEach((r, i) => {
      const [x, y] = stage.toScreen(r.rect.x + r.rect.w / 2, r.rect.y + r.rect.h / 2);
      const [w, h] = [r.rect.w * stage.cam.k, r.rect.h * stage.cam.k];
      const [wx, wy] = this.at(x, y);
      s.sign.set([wx, wy, Math.min(w / 3.7, h / 2.7) * u, 0], i * 4);
      const stain = (r.el.dataset.stain ?? 'ink') as Stain;
      const c = mix(PAPER[stain][2], NIGHT[stain][2], s.dark);
      const q = ease(9);
      for (let k = 0; k < 3; k++) s.signCol[i * 3 + k] += (c[k] * (this.pointedSign === i ? 1.3 : 0.85) * (this.small ? 0.4 : 1) - s.signCol[i * 3 + k]) * q;
    });
  }

  /** The globes, where a section has some. */
  private gather(ease: (rate: number) => number, dt: number) {
    const { state: s, globes: g } = this;
    s.carry = [0, 0];
    const at = g?.box.region.screen;
    const on = !!g && !!at?.visible && at.s < 3;
    s.nodes = clamp(s.nodes + (on ? dt / 0.9 : -dt / 0.6));
    if (!g || !at || !on) {
      if (g) g.last = null;
      return;
    }
    const u = this.unit;
    const origin = this.at(at.x + g.box.x * at.s, at.y + g.box.y * at.s);
    if (g.last && s.nodes > 0.02) {
      const [dx, dy] = [origin[0] - g.last[0], origin[1] - g.last[1]];
      if (Math.abs(dx) + Math.abs(dy) < 2 * HALF) s.carry = [dx, dy];
    }
    g.last = origin;
    const size = g.box.w * at.s * u;
    g.list.slice(0, NODES).forEach((o, i) => {
      s.node.set([origin[0] + o.x * size, origin[1] - o.y * size, o.r * size, 0], i * 4);
      const c = mix(PAPER[o.stain][2], NIGHT[o.stain][2], s.dark);
      const q = s.nodes < 0.05 ? 1 : ease(5);
      for (let k = 0; k < 3; k++) s.nodeCol[i * 3 + k] += (c[k] - s.nodeCol[i * 3 + k]) * q;
    });
  }

  /** Text on screen right now keeps the dust behind it dim. */
  private quiet() {
    const { state: s, stage } = this;
    const { w, full } = stage.view;
    s.clears = 0;
    for (const { region, x, y, w: bw, h: bh, keep } of this.boxes) {
      const at = region.screen;
      if (!at.visible || s.clears >= CLEARS) continue;
      const [cx, cy, hw, hh] = [at.x + (x + bw / 2) * at.s, at.y + (y + bh / 2) * at.s, (bw / 2) * at.s, (bh / 2) * at.s];
      if (cx + hw < 0 || cx - hw > w || cy + hh < 0 || cy - hh > full) continue;
      const here = this.opacity(region);
      s.clear.set([cx, cy, hw, hh], s.clears * 4);
      const quiet = this.behind ? keep + ((keep > 0.5 ? 0.3 : 0.18) - keep) * s.shape : keep;
      s.dim[s.clears++] = 1 - (1 - quiet) * here;
    }
  }

  /** Draws less if frames arrive late, and everything again when there is room. Sharp dust at 70 frames a second looks better than blurred dust at 140. */
  private adapt(f: Frame, busy: boolean) {
    if (!busy || f.dt >= 50) return;
    const s = this.samples;
    s.push(f.dt);
    if (s.length < 45) return;
    s.sort((a, b) => a - b);
    const median = s[22];
    const slow = s[36];
    this.refresh = Math.min(this.refresh, Math.max(6.2, s[4]));
    s.length = 0;
    const r = this.renderer;
    const goal = Math.max(this.refresh, 1000 / 72);
    if (median > goal * 1.3 || slow > goal * 2) {
      this.settledAt = f.now;
      if (r.quality > 0.5) r.setQuality(Math.max(0.5, r.quality - 0.125));
    } else if (r.quality < 1 && f.now - this.settledAt > 5000 && slow < goal * 1.25) {
      this.settledAt = f.now;
      r.setQuality(Math.min(1, r.quality + 0.125));
    }
  }
}
