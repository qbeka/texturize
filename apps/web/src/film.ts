/**
 * The case-study film behind /demo/?film=1, at 1920x1080.
 *
 * Every pixel-heavy state (poster build steps, the halftone macro, a second portrait's collage,
 * the Letterpress close-up, the textured card) renders once at boot. The film itself only moves
 * those surfaces with transforms, opacity and clip-path, as a pure function of time, so any frame
 * can be reproduced with __film.seek(t). Posters that hold still are rendered at 2x and
 * area-downsampled to their exact on-screen size, so halftone screens never resample into moire.
 */
import './film.css';
import { Texturizer, presetByName, texturize, type Preset, type Subject } from 'texturize';
import { LAYERS, hasPreset } from 'texturize/internal';
import { resolveTexture } from './assets';
import { CARD_HTML } from './ui-card';
import { h } from './ui/dom';

export interface FilmDeps {
  manual: boolean;
  subjectFor(img: HTMLImageElement): Promise<Subject | undefined>;
  loadPortrait(): Promise<HTMLImageElement>;
}

const W = 1920, H = 1080;
const DURATION = 13500;
const HERO = 'Photomontage';
const MACRO_LOOK = hasPreset('Letterpress') ? 'Letterpress' : HERO;
const SECOND = '/photos/portrait-sunglasses-chair.jpg';

// ------------------------------------------------------------------ easing
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));

/** CSS-style cubic bezier, solved with Newton steps. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (u: number) => ((ax * u + bx) * u + cx) * u;
  const dx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let u = x;
    for (let i = 0; i < 8; i++) { const e = sx(u) - x; const d = dx(u); if (Math.abs(e) < 1e-6 || Math.abs(d) < 1e-6) break; u -= e / d; }
    return ((ay * u + by) * u + cy) * u;
  };
}
const inOut = bezier(0.65, 0, 0.35, 1);
const out = bezier(0.22, 1, 0.36, 1);
const dolly = bezier(0.55, 0, 0.12, 1);
const pushIn = bezier(0.7, 0, 0.84, 0.2);
const reveal = bezier(0.45, 0, 0.2, 1);
const glide = bezier(0.37, 0, 0.63, 1);

/** Damped spring step response (mass 1), t in ms from release. */
function spring(t: number, stiffness = 170, damping = 22): number {
  if (t <= 0) return 0;
  const s = t / 1000, w0 = Math.sqrt(stiffness), z = damping / (2 * w0);
  if (z >= 1) return 1 - Math.exp(-w0 * s) * (1 + w0 * s);
  const wd = w0 * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w0 * s) * (Math.cos(wd * s) + ((z * w0) / wd) * Math.sin(wd * s));
}

// ------------------------------------------------------------------ timeline (ms)
const T = {
  pushA: 1000, pushB: 1800,
  pullA: 2300, pullB: 4700,
  titleA: 4000, outA: 5200,
  dropA: 5200, dropRel: 5650, wipeA: 5850, wipeB: 6250, dropOut: 6450,
  cardIn: 6500, jsonA: 6700, jsonLand: 7250, revealB: 7950, tiltA: 7250, tiltB: 8750,
  lpA: 8650, lpIn: 9200, lpOut: 10850, lpB: 11350,
  chipA: 11400, markA: 11550,
};

// camera stops: D = poster display height, p = poster point (0..1) held at screen point q.
// Every resting stop uses the same D, so the finished poster only ever translates at 1:1.
interface Cam { D: number; px: number; py: number; qx: number; qy: number }
const POSTER_D = 800;
const EYE = { x: 0.455, y: 0.3 };
const OPEN: Cam = { D: 2880, px: 0.5, py: 0.27, qx: 960, qy: 540 };
const OPEN2: Cam = { ...OPEN, D: 3050 };
const MACRO: Cam = { D: 8400, px: EYE.x, py: EYE.y, qx: 960, qy: 540 };
const MACRO2: Cam = { ...MACRO, D: 8000, px: EYE.x + 0.008 };
const BUILT: Cam = { D: POSTER_D, px: 0.5, py: 0.5, qx: 720, qy: 540 };
const SIDE: Cam = { D: POSTER_D, px: 0.5, py: 0.5, qx: 560, qy: 540 };
const HEROC: Cam = { D: POSTER_D, px: 0.5, py: 0.5, qx: 610, qy: 520 };
const CARD_SIDE = { x: 1335, y: 540, s: 1.42 };
const CARD_HERO = { x: 1300, y: 520, s: 1.32 };
// the second portrait drops into the card's slot
const SLOT = { x: CARD_SIDE.x, y: 540, D: POSTER_D };
// where the JSON pill lands, relative to the card centre in stage px
const LAND = { dx: -150, dy: -300 };
// hero drift, px over the hold
const DRIFT = 18;

