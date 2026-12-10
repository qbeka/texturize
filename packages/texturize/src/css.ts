/**
 * Pure CSS/SVG export. Compiles a preset to one SVG filter that runs on any DOM
 * element in every browser, without WebGL. Tone layers (gradient map, halftone,
 * riso, photocopy, screenprint, dither, emboss) become filter primitives. Grain
 * and paper become feTurbulence. Content-independent layers that SVG can't draw
 * well (lace, line accents, dust, scans) can be baked into a plate image and
 * passed in as `plateUrl`; it is multiplied on top inside the same filter.
 */
import { LAYERS } from './layers/index.js';
import { hexToRgb, sampleStops, type RGB } from './color.js';
import { slugOf } from './presets.js';
import { normalizePreset } from './schema.js';
import type { Layer, Preset } from './types.js';

export interface CSSOptions {
  /** Reference short side in CSS px used to convert units to px (default 600). */
  size?: number;
  /** Baked plate (see bakePlate): drawn over the element by a `<class>-plate` wrapper's ::after. */
  plateUrl?: string;
  /** Class name for the snippet (default derived from the preset name). */
  className?: string;
}

export interface CSSExport {
  id: string;
  className: string;
  /** `<svg>` with the filter. Paste once anywhere in the page. */
  svg: string;
  /** CSS rules: the filter on a copy of the background (`::before`) and on graphics, so text stays sharp. */
  css: string;
  /** Standalone data-URI grain for sites that only want grain. */
  grainDataUri: string;
  /** Both together, ready to paste. */
  snippet: string;
  /** Layer types that have no CSS equivalent and were skipped. */
  skipped: string[];
}

const f = (n: number) => (Math.round(n * 10000) / 10000).toString();
const table = (vals: number[]) => vals.map(f).join(' ');

class FilterBuilder {
  parts: string[] = [];
  n = 0;
  last = 'SourceGraphic';
  id(prefix: string) { return `${prefix}${this.n++}`; }
  add(xml: string, result: string) { this.parts.push(xml); this.last = result; return result; }
}

function lumaMatrix(): string {
  return '0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0';
}

function mapToColors(b: FilterBuilder, input: string, colors: RGB[], type: 'table' | 'discrete' = 'table'): string {
  const r = b.id('map');
  const ch = (i: 0 | 1 | 2) => colors.map((c) => c[i]);
  return b.add(
    `<feComponentTransfer in="${input}" result="${r}"><feFuncR type="${type}" tableValues="${table(ch(0))}"/><feFuncG type="${type}" tableValues="${table(ch(1))}"/><feFuncB type="${type}" tableValues="${table(ch(2))}"/></feComponentTransfer>`,
    r,
  );
}

function gray(b: FilterBuilder, input: string): string {
  const r = b.id('l');
  return b.add(`<feColorMatrix in="${input}" type="matrix" values="${lumaMatrix()}" result="${r}"/>`, r);
}

function contrastFn(c: number, k: number) {
  return c < 0.5 ? 0.5 * Math.pow(2 * c, k) : 1 - 0.5 * Math.pow(2 * (1 - c), k);
}

/** Threshold-map tile for a Euclidean halftone screen at 45 degrees, as a PNG data URI (browser only). */
function spotTile(cellPx: number): { url: string; size: number } | null {
  if (typeof document === 'undefined') return null;
  const size = Math.max(2, Math.round(cellPx * Math.SQRT2));
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(size, size);
  // sample the spot function on a rotated lattice; equalise with a rank sort so the tone stays linear
  const vals: number[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = ((x + 0.5) / size) * 2, v = ((y + 0.5) / size) * 2; // two lattice periods per tile along the diagonal
    const a = (u + v) / 2, bb = (u - v) / 2;
    const fx = a - Math.floor(a) - 0.5, fy = bb - Math.floor(bb) - 0.5;
    vals.push(1 - ((Math.cos(2 * Math.PI * fx) + Math.cos(2 * Math.PI * fy)) * 0.25 + 0.5));
  }
  const order = vals.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
  order.forEach(([, i], rank) => {
    const t = Math.round(((rank + 0.5) / order.length) * 255);
    img.data.set([t, t, t, 255], i * 4);
  });
  ctx.putImageData(img, 0, 0);
  return { url: c.toDataURL('image/png'), size };
}

