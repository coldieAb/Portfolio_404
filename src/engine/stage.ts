// The stage owns the world: where each region sits on the map, where the camera is,
// and how scrolling, dragging and jumping move it. Native scrolling is the source of
// truth, so the scroll bar, keyboard, touch and assistive tech all work as usual.
import Lenis from 'lenis';
import { buildFlow, buildPath, clamp, flight, lerp, smooth, type Cam, type Located, type Path, type Stop } from './path';
import type { Echo, Rect } from './slide/cells';

export const MAP = 'map';

export interface Region {
  id: string;
  el: HTMLElement;
  /** World pixels per css pixel. The first region is tiny on the map, so arriving there means zooming far in. */
  u: number;
  rect: Rect; // world
  /** Where it also shows up: below the section before it, when that one is in another column. */
  echo: { x: number; y: number } | null;
  cssW: number;
  cssH: number;
  screen: { x: number; y: number; s: number; visible: boolean };
}

export interface World {
  slide: Rect;
  cover: Rect;
  field: Rect;
  label: number; // room for the name at the end of the map, negative when it is along the top
  wide: boolean;
  /** Patches of the map that are shown twice, so that scrolling from one column to the next has no seam. */
  echoes: Echo[];
  /** Open ground between two sections of a column. Only on narrow screens. */
  between: Rect[];
}

/** The part of Lenis the stage uses. */
interface Scroller {
  readonly scroll: number;
  scrollTo(v: number, o: { immediate: boolean; force: boolean }): void;
  raf(now: number): void;
  resize(): void;
  destroy(): void;
}

export interface Frame {
  now: number;
  dt: number;
  cam: Cam;
  scroll: number;
  /** 0..1 along the whole tour */
  progress: number;
  moving: boolean;
}

type Events = {
  layout: [];
  frame: [Frame];
  active: [id: string, previous: string | null];
  arrive: [id: string];
};

const TOUCH = matchMedia('(pointer: coarse)');

/** Fingers scroll the page themselves. Lenis would make every swipe wait for its touch listeners. */
function nativeScroller(): Scroller {
  // Asking for scrollY in the middle of a frame forces a layout. The scroll event comes before the
  // frame, when the answer is free.
  let y = window.scrollY;
  const read = () => void (y = window.scrollY);
  addEventListener('scroll', read, { passive: true });
  return {
    get scroll() {
      return y;
    },
    scrollTo(v) {
      window.scrollTo({ top: v, behavior: 'instant' });
      y = v;
    },
    raf() {},
    resize: read,
    destroy: () => removeEventListener('scroll', read),
  };
}

export class Stage {
  regions: Region[] = [];
  world!: World;
  path!: Path;
  stops: Stop[] = [];
  /** The whole map. A stop of the tour on a wide screen, a place to look from on a narrow one. */
  map!: Stop;
  view = { w: 1, h: 1, full: 1 };
  cam: Cam = { x: 0, y: 0, k: 1 };
  active: string | null = null;
  moving = false;
  /** Narrow screens: one continuous page that follows the finger, without flights or stops. */
  flow = false;
  /** Narrow screens: looking at the whole map while the page stays where it was. */
  aside = false;
  private asideAt = 0;
  private scroller: Scroller;

  private free = { x: 0, y: 0, k: 1 };
  private freeTarget = { x: 0, y: 0, k: 1 };
  private drag: { id: number; x: number; y: number; vx: number; vy: number; t: number } | null = null;
  private jump: { f: { at(t: number): Cam }; t0: number; ms: number; to: string } | null = null;
  private glide: { from: number; to: number; v0: number; t0: number; T: number } | null = null;
  private arrived = new Set<string>();
  private lastInput = 0;
  private lastWheel = { t: 0, d: 0 };
  private guard = false;
  private steady = 0;
  private inner = false;
  private touching = false;
  private direction = 1;
  private lastScroll = 0;
  private last = 0;
  private lastCam: Cam = { x: 0, y: 0, k: 0 };
  private quietFrames = 0;
  private listeners: { [K in keyof Events]?: ((...a: Events[K]) => void)[] } = {};
  private stopped = false;

