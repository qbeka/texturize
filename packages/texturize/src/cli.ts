#!/usr/bin/env node
// texturize poster in.jpg -o poster.png
// Renders the poster in Node with @napi-rs/canvas, at print size by default.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  Poster, POSTER_PRINT, decodePosterOptions, sanitizePosterOptions,
  type CanvasLike, type PosterOptions, type PosterSubject,
} from './poster/index.js';

const HELP = `Usage
  texturize poster <photo> [-o poster.png] [options]

Options
  -o, --out <file>       PNG to write (default: <photo>-poster.png)
  --headline <text>      the bold italic line
  --body <text>          the mono paragraph
  --word <text>          the vertical word
  --title <text>         the title card text
  --accent <hex>         pen, tiles and type colour, like #d9262b
  --lace <name|file>     filet, collar, needle, tulle, or a scan of your own
  --preset <file|link>   a preset JSON from the app, or a share link
  --face <x,y,w,h>       face box as fractions of the photo, when the guess is off
  --width <px>           output width; height is width x 1.25 (default 2400)
  --seed <n>             grain and stitch seed
  -h, --help
`;

const SCANS: Record<string, string> = { collar: 'lace-collar-black', needle: 'lace-needle-fragment', tulle: 'lace-tulle-floral' };

type Napi = typeof import('@napi-rs/canvas');

async function canvasModule(): Promise<Napi> {
  try {
    return await import('@napi-rs/canvas');
  } catch {
    fail('The poster command needs @napi-rs/canvas. Install it with: npm i @napi-rs/canvas');
  }
}

function fail(msg: string): never {
  process.stderr.write(`texturize: ${msg}\n`);
  process.exit(1);
}

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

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

async function loadPreset(v: string): Promise<Partial<PosterOptions>> {
  if (existsSync(v)) {
    const j = JSON.parse(await readFile(v, 'utf8'));
    return sanitizePosterOptions((j && typeof j === 'object' && 'options' in j ? j.options : j) ?? {});
  }
  const code = /[?&]p=([^&#]+)/.exec(v)?.[1] ?? v;
  const o = decodePosterOptions(code);
  if (!Object.keys(o).length) fail(`could not read the preset ${v}`);
  return o;
}

export async function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      headline: { type: 'string' }, body: { type: 'string' }, word: { type: 'string' }, title: { type: 'string' },
      accent: { type: 'string' }, lace: { type: 'string' }, preset: { type: 'string' }, face: { type: 'string' },
      width: { type: 'string' }, seed: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !positionals.length) { process.stdout.write(HELP); return; }
  const [cmd, input] = positionals;
  if (cmd !== 'poster') fail(`unknown command ${cmd}\n\n${HELP}`);
  if (!input) fail(`which photo? texturize poster <photo>`);
  if (!existsSync(input)) fail(`no file at ${input}`);

  const napi = await canvasModule();
  napi.GlobalFonts.registerFromPath(here('../fonts/inter-latin-wght-normal.woff2'), 'Inter Variable');
  napi.GlobalFonts.registerFromPath(here('../fonts/inter-latin-wght-italic.woff2'), 'Inter Variable');
  napi.GlobalFonts.registerFromPath(here('../fonts/geist-mono-latin-wght-normal.woff2'), 'Geist Mono Variable');
  const create = (w: number, h: number) => napi.createCanvas(w, h) as unknown as CanvasLike;

  const options: Partial<PosterOptions> = values.preset ? await loadPreset(values.preset) : {};
  for (const k of ['headline', 'body', 'word', 'title'] as const) if (values[k] !== undefined) options[k] = values[k];
  if (values.accent) {
    if (!/^#?[0-9a-f]{6}$/i.test(values.accent)) fail(`accent should be a hex colour like #d9262b`);
    options.accent = values.accent.startsWith('#') ? values.accent : `#${values.accent}`;
  }
  if (values.seed) options.seed = Number(values.seed) | 0;

  const poster = new Poster({ createCanvas: create, options });
  const lace = values.lace ?? options.lace;
  if (lace && lace !== 'filet') {
    const file = SCANS[lace] ? here(`../textures/lace/${SCANS[lace]}.webp`) : lace;
    if (!existsSync(file)) fail(`no lace called ${lace}: use filet, collar, needle, tulle or a path to a scan`);
    const key = SCANS[lace] ? lace : 'yours';
    poster.setLace(key, await napi.loadImage(await readFile(file)) as unknown as CanvasImageSource);
    poster.set({ lace: key });
  } else poster.set({ lace: 'filet' });

  const photo = await napi.loadImage(await readFile(input));
  let subject: PosterSubject;
  if (values.face) {
    const f = values.face.split(',').map(Number);
    if (f.length !== 4 || f.some((v) => !Number.isFinite(v))) fail('face should be four fractions: x,y,w,h');
    subject = { face: { x: f[0], y: f[1], w: f[2], h: f[3] } };
  } else {
    const s = 96 / Math.max(photo.width, photo.height);
    const sw = Math.max(1, Math.round(photo.width * s)), sh = Math.max(1, Math.round(photo.height * s));
    const small = napi.createCanvas(sw, sh), g = small.getContext('2d');
    g.drawImage(photo, 0, 0, sw, sh);
    subject = guessFace(g.getImageData(0, 0, sw, sh).data, sw, sh);
  }
  poster.setPhoto(photo as unknown as CanvasImageSource, subject);

  const width = values.width ? Math.max(200, Math.min(8000, Number(values.width) | 0)) : POSTER_PRINT.width;
  const out = napi.createCanvas(width, Math.round(width * 1.25));
  poster.draw(out as unknown as CanvasLike);
  const file = resolve(values.out ?? `${basename(input, extname(input))}-poster.png`);
  await writeFile(file, await out.encode('png'));
  process.stdout.write(`${file}\n`);
}

// run when called as the bin (through its symlink) or directly, not when imported
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
}
