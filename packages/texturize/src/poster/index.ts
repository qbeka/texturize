// The poster: a face made into a texture print, built in the twelve steps of the reference reel.
// Pure Canvas2D, so it renders the same in the app, in a worker and in Node through the CLI.
//
//   const poster = new Poster();
//   poster.setPhoto(image, subject);
//   poster.draw(canvas);                       // the finished poster at the canvas size
//   poster.draw(canvas, { step: 6, t: 0.5 });  // halfway through the circles
import { blur, ctx2d, defaultCreateCanvas, finish, readable, img, rng, sizeOf, hexRgb, type CanvasLike, type CreateCanvas, type Ctx, type Source } from './canvas.js';
import { drawFilet, drawScanMask, maskOf, reliefSteps, threadsOnly, tintLace } from './lace.js';
import { damaskTile } from './damask.js';

export type { CanvasLike, CreateCanvas, Source } from './canvas.js';
export { filetMotif, drawFilet } from './lace.js';
export { guessFace, faceOrCentre } from './face.js';
export { damaskTile } from './damask.js';

export interface PosterCircle {
  /** Centre, as a fraction of the artboard width and height. */
  x: number; y: number;
  /** Radius as a fraction of the artboard width. */
  r: number;
  /** How much bigger the face is inside the circle. */
  zoom: number;
  /** Where the face sits inside the circle: 0, 0 puts the face centre at the circle centre; units are face widths. */
  dx: number; dy: number;
}

export interface PosterOptions {
  seed: number;
  title: string;
  headline: string;
  body: string;
  /** The word set vertically three times. */
  word: string;
  /** Pen strokes and damask tiles. */
  accent: string;
  /** 'filet' draws crochet lace; any other value names a scan added with setLace. */
  lace: string;
  /** Lace size: filet mesh pitch in thousandths of the width, or a scan's cover factor x 10. */
  laceScale: number;
  /** Strength of the lace relief on the skin, 0..1. */
  relief: number;
  /** Fine dot texture, 0..1. */
  dots: number;
  /** Paper grain in overlay, 0..1. */
  grain: number;
  /** Face framing: zoom 1 makes the face 62% of the width; x, y place its centre (fractions); rotate in degrees. */
  photo: { zoom: number; x: number; y: number; rotate: number };
  /** Turn single layers of the finished poster off, like hiding a layer in an editor. */
  layers: PosterLayers;
  circles: [PosterCircle, PosterCircle];
}

/** The layers of the finished poster, bottom to top under the lenses, then on top of them. */
export interface PosterLayers { pen: boolean; lace: boolean; dots: boolean; lenses: boolean; words: boolean; copy: boolean; tiles: boolean; grain: boolean }
export const POSTER_LAYERS = ['pen', 'lace', 'dots', 'lenses', 'words', 'copy', 'tiles', 'grain'] as const;

export interface PosterSubject {
  face?: { x: number; y: number; w: number; h: number };
  eyes?: [[number, number], [number, number]];
}

export const POSTER_DEFAULTS: PosterOptions = {
  seed: 7,
  title: '',
  headline: 'Even the sun envies the way she burns',
  body: 'There is something about her, a quiet kind of fire, a warmth that draws you in and a light that never asks to be seen',
  word: 'Sunburn',
  accent: '#d9262b',
  lace: 'filet',
  laceScale: 12,
  relief: 0.45,
  dots: 0.4,
  grain: 0.75,
  photo: { zoom: 1.2, x: 0.55, y: 0.43, rotate: 0 },
  layers: { pen: true, lace: true, dots: true, lenses: false, words: true, copy: true, tiles: true, grain: true },
  circles: [
    { x: 0.6, y: 0.39, r: 0.33, zoom: 1.3, dx: -0.26, dy: 0.06 },
    { x: 0.22, y: 0.42, r: 0.22, zoom: 1.2, dx: 0.3, dy: 0.18 },
  ],
};

/** The build, in the order the reel makes it. */
export const POSTER_STEPS = ['title', 'photo', 'pen', 'lace', 'mask', 'dots', 'circles', 'type', 'copy', 'tiles', 'grain', 'poster'] as const;
export type PosterStep = (typeof POSTER_STEPS)[number];
export interface PosterState { step: number; t: number }
export const POSTER_FINAL: PosterState = { step: POSTER_STEPS.length - 1, t: 1 };

/** Print size the app exports: 8 x 10 in at 300 dpi. */
export const POSTER_PRINT = { width: 2400, height: 3000, mm: [203.2, 254] as [number, number] };

export interface PosterFonts { sans: string; mono: string }
const FONTS: PosterFonts = {
  sans: '"Inter Variable", Inter, "Helvetica Neue", Helvetica, Arial, sans-serif',
  mono: '"Geist Mono Variable", "Geist Mono", ui-monospace, Menlo, monospace',
};

