// A face box from skin tones, for when no face detector can run (Node) or the detector finds nothing.
import type { PosterSubject } from './index.js';

/** A face box from skin tones, good enough to frame a portrait when no detector runs. */
export function guessFace(px: Uint8ClampedArray, w: number, h: number): PosterSubject {
  const lum = new Float32Array(w * h).fill(-1);
  const ys: number[] = [];
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const cb = 128 - 0.169 * r - 0.331 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.419 * g - 0.081 * b;
    if (cr > 135 && cr < 180 && cb > 77 && cb < 130 && r > 60 && r > g && g > b * 0.8) { lum[i] = 0.299 * r + 0.587 * g + 0.114 * b; ys.push(lum[i]); }
  }
  if (ys.length < w * h * 0.01) return {};
  // hair passes a skin test too, but it is darker than the skin it frames
  ys.sort((a, b) => a - b);
  const floor = Math.max(ys[Math.floor(ys.length * 0.35)], otsu(ys) * 0.9);
  const rows = new Float32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (lum[y * w + x] >= floor) rows[y]++;
  const peak = Math.max(...rows);
  let top = 0;
  while (top < h - 1 && rows[top] < peak * 0.2) top++;
  // the face's width and centre from the rows a little below its top, the cheeks
  let lo = w, hi = 0, sx = 0, n = 0;
  const band = Math.max(3, Math.round(peak * 0.9));
  for (let y = top; y < Math.min(h, top + band); y++) for (let x = 0; x < w; x++) if (lum[y * w + x] >= floor) { sx += x; n++; }
  const cx = n ? sx / n : w / 2;
  for (let y = top + Math.round(band * 0.3); y < Math.min(h, top + Math.round(band * 0.7)); y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (lum[y * w + x] >= floor && Math.abs(x - cx) < w * 0.25) { if (a < 0) a = x; b = x; }
    if (a >= 0) { lo = Math.min(lo, a); hi = Math.max(hi, b); }
  }
  const fw = Math.min(w * 0.6, Math.max(w * 0.12, hi > lo ? hi - lo : w * 0.3));
  return { face: { x: clamp01((cx - fw / 2) / w), y: clamp01(top / h), w: fw / w, h: fw / h } };
}

/**
 * The guess when it lands where a face plausibly is, otherwise a centred box: a guess far off centre is
 * usually something else skin-coloured. `aspect` is the photo's width over its height.
 */
export function faceOrCentre(s: PosterSubject, aspect: number): PosterSubject {
  const f = s.face;
  if (f && Math.abs(f.x + f.w / 2 - 0.5) < 0.35 && f.y + f.h / 2 < 0.75) return s;
  const w = 0.4;
  return { face: { x: 0.3, y: 0.22, w, h: Math.min(0.6, w * aspect) } };
}

/** The threshold that best splits sorted values into two groups. */
function otsu(sorted: number[]): number {
  const n = sorted.length, total = sorted.reduce((a, b) => a + b, 0);
  let best = 0, at = sorted[0], sum = 0;
  for (let i = 0; i < n - 1; i++) {
    sum += sorted[i];
    const w0 = (i + 1) / n, m0 = sum / (i + 1), m1 = (total - sum) / (n - i - 1);
    const v = w0 * (1 - w0) * (m0 - m1) ** 2;
    if (v > best) { best = v; at = (sorted[i] + sorted[i + 1]) / 2; }
  }
  return at;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

