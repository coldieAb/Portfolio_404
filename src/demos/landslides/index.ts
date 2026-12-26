// A hillside, one slider for soil moisture, and the textbook test for shallow landslides
// computed for every point of it. The graphics card colours the ground; the share in the
// sentence is counted here, from the same grid.
import type { Demo, Tools } from '../../ui/demos';
import { makeHill } from './hill';
import { failing } from './science';
import { readLook, View, type Look } from './scene';

const START_AT = 60; // where the slider rests after the entrance, %
const IDLE_TURN = 0.045; // radians per second
const PITCH = [0.36, 0.68];

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (t: number) => t * t * (3 - 2 * t);
const outExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -9 * t));

/** Lets the page breathe between slices of work. */
const pause = () => new Promise<void>((r) => setTimeout(r));

export async function mount(section: HTMLElement, tools: Tools): Promise<Demo> {
  const $ = <T extends Element>(s: string) => section.querySelector<T>(s)!;
  const slider = $<HTMLInputElement>('input[type="range"]');
  const dial = $<HTMLElement>('.dial');
  const value = $<HTMLOutputElement>('output');
  const line = $<HTMLElement>('[data-line]');
  const spoken = $<HTMLElement>('[data-spoken]');
  const toggle = $<HTMLButtonElement>('[data-satellite]');
  const key = $<HTMLElement>('[data-legend]');
  const canvas = $<HTMLCanvasElement>('canvas');

  const { land, crit } = await makeHill();
  const shareAt = (moisture: number) => failing(crit, moisture) / crit.total;

  /* ---------- Slider, sentence and curve. These work even if the 3D does not. ---------- */

  let percent = tools.calm ? START_AT : 0;
  let share = 0;
  let speakTimer = 0;

  const sentence = () => {
    const s = share * 100;
    return [`${percent}%`, s > 0 && s < 1 ? 'less than 1%' : `${Math.round(s)}%`];
  };
  const show = () => {
    share = shareAt(percent / 100);
    const [m, s] = sentence();
    value.textContent = m;
    line.innerHTML = `At ${m} saturation, <b>${s}</b> of this hillside falls below the safety line.`;
    dial.style.setProperty('--at', m);
    section.toggleAttribute('data-hot', share >= 0.005);
  };
  /** Screen readers get the sentence once the slider rests, not on every step. */
  const speak = () => {
    clearTimeout(speakTimer);
    speakTimer = window.setTimeout(() => (spoken.textContent = line.textContent), 500);
  };
  const setPercent = (p: number) => {
    if (p === percent) return;
    percent = p;
    slider.value = String(p);
    show();
  };

  // The curve above the slider: the share that fails at every setting
  {
    const top = shareAt(1);
    let d = '';
    for (let i = 0; i <= 100; i += 2) d += `${i ? 'L' : 'M'}${i} ${(40 - (shareAt(i / 100) / top) * 39).toFixed(2)}`;
    for (const p of section.querySelectorAll('[data-curve]')) p.setAttribute('d', d);
    for (const p of section.querySelectorAll('[data-area]')) p.setAttribute('d', `${d}L100 40L0 40Z`);
  }
  slider.value = String(percent);
  show();
  section.dataset.live = '';

  let touched = false;
  let wake = () => {}; // replaced once there is something to draw
  slider.addEventListener('input', () => {
    touched = true;
    const before = share;
    setPercent(Number(slider.value));
    speak();
    if ((before < 0.005) !== (share < 0.005)) tools.play('tick');
    wake();
  });

  /* ---------- 3D ---------- */

  await pause();
  let view: View;
  try {
    view = new View(canvas, land);
  } catch (err) {
    // The slider, the curve and the sentence still tell the story
    setPercent(START_AT);
    throw err;
  }
  await pause();
  const calm = tools.calm;
  let look = readLook();
  let lookFrom: Look = look;
  let lookTo: Look = look;
  let lookT = 1;
  view.setLook(look);

  let running = false;
  let raf = 0;
  let last = 0;
  let lastDrawn = 0;
  let lastTouch = 0;
  let dirty = true;
  /** Seconds since the entrance began, or -1 before it. */
  let entrance = calm ? 1e3 : -1;
  let waited = 0;
  let scanFrom = 0;
  let scanT = -1;
  let satellite = false;
  let turn = calm ? 0 : IDLE_TURN;
  let moved = false;
  let drag: { id: number; x: number; y: number; t: number; touch: boolean } | null = null;
  let owed = 0;

  if (calm) view.moist = START_AT / 100;
  else {
    view.grow = view.draw = 0;
    canvas.style.opacity = '0';
  }

  const fit = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const cap = matchMedia('(pointer: coarse)').matches ? 1.25 : 1.5;
    view.resize(w, h, Math.min(devicePixelRatio || 1, cap));
    // Look down a little more on phones, so the hill fills the space
    if (!moved) view.pitch = w < 600 ? 0.68 : 0.56;
    dirty = true;
    // Setting the size clears the canvas, so draw again before the page is painted
    if (running) view.frame();
  };
  fit();
  await view.ready();

  wake = () => {
    lastTouch = performance.now();
    dirty = true;
    if (running && !raf) {
      last = 0;
      raf = requestAnimationFrame(loop);
    }
  };

  /** The camera flies in at first: hold the entrance until the hill can really be seen. */
  const inSight = (dt: number) => {
    const r = canvas.getBoundingClientRect();
    const scale = r.width / canvas.clientWidth;
    const seen = (Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) / r.height;
    const level = r.left < innerWidth * 0.6 && r.right > innerWidth * 0.5;
    if (scale > 0.8 && seen > 0.1) waited += dt; // partly in view for a while will do too
    return waited > 2.5 || (scale > 0.8 && scale < 1.3 && seen > 0.45 && level);
  };

  const mixLook = (a: Look, b: Look, t: number): Look => {
    const out = {} as Record<string, unknown>;
    for (const k in a) {
      const p = a[k as keyof Look];
      const q = b[k as keyof Look];
      out[k] = typeof p === 'number' ? p + ((q as number) - p) * t : (p as number[]).map((v, i) => v + ((q as number[])[i] - v) * t);
    }
    return out as unknown as Look;
  };

  function loop(now: number) {
    raf = 0;
    if (!running) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    let busy = false;

    // Entrance: the slab rises, hills grow out of it, contours are drawn, then the rain comes
    if (entrance < 0) {
      if (inSight(dt)) entrance = 0;
    } else if (entrance < 5) {
      entrance += dt;
      const e = entrance;
      view.grow = outExpo(clamp((e - 0.15) / 1.9));
      view.lift = -1.5 * (1 - outExpo(clamp(e / 1.7)));
      view.draw = smooth(clamp((e - 0.55) / 1.9));
      canvas.style.opacity = String(smooth(clamp(e / 0.7)));
      if (!touched) setPercent(Math.round(START_AT * smooth(clamp((e - 1.7) / 2.3))));
      if (e >= 5) {
        canvas.style.opacity = '';
        view.grow = view.draw = 1;
        view.lift = 0;
        entrance = 1e3;
      }
      busy = true;
    }

    // Moisture follows the slider with a little weight
    const goal = percent / 100;
    if (view.moist !== goal) {
      const from = view.moist;
      const next = calm || Math.abs(goal - from) < 0.0008 ? goal : from + (goal - from) * (1 - Math.exp(-dt / 0.13));
      view.moist = next;
      if (!calm && next > from) {
        // Every point that has just crossed the line may shed a stone
        const a = failing(crit, from);
        const b = failing(crit, next);
        owed = Math.min(owed + (b - a) * 0.055, 26);
        for (; owed >= 1 && b > a; owed--) view.stones.add(crit.order[a + Math.floor(Math.random() * (b - a))]);
      }
      busy = true;
    }
    if (!calm) {
      view.stones.step(dt);
      busy ||= view.stones.alive > 0;
    }

    // Radar scan
    if (scanT >= 0) {
      scanT = Math.min(1, scanT + dt / (calm ? 0.01 : 1.7));
      const e = smooth(scanT);
      view.scan = scanFrom + ((satellite ? 6.7 : -6.7) - scanFrom) * e;
      view.glow = calm ? 0 : Math.sin(Math.PI * clamp(scanT)) ** 0.5;
      view.sat = 1;
      if (scanT >= 1) {
        scanT = -1;
        view.glow = 0;
        view.sat = satellite ? 1 : 0;
        if (satellite) view.scan = 99;
      }
      busy = true;
    }

    // Colours glide between the themes
    if (lookT < 1) {
      lookT = calm ? 1 : Math.min(1, lookT + dt / 0.6);
      look = mixLook(lookFrom, lookTo, smooth(lookT));
      view.setLook(look);
      busy = true;
    }

    // Turning: a drag sets the pace, then it eases back to the idle drift
    if (!drag) {
      const idle = calm ? 0 : Math.sign(turn || 1) * IDLE_TURN;
      turn = idle + (turn - idle) * Math.exp(-dt / 0.5);
      if (calm && Math.abs(turn) < 0.002) turn = 0;
      view.yaw += turn * dt;
      if (Math.abs(turn - idle) > 0.004) busy = true;
    } else busy = true;
    if (busy) dirty = true;

    // After ten quiet seconds only the slow turn is left: 30 frames a second is plenty
    const quiet = !busy && now - lastTouch > 10000;
    if (dirty || (turn && (!quiet || now - lastDrawn > 31))) {
      view.frame();
      lastDrawn = now;
      dirty = false;
    }
    if (busy || turn || entrance < 0) raf = requestAnimationFrame(loop);
  }

  /* ---------- Input ---------- */

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, touch: e.pointerType === 'touch' };
    canvas.dataset.held = '';
    turn = 0;
    wake();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    const dt = Math.max(1, e.timeStamp - drag.t) / 1000;
    const by = (-dx / canvas.clientWidth) * 3.4;
    view.yaw += by;
    if (!drag.touch) {
      // On touch screens up and down belong to the page
      moved = true;
      view.pitch = clamp(view.pitch + (dy / canvas.clientHeight) * 1.5, PITCH[0], PITCH[1]);
    }
    turn += (clamp(by / dt, -2.4, 2.4) - turn) * 0.4;
    Object.assign(drag, { x: e.clientX, y: e.clientY, t: e.timeStamp });
    wake();
  });
  const drop = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    // Held still before letting go: no throw
    if (e.timeStamp - drag.t > 90) turn *= 0.1;
    drag = null;
    delete canvas.dataset.held;
    wake();
  };
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', drop);

  toggle.addEventListener('click', () => {
    satellite = !satellite;
    toggle.setAttribute('aria-pressed', String(satellite));
    key.dataset.view = satellite ? 'radar' : 'ground';
    scanFrom = scanT >= 0 ? view.scan : satellite ? -6.7 : 6.7;
    scanT = 0;
    tools.play('soft');
    wake();
  });

  const sizes = new ResizeObserver(fit);
  sizes.observe(canvas);
  const themes = new MutationObserver(() => {
    const next = readLook();
    if (next.dark === lookTo.dark) return;
    lookFrom = look;
    lookTo = next;
    lookT = 0;
    wake();
    if (!running) {
      lookT = 1;
      view.setLook((look = next));
    }
  });
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  canvas.addEventListener('webglcontextrestored', () => wake());

  if (import.meta.env.DEV) Object.assign(window, { land: { view, settle: () => ((entrance = 1e3), (view.grow = view.draw = 1), (view.lift = 0), (canvas.style.opacity = '')) } });

  const start = () => {
    if (running) return;
    running = true;
    wake();
  };
  const stop = () => {
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
    drag = null;
    delete canvas.dataset.held;
  };
  // Leaving for good gives the graphics memory back. A page kept for the back button keeps it.
  addEventListener('pagehide', (e) => {
    if (e.persisted) return;
    stop();
    sizes.disconnect();
    themes.disconnect();
    view.dispose();
  });
  return { start, stop };
}