type Box = { x: number; y: number; w: number; h: number };
export interface PosterLayout {
  W: number; H: number; unit: number;
  circles: { cx: number; cy: number; r: number }[];
  guideX: number;
  words: (Box & { bold: boolean; down: boolean })[];
  copy: Box & { headline: string[]; body: string[]; hSize: number; bSize: number; hLead: number; bLead: number; split: number };
  tiles: Box[];
  title: Box;
  face: { cx: number; cy: number; w: number };
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const out = (t: number) => 1 - (1 - t) ** 3;
const back = (t: number) => { const c = 1.5; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };

export interface PosterInit {
  createCanvas?: CreateCanvas;
  options?: Partial<PosterOptions>;
  fonts?: Partial<PosterFonts>;
}

export class Poster {
  options: PosterOptions;
  fonts: PosterFonts;
  private create: CreateCanvas;
  private photo: Source | null = null;
  private subject: PosterSubject = {};
  private scans = new Map<string, Source>();
  private cache = new Map<string, { key: string; v: unknown }>();
  private base: CanvasLike | null = null;

  constructor(o: PosterInit = {}) {
    this.create = o.createCanvas ?? defaultCreateCanvas;
    this.options = mergeOptions(POSTER_DEFAULTS, o.options ?? {});
    this.fonts = { ...FONTS, ...o.fonts };
  }

  /** The photo and, if you have it, where the face and eyes are (fractions of the photo). */
  setPhoto(src: Source, subject: PosterSubject = {}) {
    this.photo = src;
    this.subject = subject;
    this.cache.clear();
  }
  get hasPhoto() { return !!this.photo; }

  /** Register a lace scan (lace photographed on a dark ground) under a name for options.lace. */
  setLace(name: string, scan: Source) {
    this.scans.set(name, scan);
    if (this.options.lace === name) this.cache.delete('mask');
  }
  get laces() { return ['filet', ...this.scans.keys()]; }

  set(o: Partial<PosterOptions>) { this.options = mergeOptions(this.options, o); }

  private memo<T>(name: string, key: string, make: () => T): T {
    const hit = this.cache.get(name);
    if (hit && hit.key === key) return hit.v as T;
    const v = make();
    this.cache.set(name, { key, v });
    return v;
  }

  // ------------------------------------------------------------------ geometry

  /** Where the face lands and how the photo maps onto the artboard. */
  private framing(W: number, H: number) {
    const [sw, sh] = this.photo ? sizeOf(this.photo) : [W, H];
    const f = this.subject.face ?? { x: 0.3, y: 0.2, w: 0.4, h: 0.3 };
    const o = this.options.photo;
    let s = (0.62 * W * o.zoom) / Math.max(1, f.w * sw);
    // never leave the artboard uncovered
    s = Math.max(s, W / sw, H / sh);
    const fx = (f.x + f.w / 2) * sw, fy = (f.y + f.h / 2) * sh;
    let tx = o.x * W - fx * s, ty = o.y * H - fy * s;
    if (!o.rotate) {
      tx = clamp(tx, W - sw * s, 0);
      ty = clamp(ty, H - sh * s, 0);
    }
    const map = (u: number, v: number): [number, number] => {
      const x = u * sw * s + tx, y = v * sh * s + ty;
      if (!o.rotate) return [x, y];
      const a = (o.rotate * Math.PI) / 180, cx = o.x * W, cy = o.y * H, dx = x - cx, dy = y - cy;
      return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
    };
    const [cx, cy] = map(f.x + f.w / 2, f.y + f.h / 2);
    return { s, tx, ty, sw, sh, map, face: { cx, cy, w: f.w * sw * s } };
  }

  /** Measured layout of everything on the artboard, for drawing and for the app's handles and guides. */
  layout(W: number, H: number, g?: Ctx): PosterLayout {
    const u = W / 1000, o = this.options;
    const scratch = g ?? ctx2d(this.create(4, 4));
    const fr = this.framing(W, H);
    const m = 25 * u;
    const copyW = 172 * u;
    const hSize = 12.4 * u, bSize = 9.6 * u, hLead = hSize * 1.15, bLead = bSize * 1.5;
    scratch.font = `italic 800 ${hSize}px ${this.fonts.sans}`;
    const headline = wrap(scratch, o.headline.toUpperCase(), copyW, hSize * 0.04);
    scratch.font = `400 ${bSize}px ${this.fonts.mono}`;
    const body = wrap(scratch, o.body.toUpperCase(), copyW, bSize * 0.12);
    const tile = 76 * u, gap = 3.5 * u;
    const tilesTop = H - m * 0.8 - tile * 2 - gap;
    const copyH = headline.length * hLead + 6 * u + body.length * bLead;
    const copyTop = Math.max(H * 0.62, tilesTop - 16 * u - copyH);
    const guideX = m + copyW + 30 * u;
    const wordLen = (bold: boolean) => {
      const size = (bold ? 15 : 10) * u;
      scratch.font = `${bold ? 800 : 500} ${size}px ${this.fonts.sans}`;
      return trackedWidth(scratch, o.word.toUpperCase(), size * (bold ? 0.12 : 0.9));
    };
    const lw = wordLen(false), bw = wordLen(true);
    const words = [
      { x: guideX - 5 * u, y: H * 0.29, w: 10 * u, h: lw, bold: false, down: true },
      { x: guideX - 5 * u, y: copyTop, w: 10 * u, h: lw, bold: false, down: true },
      { x: guideX - 7.5 * u, y: H - m * 0.8 - bw, w: 15 * u, h: bw, bold: true, down: false },
    ];
    const tiles: Box[] = [];
    for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) tiles.push({ x: m + c * (tile + gap), y: tilesTop + r * (tile + gap), w: tile, h: tile });
    scratch.font = `700 ${52 * u}px ${this.fonts.sans}`;
    const tw = scratch.measureText(o.title).width + 52 * u * 1.3;
    return {
      W, H, unit: u,
      circles: o.circles.map((c) => ({ cx: c.x * W, cy: c.y * H, r: c.r * W })),
      guideX,
      words,
      copy: { x: m, y: copyTop, w: copyW, h: copyH, headline, body, hSize, bSize, hLead, bLead, split: headline.length * hLead + 6 * u },
      tiles,
      title: { x: (W - tw) / 2, y: H * 0.46 - 40 * u, w: tw, h: 60 * u },
      face: fr.face,
    };
  }

