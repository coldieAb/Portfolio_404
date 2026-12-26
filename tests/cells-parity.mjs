// Does the browser's classifier give the same answers as PyTorch? Run with: node tests/cells-parity.mjs
// (Node older than 22.18 also needs --experimental-strip-types.) The fixtures come from ml/cells/train.py export.
import { readFileSync } from 'node:fs';
import { buildClassifier } from '../src/ui/classifier.ts';

const TOLERANCE = 1e-5; // largest allowed difference in any probability

const file = (path) => readFileSync(new URL(path, import.meta.url));
const spec = JSON.parse(file('../public/models/cells.json'));
const bin = file('../public/models/cells.bin');
const patches = file('fixtures/cells/patches.u8');
const { labels, probabilities } = JSON.parse(file('fixtures/cells/expected.json'));

const model = buildClassifier(spec, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const size = spec.input[0] * spec.input[1] * spec.input[2];
if (!probabilities.length || patches.length !== probabilities.length * size) throw new Error('The fixtures do not match each other');

let worst = 0;
let right = 0;
const problems = [];
probabilities.forEach((expected, n) => {
  const got = model.run(patches.subarray(n * size, (n + 1) * size));
  const off = Math.max(...expected.map((p, i) => Math.abs(p - got.all[i])));
  const winner = spec.classes[expected.indexOf(Math.max(...expected))];
  worst = Math.max(worst, off);
  if (got.name === spec.classes[labels[n]]) right++;
  if (!(off <= TOLERANCE)) problems.push(`patch ${n}: a probability is off by ${off}`);
  if (got.name !== winner || got.p !== Math.max(...got.all)) problems.push(`patch ${n}: says ${got.name} ${got.p}, PyTorch says ${winner}`);
});

console.log(`${probabilities.length} patches, largest difference ${worst.toExponential(2)} (allowed ${TOLERANCE})`);
console.log(`${right} of ${labels.filter((l) => l !== null).length} labelled fixtures classified correctly (chosen to include mistakes)`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
