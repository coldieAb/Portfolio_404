// Runs the restoration network with plain loops over typed arrays. No libraries.
// The network is defined and trained in ml/restore/train.py. tests/restore-parity.mjs checks that both agree.
//
// The image is made from top to bottom, a few rows at a time. There are no overlapping strips to compute twice.
// The last layer is asked for its next rows, and asks the layer before it for just the rows those depend on,
// and so on up to the input. Every layer keeps what it has made. So each number is computed exactly once, by
// the same code, whatever the size of a strip: strips join without a seam and streaming costs nothing extra.

import { bicubic, SCALE } from './degrade.ts';

export interface LayerInfo {
  name: string;
  /** Output channels, input channels, filter height, filter width. */
  shape: [number, number, number, number];
  /** Byte offsets in restore.bin: int8 weights, and one float32 bias per output channel. */
  weights: number;
  biases: number;
  /** Turns int8 back into real weights. One number per output channel. */
  scales: number[];
}

export interface Manifest {
  version: number;
  scale: number;
  config: { fine: number; half: number; core: number; blocks: number };
  layers: LayerInfo[];
}

/** Rows y0 up to (not including) y1 of the restored image. */
export interface Rows {
  y0: number;
  y1: number;
  data: Float32Array;
}

interface Layer {
  inputs: number;
  outputs: number;
  /** Followed by zeros up to a multiple of four outputs, because `convolve` always makes four at once. */
  weights: Float32Array;
  biases: Float32Array;
}

/**
 * The features of one layer. Memory order is row, then channel, then x. A border of zeros runs all around, so
 * filters can reach over the edge. Zero means bare paper, just as it did in training. Every row has room for
 * a multiple of four channels. The spare ones are written but never read.
 */
interface Plane {
  channels: number;
  w: number;
  h: number;
  /** Distance between two channels of the same row, and between two rows. */
  channel: number;
  row: number;
  data: Float32Array;
  /** Rows finished so far. */
  ready: number;
  /** The most rows anybody has asked for. */
  asked: number;
  /** Asks earlier layers for everything that rows 0 to `end` of this one depend on. */
  gather: (end: number) => void;
  /** Computes one row. */
  make: (y: number) => void;
}

const roundUp = (channels: number) => Math.ceil(channels / 4) * 4;

function plane(channels: number, w: number, h: number): Plane {
  const channel = w + 2;
  const row = roundUp(channels) * channel;
  const data = new Float32Array(row * (h + 2));
  return { channels, w, h, channel, row, data, ready: 0, asked: -Infinity, gather: () => {}, make: () => {} };
}

/** Makes sure that rows 0 to `end` of a layer are finished. */
function pull(p: Plane, end: number) {
  if (end <= p.asked) return;
  p.asked = end;
  p.gather(end);
  for (const last = Math.min(end, p.h); p.ready < last; p.ready++) p.make(p.ready);
}

/** Index of the first real pixel of row y. */
const start = (p: Plane, y: number) => (y + 1) * p.row + 1;

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

/** All the planes for one image size. Kept between runs, so dragging a slider allocates nothing. */
class Pipeline {
  readonly input: Plane;
  readonly output: Plane;
  private readonly layers: Map<string, Layer>;
  private readonly planes: Plane[] = [];
  /** Running totals for one row of up to four channels, in double precision. */
  private readonly sums: Float64Array[];

  constructor(layers: Map<string, Layer>, blocks: number, w: number, h: number) {
    this.layers = layers;
    this.sums = [0, 1, 2, 3].map(() => new Float64Array(w));

    // From here to the end of the constructor this reads like `forward` in train.py.
    this.input = plane(1, w, h);

    // Super-resolution branch: full detail.
    const fine = this.block('detail', this.convolve('head', this.input, true), 4);

    // Deblurring branch: half the grid, with a core on a quarter of it, so it sees whole letters.
    let half = this.convolve('down', this.fold(this.input), true);
    for (let i = 0; i < blocks; i++) {
      half = this.block(`deblur.${i}`, half, 2);
      if (i === 0) {
        const core = this.block('core', this.mix('shrink', this.fold(half), true), 1);
        half = this.unfold(this.mix('grow', core), half);
      }
    }
    const deblurred = this.unfold(this.mix('up', half));

    // A learned gate decides how much of the deblurred features to let in. Then rebuild the image.
    const fused = this.block('merge', this.fuse('gate', fine, deblurred), 4);
    this.output = this.convolve('tail', fused);
  }

