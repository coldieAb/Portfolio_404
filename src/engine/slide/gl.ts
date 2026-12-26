// Small WebGL2 helpers. Nothing here knows about the slide.

export type GL = WebGL2RenderingContext;

/** `varyings` are the outputs of the vertex shader to write back into buffers (transform feedback). */
export function program(gl: GL, vert: string, frag: string, varyings?: string[]): Program {
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, `#version 300 es\nprecision highp float;\n${src.trim()}`);
    gl.compileShader(s);
    return s;
  };
  const p = gl.createProgram()!;
  const vs = compile(gl.VERTEX_SHADER, vert);
  const fs = compile(gl.FRAGMENT_SHADER, frag);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  if (varyings) gl.transformFeedbackVaryings(p, varyings, gl.SEPARATE_ATTRIBS);
  gl.linkProgram(p);
  return new Program(gl, p, vs, fs);
}

export class Program {
  private loc = new Map<string, WebGLUniformLocation | null>();
  constructor(
    private gl: GL,
    readonly handle: WebGLProgram,
    private vs: WebGLShader,
    private fs: WebGLShader,
  ) {}

  /** Throws with the driver's message if the program failed to build. */
  check() {
    const { gl } = this;
    if (gl.getProgramParameter(this.handle, gl.LINK_STATUS) || gl.isContextLost()) return;
    throw new Error(
      [gl.getShaderInfoLog(this.vs), gl.getShaderInfoLog(this.fs), gl.getProgramInfoLog(this.handle)]
        .filter(Boolean)
        .join('\n'),
    );
  }

  use() {
    this.gl.useProgram(this.handle);
    return this;
  }

  u(name: string) {
    let l = this.loc.get(name);
    if (l === undefined) this.loc.set(name, (l = this.gl.getUniformLocation(this.handle, name)));
    return l;
  }

  f(name: string, ...v: number[]) {
    const l = this.u(name);
    if (v.length === 1) this.gl.uniform1f(l, v[0]);
    else if (v.length === 2) this.gl.uniform2f(l, v[0], v[1]);
    else if (v.length === 3) this.gl.uniform3f(l, v[0], v[1], v[2]);
    else this.gl.uniform4f(l, v[0], v[1], v[2], v[3]);
    return this;
  }

  i(name: string, v: number) {
    this.gl.uniform1i(this.u(name), v);
    return this;
  }

  v4(name: string, arr: Float32Array) {
    this.gl.uniform4fv(this.u(name), arr);
    return this;
  }

  v3(name: string, arr: Float32Array) {
    this.gl.uniform3fv(this.u(name), arr);
    return this;
  }

  tex(name: string, unit: number, t: WebGLTexture) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(this.u(name), unit);
    return this;
  }
}

export interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

export interface TexFormat {
  internal: number;
  format: number;
  type: number;
}

export function target(gl: GL, w: number, h: number, fmt: TexFormat, mips = false): Target {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
  gl.texStorage2D(gl.TEXTURE_2D, levels, fmt.internal, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fbo, w, h };
}

export function freeTarget(gl: GL, t: Target | null) {
  if (!t) return;
  gl.deleteFramebuffer(t.fbo);
  gl.deleteTexture(t.tex);
}

/** One oversized triangle that covers the viewport. Needs no buffers. */
export const FULLSCREEN = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2. - 1., 0., 1.);
}`;
