/**
 * Texture a live DOM region with near-zero per-frame cost.
 *
 * Content-dependent layers (gradient map, halftone, riso, photocopy, screenprint,
 * dither, emboss) compile to one SVG filter applied with CSS `filter`, which the
 * browser runs on the compositor. Content-independent layers (paper, grain, dust,
 * lace, lines, fabric, texture) render once with WebGL into a plate canvas. An
 * animated plate pre-renders a few frames and cycles them, so a frame costs one
 * drawImage at most. Without WebGL2 the plate falls back to CSS grain.
 */
import { Texturizer, mix32, type TextureResolver } from './engine.js';
import { LAYERS } from './layers/index.js';
import { presetByName } from './presets.js';
import { normalizePreset, parsePreset } from './schema.js';
import { toCSS } from './css.js';
import { rgbToHex } from './color.js';
import type { Preset } from './types.js';

export interface LiveOptions {
  /** backdrop: texture sits between the element background and its content. overlay: multiplied over everything. */
  mode?: 'backdrop' | 'overlay';
  /** Cycle pre-rendered grain frames (ignored with prefers-reduced-motion). */
  animate?: boolean;
  fps?: number;
  frames?: number;
  /** Plate resolution multiplier (default min(devicePixelRatio, 2)). */
  dpr?: number;
  /**
   * Apply content-dependent layers (halftone, riso...) as an SVG filter. 'graphics' (default)
   * filters only the parts without text, so copy stays crisp; true filters the whole element.
   */
  tone?: boolean | 'graphics';
  resolveTexture?: TextureResolver;
  assetBase?: string;
  /**
   * Content that must stay readable. Collage pieces (lace, lines, dust, cutouts) move off or
   * open holes around these. Default: text, controls and [data-texture-keep]. false turns it off.
   */
  keep?: string | false;
}

const KEEP = '[data-texture-keep], button, a, input, select, textarea, label, h1, h2, h3, h4, h5, h6, p, li, td, th, [role=button]';
/** Graphics that keep their tone but must not be covered by collage pieces: charts, images, icons. */
const AVOID = 'svg, img, video, canvas:not([data-texturize]), [role=img], [data-texture-avoid]';

import { placeClear, type Rect } from './place.js';

/** Boxes (relative to el) that collage must not cover: matching elements plus any element holding text directly. */
/** Largest descendants with no text and no readable content inside: charts, images, fills. */
function graphicParts(el: HTMLElement, sel: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walk = (n: Element) => {
    for (const c of n.children) {
      if (!(c instanceof HTMLElement) && !(c instanceof SVGElement)) continue;
      if ((c as HTMLElement).dataset?.texturizeCutout !== undefined || (c as HTMLElement).dataset?.texturize !== undefined) continue;
      const readable = c.matches(sel) || [...c.childNodes].some((t) => t.nodeType === 3 && t.textContent!.trim());
      const inner = c.querySelector(sel) || [...c.querySelectorAll('*')].some((d) => [...d.childNodes].some((t) => t.nodeType === 3 && t.textContent!.trim()));
      if (readable) continue;
      if (inner) walk(c);
      else out.push(c as HTMLElement);
    }
  };
  walk(el);
  return out;
}

function keepRects(el: HTMLElement, sel: string | false, avoid = ''): Rect[] {
  if (sel === false) return [];
  const o = el.getBoundingClientRect();
  const sx = el.offsetWidth / Math.max(o.width, 1), sy = el.offsetHeight / Math.max(o.height, 1); // undo CSS transforms
  const out: Rect[] = [];
  const push = (r: DOMRect) => { if (r.width >= 1 && r.height >= 1) out.push({ x: (r.left - o.left) * sx, y: (r.top - o.top) * sy, w: r.width * sx, h: r.height * sy }); };
  const skip = (n: Element) => n === el || !!n.closest('[data-texture-ignore]') || n.matches('[data-texturize], [data-texturize-cutout]');
  // controls and graphics keep their whole box; text keeps only its own line boxes, not the full-width block around it
  const boxes = `[data-texture-keep], button, a, input, select, textarea, [role=button]${avoid ? `, ${avoid}` : ''}`;
  el.querySelectorAll(boxes).forEach((n) => { if (!skip(n) && n.matches(sel === KEEP ? boxes : `${sel}, ${boxes}`)) push(n.getBoundingClientRect()); });
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.textContent!.trim() || !t.parentElement || skip(t.parentElement)) continue;
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) push(r);
  }
  return out;
}

