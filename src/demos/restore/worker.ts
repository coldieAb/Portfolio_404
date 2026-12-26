// Runs the demo off the main thread, so the page stays smooth: ruin the chart, restore it, report how well it went.

import { bicubic, degrade, psnr, SCALE, squaredError, type Damage } from './degrade.ts';
import { RestoreNet, type Manifest } from './net.ts';

export interface InitRequest {
  type: 'init';
  /** Address of restore.json. The weights are expected next to it as restore.bin. */
  url: string;
}

export interface RunRequest extends Damage {
  type: 'run';
  id: number;
  /** w x h, white paper = 1, ink = 0. w and h must be multiples of 12. */
  sharp: Float32Array;
  w: number;
  h: number;
}

export type Request = InitRequest | RunRequest;

export type Reply =
  | { type: 'ready'; params: number }
  | { type: 'degraded'; id: number; data: Float32Array; w: number; h: number }
  | { type: 'rows'; id: number; y0: number; y1: number; data: Float32Array }
  | {
      type: 'done';
      id: number;
      /** Time spent in the network only. */
      ms: number;
      macs: number;
      params: number;
      psnrBefore: number;
      psnrAfter: number;
    };

// Only the two things a worker needs from its global scope, so the project can keep the ordinary DOM types.
const page = self as unknown as {
  postMessage(message: Reply, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<Request>) => void) | null;
};

let net: Promise<RestoreNet> | undefined;
/** The newest run that has not started yet. A run that is still going stops as soon as it sees one here. */
let next: RunRequest | undefined;
let busy = false;

page.onmessage = ({ data: message }) => {
  if (message.type === 'init') {
    net = load(message.url);
    net.then(({ params }) => page.postMessage({ type: 'ready', params }), report);
  } else {
    next = message;
    if (!busy) work().catch(report);
  }
};

/** A rejected promise would pass unnoticed. Throwing it again makes it arrive at `worker.onerror`. */
function report(error: unknown) {
  setTimeout(() => {
    throw error;
  });
}

async function load(url: string): Promise<RestoreNet> {
  const json = new URL(url.replace(/\.bin(?=$|\?)/, '.json'), self.location.href);
  const bin = new URL(json.href.replace(/\.json(?=$|\?)/, '.bin'));
  const [manifest, weights] = await Promise.all(
    [json, bin].map(async (address) => {
      const response = await fetch(address);
      if (!response.ok) throw new Error(`${address.pathname}: ${response.status}`);
      return response;
    }),
  );
  return new RestoreNet((await manifest.json()) as Manifest, await weights.arrayBuffer());
}

async function work() {
  busy = true;
  try {
    while (next) {
      const job = next;
      next = undefined;
      await run(job);
    }
  } finally {
    busy = false;
  }
}

async function run(job: RunRequest) {
  const { id, sharp, w, h } = job;
  const small = degrade(sharp, w, h, job);
  const sw = w / SCALE;
  const sh = h / SCALE;
  const copy = small.slice();
  page.postMessage({ type: 'degraded', id, data: copy, w: sw, h: sh }, [copy.buffer]);

  if (!net) throw new Error('send init before run');
  const model = await net;
  await breathe();

  const before = squaredError(bicubic(small, sw, sh), sharp);
  let after = 0;
  let ms = 0;
  const rows = model.restoreRows(small, sw, sh);
  while (!next) {
    const begin = performance.now();
    const { value, done } = rows.next();
    ms += performance.now() - begin;
    if (done) {
      const pixels = w * h;
      page.postMessage({
        type: 'done',
        id,
        ms,
        macs: model.macs(sw, sh),
        params: model.params,
        psnrBefore: psnr(before, pixels),
        psnrAfter: psnr(after, pixels),
      });
      return;
    }
    if (value) {
      after += squaredError(value.data, sharp, value.y0 * w);
      page.postMessage({ type: 'rows', id, ...value }, [value.data.buffer]);
    }
    await breathe();
  }
}

/** Lets waiting messages in, so a newer run can stop this one. Unlike setTimeout it has no minimum delay. */
const channel = new MessageChannel();
let resume: (() => void) | undefined;
channel.port1.onmessage = () => resume?.();
function breathe() {
  return new Promise<void>((resolve) => {
    resume = resolve;
    channel.port2.postMessage(null);
  });
}
