import { LAYERS } from './layers/index.js';
import { COPY_FRAG, MAIN, OUT_FRAG, PRELUDE, VERT } from './prelude.js';
import { BLEND_MODES, type Layer, type LayerDef, type Preset, type RenderOptions, type Subject } from './types.js';
import { presetByName } from './presets.js';
import { placeClear } from './place.js';
import { TEXTURES } from './textures.js';

/** The CC0 scans ship inside the package (texturize/textures); bundlers rewrite this URL. */
const DEFAULT_ASSETS = new URL('../textures/', import.meta.url).href;

function shippedTexture(base: string, key: string): { url: string; heightUrl?: string } | null {
  const f = TEXTURES[key];
  if (f === undefined) return { url: `${base}${key}.webp` }; // user-added file next to the scans
  return {
    url: `${base}${key}${f.includes('m') ? '.mask' : ''}.webp`,
    heightUrl: f.includes('h') ? `${base}${key}.height.webp` : undefined,
  };
}
import { hexToRgb } from './color.js';
import { BLUE_NOISE_B64, BLUE_NOISE_SIZE } from './bluenoise.js';

export type SourceInput = TexImageSource | { width: number; height: number; color: string };

export interface TextureResolver {
  (key: string): { url: string; heightUrl?: string } | null;
}

export interface TexturizerOptions {
  canvas?: HTMLCanvasElement | OffscreenCanvas;
  /** Resolve a texture key (e.g. "paper/paper-kraft") to URLs. Default: the scans shipped with the package. */
  resolveTexture?: TextureResolver;
  assetBase?: string;
  /** Keep the drawing buffer so the canvas can be copied with drawImage after render. */
  preserveDrawingBuffer?: boolean;
}

interface GLTex { tex: WebGLTexture; w: number; h: number; mean: number; flipped: boolean }
interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number; levels: number; fmt: number }
interface Program { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> }

const QUAD = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);

/** fmix32 from MurmurHash3: small, fast, good avalanche. */
export function mix32(...vals: number[]): number {
  let h = 0x9e3779b9;
  for (const v of vals) {
    let k = (v >>> 0) ^ h;
    k = Math.imul(k ^ (k >>> 16), 0x85ebca6b);
    k = Math.imul(k ^ (k >>> 13), 0xc2b2ae35);
    h = (k ^ (k >>> 16)) >>> 0;
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  return h >>> 0;
}
const strHash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

const glslName = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '_');

function buildFragment(def: LayerDef): string {
  const decl: string[] = [];
  for (const p of def.params) {
    const u = `u_${p.key}`;
    if (p.kind === 'number') decl.push(`uniform float ${u};`);
    else if (p.kind === 'color') decl.push(`uniform vec3 ${u};`);
    else if (p.kind === 'colors') decl.push(`uniform vec3 ${u}[${Math.max(p.max, 3)}];`, `uniform int ${u}_n;`);
    else if (p.kind === 'bool') decl.push(`uniform bool ${u};`);
    else if (p.kind === 'select') {
      decl.push(`uniform int ${u};`);
      p.options.forEach((o, i) => decl.push(`#define ${glslName(p.key)}_${glslName(o)} ${i}`));
    }
  }
  return `${PRELUDE}\n${decl.join('\n')}\n${def.glsl}\n${MAIN}`;
}

export class Texturizer {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private programs = new Map<string, Program>();
  private copyProg: Program;
  private outProg: Program;
  private blue: WebGLTexture;
  private source: GLTex | null = null;
  private sourceFill: [number, number, number] | null = null;
  private textures = new Map<string, { color: GLTex; height?: GLTex }>();
  private loading = new Map<string, Promise<void>>();
  private failed = new Set<string>();
  private targets: Target[] = [];
  private base: Target | null = null;
  private outTarget: Target | null = null;
  private floatOK: boolean;
  private resolve: TextureResolver;
  readonly maxSize: number;
  /** Milliseconds of the last synced render (only set by renderTimed). */
  lastRenderMs = 0;

