// The picture the phone shows on the plain page, and what the network said about it.
// Both files are made by scripts/pictures.mjs from the live sample.
import { base } from '../../ui/base';
import { gaussian, laplacian } from './sharpness';

interface Cell {
  x: number;
  y: number;
  r: number;
  name: string;
  p: number;
}

export async function still() {
  try {
    const cells: Cell[] = await (await fetch(`${base}img/still.json`)).json();
    const img = new Image();
    img.src = `${base}img/still.webp`;
    await img.decode();
    const w = 150;
    const h = Math.round((w * img.height) / img.width);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const grey = new Float32Array(w * h);
    for (let i = 0; i < grey.length; i++) grey[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
    const best = laplacian(grey, w, h);
    return { cells, sharpness: (blur: number, shownAt: number) => 100 * Math.sqrt(laplacian(gaussian(grey, w, h, (blur * w) / shownAt), w, h) / best) };
  } catch {
    return null;
  }
}
