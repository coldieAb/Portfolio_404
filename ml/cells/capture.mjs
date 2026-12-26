// Captures labelled patches from the site's own renderer into ml/data/cells.
//   node ml/cells/capture.mjs check          the batched capture against SlideRenderer.readPatch
//   node ml/cells/capture.mjs sheet out.png  a contact sheet to look at
//   node ml/cells/capture.mjs train|val|test|natural-test|new-shapes
// Needs the dev server (LAB_URL, default http://localhost:4321/lab) and Chrome.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

// Seeds never overlap between splits. 20 is the slide the site itself shows, so nothing trains on it.
const SPLITS = {
  train: { from: 1000, slides: 420, views: 40, mode: 'rare', extras: 2 },
  val: { from: 5000, slides: 60, views: 40, mode: 'rare', extras: 2 },
  test: { from: 6000, slides: 90, views: 40, mode: 'rare', extras: 2 },
  'natural-test': { from: 8000, slides: 90, views: 24, mode: 'natural', extras: 3 },
  // Cell shapes the site never draws: is it reading cells, or has it learnt the site's sixteen shapes by heart?
  'new-shapes': { from: 10000, slides: 40, views: 40, mode: 'rare', extras: 2, reshape: true },
};

const what = process.argv[2] ?? 'train';
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page:', e.message));
  // Someone else saving a file must not reload the page half-way through
  await page.routeWebSocket(/.*/, () => {});
  await page.goto((process.env.LAB_URL ?? 'http://localhost:4321/lab') + (what === 'sheet' ? '?sheet' : ''));
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90000 });

  if (what === 'check') {
    console.log('batch against readPatch', await page.evaluate(() => window.lab.check(24)));
    console.log('does the stain gain change the patch?', await page.evaluate(() => window.lab.gainMatters()));
  } else if (what === 'sheet') {
    await page.locator('#sheet').screenshot({ path: process.argv[3] ?? 'sheet.png' });
  } else {
    const s = SPLITS[what];
    const dir = new URL('../data/cells/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    const parts = { patches: [], labels: [], meta: [] };
    const t0 = Date.now();
    for (let i = 0; i < s.slides; i++) {
      if (s.reshape) await page.evaluate((n) => window.lab.reshape(n), 31 + i * 131);
      const got = await page.evaluate(([seed, views, mode, extras]) => window.lab.run(seed, views, mode, extras), [s.from + i, s.views, s.mode, s.extras]);
      for (const k in parts) parts[k].push(Buffer.from(got[k], 'base64'));
      if (i % 50 === 49) console.log(`${i + 1} slides, ${Math.round((Date.now() - t0) / 1000)} s`);
    }
    const labels = Buffer.concat(parts.labels);
    writeFileSync(new URL(`${what}.patches.u8`, dir), Buffer.concat(parts.patches));
    writeFileSync(new URL(`${what}.labels.u8`, dir), labels);
    writeFileSync(new URL(`${what}.meta.f32`, dir), Buffer.concat(parts.meta));
    const counts = [0, 0, 0, 0, 0];
    for (const l of labels) counts[l]++;
    console.log(what, labels.length, 'patches; per kind', counts.join(' '));
  }
} finally {
  await browser.close();
}
