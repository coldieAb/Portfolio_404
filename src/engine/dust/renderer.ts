// Moves the dust and draws it. All of it stays on the GPU: the positions of one step are the
// input of the next (transform feedback).
import { FULLSCREEN, freeTarget, program, target, type GL, type Program, type Target, type TexFormat } from '../slide/gl';
import { rng } from '../slide/cells';
import { drawPicture } from './picture';
import { CLEARS, DOWN_FRAG, FINISH_FRAG, GRAIN_FRAG, GRAIN_VERT, NODES, SIGNS, STEP_FRAG, STEP_VERT, UP_FRAG } from './shaders';

/** Height of the picture plane is 2 * HALF. Everything the dust knows is in these units, y up, 0 in the middle. */
export const HALF = 10 * Math.tan(0.6109 / 2);

type Colour = [number, number, number];

export interface State {
  time: number;
  /** Which large shape, and how far it has formed. */
  sel: number;
  shape: number;
  /** Seconds since it was chosen. */
  since: number;
  at: [x: number, y: number];
  scale: number;
  tilt: [number, number];
  /** Height, slope, place in the noise, width. */
  pose: [number, number, number, number];
  /** x, y, radius, force */
  pointer: [number, number, number, number];
  drag: [number, number];
  burst: [number, number, number, number];
  flow: [number, number];
  carry: [number, number];
  zoom: number;
  signs: number;
  sign: Float32Array;
  nodes: number;
  node: Float32Array;
  low: Colour;
  high: Colour;
  spark: Colour;
  tint: Colour;
  signCol: Float32Array;
  nodeCol: Float32Array;
  lit: number;
  gain: number;
  dark: number;
  fade: number;
  clears: number;
  clear: Float32Array;
  dim: Float32Array;
}

export const freshState = (): State => ({
  time: 20,
  sel: 0,
  shape: 0,
  since: 9,
  at: [0, 0],
  scale: 1,
  tilt: [0, 0],
  pose: [0, 0.75, 0, 1],
  pointer: [0, 0, 0.62, 0],
  drag: [0, 0],
  burst: [0, 0, 1, 0],
  flow: [0, 0],
  carry: [0, 0],
  zoom: 1,
  signs: 0,
  sign: new Float32Array(SIGNS * 4),
  nodes: 0,
  node: new Float32Array(NODES * 4),
  low: [0, 0, 0],
  high: [0, 0, 0],
  spark: [0, 0, 0],
  tint: [0, 0, 0],
  signCol: new Float32Array(SIGNS * 3),
  nodeCol: new Float32Array(NODES * 3),
  lit: 1,
  gain: 1,
  dark: 0,
  fade: 0,
  clears: 0,
  clear: new Float32Array(CLEARS * 4),
  dim: new Float32Array(CLEARS),
});

const NIGHT = [6 / 255, 7 / 255, 15 / 255] as const;
const PAPER = [243 / 255, 247 / 255, 245 / 255] as const;