  /** Marks everything as not yet computed. */
  reset() {
    for (const p of this.planes) {
      p.ready = 0;
      p.asked = -Infinity;
    }
  }

  private add(out: Plane, gather: (end: number) => void, make: (y: number) => void): Plane {
    this.planes.push(out);
    return Object.assign(out, { gather, make });
  }

  private layer(name: string): Layer {
    const layer = this.layers.get(name);
    if (!layer) throw new Error(`restore.json has no layer called ${name}`);
    return layer;
  }

  /** A 3 x 3 convolution. This is where nearly all the time goes. */
  private convolve(name: string, x: Plane, relu = false): Plane {
    const { weights: k, biases, inputs, outputs } = this.layer(name);
    const out = plane(outputs, x.w, x.h);
    const { data: src, channel, row, w } = x;
    const dst = out.data;
    const [s0, s1, s2, s3] = this.sums;
    const stride = inputs * 9;

    return this.add(
      out,
      (end) => pull(x, end + 1),
      (y) => {
        const above = start(x, y - 1) - 1;
        let to = start(out, y);
        for (let o = 0; o < outputs; o += 4) {
          for (let i = 0; i < w; i++) {
            s0[i] = biases[o];
            s1[i] = biases[o + 1];
            s2[i] = biases[o + 2];
            s3[i] = biases[o + 3];
          }
          for (let c = 0; c < inputs; c++) {
            // Four filters slide along the same three input rows, so each input pixel is read only once.
            const p = (o * inputs + c) * 9;
            const q = p + stride;
            const r = q + stride;
            const s = r + stride;
            const p0 = k[p], p1 = k[p + 1], p2 = k[p + 2], p3 = k[p + 3], p4 = k[p + 4], p5 = k[p + 5], p6 = k[p + 6], p7 = k[p + 7], p8 = k[p + 8];
            const q0 = k[q], q1 = k[q + 1], q2 = k[q + 2], q3 = k[q + 3], q4 = k[q + 4], q5 = k[q + 5], q6 = k[q + 6], q7 = k[q + 7], q8 = k[q + 8];
            const r0 = k[r], r1 = k[r + 1], r2 = k[r + 2], r3 = k[r + 3], r4 = k[r + 4], r5 = k[r + 5], r6 = k[r + 6], r7 = k[r + 7], r8 = k[r + 8];
            const t0 = k[s], t1 = k[s + 1], t2 = k[s + 2], t3 = k[s + 3], t4 = k[s + 4], t5 = k[s + 5], t6 = k[s + 6], t7 = k[s + 7], t8 = k[s + 8];
            let a = above + c * channel;
            let b = a + row;
            let d = b + row;
            let a0 = src[a], a1 = src[a + 1];
            let b0 = src[b], b1 = src[b + 1];
            let d0 = src[d], d1 = src[d + 1];
            a += 2;
            b += 2;
            d += 2;
            for (let i = 0; i < w; i++) {
              const a2 = src[a + i], b2 = src[b + i], d2 = src[d + i];
              s0[i] += p0 * a0 + p1 * a1 + p2 * a2 + p3 * b0 + p4 * b1 + p5 * b2 + p6 * d0 + p7 * d1 + p8 * d2;
              s1[i] += q0 * a0 + q1 * a1 + q2 * a2 + q3 * b0 + q4 * b1 + q5 * b2 + q6 * d0 + q7 * d1 + q8 * d2;
              s2[i] += r0 * a0 + r1 * a1 + r2 * a2 + r3 * b0 + r4 * b1 + r5 * b2 + r6 * d0 + r7 * d1 + r8 * d2;
              s3[i] += t0 * a0 + t1 * a1 + t2 * a2 + t3 * b0 + t4 * b1 + t5 * b2 + t6 * d0 + t7 * d1 + t8 * d2;
              a0 = a1; a1 = a2;
              b0 = b1; b1 = b2;
              d0 = d1; d1 = d2;
            }
          }
          for (let j = 0; j < 4; j++, to += out.channel) store(this.sums[j], dst, to, w, relu);
        }
      },
    );
  }

