// The timeline. A row of cards that scrolls sideways and a scale that scrubs through the
// months are two views of one position, so moving either moves the other.
import gsap from 'gsap';
import type { Demo, Tools } from '../ui/demos';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function mount(section: HTMLElement, tools: Tools): Demo {
  const $ = <T extends HTMLElement>(s: string) => section.querySelector<T>(s)!;
  const reel = $('[data-reel]');
  const scrub = $<HTMLInputElement>('[data-scrub]');
  const hair = $('[data-hair]');
  const date = $('[data-date]');
  const scale = $('[data-scale]');
  const cards = [...section.querySelectorAll<HTMLElement>('[data-stop]')];
  const bars = [...section.querySelectorAll<HTMLElement>('[data-bar]')];
  const from = Number(scale.dataset.from);
  const to = Number(scale.dataset.to);

  // Card centres must run in the same order as their dates, so nudge ties apart
  const when = cards.map((c) => Number(c.dataset.stop));
  const order = when.map((v, i) => Math.max(v, ...when.slice(0, i).map((x, j) => x + 0.02 * (i - j))));
  let centres: number[] = [];
  const measure = () => (centres = cards.map((c) => c.offsetLeft + c.offsetWidth / 2 - reel.clientWidth / 2));

  const lerpIn = (xs: number[], ys: number[], v: number) => {
    if (v <= xs[0]) return ys[0];
    for (let i = 1; i < xs.length; i++) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1] || 1);
    return ys[ys.length - 1];
  };

  let current = -1;
  let shown = '';
  function paint() {
    const x = reel.scrollLeft;
    const t = lerpIn(centres, order, x);
    hair.style.left = `${((t - from) / (to - from)) * 100}%`;
    let best = 0;
    cards.forEach((c, i) => {
      const d = Math.abs(centres[i] - x) / (c.offsetWidth || 1);
      c.style.setProperty('--near', Math.max(0, 1 - d).toFixed(3));
      if (Math.abs(centres[i] - x) < Math.abs(centres[best] - x)) best = i;
    });
    // The CV gives projects a year, not a month
    const vague = cards[best].dataset.kind === 'project' && Math.abs(centres[best] - x) < cards[best].offsetWidth * 0.3;
    const text = vague ? `${Math.floor(t)}` : `${MONTHS[Math.min(11, Math.floor((t % 1) * 12 + 0.01))]} ${Math.floor(t)}`;
    if (text !== shown) date.textContent = shown = text;
    if (best !== current) {
      current = best;
      bars.forEach((b, i) => b.toggleAttribute('data-now', i === best));
      if (document.activeElement !== scrub) scrub.value = String(order[best]);
      scrub.setAttribute('aria-valuetext', `${cards[best].querySelector('.when')!.textContent}: ${cards[best].querySelector('h3')!.textContent}`);
      if (started) tools.play('tick');
    }
  }
  reel.addEventListener('scroll', paint, { passive: true });

  /* Scrubbing the scale */
  const target = { x: 0 };
  let release = 0;
  const free = () => {
    reel.dataset.drag = '';
    clearTimeout(release);
    release = window.setTimeout(settle, 260);
  };
  function settle() {
    const x = reel.scrollLeft;
    const i = centres.reduce((b, c, k) => (Math.abs(c - x) < Math.abs(centres[b] - x) ? k : b), 0);
    glide(centres[i], 0.6, () => delete reel.dataset.drag);
  }
  function glide(x: number, duration: number, done?: () => void) {
    target.x = reel.scrollLeft;
    gsap.to(target, { x, duration: tools.calm ? 0 : duration, ease: 'expo.out', overwrite: true, onUpdate: () => (reel.scrollLeft = target.x), onComplete: done });
  }
  scrub.addEventListener('input', () => {
    free();
    glide(lerpIn(order, centres, scrub.valueAsNumber), 0.45);
  });
  // Arrow keys move card by card
  const byKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    reel.dataset.drag = '';
    const i = Math.min(cards.length - 1, Math.max(0, current + d));
    glide(centres[i], 0.7, () => delete reel.dataset.drag);
  };
  scrub.addEventListener('keydown', byKey);
  reel.addEventListener('keydown', byKey);

  /* Dragging the cards with a mouse. Touch screens scroll them natively. */
  let grab: { x: number; from: number; v: number; last: number } | null = null;
  reel.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button || (e.target as HTMLElement).closest('a')) return;
    e.stopPropagation();
    gsap.killTweensOf(target);
    grab = { x: e.clientX, from: reel.scrollLeft, v: 0, last: e.clientX };
    reel.dataset.drag = '';
    reel.setPointerCapture(e.pointerId);
  });
  reel.addEventListener('pointermove', (e) => {
    if (!grab) return;
    reel.scrollLeft = grab.from - (e.clientX - grab.x);
    grab.v = grab.v * 0.6 + (e.clientX - grab.last) * 0.4;
    grab.last = e.clientX;
  });
  const drop = () => {
    if (!grab) return;
    const goal = reel.scrollLeft - grab.v * 16;
    grab = null;
    const i = centres.reduce((b, c, k) => (Math.abs(c - goal) < Math.abs(centres[b] - goal) ? k : b), 0);
    glide(centres[i], 0.8, () => delete reel.dataset.drag);
  };
  reel.addEventListener('pointerup', drop);
  reel.addEventListener('pointercancel', drop);

  let started = false;
  new ResizeObserver(() => {
    const keep = Math.max(0, current);
    measure();
    if (started) reel.scrollLeft = centres[keep];
    paint();
  }).observe(reel);
  measure();
  paint();

  return {
    start() {
      if (started) return;
      started = true;
      measure();
      // Runs through the years once, from the first degree to now
      const last = cards.length - 1;
      reel.dataset.drag = '';
      if (tools.calm) {
        reel.scrollLeft = centres[last];
        delete reel.dataset.drag;
        return;
      }
      reel.scrollLeft = 0;
      gsap.fromTo(target, { x: 0 }, { x: centres[last], duration: 2.6, delay: 0.5, ease: 'power3.inOut', onUpdate: () => (reel.scrollLeft = target.x), onComplete: () => delete reel.dataset.drag });
    },
    stop() {},
  };
}
