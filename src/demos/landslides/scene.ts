// Everything that is drawn: the ground, the cut faces, a shadow, the stones and the scan.
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DataUtils,
  DoubleSide,
  DynamicDrawUsage,
  FrontSide,
  GLSL3,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  LinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  NearestFilter,
  PerspectiveCamera,
  RawShaderMaterial,
  RedFormat,
  RGBAFormat,
  RepeatWrapping,
  Scene,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three';
import { Debris, STONES } from './debris';
import { N, SIDE, type Land } from './landform';
import * as glsl from './shaders';

export const SCALE = 10 / SIDE; // metres to scene units
const REACH = Math.SQRT2 * 5;
const FOV = 21;

type RGB = [number, number, number];
export interface Look {
  glass: RGB; sheet: RGB; ink: RGB; low: RGB; high: RGB;
  teal: RGB; tealFill: RGB; orange: RGB; orangeFill: RGB;
  shade: [number, number, number, number];
  dark: number;
}

const ctx = document.createElement('canvas').getContext('2d')!;
/** The page's tokens, mixed into the tones the land is drawn with. */
export function readLook(): Look {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const read = (name: string): RGB => {
    ctx.fillStyle = '#000';
    ctx.fillStyle = css.getPropertyValue(name).trim();
    const v = parseInt(ctx.fillStyle.slice(1), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  };
  const mix = (a: RGB, b: RGB, t: number) => a.map((x, i) => x + (b[i] - x) * t) as RGB;
  const dark = root.dataset.theme === 'dark';
  const glass = read('--glass');
  const ink = read('--ink');
  const ink2 = read('--ink-2');
  const sheet = read('--sheet');
  const violet = read('--violet-fill');
  return {
    glass,
    sheet,
    ink,
    low: dark ? mix(glass, violet, 0.1) : mix(mix(glass, ink2, 0.68), violet, 0.14),
    high: dark ? mix(mix(glass, ink2, 0.62), violet, 0.12) : mix(sheet, glass, 0.35),
    teal: read('--teal'),
    tealFill: read('--teal-fill'),
    orange: read('--orange'),
    orangeFill: read('--orange-fill'),
    shade: dark ? [0, 0, 0.012, 0.8] : [...ink, 0.26],
    dark: dark ? 1 : 0,
  };
}

export class View {
  yaw = 0.62;
  pitch = 0.56;
  /** 0..1 */
  moist = 0;
  grow = 1;
  lift = 0;
  draw = 1;
  scan = -9;
  glow = 0;
  sat = 0;
  stones: Debris;

  private gl: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV, 1, 10, 90);
  private trash: { dispose(): void }[] = [];
  private stoneMesh: Mesh<InstancedBufferGeometry>;
  private sheetMesh: Mesh;
  private distance = 40;
  private aim = -0.2;
  private u = {
    uGlass: { value: new Vector3() },
    uSheet: { value: new Vector3() },
    uInk: { value: new Vector3() },
    uLow: { value: new Vector3() },
    uHigh: { value: new Vector3() },
    uTeal: { value: new Vector3() },
    uTealFill: { value: new Vector3() },
    uOrange: { value: new Vector3() },
    uOrangeFill: { value: new Vector3() },
    uShade: { value: new Vector4() },
    uSun: { value: new Vector3() },
    uSunA: { value: new Vector4() },
    uSunB: { value: new Vector4() },
    uEye: { value: new Vector3() },
    uRadar: { value: new Vector3(-0.58, 0.79, -0.21).normalize() },
    uSpeckle: { value: null as DataTexture | null },
    uLand: { value: null as DataTexture | null },
    uMoist: { value: 0 },
    uDark: { value: 0 },
    uSat: { value: 0 },
    uScan: { value: -9 },
    uGlow: { value: 0 },
    uGrow: { value: 1 },
    uLift: { value: 0 },
    uDraw: { value: 1 },
  };

  constructor(canvas: HTMLCanvasElement, land: Land) {
    this.gl = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.gl.outputColorSpace = LinearSRGBColorSpace; // the shaders already work in display colours
    this.gl.setClearColor(0, 0);
    this.stones = new Debris(land, SCALE);

    this.u.uSpeckle.value = this.keep(speckle());
    this.u.uLand.value = this.keep(landTexture(land));
    const ground = this.mesh(this.ground(land), glsl.groundVertex, glsl.groundFragment);
    const walls = this.mesh(this.walls(land), glsl.wallVertex, glsl.wallFragment);

    const y = glsl.BASE - 0.75;
    const flat = new BufferGeometry();
    flat.setAttribute('position', new BufferAttribute(new Float32Array([-9, y, -9, -9, y, 9, 9, y, 9, 9, y, -9]), 3));
    flat.setIndex([0, 1, 2, 0, 2, 3]);
    const shadow = this.mesh(flat, glsl.shadowVertex, glsl.shadowFragment, true);
    shadow.renderOrder = -1;

    const curtain = new BufferGeometry();
    curtain.setAttribute('position', new BufferAttribute(new Float32Array([0, -0.2, 0, 1, -0.2, 0, 1, 4.6, 0, 0, 4.6, 0]), 3));
    curtain.setIndex([0, 1, 2, 0, 2, 3]);
    this.sheetMesh = this.mesh(curtain, glsl.sheetVertex, glsl.sheetFragment, true);
    this.sheetMesh.renderOrder = 2;

    this.stoneMesh = this.mesh(this.pebbles(), glsl.debrisVertex, glsl.debrisFragment);
    this.scene.add(shadow, walls, ground, this.stoneMesh, this.sheetMesh);
  }

  /**
   * Compiles off the main thread where the browser can, then draws everything once. The first
   * draw also uploads the hill, and that must not happen while the camera is flying.
   */
  async ready() {
    this.frame({ all: true, draw: false });
    await this.gl.compileAsync(this.scene, this.camera);
    this.frame({ all: true, draw: true });
  }

  private keep<T extends { dispose(): void }>(x: T) {
    this.trash.push(x);
    return x;
  }

  private mesh<G extends BufferGeometry>(g: G, vertexShader: string, fragmentShader: string, soft = false) {
    const m = new Mesh(
      this.keep(g),
      this.keep(new RawShaderMaterial({ glslVersion: GLSL3, vertexShader, fragmentShader, uniforms: this.u, transparent: soft, depthWrite: !soft, side: soft ? DoubleSide : FrontSide })),
    );
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    return m;
  }

  private ground(l: Land) {
    const total = N * N;
    const pos = new Float32Array(total * 3);
    for (let j = 0, n = 0; j < N; j++)
      for (let i = 0; i < N; i++, n++) {
        pos[n * 3] = (i / (N - 1)) * 10 - 5;
        pos[n * 3 + 1] = l.h[n] * SCALE;
        pos[n * 3 + 2] = (j / (N - 1)) * 10 - 5;
      }
    const index = new Uint32Array((N - 1) * (N - 1) * 6);
    for (let j = 0, k = 0; j < N - 1; j++)
      for (let i = 0; i < N - 1; i++) {
        const a = j * N + i;
        const b = a + N;
        index.set([a, b, a + 1, a + 1, b, b + 1], k);
        k += 6;
      }
    const g = new BufferGeometry();
    const sky = new InterleavedBuffer(l.sky, 8);
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aSkyA', new InterleavedBufferAttribute(sky, 4, 0, true));
    g.setAttribute('aSkyB', new InterleavedBufferAttribute(sky, 4, 4, true));
    g.setIndex(new BufferAttribute(index, 1));
    return g;
  }

  private walls(l: Land) {
    const pos: number[] = [];
    const cut: number[] = [];
    const face: number[] = [];
    const index: number[] = [];
    const E = N - 1;
    // [start, step, outward normal], ordered so the outside is the front
    const sides = [
      [E * N, 1, 0, 1],
      [E * N + E, -N, 1, 0],
      [E, -1, 0, -1],
      [0, N, -1, 0],
    ];
    for (const [start, step, nx, nz] of sides)
      for (let k = 0; k < N; k++) {
        const v = start + step * k;
        const x = ((v % N) / E) * 10 - 5;
        const z = (Math.floor(v / N) / E) * 10 - 5;
        const at = pos.length / 3;
        for (const top of [0, 1]) {
          pos.push(x, 0, z);
          cut.push(l.h[v] * SCALE, l.slope[v], l.damp[v], top);
          face.push(nx, nz);
        }
        if (k < E) index.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
      }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aCut', new BufferAttribute(new Float32Array(cut), 4));
    g.setAttribute('aFace', new BufferAttribute(new Float32Array(face), 2));
    g.setIndex(new BufferAttribute(new Uint16Array(index), 1));
    return g;
  }

  private pebbles() {
    const g = new InstancedBufferGeometry();
    // A slightly squashed octahedron, faces kept apart so it looks chipped
    const p = [[1, 0, 0], [-0.8, 0.1, 0], [0, 0.7, 0.1], [0, -0.7, 0], [0.1, 0, 1.1], [0, 0.1, -0.9]];
    const f = [0, 2, 4, 4, 2, 1, 1, 2, 5, 5, 2, 0, 4, 3, 0, 1, 3, 4, 5, 3, 1, 0, 3, 5];
    g.setAttribute('position', new BufferAttribute(new Float32Array(f.flatMap((i) => p[i])), 3));
    g.setAttribute('aAt', new InstancedBufferAttribute(this.stones.at, 4).setUsage(DynamicDrawUsage));
    g.setAttribute('aSpin', new InstancedBufferAttribute(this.stones.spin, 4).setUsage(DynamicDrawUsage));
    g.instanceCount = STONES;
    return g;
  }

  setLook(l: Look) {
    const u = this.u;
    u.uGlass.value.fromArray(l.glass);
    u.uSheet.value.fromArray(l.sheet);
    u.uInk.value.fromArray(l.ink);
    u.uLow.value.fromArray(l.low);
    u.uHigh.value.fromArray(l.high);
    u.uTeal.value.fromArray(l.teal);
    u.uTealFill.value.fromArray(l.tealFill);
    u.uOrange.value.fromArray(l.orange);
    u.uOrangeFill.value.fromArray(l.orangeFill);
    u.uShade.value.fromArray(l.shade);
    u.uDark.value = l.dark;
  }

  resize(w: number, h: number, dpr: number) {
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
    const c = this.camera;
    c.aspect = w / h;
    c.updateProjectionMatrix();
    // The turning block sweeps a circle. Fit that, so it never leaves the canvas.
    const t = Math.tan((FOV * Math.PI) / 360);
    const wide = REACH / (t * c.aspect) + REACH * 0.55;
    const tall = 6 / t + 3;
    this.distance = Math.max(wide, tall);
  }

  /** Draws one frame from the current state. */
  frame({ all = false, draw = true } = {}) {
    const { u, camera } = this;
    const { yaw, pitch } = this;
    const d = this.distance;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d + this.aim, Math.cos(yaw) * Math.cos(pitch) * d);
    camera.lookAt(0, this.aim, 0);
    u.uEye.value.copy(camera.position);

    // The light stays at the upper left of the screen while the block turns
    const a = Math.PI / 2 - yaw + Math.PI * 0.86; // direction towards the sun, in the x-z plane
    const el = 0.66;
    u.uSun.value.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
    const s = (((a / (Math.PI / 4)) % 8) + 8) % 8;
    const k = Math.floor(s);
    const w = new Array(8).fill(0);
    w[k] = 1 - (s - k);
    w[(k + 1) % 8] += s - k;
    u.uSunA.value.fromArray(w, 0);
    u.uSunB.value.fromArray(w, 4);

    u.uMoist.value = this.moist;
    u.uGrow.value = this.grow;
    u.uLift.value = this.lift;
    u.uDraw.value = this.draw;
    u.uScan.value = this.scan;
    u.uGlow.value = this.glow;
    u.uSat.value = this.sat;
    this.sheetMesh.visible = all || this.glow > 0.004;
    this.stoneMesh.visible = all || this.stones.alive > 0;
    if (this.stoneMesh.visible) {
      this.stoneMesh.geometry.attributes.aAt.needsUpdate = true;
      this.stoneMesh.geometry.attributes.aSpin.needsUpdate = true;
    }
    if (draw) this.gl.render(this.scene, camera);
  }

  dispose() {
    for (const t of this.trash) t.dispose();
    this.gl.dispose();
  }
}

/** Gradient, wetness and height for every vertex, as half floats: those can be filtered on every device. */
function landTexture(l: Land) {
  const data = new Uint16Array(N * N * 4);
  for (let n = 0; n < N * N; n++) {
    data[n * 4] = DataUtils.toHalfFloat(l.gx[n]);
    data[n * 4 + 1] = DataUtils.toHalfFloat(l.gz[n]);
    data[n * 4 + 2] = DataUtils.toHalfFloat(l.wet[n]);
    data[n * 4 + 3] = DataUtils.toHalfFloat(l.h[n] * SCALE);
  }
  const t = new DataTexture(data, N, N, RGBAFormat, HalfFloatType);
  t.magFilter = t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Radar speckle: the brightness of a pixel averaged from a few looks, each exponentially distributed. */
function speckle() {
  const n = 160;
  const LOOKS = 7;
  const data = new Uint8Array(n * n);
  for (let i = 0; i < data.length; i++) {
    let p = 1;
    for (let k = 0; k < LOOKS; k++) p *= 1 - Math.random();
    data[i] = Math.min(255, (-Math.log(p) / LOOKS) * (255 / 2.6));
  }
  const t = new DataTexture(data, n, n, RedFormat);
  t.magFilter = t.minFilter = NearestFilter;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