  /** A 1 x 1 convolution: mixes channels, one pixel at a time. */
  private mix(name: string, x: Plane, relu = false): Plane {
    const layer = this.layer(name);
    const out = plane(layer.outputs, x.w, x.h);
    return this.add(
      out,
      (end) => pull(x, end),
      (y) => {
        for (let o = 0; o < layer.outputs; o++) {
          const sum = this.sums[0].fill(layer.biases[o], 0, x.w);
          mixInto(sum, layer, o, 0, x.data, start(x, y), x.channel, x.channels, x.w);
          store(sum, out.data, start(out, y) + o * out.channel, x.w, relu);
        }
      },
    );
  }

  /** A residual block with channel attention: x + attention(conv(relu(conv(x)))). */
  private block(name: string, x: Plane, cell: number): Plane {
    const y = this.convolve(`${name}.conv2`, this.convolve(`${name}.conv1`, x, true));
    return this.attend(`${name}.attention`, y, cell, x);
  }

  /**
   * Channel attention, plus the shortcut around the block. The textbook version weighs each channel by its
   * average over the whole image. That average is not known until the last row, and a strip would get another
   * one than the full page. So the page is divided into fixed cells of 4 x 4 degraded pixels. Each cell gets
   * its own channel weights and neighbours are blended smoothly. The network was trained this way too.
   */
  private attend(name: string, x: Plane, cell: number, shortcut: Plane): Plane {
    const squeeze = this.layer(`${name}.squeeze`);
    const excite = this.layer(`${name}.excite`);
    const out = plane(x.channels, x.w, x.h);
    const across = blend(x.w, cell);
    const down = blend(x.h, cell);
    const cells = x.w / cell;
    const last = x.h / cell - 1;
    const means = new Float32Array(x.channels * cells);
    const few = new Float32Array(squeeze.outputs * cells);
    const weights = new Float32Array(x.channels * cells * (last + 1));
    const line = new Float64Array(cells);
    let known = 0;

    const weigh = (j: number) => {
      means.fill(0);
      for (let v = 0; v < cell; v++) {
        for (let c = 0; c < x.channels; c++) {
          const from = start(x, j * cell + v) + c * x.channel;
          for (let i = 0; i < x.w; i++) means[c * cells + ((i / cell) | 0)] += x.data[from + i];
        }
      }
      for (let i = 0; i < means.length; i++) means[i] /= cell * cell;
      for (let o = 0; o < squeeze.outputs; o++) {
        const sum = this.sums[0].fill(squeeze.biases[o], 0, cells);
        mixInto(sum, squeeze, o, 0, means, 0, cells, x.channels, cells);
        store(sum, few, o * cells, cells, true);
      }
      for (let o = 0; o < x.channels; o++) {
        const sum = this.sums[0].fill(excite.biases[o], 0, cells);
        mixInto(sum, excite, o, 0, few, 0, cells, squeeze.outputs, cells);
        const to = (j * x.channels + o) * cells;
        for (let i = 0; i < cells; i++) weights[to + i] = sigmoid(sum[i]);
      }
    };

    return this.add(
      out,
      // A row needs the cell it is in, and from the middle of that cell on also the next one.
      (end) => {
        pull(shortcut, end);
        pull(x, cell === 1 ? end : (Math.floor((end - 0.5) / cell - 0.5) + 2) * cell);
      },
      (y) => {
        if (y === 0) known = 0;
        const t = down.share[y];
        const j0 = down.first[y];
        const j1 = t > 0 ? Math.min(last, j0 + 1) : j0;
        for (; known <= j1; known++) weigh(known);
        for (let c = 0; c < x.channels; c++) {
          const top = (j0 * x.channels + c) * cells;
          const bottom = (j1 * x.channels + c) * cells;
          for (let i = 0; i < cells; i++) line[i] = weights[top + i] * (1 - t) + weights[bottom + i] * t;
          const from = start(x, y) + c * x.channel;
          const add = start(shortcut, y) + c * shortcut.channel;
          const to = start(out, y) + c * out.channel;
          for (let i = 0; i < x.w; i++) {
            const i0 = across.first[i];
            const i1 = i0 + 1 < cells ? i0 + 1 : i0;
            const weight = line[i0] + (line[i1] - line[i0]) * across.share[i];
            out.data[to + i] = shortcut.data[add + i] + x.data[from + i] * weight;
          }
        }
      },
    );
  }

