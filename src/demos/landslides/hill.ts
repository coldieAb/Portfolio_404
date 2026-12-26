// The hill is made on a worker thread, so the camera can fly in smoothly while it is built.
import { landform, type Land } from './landform';
import { critical, type Critical } from './science';

export interface Hill {
  land: Land;
  crit: Critical;
}

export function build(): Hill {
  const land = landform();
  return { land, crit: critical(land.slope, land.damp) };
}

export const makeHill = () =>
  new Promise<Hill>((done) => {
    // Without a worker the page pauses for a moment, but the hill is the same
    const here = () => done(build());
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<Hill>) => (w.terminate(), done(e.data));
      w.onerror = () => (w.terminate(), here());
    } catch {
      here();
    }
  });