  constructor(
    private root: HTMLElement,
    private track: HTMLElement,
    private canvas: HTMLElement,
    private scaleFor: (id: string, wide: boolean) => number,
  ) {
    this.scroller = TOUCH.matches
      ? nativeScroller()
      : new Lenis({
          autoRaf: false,
          lerp: 0.115,
          wheelMultiplier: 1,
          prevent: () => this.inner,
          virtualScroll: (e) => this.onVirtualScroll(e),
        });
    for (const el of root.querySelectorAll<HTMLElement>('[data-region]')) {
      // Starts as visible, so the first placement hides whatever is off screen
      el.dataset.on = '';
      this.regions.push({
        id: el.dataset.region!,
        el,
        u: 1,
        rect: { x: 0, y: 0, w: 0, h: 0 },
        echo: null,
        cssW: 0,
        cssH: 0,
        screen: { x: 0, y: 0, s: 1, visible: true },
      });
    }
    this.bind();
  }

  on<K extends keyof Events>(name: K, fn: (...a: Events[K]) => void) {
    ((this.listeners[name] ??= []) as ((...a: Events[K]) => void)[]).push(fn);
    return this;
  }

  private emit<K extends keyof Events>(name: K, ...a: Events[K]) {
    for (const fn of this.listeners[name] ?? []) fn(...a);
  }

  region(id: string) {
    return this.regions.find((r) => r.id === id);
  }

  /* ---------- Layout ---------- */

