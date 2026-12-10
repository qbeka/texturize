// Canvas plumbing shared by the poster: works with DOM canvases, OffscreenCanvas and Node canvases
// (@napi-rs/canvas), so the same code renders in the app, in a worker and from the CLI.

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): unknown;
}
export type Ctx = CanvasRenderingContext2D;
export type CreateCanvas = (w: number, h: number) => CanvasLike;
/** Anything drawImage takes: an image, bitmap, canvas or video frame. */
export type Source = CanvasImageSource | CanvasLike;

export const defaultCreateCanvas: CreateCanvas = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h) as unknown as CanvasLike;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c as unknown as CanvasLike;
  }
  throw new Error('No canvas available: pass createCanvas (for Node, createCanvas from @napi-rs/canvas)');
};

export const ctx2d = (c: CanvasLike) => c.getContext('2d') as Ctx;
/** A canvas whose pixels get read back more than once: say so on its first getContext. */
export function readable(c: CanvasLike): CanvasLike {
  (c.getContext as (t: '2d', o: { willReadFrequently: boolean }) => unknown)('2d', { willReadFrequently: true });
  return c;
}
export const img = (s: Source) => s as CanvasImageSource;

export function sizeOf(s: Source): [number, number] {
  const a = s as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; width: number; height: number };
  return [a.naturalWidth || a.videoWidth || a.width, a.naturalHeight || a.videoHeight || a.height];
}

/** Small seeded PRNG (mulberry32): every mark on the poster is repeatable from the seed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Separable box blur of a single-channel float image, as a generator that yields every few rows or
 * columns so a caller can spread the work over frames. Two passes approximate a Gaussian.
 */
export function* blurSteps(src: Float32Array, w: number, h: number, r: number, passes = 2): Generator<void, Float32Array> {
  r = Math.max(0, Math.round(r));
  if (!r) return src;
  const tmp = new Float32Array(src.length);
  const a = src, b = tmp;
  const inv = 1 / (2 * r + 1);
  const band = Math.max(8, Math.floor(60000 / Math.max(w, h)));
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += a[row + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc * inv;
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
      if (y % band === band - 1) yield;
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += b[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc * inv;
        acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
      if (x % band === band - 1) yield;
    }
  }
  return a;
}

/** Run a step generator to the end and return its result. */
export function finish<T>(g: Generator<void, T>): T {
  for (;;) { const n = g.next(); if (n.done) return n.value; }
}

export function blur(src: Float32Array, w: number, h: number, r: number, passes = 2): Float32Array {
  return finish(blurSteps(src, w, h, r, passes));
}

export function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [216, 38, 38];
  let s = m[1];
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const x = hexRgb(a), y = hexRgb(b);
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
}