function camLerp(a: Cam, b: Cam, x: number): Cam {
  return { D: Math.exp(lerp(Math.log(a.D), Math.log(b.D), x)), px: lerp(a.px, b.px, x), py: lerp(a.py, b.py, x), qx: lerp(a.qx, b.qx, x), qy: lerp(a.qy, b.qy, x) };
}
const heroDrift = (t: number) => (glide(prog(t, T.lpOut, DURATION)) - 0.5) * DRIFT;

function camAt(t: number): Cam {
  if (t < T.pushA) return camLerp(OPEN, OPEN2, t / T.pushA);
  if (t < T.pushB) return camLerp(OPEN2, MACRO, pushIn(prog(t, T.pushA, T.pushB)) * 0.25 + inOut(prog(t, T.pushA, T.pushB)) * 0.75);
  if (t < T.pullA) return camLerp(MACRO, MACRO2, prog(t, T.pushB, T.pullA));
  if (t < T.outA) return camLerp(MACRO2, BUILT, dolly(prog(t, T.pullA, T.pullB)));
  if (t < T.lpIn) return camLerp(BUILT, SIDE, spring(t - T.outA, 120, 22));
  return { ...HEROC, qx: HEROC.qx - heroDrift(t) };
}

// ------------------------------------------------------------------ build steps
const RANK: Record<string, number> = { duotone: 0, halftone: 0, riso: 0, xerox: 0, screenprint: 0, dither: 0, letterpress: 0, paper: 1, fabric: 1, texture: 1, lace: 2, cutout: 3, lines: 4, emboss: 5, foil: 5, grain: 6, dust: 6 };
interface Step { layers: number[]; names: string[] }
function buildSteps(p: Preset): Step[] {
  const idx = p.layers.map((l, i) => ({ l, i })).filter(({ l }) => l.enabled);
  const rank = (t: string) => RANK[t] ?? 5;
  const name = (i: number) => p.layers[i].name ?? LAYERS[p.layers[i].type]?.label ?? p.layers[i].type;
  const steps: Step[] = [];
  const first = idx.filter(({ l }) => rank(l.type) === 0).map(({ i }) => i);
  const last = idx.filter(({ l }) => rank(l.type) === 6).map(({ i }) => i);
  if (first.length) steps.push({ layers: first, names: first.map(name) });
  for (const { i } of idx.filter(({ l }) => rank(l.type) > 0 && rank(l.type) < 6).sort((a, b) => rank(a.l.type) - rank(b.l.type) || a.i - b.i)) {
    steps.push({ layers: [i], names: [name(i)] });
  }
  if (last.length) steps.push({ layers: last, names: last.map(name) });
  return steps;
}
function presetUpTo(p: Preset, steps: Step[], k: number): Preset {
  const on = new Set(steps.slice(0, k + 1).flatMap((s) => s.layers));
  return { ...p, layers: p.layers.map((l, i) => ({ ...l, enabled: l.enabled && on.has(i) })) };
}

// ------------------------------------------------------------------ state
export interface FilmState {
  t: number;
  beat: 'photo' | 'macro' | 'build' | 'drop' | 'interface' | 'press' | 'hero';
  cam: Cam;
  zoom: number;
  tone: number;
  steps: number[];
  final: number;
  card: { x: number; y: number; s: number; o: number; rx: number; ry: number; reveal: number };
  json: { x: number; y: number; s: number; o: number };
  drop: { x: number; y: number; s: number; r: number; o: number; wipe: number };
  press: { clipTop: number; clipBottom: number; pan: number };
  chip: number;
  mark: number;
  grain: number;
  done: boolean;
}

// live grain on the hero hold, so the last frames never sit still
const GRAIN_FPS = 8, GRAIN_N = 6;

