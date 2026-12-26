// The well plate: filter it and the wells that don't match drain away.
import gsap from 'gsap';
import type { Demo, Tools } from '../ui/demos';

const PLACES: Record<string, [string, string]> = {
  screening: ['screening', 'the screening platform'],
  law: ['law', 'Law Genie'],
  site: ['restoration', 'the network on this page'],
};

export function mount(section: HTMLElement, tools: Tools): Demo {
  const { calm } = tools;
  const $ = <T extends HTMLElement>(s: string) => section.querySelector<T>(s)!;
  const wells = [...section.querySelectorAll<HTMLButtonElement>('[data-well]')];
  const chips = [...section.querySelectorAll<HTMLButtonElement>('[data-show]')];
  const detail = $('[data-detail]');
  const level = wells.map(() => ({ v: 0 }));
  let filter = 'all';
  let picked = -1;

  const matches = (w: HTMLElement) =>
    filter === 'all' || (filter.startsWith('g:') ? w.dataset.group === filter.slice(2) : w.dataset.at!.split(' ').includes(filter.slice(2)));

  function pour(from = 0) {
    wells.forEach((w, i) => {
      const on = matches(w);
      w.toggleAttribute('data-off', !on);
      // Spreads outwards from the well that was touched
      const d = Math.hypot((i % 7) - (from % 7), Math.floor(i / 7) - Math.floor(from / 7));
      gsap.to(level[i], {
        v: on ? 1 : 0,
        duration: calm ? 0 : on ? 1.1 : 0.7,
        delay: calm ? 0 : d * 0.045,
        ease: on ? 'back.out(1.5)' : 'power2.in',
        overwrite: true,
        onUpdate: () => w.style.setProperty('--l', level[i].v.toFixed(3)),
      });
    });
  }

  function pick(i: number, quiet = false) {
    if (i === picked) return;
    picked = i;
    const w = wells[i];
    wells.forEach((x) => x.setAttribute('aria-pressed', String(x === w)));
    detail.dataset.stain = w.dataset.stain;
    detail.querySelector('h3')!.textContent = w.dataset.name!;
    $('p[data-what]').textContent = `${w.dataset.what}.`;
    $('p[data-proof]').textContent = w.dataset.proof!;
    const links = $('p[data-links]');
    links.replaceChildren();
    for (const [n, id] of w.dataset.at!.split(' ').filter(Boolean).entries()) {
      const [hash, name] = PLACES[id];
      const a = document.createElement('a');
      a.href = `#${hash}`;
      a.textContent = `See ${name}`;
      links.append(n ? ', ' : '', a);
    }
    if (quiet || calm) return;
    gsap.from(detail.children, { y: 12, opacity: 0, duration: 0.45, ease: 'expo.out', stagger: 0.03, clearProps: 'transform,opacity' });
  }

  wells.forEach((w, i) => {
    w.addEventListener('click', () => {
      pick(i);
      tools.play('tick');
      if (!calm) gsap.fromTo(level[i], { v: 0.45 }, { v: 1, duration: 1.1, ease: 'elastic.out(1, 0.4)', overwrite: true, onUpdate: () => w.style.setProperty('--l', level[i].v.toFixed(3)) });
    });
    w.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && pick(i, true));
  });
  chips.forEach((c) =>
    c.addEventListener('click', () => {
      filter = c.dataset.show!;
      for (const x of chips) x.setAttribute('aria-pressed', String(x === c));
      tools.play('soft');
      const first = Math.max(0, wells.findIndex(matches));
      pour(first);
      if (picked < 0 || !matches(wells[picked])) pick(first);
    }),
  );

  /* The ticker runs on its own, and faster while the visitor scrolls */
  const strip = $('[data-run]');
  const hold = $('[data-hold]');
  let x = 0;
  let speed = 0;
  let held = calm;
  let hover = false;
  let lastY = scrollY;
  let running = false;
  // Measured only when it changes: reading a size every frame makes the browser lay the page out again
  let half = 1;
  new ResizeObserver(() => (half = strip.scrollWidth / 2 || 1)).observe(strip);
  const drift = (_t: number, dt: number) => {
    const v = Math.abs(scrollY - lastY) / Math.max(1, dt);
    lastY = scrollY;
    const goal = held || hover ? 0 : 0.045 + Math.min(1.2, v * 0.35);
    speed += (goal - speed) * Math.min(1, dt / 260);
    if (speed < 0.0005) return;
    x = (x + speed * dt) % half;
    strip.style.transform = `translate3d(${-x}px,0,0)`;
  };
  strip.parentElement!.addEventListener('pointerenter', (e) => (hover = e.pointerType === 'mouse'));
  strip.parentElement!.addEventListener('pointerleave', () => (hover = false));
  hold.hidden = calm;
  hold.addEventListener('click', () => {
    held = !held;
    hold.setAttribute('aria-pressed', String(held));
    hold.setAttribute('aria-label', held ? 'Let the text move' : 'Pause the moving text');
  });

  pick(wells.findIndex((w) => w.dataset.name === 'PyTorch'), true);
  let poured = false;
  return {
    start() {
      if (running) return;
      running = true;
      if (!poured) pour();
      poured = true;
      gsap.ticker.add(drift);
    },
    stop() {
      running = false;
      gsap.ticker.remove(drift);
    },
  };
}
