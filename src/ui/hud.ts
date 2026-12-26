// Everything pinned to the screen: section links, mini-map, ruler, and the frames that
// name each section when all of them are seen at once.
import gsap from 'gsap';
import { regions } from '../content/site';
import { clamp, smooth } from '../engine/path';
import { MAP, type Frame, type Stage } from '../engine/stage';

const $ = <T extends HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];

export function hud(stage: Stage) {
  const nameOf = (id: string) => regions.find((r) => r.id === id)?.name ?? '';
  const bar = $('#bar');
  const tour = $('.tour');
  const here = $('.here', tour);
  const links = $$<HTMLAnchorElement>('a', tour);
  const next = $('#next');
  const nextText = $('.nx', next);
  const ruler = $('.ruler');
  const caret = $('b', ruler);
  const overlay = $('#overlay');
  const frames = $$('.frame', overlay);
  const plate = $('.nameplate', overlay);
  const captions = $$('.caption', overlay);
  const seenCount = $('#seen-count');
  const slab = $('.slab');
  const spots = $$('.spot', slab);
  const box = $('.window', slab);
  let scale = 1;
  let mapK = 1;

  const mark = (id: string) => {
    const link = links.find((a) => a.dataset.holds!.split(' ').includes(id));
    for (const a of links) {
      if (a === link) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }
    if (!link) return void gsap.to(here, { opacity: 0, duration: 0.3 });
    here.style.setProperty('--stain', getComputedStyle(stage.region(id)!.el).getPropertyValue('--stain'));
    gsap.to(here, { x: link.offsetLeft, width: link.offsetWidth, opacity: 1, duration: 0.6, ease: 'expo.out' });
  };

  const layout = () => {
    const { slide } = stage.world;
    scale = Math.min(212 / slide.w, 96 / slide.h);
    slab.style.width = `${slide.w * scale}px`;
    slab.style.height = `${slide.h * scale}px`;
    for (const s of spots) {
      const r = stage.region(s.dataset.spot!)!.rect;
      const grow = s.dataset.spot === 'start' ? 90 : 0;
      s.style.left = `${(r.x - grow) * scale}px`;
      s.style.top = `${(r.y - grow * 0.6) * scale}px`;
      s.style.width = `${(r.w + grow * 2) * scale}px`;
      s.style.height = `${(r.h + grow * 1.2) * scale}px`;
    }
    mapK = stage.map.from.k;
    for (const i of $$('i', ruler)) i.remove();
    for (const s of stage.path.starts) {
      const i = document.createElement('i');
      i.style.left = `${(s / stage.path.length) * 100}%`;
      ruler.append(i);
    }
    if (stage.active) mark(stage.active);
  };

  const tags = frames.map((f) => $('.tag', f));
  let shown = false;
  const overview = (f: Frame) => {
    const m = f.cam.k / mapK;
    const o = 1 - smooth(clamp((m - 1.3) / 1.7));
    if (o <= 0 && !shown) return;
    shown = o > 0;
    const { world } = stage;
    const min = world.wide ? 74 : 40;
    // On a phone the names do not fit on the map, so they line up beside it
    const [edge, topY] = stage.toScreen(world.slide.w, 0);
    const tallest = world.slide.h * f.cam.k;
    // A phone on its side has no room for all of them in one column
    const rows = tallest / frames.length < 28 ? Math.ceil(frames.length / 2) : frames.length;
    const step = Math.min(62, Math.max(tallest / rows, 28));
    for (const [n, el] of frames.entries()) {
      const r = stage.region(el.dataset.frame!)!.rect;
      let [x, y] = stage.toScreen(r.x, r.y);
      let w = r.w * f.cam.k;
      let h = r.h * f.cam.k;
      if (w < min) {
        x -= (min - w) / 2;
        w = min;
      }
      if (h < min * 0.62) {
        y -= (min * 0.62 - h) / 2;
        h = min * 0.62;
      }
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      el.style.width = `${w.toFixed(1)}px`;
      el.style.height = `${h.toFixed(1)}px`;
      el.style.opacity = o.toFixed(3);
      el.toggleAttribute('data-live', o > 0.6);
      tags[n].style.transform = world.wide ? '' : `translate(${(edge + 12 + Math.floor(n / rows) * 178 - x).toFixed(1)}px,${(topY + step * ((n % rows) + 0.5) - y).toFixed(1)}px)`;
    }
    const across = world.wide ? world.label : world.slide.w;
    const down = world.wide ? world.slide.h : -world.label;
    const [px, py] = stage.toScreen(0, 0);
    const s = Math.min(across / 300, down / 206) * f.cam.k;
    plate.style.transform = `translate3d(${px.toFixed(1)}px,${py.toFixed(1)}px,0) scale(${s.toFixed(4)})`;
    plate.style.width = `${((across * f.cam.k) / s).toFixed(0)}px`;
    plate.style.height = `${((down * f.cam.k) / s).toFixed(0)}px`;
    plate.style.opacity = o.toFixed(3);
    for (const c of captions) {
      const on = c.dataset.caption === stage.active ? 1 - smooth(clamp((m - 1.02) / 0.5)) : 0;
      c.style.opacity = on.toFixed(3);
      c.style.transform = `translateY(${((1 - on) * -14).toFixed(1)}px)`;
    }
  };

  // At rest the map steps aside if it would lie on top of a section's text or buttons, as it does in small windows
  const map = $('.minimap');
  let flying = false;
  const covers = () => {
    const m = map.getBoundingClientRect();
    const el = stage.regions.find((r) => r.id === stage.active)?.el;
    if (!el || !m.width) return false;
    return $$('a,button,label,input,p,li,dt,dd,h2,h3', el).some((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.left < m.right && r.right > m.left && r.top < m.bottom - 2 && r.bottom > m.top + 2 && getComputedStyle(e).visibility !== 'hidden';
    });
  };
  let again = 0;
  const place = () => {
    const look = () => map.toggleAttribute('data-aside', !flying && covers());
    look();
    // Text is still sliding into place right after a flight
    clearTimeout(again);
    again = window.setTimeout(look, 900);
  };
  stage.on('layout', place);

  let veil = '';
  stage.on('frame', (f) => {
    if (flying !== (flying = !!stage.travel)) place();
    caret.style.transform = `scaleX(${f.progress.toFixed(4)})`;
    if (!f.moving && !shown) return;
    overview(f);
    const vw = stage.view.w / f.cam.k;
    const vh = stage.view.h / f.cam.k;
    box.style.transform = `translate(${((f.cam.x - vw / 2) * scale).toFixed(2)}px,${((f.cam.y - vh / 2) * scale).toFixed(2)}px)`;
    box.style.width = `${Math.max(5, vw * scale).toFixed(1)}px`;
    box.style.height = `${Math.max(4, vh * scale).toFixed(1)}px`;
    // Tall regions scroll under the top bar, so give it something to sit on
    const at = stage.path.locate(f.scroll);
    const tall = stage.flow ? f.scroll > 24 && !stage.aside : at.seg.kind === 'stay' && stage.stops[at.seg.stop].pan > 0 && at.t > 0.06;
    if (veil !== (veil = tall ? '1' : '0')) bar.style.setProperty('--veil-on', veil);
    const more = stage.below > 0;
    if (more !== reading) {
      reading = more;
      label();
    }
  });

  stage.on('layout', layout);
  stage.on('active', (id) => {
    mark(id);
    for (const s of spots) {
      if (s.dataset.spot === id) s.setAttribute('aria-current', 'true');
      else s.removeAttribute('aria-current');
    }
    label();
  });
  let reading = false;
  /** Nothing comes after this. */
  let last = false;
  function label() {
    const id = stage.active!;
    const after = stage.aside ? MAP : stage.stops[stage.indexOf(id) + 1]?.id;
    last = !after && !reading;
    nextText.textContent = stage.aside
      ? 'Back to the page'
      : reading
        ? 'Keep reading'
        : after === MAP
          ? 'Scroll to see everything'
          : id === MAP
            ? 'Start the tour'
            : !after
              ? 'Back to the start'
              : after === 'end'
                ? 'See everything'
                : `Next: ${nameOf(after)}`;
    next.classList.toggle('up', last);
  }
  stage.on('arrive', (id) => {
    spots.find((s) => s.dataset.spot === id)?.setAttribute('data-seen', '');
    frames.find((s) => s.dataset.frame === id)?.setAttribute('data-seen', '');
    refresh();
    place();
  });

  next.addEventListener('click', () => (stage.aside ? stage.back() : last ? stage.go('start') : stage.more()));
  $('#to-map').addEventListener('click', () => (stage.aside ? stage.back() : stage.go(stage.active === MAP ? 'start' : MAP)));
  function refresh() {
    const n = regions.filter((r) => stage.seen.has(r.id)).length;
    seenCount.textContent = n === regions.length ? 'You looked at all of it. Thank you.' : `You looked at ${n} of ${regions.length} spots.`;
  }
  if (stage.path) layout();
}