  // ------------------------------------------------------------------ layers (cached)

  private photoLayer(W: number, H: number): CanvasLike {
    const o = this.options.photo;
    return this.memo('photo', `${W}x${H}:${o.zoom}:${o.x}:${o.y}:${o.rotate}`, () => {
      const c = this.create(W, H), g = ctx2d(c);
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
      if (!this.photo) return c;
      const fr = this.framing(W, H);
      g.save();
      if (o.rotate) {
        const cx = o.x * W, cy = o.y * H;
        g.translate(cx, cy); g.rotate((o.rotate * Math.PI) / 180); g.translate(-cx, -cy);
      }
      g.imageSmoothingQuality = 'high';
      g.drawImage(img(this.photo), fr.tx, fr.ty, fr.sw * fr.s, fr.sh * fr.s);
      // a print grade: the photo over itself in overlay lifts contrast and colour the way the
      // poster's ink does, without touching a white backdrop
      g.globalCompositeOperation = 'overlay';
      g.globalAlpha = 0.28;
      g.drawImage(img(this.photo), fr.tx, fr.ty, fr.sw * fr.s, fr.sh * fr.s);
      g.restore();
      return c;
    });
  }

  private laceMask(W: number, H: number): CanvasLike {
    const o = this.options;
    return this.memo('mask', `${W}x${H}:${o.lace}:${o.laceScale}:${o.seed}`, () => {
      const c = readable(this.create(W, H));
      const scan = o.lace !== 'filet' ? this.scans.get(o.lace) : undefined;
      if (scan) drawScanMask(c, scan, o.laceScale / 10);
      else drawFilet(this.create, c, { cell: Math.max(3, (o.laceScale * W) / 1000), seed: o.seed, ox: W * 0.13, oy: H * 0.07 });
      return c;
    });
  }