export interface LiveHandle {
  /** Resolves when the plate for the new preset is on screen. */
  update(preset: Preset | string): Promise<void>;
  /** Resolves when the first plate is on screen. */
  ready: Promise<void>;
  /** Sibling box drawn over the element (ink layers, cutouts, grain). */
  overlay: HTMLElement;
  destroy(): void;
  readonly stats: { renders: number; lastRenderMs: number; drawMs: number; webgl: boolean };
}

let shared: Texturizer | null = null;
let sharedFailed = false;
let uid = 0;

function engine(opts: LiveOptions): Texturizer | null {
  if (shared || sharedFailed) return shared;
  try {
    shared = new Texturizer({ resolveTexture: opts.resolveTexture, assetBase: opts.assetBase });
  } catch {
    sharedFailed = true;
  }
  return shared;
}

const pick = (p: Preset, f: (type: string) => boolean): Preset => ({ ...p, layers: p.layers.filter((l) => l.enabled && LAYERS[l.type] && f(l.type)) });

function resolvePreset(p: Preset | string): Preset {
  if (typeof p !== 'string') return normalizePreset(p);
  const t = p.trim();
  if (t.startsWith('{')) return parsePreset(t);
  return presetByName(t);
}

function bgHex(el: HTMLElement): string {
  const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(el).backgroundColor);
  if (!m) return '#ffffff';
  const [r, g, b, a = '1'] = m[1].split(',').map((s) => s.trim());
  if (Number(a) === 0) return '#ffffff';
  return rgbToHex([Number(r) / 255, Number(g) / 255, Number(b) / 255]);
}

const SURFACE = new Set(['paper', 'fabric', 'texture']);
const GRAIN = new Set(['grain']);
const SCREENED = new Set(['halftone', 'riso', 'xerox', 'dither', 'screenprint', 'letterpress']);