function halftoneLayer(b: FilterBuilder, l: Layer, unitPx: number, input: string): string {
  const p = l.params;
  const cell = Number(p.cell) * unitPx;
  const tile = spotTile(cell);
  const slope = 6;
  let thr: string;
  if (tile) {
    const ti = b.id('ti'), tt = b.id('tt');
    b.add(`<feImage href="${tile.url}" x="0" y="0" width="${tile.size}" height="${tile.size}" result="${ti}"/>`, ti);
    thr = b.add(`<feTile in="${ti}" result="${tt}"/>`, tt);
  } else {
    const tn = b.id('tn'), tg = b.id('tg');
    b.add(`<feTurbulence type="fractalNoise" baseFrequency="${f(1 / Math.max(cell, 1))}" numOctaves="1" seed="3" result="${tn}"/>`, tn);
    thr = b.add(`<feColorMatrix in="${gray(b, tn)}" type="saturate" values="0" result="${tg}"/>`, tg);
  }
  const k = Number(p.contrast);
  const src = p.mode === 'cmyk' ? input : gray(b, input);
  const ct = b.id('ct');
  const curve = Array.from({ length: 17 }, (_, i) => contrastFn(i / 16, k));
  b.add(`<feComponentTransfer in="${src}" result="${ct}"><feFuncR type="table" tableValues="${table(curve)}"/><feFuncG type="table" tableValues="${table(curve)}"/><feFuncB type="table" tableValues="${table(curve)}"/></feComponentTransfer>`, ct);
  const ht = b.id('ht');
  b.add(`<feComposite in="${ct}" in2="${thr}" operator="arithmetic" k1="0" k2="${slope}" k3="${slope}" k4="${f(0.5 - slope)}" result="${ht}"/>`, ht);
  const paper = hexToRgb(String(p.paper));
  if (p.mode === 'cmyk') {
    const r = b.id('hc');
    return b.add(`<feComponentTransfer in="${ht}" result="${r}"><feFuncR type="linear" slope="${f(paper[0])}"/><feFuncG type="linear" slope="${f(paper[1])}"/><feFuncB type="linear" slope="${f(paper[2])}"/></feComponentTransfer>`, r);
  }
  return mapToColors(b, ht, [hexToRgb(String(p.ink)), paper]);
}

function rgbPinv(inks: RGB[]): number[][] {
  // least squares a = (A^T A)^-1 A^T (1 - rgb), A columns = 1 - ink
  const A = inks.map((c) => c.map((v) => 1 - v));
  const n = A.length;
  const ata = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => A[i].reduce((s, v, k) => s + v * A[j][k], 0)));
  const inv = invert(ata);
  return inv.map((row) => [0, 1, 2].map((k) => row.reduce((s, v, j) => s + v * A[j][k], 0)));
}

function invert(m: number[][]): number[][] {
  const n = m.length;
  const a = m.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    const d = a[i][i] || 1e-6;
    for (let j = 0; j < 2 * n; j++) a[i][j] /= d;
    for (let r = 0; r < n; r++) if (r !== i) { const k = a[r][i]; for (let j = 0; j < 2 * n; j++) a[r][j] -= k * a[i][j]; }
  }
  return a.map((r) => r.slice(n));
}

