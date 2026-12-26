// Moving type. The headline is set in a font with a width axis, so letters near the
// pointer can genuinely widen, as if it were pressing them flat.
import gsap from 'gsap';
import { ScrambleTextPlugin } from 'gsap/ScrambleTextPlugin';
import { SplitText } from 'gsap/SplitText';

gsap.registerPlugin(SplitText, ScrambleTextPlugin);

const REST = { wdth: 112, wght: 640 };

interface Glyph {
  el: HTMLElement;
  x: number;
  y: number;
  k: number;
}

/** Splits the headline into letters and returns a per-frame update. */
export function kineticHeadline(h1: HTMLElement, onReady?: () => void) {
  const glyphs: Glyph[] = [];
  for (const line of h1.querySelectorAll<HTMLElement>('.line')) {
    const words = line.textContent!.split(' ');
    line.textContent = '';
    words.forEach((w, i) => {
      const word = document.createElement('span');
      word.style.cssText = 'display:inline-block;white-space:nowrap';
      for (const ch of w) {
        const s = document.createElement('span');
        s.textContent = ch;
        s.style.display = 'inline-block';
        word.append(s);
        glyphs.push({ el: s, x: 0, y: 0, k: 0 });
      }
      line.append(word);
      if (i < words.length - 1) line.append(' ');
    });
  }

  // Positions are taken once, at rest, so letters do not chase their own movement
  const measure = () => {
    const box = h1.getBoundingClientRect();
    const s = box.width / h1.offsetWidth || 1;
    for (const g of glyphs) {
      const b = g.el.getBoundingClientRect();
      g.x = (b.left + b.width / 2 - box.left) / s;
      g.y = (b.top + b.height / 2 - box.top) / s;
    }
  };

  const set = (g: Glyph, k: number) => {
    g.k = k;
    g.el.style.fontVariationSettings = `"wdth" ${(REST.wdth + 38 * k).toFixed(1)}, "wght" ${(REST.wght + 170 * k).toFixed(0)}`;
  };

  // Entrance: narrow and hairline, then racked into focus. Each letter swells inside the
  // space it will end up needing, so nothing around it moves.
  const size = parseFloat(getComputedStyle(h1).fontSize);
  const widths = glyphs.map((g) => parseFloat(getComputedStyle(g.el).width));
  glyphs.forEach((g, i) => (g.el.style.width = `${widths[i] / size}em`));
  h1.dataset.split = '';
  const intro = { t: 0 };
  let ready = false;
  gsap.to(intro, {
    t: 1,
    duration: 1.5,
    ease: 'power2.out',
    onUpdate: () => {
      glyphs.forEach((g, i) => {
        const p = gsap.utils.clamp(0, 1, intro.t * 1.9 - (i / glyphs.length) * 0.9);
        const e = 1 - Math.pow(1 - p, 3);
        g.el.style.fontVariationSettings = `"wdth" ${(50 + (REST.wdth - 50) * e).toFixed(1)}, "wght" ${(160 + (REST.wght - 160) * e).toFixed(0)}`;
        g.el.style.opacity = String(Math.min(1, 0.12 + p * 1.6));
      });
    },
    onComplete: () => {
      for (const g of glyphs) {
        g.el.style.opacity = '';
        g.el.style.width = '';
        set(g, 0);
      }
      measure();
      ready = true;
      onReady?.();
    },
  });

  let asleep = true;
  return {
    measure: () => ready && glyphs.every((g) => g.k < 0.01) && measure(),
    update(px: number, py: number, radius: number, dt: number) {
      if (!ready) return;
      const box = h1.getBoundingClientRect();
      const near = px > box.left - radius && px < box.right + radius && py > box.top - radius && py < box.bottom + radius;
      if (!near && asleep) return;
      const x = px - box.left;
      const y = py - box.top;
      const q = 1 - Math.exp(-dt / 70);
      let alive = false;
      for (const g of glyphs) {
        const d = Math.hypot(g.x - x, (g.y - y) * 1.1) / radius;
        const goal = near ? Math.exp(-d * d * 2.2) : 0;
        const k = g.k + (goal - g.k) * q;
        if (Math.abs(k - g.k) > 0.0015) {
          set(g, k);
          alive = true;
        }
      }
      asleep = !near && !alive;
    },
  };
}

/**
 * The same entrance for a page that is being scrolled by hand. It only fades and lifts, which the
 * browser does without laying anything out again, so it cannot hold up the finger.
 */
export function rise(region: HTMLElement) {
  const parts = region.querySelectorAll<HTMLElement>('h2, .meta, [data-in]');
  parts.forEach((el, i) => {
    if (el.parentElement?.closest('[data-in]')) return;
    el.animate([{ opacity: 0, translate: '0 26px' }, { opacity: 1, translate: '0 0' }], {
      duration: 700,
      delay: Math.min(i, 5) * 60,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'backwards',
    });
  });
}

/** Brings a region's contents in as the camera arrives. */
export function reveal(region: HTMLElement) {
  const title = region.querySelector<HTMLElement>('h2');
  const parts = region.querySelectorAll<HTMLElement>('[data-in]');
  const meta = region.querySelector<HTMLElement>('.meta');
  const tl = gsap.timeline();
  if (title) {
    const split = new SplitText(title, { type: 'lines,words', mask: 'lines', aria: 'auto' });
    tl.from(split.words, { yPercent: 108, rotate: 2.5, duration: 0.95, ease: 'expo.out', stagger: 0.028, onComplete: () => void split.revert() }, 0);
  }
  if (meta?.textContent) {
    const text = meta.textContent;
    // Random letters are wider or narrower than the real ones: hold the height, so nothing below jumps
    meta.style.height = getComputedStyle(meta).height;
    meta.style.overflow = 'clip';
    tl.to(meta, { duration: 0.95, scrambleText: { text, chars: 'abcdefghijklmnopqrstuvwxyz0123456789', speed: 0.7, revealDelay: 0.12 }, onComplete: () => void ((meta.textContent = text), (meta.style.height = meta.style.overflow = '')) }, 0.08);
  }
  if (parts.length) tl.from(parts, { y: 34, opacity: 0, duration: 0.95, ease: 'expo.out', stagger: 0.07, clearProps: 'transform,opacity' }, 0.12);
  return tl;
}
