import { FULLSCREEN, freeTarget, program, target, type GL, type Program, type Target, type TexFormat } from './gl';
import { ATLAS_FRAG, CELL_FRAG, CELL_VERT, COMPOSITE_FRAG, NOISE_FRAG, PATCH_FRAG } from './shaders';
import { setShape } from './atlas';
import { TILE_KINDS, type Field, type Rect } from './cells';

export interface Camera {
  x: number;
  y: number;
  k: number;
}

export interface Fx {
  time: number;
  dark: number;
  /** haematoxylin, eosin, light green, orange G */
  gain: Float32Array;
  /** world x, world y, radius, push */
  pointer: Float32Array;
  /** css x, css y, radius, strength */
  lens: Float32Array;
  /** four of css x, css y, age in seconds, strength */
  ripples: Float32Array;
  split: number;
  focus: number;
  fade: number;
}

export interface SlideGeometry {
  slide: Rect;
  cover: Rect;
  label: number;
}

const TILE = 512;
const PATCH = 32;

export class SlideRenderer {
  readonly gl: GL;
  private atlas!: Target;
  private grain!: Target;
  private acc: Target | null = null;
  private patch!: Target;
  private pbo!: WebGLBuffer;
  private progs: Record<'atlas' | 'noise' | 'cell' | 'comp' | 'patch', Program>;
  private vao!: WebGLVertexArrayObject;
  private bufs!: { place: WebGLBuffer; stain: WebGLBuffer; misc: WebGLBuffer };
  private empty!: WebGLVertexArrayObject;
  private count = 0;
  private geo: SlideGeometry = { slide: { x: 0, y: 0, w: 1, h: 1 }, cover: { x: 0, y: 0, w: 1, h: 1 }, label: 0 };
  private fmt: TexFormat;
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  private reading = false;
  quality = 1;
  ready = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    const float = gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float');
    this.fmt = float
      ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }
      : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    // Ask for every program up front so the driver can compile them side by side
    this.progs = {
      atlas: program(gl, FULLSCREEN, ATLAS_FRAG),
      noise: program(gl, FULLSCREEN, NOISE_FRAG),
      cell: program(gl, CELL_VERT, CELL_FRAG),
      comp: program(gl, FULLSCREEN, COMPOSITE_FRAG),
      patch: program(gl, FULLSCREEN, PATCH_FRAG),
    };
  }

  /** Resolves when shaders are compiled and the cell shapes are drawn. Never blocks a frame for long. */
  async init() {
    const { gl } = this;
    const par = gl.getExtension('KHR_parallel_shader_compile');
    if (par) {
      const all = Object.values(this.progs);
      while (!all.every((p) => gl.getProgramParameter(p.handle, par.COMPLETION_STATUS_KHR)))
        await new Promise((r) => setTimeout(r, 12));
    }
    for (const p of Object.values(this.progs)) p.check();

    this.empty = gl.createVertexArray()!;
    this.vao = gl.createVertexArray()!;
    this.bufs = { place: gl.createBuffer()!, stain: gl.createBuffer()!, misc: gl.createBuffer()! };
    gl.bindVertexArray(this.vao);
    [this.bufs.place, this.bufs.stain, this.bufs.misc].forEach((b, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(i, 1);
    });
    gl.bindVertexArray(this.empty);

    const rgba8 = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    this.grain = target(gl, 256, 256, rgba8, true);
    gl.viewport(0, 0, 256, 256);
    this.progs.noise.use();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, this.grain.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

    this.atlas = target(gl, TILE * 4, TILE * 4, rgba8, true);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    for (let i = 0; i < 16; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.atlas.fbo);
      gl.viewport((i % 4) * TILE, Math.floor(i / 4) * TILE, TILE, TILE);
      setShape(this.progs.atlas.use().tex('uGrain', 0, this.grain.tex), 4021 + i * 977, TILE_KINDS[i]);
      gl.bindVertexArray(this.empty);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // One shape at a time, so whatever else is moving keeps moving
      await new Promise((r) => setTimeout(r, i % 2 ? 8 : 0));
    }
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Beyond this level neighbouring tiles would bleed together
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 6);

    this.patch = target(gl, PATCH, PATCH, rgba8);
    this.pbo = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, PATCH * PATCH * 4, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.ready = true;
  }

  setField(f: Field, geo: SlideGeometry) {
    const { gl } = this;
    this.geo = geo;
    this.count = f.count;
    for (const [b, data] of [[this.bufs.place, f.place], [this.bufs.stain, f.stain], [this.bufs.misc, f.misc]] as const) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }
  }

  /** Move and restain a run of cells without uploading the rest. */
  setCells(first: number, count: number, f: Field) {
    const { gl } = this;
    for (const [b, data] of [[this.bufs.place, f.place], [this.bufs.stain, f.stain]] as const) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferSubData(gl.ARRAY_BUFFER, first * 16, data, first * 4, count * 4);
    }
  }

  /** Change one cell without uploading the rest. */
  setCell(i: number, stain: ArrayLike<number>) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs.stain);
    gl.bufferSubData(gl.ARRAY_BUFFER, i * 16, new Float32Array(stain));
  }

  resize(cssW: number, cssH: number, dpr: number) {
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.alloc();
  }

  setQuality(q: number) {
    if (q === this.quality) return;
    this.quality = q;
    this.alloc();
  }

  private alloc() {
    const { gl } = this;
    const scale = this.dpr * this.quality;
    const w = Math.max(2, Math.round(this.cssW * scale));
    const h = Math.max(2, Math.round(this.cssH * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    // Stain is smooth, so on dense screens it can be drawn a little coarser than the canvas
    const s = scale > 1.5 ? 0.8 : 1;
    const aw = Math.round(w * s);
    const ah = Math.round(h * s);
    if (this.acc && this.acc.w === aw && this.acc.h === ah) return;
    freeTarget(gl, this.acc);
    this.acc = target(gl, aw, ah, this.fmt);
  }

  render(cam: Camera, fx: Fx) {
    const { gl, acc } = this;
    if (!this.ready || !acc || gl.isContextLost()) return;

    gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fbo);
    gl.viewport(0, 0, acc.w, acc.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.vao);
    this.progs.cell
      .use()
      .f('uCam', cam.x, cam.y, cam.k)
      .f('uView', this.cssW, this.cssH)
      .f('uTime', fx.time)
      .f('uPtr', fx.pointer[0], fx.pointer[1], fx.pointer[2], fx.pointer[3])
      .f('uFocus', fx.focus)
      .tex('uAtlas', 0, this.atlas.tex)
      .tex('uGrain', 1, this.grain.tex);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.disable(gl.BLEND);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bindVertexArray(this.empty);
    const { slide, cover, label } = this.geo;
    this.progs.comp
      .use()
      .tex('uAcc', 0, acc.tex)
      .tex('uGrain', 1, this.grain.tex)
      .f('uView', this.cssW, this.cssH)
      .f('uCam', cam.x, cam.y, cam.k)
      .f('uTime', fx.time)
      .f('uDark', fx.dark)
      .f('uGain', fx.gain[0], fx.gain[1], fx.gain[2], fx.gain[3])
      .f('uSlide', slide.x + slide.w / 2, slide.y + slide.h / 2, slide.w / 2, slide.h / 2)
      .f('uCover', cover.x + cover.w / 2, cover.y + cover.h / 2, cover.w / 2, cover.h / 2)
      .f('uLabel', label)
      .f('uLens', fx.lens[0], fx.lens[1], fx.lens[2], fx.lens[3])
      .v4('uRip', fx.ripples)
      .f('uSplit', fx.split)
      .f('uBlur', fx.focus)
      .f('uFade', fx.fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Reads a square of the slide back from the GPU as 32x32 stain values, for the classifier.
   * Asynchronous, so it never stalls the frame. Returns null if a read is already in flight.
   */
  async readPatch(cssX: number, cssY: number, size: number): Promise<Uint8Array | null> {
    const { gl, acc } = this;
    if (!acc || this.reading || gl.isContextLost()) return null;
    this.reading = true;
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.patch.fbo);
      gl.viewport(0, 0, PATCH, PATCH);
      gl.bindVertexArray(this.empty);
      this.progs.patch
        .use()
        .tex('uAcc', 0, acc.tex)
        .f('uRect', (cssX - size / 2) / this.cssW, 1 - (cssY + size / 2) / this.cssH, size / this.cssW, size / this.cssH);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.readPixels(0, 0, PATCH, PATCH, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
      gl.flush();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 4));
        const s = gl.clientWaitSync(sync, 0, 0);
        if (s === gl.ALREADY_SIGNALED || s === gl.CONDITION_SATISFIED) break;
        if (s === gl.WAIT_FAILED) return null;
      }
      gl.deleteSync(sync);
      const out = new Uint8Array(PATCH * PATCH * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      return out;
    } finally {
      this.reading = false;
    }
  }
}
