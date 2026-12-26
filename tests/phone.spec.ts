// On a phone the tour is one continuous page: it follows the finger and never zooms out on its own.
import { expect, test, type Page } from '@playwright/test';
import { open, REGIONS } from './helpers';

interface Peek {
  stage: {
    moving: boolean;
    jump: unknown;
    glide: unknown;
    active: string;
    aside: boolean;
    cam: { x: number; y: number; k: number };
    on(name: 'frame', fn: (f: { scroll: number; cam: { k: number } }) => void): void;
  };
  log: { scroll: number; k: number; own: boolean }[];
}

const still = (page: Page) =>
  // A flight starts so gently that "not moving" alone would be true at its very beginning
  page.waitForFunction(() => {
    const s = (window as never as Peek).stage;
    return !s.moving && !s.jump && !s.glide;
  });
const state = (page: Page) =>
  page.evaluate(() => {
    const { active, aside, cam } = (window as never as Peek).stage;
    return { active, aside, zoom: cam.k, y: Math.round(scrollY) };
  });

/** A flick of the finger, let go while it is still moving. */
async function flick(page: Page, x: number, dy: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 640 }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 640 + (dy * i) / 12 }] });
    await page.waitForTimeout(8);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('fits a phone, and the next button walks through everything', async ({ page }) => {
  test.setTimeout(100_000);
  const errors = await open(page, './?debug');
  const wide = () =>
    page.evaluate(() => {
      const out: string[] = [];
      for (const r of document.querySelectorAll<HTMLElement>('.region[data-on]'))
        for (const el of r.querySelectorAll<HTMLElement>('h1,h2,h3,p,button,input,a,canvas')) {
          if (el.closest('.reel,.ticker,.sr,.quotes') || !el.offsetWidth) continue;
          const b = el.getBoundingClientRect();
          if (b.right > innerWidth + 1 || b.left < -1) out.push(`${r.id}: ${el.tagName} ${el.className} ${Math.round(b.left)}..${Math.round(b.right)}`);
        }
      return out;
    });
  expect(await wide()).toEqual([]);
  const visited: string[] = [];
  const clipped: string[] = [];
  const next = page.locator('#next');
  // Tall sections take several presses: the button reads on before it moves on
  for (let press = 0; press < 40 && (await next.textContent())?.trim() !== 'Back to the start'; press++) {
    await next.click();
    await still(page);
    const { active, zoom } = await state(page);
    if (active !== visited.at(-1)) visited.push(active);
    expect(zoom).toBe(1);
    clipped.push(...(await wide()));
  }
  // On a short screen the first section itself takes more than one press
  expect(visited.filter((id, i) => i > 0 || id !== 'start')).toEqual(REGIONS);
  expect([...new Set(clipped)]).toEqual([]);
  await next.click();
  await still(page);
  expect(await state(page)).toMatchObject({ active: 'start', y: 0 });
  expect(errors).toEqual([]);
});

for (const [where, x] of [['the middle', 195], ['the left edge', 6], ['the right edge', 384]] as const)
  test(`swiping from ${where} scrolls the page and nothing else`, async ({ page }) => {
    const errors = await open(page, './?debug');
    await page.evaluate(() => {
      const w = window as never as Peek;
      w.log = [];
      w.stage.on('frame', (f) => w.log.push({ scroll: f.scroll, k: f.cam.k, own: !!w.stage.glide || !!w.stage.jump }));
    });
    for (let i = 0; i < 9; i++) {
      const before = (await state(page)).y;
      await flick(page, x, -420);
      await page.waitForTimeout(600);
      expect((await state(page)).y, `swipe ${i + 1}, from ${before}`).toBeGreaterThan(before + 250);
    }
    const log = await page.evaluate(() => (window as never as Peek).log);
    // Never zooms, never moves by itself, never turns back
    expect(log.filter((f) => f.k !== 1)).toEqual([]);
    expect(log.filter((f) => f.own)).toEqual([]);
    expect(log.filter((f, i) => i > 0 && f.scroll < log[i - 1].scroll - 1)).toEqual([]);
    expect(errors).toEqual([]);
  });

