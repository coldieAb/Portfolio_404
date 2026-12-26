// The dial. Turning it regroups the dust inside into a picture of the quality it points at. The
// names are locked to the globes the dust forms.
import gsap from 'gsap';
import type { Orb, Stain } from '../ui/backdrop';
import type { Demo, Tools } from '../ui/demos';
import { drawer } from '../ui/drawer';

/** Five large globes that carry the names, then four small ones that travel. Fractions of the dial. */
const BIG = 5;
type Globe = [x: number, y: number, r: number, stain: Stain, name?: string];
interface Scene {
  globes: Globe[];
  links: [number, number][];
}
const IDLE: Globe[] = [
  [0.29, 0.31, 0.024, 'ink'],
  [0.73, 0.82, 0.024, 'ink'],
  [0.7, 0.14, 0.024, 'ink'],
  [0.27, 0.86, 0.024, 'ink'],
];

const SCENES: Scene[] = [
  // Two families of models, each tried on three datasets
  {
    globes: [
      [0.19, 0.67, 0.125, 'teal', 'Dataset 1'],
      [0.5, 0.79, 0.125, 'pink', 'Dataset 2'],
      [0.81, 0.67, 0.125, 'orange', 'Dataset 3'],
      [0.33, 0.29, 0.115, 'violet', 'CNNs'],
      [0.6, 0.29, 0.115, 'violet', 'Transformers'],
      ...IDLE,
    ],
    links: [[3, 0], [3, 1], [3, 2], [4, 0], [4, 1], [4, 2]],
  },
  // Each skill larger than the last, and room for the next one
  {
    globes: [
      [0.13, 0.64, 0.075, 'teal', 'Models'],
      [0.31, 0.585, 0.1, 'pink', 'Android app'],
      [0.54, 0.53, 0.125, 'teal', 'Cloud backend'],
      [0.79, 0.465, 0.145, 'orange', 'Security'],
      [0.6, 0.84, 0.08, 'violet', 'Your stack'],
      ...IDLE,
    ],
    links: [[0, 1], [1, 2], [2, 3], [3, 4]],
  },
  // The people around the build
  {
    globes: [
      [0.5, 0.2, 0.108, 'pink', 'Doctors'],
      [0.82, 0.53, 0.115, 'orange', 'Clinicians'],
      [0.5, 0.86, 0.108, 'teal', 'Health workers'],
      [0.18, 0.53, 0.115, 'violet', 'ASHA workers'],
      [0.5, 0.535, 0.08, 'teal', 'The build'],
      ...IDLE,
    ],
    links: [[0, 4], [1, 4], [2, 4], [3, 4]],
  },
  // One thread from the first decision to the last
  {
    globes: [
      [0.18, 0.62, 0.115, 'violet', 'Architecture'],
      [0.39, 0.35, 0.12, 'pink', 'Models'],
      [0.59, 0.69, 0.125, 'teal', 'Backend'],
      [0.79, 0.46, 0.13, 'orange', 'Releases'],
      [0.18, 0.62, 0.034, 'teal'],
      ...IDLE,
    ],
    links: [[0, 1], [1, 2], [2, 3]],
  },
];