function makeStateAt(nSteps: number, landAt: number[]) {
  return function stateAt(tIn: number): FilmState {
    const t = clamp(tIn, 0, DURATION);
    const cam = camAt(t);
    const beat: FilmState['beat'] = t < T.pushA ? 'photo' : t < T.pullA ? 'macro' : t < T.outA ? 'build' : t < T.dropOut ? 'drop' : t < T.lpIn ? 'interface' : t < T.lpOut ? 'press' : 'hero';
    const steps = landAt.map((a) => clamp((t - a) / 240));
    const final = Math.min(steps[nSteps - 1] ?? 1, clamp((1150 - cam.D) / 200));
    // card: springs in, the texture spreads from where the JSON lands, then one automatic tilt
    const inS = spring(t - T.cardIn, 150, 20);
    let card = { x: CARD_SIDE.x, y: CARD_SIDE.y + (1 - inS) * 70, s: CARD_SIDE.s * lerp(0.96, 1, inS), o: clamp((t - T.cardIn) / 300), rx: 0, ry: 0, reveal: reveal(prog(t, T.jsonLand - 60, T.revealB)) };
    if (t < T.lpIn) {
      const u = prog(t, T.tiltA, T.tiltB), env = Math.sin(Math.PI * u);
      card.ry = 9 * Math.sin(2 * Math.PI * u) * env;
      card.rx = -6 * Math.sin(Math.PI * u) * env;
    } else {
      const sx = spring(t - T.lpOut + 200, 130, 22);
      card = { x: CARD_HERO.x + heroDrift(t), y: CARD_HERO.y, s: CARD_HERO.s * lerp(1.04, 1, sx), o: 1, rx: 0, ry: 0, reveal: 1 };
    }
    // json pill: pops off the poster, arcs onto the card
    const jp = inOut(prog(t, T.jsonA + 150, T.jsonLand));
    const x0 = cam.qx + cam.D * (2 / 3) * 0.5 + 40, y0 = 540;
    const x1 = CARD_SIDE.x + LAND.dx, y1 = CARD_SIDE.y + LAND.dy;
    const json = {
      x: lerp(x0, x1, jp), y: lerp(y0, y1, jp) - Math.sin(jp * Math.PI) * 90,
      s: lerp(0.85, 1, spring(t - T.jsonA, 260, 20)) * (1 - 0.6 * clamp((t - T.jsonLand) / 200)),
      o: clamp((t - T.jsonA) / 160) * (1 - clamp((t - T.jsonLand) / 220)),
    };
    // second portrait: a thumbnail flies in on its own, snaps into the slot, then the collage wipes over it
    const f = out(prog(t, T.dropA, T.dropRel));
    const bx = (1 - f) * (1 - f) * 2010 + 2 * (1 - f) * f * 1760 + f * f * 1420;
    const by = (1 - f) * (1 - f) * 1180 + 2 * (1 - f) * f * 700 + f * f * 600;
    const rel = spring(t - T.dropRel, 210, 22);
    const outP = inOut(prog(t, T.dropOut, T.dropOut + 350));
    const drop = {
      x: lerp(bx, SLOT.x, rel) + outP * 70, y: lerp(by, SLOT.y, rel),
      s: lerp(lerp(0.3, 0.4, f), 1, rel), r: lerp(lerp(-12, -4, f), 0, rel),
      o: clamp((t - T.dropA) / 120) * (1 - outP),
      wipe: inOut(prog(t, T.wipeA, T.wipeB)),
    };
    // press close-up: wipes up over the card, pans slowly, wipes away to the hero
    const press = {
      clipTop: 1 - inOut(prog(t, T.lpA, T.lpIn)),
      clipBottom: inOut(prog(t, T.lpOut, T.lpB)),
      pan: glide(prog(t, T.lpA, T.lpB)),
    };
    return {
      t, beat, cam, zoom: Math.round((cam.D / POSTER_D) * 100),
      // the film opens already printed, so the raw photo never shows
      tone: 1,
      steps, final, card, json, drop, press,
      chip: spring(t - T.chipA, 200, 24) * clamp((t - T.chipA) / 200), mark: clamp((t - T.markA) / 400),
      grain: Math.floor((t / 1000) * GRAIN_FPS) % GRAIN_N,
      done: tIn >= DURATION,
    };
  };
}