test('a pixel of scrolling is a pixel on screen, also from one column to the next', async ({ page }) => {
  await open(page, './?debug');
  const steps = await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const tops = () => new Map([...document.querySelectorAll<HTMLElement>('.region[data-on]')].map((r) => [r.id, r.getBoundingClientRect().top]));
    const out: string[] = [];
    const end = document.documentElement.scrollHeight - innerHeight;
    let before = tops();
    let at = scrollY;
    for (let y = 100; y < end; y += 100) {
      scrollTo({ top: y, behavior: 'instant' });
      await frame();
      const now = tops();
      if (![...now.keys()].some((id) => before.has(id))) out.push(`nothing in common at ${y}`);
      for (const [id, top] of now) if (before.has(id) && Math.abs(before.get(id)! - top - (scrollY - at)) > 1.01) out.push(`${id} at ${y}: ${before.get(id)! - top}`);
      before = now;
      at = scrollY;
    }
    return out;
  });
  expect(steps).toEqual([]);
});

test('the view of everything opens on request, and leads back to the same place', async ({ page }) => {
  const errors = await open(page, './?debug');
  await page.evaluate(() => scrollTo({ top: 4000, behavior: 'instant' }));
  await page.waitForTimeout(200);
  const map = page.locator('#to-map');
  const { active } = await state(page);
  expect(active).not.toBe('start');
  for (const leave of ['swipe', 'map', 'next'] as const) {
    await map.tap();
    await still(page);
    const there = await state(page);
    expect(there).toMatchObject({ active: 'map', aside: true, y: 4000 });
    expect(there.zoom).toBeLessThan(0.15);
    if (leave === 'swipe') await flick(page, 40, -200);
    else await (leave === 'map' ? map : page.locator('#next')).tap();
    await still(page);
    expect(await state(page)).toEqual({ active, aside: false, zoom: 1, y: 4000 });
  }
  await map.tap();
  await still(page);
  await page.locator('.frame[data-frame="restoration"] .tag').tap();
  await still(page);
  expect(await state(page)).toMatchObject({ active: 'restoration', aside: false, zoom: 1 });
  expect(errors).toEqual([]);
});

test('the dial turns when tapped, and a study opens over the page', async ({ page }) => {
  const errors = await open(page, './?debug#why');
  await still(page);
  const names = page.locator('#why .names li:not([data-blank]) span');
  for (const [n, first] of [[2, 'Doctors'], [3, 'Architecture'], [1, 'Models'], [2, 'Doctors']] as const) {
    await page.locator(`#why [data-dial="${n}"]`).tap();
    await expect(page.locator(`#why-${n}`)).toHaveAttribute('aria-expanded', 'true');
    await expect(names.first()).toHaveText(first);
    await page.waitForTimeout(1200);
  }
  // Every name stays readable: on screen, and clear of the numbers
  const bad = await page.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect();
    const knobs = [...document.querySelectorAll('#why .knob')].map(box);
    return [...document.querySelectorAll('#why .names li:not([data-blank]) span')].filter((n) => {
      const b = box(n);
      return b.left < 0 || b.right > innerWidth || knobs.some((k) => b.left < k.right && b.right > k.left && b.top < k.bottom && b.bottom > k.top);
    }).map((n) => n.textContent);
  });
  expect(bad).toEqual([]);
  const { y } = await state(page);
  const proof = page.locator('#why-2-text .proof');
  await proof.scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollBy({ top: 420, behavior: 'instant' }));
  await page.waitForTimeout(300);
  await proof.tap();
  await expect(page.locator('#drawer')).toBeVisible();
  await page.locator('#drawer [data-close]').first().tap();
  await expect(page.locator('#drawer')).toBeHidden();
  expect((await state(page)).y).toBe(y + 420);
  expect(errors).toEqual([]);
});