function risoLayer(b: FilterBuilder, l: Layer, unitPx: number, input: string, seed: number): string {
  const p = l.params;
  const inks = (p.inks as string[]).map(hexToRgb);
  const pinv = rgbPinv(inks);
  const paper = hexToRgb(String(p.paper));
  const noise = uniformNoise(b, 0.9 / Math.max(Number(p.grain) * unitPx, 0.5), seed);
  const layers: string[] = [];
  inks.forEach((ink, i) => {
    const row = pinv[i];
    // amount a_i = sum row_k * (1 - c_k) = sum(row) - row . c  -> written to RGB as a grey value
    const off = row.reduce((s, v) => s + v, 0) * Number(p.density);
    const m = row.map((v) => -v * Number(p.density));
    const am = b.id('ra');
    b.add(`<feColorMatrix in="${input}" type="matrix" values="${f(m[0])} ${f(m[1])} ${f(m[2])} 0 ${f(off)}  ${f(m[0])} ${f(m[1])} ${f(m[2])} 0 ${f(off)}  ${f(m[0])} ${f(m[1])} ${f(m[2])} 0 ${f(off)}  0 0 0 0 1" result="${am}"/>`, am);
    const dx = (((seed >> (i * 4)) & 15) / 7.5 - 1) * Number(p.misreg) * unitPx;
    const dy = (((seed >> (i * 4 + 2)) & 15) / 7.5 - 1) * Number(p.misreg) * unitPx;
    const mo = b.id('ro');
    b.add(`<feOffset in="${am}" dx="${f(dx)}" dy="${f(dy)}" result="${mo}"/>`, mo);
    // grain: amount + noise - 0.5, steep
    const g = b.id('rg');
    b.add(`<feComposite in="${mo}" in2="${noise}" operator="arithmetic" k2="3" k3="3" k4="-2.5" result="${g}"/>`, g);
    const col = b.id('rc');
    const inv = ink.map((v) => 1 - v);
    b.add(`<feColorMatrix in="${g}" type="matrix" values="${f(-inv[0])} 0 0 0 1  ${f(-inv[1])} 0 0 0 1  ${f(-inv[2])} 0 0 0 1  0 0 0 0 1" result="${col}"/>`, col);
    layers.push(col);
  });
  const fl = b.id('rp');
  b.add(`<feFlood flood-color="rgb(${paper.map((v) => Math.round(v * 255)).join(',')})" result="${fl}"/>`, fl);
  let acc = fl;
  for (const lay of layers) {
    const r = b.id('rm');
    acc = b.add(`<feBlend in="${lay}" in2="${acc}" mode="multiply" result="${r}"/>`, r);
  }
  return acc;
}

/** fractalNoise, grey, alpha 1, contrast stretched so it spans ~0..1 like a threshold map. */
function uniformNoise(b: FilterBuilder, freq: number, seed: number, octaves = 2): string {
  const n = b.id('un'), g = b.id('ug');
  b.add(`<feTurbulence type="fractalNoise" baseFrequency="${f(freq)}" numOctaves="${octaves}" seed="${seed % 1000}" result="${n}"/>`, n);
  return b.add(`<feColorMatrix in="${n}" type="matrix" values="1.1 1.1 1.1 0 -1.15  1.1 1.1 1.1 0 -1.15  1.1 1.1 1.1 0 -1.15  0 0 0 0 1" result="${g}"/>`, g);
}

function grainPrims(b: FilterBuilder, input: string, amount: number, sizePx: number, seed: number): string {
  const n = b.id('gn'), g = b.id('gg'), out = b.id('go');
  b.add(`<feTurbulence type="fractalNoise" baseFrequency="${f(0.7 / Math.max(sizePx, 0.5))}" numOctaves="2" seed="${seed % 1000}" stitchTiles="stitch" result="${n}"/>`, n);
  const a = Math.min(1, amount * 0.9);
  b.add(`<feColorMatrix in="${n}" type="matrix" values="0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0 0 0 0 ${f(a)}" result="${g}"/>`, g);
  return b.add(`<feBlend in="${g}" in2="${input}" mode="soft-light" result="${out}"/>`, out);
}