export function texturize(el: HTMLElement, presetIn: Preset | string, opts: LiveOptions = {}): LiveHandle {
  const mode = opts.mode ?? 'backdrop';
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fps = opts.fps ?? 12;
  const frameCount = Math.max(1, opts.frames ?? 6);
  const id = ++uid;
  let preset = resolvePreset(presetIn);
  const stats = { renders: 0, lastRenderMs: 0, drawMs: 0, webgl: false };

  const cs = getComputedStyle(el);
  const restore = { position: el.style.position, isolation: el.style.isolation, filter: el.style.filter };
  let filtered: [HTMLElement, string][] = [];
  if (cs.position === 'static') el.style.position = 'relative';
  el.style.isolation = 'isolate';

  const mkCanvas = (z: string, blend = 'normal') => {
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.dataset.texturize = String(id);
    Object.assign(c.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', borderRadius: 'inherit', zIndex: z, mixBlendMode: blend } satisfies Partial<CSSStyleDeclaration>);
    return c;
  };
  // under: paper/fabric between the element background and its content (toned by the filter)
  const under = mkCanvas('-1');
  // underTone: the same surface run through the tone filter, with soft holes behind text so no screen crosses it
  const underTone = mkCanvas('-1');
  if (mode === 'backdrop') el.prepend(under, underTone);
  // over: a sibling box on top of the element, outside the filter, so ink keeps its colour
  const overlay = document.createElement('div');
  overlay.dataset.texturizeOverlay = String(id);
  overlay.setAttribute('aria-hidden', 'true');
  // no overflow clip here: a rounded clip would make this a backdrop root and break backdrop-filter cutouts
  Object.assign(overlay.style, { position: 'absolute', pointerEvents: 'none', borderRadius: cs.borderRadius });
  el.after(overlay);
  const cutHost = document.createElement('div');
  Object.assign(cutHost.style, { position: 'absolute', inset: '0' });
  const matte = mkCanvas('2');
  const grainCv = mkCanvas('3', 'overlay');
  const surfOver = mkCanvas('1', 'multiply');
  overlay.append(surfOver, cutHost, matte, grainCv);

  let svgHost: HTMLDivElement | null = null;
  let frames: ImageBitmap[] = [];
  let raf = 0, lastFrame = -1, gen = 0;

  const isPlate = (t: string) => !!LAYERS[t]?.plate;

  function place() {
    overlay.style.left = `${el.offsetLeft}px`;
    overlay.style.top = `${el.offsetTop}px`;
    overlay.style.width = `${el.offsetWidth}px`;
    overlay.style.height = `${el.offsetHeight}px`;
  }

  function applyTone(size: number) {
    if (opts.tone === false) return;
    const tone = pick(preset, (t) => !isPlate(t) && t !== 'cutout');
    svgHost?.remove();
    svgHost = null;
    filtered.forEach(([n, f]) => { n.style.filter = f; });
    filtered = [];
    if (!tone.layers.length) { el.style.filter = restore.filter; return; }
    // UI elements are small; keep screens and grain at poster scale
    const out = toCSS(tone, { size: Math.max(size, 700), className: `tx-live-${id}` });
    svgHost = document.createElement('div');
    svgHost.innerHTML = out.svg.replace(`id="${out.id}"`, `id="${out.id}-${id}"`);
    document.body.append(svgHost);
    const url = `url(#${out.id}-${id})`;
    const sel = opts.keep === false ? null : opts.keep ?? KEEP;
    if ((opts.tone ?? 'graphics') === 'graphics' && sel) {
      el.style.filter = restore.filter;
      filtered.forEach(([n, f]) => { n.style.filter = f; });
      for (const n of [underTone, ...graphicParts(el, sel)]) { filtered.push([n, n.style.filter]); n.style.filter = url; }
    } else el.style.filter = url;
  }

  function applyCutouts(r: { width: number; height: number }, keep: Rect[]) {
    const parts: HTMLElement[] = [];
    preset.layers.forEach((l, i) => {
      if (!l.enabled || l.type !== 'cutout') return;
      // an offset slice slips the print itself, which on live UI would mean moving text, so it stays in the canvas modes
      if (l.params.effect === 'offset') return;
      const p = { ...(l.params as Record<string, unknown>) };
      if (keep.length && !placeClear(p, r.width, r.height, keep)) return; // nowhere clear: leave it out
      parts.push(...cutoutElements(p, r.width, r.height, mix32(preset.seed, i, l.seed ?? 0), l.opacity));
    });
    cutHost.replaceChildren(...parts);
  }

  const size = (c: HTMLCanvasElement, w: number, h: number, on: boolean) => {
    c.style.display = on ? 'block' : 'none';
    if (on && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
  };

  async function renderPlate() {
    const my = ++gen;
    place();
    const r = { width: el.offsetWidth, height: el.offsetHeight };
    if (r.width < 1 || r.height < 1) return;
    applyTone(Math.min(r.width, r.height));
    const text = keepRects(el, opts.keep ?? KEEP);
    const keep = keepRects(el, opts.keep ?? KEEP, opts.keep === false ? '' : AVOID);
    applyCutouts(r, keep);
    const dpr = opts.dpr ?? Math.min(devicePixelRatio || 1, 2);
    let w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    const cap = 2048 / Math.max(w, h);
    if (cap < 1) { w = Math.round(w * cap); h = Math.round(h * cap); }
    const tx = engine(opts);
    if (!tx) {
      size(grainCv, w, h, true);
      grainCv.style.background = toCSS(preset).grainDataUri;
      grainCv.style.mixBlendMode = 'multiply';
      grainCv.style.opacity = '0.35';
      return;
    }
    stats.webgl = true;
    const surf = pick(preset, (t) => SURFACE.has(t));
    const ink = pick(preset, (t) => isPlate(t) && !SURFACE.has(t) && !GRAIN.has(t));
    // invert-mode lace needs the content underneath, which a plate can't see
    ink.layers = ink.layers.filter((l) => !(l.type === 'lace' && l.params.mode === 'invert')).map((l) => ({ ...l, blend: 'normal' }));
    const grain = pick(preset, (t) => GRAIN.has(t));
    await tx.loadTextures(preset);
    if (my !== gen) return;
    const t0 = performance.now();
    // surfaces
    const surfTarget = mode === 'backdrop' ? under : surfOver;
    size(under, w, h, mode === 'backdrop' && surf.layers.length > 0);
    size(surfOver, w, h, mode === 'overlay' && surf.layers.length > 0);
    size(underTone, w, h, mode === 'backdrop' && surf.layers.length > 0);
    if (surf.layers.length) {
      tx.setSource({ width: w, height: h, color: mode === 'backdrop' ? bgHex(el) : '#ffffff' });
      tx.render(surf, { width: w, height: h });
      surfTarget.getContext('2d')!.drawImage(tx.canvas as CanvasImageSource, 0, 0);
      if (mode === 'backdrop') {
        underTone.getContext('2d')!.drawImage(tx.canvas as CanvasImageSource, 0, 0);
        // only a screen needs holes behind text; a plain tone (gradient map, grain) would just show the
        // untoned stock there as a pale halo around every line
        const screened = preset.layers.some((l) => l.enabled && SCREENED.has(l.type));
        if (!screened) Object.assign(underTone.style, { maskImage: 'none', webkitMaskImage: 'none' });
        // a CSS mask applies after the filter, so the holes behind text stay clean (no screened fringe)
        else {
          const mk = document.createElement('canvas');
          mk.width = Math.ceil(r.width); mk.height = Math.ceil(r.height);
          const m = mk.getContext('2d')!;
          m.fillStyle = '#fff'; m.fillRect(0, 0, mk.width, mk.height);
          m.globalCompositeOperation = 'destination-out';
          m.filter = 'blur(4px)';
          for (const b of text) m.fillRect(b.x - 6, b.y - 4, b.w + 12, b.h + 8);
          const url = `url(${mk.toDataURL()})`;
          Object.assign(underTone.style, { maskImage: url, webkitMaskImage: url, maskSize: '100% 100%', webkitMaskSize: '100% 100%' });
        }
      }
    }
    // ink layers (lace, lines, dust) matted from renders on white and on black
    size(matte, w, h, ink.layers.length > 0);
    if (ink.layers.length) {
      tx.setSource({ width: w, height: h, color: '#ffffff' });
      const W = tx.renderPixels(ink, { width: w, height: h, dither: 0 }).data.slice();
      tx.setSource({ width: w, height: h, color: '#000000' });
      const B = tx.renderPixels(ink, { width: w, height: h, dither: 0 }).data;
      const out = matteFrom(W, B, w, h);
      const mctx = matte.getContext('2d')!;
      mctx.putImageData(out, 0, 0);
      // open soft holes around readable content so lace and lines frame it instead of covering it
      if (keep.length) {
        const k = w / r.width;
        mctx.save();
        mctx.globalCompositeOperation = 'destination-out';
        mctx.filter = `blur(${Math.round(4 * k)}px)`;
        mctx.fillStyle = '#000';
        for (const b of keep) mctx.fillRect((b.x - 5) * k, (b.y - 4) * k, (b.w + 10) * k, (b.h + 8) * k);
        mctx.restore();
      }
    }
    // grain on mid grey, blended with overlay
    frames.forEach((b) => b.close());
    frames = [];
    size(grainCv, w, h, grain.layers.length > 0);
    if (grain.layers.length) {
      tx.setSource({ width: w, height: h, color: '#808080' });
      const animated = !reduce && !!opts.animate && grain.layers.some((l) => l.params.animate === true);
      const n = animated ? frameCount : 1;
      const gctx = grainCv.getContext('2d')!;
      for (let f = 0; f < n; f++) {
        tx.render(grain, { width: w, height: h, frame: f });
        if (n === 1) { gctx.drawImage(tx.canvas as CanvasImageSource, 0, 0); break; }
        frames.push(await createImageBitmap(tx.canvas as HTMLCanvasElement));
        if (my !== gen) return;
      }
    }
    stats.lastRenderMs = performance.now() - t0;
    stats.renders++;
    tx.trim();
    cancelAnimationFrame(raf);
    lastFrame = -1;
    if (frames.length) loop();
  }

  function loop() {
    const gctx = grainCv.getContext('2d')!;
    raf = requestAnimationFrame((t) => {
      const f = Math.floor((t / 1000) * fps) % frames.length;
      if (f !== lastFrame) {
        const t0 = performance.now();
        gctx.drawImage(frames[f], 0, 0);
        stats.drawMs = performance.now() - t0;
        lastFrame = f;
      }
      loop();
    });
  }

  let timer = 0;
  const ro = new ResizeObserver(() => { place(); clearTimeout(timer); timer = window.setTimeout(renderPlate, 60); });
  const ready = renderPlate();
  requestAnimationFrame(() => { ro.observe(el); if (el.parentElement) ro.observe(el.parentElement); });

  return {
    stats,
    ready,
    overlay,
    update(p) { preset = resolvePreset(p); return renderPlate(); },
    destroy() {
      gen++;
      cancelAnimationFrame(raf);
      ro.disconnect();
      clearTimeout(timer);
      frames.forEach((b) => b.close());
      under.remove(); underTone.remove();
      overlay.remove();
      svgHost?.remove();
      el.style.position = restore.position;
      el.style.isolation = restore.isolation;
      el.style.filter = restore.filter;
    },
  };
}

/** Recover a straight-alpha RGBA plate from renders over white (W) and black (B). */
function matteFrom(W: Uint8ClampedArray, B: Uint8ClampedArray, w: number, h: number): ImageData {
  const out = new ImageData(w, h);
  const o = out.data;
  for (let i = 0; i < o.length; i += 4) {
    const a = Math.min(255, 255 - Math.max(W[i] - B[i], W[i + 1] - B[i + 1], W[i + 2] - B[i + 2]));
    if (a <= 0) continue;
    const k = 255 / a;
    o[i] = Math.min(255, B[i] * k); o[i + 1] = Math.min(255, B[i + 1] * k); o[i + 2] = Math.min(255, B[i + 2] * k); o[i + 3] = a;
  }
  return out;
}

/**
 * Bake everything a CSS filter can't draw (lace, line accents, dust, paper pieces, grain) into one
 * transparent PNG, for `toCSS(preset, { plateUrl })`. Invert-type pieces need the live page and are left out.
 */
export async function bakePlate(presetIn: Preset | string, width: number, height: number, opts: Pick<LiveOptions, 'resolveTexture' | 'assetBase'> = {}): Promise<string | null> {
  const preset = resolvePreset(presetIn);
  const tx = engine(opts);
  if (!tx) return null;
  const ink = pick(preset, (t) => (!!LAYERS[t]?.plate && t !== 'paper' && t !== 'fabric' && t !== 'texture') || t === 'cutout');
  ink.layers = ink.layers
    .filter((l) => !(l.type === 'lace' && l.params.mode === 'invert') && !(l.type === 'cutout' && l.params.effect !== 'knockout'))
    .map((l) => ({ ...l, blend: 'normal' as const }));
  if (!ink.layers.length) return null;
  await tx.loadTextures(ink);
  tx.setSource({ width, height, color: '#ffffff' });
  const W = tx.renderPixels(ink, { width, height, dither: 0 }).data.slice();
  tx.setSource({ width, height, color: '#000000' });
  const B = tx.renderPixels(ink, { width, height, dither: 0 }).data;
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  c.getContext('2d')!.putImageData(matteFrom(W, B, width, height), 0, 0);
  tx.trim();
  return c.toDataURL('image/png');
}

// ---------------------------------------------------------------- cutouts as DOM
// Cutout layers become clip-path polygons: invert uses backdrop-filter, tint and
// knockout use a coloured fill. Torn edges are jittered with seeded 1D noise and
// get a white paper rim, like the shader version.

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
}

function tornPolygon(cx: number, cy: number, hw: number, hh: number, rotDeg: number, jag: number, seed: number, grow = 0): [number, number][] {
  const r = rng(seed);
  const pts: [number, number][] = [];
  const corners: [number, number][] = [[-hw - grow, -hh - grow], [hw + grow, -hh - grow], [hw + grow, hh + grow], [-hw - grow, hh + grow]];
  for (let e = 0; e < 4; e++) {
    const [ax, ay] = corners[e], [bx, by] = corners[(e + 1) % 4];
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(2, Math.round(len / 6));
    const nx = -(by - ay) / len, ny = (bx - ax) / len;
    let walk = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      walk = walk * 0.6 + (r() - 0.5) * jag;
      const fine = (r() - 0.5) * jag * 0.35;
      const d = walk + fine;
      pts.push([ax + (bx - ax) * t + nx * d, ay + (by - ay) * t + ny * d]);
    }
  }
  const a = (rotDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return pts.map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

/**
 * Move a cutout to the nearest spot that clears every keep box (same size), searching outward
 * from where the preset put it. Returns false if there is no clear spot.
 */
const poly = (pts: [number, number][]) => pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',');

function cutoutElements(p: Record<string, unknown>, W: number, H: number, seed: number, opacity: number): HTMLElement[] {
  const shape = String(p.shape), effect = String(p.effect);
  const unit = Math.min(W, H) / 1000;
  const cx = Number(p.x) * W, cy = Number(p.y) * H;
  let hw = (Number(p.w) * W) / 2, hh = (Number(p.h) * H) / 2;
  if (shape === 'strip') hw = W / 2 + 1; // edge to edge, stays inside the element box
  const torn = shape === 'torn' || shape === 'strip';
  const jag = torn ? Number(p.edge) * 22 * unit * (shape === 'strip' ? 0.6 : 1) : 0;
  const base: Partial<CSSStyleDeclaration> = { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '1' };
  const out: HTMLElement[] = [];
  let clip: string;
  if (shape === 'ellipse') {
    clip = `ellipse(${hw.toFixed(1)}px ${hh.toFixed(1)}px at ${cx.toFixed(1)}px ${cy.toFixed(1)}px)`;
  } else {
    clip = `polygon(${poly(tornPolygon(cx, cy, hw, hh, Number(p.rotate), jag, seed))})`;
  }
  const piece = document.createElement('div');
  Object.assign(piece.style, base, { clipPath: clip, opacity: String(opacity) });
  if (effect === 'invert') (piece.style as CSSStyleDeclaration & { backdropFilter: string }).backdropFilter = 'invert(1)';
  else if (effect === 'tint') Object.assign(piece.style, { background: String(p.color), mixBlendMode: 'multiply' });
  else if (effect === 'knockout') piece.style.background = String(p.color);
  else (piece.style as CSSStyleDeclaration & { backdropFilter: string }).backdropFilter = 'hue-rotate(180deg) saturate(1.4)';
  piece.dataset.texturizeCutout = '';
  out.push(piece);
  if (torn && Number(p.edge) > 0.05) {
    const outer = tornPolygon(cx, cy, hw, hh, Number(p.rotate), jag, seed);
    const inner = tornPolygon(cx, cy, hw, hh, Number(p.rotate), jag, seed + 7, -Math.max(1.2, 3 * unit * Number(p.edge)));
    const rim = document.createElement('div');
    Object.assign(rim.style, base, { background: '#f7f5f0', clipPath: `polygon(evenodd, ${poly(outer)}, ${poly(inner.reverse())})`, opacity: String(opacity) });
    rim.dataset.texturizeCutout = '';
    out.push(rim);
  }
  return out;
}
