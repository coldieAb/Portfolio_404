// How smooth is it? Scrolls the whole tour like a person would and times every frame.
//   npm run build && npm run preview -- --port 4330
//   node tests/perf.mjs http://localhost:4330/ [desktop|phone|big] [slowdown] [cold]
// Chrome compiles its own drawing code the first time it is ever used and keeps it, so a
// brand-new browser profile stutters on any page. The profile here is kept between runs:
// the first run on a machine is the warm-up. Pass "cold" to start from an empty one.
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:4330/';
const kind = process.argv[3] ?? 'desktop';
const slow = Number(process.argv[4] ?? 1);
const SIZES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25 },
  big: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

const profile = join(tmpdir(), 'portfolio-perf-profile');
if (process.argv[5] === 'cold') rmSync(profile, { recursive: true, force: true });
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chrome',
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  ...SIZES[kind],
  serviceWorkers: 'block',
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
if (slow > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });

await page.addInitScript(() => {
  window.vitals = { lcp: 0, cls: 0, tasks: [] };
  new PerformanceObserver((l) => (window.vitals.lcp = l.getEntries().at(-1).startTime)).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (window.vitals.cls += e.value))).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.vitals.tasks.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true });
});
let bytes = 0;
cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength));
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await page.goto(`${url}?debug`, { waitUntil: 'load' });
await page.waitForFunction(() => document.documentElement.dataset.ready === '', null, { timeout: 30000 });
const start = await page.evaluate(() => ({ ready: Math.round(performance.now()), paint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0) }));
await page.waitForTimeout(2500);
const firstLoad = bytes;

await page.evaluate(() => {
  const frames = (window.frames_ = []);
  const slow = (window.slow_ = []);
  let last = performance.now();
  const tick = (t) => {
    frames.push([t - last, location.hash.slice(1) || 'start', window.scrollY]);
    if (t - last > 60) slow.push(`${Math.round(t - last)} ms at ${Math.round(t)} in ${location.hash || '#start'}`);
    last = t;
    window.raf_ = requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const { width, height } = SIZES[kind].viewport;
await page.mouse.move(width / 2, height / 2);
const end = Date.now() + 42000;
while (Date.now() < end) {
  if (kind === 'phone') await page.evaluate(() => window.scrollBy(0, 34));
  else await page.mouse.wheel(0, 110);
  await page.waitForTimeout(kind === 'phone' ? 8 : 36);
  if (await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 3)) break;
}
const r = await page.evaluate(() => {
  cancelAnimationFrame(window.raf_);
  return { slow: window.slow_, quality: window.dust?.renderer.quality, frames: window.frames_, vitals: window.vitals, heap: Math.round(performance.memory.usedJSHeapSize / 1e6), at: scrollY / (document.documentElement.scrollHeight - innerHeight) };
});
const stats = (list) => {
  const d = list.map((f) => f[0]).sort((a, b) => a - b);
  const q = (p) => d[Math.min(d.length - 1, Math.floor(d.length * p))]?.toFixed(1);
  const over = (ms) => `${((d.filter((x) => x > ms).length / d.length) * 100).toFixed(1)}%`;
  return { frames: d.length, median: q(0.5), p95: q(0.95), p99: q(0.99), worst: q(1), 'over 17 ms': over(17.4), 'over 34 ms': over(34) };
};
const rows = { 'whole tour': stats(r.frames) };
for (const id of new Set(r.frames.map((f) => f[1]))) rows[id] = stats(r.frames.filter((f) => f[1] === id));
console.log(`${kind}, processor slowed ${slow}×, tour covered ${(r.at * 100).toFixed(0)}%`);
console.table(rows);
console.log({ firstPaint: start.paint, largestPaint: Math.round(r.vitals.lcp), ready: start.ready, layoutShift: +r.vitals.cls.toFixed(4), firstLoadKB: Math.round(firstLoad / 1024), totalKB: Math.round(bytes / 1024), heapMB: r.heap, dustDetail: r.quality });
console.log('frames over 60 ms:', r.slow.join(' | ') || 'none');
console.log('long tasks (start, ms):', r.vitals.tasks.map((t) => t.join(' ')).join(' | ') || 'none');
await context.close();
