// Takes the site's own pictures: sharing image, icons, and the still the phone shows on the
// plain page. Run it against a running site after changing the design:
//   npm run dev   (in one terminal)
//   node scripts/pictures.mjs http://localhost:4321/
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import sharp from 'sharp';

const url = process.argv[2] ?? 'http://localhost:4321/';
const only = process.argv[3]; // still | og | icons
const out = new URL('../public/', import.meta.url);
const file = (p) => new URL(p, out);
await mkdir(file('img/'), { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
async function open(width, height, theme, scale = 1) {
  const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale })).newPage();
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
  await page.goto(`${url}?debug`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.ready === '');
  return page;
}
const hide = (page, css) => page.addStyleTag({ content: css });

if (!only || only === 'still') {
  const page = await open(1440, 900, 'dark', 1.5);
  await page.evaluate(() => window.stage.go('screening', { instant: true }));
  await page.waitForTimeout(2600);
  await page.waitForFunction(() => window.sample && document.querySelector('[data-live][data-drawn]'));
  const cells = await page.evaluate(async () => {
    const { clientWidth: w, clientHeight: h } = document.querySelector('[data-finder]');
    const round = (v) => Math.round(v * 1000) / 1000;
    const list = [];
    for (const c of window.sample.inView().slice(0, 8)) {
      let v = null;
      for (let i = 0; i < 200 && !v; i++) {
        v = await window.sample.read(c.index);
        if (!v) await new Promise((r) => setTimeout(r, 25));
      }
      list.push({ x: round(c.x / w), y: round(c.y / h), r: round(c.r / w), name: v.name, p: round(v.p) });
    }
    return list;
  });
  await writeFile(file('img/still.json'), JSON.stringify(cells));
  await hide(page, '.blur,.corner,.boxes{display:none!important}.finder{border-radius:0!important}');
  await sharp(await page.locator('[data-live]').screenshot()).webp({ quality: 82 }).toFile(file('img/still.webp').pathname.slice(1));
  await page.context().close();
}

if (!only || only === 'og') {
  const page = await open(1200, 630, 'dark', 1);
  await hide(page, '.bar,.dock,.ruler,.low{display:none!important}.start{align-content:center!important;padding-block:0!important}.headline{font-size:112px!important}');
  await page.waitForTimeout(2200);
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.textContent = 'Abin Mohammed Nizam, AI engineer';
    p.style.cssText = 'font:640 34px/1.2 var(--text);margin-top:34px';
    document.querySelector('.start .top').append(p);
  });
  await page.waitForTimeout(400);
  await sharp(await page.screenshot()).png({ palette: true, quality: 90 }).toFile(file('og.png').pathname.slice(1));
  await page.context().close();
}

if (!only || only === 'icons') {
  const svg = file('favicon.svg').pathname.slice(1);
  const on = (size, inset) =>
    sharp({ create: { width: size, height: size, channels: 4, background: '#06070f' } }).composite([{ input: svg, density: 72 * (size / 64) * inset, gravity: 'centre' }]);
  await on(180, 0.74).png().toFile(file('icon-180.png').pathname.slice(1));
  await on(192, 0.7).png().toFile(file('icon-192.png').pathname.slice(1));
  await on(512, 0.62).png().toFile(file('icon-512.png').pathname.slice(1));
  // An .ico can simply wrap a PNG
  const png = await sharp(svg, { density: 144 }).resize(32, 32).png().toBuffer();
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(1, 4);
  head.writeUInt8(32, 6);
  head.writeUInt8(32, 7);
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  await writeFile(file('favicon.ico'), Buffer.concat([head, png]));
}
await browser.close();
