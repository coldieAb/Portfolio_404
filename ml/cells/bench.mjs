// The finished classifier in real Chrome: time per patch, and its answers on slides nothing has seen.
//   node ml/cells/bench.mjs       (needs the dev server and Chrome, like capture.mjs)
import { chromium } from '@playwright/test';

const url = process.env.LAB_URL ?? 'http://localhost:4321/lab';
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  await page.routeWebSocket(/.*/, () => {});
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90000 });
  const out = await page.evaluate(async () => {
    const { loadClassifier } = await import('/src/ui/classifier.ts');
    const t0 = performance.now();
    const model = await loadClassifier('/');
    const loaded = performance.now() - t0;
    const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    let right = 0;
    let all = 0;
    let first = 0;
    let ms = 0;
    const shown = [];
    for (let seed = 9000; seed < 9012; seed++) {
      const got = lab.run(seed, 20, 'natural', 3);
      const labels = bytes(got.labels);
      const patches = bytes(got.patches);
      for (let n = 0; n < labels.length; n++) {
        await new Promise((r) => setTimeout(r, 4)); // spaced out, as on the site
        const v = model.run(patches.subarray(n * 4096, (n + 1) * 4096));
        first ||= v.ms;
        ms = v.ms;
        right += v.name === ['superficial', 'intermediate', 'parabasal', 'atypical', 'neutrophil'][labels[n]];
        if (all++ % 40 === 0) shown.push(`${v.name} ${v.p.toFixed(2)}`);
      }
    }
    // The same work in one long run, clock read twice
    const patch = new Uint8Array(4096).map((_, i) => (i * 37) % 160);
    const t1 = performance.now();
    for (let i = 0; i < 2000; i++) model.run(patch);
    return {
      params: model.params, accuracy: model.accuracy, 'load and warm-up, ms': Math.round(loaded),
      'ms at warm-up': first.toFixed(3), 'ms shown after use': ms.toFixed(3), 'ms over 2000 in a row': ((performance.now() - t1) / 2000).toFixed(3),
      'right on new slides': `${right} of ${all}`, shown: shown.join(', '),
    };
  });
  console.log(out);
} finally {
  await browser.close();
}
