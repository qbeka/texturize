/**
 * Find the face and subject in a photo so collage layers (eye strip, circle, cutouts,
 * lace that keeps off the face) land on the person. Runs once per image.
 *
 * Uses MediaPipe face detection and selfie segmentation (lazy-loaded, CPU delegate so the
 * result is the same on every machine). If those can't load, a small saliency pass finds
 * the subject box against the background and guesses the head from it.
 */
import type { FaceDetector, ImageSegmenter, Detection } from '@mediapipe/tasks-vision';
import type { Subject } from './types.js';

export interface DetectOptions {
  /** Folder with the MediaPipe wasm files. Default: jsDelivr for the installed version. */
  wasmBase?: string;
  /** Folder with blaze_face_short_range.tflite and selfie_segmenter.tflite. Default: Google's model bucket. */
  modelBase?: string;
  /**
   * Hand the models over as bytes instead of a folder URL, for hosts that won't serve .tflite files
   * (e.g. models shipped as base64 text and decoded here). Called with 'blaze_face_short_range' and
   * 'selfie_segmenter'. Takes precedence over modelBase.
   */
  loadModel?: (name: 'blaze_face_short_range' | 'selfie_segmenter') => Promise<Uint8Array>;
  /** Skip MediaPipe and use the saliency fallback only. */
  fallbackOnly?: boolean;
}

const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const SEG_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';

type Img = HTMLImageElement | HTMLCanvasElement | ImageBitmap;
type Vision = typeof import('@mediapipe/tasks-vision');
interface Detectors { face: FaceDetector; seg: ImageSegmenter }

let detectors: Promise<Detectors | null> | null = null;

function load(o: DetectOptions): Promise<Detectors | null> {
  if (!detectors) {
    detectors = (async () => {
      try {
        const v: Vision = await import('@mediapipe/tasks-vision');
        const files = await v.FilesetResolver.forVisionTasks(o.wasmBase ?? CDN_WASM);
        const asset = async (name: 'blaze_face_short_range' | 'selfie_segmenter', url: string) => o.loadModel
          ? { modelAssetBuffer: await o.loadModel(name) }
          : { modelAssetPath: o.modelBase ? `${o.modelBase}/${name}.tflite` : url };
        const face = await v.FaceDetector.createFromOptions(files, {
          baseOptions: { ...(await asset('blaze_face_short_range', FACE_MODEL)), delegate: 'CPU' },
          runningMode: 'IMAGE', minDetectionConfidence: 0.4,
        });
        const seg = await v.ImageSegmenter.createFromOptions(files, {
          baseOptions: { ...(await asset('selfie_segmenter', SEG_MODEL)), delegate: 'CPU' },
          runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
        });
        return { face, seg };
      } catch (e) {
        console.warn('texturize: subject detection unavailable, using saliency', e);
        return null;
      }
    })();
  }
  return detectors;
}

/** MediaPipe logs INFO and GL warning lines through console.error and warn; keep them out of the page's log. */
async function quiet<T>(f: () => Promise<T> | T): Promise<T> {
  const err = console.error, warn = console.warn;
  const skip = (a: unknown[]) => typeof a[0] === 'string' && /^(INFO|W\d{4}|I\d{4})/.test(a[0]);
  console.error = (...a: unknown[]) => { if (!skip(a)) err(...a); };
  console.warn = (...a: unknown[]) => { if (!skip(a)) warn(...a); };
  try { return await f(); } finally { console.error = err; console.warn = warn; }
}

const size = (img: Img) => ('naturalWidth' in img ? [img.naturalWidth, img.naturalHeight] : [img.width, img.height]) as [number, number];

/** Detect face, eyes and subject box. All coordinates are 0..1 of the image, top-left origin. */
export async function detectSubject(img: Img, o: DetectOptions = {}): Promise<Subject> {
  const [W, H] = size(img);
  const d = o.fallbackOnly ? null : await quiet(() => load(o));
  if (!d) return { ...saliency(img), ...layout(img) };
  // MediaPipe wants a canvas-like input at sane size
  const s = Math.min(1, 1024 / Math.max(W, H));
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * s); cv.height = Math.round(H * s);
  cv.getContext('2d')!.drawImage(img as CanvasImageSource, 0, 0, cv.width, cv.height);
  const out: Subject = {};
  const faces = (await quiet(() => d.face.detect(cv))).detections;
  if (faces.length) {
    // the biggest face is the subject
    const f = faces.slice().sort((a: Detection, b: Detection) => (b.boundingBox!.width * b.boundingBox!.height) - (a.boundingBox!.width * a.boundingBox!.height))[0];
    const bb = f.boundingBox!;
    out.face = { x: bb.originX / cv.width, y: bb.originY / cv.height, w: bb.width / cv.width, h: bb.height / cv.height };
    const k = f.keypoints;
    // keypoints: 0 right eye, 1 left eye (subject's), already normalised. Order them left-to-right in the image.
    if (k && k.length >= 2) {
      const a: [number, number] = [k[0].x, k[0].y], b: [number, number] = [k[1].x, k[1].y];
      out.eyes = a[0] <= b[0] ? [a, b] : [b, a];
    }
  }
  const seg = await quiet(() => d.seg.segment(cv));
  const mask = seg.confidenceMasks?.[0];
  if (mask) {
    const m = mask.getAsFloat32Array();
    out.box = boxFrom(m, mask.width, mask.height, 0.5) ?? undefined;
    mask.close();
  }
  seg.close();
  if (!out.box) out.box = saliency(img).box;
  return { ...out, ...layout(img) };
}

