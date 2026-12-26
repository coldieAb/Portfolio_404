// Compiles resume/resume.tex into public/cv/Abin-Mohammed-Nizam-CV.pdf with Tectonic.
//
//   node scripts/build-cv.mjs                 phone number left out (default for a public site)
//   node scripts/build-cv.mjs --with-phone    phone number kept
//
// Needs Tectonic: https://tectonic-typesetting.github.io
// Set TECTONIC=/path/to/tectonic if it is not on your PATH.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const withPhone = process.argv.includes('--with-phone');
const tectonic = process.env.TECTONIC ?? 'tectonic';

let tex = readFileSync(join(root, 'resume', 'resume.tex'), 'utf8');

if (!withPhone) {
  const before = tex;
  tex = tex.replace(/\\small \+\d[\d ]+\$\|\$\s*\n\s*/, '\\small ');
  if (tex === before) throw new Error('Could not find the phone number line in resume.tex');
}

// The template sets two pdfTeX-only switches. Tectonic runs XeTeX, which writes
// searchable text anyway, so these stand-ins let the source compile unchanged.
const shim = [
  '\\newcount\\pdfgentounicode',
  '\\def\\pdfglyphtounicode#1#2{}',
].join('\n');

const work = mkdtempSync(join(tmpdir(), 'cv-'));
writeFileSync(join(work, 'cv.tex'), `${shim}\n${tex}`);
execFileSync(tectonic, ['-X', 'compile', 'cv.tex', '--outdir', '.'], { cwd: work, stdio: 'inherit' });

const outDir = join(root, 'public', 'cv');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'Abin-Mohammed-Nizam-CV.pdf');
copyFileSync(join(work, 'cv.pdf'), out);
console.log(`Wrote ${out} (${withPhone ? 'with' : 'without'} phone number)`);
