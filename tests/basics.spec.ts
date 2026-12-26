// The essentials, run in every browser.
import { expect, test } from '@playwright/test';
import { landed, open, REGIONS } from './helpers';

test('opens on the headline, with the CV one click away', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1')).toHaveAccessibleName('I build AI that looks closely.');
  const cv = await page.request.get((await page.locator('.start a[download]').getAttribute('href'))!);
  expect(cv.headers()['content-type']).toContain('pdf');
  expect(errors).toEqual([]);
});

test('the top has four links, and the marker stays on through a whole group', async ({ page }) => {
  const errors = await open(page);
  const links = page.locator('.tour a');
  const current = page.locator('.tour a[aria-current]');
  await expect(links).toHaveText(['About', 'Experience', 'Projects', 'Contact']);
  await expect(current).toHaveText(['About']);
  for (const [name, to] of [['Contact', 'contact'], ['Experience', 'path'], ['Projects', 'screening'], ['About', 'start']]) {
    await links.getByText(name, { exact: true }).click();
    await landed(page, to);
    await expect(current).toHaveText([name]);
  }
  for (const [id, name] of [['restoration', 'Projects'], ['toolkit', 'Experience']]) {
    await page.evaluate((i) => void (location.hash = i), id);
    await landed(page, id);
    await expect(current).toHaveText([name]);
  }
  expect(errors).toEqual([]);
});

test('every section has its own address, and the page flies there', async ({ page }) => {
  const errors = await open(page);
  for (const id of REGIONS) {
    await page.evaluate((i) => void (location.hash = i), id);
    await landed(page, id);
    await expect(page.locator(`#${id} h2`).first()).toBeVisible();
    expect(new URL(page.url()).hash).toBe(`#${id}`);
  }
  expect(errors).toEqual([]);
});

test('a link to one section opens there', async ({ page }) => {
  await open(page, './#law');
  await landed(page, 'law');
});

test('works as a plain page when motion is reduced', async ({ browser }) => {
  const page = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  const errors = await open(page);
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'plain');
  for (const id of REGIONS) {
    await page.evaluate((i) => document.getElementById(i)!.scrollIntoView(), id);
    await expect(page.locator(`#${id} h2`).first()).toBeInViewport();
  }
  expect(errors).toEqual([]);
});

test('reads without JavaScript', async ({ browser }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await page.goto('./');
  await expect(page.locator('h1')).toBeVisible();
  for (const id of REGIONS) await expect(page.locator(`#${id} h2`).first()).toBeVisible();
  await expect(page.getByText('ROC-AUC 0.78, measured in a way')).toBeVisible();
});

test('opens without a connection after one visit', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'offline mode in the other test browsers bypasses service workers');
  const context = await browser.newContext({ serviceWorkers: 'allow', baseURL });
  const page = await context.newPage();
  await open(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  const errors = await open(page, './#law');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', '');
  await landed(page, 'law');
  await expect(page.locator('[data-text]')).toContainText('No person', { timeout: 9000 });
  expect(errors).toEqual([]);
  await context.close();
});
