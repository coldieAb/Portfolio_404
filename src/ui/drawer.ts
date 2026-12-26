// The case-study drawer. A native dialog, so focus, Escape and screen readers just work.
import gsap from 'gsap';

type Open = (id: string, from: HTMLElement) => void;
let ready: Open | null = null;

/** Sets the drawer up the first time, and returns a way to open one study from anywhere on the page. */
export function drawer(calm: boolean, onOpen: () => void): Open {
  if (ready) return ready;
  const tiles = [...document.querySelectorAll<HTMLElement>('#screening .tile')];
  /** Where focus goes afterwards, when the drawer was not opened from a tile. */
  let opener: HTMLElement | null = null;
  const box = document.querySelector<HTMLDialogElement>('#drawer')!;
  const body = box.querySelector<HTMLElement>('.body')!;
  let at = 0;

  const fill = (i: number, dir: number) => {
    at = i;
    const tile = tiles[i];
    body.innerHTML = tile.querySelector('.full')!.innerHTML;
    body.querySelector('h2')!.id = 'drawer-h';
    body.scrollTop = 0;
    if (!calm) gsap.from(body.children, { x: dir * 46, opacity: 0, duration: 0.6, ease: 'expo.out', stagger: 0.035, clearProps: 'all' });
  };
  const open = (i: number, from: HTMLElement | null = null) => {
    opener = from;
    // Filtered-out tiles are skipped by Previous and Next
    fill(i, 1);
    box.showModal();
    body.focus({ preventScroll: true });
    onOpen();
  };
  const close = () => {
    if (!box.open || box.classList.contains('closing')) return;
    if (calm) return box.close();
    box.classList.add('closing');
    setTimeout(() => {
      box.classList.remove('closing');
      box.close();
    }, 270);
  };
  const step = (by: number) => {
    const shown = tiles.map((t, i) => (t.hidden ? -1 : i)).filter((i) => i >= 0);
    const k = shown.indexOf(at);
    fill(shown[(k + by + shown.length) % shown.length], by);
  };

  tiles.forEach((t, i) => t.querySelector('button')!.addEventListener('click', () => open(i)));
  box.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === box || t.closest('[data-close]')) close();
    const by = t.closest<HTMLElement>('[data-step]')?.dataset.step;
    if (by) step(Number(by));
  });
  box.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
  });
  box.addEventListener('close', () => (opener ?? tiles[at].querySelector('button'))?.focus({ preventScroll: true }));
  ready = (id, from) => open(Math.max(0, tiles.findIndex((t) => t.dataset.tile === id)), from);
  return ready;
}
