// Two things: the miniature phone, which looks at a generated sample, and
// the case-study tiles with their filter and drawer.
import gsap from 'gsap';
import { Draggable } from 'gsap/Draggable';
import { Flip } from 'gsap/Flip';
import { InertiaPlugin } from 'gsap/InertiaPlugin';
import type { Demo, Tools } from '../../ui/demos';
import { drawer } from '../../ui/drawer';
import { range } from '../../ui/range';
import { caption, Sample } from './sample';
import { sharpness } from './sharpness';

gsap.registerPlugin(Draggable, Flip, InertiaPlugin);

const COLOUR: Record<string, string> = {
  superficial: 'var(--pink)',
  intermediate: 'var(--teal)',
  parabasal: 'var(--teal)',
  atypical: 'var(--orange)',
  neutrophil: 'var(--violet)',
};
/** Below this share of its in-focus sharpness, the picture is turned down. */
const GATE = 55;

type Step = 'aim' | 'busy' | 'blurred' | 'read' | 'saved' | 'synced';
interface Box {
  el: HTMLElement;
  index: number;
  /** Fractions of the picture, used when there is no live sample to follow. */
  fixed?: { x: number; y: number; r: number };
}

export function mount(section: HTMLElement, tools: Tools): Demo {
  const { calm } = tools;
  const $ = <T extends HTMLElement>(s: string) => section.querySelector<T>(s)!;
  const phone = $('.phone');
  const finder = $('[data-finder]');
  const say = $('[data-say]');
  const act = $<HTMLButtonElement>('[data-act]');
  const boxesEl = $('.boxes');
  const signal = $('[data-signal]');
  const tick = $('.tick');

  let step: Step = 'aim';
  let best = 64;
  let boxes: Box[] = [];
  let saved = 0;
  let running = false;

  /** The live sample. On the plain page, or if it cannot be drawn, the phone keeps showing a still. */
  let sample: Sample | null = null;
  const ready = (async () => {
    if (!tools.dust) return;
    try {
      const made = new Sample($<HTMLCanvasElement>('[data-live]'), finder);
      await made.init();
      sample = made;
      if (running) sample.start();
      if (matchMedia('(hover: hover) and (pointer: fine)').matches) carry(sample);
      if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { sample });
    } catch (err) {
      console.warn('The phone shows a still instead of the live sample:', err);
    }
  })();

  const focus = range($<HTMLInputElement>('[data-focus]'), () => setBlur());
  const blurPx = () => Math.max(0, Math.abs(focus.value - best) - 1.5) * 0.23;
  function setBlur() {
    const b = blurPx();
    finder.style.setProperty('--b', `${b.toFixed(2)}px`);
    finder.toggleAttribute('data-sharp', b < 0.2);
    sample?.wake(400);
  }
  setBlur();

  const go = (s: Step, text: string, button: string) => {
    step = s;
    phone.dataset.step = s === 'blurred' ? 'aim' : s;
    say.textContent = text;
    act.textContent = button;
    act.disabled = false;
  };

  const clear = () => {
    boxes = [];
    boxesEl.replaceChildren();
  };

  const again = () => {
    clear();
    tick.replaceChildren();
    best = 24 + Math.random() * 56;
    focus.value = best > 50 ? 6 + Math.random() * 12 : 82 + Math.random() * 12;
    setBlur();
    delete phone.dataset.online;
    signal.textContent = 'No signal';
    go('aim', 'Turn the focus until the cells are sharp, then take the picture.', 'Take the picture');
  };

  /* ---------- Taking the picture ---------- */

  async function take() {
    step = 'busy';
    act.disabled = true;
    if (!calm) gsap.fromTo($('.shutter-flash'), { opacity: 0.85 }, { opacity: 0, duration: 0.45, ease: 'power2.out' });
    tools.play('tick');
    await ready;
    const picture = sample ? await liveCells(sample) : await stillCells();
    if (!picture) return go('aim', 'There are no cells here to read. Move the phone over some, then try again.', 'Take the picture');
    if (picture.score < GATE) {
      tools.play('bad');
      if (!calm) gsap.fromTo(phone, { rotation: -1.1 }, { rotation: 0, duration: 0.7, ease: 'elastic.out(1.2, 0.3)' });
      return go('blurred', `Too blurred: sharpness ${picture.score} of 100, and it needs ${GATE}. Refocus, so a poor picture never reaches the model.`, 'Take it again');
    }
    clear();
    let ms = 0;
    let n = 0;
    for (const c of picture.cells) {
      const v = await c.verdict();
      if (!v || (step as Step) !== 'busy') continue;
      ms += v.ms ?? 0;
      n++;
      const el = document.createElement('div');
      el.style.setProperty('--c', COLOUR[v.name] ?? 'var(--ink)');
      const tag = document.createElement('span');
      tag.textContent = caption(v);
      el.append(tag);
      boxesEl.append(el);
      boxes.push({ el, index: c.index, fixed: c.fixed });
      place();
      tools.play('soft');
      if (!calm) gsap.from(el, { opacity: 0, duration: 0.2 });
      if (!calm) await new Promise((r) => setTimeout(r, 90));
    }
    if (!n) return go('aim', 'The pixels could not be read this time. Try again.', 'Take the picture');
    const time = ms >= 0.05 ? ` in ${ms.toFixed(1)} ms` : '';
    go('read', `${n} ${n === 1 ? 'cell' : 'cells'} read${time}, on your device. Nothing was uploaded.`, 'Save it');
  }

  /** The network and the graphics card both answer a little later. Ask until they do. */
  async function insist<T>(ask: () => Promise<T | null>, tries = 12) {
    for (let i = 0; i < tries; i++) {
      const got = await ask();
      if (got) return got;
      await new Promise((r) => setTimeout(r, 12 + i * 6));
    }
    return null;
  }

  async function liveCells(live: Sample) {
    live.wake(4000);
    const cells = live.inView().slice(0, 8);
    if (!cells.length) return null;
    // How sharp the picture is, measured on the largest cells with the blur applied to their pixels
    let score = 0;
    let n = 0;
    for (const c of cells.slice(0, 3)) {
      const p = await insist(() => live.pixels(live.at(c.index)));
      if (!p) continue;
      score += sharpness(p, (blurPx() * 32) / (c.r * 2.2));
      n++;
    }
    if (!n) return null;
    return {
      score: Math.round(score / n),
      cells: cells.map((c) => ({ index: c.index, fixed: undefined, verdict: () => insist(() => live.read(c.index), 24) })),
    };
  }

  /** On the plain page the phone shows a still of the sample, read earlier by the same network. */
  async function stillCells() {
    const { still } = await import('./still');
    const pic = await still();
    if (!pic) return null;
    return {
      score: Math.round(pic.sharpness(blurPx(), finder.clientWidth)),
      cells: pic.cells.map((c, index) => ({ index, fixed: c, verdict: async () => ({ name: c.name, p: c.p, ms: 0 }) })),
    };
  }

  function place() {
    for (const { el, index, fixed } of boxes) {
      const { clientWidth: w, clientHeight: h } = finder;
      const { x, y, r } = fixed ? { x: fixed.x * w, y: fixed.y * h, r: fixed.r * w } : sample!.at(index);
      const q = r * 0.86;
      const x0 = Math.max(3, x - q);
      const y0 = Math.max(3, y - q);
      const x1 = Math.min(w - 3, x + q);
      const y1 = Math.min(h - 3, y + q);
      el.classList.toggle('low', y0 < 20);
      el.style.transform = `translate(${x0.toFixed(1)}px,${y0.toFixed(1)}px)`;
      el.style.width = `${(x1 - x0).toFixed(1)}px`;
      el.style.height = `${(y1 - y0).toFixed(1)}px`;
    }
  }

  /* ---------- Saving and syncing ---------- */

  function save() {
    saved++;
    tools.play('soft');
    go('saved', `Saved on this phone. ${saved === 1 ? 'It is' : `${saved} are`} waiting for a signal, and work can go on.`, 'Bring back the signal');
  }

  async function sync() {
    phone.dataset.online = '';
    signal.textContent = 'Online';
    act.disabled = true;
    say.textContent = 'Signal is back. Sending what was saved…';
    clear();
    const { playTick } = await import('./tick');
    await playTick(tick, calm);
    tools.play('good');
    const all = saved;
    saved = 0;
    go('synced', `${all === 1 ? 'One screening' : `${all} screenings`} synced. Nothing was lost while the signal was away.`, 'Start again');
  }

  act.addEventListener('click', () => {
    if (step === 'aim' || step === 'blurred') void take();
    else if (step === 'read') save();
    else if (step === 'saved') void sync();
    else if (step === 'synced') again();
  });

  /* ---------- Moving the phone ---------- */

  function carry(live: Sample) {
    const look = () => {
      live.offset = { x: Number(gsap.getProperty(phone, 'x')) * 1.4, y: Number(gsap.getProperty(phone, 'y')) * 1.4 };
      live.wake(300);
    };
    const home = () => {
      if (step === 'read' || step === 'saved') {
        clear();
        if (step === 'read') go('aim', 'New view. Check the focus, then take the picture.', 'Take the picture');
      }
    };
    Draggable.create(phone, {
      type: 'x,y',
      bounds: section,
      inertia: true,
      edgeResistance: 0.8,
      dragClickables: false,
      zIndexBoost: false,
      cursor: 'grab',
      activeCursor: 'grabbing',
      onDragStart: () => (home(), gsap.to(phone, { scale: 1.02, duration: 0.3 })),
      onDrag: look,
      onDragEnd: () => gsap.to(phone, { scale: 1, duration: 0.5, ease: 'expo.out' }),
      onThrowUpdate: look,
    });
  }

  /* ---------- Tiles ---------- */

  const tiles = [...section.querySelectorAll<HTMLElement>('.tile')];
  const list = $('.tiles');
  const chips = [...section.querySelectorAll<HTMLButtonElement>('[data-kind]')];
  drawer(calm, () => tools.play('soft'));
  for (const chip of chips)
    chip.addEventListener('click', () => {
      const kind = chip.dataset.kind!;
      if (chip.getAttribute('aria-pressed') === 'true') return;
      for (const c of chips) c.setAttribute('aria-pressed', String(c === chip));
      tools.play('tick');
      const state = Flip.getState(tiles);
      // The list keeps its height, so the page does not have to be laid out again
      list.style.minHeight = `${list.offsetHeight}px`;
      list.toggleAttribute('data-filtered', !!kind);
      for (const t of tiles) t.hidden = !!kind && !t.dataset.kinds!.split(' ').includes(kind);
      if (calm) return;
      Flip.from(state, {
        duration: 0.7,
        ease: 'expo.out',
        scale: true,
        absolute: true,
        onEnter: (els) => gsap.fromTo(els, { opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'expo.out' }),
        onLeave: (els) => gsap.to(els, { opacity: 0, scale: 0.94, duration: 0.25 }),
        onComplete: () => gsap.set(tiles, { clearProps: 'transform,opacity' }),
      });
    });

  const follow = () => {
    if (sample && boxes.length) place();
  };
  return {
    start() {
      if (running) return;
      running = true;
      sample?.start();
      gsap.ticker.add(follow);
    },
    stop() {
      if (!running) return;
      running = false;
      sample?.stop();
      gsap.ticker.remove(follow);
    },
  };
}
