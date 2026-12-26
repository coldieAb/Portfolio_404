// What each section does, on a desktop screen.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { landed, open, REGIONS } from './helpers';

test('scrolling alone visits every section in order and ends on the view of everything', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await open(page);
  await page.evaluate(() => {
    const w = window as never as { stage: { on(n: string, f: (id: string) => void): void }; seen: string[] };
    w.seen = [];
  });
  await page.mouse.move(720, 450);
  const seen: string[] = [];
  for (let i = 0; i < 170; i++) {
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(90);
    const id = await page.evaluate(() => (scrollY + innerHeight >= document.documentElement.scrollHeight - 4 ? 'end' : location.hash.slice(1) || 'start'));
    if (seen.at(-1) !== id) seen.push(id);
    if (id === 'end') break;
  }
  expect(seen.filter((s) => REGIONS.includes(s))).toEqual(REGIONS);
  expect(seen.at(-1)).toBe('end');
  expect(errors).toEqual([]);
});

test('turning the wheel steadily never gets stuck, even over the article card', async ({ page }) => {
  await open(page);
  for (const x of [720, 1060]) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.mouse.move(x, 420);
    let last = -1;
    let still = 0;
    for (let i = 0; i < 260; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(24);
      const [y, inner, end] = await page.evaluate(() => [scrollY, document.querySelector('[data-text]')!.scrollTop, document.documentElement.scrollHeight - innerHeight]);
      if (y >= end - 3) break;
      still = y + inner === last ? still + 1 : 0;
      last = y + inner;
      expect(still, `stuck at ${y} of ${end} with the pointer at ${x}`).toBeLessThan(25);
    }
    expect(await page.evaluate(() => scrollY + innerHeight - document.documentElement.scrollHeight)).toBeGreaterThan(-4);
  }
});

test('arrow keys tour the page, and focus brings its section along', async ({ page }) => {
  await open(page, './#screening');
  await landed(page, 'screening');
  await page.keyboard.press('ArrowRight');
  await landed(page, 'law');
  await page.keyboard.press('ArrowLeft');
  await landed(page, 'screening');
});

test('the console opens from the keyboard and runs commands', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Control+k');
  const box = page.locator('#console');
  await expect(box).toBeVisible();
  await page.keyboard.type('ask is school free for children?');
  await page.keyboard.press('Enter');
  await expect(box.locator('.log')).toContainText('Article 21A');
  await page.keyboard.type('open toolkit');
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
  await landed(page, 'toolkit');
});

test('case studies open in a drawer, page through, and give focus back', async ({ page }) => {
  await open(page, './#screening');
  await landed(page, 'screening');
  const tile = page.locator('.tile button').first();
  await tile.focus();
  await page.keyboard.press('Enter');
  const drawer = page.locator('#drawer');
  await expect(drawer).toBeVisible();
  const first = await drawer.locator('h2').textContent();
  await drawer.getByRole('button', { name: 'Next' }).click();
  await expect(drawer.locator('h2')).not.toHaveText(first!);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(page.locator('.tile button:focus')).toHaveCount(1);
});

test('each number on the dial brings up a quality, and leads to the proof', async ({ page }) => {
  const errors = await open(page, './#why');
  await landed(page, 'why');
  const heads = page.locator('#why h3 button');
  const names = page.locator('#why .names li:not([data-blank]) span');
  await expect(heads).toHaveCount(4);
  await expect(page.locator('#why-0-text')).toBeVisible();
  await expect(page.locator('#why-2-text')).toBeHidden();

  // From the list, with the keyboard
  await heads.nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#why-2-text')).toBeVisible();
  await expect(page.locator('#why-0-text')).toBeHidden();
  await expect(names).toHaveText(['Doctors', 'Clinicians', 'Health workers', 'ASHA workers', 'The build']);

  // By clicking a number
  await page.locator('#why [data-dial="3"]').click();
  await expect(heads.nth(3)).toHaveAttribute('aria-expanded', 'true');
  await expect(names).toHaveText(['Architecture', 'Models', 'Backend', 'Releases']);
  await page.waitForTimeout(1300);

  // By dragging the dial a quarter turn back, which brings the number before it round
  const box = (await page.locator('#why [data-scope]').boundingBox())!;
  const [cx, cy, r] = [box.x + box.width / 2, box.y + box.height / 2, box.width * 0.4];
  await page.mouse.move(cx, cy - r);
  await page.mouse.down();
  for (let a = 0; a <= 90; a += 6) await page.mouse.move(cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180));
  await page.mouse.up();
  await expect(heads.nth(2)).toHaveAttribute('aria-expanded', 'true');

  // The names stay inside the dial
  await expect(names).toHaveText(['Doctors', 'Clinicians', 'Health workers', 'ASHA workers', 'The build']);
  await page.waitForTimeout(1300);
  for (const li of await page.locator('#why .names li').all()) {
    const b = (await li.boundingBox())!;
    expect(Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy)).toBeLessThan(box.width / 2);
  }

  // The proof opens in place, and hands focus back
  const proof = page.locator('#why-2-text .proof');
  await proof.click();
  await expect(page.locator('#drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#drawer')).toBeHidden();
  await expect(proof).toBeFocused();

  await heads.nth(1).click();
  await page.locator('#why-1-text .proof').click();
  await landed(page, 'path');
  expect(errors).toEqual([]);
});