  layout() {
    const at = this.path ? this.path.locate(this.scroller.scroll) : null;
    const keep = at && { id: this.stops[at.seg.stop].id, leaving: at.seg.kind !== 'stay', t: at.t };
    const w = this.root.clientWidth;
    // Sections are laid out for the screen with the browser's address bar showing. The stage itself
    // reaches further down, or text would be cut off there once the bar slides away.
    const h = parseFloat(getComputedStyle(this.regions[0].el).minHeight) || this.root.clientHeight;
    this.view = { w, h, full: this.canvas.clientHeight };
    const wide = w >= 900 && w / h > 1;
    this.flow = !wide;

    for (const r of this.regions) {
      r.cssW = r.el.offsetWidth;
      r.cssH = r.el.offsetHeight;
      r.u = this.scaleFor(r.id, wide);
      r.rect.w = r.cssW * r.u;
      r.rect.h = r.cssH * r.u;
    }

    const by = (id: string) => this.region(id)!;
    const reach = 40 + 140 * clamp(w / 1440, 0.6, 1.35); // open ground around a section
    const gapX = wide ? w * 0.24 : Math.max(w * 0.3, reach * 2); // no two columns are ever in sight at once
    const gapY = wide ? h * 0.32 : clamp(h * 0.12, 72, 130);
    const columns = wide
      ? [
          ['start', 'toolkit'], // with 'path' under the start
          ['screening', 'law'],
          ['restoration', 'landslides'],
          ['why', 'contact'],
        ]
      : [
          ['start', 'path', 'toolkit'],
          ['screening'],
          ['law', 'landslides', 'restoration'],
          ['why', 'contact'],
        ];
    const m = wide ? Math.max(70, w * 0.055) : 46; // margin along the edge of the map
    const labelSize = wide ? w * 0.92 : h * 0.95;
    const left = m * 1.6 + (wide ? labelSize : 0);
    const top = m * 1.6 + (wide ? 0 : labelSize);

    let bottom = 0;
    const folds = new Map<string, { x: number; y: number }>();
    const echoes: Echo[] = [];
    const between: Rect[] = [];
    for (const r of this.regions) r.echo = null;
    if (wide) {
      const start = by('start').rect;
      const second = by('path').rect;
      const row0 = Math.max(second.h + start.h + gapY * 1.2, ...columns.map((c) => (c[0] === 'start' ? 0 : by(c[0]).rect.h)));
      columns.forEach((col, i) => {
        const cx = left + gapX * 0.5 + i * (w + gapX) + w / 2;
        const a = by(col[0]);
        const b = by(col[1]);
        a.rect.x = cx - a.rect.w / 2 + (col[0] === 'start' ? w * 0.1 : 0);
        a.rect.y = top + gapY * 0.5 + (row0 - a.rect.h) * 0.5;
        if (col[0] === 'start') {
          // The first screen is tiny on the map, so it shares its place with the section after it
          second.x = cx - second.w / 2;
          second.y = top + gapY * 0.5 + row0 - second.h;
          start.y = (top + gapY * 0.5 + second.y - start.h) / 2;
        }
        b.rect.x = cx - b.rect.w / 2;
        b.rect.y = top + gapY * 1.5 + row0 + (i % 2 ? 0 : h * 0.05);
        bottom = Math.max(bottom, b.rect.y + b.rect.h);
      });
    } else {
      // The tour reads down each column. At the foot of a column the first screen of the next one is
      // shown once more. When that copy fills the screen the camera steps over to the real one, which
      // looks exactly the same, so the page goes on without a seam.
      const screen = this.view.full + reach;
      const heights = columns.map((col, i) => col.reduce((s, id) => s + by(id).rect.h + gapY, i < columns.length - 1 ? screen : -gapY));
      const tall = Math.max(...heights);
      let foot = { x: 0, y: 0 };
      columns.forEach((col, i) => {
        const x = left + gapX * 0.5 + i * (w + gapX);
        let y = top + gapY * 0.5 + (tall - heights[i]) / 2;
        if (i) {
          const fold = { x: x - foot.x, y: y - foot.y };
          folds.set(col[0], fold);
          by(col[0]).echo = foot;
          echoes.push({ from: { x: x - reach, y: y - reach, w: w + reach * 2, h: screen + reach }, dx: -fold.x, dy: -fold.y });
        }
        col.forEach((id, n) => {
          const { rect } = by(id);
          rect.x = x + (w - rect.w) / 2;
          rect.y = y;
          y += rect.h + gapY;
          if (n < col.length - 1) between.push({ x: x + w * 0.1, y: y - gapY - 40, w: w * 0.8, h: gapY + 80 });
        });
        foot = { x, y };
      });
      bottom = top + gapY * 0.5 + tall;
    }

    const slide = {
      x: 0,
      y: 0,
      w: left + columns.length * (w + gapX) + m * 1.6,
      h: bottom + gapY * 0.5 + m * 1.6,
    };
    const cover = {
      x: wide ? labelSize + m : m,
      y: wide ? m : labelSize + m,
      w: slide.w - (wide ? labelSize : 0) - m * 2,
      h: slide.h - (wide ? 0 : labelSize) - m * 2,
    };
    const pad = m * 0.5;
    this.world = {
      slide,
      cover,
      field: { x: cover.x + pad, y: cover.y + pad, w: cover.w - pad * 2, h: cover.h - pad * 2 },
      label: wide ? labelSize : -labelSize,
      wide,
      echoes,
      between,
    };

    // Stops along the tour
    const hold = wide ? Math.max(70, h * 0.1) : 0;
    this.map = this.mapStop(hold);
    this.stops = [];
    for (const r of this.regions) {
      const k = 1 / r.u;
      const cx = r.rect.x + r.rect.w / 2;
      const tallBy = r.cssH - h;
      const mid = r.rect.y + r.rect.h / 2;
      const from = { x: cx, y: tallBy > 1 ? r.rect.y + (h * r.u) / 2 : mid, k };
      const to = { x: cx, y: tallBy > 1 ? r.rect.y + r.rect.h - (h * r.u) / 2 : mid, k };
      this.stops.push({ id: r.id, from, to, pan: Math.max(0, tallBy), hold });
      if (wide && this.stops.length === 1) this.stops.push(this.map);
    }
    // The tour ends by zooming out to everything that has been seen
    if (wide) this.stops.push({ ...this.map, hold: 0, id: 'end' });

    this.path = wide ? buildPath(this.stops, w, h) : buildFlow(this.stops, folds);
    this.track.style.height = `${this.path.length + this.view.full}px`;
    this.scroller.resize();
    if (keep) {
      // Turning a tablet switches between the two kinds of tour, and only one of them has these stops
      const known = this.indexOf(keep.id);
      const i = known >= 0 ? known : keep.id === MAP ? 0 : this.stops.length - 1;
      const seg = this.path.segments[Math.min(this.path.segments.length - 1, i * 2 + (known >= 0 && keep.leaving ? 1 : 0))];
      this.setScroll(lerp(seg.a, seg.b, keep.t));
      this.asideAt = this.scroller.scroll;
    }
    if (wide) this.setAside(false);
    this.lastCam.k = 0;
    this.emit('layout');
  }