// ------------------------------------------------------------------ pixels
/** Render at 2x and box-filter down to exactly w x h, so a 1:1 display has no resampling. */
function renderExact(tx: Texturizer, p: Preset, w: number, hh: number, subject: Subject | undefined): HTMLCanvasElement {
  tx.render(p, { width: w * 2, height: hh * 2, subject });
  const big = document.createElement('canvas');
  big.width = w * 2; big.height = hh * 2;
  const bctx = big.getContext('2d', { willReadFrequently: true })!;
  bctx.drawImage(tx.canvas as HTMLCanvasElement, 0, 0);
  const src = bctx.getImageData(0, 0, w * 2, hh * 2).data;
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const ctx = c.getContext('2d')!;
  const outImg = ctx.createImageData(w, hh);
  const o = outImg.data, sw = w * 8;
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * 2 * sw + x * 8, j = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) o[j + k] = (src[i + k] + src[i + 4 + k] + src[i + sw + k] + src[i + sw + 4 + k] + 2) >> 2;
      o[j + 3] = 255;
    }
  }
  ctx.putImageData(outImg, 0, 0);
  return c;
}

/** Mono film grain plates, seeded so every run is identical. */
function grainPlates(n: number, w: number, hh: number): HTMLCanvasElement[] {
  let s = 0x2f6b9a1d;
  const rnd = () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
  return Array.from({ length: n }, () => {
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, hh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = 128 + ((rnd() + rnd() - 1) * 90) | 0;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  });
}