  constructor(opts: TexturizerOptions = {}) {
    this.canvas = opts.canvas ?? (typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1));
    const gl = this.canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: opts.preserveDrawingBuffer ?? true,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.floatOK = !!gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const base = opts.assetBase ?? DEFAULT_ASSETS;
    this.resolve = opts.resolveTexture ?? ((key) => shippedTexture(base, key));

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.copyProg = this.compile(COPY_FRAG);
    this.outProg = this.compile(OUT_FRAG);
    this.blue = this.makeBlueNoise();
  }

  static isSupported(): boolean {
    try {
      const c = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
      return !!c.getContext('webgl2');
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- setup

  private compile(frag: string): Program {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        const lines = src.split('\n').map((l, i) => `${i + 1}: ${l}`);
        const m = /0:(\d+)/.exec(log ?? '');
        const at = m ? lines.slice(Math.max(0, +m[1] - 3), +m[1] + 2).join('\n') : '';
        throw new Error(`Shader compile failed: ${log}\n${at}`);
      }
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Link failed: ${gl.getProgramInfoLog(prog)}`);
    return { prog, loc: new Map() };
  }

  private program(type: string): Program {
    let p = this.programs.get(type);
    if (!p) {
      const def = LAYERS[type];
      if (!def) throw new Error(`Unknown layer type ${type}`);
      p = this.compile(buildFragment(def));
      this.programs.set(type, p);
    }
    return p;
  }

  /** Compile every layer program up front (avoids a hitch on first use). */
  warm(): void {
    for (const t of Object.keys(LAYERS)) this.program(t);
  }

  private u(p: Program, name: string): WebGLUniformLocation | null {
    if (!p.loc.has(name)) p.loc.set(name, this.gl.getUniformLocation(p.prog, name));
    return p.loc.get(name)!;
  }

  private makeBlueNoise(): WebGLTexture {
    const gl = this.gl;
    const bin = atob(BLUE_NOISE_B64);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, BLUE_NOISE_SIZE, BLUE_NOISE_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return tex;
  }

  private upload(src: TexImageSource, wrap: number, mean = true): GLTex {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    const { width: w, height: h } = sizeOf(src);
    // UNPACK_FLIP_Y is ignored for ImageBitmap, so remember whether rows were flipped
    const flipped = !(typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap);
    return { tex, w, h, mean: mean ? meanLuma(src) : 0.5, flipped };
  }

  /** Set the image to texture. A {width, height, color} object makes a flat plate (live UI). */
  setSource(src: SourceInput): void {
    const gl = this.gl;
    if (this.source) gl.deleteTexture(this.source.tex);
    this.source = null;
    this.sourceFill = null;
    if ('color' in src && typeof (src as { color?: unknown }).color === 'string') {
      const s = src as { width: number; height: number; color: string };
      this.sourceFill = hexToRgb(s.color);
      const c = new Uint8Array([255, 255, 255, 255]);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, c);
      this.source = { tex, w: s.width, h: s.height, mean: 1, flipped: true };
      return;
    }
    this.source = this.upload(src as TexImageSource, gl.CLAMP_TO_EDGE, false);
  }

  get sourceSize(): { width: number; height: number } | null {
    return this.source ? { width: this.source.w, height: this.source.h } : null;
  }

  /** Register an image (CC0 scan, user import) under a key usable in presets. */
  registerTexture(key: string, color: TexImageSource, height?: TexImageSource): void {
    const gl = this.gl;
    const old = this.textures.get(key);
    if (old) { gl.deleteTexture(old.color.tex); if (old.height) gl.deleteTexture(old.height.tex); }
    this.textures.set(key, {
      color: this.upload(color, gl.MIRRORED_REPEAT),
      height: height ? this.upload(height, gl.MIRRORED_REPEAT) : undefined,
    });
    this.failed.delete(key);
  }

  hasTexture(key: string): boolean { return this.textures.has(key); }

  private textureKeys(preset: Preset): string[] {
    const keys = new Set<string>();
    for (const l of preset.layers) {
      const def = LAYERS[l.type];
      if (!def || !l.enabled) continue;
      for (const p of def.params) if (p.kind === 'texture') {
        const k = String(l.params[p.key] ?? '');
        if (k && k !== 'procedural' && k !== 'none') keys.add(k);
      }
    }
    return [...keys];
  }

  /** True when every texture the preset references is loaded or known to be missing. */
  hasAllTextures(preset: Preset): boolean {
    return this.textureKeys(preset).every((k) => this.textures.has(k) || this.failed.has(k));
  }

  /** Load every texture a preset references. Missing ones fall back to procedural. */
  async loadTextures(preset: Preset): Promise<void> {
    await Promise.all(this.textureKeys(preset).map((k) => this.loadTexture(k)));
  }

  loadTexture(key: string): Promise<void> {
    if (this.textures.has(key) || this.failed.has(key)) return Promise.resolve();
    const existing = this.loading.get(key);
    if (existing) return existing;
    const r = this.resolve(key);
    if (!r) { this.failed.add(key); return Promise.resolve(); }
    const job = (async () => {
      try {
        const [c, h] = await Promise.all([loadBitmap(r.url), r.heightUrl ? loadBitmap(r.heightUrl).catch(() => undefined) : undefined]);
        this.registerTexture(key, c, h);
      } catch {
        this.failed.add(key);
      } finally {
        this.loading.delete(key);
      }
    })();
    this.loading.set(key, job);
    return job;
  }

  // -------------------------------------------------------------- targets

  private makeTarget(w: number, h: number, fmt: number, mips: boolean): Target {
    const gl = this.gl;
    const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, fmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    if (!ok) { gl.deleteFramebuffer(fbo); gl.deleteTexture(tex); throw new Error('Framebuffer incomplete'); }
    return { tex, fbo, w, h, levels, fmt };
  }

  private ensureTargets(w: number, h: number): void {
    const gl = this.gl;
    // half float below ~17 MP, 8-bit above so an 8K export fits in memory
    const fmt = this.floatOK && w * h <= 4200 * 4200 ? gl.RGBA16F : gl.RGBA8;
    const t = this.targets[0];
    if (t && t.w === w && t.h === h && t.fmt === fmt) return;
    this.freeTargets();
    this.base = this.makeTarget(w, h, gl.RGBA8, true);
    try {
      this.targets = [this.makeTarget(w, h, fmt, true), this.makeTarget(w, h, fmt, true)];
    } catch (e) {
      if (fmt !== gl.RGBA8) this.targets = [this.makeTarget(w, h, gl.RGBA8, true), this.makeTarget(w, h, gl.RGBA8, true)];
      else throw e;
    }
  }

  private freeTargets(): void {
    const gl = this.gl;
    for (const t of [...this.targets, ...(this.base ? [this.base] : [])]) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); }
    this.targets = [];
    this.base = null;
  }

  // --------------------------------------------------------------- render

  /** Seed for one layer: stable under reordering (type + occurrence + layer seed). */
  private layerSeed(preset: Preset, layer: Layer, occurrence: number, frame: number): number {
    const def = LAYERS[layer.type];
    const animated = !!def.animatable && layer.params.animate === true;
    return mix32(preset.seed, strHash(layer.type), occurrence, layer.seed ?? 0, animated ? frame + 1 : 0);
  }

  private runStack(preset: Preset, w: number, h: number, o: RenderOptions): Target {
    const frame = o.frame ?? 0, minUnit = o.minUnit ?? 0;
    const tv = o.tilt ?? 0;
    const tilt2: [number, number] = typeof tv === 'number' ? [tv, 0] : tv;
    const tilt = tilt2[0];
    const gl = this.gl;
    if (!this.source) throw new Error('No source set');
    this.ensureTargets(w, h);
    const [A, B] = this.targets;
    const base = this.base!;
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);

    // copy pass with cover-fit crop into the base target (kept for layers that read the original)
    gl.bindFramebuffer(gl.FRAMEBUFFER, base.fbo);
    const cp = this.copyProg;
    gl.useProgram(cp.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.source.tex);
    gl.uniform1i(this.u(cp, 'uSrc'), 1);
    gl.uniform2f(this.u(cp, 'uRes'), w, h);
    const sa = this.source.w / this.source.h, da = w / h;
    let crop: [number, number, number, number] = [0, 0, 1, 1];
    if (sa > da) { const cw = da / sa; crop = [(1 - cw) / 2, 0, cw, 1]; }
    else if (sa < da) { const ch = sa / da; crop = [0, (1 - ch) / 2, 1, ch]; }
    gl.uniform4f(this.u(cp, 'uCrop'), ...crop);
    const subj = mapSubject(o.subject, crop);
    gl.uniform3f(this.u(cp, 'uFill'), ...(this.sourceFill ?? [1, 1, 1]));
    gl.uniform1f(this.u(cp, 'uFillOn'), this.sourceFill ? 1 : 0);
    gl.uniform1f(this.u(cp, 'uSrcFlip'), this.source.flipped ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindTexture(gl.TEXTURE_2D, base.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    const active = preset.layers.filter((l) => l.enabled && LAYERS[l.type] && l.opacity > 0);
    let src = base, dst = A;
    const unit = Math.max(Math.min(w, h) / 1000, minUnit);
    const seen = new Map<string, number>();
    const occ = preset.layers.map((l) => { const n = seen.get(l.type) ?? 0; seen.set(l.type, n + 1); return n; });
    // on images with text, free-placed cutouts move to the nearest spot clear of it (or drop out)
    const textBoxes = Array.from({ length: subj.text.length / 4 }, (_, k) => ({ x: subj.text[k * 4] * w, y: subj.text[k * 4 + 1] * h, w: subj.text[k * 4 + 2] * w, h: subj.text[k * 4 + 3] * h }));
    for (let i = 0; i < active.length; i++) {
      const orig = active[i];
      let layer = orig;
      if (textBoxes.length && layer.type === 'cutout' && (layer.params.anchor ?? 'none') === 'none' && layer.params.shape !== 'strip') {
        const pp = { ...layer.params } as Record<string, unknown>;
        if (!placeClear(pp, w, h, textBoxes)) continue;
        layer = { ...layer, params: pp as typeof layer.params };
      }
      const def = LAYERS[layer.type];
      if (def.mips) { gl.bindTexture(gl.TEXTURE_2D, src.tex); gl.generateMipmap(gl.TEXTURE_2D); }
      const p = this.program(layer.type);
      gl.useProgram(p.prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, base.tex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.blue);
      gl.uniform1i(this.u(p, 'uPrev'), 0);
      gl.uniform1i(this.u(p, 'uSrc'), 1);
      gl.uniform1i(this.u(p, 'uBlue'), 2);
      gl.uniform1i(this.u(p, 'uTex'), 3);
      gl.uniform1i(this.u(p, 'uTexH'), 4);
      gl.uniform2f(this.u(p, 'uRes'), w, h);
      gl.uniform1f(this.u(p, 'uUnit'), unit);
      gl.uniform1ui(this.u(p, 'uSeed'), this.layerSeed(preset, orig, occ[preset.layers.indexOf(orig)], frame));
      gl.uniform1f(this.u(p, 'uFrame'), frame);
      gl.uniform1f(this.u(p, 'uTilt'), tilt);
      gl.uniform2f(this.u(p, 'uTilt2'), tilt2[0], tilt2[1]);
      gl.uniform4f(this.u(p, 'uFace'), ...subj.face);
      gl.uniform4f(this.u(p, 'uEyes'), ...subj.eyes);
      gl.uniform4f(this.u(p, 'uSubj'), ...subj.box);
      gl.uniform1f(this.u(p, 'uFaceOn'), subj.faceOn);
      gl.uniform1f(this.u(p, 'uSubjOn'), subj.boxOn);
      gl.uniform3f(this.u(p, 'uFocus'), ...subj.focus);
      gl.uniform2f(this.u(p, 'uBand'), ...subj.band);
      gl.uniform1i(this.u(p, 'uTextN'), subj.text.length / 4);
      if (subj.text.length) gl.uniform4fv(this.u(p, 'uText'), subj.text);
      gl.uniform1f(this.u(p, 'uOpacity'), layer.opacity);
      gl.uniform1i(this.u(p, 'uBlend'), Math.max(0, BLEND_MODES.indexOf(layer.blend)));
      let texOn = 0, texHOn = 0, mean = 0.5;
      for (const spec of def.params) {
        const v = layer.params[spec.key];
        const name = `u_${spec.key}`;
        switch (spec.kind) {
          case 'number': gl.uniform1f(this.u(p, name), Number(v)); break;
          case 'color': gl.uniform3f(this.u(p, name), ...hexToRgb(String(v))); break;
          case 'bool': gl.uniform1i(this.u(p, name), v ? 1 : 0); break;
          case 'select': gl.uniform1i(this.u(p, name), Math.max(0, spec.options.indexOf(String(v)))); break;
          case 'colors': {
            const list = (v as string[]).slice(0, Math.max(spec.max, 3));
            const n = Math.max(spec.max, 3);
            const flat = new Float32Array(n * 3);
            list.forEach((c, j) => flat.set(hexToRgb(c), j * 3));
            for (let j = list.length; j < n; j++) flat.set([1, 1, 1], j * 3);
            gl.uniform3fv(this.u(p, name), flat);
            gl.uniform1i(this.u(p, `${name}_n`), list.length);
            break;
          }
          case 'texture': {
            const t = this.textures.get(String(v));
            gl.activeTexture(gl.TEXTURE3);
            gl.bindTexture(gl.TEXTURE_2D, t ? t.color.tex : this.blue);
            gl.activeTexture(gl.TEXTURE4);
            gl.bindTexture(gl.TEXTURE_2D, t?.height ? t.height.tex : this.blue);
            if (t) { texOn = 1; mean = t.color.mean; texHOn = t.height ? 1 : 0; }
            gl.uniform1f(this.u(p, 'uTexAspect'), t ? t.color.w / t.color.h : 1);
            break;
          }
        }
      }
      if (!def.params.some((s) => s.kind === 'texture')) {
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.blue);
        gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.blue);
      }
      gl.uniform1f(this.u(p, 'uTexOn'), texOn);
      gl.uniform1f(this.u(p, 'uTexHOn'), texHOn);
      gl.uniform1f(this.u(p, 'uTexMean'), mean);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      src = dst;
      dst = dst === A ? B : A;
    }
    return src;
  }

  private outPass(from: Target, fbo: WebGLFramebuffer | null, w: number, h: number, dither: number, flip: boolean): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    const op = this.outProg;
    gl.useProgram(op.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, from.tex);
    gl.uniform1i(this.u(op, 'uPrev'), 0);
    gl.uniform1f(this.u(op, 'uDither'), dither);
    gl.uniform1f(this.u(op, 'uFlip'), flip ? 1 : 0);
    gl.uniform2f(this.u(op, 'uRes'), w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private dims(o: RenderOptions): [number, number] {
    const sw = this.source?.w ?? 1000, sh = this.source?.h ?? 1000;
    let w0 = o.width, h0 = o.height;
    if (w0 == null && h0 == null) { w0 = sw; h0 = sh; }
    else if (w0 == null) w0 = (h0! * sw) / sh;
    else if (h0 == null) h0 = (w0 * sh) / sw;
    let w = Math.max(1, Math.round(w0)), h = Math.max(1, Math.round(h0!));
    const m = this.maxSize;
    if (w > m || h > m) { const s = m / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
    return [w, h];
  }

  /** Render a preset to the engine canvas. Textures not yet loaded fall back to procedural. */
  render(presetIn: Preset | string, o: RenderOptions = {}): void {
    const preset = typeof presetIn === 'string' ? presetByName(presetIn) : presetIn;
    const [w, h] = this.dims(o);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const result = this.runStack(preset, w, h, o);
    this.outPass(result, null, w, h, o.dither ?? 1, false);
  }

  /** Load textures, then render. */
  async renderAsync(preset: Preset | string, o: RenderOptions = {}): Promise<void> {
    const p = typeof preset === 'string' ? presetByName(preset) : preset;
    await this.loadTextures(p);
    this.render(p, o);
  }

  /** Render and wait for the GPU, recording wall time in lastRenderMs. */
  renderTimed(preset: Preset | string, o: RenderOptions = {}): number {
    const t0 = performance.now();
    this.render(preset, o);
    const px = new Uint8Array(4);
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, px);
    this.lastRenderMs = performance.now() - t0;
    return this.lastRenderMs;
  }

  /**
   * Render off-screen at any size (up to the GPU limit) and return RGBA pixels, top row first.
   * The engine canvas is not resized, so this is the path for 4K/8K export.
   */
  renderPixels(presetIn: Preset | string, o: RenderOptions = {}): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
    const preset = typeof presetIn === 'string' ? presetByName(presetIn) : presetIn;
    const gl = this.gl;
    const [w, h] = this.dims(o);
    const result = this.runStack(preset, w, h, o);
    if (!this.outTarget || this.outTarget.w !== w || this.outTarget.h !== h) {
      if (this.outTarget) { gl.deleteFramebuffer(this.outTarget.fbo); gl.deleteTexture(this.outTarget.tex); }
      this.outTarget = this.makeTarget(w, h, gl.RGBA8, false);
    }
    this.outPass(result, this.outTarget.fbo, w, h, o.dither ?? 1, true);
    const data = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.outTarget.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { data, width: w, height: h };
  }

  /** Free the big buffers after an export. */
  trim(): void {
    const gl = this.gl;
    if (this.outTarget) { gl.deleteFramebuffer(this.outTarget.fbo); gl.deleteTexture(this.outTarget.tex); this.outTarget = null; }
    this.freeTargets();
  }

  dispose(): void {
    const gl = this.gl;
    this.trim();
    for (const p of this.programs.values()) gl.deleteProgram(p.prog);
    for (const t of this.textures.values()) { gl.deleteTexture(t.color.tex); if (t.height) gl.deleteTexture(t.height.tex); }
    if (this.source) gl.deleteTexture(this.source.tex);
    gl.deleteTexture(this.blue);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function sizeOf(src: TexImageSource): { width: number; height: number } {
  const s = src as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; displayWidth?: number; displayHeight?: number; width: number; height: number };
  return {
    width: s.naturalWidth || s.videoWidth || s.displayWidth || s.width,
    height: s.naturalHeight || s.videoHeight || s.displayHeight || s.height,
  };
}

function meanLuma(src: TexImageSource): number {
  try {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(16, 16) : Object.assign(document.createElement('canvas'), { width: 16, height: 16 });
    const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
    ctx.drawImage(src as CanvasImageSource, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return s / (256 * 255);
  } catch {
    return 0.5;
  }
}

async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

type Box = [number, number, number, number];
/** Map a subject from source uv into output uv through the cover-fit crop. */
function mapSubject(sub: Subject | undefined, crop: Box): { face: Box; eyes: Box; box: Box; faceOn: number; boxOn: number; focus: [number, number, number]; band: [number, number]; text: Float32Array } {
  const X = (x: number) => (x - crop[0]) / crop[2], Y = (y: number) => (y - crop[1]) / crop[3];
  const B = (b: { x: number; y: number; w: number; h: number }): Box => [X(b.x), Y(b.y), b.w / crop[2], b.h / crop[3]];
  const out = { face: [0, 0, 0, 0] as Box, eyes: [0, 0, 0, 0] as Box, box: [0, 0, 1, 1] as Box, faceOn: 0, boxOn: 0, focus: [0.5, 0.45, 0] as [number, number, number], band: [0.5, 0] as [number, number], text: new Float32Array(0) };
  if (!sub) return out;
  // a subject was given: with no face, anchored layers use focus and band or stay off
  out.focus[2] = sub.focus ? 1 : 2;
  if (sub.focus) { out.focus[0] = X(sub.focus[0]); out.focus[1] = Y(sub.focus[1]); }
  if (sub.band != null) out.band = [Y(sub.band), 1];
  if (sub.text?.length) {
    // the biggest lines matter most (headlines); at most 24
    const t = sub.text.slice().sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 24);
    out.text = new Float32Array(t.flatMap((b) => B(b)));
  }
  if (sub.face) {
    out.face = B(sub.face);
    out.faceOn = 1;
    const e = sub.eyes ?? [[sub.face.x + sub.face.w * 0.3, sub.face.y + sub.face.h * 0.4], [sub.face.x + sub.face.w * 0.7, sub.face.y + sub.face.h * 0.4]];
    out.eyes = [X(e[0][0]), Y(e[0][1]), X(e[1][0]), Y(e[1][1])];
  }
  if (sub.box) { out.box = B(sub.box); out.boxOn = 1; }
  return out;
}