test('the dial works while the dust is slow to start', async ({ page }) => {
  // Reports the shaders as still compiling for a while, as a cold start does
  await page.addInitScript(() => {
    const real = WebGL2RenderingContext.prototype.getProgramParameter;
    WebGL2RenderingContext.prototype.getProgramParameter = function (program, name) {
      return name === 0x91b1 && performance.now() < 2500 ? false : real.call(this, program, name);
    };
  });
  const errors = await open(page, './#why');
  await landed(page, 'why');
  await expect(page.locator('#slide')).toHaveAttribute('data-drawn', /.*/);
  await page.locator('#why-3').click();
  await expect(page.locator('#why .names li:not([data-blank]) span')).toHaveText(['Architecture', 'Models', 'Backend', 'Releases']);
  expect(errors).toEqual([]);
});

const shape = (page: Page) => page.locator('#slide');

test('pointing at a project gathers the dust into its picture, and leaving lets it go', async ({ page }) => {
  const errors = await open(page);
  for (const id of ['screening', 'law', 'landslides', 'restoration']) {
    await page.locator(`.quick a[data-form="${id}"]`).hover();
    await expect(shape(page)).toHaveAttribute('data-shape', id);
    await expect(page.locator('.quick a[data-lit]')).toHaveAttribute('data-form', id);
  }
  await page.mouse.move(700, 420);
  await expect(shape(page)).toHaveAttribute('data-shape', '');
  await expect(page.locator('.quick a[data-lit]')).toHaveCount(0);

  // With the keyboard as well
  await page.locator('.quick a').nth(1).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(shape(page)).toHaveAttribute('data-shape', 'screening');
  expect(errors).toEqual([]);
});

test('left alone, the first screen shows the projects by itself, and stops when the mouse moves', async ({ page }) => {
  await open(page);
  await expect(shape(page)).toHaveAttribute('data-shape', 'screening', { timeout: 9000 });
  await expect(shape(page)).toHaveAttribute('data-shape', 'law', { timeout: 9000 });
  await page.mouse.move(700, 420);
  await expect(shape(page)).toHaveAttribute('data-shape', '', { timeout: 1500 });
  // Resting on a project keeps that one
  await page.locator('.quick a[data-form="restoration"]').hover();
  await expect(shape(page)).toHaveAttribute('data-shape', 'restoration');
  await page.waitForTimeout(6500);
  await expect(shape(page)).toHaveAttribute('data-shape', 'restoration');
});

test('the page works when the dust cannot start', async ({ page }) => {
  await page.route(/shapes\.worker/, (r) => r.abort());
  await page.goto('./#law');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '', { timeout: 20_000 });
  await landed(page, 'law');
  await page.keyboard.press('ArrowRight');
  await landed(page, 'landslides');
});

