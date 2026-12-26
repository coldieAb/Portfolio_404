// Checks the image-restoration demo against PyTorch. Run with: node tests/restore-parity.mjs
//
//   1. degrade.ts gives the same degraded image as ml/restore/data.py
//   2. net.ts gives the same restored image as the PyTorch model with the same int8 weights
//   3. working in strips gives exactly the same numbers as the whole image at once
//
// The expected numbers in tests/fixtures/restore are written by `python ml/restore/train.py export`.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Node can read TypeScript by itself, but versions before 22.18 want to be asked.
if (!process.features.typescript) {
  const again = spawnSync(process.execPath, ['--experimental-strip-types', fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  process.exit(again.status ?? 1);
}

const { bicubic, degrade, psnr, SCALE, squaredError } = await import('../src/demos/restore/degrade.ts');
const { RestoreNet, restore } = await import('../src/demos/restore/net.ts');

/** Largest allowed difference for any pixel, where 1 is the step from black to white. */
const DEGRADE_TOLERANCE = 1e-6;
const NETWORK_TOLERANCE = 2e-5;

const read = (path) => readFileSync(new URL(path, import.meta.url));
const bytes = (path) => new Uint8Array(read(path)).buffer;
const floats = (path) => new Float32Array(bytes(path));

let failed = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${detail}`);
  if (!ok) failed++;
}
function largestDifference(a, b) {
  if (a.length !== b.length) return Infinity;
  let most = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (!(d <= most)) most = Number.isNaN(d) ? Infinity : d;
  }
  return most;
}

const manifest = JSON.parse(read('../public/models/restore.json'));
const file = bytes('../public/models/restore.bin');
const net = new RestoreNet(manifest, file);
const [cw, ch] = manifest.small;

check('weights file', file.byteLength === manifest.bytes && file.byteLength <= 150 * 1024, `${file.byteLength} bytes, at most ${150 * 1024}`);
check('parameters', net.params === manifest.params, `${net.params}`);
check('multiply-adds', net.macs(cw, ch) === manifest.macs && manifest.macs <= 400e6, `${(net.macs(cw, ch) / 1e6).toFixed(1)} M per chart, at most 400 M`);

for (const { name, w, h, damage } of JSON.parse(read('./fixtures/restore/cases.json'))) {
  const folder = './fixtures/restore/';
  const sharp = Float32Array.from(new Uint8Array(bytes(`${folder}${name}.sharp.u8`)), (v) => v / 255);
  const small = floats(`${folder}${name}.small.f32`);
  const expected = floats(`${folder}${name}.restored.f32`);
  const [sw, sh] = [w / SCALE, h / SCALE];

  const d1 = largestDifference(degrade(sharp, w, h, damage), small);
  check(`${name}: degraded image vs Python`, d1 <= DEGRADE_TOLERANCE, `largest difference ${d1.toExponential(1)}, allowed ${DEGRADE_TOLERANCE}`);

  const whole = restore(net, small, sw, sh);
  const d2 = largestDifference(whole, expected);
  check(`${name}: network vs PyTorch`, d2 <= NETWORK_TOLERANCE, `largest difference ${d2.toExponential(1)}, allowed ${NETWORK_TOLERANCE}`);

  for (const step of [1, 4, 7]) {
    const out = new Float32Array(w * h);
    let next = 0;
    let strips = 0;
    let inOrder = true;
    for (const rows of net.restoreRows(small, sw, sh, step)) {
      if (!rows) continue;
      inOrder &&= rows.y0 === next && rows.data.length === (rows.y1 - rows.y0) * w;
      out.set(rows.data, rows.y0 * w);
      next = rows.y1;
      strips++;
    }
    const d3 = largestDifference(out, whole);
    check(`${name}: strips of ${step} vs whole image`, inOrder && next === h && d3 === 0, `${strips} strips, largest difference ${d3}`);
  }

  const before = psnr(squaredError(bicubic(small, sw, sh), sharp), w * h);
  const after = psnr(squaredError(whole, sharp), w * h);
  check(`${name}: better than bicubic`, after > before + 2, `${before.toFixed(2)} dB -> ${after.toFixed(2)} dB`);
}

console.log(failed ? `${failed} checks failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