  /** Gated fusion: fine + gate * deblurred, where the gate is computed from both. */
  private fuse(name: string, fine: Plane, deblurred: Plane): Plane {
    const layer = this.layer(name);
    const out = plane(fine.channels, fine.w, fine.h);
    return this.add(
      out,
      (end) => {
        pull(fine, end);
        pull(deblurred, end);
      },
      (y) => {
        const a = start(fine, y);
        const b = start(deblurred, y);
        const n = fine.channels;
        for (let o = 0; o < n; o++) {
          const sum = this.sums[0].fill(layer.biases[o], 0, fine.w);
          mixInto(sum, layer, o, 0, fine.data, a, fine.channel, n, fine.w);
          mixInto(sum, layer, o, n, deblurred.data, b, deblurred.channel, n, fine.w);
          const c = o * out.channel;
          const to = start(out, y) + c;
          for (let i = 0; i < fine.w; i++) {
            out.data[to + i] = fine.data[a + c + i] + sigmoid(sum[i]) * deblurred.data[b + c + i];
          }
        }
      },
    );
  }

  /** Halves the grid without losing anything: every 2 x 2 pixels become four channels. */
  private fold(x: Plane): Plane {
    const out = plane(4 * x.channels, x.w / 2, x.h / 2);
    return this.add(
      out,
      (end) => pull(x, 2 * end),
      (y) => {
        for (let c = 0; c < out.channels; c++) {
          const from = start(x, 2 * y + ((c >> 1) & 1)) + (c >> 2) * x.channel + (c & 1);
          const to = start(out, y) + c * out.channel;
          for (let i = 0; i < out.w; i++) out.data[to + i] = x.data[from + 2 * i];
        }
      },
    );
  }

  /** The way back: four channels become 2 x 2 pixels. Optionally added to an earlier plane. */
  private unfold(x: Plane, shortcut?: Plane): Plane {
    const out = plane(x.channels / 4, x.w * 2, x.h * 2);
    return this.add(
      out,
      (end) => {
        if (shortcut) pull(shortcut, end);
        pull(x, Math.ceil(end / 2));
      },
      (y) => {
        for (let c = 0; c < out.channels; c++) {
          const from = start(x, y >> 1) + (4 * c + 2 * (y & 1)) * x.channel;
          const to = start(out, y) + c * out.channel;
          for (let i = 0; i < x.w; i++) {
            out.data[to + 2 * i] = x.data[from + i];
            out.data[to + 2 * i + 1] = x.data[from + x.channel + i];
          }
          if (!shortcut) continue;
          const add = start(shortcut, y) + c * shortcut.channel;
          for (let i = 0; i < out.w; i++) out.data[to + i] += shortcut.data[add + i];
        }
      },
    );
  }
}

/** Adds `count` weighted channels to a row of sums, four at a time. */
function mixInto(
  sum: Float64Array, layer: Layer, output: number, skip: number,
  src: Float32Array, from: number, channel: number, count: number, w: number,
) {
  const k = layer.weights;
  const at = output * layer.inputs + skip;
  let c = 0;
  for (; c + 4 <= count; c += 4) {
    const k0 = k[at + c], k1 = k[at + c + 1], k2 = k[at + c + 2], k3 = k[at + c + 3];
    const a = from + c * channel;
    const b = a + channel;
    const d = b + channel;
    const e = d + channel;
    for (let i = 0; i < w; i++) sum[i] += k0 * src[a + i] + k1 * src[b + i] + k2 * src[d + i] + k3 * src[e + i];
  }
  for (; c < count; c++) {
    const k0 = k[at + c];
    const a = from + c * channel;
    for (let i = 0; i < w; i++) sum[i] += k0 * src[a + i];
  }
}

function store(sum: Float64Array, dst: Float32Array, to: number, w: number, relu: boolean) {
  if (relu) for (let i = 0; i < w; i++) dst[to + i] = sum[i] > 0 ? sum[i] : 0;
  else for (let i = 0; i < w; i++) dst[to + i] = sum[i];
}