test('opens dark, and remembers when someone prefers light', async ({ page }) => {
  await open(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('dragging the phone looks at another part of the sample', async ({ page }) => {
  const errors = await open(page, './?debug#screening');
  await landed(page, 'screening');
  await expect(page.locator('[data-live]')).toHaveAttribute('data-drawn', '', { timeout: 9000 });
  const inView = () => page.evaluate(() => (window as never as { sample: { inView(): { index: number }[] } }).sample.inView().map((c) => c.index));
  const before = await inView();
  expect(before.length).toBeGreaterThan(3);
  const b = (await page.locator('[data-finder]').boundingBox())!;
  await page.mouse.move(b.x + 100, b.y + 100);
  await page.mouse.down();
  await page.mouse.move(b.x - 260, b.y + 160, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  const after = await inView();
  expect(after.length).toBeGreaterThan(0);
  expect(after.filter((i) => before.includes(i)).length).toBeLessThan(before.length / 2);
  expect(errors).toEqual([]);
});

test('on the plain page the phone shows a still of the sample', async ({ page }) => {
  await open(page, './?view=plain');
  await page.locator('[data-finder]').scrollIntoViewIfNeeded();
  const src = await page.locator('.fallback').evaluate((el) => getComputedStyle(el).backgroundImage.slice(5, -2));
  expect((await page.request.get(src)).headers()['content-type']).toContain('image');
});

test('the phone refuses a blurred picture, reads a sharp one, saves it and syncs it', async ({ page }) => {
  await open(page, './#screening');
  await landed(page, 'screening');
  await page.waitForTimeout(1500);
  const act = page.locator('[data-act]');
  const say = page.locator('[data-say]');
  const focus = page.locator('[data-focus]');
  await focus.fill('8');
  await act.click();
  await expect(say).toContainText('Too blurred');
  // Sweep the focus until the picture is sharp, as a person would
  for (let v = 20; v <= 84; v += 4) {
    await focus.fill(String(v));
    await act.click();
    await expect(act).toBeEnabled();
    if (await expect(act).toHaveText('Save it', { timeout: 500 }).then(() => true, () => false)) break;
  }
  await expect(act).toHaveText('Save it');
  await expect(page.locator('.boxes span').first()).toHaveText(/^\w+ [01]\.\d\d$/);
  await act.click();
  await expect(say).toContainText('Saved on this phone');
  await act.click();
  await expect(say).toContainText('synced', { timeout: 8000 });
});

test('Law Genie quotes an article, and says so when it has no answer', async ({ page }) => {
  await open(page, './#law');
  await landed(page, 'law');
  await page.locator('#law-q').fill('Can a child work in a factory?');
  await page.locator('#law form button[type=submit]').click();
  await expect(page.locator('#law .num')).toHaveText('24');
  await expect(page.locator('[data-source]')).toHaveAttribute('href', /^https:.*#page=\d+$/);
  await page.locator('#law-q').fill('What is the best pizza in Kollam?');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-title]')).toContainText('can’t answer');
});

test('the restoration network improves the picture', async ({ page }) => {
  await open(page, './#restoration');
  await expect(page.locator('[data-out]')).toContainText(/closer to the original/, { timeout: 25_000 });
});

test('the hillside gets less stable as the soil gets wetter', async ({ page }) => {
  await open(page, './#landslides');
  await landed(page, 'landslides');
  const share = async (v: number) => {
    await page.locator('#moisture').fill(String(v));
    await page.waitForTimeout(900);
    return Number((await page.locator('[data-line]').textContent())!.match(/([\d.]+)% of this hillside/)![1]);
  };
  const dry = await share(5);
  const wet = await share(100);
  expect(dry).toBeLessThan(3);
  expect(wet).toBeGreaterThan(dry + 8);
});

/** Drags the mouse along the first line of an element, then on to the last paragraph on screen in its section. Returns what got selected. */
async function dragOver(page: Page, selector: string, onward = false) {
  const at = await page.evaluate((s) => {
    const line = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const b = range.getClientRects()[0];
      return b && b.width > 40 && b.top > 80 && b.bottom < innerHeight - 90 ? { x: b.left + 3, y: b.top + b.height / 2, w: Math.min(b.width - 6, 240) } : null;
    };
    const el = document.querySelector(s)!;
    return { from: line(el), to: [...el.closest('.region')!.querySelectorAll('p')].map(line).filter((b) => b !== null).at(-1) };
  }, selector);
  expect(at.from, `${selector} is on screen`).not.toBeNull();
  await page.mouse.move(at.from!.x, at.from!.y);
  await page.mouse.down();
  await page.mouse.move(at.from!.x + at.from!.w, at.from!.y, { steps: 6 });
  if (onward && at.to) await page.mouse.move(at.to.x + at.to.w, at.to.y, { steps: 6 });
  const text = await page.evaluate(() => getSelection()!.toString());
  await page.mouse.up();
  return text;
}

for (const view of ['slide', 'plain']) {
  test(`text outside the contact section cannot be selected, ${view}`, async ({ page }) => {
    const errors = await open(page, `./?view=${view}`);
    expect(await dragOver(page, '.start h1', true)).toBe('');
    for (const id of REGIONS.filter((r) => r !== 'contact')) {
      if (view === 'plain') await page.evaluate((i) => document.getElementById(i)!.scrollIntoView({ behavior: 'instant' }), id);
      else {
        await page.evaluate((i) => void (location.hash = i), id);
        await landed(page, id);
      }
      expect(await dragOver(page, `#${id} h2`, true), id).toBe('');
    }
    expect(errors).toEqual([]);
  });

  test(`the contact text and typing boxes can be selected, ${view}`, async ({ page }) => {
    const errors = await open(page, `./?view=${view}#contact`);
    if (view === 'slide') await landed(page, 'contact');
    else await page.evaluate(() => document.getElementById('contact')!.scrollIntoView({ behavior: 'instant' }));
    await page.waitForTimeout(1200); // the entrance has to finish, or the text moves under the mouse
    await page.evaluate(() => {
      const w = window as never as { opened: boolean[] };
      w.opened = [];
      document.addEventListener('click', (e) => (e.target as Element).closest('.address') && (w.opened.push(!e.defaultPrevented), e.preventDefault()));
    });
    const opened = () => page.evaluate(() => (window as never as { opened: boolean[] }).opened.splice(0));
    const picked = await dragOver(page, '.address');
    expect(picked.length).toBeGreaterThan(8);
    expect(await page.locator('.address').textContent()).toContain(picked.trim());
    expect(await opened(), 'selecting the address must not open the mail app').not.toContain(true);
    expect((await dragOver(page, '#contact h2')).length).toBeGreaterThan(2);
    await page.locator('.address').click();
    expect(await opened(), 'a plain click still opens the mail app').toEqual([true]);

    const name = page.locator('#contact [name="name"]');
    await name.click();
    await page.keyboard.type('water');
    await name.dblclick();
    expect(await name.evaluate((i: HTMLInputElement) => i.value.slice(i.selectionStart!, i.selectionEnd!))).toBe('water');
    expect(await name.evaluate((i) => getComputedStyle(i).caretColor)).not.toBe('rgba(0, 0, 0, 0)');
    expect(errors).toEqual([]);
  });
}

test('in a short window the corner map steps aside instead of covering buttons', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await open(page);
  const map = page.locator('.minimap');
  await expect(map).toBeHidden();
  await page.locator('.region[data-region="start"] a', { hasText: 'See the work' }).click();
  await landed(page, 'screening');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(map).toBeVisible();
});

test('the toolkit filters, and contact prepares a message', async ({ page }) => {
  await open(page, './#toolkit');
  await landed(page, 'toolkit');
  await page.getByRole('button', { name: 'Law Genie', exact: true }).last().click();
  await expect(page.locator('[data-well]:not([data-off])')).toHaveCount(3);
  await page.evaluate(() => document.querySelector<HTMLAnchorElement>('.tour a[href="#contact"]')!.click());
  await landed(page, 'contact');
  await page.locator('#tab-time').click();
  await expect(page.locator('[data-when]')).toContainText(/\d\d:\d\d/);
  await expect(page.locator('[data-mail]')).toHaveAttribute('href', /^mailto:.*India%20time/);
});

for (const theme of ['light', 'dark'] as const)
  test(`no accessibility violations, ${theme}`, async ({ browser }) => {
    test.setTimeout(100_000);
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const problems: string[] = [];
    for (const id of ['start', ...REGIONS]) {
      await page.evaluate((i) => (location.hash = i), id);
      await page.waitForTimeout(3600);
      const r = await new AxeBuilder({ page }).include(`#${id}`).include('.bar').analyze();
      for (const v of r.violations) for (const n of v.nodes) problems.push(`${id}: ${v.id}: ${n.target} ${n.any[0]?.message ?? ''}`);
    }
    expect([...new Set(problems)]).toEqual([]);
  });
