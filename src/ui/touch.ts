// Small physical responses: magnetic buttons, ripples, tilting cards.
import gsap from 'gsap';

export function touch() {
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.addEventListener('pointerdown', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.btn');
    if (!b || calm) return;
    const r = b.getBoundingClientRect();
    const s = document.createElement('span');
    s.className = 'rip';
    const size = Math.hypot(r.width, r.height) * 2;
    s.style.cssText = `left:${e.clientX - r.left}px;top:${e.clientY - r.top}px;width:${size}px;height:${size}px`;
    b.append(s);
    s.addEventListener('animationend', () => s.remove());
  });

  if (!fine || calm) return;

  for (const el of document.querySelectorAll<HTMLElement>('[data-magnet]')) {
    const x = gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3.out' });
    const y = gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      x((e.clientX - r.left - r.width / 2) * 0.24);
      y((e.clientY - r.top - r.height / 2) * 0.34);
    });
    el.addEventListener('pointerleave', () => gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.45)', overwrite: true }));
  }

  for (const el of document.querySelectorAll<HTMLElement>('[data-tilt]')) {
    const amount = Number(el.dataset.tilt) || 7;
    gsap.set(el, { transformPerspective: 900, transformStyle: 'preserve-3d' });
    const rx = gsap.quickTo(el, 'rotationX', { duration: 0.6, ease: 'power3.out' });
    const ry = gsap.quickTo(el, 'rotationY', { duration: 0.6, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width;
      const v = (e.clientY - r.top) / r.height;
      ry((u - 0.5) * amount * 2);
      rx((0.5 - v) * amount * 2);
      el.style.setProperty('--gx', `${u * 100}%`);
      el.style.setProperty('--gy', `${v * 100}%`);
    });
    el.addEventListener('pointerleave', () => (rx(0), ry(0)));
  }
}