  private mapStop(hold: number): Stop {
    const { w, h } = this.view;
    const { slide, wide } = this.world;
    // On a narrow screen the map stands upright between the caption and the buttons
    const top = clamp(h * 0.11, 78, 116) + (w < 600 ? 112 : 84);
    const room = h - 88 - top;
    const k = wide ? Math.min((w * 0.94) / slide.w, (h * 0.6) / slide.h) : Math.min((w * 0.44) / slide.w, room / slide.h);
    const c = {
      x: slide.x + slide.w / 2 + (wide ? 0 : (w * 0.23) / k),
      y: slide.y + slide.h / 2 - (wide ? h * 0.012 : top + room / 2 - h / 2) / k,
      k,
    };
    return { id: MAP, from: c, to: c, pan: 0, hold };
  }

  /* ---------- Moving around ---------- */

  private setScroll(v: number) {
    this.scroller.scrollTo(v, { immediate: true, force: true });
    this.lastScroll = v;
  }

  indexOf(id: string) {
    return this.stops.findIndex((s) => s.id === id);
  }

  private setAside(on: boolean) {
    this.aside = on;
    document.documentElement.toggleAttribute('data-aside', on);
  }

  private fly(from: Cam, to: Cam, id: string) {
    const f = flight(from, to, this.view.w, 1.25);
    this.jump = { f, t0: performance.now(), ms: clamp(520 + f.S * 420, 700, 2100), to: id };
  }

  /** From the whole map back to the place the page was left at. */
  back() {
    if (!this.aside) return;
    this.setAside(false);
    const here = this.path.locate(this.scroller.scroll);
    this.fly({ ...this.cam }, here.cam, this.idAt(here));
  }

  /** Fly straight to a stop, whatever lies between. */
  go(id: string, opts: { instant?: boolean } = {}) {
    if (this.flow && id === MAP) {
      if (this.aside) return;
      this.glide = null;
      this.asideAt = this.scroller.scroll;
      this.setScroll(this.asideAt);
      this.setAside(true);
      return this.fly({ ...this.cam }, this.map.from, MAP);
    }
    const i = this.indexOf(id);
    if (i < 0) return;
    // One pixel in, so the position belongs to this stop and not to the flight that ends here
    const start = this.path.starts[i] + (i ? 1 : 0);
    const from = { ...this.cam };
    const to = this.stops[i].from;
    this.glide = null;
    this.setAside(false);
    this.setScroll(start);
    this.freeTarget = { x: 0, y: 0, k: 1 };
    this.free = { x: 0, y: 0, k: 1 };
    if (opts.instant) {
      this.jump = null;
      return;
    }
    this.fly(from, to, id);
  }

  private glideTo(to: number, seconds: number) {
    this.glide = { from: this.scroller.scroll, to, v0: 0, t0: performance.now(), T: seconds };
  }

