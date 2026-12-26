import { build } from './hill';

const hill = build();
const { land, crit } = hill;
const own = [land.h, land.gx, land.gz, land.wet, land.slope, land.damp, land.sky, crit.order, crit.at].map((a) => a.buffer);
(self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(hill, own);