export class DustRenderer {
  private gl: GL;
  private progs: Record<'step' | 'grain' | 'down' | 'up' | 'finish', Program>;
  private sets: { vao: WebGLVertexArrayObject; tf: WebGLTransformFeedback }[] = [];
  private empty!: WebGLVertexArrayObject;
  private scene: Target | null = null;
  private chain: Target[] = [];
  private fmt: TexFormat;
  private turn = 0;
  private fresh = true;
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  /** 0.5..1: how many pixels, and how much of the dust. Lowered when frames arrive late. */
  quality = 1;
  ready = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly count: number,
    private size: number,
  ) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    // Light adds up past 1, so it needs a floating-point picture. This one is half the size of the usual kind
    this.fmt = gl.getExtension('EXT_color_buffer_float')
      ? { internal: gl.R11F_G11F_B10F, format: gl.RGB, type: gl.HALF_FLOAT }
      : gl.getExtension('EXT_color_buffer_half_float')
        ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }
        : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    // Ask for every program up front so the driver can compile them side by side
    this.progs = {
      step: program(gl, STEP_VERT, STEP_FRAG, ['vPos', 'vVel']),
      grain: program(gl, GRAIN_VERT, GRAIN_FRAG),
      down: program(gl, FULLSCREEN, DOWN_FRAG),
      up: program(gl, FULLSCREEN, UP_FRAG),
      finish: program(gl, FULLSCREEN, FINISH_FRAG),
    };
  }

  /** Resolves when the shaders are compiled and the shapes are counted out. Never blocks a frame for long. */
  async init() {
    const { gl, count } = this;
    const shapes = new Promise<Float32Array[]>((ok, no) => {
      const w = new Worker(new URL('./shapes.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => (ok(e.data), w.terminate());
      w.onerror = (e) => (no(new Error(e.message || 'The shapes could not be made')), w.terminate());
      w.postMessage({ count, grey: drawPicture() });
    });
    const par = gl.getExtension('KHR_parallel_shader_compile');
    if (par) {
      const all = Object.values(this.progs);
      while (!all.every((p) => gl.getProgramParameter(p.handle, par.COMPLETION_STATUS_KHR))) await new Promise((r) => setTimeout(r, 12));
    }
    for (const p of Object.values(this.progs)) p.check();
    this.empty = gl.createVertexArray()!;

    const upload = (data: Float32Array, usage: number = gl.STATIC_DRAW) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      return b;
    };
    const r = rng(7);
    const seed = upload(new Float32Array(count * 4).map(() => r()));
    const targets = (await shapes).map((s) => upload(s));
    const zero = new Float32Array(count * 3);
    this.sets = [0, 1].map(() => {
      const [pos, vel] = [upload(zero, gl.DYNAMIC_COPY), upload(zero, gl.DYNAMIC_COPY)];
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      [[pos, 3], [vel, 3], [seed, 4], ...targets.map((t) => [t, 4])].forEach(([b, n], i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b as WebGLBuffer);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n as number, gl.FLOAT, false, 0, 0);
      });
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      const tf = gl.createTransformFeedback()!;
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, pos);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 1, vel);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      return { vao, tf };
    });
    this.ready = true;
    this.alloc();
  }

  resize(cssW: number, cssH: number, dpr: number) {
    [this.cssW, this.cssH, this.dpr] = [cssW, cssH, dpr];
    this.alloc();
  }

  setQuality(q: number) {
    if (q === this.quality) return;
    this.quality = q;
    this.alloc();
  }

  private get grains() {
    // The dust is in no particular order, so leaving some out thins it evenly
    return Math.round(this.count * (0.4 + 0.6 * this.quality));
  }

  private alloc() {
    if (!this.ready) return;
    const { gl, canvas } = this;
    const scale = this.dpr * this.quality;
    const w = Math.max(2, Math.round(this.cssW * scale));
    const h = Math.max(2, Math.round(this.cssH * scale));
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    if (this.scene?.w === w && this.scene.h === h) return;
    freeTarget(gl, this.scene);
    this.chain.forEach((t) => freeTarget(gl, t));
    this.scene = target(gl, w, h, this.fmt);
    this.chain = [1, 2, 3, 4, 5].map((i) => target(gl, Math.max(2, w >> i), Math.max(2, h >> i), this.fmt));
  }

  /** `dt` in seconds. */
  render(s: State, dt: number) {
    const { gl, scene, chain, progs } = this;
    if (!this.ready || !scene || gl.isContextLost()) return;
    const steps = Math.max(1, Math.round(dt / 0.012));
    for (let i = 0; i < steps; i++) this.step(s, dt / steps, i === 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
    gl.viewport(0, 0, scene.w, scene.h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.sets[this.turn].vao);
    const focal = 10 / HALF;
    this.common(progs.grain, s)
      .f('uLens', focal / (this.cssW / this.cssH), focal)
      .f('uPx', this.dpr * this.quality)
      .f('uSize', this.size)
      .f('uLit', s.lit)
      .f('uGain', s.gain)
      .f('uLow', ...s.low)
      .f('uHigh', ...s.high)
      .f('uSpark', ...s.spark)
      .f('uTint', ...s.tint)
      .v3('uSignCol', s.signCol)
      .v3('uNodeCol', s.nodeCol);
    gl.drawArrays(gl.POINTS, 0, this.grains);
    gl.disable(gl.BLEND);

    // A soft glow: smaller and smaller copies, added back on the way up
    gl.bindVertexArray(this.empty);
    const pass = (p: Program, from: Target, to: Target) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
      gl.viewport(0, 0, to.w, to.h);
      p.use().tex('uTex', 0, from.tex).f('uStep', 1 / from.w, 1 / from.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    chain.forEach((t, i) => pass(progs.down, i ? chain[i - 1] : scene, t));
    gl.enable(gl.BLEND);
    for (let i = chain.length - 1; i > 0; i--) pass(progs.up, chain[i], chain[i - 1]);
    gl.disable(gl.BLEND);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    progs.finish
      .use()
      .tex('uTex', 0, scene.tex)
      .tex('uGlow', 1, chain[0].tex)
      .f('uDark', s.dark)
      .f('uFade', s.fade)
      .f('uView', this.cssW, this.cssH)
      .f('uBloom', 0.55, 0.3)
      .f('uNight', ...NIGHT)
      .f('uPaper', ...PAPER)
      .f('uSoft', Math.min(90, this.cssW * 0.09))
      .i('uClears', s.clears)
      .v4('uClear', s.clear)
      .v4('uDim', s.dim);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private common(p: Program, s: State) {
    return p.use().i('uSel', s.sel).f('uTime', s.time).f('uShape', s.shape).f('uSigns', s.signs).f('uNodes', s.nodes);
  }

  /** Things that happen once, a push or a move of the page, only go into the first step of a frame. */
  private step(s: State, dt: number, first: boolean) {
    const { gl } = this;
    this.common(this.progs.step, s)
      .f('uDt', dt)
      .f('uSince', s.since)
      .f('uScale', s.scale)
      .f('uSnap', this.fresh ? 1 : 0)
      .f('uZoom', first ? s.zoom : 1)
      .f('uAt', s.at[0], s.at[1], 0)
      .f('uTilt', ...s.tilt)
      .f('uPose', ...s.pose)
      .f('uPointer', ...s.pointer)
      .f('uDrag', ...s.drag)
      .f('uBurst', s.burst[0], s.burst[1], s.burst[2], first ? s.burst[3] : 0)
      .f('uFlow', first ? s.flow[0] : 0, first ? s.flow[1] : 0)
      .f('uCarry', first ? s.carry[0] : 0, first ? s.carry[1] : 0)
      .v4('uSign', s.sign)
      .v4('uNode', s.node);
    this.fresh = false;
    gl.bindVertexArray(this.sets[this.turn].vao);
    this.turn = 1 - this.turn;
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.sets[this.turn].tf);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.grains);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
  }
}