  step(by: 1 | -1) {
    const here = this.path.locate(this.scroller.scroll);
    const between = here.seg.kind !== 'stay';
    let i = here.seg.stop + (between && by > 0 ? 1 : by);
    if (between && by < 0) i = here.seg.stop;
    // Panning part-way down a tall region: "back" means its top
    if (here.seg.kind === 'stay' && by < 0 && here.t > 0.5 && this.stops[here.seg.stop].pan > 0) i = here.seg.stop;
    i = clamp(i, 0, this.stops.length - 1);
    if (this.flow && !this.aside) {
      // The next section is right below: scroll on to it
      const to = this.path.starts[i] + (i ? 1 : 0);
      const far = Math.abs(to - this.scroller.scroll) / this.view.h;
      if (far < 2.2) return this.glideTo(to, clamp(far, 0.6, 1.3));
    }
    this.go(this.stops[i].id);
  }

  /** How much of the current region is still below the screen, in css px. */
  get below() {
    const { seg } = this.path.locate(this.scroller.scroll);
    const stop = this.stops[seg.stop];
    if (seg.kind !== 'stay' || stop.pan < 80) return 0;
    const left = seg.a + stop.hold * 0.35 + stop.pan - this.scroller.scroll;
    return left > 60 ? left : 0;
  }

  /** The flight under way, if there is one: where it leads, and how far along it is. */
  get travel(): { to: string; t: number } | null {
    const j = this.jump;
    if (j) return { to: j.to, t: clamp((this.last - j.t0) / j.ms) };
    const { seg, t } = this.path.locate(this.scroller.scroll);
    if (seg.kind !== 'fly') return null;
    return this.direction < 0 ? { to: this.stops[seg.stop].id, t: 1 - t } : { to: this.stops[seg.stop + 1].id, t };
  }

  /** Scroll on through a tall region, or fly to the next one. */
  more() {
    const left = this.below;
    if (!left || this.jump) return this.step(1);
    const by = left < this.view.h * 1.05 ? left : this.view.h * 0.78;
    this.glideTo(this.scroller.scroll + by, clamp(by / 900, 0.6, 1.1));
  }

  /** Zoom by a factor around a point on screen (default: the centre). */
  zoom(factor: number, px = this.view.w / 2, py = this.view.h / 2) {
    const base = this.cam.k / this.free.k;
    const map = this.map.from.k;
    const k = clamp(this.freeTarget.k * factor, (map * 0.8) / base, 7 / base);
    const before = base * this.freeTarget.k;
    const after = base * k;
    this.freeTarget.x += (px - this.view.w / 2) * (1 / before - 1 / after);
    this.freeTarget.y += (py - this.view.h / 2) * (1 / before - 1 / after);
    this.freeTarget.k = k;
  }

  get wandering() {
    const f = this.freeTarget;
    return Math.abs(f.x) + Math.abs(f.y) > 2 || Math.abs(f.k - 1) > 0.01;
  }

  release() {
    this.freeTarget = { x: 0, y: 0, k: 1 };
  }

  toScreen(x: number, y: number) {
    return [(x - this.cam.x) * this.cam.k + this.view.w / 2, (y - this.cam.y) * this.cam.k + this.view.h / 2] as const;
  }

  toWorld(px: number, py: number) {
    return [(px - this.view.w / 2) / this.cam.k + this.cam.x, (py - this.view.h / 2) / this.cam.k + this.cam.y] as const;
  }

  /* ---------- Input ---------- */

  /** Whether a scroll belongs to a scrolling box under the pointer. Only at rest, and only while the box has room left. */
  private readsInside(e: { deltaY: number; event: Event }) {
    const box = (e.event.target as Element | null)?.closest?.('[data-scroll]');
    if (!box || this.moving || this.glide || this.jump) return false;
    return e.deltaY > 0 ? box.scrollHeight - box.clientHeight - box.scrollTop > 1 : box.scrollTop > 1;
  }

