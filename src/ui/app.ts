// Starts everything. If the moving page cannot run, it stays an ordinary document.
import gsap from 'gsap';
import { person } from '../content/site';
import { Stage } from '../engine/stage';
import { Backdrop } from './backdrop';
import { base } from './base';
import { commandLine } from './console';
import { demos, type Tools } from './demos';
import { hud } from './hud';
import { Sound } from './sound';
import { touch } from './touch';
import { kineticHeadline, reveal, rise } from './type';

const root = document.documentElement;
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

export type Arrive = (id: string, fn: () => void) => void;

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

/* ---------- Things both views share ---------- */

/** Links and pictures cannot be dragged off the page, except in the contact section. */
function holdStill() {
  addEventListener('dragstart', (e) => {
    const t = e.target instanceof Element ? e.target : (e.target as Node).parentElement;
    if (!t?.closest('#contact, input, textarea')) e.preventDefault();
  });
}

function clock() {
  const el = document.querySelector('[data-clock]');
  if (!el) return;
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: person.timeZone, hour: '2-digit', minute: '2-digit' });
  const set = () => (el.textContent = `${f.format(new Date())} in ${person.city}`);
  set();
  setInterval(set, 15000);
}

function theme(dust: Backdrop | null) {
  const b = $('#theme');
  const icon = b.querySelector<SVGPathElement>('path')!;
  const rays = b.querySelector<SVGGElement>('g')!;
  /** The icon shows where the button leads: a moon by day, a sun by night. */
  const draw = async (dark: boolean, still: boolean) => {
    const goal = icon.dataset[dark ? 'sun' : 'moon']!;
    if (still) {
      icon.setAttribute('d', goal);
      gsap.set(rays, { scale: dark ? 1 : 0.2, opacity: dark ? 1 : 0, transformOrigin: '50% 50%' });
      return;
    }
    const { MorphSVGPlugin } = await import('gsap/MorphSVGPlugin');
    gsap.registerPlugin(MorphSVGPlugin);
    gsap.to(icon, { morphSVG: goal, duration: 0.7, ease: 'power3.inOut', overwrite: true });
    gsap.to(rays, { scale: dark ? 1 : 0.2, opacity: dark ? 1 : 0, rotation: dark ? 0 : -60, transformOrigin: '50% 50%', duration: 0.7, ease: 'back.out(1.6)', overwrite: true });
  };
  let first = true;
  const apply = (t: string) => {
    void draw(t === 'dark', first || calm);
    first = false;
    root.dataset.theme = t;
    const dark = t === 'dark';
    b.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    b.dataset.tip = dark ? 'Light theme' : 'Dark theme';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#06070f' : '#f3f7f5');
    dust?.setTheme(dark);
  };
  apply(root.dataset.theme ?? 'dark');
  const set = (t: string) => {
    if (t === root.dataset.theme) return;
    apply(t);
    remember('theme', t);
    sound.play('soft');
  };
  b.addEventListener('click', () => set(root.dataset.theme === 'dark' ? 'light' : 'dark'));
  return set;
}

const sound = new Sound();
function soundButton() {
  const b = $('#sound');
  const set = (on: boolean) => {
    void sound.set(on);
    b.setAttribute('aria-pressed', String(on));
    b.dataset.tip = on ? 'Sound off' : 'Sound on';
  };
  b.addEventListener('click', () => set(!sound.on));
  return set;
}

/** Swaps the moving page for the plain one, or back, and remembers it. */
function setView(v: 'plain' | 'slide') {
  remember('view', v);
  const url = new URL(location.href);
  url.searchParams.delete('view');
  if (url.href === location.href) location.reload();
  else location.href = url.href;
}
function viewToggle() {
  const plain = root.dataset.mode === 'plain';
  for (const b of document.querySelectorAll<HTMLElement>('[data-view-toggle]')) {
    b.textContent = plain ? 'Switch to the moving page' : 'Switch to the plain page';
    b.addEventListener('click', () => setView(plain ? 'slide' : 'plain'));
  }
}

/* ---------- The moving page ---------- */

/** World px per css px. On a wide screen the first section is tiny on the map, so leaving it means zooming far out. */
const scaleFor = (id: string, wide: boolean) => (id === 'start' && wide ? 0.34 : 1);