export function mount(section: HTMLElement, tools: Tools): Demo {
  const { calm, dust } = tools;
  const $ = <T extends Element>(s: string) => section.querySelector<T>(s)!;
  const $$ = <T extends Element>(s: string) => [...section.querySelectorAll<T>(s)];
  const points = $$<HTMLElement>('[data-point]');
  const heads = points.map((p) => p.querySelector<HTMLButtonElement>('h3 button')!);
  const scope = $<HTMLElement>('[data-scope]');
  const field = $<HTMLElement>('.field');
  const ring = $<HTMLElement>('[data-ring]');
  const knobs = $$<HTMLElement>('[data-dial]');
  const names = $<HTMLElement>('.names');
  const tags = [...names.children] as HTMLElement[];
  const links = $<SVGSVGElement>('.links');

  /* ---------- The open panels share one height ---------- */
  const list = $<HTMLElement>('.points');
  const inners = $$<HTMLElement>('.inner');
  const even = () => list.style.setProperty('--h', `${Math.max(...inners.map((n) => n.offsetHeight))}px`);
  new ResizeObserver(even).observe(list);
  even();

  /* ---------- The globes ---------- */
  const state: Orb[] = SCENES[0].globes.map((_, i) => {
    // Loose at first
    const a = (i / 9) * Math.PI * 2;
    return { x: 0.5 + Math.cos(a) * 0.3, y: 0.5 + Math.sin(a) * 0.3, r: i < BIG ? 0.08 : 0.024, stain: 'ink' };
  });
  let width = 1;
  new ResizeObserver(() => ((width = scope.clientWidth), (dirty = true))).observe(scope);
  let dirty = true;
  let at = -1;
  /** The picture the names and lines belong to. It follows `at` once the globes are on their way. */
  let named = 0;
  let story: gsap.core.Timeline | null = null;
  const touch = () => void (dirty = true);

  function tick() {
    if (!dirty) return;
    dust?.orbs(field, state);
    const seen = state.slice(0, BIG);
    seen.forEach((c, i) => {
      const r = c.r * 1.12;
      const css = `translate3d(${((c.x - r) * width).toFixed(1)}px,${((c.y - r) * width).toFixed(1)}px,0)`;
      tags[i].style.transform = css;
      tags[i].style.width = tags[i].style.height = `${(r * 2 * width).toFixed(1)}px`;
    });
    [...links.children].forEach((line, i) => {
      const [a, b] = SCENES[named].links[i];
      const p = seen[a];
      const q = seen[b];
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const ux = (q.x - p.x) / d;
      const uy = (q.y - p.y) / d;
      // From edge to edge, with a little air
      const from = p.r * 1.12;
      const to = d - q.r * 1.12;
      const set = (k: string, v: number) => line.setAttribute(k, (v * 100).toFixed(2));
      set('x1', p.x + ux * from);
      set('y1', p.y + uy * from);
      set('x2', p.x + ux * Math.max(from, to));
      set('y2', p.y + uy * Math.max(from, to));
    });
    dirty = false;
  }

  const relabel = () => {
    named = at;
    const scene = SCENES[at];
    tags.forEach((t, i) => {
      const name = scene.globes[i][4] ?? '';
      t.querySelector('span')!.textContent = name;
      t.toggleAttribute('data-blank', !name);
    });
    links.replaceChildren(...scene.links.map(() => document.createElementNS('http://www.w3.org/2000/svg', 'line')));
    dirty = true;
  };
  const hush = (on: boolean) => [names, links].forEach((n) => n.toggleAttribute('data-hush', on));

  /** What happens once the globes have settled. Short, then still. */
  function tell() {
    links.toggleAttribute('data-flow', !calm);
    if (calm) return;
    const { globes } = SCENES[at];
    const send = (n: number, a: number, b: number, t: number, d = 0.62) =>
      story!.fromTo(state[n], { x: globes[a][0], y: globes[a][1] }, { x: globes[b][0], y: globes[b][1], duration: d, ease: 'power1.inOut', onUpdate: touch }, t);
    if (at === 0) {
      // Every model visits every dataset
      [0, 1, 2].forEach((set, k) => (send(5, 3, set, k * 0.75), send(6, 4, set, k * 0.75)));
    } else if (at === 1) {
      story!.fromTo(state[4], { r: 0.062 }, { r: 0.09, duration: 0.7, ease: 'sine.inOut', yoyo: true, repeat: 5, onUpdate: touch }, 0);
    } else if (at === 2) {
      // Three reviews. After each one the build has grown.
      for (let round = 0; round < 3; round++) {
        const t = round * 1.35;
        for (let i = 0; i < 4; i++) send(5 + i, i, 4, t + i * 0.09);
        story!.to(state[4], { r: 0.094 + round * 0.012, duration: 0.6, ease: 'back.out(2.4)', onUpdate: touch }, t + 0.7);
      }
    } else {
      for (let i = 0; i < 3; i++) send(4, i, i + 1, i * 0.8, 0.8);
      story!.to(state[3], { r: 0.15, duration: 0.5, ease: 'back.out(2.6)', onUpdate: touch }, 2.35);
    }
  }

  function gather() {
    story?.kill();
    const { globes } = SCENES[at];
    // The colour changes at once, and the dust eases over to it
    globes.forEach(([, , , stain], i) => (state[i].stain = stain));
    hush(true);
    links.removeAttribute('data-flow');
    if (calm) {
      globes.forEach(([x, y, r], i) => Object.assign(state[i], { x, y, r }));
      relabel();
      hush(false);
      return;
    }
    story = gsap.timeline();
    globes.forEach(([x, y, r], i) => {
      gsap.killTweensOf(state[i]);
      story!.to(state[i], { x, y, r, duration: 0.95, ease: 'power3.inOut', onUpdate: touch }, (i % BIG) * 0.045);
    });
    story.call(relabel, [], 0.55).call(hush, [false], 0.85).call(tell, [], 1.25);
  }

  /* ---------- The dial ---------- */
  const turn = { a: 0 };
  const paint = () => ring.style.setProperty('--a', `${turn.a.toFixed(2)}deg`);
  const snap = (i: number) => {
    // The short way round
    const goal = turn.a + ((((-i * 90 - turn.a) % 360) + 540) % 360) - 180;
    gsap.to(turn, { a: goal, duration: calm ? 0 : 1.05, ease: 'back.out(1.25)', overwrite: true, onUpdate: paint });
  };

  function choose(i: number, turning = true) {
    if (turning) snap(i);
    if (i === at) return;
    at = i;
    points.forEach((p, n) => p.toggleAttribute('data-open', n === i));
    heads.forEach((h, n) => {
      h.setAttribute('aria-expanded', String(n === i));
      // One is always open, so the open one cannot be closed
      h.setAttribute('aria-disabled', String(n === i));
    });
    knobs.forEach((k, n) => k.toggleAttribute('data-on', n === i));
    scope.dataset.stain = points[i].dataset.stain;
    gather();
  }
  const pick = (i: number) => {
    if (i !== at) tools.play('tick');
    choose(i);
  };
  heads.forEach((h, i) => h.addEventListener('click', () => pick(i)));
  knobs.forEach((k, i) => k.addEventListener('click', () => !dragged && pick(i)));

  // The dial can be turned by hand. Touch screens tap a number instead, so swipes still scroll.
  let grab: { id: number; from: number; a: number } | null = null;
  let dragged = false;
  const angle = (e: PointerEvent) => {
    const b = scope.getBoundingClientRect();
    return (Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2) * 180) / Math.PI;
  };
  // Keep the focus where it was: the list beside the dial is what the keyboard uses
  scope.addEventListener('mousedown', (e) => e.preventDefault());
  scope.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (e.pointerType === 'touch' || e.button) return;
    gsap.killTweensOf(turn);
    grab = { id: e.pointerId, from: angle(e), a: turn.a };
  });
  scope.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id) return;
    const by = ((angle(e) - grab.from + 540) % 360) - 180;
    if (!dragged && Math.abs(by) < 2.5) return;
    if (!dragged) {
      dragged = true;
      scope.setPointerCapture(e.pointerId);
      scope.dataset.drag = '';
    }
    turn.a = grab.a + by;
    grab = { ...grab, from: angle(e), a: turn.a };
    paint();
    const near = ((Math.round(-turn.a / 90) % 4) + 4) % 4;
    if (near !== at) {
      tools.play('tick');
      choose(near, false);
    }
  });
  const drop = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    grab = null;
    delete scope.dataset.drag;
    snap(at);
  };
  scope.addEventListener('pointerup', drop);
  scope.addEventListener('pointercancel', drop);

  /* ---------- Proof ---------- */
  const study = drawer(calm, () => tools.play('soft'));
  for (const a of $$<HTMLElement>('[data-study]'))
    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      study(a.dataset.study!, a);
    });

  hush(true);
  let running = false;
  return {
    start() {
      if (running) return;
      running = true;
      gsap.ticker.add(tick);
      if (at < 0) {
        turn.a = calm ? 0 : 230;
        paint();
        choose(0);
      } else story?.resume();
    },
    stop() {
      running = false;
      story?.pause();
      gsap.ticker.remove(tick);
    },
  };
}
