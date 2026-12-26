// Runs the cell classifier trained in ml/cells. Plain loops over typed arrays: the network
// is small enough that nothing more is needed. Memory is allocated once, when it loads.

export interface Reading {
  name: string;
  /** Probability of `name`, exactly as the network gives it. */
  p: number;
  /** Average time of one reading on this device, in milliseconds. */
  ms: number;
  /** Probability of every kind, in the order of KINDS. */
  all: number[];
}

export interface Classifier {
  params: number;
  /** Share of held-out patches it gets right, 0..1. */
  accuracy: number;
  /** `patch` is what SlideRenderer.readPatch returns. The result object is reused: copy it to keep it. */
  run(patch: Uint8Array): Reading;
}

interface Model extends Classifier {
  /** Gets the loops optimised and measures how long a reading takes here. */
  warmUp(): Promise<void>;
}

interface LayerSpec {
  type: 'conv' | 'linear';
  in: number;
  out: number;
  kernel?: number;
  stride?: number;
  scale: number[];
}

export interface ModelSpec {
  classes: string[];
  input: [size: number, size: number, channels: number];
  params: number;
  accuracy: number;
  layers: LayerSpec[];
}

interface Conv {
  w: Float32Array;
  b: Float32Array;
  from: number; // channels in
  to: number; // channels out
  k: number;
  stride: number;
  side: number; // width and height in
  sideOut: number;
  out: Float32Array;
}

/**
 * No padding, then ReLU. Values are stored row, column, channel, so each kernel row is one contiguous run.
 * Four output channels are worked out together, which halves the time: each input is loaded once for all four.
 */
function convolve(c: Conv, x: Float32Array) {
  const { w, b, from, to, k, stride, side, sideOut, out } = c;
  const run = k * from;
  const rowStep = side * from;
  let o = 0;
  for (let y = 0; y < sideOut; y++)
    for (let col = 0; col < sideOut; col++) {
      const at = (y * side + col) * stride * from;
      let wi = 0;
      for (let ch = 0; ch < to; ch += 4) {
        let s0 = b[ch];
        let s1 = b[ch + 1];
        let s2 = b[ch + 2];
        let s3 = b[ch + 3];
        for (let r = 0; r < k; r++) {
          let i = at + r * rowStep;
          for (const end = i + run; i < end; i++, wi += 4) {
            const v = x[i];
            if (v === 0) continue; // clear glass, or silenced by the ReLU before
            s0 += v * w[wi];
            s1 += v * w[wi + 1];
            s2 += v * w[wi + 2];
            s3 += v * w[wi + 3];
          }
        }
        out[o++] = s0 > 0 ? s0 : 0;
        out[o++] = s1 > 0 ? s1 : 0;
        out[o++] = s2 > 0 ? s2 : 0;
        out[o++] = s3 > 0 ? s3 : 0;
      }
    }
}

