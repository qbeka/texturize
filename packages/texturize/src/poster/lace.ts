// Lace for the poster: filet crochet drawn from a seeded 8-fold motif (a square mesh with filled
// blocks, like the scan in the reference), or any lace scan the user brings. Both end up as a thread
// mask (1 = thread), and the mask becomes an emboss: the lace layer at 0% fill with a bevel, so only
// its relief stays on the skin.
import { blurSteps, ctx2d, finish, img, rng, sizeOf, type CanvasLike, type CreateCanvas, type Source } from './canvas.js';
import { ornament } from './damask.js';

/**
 * Filled cells of one filet tile, n x n: the damask ornament rasterised onto the mesh, the way filet
 * charts are drawn from embroidery patterns. 1 = a solid block, 0 = open mesh.
 */
export function filetMotif(create: CreateCanvas, n: number, seed: number): Uint8Array {
  const c = create(n, n), g = ctx2d(c);
  const r = rng(seed);
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
  g.save();
  g.translate(n / 2, n / 2); g.scale(n, n);
  // a seeded turn of the motif so each seed is its own chart
  g.rotate(r() < 0.5 ? 0 : Math.PI / 4);
  const s = 0.92 + r() * 0.16; g.scale(s, s);
  g.fillStyle = '#fff'; g.strokeStyle = '#fff';
  ornament(g, 1.1 / n);
  g.restore();
  const d = g.getImageData(0, 0, n, n).data;
  const cells = new Uint8Array(n * n);
  for (let i = 0; i < cells.length; i++) cells[i] = d[i * 4] > 110 ? 1 : 0;
  return cells;
}

export interface FiletOptions { cell: number; seed: number; tile?: number; ox?: number; oy?: number }

/**
 * Draw filet lace as a thread mask: white threads on black. `cell` is the mesh pitch in px; the motif
 * tile is `tile` cells (default 34). Threads wobble a little and blocks show their stitches.
 */
export function drawFilet(create: CreateCanvas, c: CanvasLike, o: FiletOptions) {
  const g = ctx2d(c), w = c.width, h = c.height;
  const n = o.tile ?? 40, cell = o.cell, motif = filetMotif(create, n, o.seed);
  const r = rng(o.seed ^ 0x9e3779b9);
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  const ox = o.ox ?? 0, oy = o.oy ?? 0;
  const cols = Math.ceil(w / cell) + 2, rows = Math.ceil(h / cell) + 2;
  const tw = Math.max(1, cell * 0.2);
  // thread positions wobble per line, so the mesh is hand-made, not a grid
  const xs = Array.from({ length: cols + 1 }, (_, i) => ox + (i - 1) * cell + (r() - 0.5) * cell * 0.08);
  const ys = Array.from({ length: rows + 1 }, (_, i) => oy + (i - 1) * cell + (r() - 0.5) * cell * 0.08);
  g.fillStyle = '#fff';
  // filled blocks: three double-crochet stitches with dark slits between them
  for (let yi = 0; yi < rows; yi++) for (let xi = 0; xi < cols; xi++) {
    const mx = (((xi - 1) % n) + n) % n, my = (((yi - 1) % n) + n) % n;
    if (!motif[my * n + mx]) continue;
    const x0 = xs[xi], y0 = ys[yi], cw = xs[xi + 1] - x0, ch = ys[yi + 1] - y0;
    g.globalAlpha = 0.86 + r() * 0.14;
    g.fillRect(x0, y0, cw, ch);
  }
  g.globalAlpha = 1;
  g.fillStyle = '#000';
  for (let yi = 0; yi < rows; yi++) for (let xi = 0; xi < cols; xi++) {
    const mx = (((xi - 1) % n) + n) % n, my = (((yi - 1) % n) + n) % n;
    if (!motif[my * n + mx]) continue;
    const x0 = xs[xi], y0 = ys[yi], cw = xs[xi + 1] - x0, ch = ys[yi + 1] - y0;
    g.globalAlpha = 0.55;
    for (const f of [1 / 3, 2 / 3]) g.fillRect(x0 + cw * f - cell * 0.03, y0 + ch * 0.22, cell * 0.06, ch * 0.56);
  }
  g.globalAlpha = 1;
  // the mesh: twisted threads, a touch thicker or thinner along their run
  g.strokeStyle = '#fff';
  g.lineCap = 'round';
  for (const [list, horiz] of [[xs, false], [ys, true]] as const) {
    for (const p of list) {
      g.lineWidth = tw * (0.85 + r() * 0.3);
      g.beginPath();
      const len = horiz ? w : h, steps = Math.ceil(len / (cell * 2)) + 1;
      for (let s = 0; s <= steps; s++) {
        const q = (s / steps) * (len + cell * 2) - cell, wob = (r() - 0.5) * cell * 0.06;
        if (horiz) { if (s) g.lineTo(q, p + wob); else g.moveTo(q, p + wob); }
        else { if (s) g.lineTo(p + wob, q); else g.moveTo(p + wob, q); }
      }
      g.stroke();
    }
  }
}