/** For every pixel along an axis: the cell to its left and how far it is towards the next one. */
function blend(size: number, cell: number) {
  const first = new Int32Array(size);
  const share = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const at = Math.max(0, (i + 0.5) / cell - 0.5);
    first[i] = Math.floor(at);
    share[i] = at - first[i];
  }
  return { first, share };
}

/** An output row depends on 35 degraded rows below it. This is that number, rounded up to whole cells. */
const VIEW = 36;

export class RestoreNet {
  readonly params: number = 0;
  private readonly layers = new Map<string, Layer>();
  private readonly manifest: Manifest;
  private pipeline: Pipeline | undefined;

  constructor(manifest: Manifest, file: ArrayBuffer) {
    if (manifest.scale !== SCALE) throw new Error(`the weights are for x${manifest.scale}, the code for x${SCALE}`);
    this.manifest = manifest;
    for (const { name, shape, weights, biases, scales } of manifest.layers) {
      const [outputs, inputs, size] = shape;
      const each = inputs * size * size;
      const packed = new Int8Array(file, weights, outputs * each);
      const layer: Layer = {
        inputs,
        outputs,
        weights: new Float32Array(roundUp(outputs) * each),
        biases: new Float32Array(roundUp(outputs)),
      };
      layer.biases.set(new Float32Array(file, biases, outputs));
      for (let i = 0; i < packed.length; i++) layer.weights[i] = packed[i] * Math.fround(scales[(i / each) | 0]);
      this.layers.set(name, layer);
      this.params += packed.length + outputs;
    }
  }

  /** Multiply-adds in all convolutions for a degraded image of w x h pixels. */
  macs(w: number, h: number): number {
    let total = 0;
    for (const { name, shape } of this.manifest.layers) {
      const quarter = /^(shrink|core|grow)|attention/.test(name);
      const half = /^(down|deblur|up)/.test(name);
      total += (shape[0] * shape[1] * shape[2] * shape[3] * w * h) / (quarter ? 16 : half ? 4 : 1);
    }
    return total;
  }

  /**
   * Restores a degraded image and hands out finished rows from top to bottom, `step` degraded rows at a time.
   * It starts asking for rows above the top edge. Those do not exist, so the first few rounds return null, but
   * they get the early layers going. Without them the first strip would do nearly half of all the work alone.
   * Only the newest call may be continued: they share memory.
   */
  *restoreRows(small: Float32Array, w: number, h: number, step = 4): Generator<Rows | null> {
    if (w % 4 || h % 4) throw new Error('width and height must be multiples of 4');
    if (this.pipeline?.input.w !== w || this.pipeline.input.h !== h) {
      this.pipeline = new Pipeline(this.layers, this.manifest.config.blocks, w, h);
    }
    const { input, output } = this.pipeline;
    this.pipeline.reset();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) input.data[start(input, y) + x] = 1 - small[y * w + x];
    }
    const base = bicubic(small, w, h);

    const big = w * SCALE;
    for (let end = -VIEW; end < h; ) {
      const from = Math.max(0, end);
      end = end < 0 ? Math.min(0, end + step) : Math.min(h, end + step);
      pull(output, end);
      if (end <= 0) {
        yield null;
        continue;
      }
      const y0 = from * SCALE;
      const y1 = end * SCALE;
      const data = new Float32Array((y1 - y0) * big);
      for (let y = y0; y < y1; y++) {
        // Nine channels hold the 3 x 3 sharp pixels inside each degraded one (pixel shuffle).
        const row = start(output, Math.floor(y / SCALE)) + (y % SCALE) * SCALE * output.channel;
        for (let x = 0; x < big; x++) {
          const ink = output.data[row + (x % SCALE) * output.channel + ((x / SCALE) | 0)];
          data[(y - y0) * big + x] = Math.min(1, Math.max(0, base[y * big + x] - ink));
        }
      }
      yield { y0, y1, data };
    }
  }
}

/** The whole image in one call. Same input, same output, nothing else touched. */
export function restore(net: RestoreNet, small: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * SCALE * SCALE);
  for (const rows of net.restoreRows(small, w, h, h)) if (rows) out.set(rows.data, rows.y0 * w * SCALE);
  return out;
}