  private onVirtualScroll(e: { deltaY: number; event: Event }) {
    const now = performance.now();
    this.inner = this.readsInside(e);
    if (this.inner) return true;
    if (e.event.type === 'wheel') {
      if ((e.event as WheelEvent).ctrlKey) return false; // pinch: handled below
      const d = Math.abs(e.deltaY);
      const gap = now - this.lastWheel.t;
      // After landing, ignore the tail of the same flick. A pause, a fresh push, or turning the
      // wheel steadily (a tail only ever fades) counts as new intent.
      if (this.guard) {
        this.steady = d > 15 && d >= this.lastWheel.d ? this.steady + 1 : 0;
        const fresh = gap > 160 || d > this.lastWheel.d * 1.6 + 12 || this.steady > 3;
        this.lastWheel = { t: now, d };
        if (!fresh) {
          // Lenis leaves an ignored event to the browser, which would scroll the page itself
          if (e.event.cancelable) e.event.preventDefault();
          return false;
        }
        this.guard = false;
      }
      this.lastWheel = { t: now, d };
    }
    this.userMoved(now);
    return true;
  }

  private userMoved(now: number) {
    this.lastInput = now;
    this.glide = null;
    if (this.wandering) this.release();
  }

  private bind() {
    const { root } = this;
    let from = 0;
    addEventListener(
      'touchstart',
      (e) => {
        this.touching = true;
        this.glide = null;
        from = e.touches[0].clientY;
      },
      { passive: true },
    );
    if (!(this.scroller instanceof Lenis)) {
      addEventListener(
        'touchmove',
        (e) => {
          this.userMoved(performance.now());
          // The page holds still while the whole map is showing, and a swipe leads back to it
          if (this.aside && Math.abs(e.touches[0].clientY - from) > 24) this.back();
        },
        { passive: true },
      );
      addEventListener('wheel', () => this.userMoved(performance.now()), { passive: true });
    }
    const lift = () => ((this.touching = false), (this.lastInput = performance.now()));
    addEventListener('touchend', lift, { passive: true });
    addEventListener('touchcancel', lift, { passive: true });
    addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select,[role="slider"],[role="dialog"],[data-keys]')) return;
      if (e.key === 'ArrowRight') (e.preventDefault(), this.step(1));
      else if (e.key === 'ArrowLeft') (e.preventDefault(), this.step(-1));
      else if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'].includes(e.key)) this.userMoved(performance.now());
    });

    // Pinch on a trackpad zooms, as it does on any map
    root.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        this.zoom(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      },
      { passive: false },
    );

    // Drag the page with a mouse or pen
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t.closest('a,button,input,textarea,select,label,summary,canvas:not([data-slide]),[data-still]')) return;
      // Leave the contact text alone so it can be selected. Nowhere else can it be (base.css).
      const range = t.closest('#contact') && document.caretPositionFromPoint?.(e.clientX, e.clientY);
      if (range && range.offsetNode.nodeType === Node.TEXT_NODE && t.closest('p,h1,h2,h3,h4,li,dd,dt,td,blockquote,figcaption,span')) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: 0, vy: 0, t: e.timeStamp };
      root.setPointerCapture(e.pointerId);
      root.dataset.dragging = '';
      e.preventDefault();
    });
    root.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      const dt = Math.max(1, e.timeStamp - d.t);
      this.freeTarget.x -= dx / this.cam.k;
      this.freeTarget.y -= dy / this.cam.k;
      this.free.x = this.freeTarget.x;
      this.free.y = this.freeTarget.y;
      d.vx = lerp(d.vx, dx / dt, 0.5);
      d.vy = lerp(d.vy, dy / dt, 0.5);
      d.x = e.clientX;
      d.y = e.clientY;
      d.t = e.timeStamp;
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      delete root.dataset.dragging;
      if (e.timeStamp - d.t < 60) {
        this.freeTarget.x -= (d.vx * 190) / this.cam.k;
        this.freeTarget.y -= (d.vy * 190) / this.cam.k;
      }
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);

    // Keyboard and screen-reader focus brings its region along
    root.addEventListener('focusin', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-region]')?.dataset.region;
      if (!id || id === this.active) return;
      if ((e.target as HTMLElement).matches(':focus-visible')) this.go(id);
    });
  }

  /* ---------- Every frame ---------- */

  tick(now: number) {
    if (this.stopped || !this.path) return;
    const dt = Math.min(50, now - this.last || 16);
    this.last = now;

    if (this.glide) {
      const g = this.glide;
      const t = clamp((now - g.t0) / 1000 / g.T);
      // Cubic Hermite: starts at the speed the reader was already going, lands at rest
      const t2 = t * t;
      const t3 = t2 * t;
      const v = g.from * (2 * t3 - 3 * t2 + 1) + g.v0 * g.T * (t3 - 2 * t2 + t) + g.to * (3 * t2 - 2 * t3);
      this.scroller.scrollTo(v, { immediate: true, force: true });
      if (t >= 1) {
        this.glide = null;
        this.guard = !this.flow;
        this.steady = 0;
        this.lastWheel.t = now;
      }
    } else this.scroller.raf(now);

    const scroll = this.scroller.scroll;
    const speed = ((scroll - this.lastScroll) / dt) * 1000;
    if (Math.abs(speed) > 4) this.direction = Math.sign(speed);
    this.lastScroll = scroll;

    const here = this.path.locate(scroll);
    this.maybeSettle(now, scroll, speed, here);
    if (this.aside) {
      // Keys and the scroll bar still move the page. That leads back to it as well.
      if (this.jump) this.asideAt = scroll;
      else if (Math.abs(scroll - this.asideAt) > 2) this.back();
    }
    const base = this.aside ? this.map.from : here.cam;

    // Drag and zoom are an offset from the tour. Scrolling lets it spring back.
    const f = this.free;
    const g = this.freeTarget;
    const ease = 1 - Math.exp(-dt / (this.wandering ? 90 : 170));
    f.x = lerp(f.x, g.x, ease);
    f.y = lerp(f.y, g.y, ease);
    f.k = Math.exp(lerp(Math.log(f.k), Math.log(g.k), ease));

    let cam: Cam = { x: base.x + f.x, y: base.y + f.y, k: base.k * f.k };
    if (this.jump) {
      const j = this.jump;
      const t = clamp((now - j.t0) / j.ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const c = j.f.at(e);
      const blend = smooth(clamp((t - 0.82) / 0.18));
      cam = { x: lerp(c.x, cam.x, blend), y: lerp(c.y, cam.y, blend), k: Math.exp(lerp(Math.log(c.k), Math.log(cam.k), blend)) };
      if (t >= 1) this.jump = null;
    }
    this.cam = cam;

    const l = this.lastCam;
    const moved = Math.abs(cam.x - l.x) * cam.k > 0.02 || Math.abs(cam.y - l.y) * cam.k > 0.02 || Math.abs(cam.k / l.k - 1) > 1e-5;
    if (moved) {
      this.place();
      this.lastCam = { ...cam };
      this.quietFrames = 0;
    } else if (++this.quietFrames === 8) this.rest();

    this.moving = moved;
    this.updateActive(here, now);
    this.emit('frame', { now, dt, cam, scroll, progress: clamp(scroll / this.path.length), moving: moved });
  }

  private maybeSettle(now: number, scroll: number, speed: number, here: Located) {
    if (this.glide || this.jump || this.touching || here.seg.kind !== 'fly') return;
    const quiet = now - Math.max(this.lastInput, this.lastWheel.t);
    if (quiet < 85) return;
    // On touch screens wait for the browser's own momentum to fade
    if (TOUCH.matches && Math.abs(speed) > 260) return;
    if (here.t <= 0.0005 || here.t >= 0.9995) return;
    const forward = this.direction > 0 ? here.t > 0.03 : here.t > 0.97;
    const to = forward ? here.seg.b + 1 : here.seg.a - 1;
    const dist = Math.abs(to - scroll);
    const T = clamp(dist / (this.view.h * 1.15), 0.42, 1.25);
    // Never start so fast that the curve would overshoot
    const max = (3 * dist) / T;
    this.glide = { from: scroll, to, v0: clamp(speed, -max, max), t0: now, T };
  }

  /** Moves every region's DOM to match the camera. */
  private place() {
    const { cam, view } = this;
    const dpr = devicePixelRatio || 1;
    for (const r of this.regions) {
      const s = cam.k * r.u;
      const w = r.cssW * s;
      const h = r.cssH * s;
      let x = (r.rect.x - cam.x) * cam.k + view.w / 2;
      let y = (r.rect.y - cam.y) * cam.k + view.h / 2;
      const seen = () => s > 0.36 && s < 5 && x < view.w + 60 && y < view.full + 60 && x + w > -60 && y + h > -60;
      let visible = seen();
      if (!visible && r.echo) {
        x = (r.echo.x - cam.x) * cam.k + view.w / 2;
        y = (r.echo.y - cam.y) * cam.k + view.h / 2;
        visible = seen();
      }
      if (this.flow && Math.abs(s - 1) < 1e-4) {
        // Whole device pixels all the way, so text stays sharp while it scrolls
        x = Math.round(x * dpr) / dpr;
        y = Math.round(y * dpr) / dpr;
      }
      const sc = r.screen;
      sc.x = x;
      sc.y = y;
      sc.s = s;
      if (visible) {
        const o = s < 1 ? smooth(clamp((s - 0.4) / 0.42)) : 1 - smooth(clamp((s - 1.5) / 1.6));
        r.el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${s.toFixed(5)})`;
        r.el.style.opacity = o.toFixed(3);
        if (!sc.visible) r.el.dataset.on = '';
      } else if (sc.visible) {
        delete r.el.dataset.on;
        r.el.style.opacity = '0';
      }
      sc.visible = visible;
    }
  }

  /** The camera has stopped: snap to whole device pixels so text is perfectly sharp. */
  private rest() {
    const d = devicePixelRatio || 1;
    for (const r of this.regions) {
      if (!r.screen.visible || Math.abs(r.screen.s - 1) > 0.002) continue;
      const snap = (v: number) => Math.round(v * d) / d;
      r.el.style.transform = `translate3d(${snap(r.screen.x)}px,${snap(r.screen.y)}px,0)`;
    }
  }

  private idAt(here: Located) {
    return this.stops[here.seg.kind !== 'stay' && here.t > 0.5 ? here.seg.stop + 1 : here.seg.stop].id;
  }

  private arrive(id: string) {
    if (this.arrived.has(id)) return;
    this.arrived.add(id);
    this.emit('arrive', id);
  }

  private updateActive(here: Located, now: number) {
    let id = this.aside ? MAP : this.idAt(here);
    if (this.jump && now - this.jump.t0 < this.jump.ms * 0.55) return;
    if (this.jump) id = this.jump.to;
    if (id !== this.active) {
      const previous = this.active;
      this.active = id;
      this.emit('active', id, previous);
    }
    if (this.flow && !this.jump) {
      if (this.aside) return this.arrive(MAP);
      // A section makes its entrance just before its heading comes up from below
      for (const { id, screen } of this.regions) if (screen.visible && screen.y < this.view.full - 70) this.arrive(id);
      return;
    }
    const near = here.seg.kind === 'stay' ? here.seg.stop : here.t > 0.6 ? here.seg.stop + 1 : here.t < 0.25 ? here.seg.stop : -1;
    const landing = this.jump ? (now - this.jump.t0 > this.jump.ms * 0.62 ? this.jump.to : null) : near >= 0 ? this.stops[near].id : null;
    if (landing) this.arrive(landing);
  }

  get seen(): ReadonlySet<string> {
    return this.arrived;
  }

  stop() {
    this.stopped = true;
    this.setAside(false);
    this.scroller.destroy();
  }
}
