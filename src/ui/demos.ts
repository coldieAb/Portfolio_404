// Loads each region's interactive part shortly before it is needed, runs it only while
// it can be seen, and behaves the same on the moving page and on the plain one.
import type { Stage } from '../engine/stage';
import type { Dust } from './backdrop';

export interface Demo {
  /** The region can be seen. Safe to call when already running. */
  start(): void;
  /** The region is out of sight: stop every timer, loop and animation. */
  stop(): void;
}

/** What a demo may use from the rest of the page. */
export interface Tools {
  /** Fly or scroll to a region. */
  go(id: string): void;
  /** Short interface sounds. Silent unless the visitor turned sound on. */
  play(name: 'tick' | 'soft' | 'good' | 'bad'): void;
  calm: boolean;
  /** The dust behind the page. Null on the plain page, where nothing moves. */
  dust: Dust | null;
}

type Mount = (section: HTMLElement, tools: Tools) => Demo | Promise<Demo>;

const LOADERS: Record<string, () => Promise<{ mount: Mount }>> = {
  why: () => import('../demos/why'),
  screening: () => import('../demos/screening/index'),
  law: () => import('../demos/law/index'),
  landslides: () => import('../demos/landslides/index'),
  restoration: () => import('../demos/restoration'),
  toolkit: () => import('../demos/toolkit'),
  path: () => import('../demos/path'),
  contact: () => import('../demos/contact'),
};

export function demos(tools: Tools, stage: Stage | null) {
  const loaded = new Map<string, Promise<Demo | null>>();
  const section = (id: string) => document.getElementById(id)!;

  const load = (id: string) => {
    if (!LOADERS[id]) return Promise.resolve(null);
    let p = loaded.get(id);
    if (!p) {
      p = LOADERS[id]()
        .then((m) => m.mount(section(id), tools))
        .catch((err) => {
          console.warn(`The ${id} demo could not start:`, err);
          section(id).dataset.failed = '';
          return null;
        });
      loaded.set(id, p);
    }
    return p;
  };

  if (stage) {
    const running = new Set<string>();
    // On one continuous page nothing announces where the visitor will be next, and starting a demo
    // under a moving finger makes it stutter. So they are made ready one by one while the page rests.
    // On a wide screen that goes for the first two, one of which has a drawing surface to set up.
    let since = performance.now();
    const waiting = Object.keys(LOADERS);
    const ready = () => {
      if (!waiting.length || (!stage.flow && waiting.length <= Object.keys(LOADERS).length - 2)) return;
      if (stage.moving || performance.now() - since < 500) return void setTimeout(ready, 250);
      void load(waiting.shift()!).then(() => setTimeout(ready, 120));
    };
    stage.on('frame', (f) => f.moving && (since = f.now));
    setTimeout(ready, stage.flow ? 1600 : 900);
    stage.on('active', (id) => {
      void load(id);
      const next = stage.stops[stage.indexOf(id) + 1]?.id;
      if (next) setTimeout(() => void load(next), 700);
    });
    stage.on('frame', () => {
      for (const r of stage.regions) {
        // A section that only flies past must not use up its entrance: it starts when it is the
        // destination, or when someone has dragged over to it
        const on = r.screen.visible && (running.has(r.id) || stage.active === r.id || r.screen.s > 0.9);
        if (on === running.has(r.id)) continue;
        if (on) running.add(r.id);
        else running.delete(r.id);
        void (on ? load(r.id) : (loaded.get(r.id) ?? Promise.resolve(null))).then((d) => (running.has(r.id) ? d?.start() : d?.stop()));
      }
    });
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).id;
        if (e.isIntersecting) void load(id).then((d) => d?.start());
        else void loaded.get(id)?.then((d) => d?.stop());
      }
    },
    { rootMargin: '160px' },
  );
  for (const id of Object.keys(LOADERS)) io.observe(section(id));
}