export function buildClassifier(spec: ModelSpec, bin: ArrayBuffer): Model {
  // int8 weights of every layer, padding up to 4 bytes, then float32 biases
  const count = spec.layers.reduce((n, l) => n + l.in * l.out * (l.kernel ?? 1) ** 2, 0);
  const ints = new Int8Array(bin, 0, count);
  let wAt = 0;
  let bAt = Math.ceil(count / 4) * 4;
  const unpack = (l: LayerSpec) => {
    const per = l.in * (l.kernel ?? 1) ** 2;
    const w = new Float32Array(per * l.out);
    for (let ch = 0; ch < l.out; ch++)
      for (let i = 0; i < per; i++) {
        // Convolutions want their weights in fours, one per output channel
        const to = l.type === 'conv' ? ((ch >> 2) * per + i) * 4 + (ch & 3) : ch * per + i;
        w[to] = ints[wAt + ch * per + i] * l.scale[ch];
      }
    const b = new Float32Array(bin, bAt, l.out);
    wAt += w.length;
    bAt += l.out * 4;
    return { w, b };
  };

  let side = spec.input[0];
  const convs: Conv[] = [];
  for (const l of spec.layers) {
    if (l.type !== 'conv') continue;
    const k = l.kernel ?? 1;
    const stride = l.stride ?? 1;
    if (l.out % 4) throw new Error('Convolutions must have a multiple of four channels');
    const sideOut = Math.floor((side - k) / stride) + 1;
    convs.push({ ...unpack(l), from: l.in, to: l.out, k, stride, side, sideOut, out: new Float32Array(sideOut * sideOut * l.out) });
    side = sideOut;
  }
  const last = spec.layers[spec.layers.length - 1];
  const head = unpack(last);
  const input = new Float32Array(spec.input[0] * spec.input[1] * spec.input[2]);
  const mean = new Float32Array(last.in);
  const all = spec.classes.map(() => 0);
  const result: Reading = { name: spec.classes[0], p: 0, ms: 0, all };

  /** Fills `all` with probabilities and returns the index of the largest. */
  const infer = (patch: Uint8Array) => {
    for (let i = 0; i < input.length; i++) input[i] = patch[i] / 255;
    let x: Float32Array = input;
    for (let i = 0; i < convs.length; i++) {
      convolve(convs[i], x);
      x = convs[i].out;
    }
    mean.fill(0);
    for (let i = 0; i < x.length; ) for (let c = 0; c < mean.length; c++) mean[c] += x[i++];
    const cells = x.length / mean.length;
    let top = 0;
    for (let o = 0; o < all.length; o++) {
      let sum = head.b[o];
      for (let c = 0; c < mean.length; c++) sum += (head.w[o * mean.length + c] * mean[c]) / cells;
      all[o] = sum;
      if (sum > all[top]) top = o;
    }
    const peak = all[top];
    let total = 0;
    for (let o = 0; o < all.length; o++) total += all[o] = Math.exp(all[o] - peak);
    for (let o = 0; o < all.length; o++) all[o] /= total;
    return top;
  };

  // Timing. A reading takes less time than some browsers' clocks can resolve, so the figure starts from a
  // batch measured from one clock tick to another, and later readings join the average only if the clock is
  // fine enough to see them. Old readings fade from it.
  let time = 0;
  let readings = 0;
  let live = false;
  const record = (ms: number, n: number) => {
    const keep = Math.exp(-n / 200);
    time = time * keep + ms;
    readings = readings * keep + n;
    result.ms = time / readings;
  };

  return {
    params: spec.params,
    accuracy: spec.accuracy,
    run(patch) {
      const t = performance.now();
      const top = infer(patch);
      if (live) record(performance.now() - t, 1);
      result.name = spec.classes[top];
      result.p = all[top];
      return result;
    },
    async warmUp() {
      const patch = new Uint8Array(input.length).map((_, i) => (i * 37) % 160);
      const pause = () => new Promise((r) => setTimeout(r, 0));
      // The first few hundred readings run before the browser has optimised the loops. Short slices, so nothing stutters
      for (let done = 0; done < 600; ) {
        const until = performance.now() + 5;
        do {
          infer(patch);
          done++;
        } while (performance.now() < until);
        await pause();
      }
      const before = performance.now();
      let start = before;
      while (start === before) start = performance.now();
      const tick = start - before;
      let n = 0;
      let now = start;
      for (; now < start + 6; now = performance.now(), n++) infer(patch);
      record(now - start, n);
      live = tick < 0.15;
    },
  };
}

/** `baseUrl` is the root of the site, import.meta.env.BASE_URL. */
export async function loadClassifier(baseUrl: string): Promise<Classifier> {
  const root = `${baseUrl.replace(/\/$/, '')}/models/cells`;
  const get = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r;
  };
  const [spec, bin] = await Promise.all([
    get(`${root}.json`).then((r) => r.json() as Promise<ModelSpec>),
    get(`${root}.bin`).then((r) => r.arrayBuffer()),
  ]);
  const model = buildClassifier(spec, bin);
  await model.warmUp();
  return model;
}