  /** Where the person is: 1 on skin, hair and clothes, 0 on a white or flat pale backdrop. */
  private subjectMask(W: number, H: number): CanvasLike {
    const ph = this.photoLayer(W, H);
    return this.memo('subject', `${W}x${H}:${this.cache.get('photo')?.key}`, () => {
      const sw = Math.max(8, Math.round(W / 8)), sh = Math.max(8, Math.round(H / 8));
      const small = readable(this.create(sw, sh)), sg = ctx2d(small);
      sg.drawImage(img(ph), 0, 0, sw, sh);
      const im = sg.getImageData(0, 0, sw, sh), d = im.data;
      const m = new Float32Array(sw * sh);
      for (let i = 0; i < m.length; i++) {
        const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
        const l = (r * 0.299 + gg * 0.587 + b * 0.114) / 255, sat = (Math.max(r, gg, b) - Math.min(r, gg, b)) / 255;
        m[i] = Math.max(clamp((0.93 - l) / 0.1), clamp((sat - 0.06) / 0.1));
      }
      const bl = blur(m, sw, sh, 1, 2);
      for (let i = 0; i < m.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 0; d[i * 4 + 3] = Math.round(clamp(bl[i]) * 255); }
      sg.putImageData(im, 0, 0);
      const c = this.create(W, H), g = ctx2d(c);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img(small), 0, 0, W, H);
      return c;
    });
  }

  private reliefKey(W: number, H: number) {
    const o = this.options;
    this.photoLayer(W, H);
    return `${W}x${H}:${o.lace}:${o.laceScale}:${o.seed}:${o.relief}:${this.cache.get('photo')?.key}`;
  }

  private *reliefSteps(W: number, H: number): Generator<void, { hi: CanvasLike; lo: CanvasLike }> {
    const mask = this.laceMask(W, H);
    yield;
    const r = yield* reliefSteps(this.create, maskOf(mask), W, H, Math.max(1, (1.1 * W) / 1000), this.options.relief);
    // the lace was scaled over the person, so it ends where the backdrop starts
    const sm = this.subjectMask(W, H);
    for (const c of [r.hi, r.lo]) { const g = ctx2d(c); g.globalCompositeOperation = 'destination-in'; g.drawImage(img(sm), 0, 0); g.globalCompositeOperation = 'source-over'; }
    return r;
  }

  private reliefLayer(W: number, H: number): { hi: CanvasLike; lo: CanvasLike } {
    return this.memo('relief', this.reliefKey(W, H), () => finish(this.reliefSteps(W, H)));
  }

  /**
   * Build every cached layer for a size a little at a time. Step through it between frames (for
   * example a few milliseconds per frame) so the first draw of each step never stalls an animation.
   */
  *warm(W: number, H: number): Generator<void, void> {
    this.photoLayer(W, H); yield;
    this.subjectMask(W, H); yield;
    this.laceMask(W, H); yield;
    const rk = this.reliefKey(W, H);
    if (this.cache.get('relief')?.key !== rk) { const v = yield* this.reliefSteps(W, H); this.cache.set('relief', { key: rk, v }); }
    yield;
    this.dotLayer(W, H); yield;
    const gk = this.grainKey(W, H);
    if (this.cache.get('grain')?.key !== gk) { const v = yield* this.grainSteps(W, H); this.cache.set('grain', { key: gk, v }); }
    yield;
    const L = this.layout(W, H);
    this.tile(L.tiles[0].w);
    const mk = this.cache.get('mask')!.key, mask = this.laceMask(W, H);
    this.memo('laceTint', mk, () => tintLace(this.create, mask)); yield;
    this.memo('laceThreads', mk, () => threadsOnly(this.create, mask));
  }

  /** Fine dots, a halftone that only lands on the skin and not on the white backdrop. */
  private dotLayer(W: number, H: number): CanvasLike {
    const ph = this.photoLayer(W, H);
    return this.memo('dots', `${W}x${H}:${this.cache.get('photo')?.key}:${this.options.seed}`, () => {
      const c = this.create(W, H), g = ctx2d(c);
      const sw = Math.max(8, Math.round(W / 6)), sh = Math.max(8, Math.round(H / 6));
      const small = readable(this.create(sw, sh)), sg = ctx2d(small);
      sg.drawImage(img(ph), 0, 0, sw, sh);
      const px = sg.getImageData(0, 0, sw, sh).data;
      const u = W / 1000, pitch = 9.5 * u;
      const r0 = rng(this.options.seed * 31 + 5);
      g.fillStyle = 'rgb(122, 58, 42)';
      for (let y = pitch / 2, row = 0; y < H; y += pitch * 0.866, row++) {
        for (let x = (row % 2) * pitch / 2; x < W; x += pitch) {
          const i = (Math.min(sh - 1, Math.floor((y / H) * sh)) * sw + Math.min(sw - 1, Math.floor((x / W) * sw))) * 4;
          const l = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) / 255;
          const sat = (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2])) / 255;
          const skin = clamp((0.95 - l) / 0.12) * clamp(sat / 0.12);
          if (skin <= 0.02) continue;
          const rad = pitch * (0.1 + 0.1 * (1 - l)) * (0.85 + r0() * 0.3);
          g.globalAlpha = skin;
          g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
        }
      }
      return c;
    });
  }

  private grainKey(W: number, H: number) { return `${W}x${H}:${this.options.seed}`; }

  private *grainSteps(W: number, H: number): Generator<void, CanvasLike> {
    const c = this.create(W, H), g = ctx2d(c);
    // grey paper: per-pixel tooth and a slow blotch, centred a little under mid grey
    const im = g.createImageData(W, H), d = im.data;
    const r = rng(this.options.seed * 7 + 1);
    const bw = Math.ceil(W / 48) + 2, bh = Math.ceil(H / 48) + 2;
    const blot = Float32Array.from({ length: bw * bh }, () => r() - 0.5);
    const band = Math.max(8, Math.floor(80000 / W));
    for (let y = 0; y < H; y++) {
      const by = y / 48, y0 = Math.floor(by), fy = by - y0;
      for (let x = 0; x < W; x++) {
        const bx = x / 48, x0 = Math.floor(bx), fx = bx - x0;
        const a = blot[y0 * bw + x0], b = blot[y0 * bw + x0 + 1], cc = blot[(y0 + 1) * bw + x0], dd = blot[(y0 + 1) * bw + x0 + 1];
        const slow = a + (b - a) * fx + (cc - a + (a - b - cc + dd) * fx) * fy;
        const n = (r() + r() + r() - 1.5) * 0.9;
        const v = 122 + n * 78 + slow * 30;
        const o = (y * W + x) * 4;
        d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
      }
      if (y % band === band - 1) yield;
    }
    g.putImageData(im, 0, 0);
    return c;
  }

  private grainLayer(W: number, H: number): CanvasLike {
    return this.memo('grain', this.grainKey(W, H), () => finish(this.grainSteps(W, H)));
  }

  private tile(px: number): CanvasLike {
    const o = this.options;
    return this.memo('tile', `${Math.round(px)}:${o.accent}:${o.seed}`, () => damaskTile(this.create, { size: px, ink: o.accent, seed: o.seed }));
  }

  // ------------------------------------------------------------------ drawing

  /** Draw only the framed photo, for a before and after compare. */
  drawPhoto(target: CanvasLike) {
    ctx2d(target).drawImage(img(this.photoLayer(target.width, target.height)), 0, 0);
  }

  /**
   * Render to a canvas at its own size. `state` stops the build partway (default: the finished poster).
   * `draft` skips the relief and dots, which depend on where the photo sits, for frames while it moves.
   */
  draw(target: CanvasLike, state: PosterState = POSTER_FINAL, draft = false) {
    const W = target.width, H = target.height, g = ctx2d(target), o = this.options, u = W / 1000;
    const S = Math.round(state.step), T = clamp(state.t);
    const p = (k: number) => (S > k ? 1 : S === k ? T : 0);
    const L = this.layout(W, H, g);
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);

    // the face layer, which the circles repeat: photo, pen, lace relief, dots
    if (!this.base || this.base.width !== W || this.base.height !== H) this.base = this.create(W, H);
    const b = ctx2d(this.base);
    b.globalAlpha = 1; b.globalCompositeOperation = 'source-over';
    b.drawImage(img(this.photoLayer(W, H)), 0, 0);
    const on = o.layers;
    if (on.pen && p(2) > 0) this.drawBrows(b, W, H, p(2));
    if (!draft && on.lace && o.relief > 0 && (S >= 5 || (S === 4 && T >= 0.75))) {
      const rl = this.reliefLayer(W, H);
      b.globalCompositeOperation = 'multiply'; b.drawImage(img(rl.lo), 0, 0);
      b.globalCompositeOperation = 'screen'; b.drawImage(img(rl.hi), 0, 0);
      b.globalCompositeOperation = 'source-over';
    }
    if (!draft && on.dots && p(5) > 0 && o.dots > 0) {
      b.globalCompositeOperation = 'multiply';
      b.globalAlpha = o.dots * 0.4 * out(p(5));
      b.drawImage(img(this.dotLayer(W, H)), 0, 0);
      b.globalCompositeOperation = 'source-over'; b.globalAlpha = 1;
    }

    // 0-1: the photo slides in from the right edge
    const slide = S === 0 ? 0.72 - 0.3 * ease(T) : S === 1 ? 0.42 * (1 - ease(T)) : 0;
    g.drawImage(img(this.base), slide * W, 0);

    // 3: the scan is carried in, dropped and scaled up over the face
    // 4: colour range on the holes, invert, the selection becomes a mask, then fill goes to 0%
    if ((S === 3 && T >= 0.3) || (S === 4 && T < 0.75)) {
      const mask = this.laceMask(W, H);
      const s = S === 3 ? 0.4 + 0.6 * ease(clamp((T - 0.3) / 0.7)) : 1;
      const cx = L.face.cx, cy = L.face.cy;
      g.save();
      g.translate(cx, cy); g.scale(s, s); g.translate(-cx, -cy);
      if (S === 3 || T < 0.5) {
        const side = Math.max(W, H) * 1.5;
        g.beginPath(); g.rect(cx - side / 2, cy - side / 2, side, side); g.clip();
        g.drawImage(img(this.memo('laceTint', this.cache.get('mask')!.key, () => tintLace(this.create, mask))), 0, 0);
      } else g.drawImage(img(this.memo('laceThreads', this.cache.get('mask')!.key, () => threadsOnly(this.create, mask))), 0, 0);
      g.restore();
    }

    // 6: two lenses, each holding a bigger copy of the same face
    if (on.lenses && p(6) > 0) {
      const k = [back(clamp(p(6) / 0.5)), back(clamp((p(6) - 0.5) / 0.5))];
      o.circles.forEach((c, i) => { if (k[i] > 0) this.drawCircle(g, this.base!, c, W, H, k[i], L.face); });
    }

    // the title card sits on top until the lace is masked
    if (S <= 3 && this.options.title) this.drawTitle(g, L, u);

    // 7: the word on its guide, twice light and once bold
    if (on.words && p(7) > 0) this.drawWords(g, L, u, p(7));
    // 8: headline and body
    if (on.copy && p(8) > 0) this.drawCopy(g, L, u, p(8));
    // 9: one tile dropped and sized, then duplicated
    if (on.tiles && p(9) > 0) this.drawTiles(g, L, p(9));

    // 10: grey paper laid over everything, then set to overlay
    if (on.grain && p(10) > 0 && o.grain > 0) {
      const gr = this.grainLayer(W, H);
      if (S === 10 && T < 0.45) {
        g.drawImage(img(gr), 0, 0);
        g.fillStyle = 'rgba(28, 28, 28, 0.55)'; g.fillRect(0, 0, W, H);
      } else {
        g.globalCompositeOperation = 'overlay';
        g.globalAlpha = o.grain;
        g.drawImage(img(gr), 0, 0);
        // a printed sheet: the whites go warm and the reds lose a little of their screen glow
        g.globalCompositeOperation = 'multiply';
        g.globalAlpha = o.grain * 0.5;
        g.fillStyle = '#f2e6da'; g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      }
    }
    g.restore();
  }

  /** The two pen strokes over the brows, each from its inner end to its outer end, in artboard px. */
  browLines(W: number, H: number): [[number, number], [number, number]][] {
    const fr = this.framing(W, H);
    const f = this.subject.face ?? { x: 0.3, y: 0.2, w: 0.4, h: 0.3 };
    const eyes = this.subject.eyes ?? [[f.x + f.w * 0.32, f.y + f.h * 0.42], [f.x + f.w * 0.68, f.y + f.h * 0.42]];
    const [a, b] = eyes.map(([x, y]) => fr.map(x, y));
    const ex = b[0] - a[0], ey = b[1] - a[1], d = Math.hypot(ex, ey) || 1;
    const ax = ex / d, ay = ey / d, nx = ay, ny = -ax; // n points up the face
    return ([[-1, a], [1, b]] as const).map(([side, eye]) => [
      [eye[0] - side * ax * d * 0.2 + nx * d * 0.3, eye[1] - side * ay * d * 0.2 + ny * d * 0.3],
      [eye[0] + side * ax * d * 0.48 + nx * d * 0.5, eye[1] + side * ay * d * 0.48 + ny * d * 0.5],
    ]);
  }

  private drawBrows(g: Ctx, W: number, H: number, t: number) {
    const lines = this.browLines(W, H);
    const [[i0, o0], [i1]] = lines;
    void i1;
    const d = Math.hypot(o0[0] - i0[0], o0[1] - i0[1]) / 0.72;
    const r = rng(this.options.seed * 13 + 3);
    const width = Math.max(1.2, d * 0.035);
    g.save();
    g.fillStyle = this.options.accent;
    g.globalAlpha = 0.94;
    // left stroke first, then the right; each draws in its half of t
    lines.forEach(([inner, outer], k) => {
      const local = clamp(k === 0 ? t / 0.5 : (t - 0.5) / 0.5);
      if (local <= 0) return;
      const tx0 = outer[0] - inner[0], ty0 = outer[1] - inner[1], tl0 = Math.hypot(tx0, ty0) || 1;
      // bow up, away from the eye
      let nx = ty0 / tl0, ny = -tx0 / tl0;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const bow = d * 0.05;
      const n = 24, pts: [number, number, number][] = [];
      for (let i = 0; i <= n * local; i++) {
        const s = i / n;
        const x = inner[0] + tx0 * s + nx * bow * Math.sin(Math.PI * s) + (r() - 0.5) * d * 0.006;
        const y = inner[1] + ty0 * s + ny * bow * Math.sin(Math.PI * s) + (r() - 0.5) * d * 0.006;
        // felt tip: full in the run, thinner where it lands and lifts
        pts.push([x, y, width * (0.55 + 0.45 * Math.sin(Math.PI * clamp(s * 1.15))) * (0.9 + r() * 0.2)]);
      }
      if (pts.length < 2) return;
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const [x, y, w] = pts[i], [x2, y2] = pts[Math.min(pts.length - 1, i + 1)], [x1, y1] = pts[Math.max(0, i - 1)];
        const tx = x2 - x1, ty = y2 - y1, tl = Math.hypot(tx, ty) || 1;
        if (i) g.lineTo(x - (ty / tl) * w / 2, y + (tx / tl) * w / 2); else g.moveTo(x - (ty / tl) * w / 2, y + (tx / tl) * w / 2);
      }
      for (let i = pts.length - 1; i >= 0; i--) {
        const [x, y, w] = pts[i], [x2, y2] = pts[Math.min(pts.length - 1, i + 1)], [x1, y1] = pts[Math.max(0, i - 1)];
        const tx = x2 - x1, ty = y2 - y1, tl = Math.hypot(tx, ty) || 1;
        g.lineTo(x + (ty / tl) * w / 2, y - (tx / tl) * w / 2);
      }
      g.closePath(); g.fill();
    });
    g.restore();
  }

  private drawCircle(g: Ctx, base: CanvasLike, c: PosterCircle, W: number, H: number, k: number, face: PosterLayout['face']) {
    const cx = c.x * W, cy = c.y * H, R = Math.max(0.5, c.r * W * k), u = W / 1000;
    g.save();
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
    g.save();
    g.translate(cx + c.dx * face.w, cy + c.dy * face.w); g.scale(c.zoom, c.zoom); g.translate(-face.cx, -face.cy);
    g.drawImage(img(base), 0, 0);
    g.restore();
    // a soft, thin shadow inside the rim, and the rim catching light
    const rim = g.createRadialGradient(cx, cy, Math.max(0, R - 14 * u), cx, cy, R);
    rim.addColorStop(0, 'rgba(70, 30, 18, 0)');
    rim.addColorStop(0.75, 'rgba(70, 30, 18, 0.08)');
    rim.addColorStop(1, 'rgba(70, 30, 18, 0.32)');
    g.fillStyle = rim; g.fillRect(cx - R, cy - R, R * 2, R * 2);
    g.restore();
    g.save();
    g.lineWidth = Math.max(0.6, 1.1 * u);
    g.strokeStyle = 'rgba(255, 246, 236, 0.5)';
    g.beginPath(); g.arc(cx, cy, Math.max(0, R - 1.2 * u), Math.PI * 0.95, Math.PI * 1.75); g.stroke();
    g.strokeStyle = 'rgba(60, 26, 16, 0.4)';
    g.lineWidth = Math.max(0.5, 0.8 * u);
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
    g.restore();
  }

  private drawTitle(g: Ctx, L: PosterLayout, u: number) {
    const size = 52 * u, o = this.options;
    g.save();
    g.font = `700 ${size}px ${this.fonts.sans}`;
    g.fillStyle = '#111';
    g.textBaseline = 'alphabetic';
    const y = L.title.y + 40 * u;
    const w = g.measureText(o.title).width;
    let x = L.title.x;
    g.fillText(o.title, x, y);
    x += w + size * 0.22;
    // three small marks after the words: a ring with a pip, a raised ring, a dot
    g.lineWidth = size * 0.06;
    g.strokeStyle = '#3a3a3a'; g.fillStyle = '#3a3a3a';
    g.beginPath(); g.arc(x + size * 0.16, y - size * 0.2, size * 0.15, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(x + size * 0.16, y - size * 0.2, size * 0.055, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(x + size * 0.5, y - size * 0.52, size * 0.085, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(x + size * 0.78, y - size * 0.24, size * 0.05, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  /** Whether the photo under a box is dark, so type set there needs light ink to read. */
  private darkUnder(b: Box, W: number, H: number): boolean {
    const o = this.options.photo;
    return this.memo(`ground:${Math.round(b.x)}:${Math.round(b.y)}`, `${W}x${H}:${o.zoom}:${o.x}:${o.y}:${o.rotate}:${Math.round(b.w)}:${Math.round(b.h)}`, () => {
      const c = readable(this.create(6, 6)), g = ctx2d(c);
      g.drawImage(img(this.photoLayer(W, H)), b.x, b.y, Math.max(1, b.w), Math.max(1, b.h), 0, 0, 6, 6);
      const d = g.getImageData(0, 0, 6, 6).data;
      let l = 0;
      for (let i = 0; i < d.length; i += 4) l += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      return l / 36 < 110;
    });
  }

  private drawWords(g: Ctx, L: PosterLayout, u: number, t: number) {
    const word = this.options.word.toUpperCase();
    L.words.forEach((wd, i) => {
      const local = clamp(t * 3 - i);
      if (local <= 0) return;
      const n = Math.ceil(word.length * local);
      const size = (wd.bold ? 15 : 10) * u;
      g.save();
      g.font = `${wd.bold ? 800 : 500} ${size}px ${this.fonts.sans}`;
      const dark = this.darkUnder(wd, g.canvas.width, g.canvas.height);
      g.fillStyle = dark ? (wd.bold ? '#f4efe9' : 'rgba(244, 239, 233, 0.72)') : wd.bold ? '#121212' : 'rgba(40, 36, 34, 0.62)';
      g.textBaseline = 'middle';
      const cx = wd.x + wd.w / 2;
      if (wd.down) { g.translate(cx, wd.y); g.rotate(Math.PI / 2); }
      else { g.translate(cx, wd.y + wd.h); g.rotate(-Math.PI / 2); }
      drawTracked(g, word.slice(0, n), 0, 0, size * (wd.bold ? 0.12 : 0.9));
      g.restore();
    });
  }

  private drawCopy(g: Ctx, L: PosterLayout, u: number, t: number) {
    const c = L.copy;
    const all = [...c.headline, ...c.body].reduce((n, l) => n + l.length + 1, 0);
    let budget = t >= 1 ? Infinity : Math.ceil(all * t);
    const dark = this.darkUnder(c, g.canvas.width, g.canvas.height);
    g.save();
    g.fillStyle = dark ? '#f4efe9' : '#141414';
    g.textBaseline = 'alphabetic';
    g.font = `italic 800 ${c.hSize}px ${this.fonts.sans}`;
    c.headline.forEach((line, i) => {
      if (budget <= 0) return;
      const s = line.slice(0, budget); budget -= line.length + 1;
      drawTracked(g, s, c.x, c.y + c.hSize * 0.9 + i * c.hLead, c.hSize * 0.04);
    });
    g.font = `400 ${c.bSize}px ${this.fonts.mono}`;
    g.fillStyle = dark ? 'rgba(244, 239, 233, 0.9)' : 'rgba(30, 28, 26, 0.86)';
    c.body.forEach((line, i) => {
      if (budget <= 0) return;
      const s = line.slice(0, budget); budget -= line.length + 1;
      const y = c.y + c.split + c.bSize * 0.9 + i * c.bLead;
      // justified, except the last line
      const last = i === c.body.length - 1 || s.length < line.length;
      drawJustified(g, s, c.x, y, c.w, c.bSize * 0.12, last);
    });
    g.restore();
  }

  private drawTiles(g: Ctx, L: PosterLayout, t: number) {
    const tile = this.tile(L.tiles[0].w);
    L.tiles.forEach((b, i) => {
      // the first is dropped and dragged to size; the others are duplicates that snap in
      let s = 1;
      if (i === 0) s = 0.45 + 0.55 * out(clamp(t / 0.4));
      else if (t < 0.4 + i * 0.15) return;
      g.drawImage(img(tile), b.x, b.y, b.w * s, b.h * s);
    });
  }
}

// ------------------------------------------------------------------ text helpers

function trackedWidth(g: Ctx, s: string, track: number): number {
  let w = 0;
  for (const ch of s) w += g.measureText(ch).width + track;
  return Math.max(0, w - track);
}

function drawTracked(g: Ctx, s: string, x: number, y: number, track: number) {
  for (const ch of s) { g.fillText(ch, x, y); x += g.measureText(ch).width + track; }
}

function drawJustified(g: Ctx, s: string, x: number, y: number, width: number, track: number, last: boolean) {
  const words = s.split(' ').filter(Boolean);
  if (last || words.length < 2) { drawTracked(g, s, x, y, track); return; }
  const ws = words.map((w) => trackedWidth(g, w, track));
  const gap = (width - ws.reduce((a, b) => a + b, 0)) / (words.length - 1);
  let cx = x;
  words.forEach((w, i) => { drawTracked(g, w, cx, y, track); cx += ws[i] + gap; });
}

function wrap(g: Ctx, text: string, width: number, track: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && trackedWidth(g, next, track) > width) { lines.push(cur); cur = w; }
    else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

function mergeOptions(a: PosterOptions, b: Partial<PosterOptions>): PosterOptions {
  const c = b.circles;
  return {
    ...a, ...b,
    photo: { ...a.photo, ...(b.photo ?? {}) },
    layers: { ...a.layers, ...(b.layers ?? {}) },
    circles: c ? [{ ...a.circles[0], ...c[0] }, { ...a.circles[1], ...c[1] }] : [{ ...a.circles[0] }, { ...a.circles[1] }],
  };
}

/** Render the finished poster (or a build state) into a new canvas. */
export function renderPoster(photo: Source, o: { width?: number; height?: number; subject?: PosterSubject; options?: Partial<PosterOptions>; state?: PosterState; createCanvas?: CreateCanvas; fonts?: Partial<PosterFonts>; laces?: Record<string, Source> } = {}): CanvasLike {
  const poster = new Poster({ createCanvas: o.createCanvas, options: o.options, fonts: o.fonts });
  for (const [k, v] of Object.entries(o.laces ?? {})) poster.setLace(k, v);
  poster.setPhoto(photo, o.subject);
  const w = o.width ?? POSTER_PRINT.width, h = o.height ?? Math.round((w * 5) / 4);
  const c = (o.createCanvas ?? defaultCreateCanvas)(w, h);
  poster.draw(c, o.state);
  return c;
}

/** Options as a short string for a share link, and back. Only values that differ from the defaults are kept. */
export function encodePosterOptions(o: PosterOptions): string {
  const diff: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (JSON.stringify(v) !== JSON.stringify((POSTER_DEFAULTS as unknown as Record<string, unknown>)[k])) diff[k] = v;
  const json = JSON.stringify(diff);
  const b64 = btoa(unescape(encodeURIComponent(json)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodePosterOptions(s: string): Partial<PosterOptions> {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(escape(atob(b64)));
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? sanitizePosterOptions(v) : {};
  } catch { return {}; }
}

/** Keep only known, well-typed poster options from untrusted JSON, clamped to their ranges. */
export function sanitizePosterOptions(v: Record<string, unknown>): Partial<PosterOptions> {
  const o: Partial<PosterOptions> = {};
  const str = (k: keyof PosterOptions, max = 400) => { if (typeof v[k] === 'string') (o as Record<string, unknown>)[k] = (v[k] as string).slice(0, max); };
  const num = (k: keyof PosterOptions, a: number, b: number) => { if (typeof v[k] === 'number' && Number.isFinite(v[k])) (o as Record<string, unknown>)[k] = clamp(v[k] as number, a, b); };
  str('title', 60); str('headline', 120); str('body', 600); str('word', 24); str('lace', 60);
  if (typeof v.accent === 'string' && /^#[0-9a-f]{6}$/i.test(v.accent)) o.accent = v.accent;
  num('seed', 0, 1e9); num('laceScale', 4, 80); num('relief', 0, 1); num('dots', 0, 1); num('grain', 0, 1);
  const ly = v.layers as Record<string, unknown> | undefined;
  if (ly && typeof ly === 'object') {
    const l: Partial<PosterLayers> = {};
    for (const k of POSTER_LAYERS) if (typeof ly[k] === 'boolean') l[k] = ly[k] as boolean;
    o.layers = { ...POSTER_DEFAULTS.layers, ...l };
  }
  if (v.brows === false) o.layers = { ...(o.layers ?? POSTER_DEFAULTS.layers), pen: false };
  const ph = v.photo as Record<string, number> | undefined;
  if (ph && typeof ph === 'object') o.photo = { zoom: clamp(+ph.zoom || 1, 0.3, 4), x: clamp(+ph.x || 0.5), y: clamp(+ph.y || 0.5), rotate: clamp(+ph.rotate || 0, -45, 45) };
  if (Array.isArray(v.circles) && v.circles.length === 2) {
    o.circles = v.circles.map((c: Record<string, number>, i: number) => {
      const d = POSTER_DEFAULTS.circles[i];
      const n = (k: keyof PosterCircle, a: number, b: number) => (typeof c?.[k] === 'number' && Number.isFinite(c[k]) ? clamp(c[k], a, b) : d[k]);
      return { x: n('x', -0.2, 1.2), y: n('y', -0.2, 1.2), r: n('r', 0.04, 0.8), zoom: n('zoom', 0.5, 3), dx: n('dx', -1.5, 1.5), dy: n('dy', -1.5, 1.5) };
    }) as [PosterCircle, PosterCircle];
  }
  return o;
}

export { hexRgb };