function boxFrom(m: Float32Array, w: number, h: number, t: number): Subject['box'] | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (m[y * w + x] > t) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (n < w * h * 0.01) return null;
  return { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
}

/**
 * Saliency fallback: difference from the border colour plus local contrast on a 96px copy.
 * Gives a subject box; the head is guessed as the top-centre of it.
 */
export function saliency(img: Img): Subject {
  const [W, H] = size(img);
  const s = 96 / Math.max(W, H);
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  // border mean = background estimate
  let br = 0, bg = 0, bb = 0, bn = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x > 1 && y > 1 && x < w - 2 && y < h - 2) continue;
    const i = (y * w + x) * 4; br += px[i]; bg += px[i + 1]; bb += px[i + 2]; bn++;
  }
  br /= bn; bg /= bn; bb /= bn;
  const m = new Float32Array(w * h);
  let max = 1e-3;
  for (let i = 0; i < w * h; i++) {
    const d = Math.hypot(px[i * 4] - br, px[i * 4 + 1] - bg, px[i * 4 + 2] - bb);
    m[i] = d; if (d > max) max = d;
  }
  for (let i = 0; i < m.length; i++) m[i] /= max;
  const box = boxFrom(m, w, h, 0.22) ?? { x: 0.15, y: 0.08, w: 0.7, h: 0.86 };
  const fw = Math.min(box.w * 0.45, (box.h * h * 0.3) / w);
  const fh = (fw * w) / h * 1.25;
  const face = { x: box.x + box.w / 2 - fw / 2, y: box.y + box.h * 0.04, w: fw, h: fh };
  return { box, face, eyes: [[face.x + fw * 0.32, face.y + fh * 0.42], [face.x + fw * 0.68, face.y + fh * 0.42]] };
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * Text lines and a focus point from an edge map (no model): text is short rows of dense, sharp
 * transitions; focus is the strongest edge energy outside text. Band is the strip position that
 * crosses the subject without touching text.
 */
export function layout(img: Img): { focus?: [number, number]; band: number; text: Box[] } {
  const [W, H] = size(img);
  const s = 560 / Math.max(W, H);
  const w = Math.max(16, Math.round(W * s)), h = Math.max(16, Math.round(H * s));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  const E = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (Math.abs(L[i + 1] - L[i - 1]) > 50) E[i] = 1;
  }
  // run-length smear: edges within 5px join into words and lines
  const S = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -99;
    for (let x = 0; x < w; x++) {
      if (E[y * w + x]) { if (x - last <= 6) for (let k = last + 1; k < x; k++) S[y * w + k] = 1; S[y * w + x] = 1; last = x; }
    }
  }
  // connected components of the smear
  const lab = new Int32Array(w * h).fill(-1);
  const text: Box[] = [];
  const stack: number[] = [];
  for (let i0 = 0; i0 < w * h; i0++) {
    if (!S[i0] || lab[i0] >= 0) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0, ne = 0;
    stack.push(i0); lab[i0] = i0;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w, y = (i / w) | 0;
      n++; ne += E[i];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= w * h || !S[j] || lab[j] >= 0) continue;
        if ((j === i - 1 || j === i + 1) && ((j / w) | 0) !== y) continue;
        lab[j] = i0; stack.push(j);
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bh >= 2 && bh <= h * 0.14 && bw >= bh * 2.2 && n / (bw * bh) > 0.45 && ne / n > 0.18) text.push({ x: x0 / w, y: y0 / h, w: bw / w, h: bh / h });
  }
  const inText = (x: number, y: number) => text.some((b) => x >= b.x * w - 2 && x <= (b.x + b.w) * w + 2 && y >= b.y * h - 2 && y <= (b.y + b.h) * h + 2);
  // focus: edge energy on a coarse grid, text excluded, centre-weighted a little
  const G = 28, gw = Math.ceil(w / G), gh = Math.ceil(h / G), en = new Float32Array(gw * gh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (E[y * w + x] && !inText(x, y)) en[((y / G) | 0) * gw + ((x / G) | 0)]++;
  let best = -1, fx = 0.5, fy = 0.45;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let v = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < gw && b < gh) v += en[b * gw + a] * (di || dj ? 0.5 : 1); }
    const cx = (i + 0.5) / gw, cy = (j + 0.5) / gh;
    v *= 1 - 0.6 * Math.hypot(cx - 0.5, cy - 0.5);
    if (v > best) { best = v; fx = cx; fy = cy; }
  }
  // band: strip height ~8% of the short side; minimise text overlap, stay near the focus
  const bh = 0.08 * Math.min(w, h) / h;
  let band = fy, cost = Infinity;
  for (let k = 0; k <= 80; k++) {
    const y = 0.12 + (0.76 * k) / 80;
    let over = 0;
    for (const b of text) over += Math.max(0, Math.min(y + bh, b.y + b.h + 0.01) - Math.max(y - bh, b.y - 0.01)) * b.w;
    const c = over * 50 + Math.abs(y - fy);
    if (c < cost) { cost = c; band = y; }
  }
  // a page full of text (a UI or a poster of type): there is no single subject to ring
  return { focus: text.length >= 4 ? undefined : [fx, fy], band, text };
}