export function toCSS(presetIn: Preset, opts: CSSOptions = {}): CSSExport {
  const preset = normalizePreset(presetIn);
  const slug = slugOf(preset.name) || 'texture';
  const id = `tx-${slug}`;
  const className = opts.className ?? `tx-${slug}`;
  const unitPx = (opts.size ?? 600) / 1000;
  const b = new FilterBuilder();
  const skipped: string[] = [];
  let cur = 'SourceGraphic';
  let seed = preset.seed;
  for (const l of preset.layers) {
    if (!l.enabled) continue;
    seed = (Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0) || 1;
    const before = cur;
    const p = l.params;
    switch (l.type) {
      case 'duotone': {
        const stops = p.stops as string[];
        const k = Number(p.contrast), mid = Number(p.mid);
        const vals = Array.from({ length: 33 }, (_, i) => {
          let x = i / 32;
          x = Math.min(1, Math.max(0, x + mid * (1 - Math.abs(2 * x - 1))));
          return sampleStops(stops, contrastFn(x, k));
        });
        cur = mapToColors(b, gray(b, cur), vals);
        break;
      }
      case 'halftone':
        cur = halftoneLayer(b, l, unitPx, cur);
        break;
      case 'riso':
        cur = risoLayer(b, l, unitPx, cur, seed);
        break;
      case 'xerox': {
        const g = gray(b, cur);
        const c = b.id('xc');
        const n = uniformNoise(b, 0.6 / unitPx, seed);
        const k = Number(p.contrast) * 1.6;
        const grit = Number(p.grit) * 0.5;
        b.add(`<feComposite in="${g}" in2="${n}" operator="arithmetic" k2="${f(k)}" k3="${f(grit * k)}" k4="${f(0.5 - k * Number(p.threshold) - grit * k * 0.5)}" result="${c}"/>`, c);
        cur = mapToColors(b, c, [hexToRgb(String(p.ink)), hexToRgb(String(p.paper))]);
        break;
      }
      case 'screenprint': {
        const inks = (p.inks as string[]).map(hexToRgb);
        const paper = hexToRgb(String(p.paper));
        const blur = Number(p.simplify) * 2.2 * unitPx;
        let src = cur;
        if (blur > 0.3) { const bl = b.id('sb'); src = b.add(`<feGaussianBlur in="${cur}" stdDeviation="${f(blur)}" result="${bl}"/>`, bl); }
        // discrete bands, darkest ink for the darkest band
        const bands = [...inks].reverse().concat([paper]);
        cur = mapToColors(b, gray(b, src), bands, 'discrete');
        break;
      }
      case 'dither': {
        const g = gray(b, cur);
        const c = b.id('dc');
        const n = uniformNoise(b, 0.7 / Math.max(Number(p.pixel) * unitPx, 0.5), seed, 1);
        b.add(`<feComposite in="${g}" in2="${n}" operator="arithmetic" k2="8" k3="8" k4="-7.5" result="${c}"/>`, c);
        cur = p.palette === 'source' ? c : mapToColors(b, c, [hexToRgb(String(p.ink)), hexToRgb(String(p.paper))]);
        break;
      }
      case 'letterpress': {
        // mono halftone plate in the ink, then a soft deboss from the plate itself
        const ht = { ...l, params: { ...l.params, mode: p.plate === 'solid' ? 'mono' : 'mono', angle: 45, gain: 0.08, rough: 0.2, contrast: 1.0 } } as Layer;
        cur = halftoneLayer(b, ht, unitPx, cur);
        const g = gray(b, cur);
        const lit = b.id('ll'), out = b.id('lo');
        b.add(`<feDiffuseLighting in="${g}" surfaceScale="${f(-Number(p.depth) * 2.2)}" diffuseConstant="1.1" lighting-color="#ffffff" result="${lit}"><feDistantLight azimuth="${f(Number(p.light) + 90)}" elevation="60"/></feDiffuseLighting>`, lit);
        cur = b.add(`<feBlend in="${lit}" in2="${cur}" mode="multiply" result="${out}"/>`, out);
        break;
      }
      case 'emboss': {
        const g = gray(b, cur);
        const lit = b.id('el'), out = b.id('eo');
        const az = Number(p.angle);
        b.add(`<feDiffuseLighting in="${g}" surfaceScale="${f(Number(p.depth) * 3 * (p.mode === 'emboss' ? 1 : -1))}" diffuseConstant="1.15" lighting-color="#ffffff" result="${lit}"><feDistantLight azimuth="${f(az)}" elevation="55"/></feDiffuseLighting>`, lit);
        cur = b.add(`<feBlend in="${lit}" in2="${cur}" mode="multiply" result="${out}"/>`, out);
        break;
      }
      case 'grain':
        cur = grainPrims(b, cur, Number(p.amount), Number(p.size) * unitPx, seed);
        break;
      case 'paper': {
        const n = b.id('pn'), lit = b.id('pl'), t = b.id('pt'), out = b.id('po');
        const tint = hexToRgb(String(p.tint));
        b.add(`<feTurbulence type="fractalNoise" baseFrequency="${f(0.5 / unitPx)} ${f(0.9 / unitPx)}" numOctaves="3" seed="${seed % 1000}" result="${n}"/>`, n);
        b.add(`<feDiffuseLighting in="${n}" surfaceScale="${f(0.6 + Number(p.tooth) * 1.6)}" diffuseConstant="1" lighting-color="rgb(${tint.map((v) => Math.round(v * 255)).join(',')})" result="${lit}"><feDistantLight azimuth="225" elevation="62"/></feDiffuseLighting>`, lit);
        b.add(`<feComponentTransfer in="${lit}" result="${t}"><feFuncR type="linear" slope="0.35" intercept="${f(tint[0] * 0.68)}"/><feFuncG type="linear" slope="0.35" intercept="${f(tint[1] * 0.68)}"/><feFuncB type="linear" slope="0.35" intercept="${f(tint[2] * 0.68)}"/></feComponentTransfer>`, t);
        cur = b.add(`<feBlend in="${t}" in2="${cur}" mode="multiply" result="${out}"/>`, out);
        break;
      }
      default:
        if (!skipped.includes(l.type)) skipped.push(l.type);
    }
    // layer opacity: mix with the previous result
    if (l.opacity < 1 && cur !== before) {
      const o = b.id('op');
      cur = b.add(`<feComposite in="${cur}" in2="${before}" operator="arithmetic" k2="${f(l.opacity)}" k3="${f(1 - l.opacity)}" result="${o}"/>`, o);
    }
  }
  if (opts.plateUrl) {
    // the plate (lace, lines, dust, paper pieces) sits on top as ::after with normal blending
    for (const t of [...skipped]) if (LAYERS[t]?.plate || t === 'cutout') skipped.splice(skipped.indexOf(t), 1);
  }
  const clip = b.id('cl');
  b.add(`<feComposite in="${cur}" in2="SourceGraphic" operator="in" result="${clip}"/>`, clip);

  const svg = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${b.parts.join('')}</filter></svg>`;
  const grainSvg = `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.55 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>`;
  const grainDataUri = `url("data:image/svg+xml,${grainSvg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'")}")`;
  // the look goes on a copy of the background and on graphics; text and controls stay sharp
  const css = [
    `.${className} { position: relative; isolation: isolate; }`,
    `.${className}::before { content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none; border-radius: inherit; background: inherit; filter: url(#${id}); }`,
    `.${className} :is(svg, img, canvas, video, [role=img]) { filter: url(#${id}); }`,
    ...(opts.plateUrl ? [
      `.${className}-plate { position: relative; isolation: isolate; }`,
      `.${className}-plate::after { content: ""; position: absolute; inset: 0; pointer-events: none; border-radius: inherit; background: url("${opts.plateUrl}") center / 100% 100% no-repeat; }`,
    ] : []),
  ].join('\n');
  const snippet = `<!-- texturize: ${preset.name} -->\n${svg}\n<style>\n${css}\n</style>`;
  return { id, className, svg, css, grainDataUri, snippet, skipped };
}
