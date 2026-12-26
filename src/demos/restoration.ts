// The restoration demo. A web worker blurs the visitor's text and runs the network on it,
// so the page never waits. Results arrive in bands and are drawn as they come.
import gsap from 'gsap';
import { base } from '../ui/base';
import type { Demo, Tools } from '../ui/demos';
import { range } from '../ui/range';

const W = 384;
const H = 288;
const SIZES = [70, 44, 30, 21, 15];

export function mount(section: HTMLElement, tools: Tools): Promise<Demo> {
  const $ = <T extends HTMLElement>(s: string) => section.querySelector<T>(s)!;
  const chart = $('[data-chart]');
  const out = $('[data-out]');
  const words = $<HTMLInputElement>('[data-words]');
  const pens = Object.fromEntries((['before', 'after', 'truth'] as const).map((k) => [k, $<HTMLCanvasElement>(`.${k}`).getContext('2d')!])) as Record<'before' | 'after' | 'truth', CanvasRenderingContext2D>;

  /* ---------- The chart ---------- */

  const page = document.createElement('canvas');
  page.width = W;
  page.height = H;
  const ink = page.getContext('2d', { willReadFrequently: true })!;

  /** Sets the words like an eye chart: the first line is large, each one after it smaller. */
  function typeset(text: string) {
    ink.fillStyle = '#fff';
    ink.fillRect(0, 0, W, H);
    ink.fillStyle = '#1b1b1b';
    ink.textAlign = 'center';
    ink.textBaseline = 'middle';
    const list = text.trim().split(/\s+/).filter(Boolean);
    if (!list.length) list.push('?');
    let i = 0;
    let y = 24;
    for (const size of SIZES) {
      ink.font = `640 ${size}px Atkinson, Arial, sans-serif`;
      let line = list[i % list.length];
      let s = size;
      const wide = ink.measureText(line).width;
      if (wide > W - 44) {
        s = (size * (W - 44)) / wide;
        ink.font = `640 ${s}px Atkinson, Arial, sans-serif`;
      }
      i++;
      while (i < list.length * 4 && ink.measureText(`${line} ${list[i % list.length]}`).width < W - 44) line += ` ${list[i++ % list.length]}`;
      y += s * 0.52;
      ink.fillText(line, W / 2, y);
      y += s * 0.52 + 11;
    }
    const d = ink.getImageData(0, 0, W, H).data;
    const grey = new Float32Array(W * H);
    for (let p = 0; p < grey.length; p++) grey[p] = d[p * 4] / 255;
    return grey;
  }

  // The network sees grey. On screen, grey runs from the theme's ink to its paper.
  let ramp = new Uint8ClampedArray(6);
  function readTheme() {
    const probe = document.createElement('i');
    section.append(probe);
    const rgb = (v: string) => {
      probe.style.color = `var(${v})`;
      return getComputedStyle(probe).color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    };
    ramp = new Uint8ClampedArray([...rgb('--ink'), ...rgb('--sheet')]);
    probe.remove();
  }

  const kept: Record<'before' | 'after' | 'truth', Float32Array> = { before: new Float32Array(W * H), after: new Float32Array(W * H), truth: new Float32Array(W * H) };
  function draw(which: 'before' | 'after' | 'truth', y0 = 0, y1 = H) {
    const img = pens[which].createImageData(W, y1 - y0);
    const src = kept[which];
    for (let i = 0; i < W * (y1 - y0); i++) {
      const v = Math.min(1, Math.max(0, src[y0 * W + i]));
      for (let c = 0; c < 3; c++) img.data[i * 4 + c] = ramp[c] + (ramp[c + 3] - ramp[c]) * v;
      img.data[i * 4 + 3] = 255;
    }
    pens[which].putImageData(img, 0, y0);
  }

  /* ---------- The worker ---------- */

  const worker = new Worker(new URL('./restore/worker.ts', import.meta.url), { type: 'module' });
  let job = 0;
  let params = 0;
  let queued = 0;
  let angle = 0.4;

  const blur = range($<HTMLInputElement>('[data-blur]'), () => (labels(), run(160)));
  const shake = range($<HTMLInputElement>('[data-shake]'), () => (labels(), run(160)));
  function labels() {
    $('[data-blur-out]').textContent = blur.value < 3 ? 'none' : `${Math.round(blur.value)}%`;
    $('[data-shake-out]').textContent = shake.value < 3 ? 'none' : `${Math.round(shake.value)}%`;
  }
  labels();

  function run(wait = 0) {
    clearTimeout(queued);
    queued = window.setTimeout(() => {
      const sharp = typeset(words.value);
      kept.truth = sharp;
      draw('truth');
      chart.dataset.busy = '';
      chart.style.setProperty('--y', '0%');
      worker.postMessage({ type: 'run', id: ++job, sharp: sharp.slice(), w: W, h: H, blur: blur.value / 100, motion: shake.value / 100, angle, noise: 0.012, seed: 7 });
    }, wait);
  }

  function enlarge(data: Float32Array, w: number, h: number) {
    if (w === W) return data;
    // Shown the way a phone would show it: smoothly enlarged
    const o = new Float32Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / W - 0.5));
        const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / H - 0.5));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(w - 1, x0 + 1);
        const y1 = Math.min(h - 1, y0 + 1);
        const a = data[y0 * w + x0] + (data[y0 * w + x1] - data[y0 * w + x0]) * (fx - x0);
        const b = data[y1 * w + x0] + (data[y1 * w + x1] - data[y1 * w + x0]) * (fx - x0);
        o[y * W + x] = a + (b - a) * (fy - y0);
      }
    return o;
  }

  const wipe = $<HTMLInputElement>('[data-wipe]');
  const setWipe = (v: number) => chart.style.setProperty('--w', `${v}%`);
  wipe.addEventListener('input', () => setWipe(wipe.valueAsNumber));

  const truth = $<HTMLButtonElement>('[data-truth]');
  truth.addEventListener('click', () => {
    const on = !chart.hasAttribute('data-truth');
    chart.toggleAttribute('data-truth', on);
    truth.setAttribute('aria-pressed', String(on));
    truth.textContent = on ? 'Back to the comparison' : 'Show the original';
    tools.play('tick');
  });

  words.addEventListener('input', () => run(260));
  section.querySelector('form')!.addEventListener('submit', (e) => e.preventDefault());

  const themes = new MutationObserver(() => {
    readTheme();
    (['before', 'after', 'truth'] as const).forEach((k) => draw(k));
  });
  themes.observe(document.documentElement, { attributeFilter: ['data-theme'] });

  let greeted = false;
  let ready = false;
  const greet = () => {
    if (greeted || !ready) return;
    greeted = true;
    run();
    if (tools.calm) return;
    // Sweep the divider once, so it is obvious that it moves
    const s = { v: 92 };
    setWipe(92);
    gsap.to(s, { v: 46, duration: 1.8, delay: 0.7, ease: 'power3.inOut', onUpdate: () => (setWipe(s.v), (wipe.value = String(s.v))) });
    wipe.addEventListener('pointerdown', () => gsap.killTweensOf(s), { once: true });
  };

  return new Promise<Demo>((resolve, reject) => {
    worker.onerror = (e) => reject(new Error(e.message || 'worker failed'));
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'error') return reject(new Error(m.message));
      if (m.type === 'ready') {
        params = m.params;
        $('[data-size]').textContent = `A network with ${params.toLocaleString('en-GB')} parameters`;
        ready = true;
        void document.fonts.load('640 40px Atkinson').then(() => {
          readTheme();
          resolve({ start: greet, stop() {} });
        });
        return;
      }
      if (m.id !== job) return;
      if (m.type === 'degraded') {
        kept.before = enlarge(m.data, m.w, m.h);
        draw('before');
      } else if (m.type === 'rows') {
        kept.after.set(m.data, m.y0 * W);
        draw('after', m.y0, m.y1);
        chart.style.setProperty('--y', `${(m.y1 / H) * 100}%`);
      } else if (m.type === 'done') {
        delete chart.dataset.busy;
        const gain = m.psnrAfter - m.psnrBefore;
        const time = m.ms >= 1000 ? `${(m.ms / 1000).toFixed(1)} s` : `${Math.round(m.ms)} ms`;
        out.textContent =
          gain > 0.3
            ? `Restored in ${time} on your device. ${gain.toFixed(1)} dB closer to the original (${m.psnrBefore.toFixed(1)} to ${m.psnrAfter.toFixed(1)} dB).`
            : `Done in ${time}. This one was sharp enough already, so there was little to restore.`;
      }
    };
    worker.postMessage({ type: 'init', url: new URL(`${base}models/restore.json`, location.href).href });
  });
}