/** Lets the browser paint before the next piece of work. Hidden tabs don't paint, so it never waits long. */
const breathe = () =>
  new Promise<void>((ok) => {
    requestAnimationFrame(() => setTimeout(ok));
    setTimeout(ok, 200);
  });

async function startStage(): Promise<Stage> {
  const canvas = $<HTMLCanvasElement>('#slide');
  const stage = new Stage($('#stage'), $('#track'), canvas, scaleFor);
  await breathe();
  const dust = new Backdrop(stage, canvas);
  await breathe();
  hud(stage);
  const setTheme = theme(dust);

  history.scrollRestoration = 'manual';
  await document.fonts.ready;
  stage.layout();
  const asked = location.hash.slice(1);
  if (asked && stage.indexOf(asked) > 0) stage.go(asked, { instant: true });
  else scrollTo(0, 0);

  gsap.ticker.lagSmoothing(0);
  gsap.ticker.add(() => stage.tick(performance.now()));

  let timer = 0;
  let size = [innerWidth, innerHeight];
  addEventListener('resize', () => {
    // A phone's address bar sliding away is not a new layout
    const [w, h] = size;
    if (innerWidth === w && matchMedia('(pointer: coarse)').matches && Math.abs(innerHeight - h) < 160) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      size = [innerWidth, innerHeight];
      stage.layout();
    }, 140);
  });

  // Links inside the page fly there
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a || e.metaKey || e.ctrlKey) return;
    const id = a.hash.slice(1);
    if (stage.indexOf(id) < 0) return;
    e.preventDefault();
    stage.go(id);
    if (a.classList.contains('skip')) stage.region(id)?.el.querySelector<HTMLElement>('h2')?.focus();
  });
  addEventListener('hashchange', () => stage.go(location.hash.slice(1) || 'start'));
  stage.on('active', (id) => {
    const hash = stage.region(id) && id !== 'start' ? `#${id}` : location.pathname + location.search;
    history.replaceState(null, '', hash);
  });
  stage.on('arrive', (id) => {
    const r = stage.region(id);
    if (r && id !== 'start') (stage.flow ? rise : reveal)(r.el);
  });

  const headline = kineticHeadline($('.headline'));
  stage.on('layout', () => headline.measure());
  let px = -1e4;
  let py = -1e4;
  addEventListener('pointermove', (e) => e.pointerType !== 'touch' && ((px = e.clientX), (py = e.clientY)), { passive: true });
  stage.on('frame', (f) => stage.region('start')!.screen.visible && headline.update(px, py, Math.max(120, stage.view.w * 0.13), f.dt));

  demos(tools((id) => stage.go(id), dust), stage);
  // Without the dust everything else still works, so carry on
  await dust.start().catch((err) => console.warn('The dust could not start:', err));
  sound.follow(stage);
  commandLine({
    go: (id) => stage.go(id),
    play: (n) => sound.play(n),
    theme: setTheme,
    sound: soundButton(),
    view: setView,
  });
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) Object.assign(window, { stage, dust });
  root.dataset.ready = '';
  return stage;
}

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const tools = (go: Tools['go'], dust: Tools['dust'] = null): Tools => ({ go, play: (n) => sound.play(n), calm, dust });

function startPlain() {
  root.dataset.mode = 'plain';
  const setTheme = theme(null);
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
  demos(tools(go), null);
  commandLine({
    go,
    play: (n) => sound.play(n),
    theme: setTheme,
    sound: soundButton(),
    view: setView,
  });
  root.dataset.ready = '';
}

async function boot() {
  await breathe();
  clock();
  touch();
  holdStill();
  viewToggle();
  if (root.dataset.mode === 'slide') {
    try {
      await startStage();
      return;
    } catch (err) {
      console.warn('Showing the plain page instead of the moving one:', err);
    }
  }
  startPlain();
}

void boot().then(() => {
  if (import.meta.env.PROD && 'serviceWorker' in navigator)
    // After everything else, so saving the site never slows the first visit
    setTimeout(() => void navigator.serviceWorker.register(`${base}sw.js`).catch(() => {}), 4000);
});
