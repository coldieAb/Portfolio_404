import { expect, type Page } from '@playwright/test';

export const REGIONS = ['path', 'toolkit', 'screening', 'law', 'landslides', 'restoration', 'why', 'contact'];

/** Opens the page and fails the test if anything on it throws. */
export async function open(page: Page, path = './') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text()) && errors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await page.goto(path);
  await expect(page.locator('html')).toHaveAttribute('data-ready', '', { timeout: 20_000 });
  return errors;
}

/** Waits until the camera has landed on a region. */
export async function landed(page: Page, id: string) {
  await expect
    .poll(
      () =>
        page.evaluate((i) => {
          const el = document.getElementById(i)!;
          const b = el.getBoundingClientRect();
          return el.dataset.on === '' && Math.abs(b.left) < 2 && Math.abs(b.width - innerWidth) < 24 && b.top < 2 && b.bottom > innerHeight * 0.6;
        }, id),
      { timeout: 9000 },
    )
    .toBe(true);
}