/** Read a canvas as a 0..1 luminance mask. */
export function maskOf(c: CanvasLike): Float32Array {
  const w = c.width, h = c.height;
  const d = ctx2d(c).getImageData(0, 0, w, h).data;
  const m = new Float32Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
  return m;
}

/**
 * A scan as a thread mask: threads are the bright parts (lace photographed on dark), the colour range
 * the reference picks with the eyedropper on the holes and then inverts. Cover-fits the scan.
 */
export function drawScanMask(c: CanvasLike, scan: Source, cover = 1) {
  const g = ctx2d(c), w = c.width, h = c.height;
  const [sw, sh] = sizeOf(scan);
  const s = Math.max(w / sw, h / sh) * cover;
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img(scan), (w - sw * s) / 2, (h - sh * s) / 2, sw * s, sh * s);
  // levels: holes go to black, threads to white, so the mask is the threads only
  const im = g.getImageData(0, 0, w, h), d = im.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 64) { const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; if (l < lo) lo = l; if (l > hi) hi = l; }
  const a = lo + (hi - lo) * 0.28, b = lo + (hi - lo) * 0.7;
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    const t = Math.min(1, Math.max(0, (l - a) / (b - a)));
    const v = Math.round(t * t * (3 - 2 * t) * 255);
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
}

/** Tint a thread mask into what the lace looks like before masking: cream thread on black. */
export function tintLace(create: CreateCanvas, mask: CanvasLike, thread = [236, 224, 198], ground = [12, 11, 10]): CanvasLike {
  const w = mask.width, h = mask.height, out = create(w, h), g = ctx2d(out);
  const im = ctx2d(mask).getImageData(0, 0, w, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const t = d[i] / 255;
    for (let k = 0; k < 3; k++) d[i + k] = ground[k] + (thread[k] - ground[k]) * t;
  }
  g.putImageData(im, 0, 0);
  return out;
}

/** Only the threads, in thread colour, with the holes transparent: the lace after the colour range mask. */
export function threadsOnly(create: CreateCanvas, mask: CanvasLike, thread = [236, 224, 198]): CanvasLike {
  const w = mask.width, h = mask.height, out = create(w, h), g = ctx2d(out);
  const im = ctx2d(mask).getImageData(0, 0, w, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const t = d[i];
    d[i] = thread[0]; d[i + 1] = thread[1]; d[i + 2] = thread[2]; d[i + 3] = t;
  }
  g.putImageData(im, 0, 0);
  return out;
}

/**
 * Emboss a thread mask: a bevel lit from the top left, as a layer style does it. Returns a highlight
 * layer (white, for screen) and a shadow layer (warm dark, for multiply), so the relief vanishes on a
 * white backdrop the way a 0% fill layer's bevel does. `soft` is the bevel size in px; `strength` 0..1.
 * A generator, so the work can be spread over frames; relief() runs it in one go.
 */
export function* reliefSteps(create: CreateCanvas, mask: Float32Array, w: number, h: number, soft: number, strength: number): Generator<void, { hi: CanvasLike; lo: CanvasLike }> {
  // fine bevel on each thread plus a broad dome over solid blocks, so motifs read as raised shapes
  const hgt = yield* blurSteps(Float32Array.from(mask), w, h, soft, 2);
  const dome = yield* blurSteps(Float32Array.from(mask), w, h, soft * 4, 2);
  for (let i = 0; i < hgt.length; i++) hgt[i] = hgt[i] * 0.6 + dome[i] * 1.1;
  yield;
  const hi = create(w, h), lo = create(w, h);
  const hg = ctx2d(hi), lg = ctx2d(lo);
  const hd = hg.createImageData(w, h), ld = lg.createImageData(w, h);
  const H = hd.data, L = ld.data;
  const k = 5 * Math.max(1, soft);
  const lx = -0.7071, ly = -0.7071;
  for (let i = 0; i < w * h; i++) { const o = i * 4; H[o] = 255; H[o + 1] = 251; H[o + 2] = 246; L[o] = 92; L[o + 1] = 48; L[o + 2] = 34; }
  const band = Math.max(8, Math.floor(60000 / w));
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = (hgt[i + 1] - hgt[i - 1]) * 0.5, gy = (hgt[i + w] - hgt[i - w]) * 0.5;
      // facing the light means the surface rises away from it
      const s = (gx * lx + gy * ly) * -k;
      const o = i * 4 + 3;
      if (s >= 0) H[o] = Math.min(255, (Math.min(1, s) * 0.85 + mask[i] * 0.16) * strength * 255);
      else L[o] = Math.min(255, Math.min(1, -s) * 0.6 * strength * 255);
    }
    if (y % band === 0) yield;
  }
  hg.putImageData(hd, 0, 0);
  lg.putImageData(ld, 0, 0);
  return { hi, lo };
}

export function relief(create: CreateCanvas, mask: Float32Array, w: number, h: number, soft: number, strength: number) {
  return finish(reliefSteps(create, mask, w, h, soft, strength));
}