// ------------------------------------------------------------------ boot
export async function runFilm(deps: FilmDeps): Promise<void> {
  document.body.classList.add('film');
  const photo = await deps.loadPortrait();
  const aspect = photo.naturalWidth / photo.naturalHeight;
  const stage = h('div', { class: 'fs' });
  document.body.append(stage);
  const fit = () => {
    const s = Math.min(innerWidth / W, innerHeight / H);
    stage.style.transform = `translate(${(innerWidth - W * s) / 2}px, ${(innerHeight - H * s) / 2}px) scale(${s})`;
  };
  fit();
  addEventListener('resize', fit);
  // the plain portrait is on screen from the first paint, before anything renders
  const plainImg = photo.cloneNode() as HTMLImageElement;
  plainImg.className = 'lvl';
  Object.assign(plainImg.style, { width: `${photo.naturalWidth}px`, height: `${photo.naturalHeight}px` });
  {
    const c = camAt(0), ph = c.D;
    plainImg.style.transform = `translate(${c.qx - c.px * ph * aspect}px, ${c.qy - c.py * ph}px) scale(${ph / photo.naturalHeight})`;
  }
  stage.append(plainImg);
  const second = new Image();
  second.src = SECOND;
  await second.decode();
  const [subject, subject2] = await Promise.all([deps.subjectFor(photo), deps.subjectFor(second), document.fonts.ready]);

  const tx = new Texturizer({ resolveTexture, preserveDrawingBuffer: true });
  tx.setSource(photo);
  const hero = presetByName(HERO);
  const pressPreset = presetByName(MACRO_LOOK);
  await Promise.all([tx.loadTextures(hero), tx.loadTextures(pressPreset)]);
  const steps = buildSteps(hero);

  const snap = (p: Preset, w: number, hh: number) => {
    tx.render(p, { width: w, height: hh, subject });
    const c = document.createElement('canvas');
    c.width = tx.canvas.width; c.height = tx.canvas.height;
    c.getContext('2d')!.drawImage(tx.canvas as HTMLCanvasElement, 0, 0);
    return c;
  };
  const lvl = (el: HTMLCanvasElement | HTMLImageElement, w: number, hh: number) => {
    el.classList.add('lvl');
    el.style.width = `${w}px`; el.style.height = `${hh}px`;
    return { el, w, h: hh };
  };

  // poster levels: plain photo, a large halftone level for the macro, build steps, and the finished poster at 1:1
  const L1H = 1600, L1W = Math.round(L1H * aspect);
  const L0H = Math.min(4200, tx.maxSize), L0W = Math.round(L0H * aspect);
  const FH = POSTER_D, FW = Math.round(FH * aspect);
  const shadow = h('div', { class: 'poster-shadow', style: `width:${FW}px;height:${FH}px` });
  const plain = lvl(plainImg, photo.naturalWidth, photo.naturalHeight);
  const stepLv = steps.map((_, k) => lvl(snap(presetUpTo(hero, steps, k), L1W, L1H), L1W, L1H));
  const macro = lvl(snap(presetUpTo(hero, steps, 0), L0W, L0H), L0W, L0H);
  tx.trim();
  const finalLv = lvl(renderExact(tx, hero, FW, FH, subject), FW, FH);

  // press close-up: about 400% of the poster, shown at 1:1 and panned across the face
  // at least as wide as the frame plus the pan, so a narrow portrait never leaves an empty strip at the edge
  const PAN = 360;
  const PW = Math.max(Math.round(POSTER_D * aspect * 4), W + PAN), PH = Math.round(PW / aspect);
  const PZOOM = Math.round((PW / (POSTER_D * aspect)) * 100);
  const eyes = subject?.eyes;
  const fcx = eyes ? (eyes[0][0] + eyes[1][0]) / 2 : 0.52, fcy = eyes ? (eyes[0][1] + eyes[1][1]) / 2 + 0.035 : 0.31;
  const px0 = Math.round(clamp(fcx * PW - (W + PAN) / 2, 0, PW - W - PAN));
  const py0 = Math.round(clamp(fcy * PH - H / 2, 0, PH - H));
  tx.render(pressPreset, { width: PW, height: PH, subject });
  const pressCv = document.createElement('canvas');
  pressCv.width = W + PAN; pressCv.height = H;
  pressCv.getContext('2d')!.drawImage(tx.canvas as HTMLCanvasElement, px0, py0, W + PAN, H, 0, 0, W + PAN, H);
  tx.trim();

  // the second portrait, plain and collaged with the same preset at its own face
  const SW = Math.round(SLOT.D * (second.naturalWidth / second.naturalHeight)), SH = SLOT.D;
  tx.setSource(second);
  const dropCv = renderExact(tx, hero, SW, SH, subject2);
  tx.setSource(photo);
  tx.trim();
  const dropImg = second.cloneNode() as HTMLImageElement;
  const dropBox = h('div', { class: 'drop', style: `width:${SW}px;height:${SH}px` }, dropImg, dropCv);

  // type
  const zoom = h('div', { class: 'zoom mono' }, h('b', null, '100%'), h('span', null, steps[0]?.names.at(-1) ?? 'Halftone'));
  const titleEl = h('div', { class: 'title' }, ...HERO.split(' ').flatMap((wd, i) => [i ? ' ' : '', h('span', null, wd)]));
  const fileEl = h('div', { class: 'file mono' }, h('i'), 'photomontage.json');
  const listItems = steps.flatMap((s) => s.names).map((n, i) => h('div', null, h('em', null, String(i + 1).padStart(2, '0')), n));
  const itemStep = steps.flatMap((s, k) => s.names.map(() => k));
  const list = h('div', { class: 'list' }, ...listItems);

  // card: plain under, textured on top, revealed from where the JSON lands
  const plainCard = h('div', { class: 'uicard', html: CARD_HTML });
  const txCard = h('div', { class: 'uicard', html: CARD_HTML });
  const txWrap = h('div', { class: 'txwrap' }, txCard);
  const card3d = h('div', { class: 'card3d' }, plainCard, txWrap);
  const cardHost = h('div', { class: 'card-host' }, card3d);
  const json = h('div', { class: 'json mono' }, h('i'), 'photomontage.json');

  const pressPlate = h('div', { class: 'plate' }, pressCv);
  const pressEl = h('div', { class: 'press' }, pressPlate);
  const pressLabel = h('div', { class: 'press-label mono' }, MACRO_LOOK, h('span', null, `${PZOOM}%`));
  const chip = h('div', { class: 'json mono chip' }, h('i'), 'photomontage.json');
  const mark = h('div', { class: 'wordmark' }, h('i'), 'texturize');
  const grains = grainPlates(GRAIN_N, W / 2, H / 2);
  const grainEl = h('div', { class: 'grain' }, ...grains);

  stage.append(shadow, plain.el, ...stepLv.map((l) => l.el), macro.el, finalLv.el, zoom, titleEl, fileEl, list, dropBox, cardHost, json, chip, pressEl, pressLabel, mark, grainEl);

  // live card, rendered once
  const handle = texturize(txCard, hero, { mode: 'backdrop', resolveTexture, dpr: 3 });
  await handle.ready;
  const cardW = card3d.offsetWidth, cardH = card3d.offsetHeight;
  card3d.style.width = `${cardW}px`;

  // build steps land through the dolly, while the step levels are near 1:1
  const D = (t: number) => camAt(t).D;
  let tStart = T.pullA;
  while (tStart < T.pullB && D(tStart) > 2500) tStart += 10;
  let tEnd = tStart;
  while (tEnd < T.pullB && D(tEnd) > 1250) tEnd += 10;
  const landAt = steps.map((_, k) => (k === 0 ? 0 : lerp(tStart, tEnd - 240, (k - 1) / Math.max(1, steps.length - 2))));
  const stateAt = makeStateAt(steps.length, landAt);

  // ---------------------------------------------------------------- apply
  const place = (l: { el: HTMLElement; w: number; h: number }, c: Cam, o: number) => {
    if (o <= 0.001) { l.el.style.visibility = 'hidden'; return; }
    const ph = c.D, pw = l.w * (ph / l.h);
    const x = c.qx - c.px * pw, y = c.qy - c.py * ph;
    l.el.style.visibility = 'visible';
    l.el.style.opacity = o >= 0.999 ? '1' : o.toFixed(3);
    const sc = ph / l.h;
    l.el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)${Math.abs(sc - 1) < 1e-4 ? '' : ` scale(${sc.toFixed(5)})`}`;
  };
  const words = (root: HTMLElement, t0: number, t: number, stagger = 80) => {
    root.querySelectorAll<HTMLElement>('span').forEach((s, i) => {
      const x = spring(t - t0 - i * stagger, 180, 24);
      const o = clamp((t - t0 - i * stagger) / 260);
      s.style.opacity = o.toFixed(3);
      s.style.transform = `translateY(${((1 - x) * 26).toFixed(2)}px)`;
      s.style.filter = o < 1 ? `blur(${((1 - o) * 8).toFixed(2)}px)` : 'none';
    });
  };

  function apply(s: FilmState) {
    const { t, cam } = s;
    const posterVis = t < T.lpIn || t >= T.lpOut;
    // poster levels
    const Dn = cam.D;
    // the large halftone level carries the opening push, then hands over to the build steps on the pull
    const l0 = s.tone * (t < T.pullA ? 1 : clamp((Dn - 3400) / 800));
    const topStep = s.steps.reduce((k, v, i) => (v >= 1 ? i : k), -1);
    place(plain, cam, posterVis && s.tone < 1 ? 1 : 0);
    stepLv.forEach((l, k) => place(l, cam, posterVis && s.tone >= 1 && s.final < 1 && k >= topStep && l0 < 1 ? (k === 0 ? 1 : s.steps[k]) : 0));
    place(macro, cam, posterVis ? l0 : 0);
    place(finalLv, cam, posterVis ? s.final : 0);
    place({ el: shadow, w: FW, h: FH }, cam, posterVis && Dn < 2000 ? clamp((2000 - Dn) / 600) : 0);
    // zoom readout
    zoom.style.opacity = (clamp((t - 300) / 300) * (1 - clamp((t - T.titleA + 200) / 300))).toFixed(3);
    (zoom.firstChild as HTMLElement).textContent = `${s.zoom}%`;
    (zoom.lastChild as HTMLElement).textContent = steps[0]?.names.at(-1) ?? 'Halftone';
    // title, file, list
    const exit = inOut(prog(t, T.outA, T.outA + 400));
    const hideTitle = t >= T.outA + 400;
    titleEl.style.visibility = fileEl.style.visibility = list.style.visibility = hideTitle ? 'hidden' : 'visible';
    words(titleEl, T.titleA, t);
    titleEl.style.transform = fileEl.style.transform = list.style.transform = `translateX(${(-exit * 40).toFixed(2)}px)`;
    titleEl.style.opacity = list.style.opacity = (1 - exit).toFixed(3);
    fileEl.style.opacity = (clamp((t - T.titleA - 250) / 300) * (1 - exit)).toFixed(3);
    const listOn = clamp((1300 - Dn) / 200);
    listItems.forEach((el, i) => {
      const tt = Math.max(t - Math.max(landAt[itemStep[i]], tStart + 300), 0);
      el.style.opacity = (listOn * clamp(tt / 240)).toFixed(3);
      el.style.transform = `translateY(${((1 - spring(tt, 220, 26)) * 14).toFixed(2)}px)`;
    });
    // second portrait
    const d = s.drop;
    dropBox.style.visibility = d.o > 0 ? 'visible' : 'hidden';
    dropBox.style.opacity = d.o.toFixed(3);
    dropBox.style.transform = `translate(${(d.x - SW / 2).toFixed(2)}px, ${(d.y - SH / 2).toFixed(2)}px)${d.s >= 0.9999 && Math.abs(d.r) < 1e-3 ? '' : ` scale(${d.s.toFixed(4)}) rotate(${d.r.toFixed(3)}deg)`}`;
    dropCv.style.clipPath = `inset(0 0 ${((1 - d.wipe) * 100).toFixed(3)}% 0)`;
    // card: stays painted under the press panel so its SVG filter never re-rasterizes on screen
    const c = s.card;
    cardHost.style.visibility = t >= T.cardIn ? 'visible' : 'hidden';
    cardHost.style.transform = `translate(${c.x.toFixed(2)}px, ${c.y}px)`;
    card3d.style.opacity = c.o.toFixed(3);
    card3d.style.transform = `translate(${-cardW / 2}px, ${-cardH / 2}px) scale(${c.s.toFixed(4)}) rotateX(${c.rx.toFixed(3)}deg) rotateY(${c.ry.toFixed(3)}deg)`;
    if (c.reveal >= 1) txWrap.style.clipPath = 'none';
    else {
      const lx = cardW / 2 + LAND.dx / c.s, ly = cardH / 2 + LAND.dy / c.s;
      txWrap.style.clipPath = `circle(${(c.reveal * 720).toFixed(1)}px at ${lx.toFixed(1)}px ${ly.toFixed(1)}px)`;
    }
    // json
    json.style.visibility = s.json.o > 0 ? 'visible' : 'hidden';
    json.style.opacity = s.json.o.toFixed(3);
    json.style.transform = `translate(${s.json.x.toFixed(2)}px, ${s.json.y.toFixed(2)}px) translate(-50%, -50%) scale(${s.json.s.toFixed(4)})`;
    // press close-up
    const p = s.press;
    const pressVis = t >= T.lpA && t < T.lpB;
    pressEl.style.visibility = pressLabel.style.visibility = pressVis ? 'visible' : 'hidden';
    pressEl.style.clipPath = `inset(${(p.clipTop * 100).toFixed(3)}% 0 ${(p.clipBottom * 100).toFixed(3)}% 0)`;
    pressPlate.style.transform = `translateX(${(-p.pan * PAN).toFixed(2)}px)`;
    pressLabel.style.opacity = (clamp((t - T.lpIn + 100) / 300) * (1 - clamp((t - T.lpOut) / 200))).toFixed(3);
    // closing: the hero drifts apart with the JSON chip between poster and card, and the wordmark
    const posterRight = cam.qx + POSTER_D * aspect * 0.5, cardLeft = c.x - cardW * c.s * 0.5;
    chip.style.visibility = s.chip > 0 ? 'visible' : 'hidden';
    chip.style.opacity = clamp(s.chip * 1.4).toFixed(3);
    chip.style.transform = `translate(${((posterRight + cardLeft) / 2).toFixed(2)}px, ${HEROC.qy}px) translate(-50%, -50%) scale(${lerp(0.85, 1, s.chip).toFixed(4)})`;
    mark.style.opacity = s.mark.toFixed(3);
    mark.style.transform = `translateY(${((1 - spring(t - T.markA, 170, 24)) * 12).toFixed(2)}px)`;
    // grain
    const grainOn = t >= T.lpOut;
    grainEl.style.visibility = grainOn ? 'visible' : 'hidden';
    grains.forEach((g, i) => { g.style.visibility = grainOn && i === s.grain ? 'visible' : 'hidden'; });
  }

  const w = window as unknown as Record<string, unknown>;
  const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
  // two frames to paint, then a short settle so filtered layers finish rasterizing
  const frame = async () => { await raf(); await raf(); await new Promise((r) => setTimeout(r, 40)); await raf(); };
  async function seek(t: number) {
    const s = stateAt(t);
    apply(s);
    if (s.done) w.__filmDone = true;
    await frame();
  }
  apply(stateAt(0));
  await frame();
  w.__film = { duration: DURATION, seek, stateAt, steps: steps.map((s) => s.names) };
  w.__demoReady = true;
  if (!deps.manual) {
    const start = performance.now();
    const loop = () => {
      const t = performance.now() - start;
      apply(stateAt(t));
      if (t >= DURATION) { w.__filmDone = true; return; }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
