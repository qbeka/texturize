// The workspace: a dark artboard with mm rulers where the poster builds itself step by step, then
// stays editable. Drop a photo and the build runs again on it.
import {
  Poster, POSTER_DEFAULTS, POSTER_PRINT, POSTER_STEPS, drawFilet, encodePosterOptions, decodePosterOptions, guessFace,
  type PosterOptions, type PosterSubject, type CanvasLike,
} from 'texturize/poster';
import { detectSubject } from 'texturize/subject';
import { Overlay, type Scene } from './overlay';
import { Tune, type LaceChoice, type TuneHost } from './tune';
import SUBJECTS from '../subjects.json';

const BAKED = SUBJECTS as unknown as Record<string, PosterSubject>;
const DEFAULT_PHOTO = '/photos/portrait-studio-short-hair.jpg';
/** How long each step plays, in ms: about sixteen seconds, like the reel. */
const STEP_MS = [1300, 950, 1200, 1500, 2000, 800, 1600, 1300, 1600, 1500, 1400, 1700];
const STEPS = POSTER_STEPS.length;
const SCANS: { key: string; label: string; file: string }[] = [
  { key: 'collar', label: 'collar', file: 'lace-collar-black' },
  { key: 'needle', label: 'needle', file: 'lace-needle-fragment' },
  { key: 'tulle', label: 'tulle', file: 'lace-tulle-floral' },
];

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'html') e.innerHTML = v; else e.setAttribute(k, v); }
  e.append(...kids);
  return e;
}

function toast(text: string, ms = 1800) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

/** Photos past this many pixels on the long side are scaled down on import: the print needs far less. */
const MAX_SIDE = 4096;
type Face = NonNullable<PosterSubject['face']>;
type FaceMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

function download(blob: Blob, name: string) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export class Workspace implements TuneHost {
  private poster: Poster;
  private ws!: HTMLElement;
  private boardEl!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private label!: HTMLElement;
  private curtain!: HTMLElement;
  private rulers!: { x: HTMLCanvasElement; y: HTMLCanvasElement; c: HTMLElement };
  private overlay!: Overlay;
  private tune!: Tune;
  private dropzone!: HTMLElement;
  private board = { x: 0, y: 0, w: 400, h: 500 };
  private rulerSize = 20;

  // playback: p runs 0..STEPS, step = floor(p), t = fraction
  private p = 0;
  private play = false;
  private speed = 1;
  private t0 = 0;
  private p0 = 0;
  private dirty = true;
  private warmer: Generator<void, void> | null = null;
  private photoReady = false;
  private photoName = 'portrait';
  private photoThumb = '';
  private laceThumbs = new Map<string, string>();
  private abMode: 'A' | 'B' = 'B';
  /** `?demo` plays the reel's build with a cursor; the product opens straight on the poster. */
  private readonly isDemo: boolean;
  private stage: 'start' | 'edit' | 'face' = 'start';
  private busy = false;
  private photoSrc: CanvasImageSource | null = null;
  private subject: PosterSubject = {};
  private startEl!: HTMLElement;
  private faceBar!: HTMLElement;
  private faceBox: Face = { x: 0.3, y: 0.2, w: 0.4, h: 0.3 };
  private faceDrag: null | { mode: FaceMode; x: number; y: number; start: Face } = null;

  // editing
  private sel = 0;
  /** A lens shows its transform box only once someone picks it. */
  private picked = false;
  private viaKeys = false;
  private lastPointer = 0;
  private drag: null | { kind: 'move' | 'size' | 'face' | 'photo'; i: number; x: number; y: number; start: PosterOptions } = null;
  private snaps: { x: number[]; y: number[] } = { x: [], y: [] };
  private dragBadge: { x: number; y: number; text: string } | null = null;
  private hist: string[] = [];
  private fut: string[] = [];
  private pending: string | null = null;

  constructor(root: HTMLElement) {
    const q = new URLSearchParams(location.search);
    const shared = q.get('p') ? decodePosterOptions(q.get('p')!) : {};
    this.isDemo = q.has('demo');
    this.poster = new Poster({ options: shared });
    this.makeFiletThumb();
    this.build(root);
    void this.loadPhotoUrl(DEFAULT_PHOTO, 'sample', BAKED[DEFAULT_PHOTO]).then(() => {
      if (!this.isDemo && q.has('sample')) this.trySample();
      // load the face detector while the page is idle, so a dropped photo doesn't wait for it
      if (!this.isDemo) setTimeout(() => { if (this.photoSrc) void this.detect(this.photoSrc as HTMLImageElement); }, 600);
    });
    const still = !this.isDemo || q.has('still') || reduced();
    const start = q.get('step');
    this.p = still ? STEPS : start ? clamp(Number(start), 0, STEPS) : 0;
    this.play = !still && !start;
    this.stage = this.isDemo ? 'edit' : 'start';
    this.applyStage();
    this.t0 = performance.now(); this.p0 = this.p;
    if (q.get('p')) void this.ensureLace(this.poster.options.lace);
    void document.fonts.ready.then(() => { this.dirty = true; });
    new ResizeObserver(() => this.layout()).observe(this.ws);
    addEventListener('pointerdown', () => { this.lastPointer = performance.now(); }, true);
    this.canvas.addEventListener('focus', () => { this.viaKeys = performance.now() - this.lastPointer > 300; this.dirty = true; });
    this.canvas.addEventListener('blur', () => { this.dirty = true; });
    this.bindKeys();
    this.bindPointer();
    this.bindDrop();
    requestAnimationFrame(this.tick);
  }

  // ------------------------------------------------------------------ dom

  private build(root: HTMLElement) {
    const open = h('button', { class: 'tb' }, 'Open photo');
    open.addEventListener('click', () => this.openPhoto());
    const save = h('button', { class: 'tb primary', html: 'Save <kbd>⌘S</kbd>' });
    save.addEventListener('click', () => this.save());
    const top = h('header', { class: 'top' },
      h('a', { class: 'mark', href: '/', html: '<i></i>texturize' }),
      open, save);
    this.canvas = h('canvas', { role: 'img', 'aria-label': 'Poster', tabindex: '0' });
    this.label = h('div', { class: 'label' }, 'Artboard 1');
    this.boardEl = h('div', { class: 'board' }, this.label, this.canvas);
    const rx = h('canvas'), ry = h('canvas');
    const rc = h('div', { class: 'ruler c' });
    this.rulers = { x: rx, y: ry, c: rc };
    this.curtain = h('div', { class: 'curtain' });
    const ov = h('div', { class: 'ov', 'aria-hidden': 'true' });
    this.dropzone = h('div', { class: 'dropzone' }, 'Drop a photo');
    this.tune = new Tune(this);
    const target = h('button', { class: 'target', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg><b class="fine">Drop your photo</b><span class="fine">or click to choose one</span><b class="touch">Choose a photo</b>' });
    target.addEventListener('click', () => this.openPhoto());
    const sample = h('button', { class: 'btn' }, 'Try with sample');
    sample.addEventListener('click', () => this.trySample());
    this.startEl = h('section', { class: 'start', 'aria-label': 'Start' }, target, sample);
    const done = h('button', { class: 'btn primary' }, 'Done');
    done.addEventListener('click', () => this.endFace(true));
    const cancel = h('button', { class: 'btn' }, 'Cancel');
    cancel.addEventListener('click', () => this.endFace(false));
    this.faceBar = h('section', { class: 'facebar', role: 'dialog', 'aria-label': 'Place the face' }, h('p', {}, 'Drag the box onto the face, or onto whatever the lenses should hold'), h('div', { class: 'row' }, cancel, done));
    this.faceBar.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.ws = h('main', { class: 'ws' }, h('div', { class: 'ruler x' }, rx), h('div', { class: 'ruler y' }, ry), rc, this.boardEl, this.curtain, ov, this.dropzone, this.tune.pill);
    const wsWrap = h('div', { style: 'display:contents' }, this.ws);
    root.replaceChildren(h('div', { class: 'page' }, top, wsWrap));
    // on phones Tune sits under the workspace; on wider screens it floats inside it
    const place = () => {
      const narrow = innerWidth < 760;
      const want = narrow ? root.firstElementChild! : this.ws;
      if (this.tune.el.parentElement !== want) want.append(this.tune.el);
      if (this.startEl.parentElement !== want) want.append(this.startEl);
      if (this.faceBar.parentElement !== want) want.append(this.faceBar);
    };
    place();
    addEventListener('resize', place);
    this.overlay = new Overlay(ov);
  }

  private layout() {
    const r = this.ws.getBoundingClientRect();
    const narrow = innerWidth < 760;
    this.rulerSize = narrow ? 14 : 20;
    const rs = this.rulerSize;
    const panel = narrow || this.tune.el.dataset.open === 'false' ? 0 : 332;
    const aw = r.width - rs - panel, ah = r.height - rs;
    const padT = narrow ? 30 : 46, padB = narrow ? 16 : 34, padX = narrow ? 14 : 40;
    let bh = Math.max(120, ah - padT - padB);
    let bw = bh * 0.8;
    if (bw > aw - padX * 2) { bw = Math.max(96, aw - padX * 2); bh = bw * 1.25; }
    this.board = { x: Math.round(rs + (aw - bw) / 2), y: Math.round(rs + padT + (ah - padT - padB - bh) / 2), w: Math.round(bw), h: Math.round(bh) };
    Object.assign(this.boardEl.style, { width: `${this.board.w}px`, height: `${this.board.h}px`, transform: `translate(${this.board.x}px, ${this.board.y}px)` });
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = Math.round(this.board.w * dpr), H = Math.round(this.board.h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W; this.canvas.height = H;
      this.warmer = this.photoReady ? this.poster.warm(W, H) : null;
    }
    this.drawRulers();
    this.dirty = true;
  }

  private drawRulers() {
    const rs = this.rulerSize, r = this.ws.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    const pxmm = this.board.w / POSTER_PRINT.mm[0];
    for (const axis of ['x', 'y'] as const) {
      const c = this.rulers[axis];
      const len = (axis === 'x' ? r.width : r.height) - rs;
      c.width = Math.round((axis === 'x' ? len : rs) * dpr);
      c.height = Math.round((axis === 'x' ? rs : len) * dpr);
      const g = c.getContext('2d')!;
      g.scale(dpr, dpr);
      g.fillStyle = '#262626'; g.fillRect(0, 0, c.width, c.height);
      g.strokeStyle = '#6f6f6f'; g.fillStyle = '#9a9a9a';
      g.font = `${rs < 18 ? 7.5 : 9}px "Geist Mono Variable", ui-monospace, monospace`;
      g.lineWidth = 1;
      const origin = (axis === 'x' ? this.board.x : this.board.y) - rs;
      const step = pxmm < 1.6 ? 10 : 5;
      const first = Math.floor(-origin / pxmm / step) * step;
      g.beginPath();
      for (let mm = first; ; mm += step) {
        const p = origin + mm * pxmm;
        if (p > len) break;
        const big = mm % 50 === 0, mid = mm % 10 === 0;
        const tick = big ? rs : mid ? rs * 0.45 : rs * 0.25;
        if (axis === 'x') { g.moveTo(Math.round(p) + 0.5, rs); g.lineTo(Math.round(p) + 0.5, rs - tick); }
        else { g.moveTo(rs, Math.round(p) + 0.5); g.lineTo(rs - tick, Math.round(p) + 0.5); }
        if (big) {
          if (axis === 'x') g.fillText(String(mm), Math.round(p) + 3, rs * 0.5);
          else { g.save(); g.translate(rs * 0.55, Math.round(p) + 3); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.fillText(String(mm), 0, 0); g.restore(); }
        }
      }
      g.stroke();
    }
  }

  // ------------------------------------------------------------------ photo and laces

  private async loadPhotoUrl(url: string, name: string, subject?: PosterSubject) {
    const im = new Image();
    im.src = url;
    await im.decode();
    this.setPhoto(im, name, subject ?? await this.detect(im));
  }

  private async detect(src: HTMLImageElement | ImageBitmap): Promise<PosterSubject> {
    try {
      const timeout = new Promise<PosterSubject>((r) => setTimeout(() => r({}), 12_000));
      return await Promise.race([detectSubject(src, { wasmBase: '/mediapipe', modelBase: '/models' }), timeout]);
    } catch {
      return {};
    }
  }

  private setPhoto(src: HTMLImageElement | ImageBitmap, name: string, subject: PosterSubject) {
    this.poster.setPhoto(src, subject);
    this.photoSrc = src;
    this.subject = subject;
    this.photoName = name;
    this.photoReady = true;
    const t = document.createElement('canvas'); t.width = 52; t.height = 52;
    const w = 'naturalWidth' in src ? src.naturalWidth : src.width, hh = 'naturalHeight' in src ? src.naturalHeight : src.height;
    const s = Math.max(52 / w, 52 / hh);
    t.getContext('2d')!.drawImage(src, (52 - w * s) / 2, (52 - hh * s) / 2, w * s, hh * s);
    this.photoThumb = t.toDataURL();
    this.warmer = this.poster.warm(this.canvas.width, this.canvas.height);
    this.dirty = true;
    this.tune.refresh();
  }

  private makeFiletThumb() {
    const c = document.createElement('canvas'); c.width = 96; c.height = 96;
    drawFilet((w, hh) => Object.assign(document.createElement('canvas'), { width: w, height: hh }) as unknown as CanvasLike, c as unknown as CanvasLike, { cell: 3, seed: this.poster.options.seed });
    // cream thread on black, like the scan before it is masked
    const g = c.getContext('2d')!, im = g.getImageData(0, 0, 96, 96), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const k = d[i] / 255; d[i] = 12 + 224 * k; d[i + 1] = 11 + 213 * k; d[i + 2] = 10 + 188 * k; }
    g.putImageData(im, 0, 0);
    this.laceThumbs.set('filet', c.toDataURL());
    for (const s of SCANS) this.laceThumbs.set(s.key, `/textures/lace/${s.file}.thumb.webp`);
  }

  private async ensureLace(key: string): Promise<boolean> {
    if (key === 'filet' || this.poster.laces.includes(key)) return true;
    const s = SCANS.find((x) => x.key === key);
    if (!s) return false;
    const im = new Image();
    im.src = `/textures/lace/${s.file}.webp`;
    try { await im.decode(); } catch { return false; }
    this.poster.setLace(key, im);
    return true;
  }

  laces(): LaceChoice[] {
    const own = this.poster.laces.filter((k) => k !== 'filet' && !SCANS.some((s) => s.key === k));
    return [
      { key: 'filet', label: 'filet', thumb: this.laceThumbs.get('filet') ?? '' },
      ...SCANS.map((s) => ({ key: s.key, label: s.label, thumb: this.laceThumbs.get(s.key) ?? '' })),
      ...own.map((k) => ({ key: k, label: k, thumb: this.laceThumbs.get(k) ?? '' })),
    ];
  }

  async ownLace() {
    const f = await this.pick('image/*');
    if (f) await this.addLaceFile(f);
  }

  private async addLaceFile(f: File) {
    const bmp = await createImageBitmap(f);
    const key = 'yours';
    this.poster.setLace(key, bmp);
    const t = document.createElement('canvas'); t.width = 40; t.height = 40;
    t.getContext('2d')!.drawImage(bmp, 0, 0, 40, 40);
    this.laceThumbs.set(key, t.toDataURL());
    this.set({ lace: key }, true);
    toast('Lace swapped');
  }

  // ------------------------------------------------------------------ TuneHost

  options() { return this.poster.options; }

  set(o: Partial<PosterOptions>, commit: boolean) {
    const before = JSON.stringify(this.poster.options);
    if (!this.pending) this.pending = before;
    if (o.lace && o.lace !== this.poster.options.lace) {
      const lace = o.lace;
      void this.ensureLace(lace).then((ok) => {
        if (!ok) { toast('Could not load that lace'); return; }
        this.poster.set({ lace }); this.rewarm(); this.dirty = true; this.tune.refresh();
      });
      o = { ...o }; delete o.lace;
    }
    this.poster.set(o);
    if (commit) {
      if (this.pending !== JSON.stringify(this.poster.options)) { this.hist.push(this.pending); this.fut = []; }
      this.pending = null;
      this.rewarm();
    }
    if (this.play) this.pause();
    this.dirty = true;
    this.tune.refresh();
  }

  private rewarm() { this.warmer = this.poster.warm(this.canvas.width, this.canvas.height); }

  private restore(from: string[], to: string[]) {
    const s = from.pop();
    if (!s) return;
    to.push(JSON.stringify(this.poster.options));
    const o = JSON.parse(s) as PosterOptions;
    void this.ensureLace(o.lace).then(() => { this.poster.options = o; this.rewarm(); this.dirty = true; this.tune.refresh(); });
  }
  undo() { this.restore(this.hist, this.fut); }
  redo() { this.restore(this.fut, this.hist); }
  canUndo() { return this.hist.length > 0; }
  canRedo() { return this.fut.length > 0; }
  ab() { return this.abMode; }
  setAB(v: 'A' | 'B') { this.abMode = v; this.dirty = true; }

  progress() { return this.p; }
  playing() { return this.play; }

  scrub(v: number, commit: boolean) {
    this.play = false;
    this.p = clamp(v, 0, STEPS);
    if (commit && this.p > STEPS - 0.04) this.p = STEPS;
    this.dirty = true;
    this.tune.refreshStep();
  }

  togglePlay() {
    if (this.play) { this.pause(); return; }
    if (this.p >= STEPS) this.p = 0;
    this.play = true; this.speed = 1;
    this.t0 = performance.now(); this.p0 = this.p;
    this.tune.refreshStep();
  }

  private pause() { this.play = false; this.tune.refreshStep(); this.dirty = true; }

  /** Run the build again from the title card, a little faster for a new photo. */
  replay(speed = 1) {
    if (reduced()) { this.p = STEPS; this.dirty = true; return; }
    this.p = 0; this.p0 = 0; this.t0 = performance.now(); this.speed = speed; this.play = true;
    this.tune.refreshStep();
  }

  status() { return `8 × 10 in · ${POSTER_PRINT.width} × ${POSTER_PRINT.height}`; }

  async save() {
    if (!this.photoReady) return;
    toast('Saving');
    await new Promise((r) => setTimeout(r, 30));
    const ex = new Poster({ options: structuredClone(this.poster.options) });
    for (const k of this.poster.laces) { const src = (this.poster as unknown as { scans: Map<string, CanvasImageSource> }).scans.get(k); if (src) ex.setLace(k, src); }
    const photo = (this.poster as unknown as { photo: CanvasImageSource; subject: PosterSubject });
    ex.setPhoto(photo.photo, photo.subject);
    const c = document.createElement('canvas');
    c.width = POSTER_PRINT.width; c.height = POSTER_PRINT.height;
    ex.draw(c as unknown as CanvasLike);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) { toast('Could not save'); return; }
    download(blob, `${this.slug()}-poster.png`);
    toast('Saved');
  }

  private slug() { return (this.poster.options.word || 'texturize').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'texturize'; }

  private link() {
    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('p', encodePosterOptions(this.poster.options));
    return url.toString();
  }

  async copyLink() {
    const link = this.link();
    history.replaceState(null, '', link);
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Link is in the address bar'); }
  }

  downloadJSON() {
    const json = JSON.stringify({ version: 1, kind: 'texturize-poster', options: this.poster.options }, null, 2);
    download(new Blob([json], { type: 'application/json' }), `${this.slug()}-poster.json`);
  }

  async loadJSON() {
    const f = await this.pick('.json,application/json');
    if (f) await this.importJSON(await f.text());
  }

  private async importJSON(text: string) {
    try {
      const v = JSON.parse(text);
      const o = decodePosterOptions(encodePosterOptions({ ...POSTER_DEFAULTS, ...(v.options ?? v) }));
      await this.ensureLace(o.lace ?? 'filet');
      this.set(o, true);
      toast('Preset loaded');
    } catch { toast('That file is not a poster preset'); }
  }

  // ------------------------------------------------------------------ stages

  demo() { return this.isDemo; }

  /** Open the sample photo in the editor. */
  trySample() {
    if (!this.photoReady) return;
    this.stage = 'edit';
    this.applyStage();
  }

  private setBusy(v: boolean) {
    this.busy = v;
    this.boardEl.classList.toggle('busy', v);
    this.label.textContent = v ? 'Reading photo' : this.stage === 'start' ? 'Sample' : this.photoName;
  }

  private applyStage() {
    const s = this.stage;
    this.ws.dataset.stage = s;
    this.startEl.hidden = s !== 'start';
    this.tune.el.hidden = s !== 'edit';
    this.tune.pill.hidden = s !== 'edit';
    this.faceBar.hidden = s !== 'face';
    if (!this.busy) this.label.textContent = s === 'start' ? 'Sample' : s === 'face' ? this.photoName : this.isDemo ? 'Artboard 1' : this.photoName;
    this.picked = false;
    this.dirty = true;
    this.layout();
  }

  /** A face box from skin tones, for photos where the detector finds nothing. */
  private guess(src: CanvasImageSource & { width: number; height: number }): PosterSubject {
    const k = 96 / Math.max(src.width, src.height);
    const w = Math.max(1, Math.round(src.width * k)), hh = Math.max(1, Math.round(src.height * k));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(src, 0, 0, w, hh);
    const s = guessFace(g.getImageData(0, 0, w, hh).data, w, hh);
    // a guess far off centre is usually something else skin-coloured; a centred box is a better start
    const f = s.face;
    if (f && Math.abs(f.x + f.w / 2 - 0.5) < 0.35 && f.y + f.h / 2 < 0.75) return s;
    const fw = 0.4;
    return { face: { x: 0.3, y: 0.22, w: fw, h: Math.min(0.6, fw * (src.width / src.height)) } };
  }

  /** Let the user put the face box where the face is: the lenses, pen and lace all follow it. */
  placeFace() {
    if (!this.photoSrc) return;
    this.faceBox = { ...(this.subject.face ?? { x: 0.3, y: 0.2, w: 0.4, h: 0.3 }) };
    this.stage = 'face';
    this.applyStage();
  }

  private endFace(keep: boolean) {
    if (keep && this.photoSrc) {
      // the eyes from the detector no longer match a moved box, so the pen follows the box
      this.subject = { face: { ...this.faceBox } };
      this.poster.setPhoto(this.photoSrc, this.subject);
      this.rewarm();
    }
    this.stage = 'edit';
    this.applyStage();
  }

  /** Where the whole photo sits on the artboard while placing the face, in artboard px. */
  private photoRect() {
    const src = this.photoSrc as { width: number; height: number; naturalWidth?: number; naturalHeight?: number };
    const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
    const k = Math.min(this.board.w / sw, this.board.h / sh);
    return { x: (this.board.w - sw * k) / 2, y: (this.board.h - sh * k) / 2, w: sw * k, h: sh * k };
  }

  private faceRect() {
    const r = this.photoRect(), f = this.faceBox;
    return { x: r.x + f.x * r.w, y: r.y + f.y * r.h, w: f.w * r.w, h: f.h * r.h };
  }

  // ------------------------------------------------------------------ input

  private pick(accept: string): Promise<File | null> {
    return new Promise((res) => {
      const i = h('input', { type: 'file', accept }) as HTMLInputElement;
      i.addEventListener('change', () => res(i.files?.[0] ?? null));
      i.click();
    });
  }

  async openPhoto() {
    const f = await this.pick('image/*,.json,application/json');
    if (f) await this.importFile(f);
  }

  private async importFile(f: File, asLace = false) {
    if (f.type === 'application/json' || f.name.endsWith('.json')) { await this.importJSON(await f.text()); return; }
    if (!f.type.startsWith('image/')) { toast('Drop a photo or a preset'); return; }
    if (asLace) { await this.addLaceFile(f); return; }
    this.setBusy(true);
    let bmp: ImageBitmap;
    try { bmp = await createImageBitmap(f); } catch { this.setBusy(false); toast("Couldn't read that file, try a JPEG or PNG", 3200); return; }
    const long = Math.max(bmp.width, bmp.height);
    if (long > MAX_SIDE) {
      const k = MAX_SIDE / long;
      const big = bmp;
      bmp = await createImageBitmap(big, { resizeWidth: Math.round(big.width * k), resizeHeight: Math.round(big.height * k), resizeQuality: 'high' });
      big.close();
    }
    let subject = await this.detect(bmp);
    const found = !!subject.face;
    if (!found) subject = this.guess(bmp);
    // a new face gets the default framing and lenses
    this.poster.set({ photo: { ...POSTER_DEFAULTS.photo }, circles: structuredClone(POSTER_DEFAULTS.circles) });
    this.setPhoto(bmp, f.name.replace(/\.[^.]+$/, ''), subject);
    this.setBusy(false);
    if (this.isDemo) { this.replay(1.4); return; }
    this.stage = 'edit';
    this.applyStage();
    if (!found) this.placeFace();
    else if (long < 1200) toast('This photo is small so the print will look soft', 3200);
  }

  private bindDrop() {
    let depth = 0;
    addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; this.dropzone.classList.add('on'); this.ws.classList.add('over'); } });
    addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) { this.dropzone.classList.remove('on'); this.ws.classList.remove('over'); } });
    addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
    addEventListener('drop', async (e) => {
      depth = 0; this.dropzone.classList.remove('on'); this.ws.classList.remove('over');
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      e.preventDefault();
      const asLace = !!(e.target as HTMLElement).closest?.('.chips');
      await this.importFile(f, asLace);
    });
    addEventListener('paste', async (e) => {
      if ((e.target as HTMLElement).closest?.('input, textarea')) return;
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      if (item) { const f = item.getAsFile(); if (f) await this.importFile(f); return; }
      const text = e.clipboardData?.getData('text');
      if (text?.trim().startsWith('{')) await this.importJSON(text);
    });
  }

  private bindKeys() {
    addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea')) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') { e.preventDefault(); void this.save(); return; }
      if (mod && k === 'o') { e.preventDefault(); void this.openPhoto(); return; }
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
      if (mod) return;
      if (t.getAttribute('role') === 'slider') return;
      if (this.stage === 'face') {
        if (e.key === 'Enter') { e.preventDefault(); this.endFace(true); }
        else if (e.key === 'Escape') this.endFace(false);
        return;
      }
      if (e.key === '?') { this.toggleKeys(); return; }
      if (this.stage === 'start') return;
      // the product has no timeline: arrows only move the picked lens
      if (!this.isDemo) {
        if (/^Arrow/.test(e.key) && (this.picked || this.keyFocus())) { e.preventDefault(); this.nudge(e.key, e.shiftKey); }
        else if (e.key === '[' || e.key === ']') { this.sel = e.key === '[' ? 1 : 0; this.picked = true; this.dirty = true; }
        else if (e.key === 'Escape') { if (!this.toggleKeys(false)) { this.picked = false; this.dirty = true; } }
        return;
      }
      if (e.key === ' ') { e.preventDefault(); this.togglePlay(); return; }
      if (t === this.canvas && (this.picked || this.keyFocus()) && /^Arrow/.test(e.key)) { e.preventDefault(); this.nudge(e.key, e.shiftKey); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); this.scrub(Math.min(STEPS, Math.floor(this.p) + 1), true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); this.scrub(Math.max(0, Math.ceil(this.p) - 1), true); }
      else if (e.key === 'Home') this.scrub(0, true);
      else if (e.key === 'End') this.scrub(STEPS, true);
      else if (e.key === '[' || e.key === ']') { this.sel = e.key === '[' ? 1 : 0; this.picked = true; this.dirty = true; }
      else if (e.key === 'Escape' && this.picked) { this.picked = false; this.dirty = true; }
      else if (e.key === 'Escape') { if (!this.toggleKeys(false)) this.tune.open(true); }
    });
  }

  /** Arrow keys on the artboard move the selected lens; with Shift they move the face inside it. */
  /** The shortcuts card; returns whether it was open. */
  private toggleKeys(show?: boolean): boolean {
    const open = this.ws.querySelector('.keys');
    open?.remove();
    if (show === false || (open && show === undefined)) return !!open;
    const keys: [string, string][] = [
      ...(this.isDemo ? [['Play or pause the build', 'Space'], ['Step through it', '← →'], ['Start or end', 'Home End']] as [string, string][] : []),
      ['Pick a lens', '[ ]'], ['Move it', 'Arrows'], ['Move the face in it', '⇧ Arrows'],
      ['Open a photo', '⌘O'], ['Save the PNG', '⌘S'], ['Undo, redo', '⌘Z ⇧⌘Z'],
    ];
    const card = h('div', { class: 'card keys', role: 'dialog', 'aria-label': 'Shortcuts' },
      ...keys.map(([a, k]) => h('div', { class: 'it' }, a, h('kbd', {}, k))));
    card.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.ws.append(card);
    return !!open;
  }

  /** The artboard was reached with the keyboard, not a click. */
  private keyFocus() { return document.activeElement === this.canvas && this.viaKeys; }

  private nudge(key: string, face: boolean) {
    this.picked = true;
    if (this.play || this.p < STEPS) this.scrub(STEPS, true);
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key] ?? [0, 0];
    const cs = structuredClone(this.poster.options.circles);
    const c = cs[this.sel];
    if (face) { c.dx += d[0] * 0.01; c.dy += d[1] * 0.01; }
    else { c.x += d[0] * 0.005; c.y += d[1] * 0.004; }
    this.set({ circles: cs }, true);
  }

  private local(e: MouseEvent) {
    const r = this.ws.getBoundingClientRect();
    return { x: e.clientX - r.left - this.board.x, y: e.clientY - r.top - this.board.y };
  }

  private hit(x: number, y: number) {
    const L = this.poster.layout(this.board.w, this.board.h);
    const o = this.poster.options;
    // the selected lens's face pin first, then rims and insides, top lens (the small one) first
    const sc = L.circles[this.sel], c = o.circles[this.sel];
    const pin = this.pinAt(this.sel, L);
    if (Math.hypot(x - pin[0], y - pin[1]) < 12 && sc) return { kind: 'face' as const, i: this.sel };
    for (const i of [1, 0]) {
      const k = L.circles[i];
      const d = Math.hypot(x - k.cx, y - k.cy);
      if (Math.abs(d - k.r) < 7) return { kind: 'size' as const, i };
      if (d < k.r) return { kind: 'move' as const, i };
    }
    void c;
    if (x >= 0 && y >= 0 && x <= this.board.w && y <= this.board.h) return { kind: 'photo' as const, i: -1 };
    return null;
  }

  private pinAt(i: number, L = this.poster.layout(this.board.w, this.board.h)): [number, number] {
    const k = L.circles[i], c = this.poster.options.circles[i];
    const x = k.cx + c.dx * L.face.w, y = k.cy + c.dy * L.face.w;
    const d = Math.hypot(x - k.cx, y - k.cy), m = Math.max(0, k.r - 10);
    return d > m ? [k.cx + ((x - k.cx) / d) * m, k.cy + ((y - k.cy) / d) * m] : [x, y];
  }

  private bindPointer() {
    const cv = this.ws;
    cv.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.tune, .pill, .start, .facebar')) return;
      // a click during the build skips to the finished poster
      if (this.play || this.p < STEPS) { this.scrub(STEPS, true); return; }
      const { x, y } = this.local(e);
      if (this.stage === 'start') { if (this.insideBoard(x, y)) this.trySample(); return; }
      if (this.stage === 'face') {
        const r = this.faceRect(), near = (a: number, b: number) => Math.abs(a - b) < 12;
        const mode = this.faceHandle(x, y);
        if (mode) { this.faceDrag = { mode, x, y, start: { ...this.faceBox } }; cv.setPointerCapture(e.pointerId); }
        return;
      }
      const hit = this.hit(x, y);
      if (!hit) return;
      if (hit.i >= 0) { this.sel = hit.i; this.picked = true; } else this.picked = false;
      this.drag = { kind: hit.kind, i: hit.i, x, y, start: structuredClone(this.poster.options) };
      this.pending = JSON.stringify(this.poster.options);
      cv.setPointerCapture(e.pointerId);
      this.dirty = true;
    });
    cv.addEventListener('pointermove', (e) => {
      const { x, y } = this.local(e);
      if (this.stage === 'face') { this.faceMove(x, y); return; }
      if (!this.drag) {
        if (this.p >= STEPS && !this.play) {
          const hit = this.hit(x, y);
          cv.style.cursor = !hit ? '' : hit.kind === 'size' ? 'nwse-resize' : hit.kind === 'photo' ? 'grab' : 'move';
        }
        return;
      }
      this.dragTo(x, y);
    });
    const end = () => {
      this.faceDrag = null;
      if (!this.drag) return;
      this.drag = null;
      this.snaps = { x: [], y: [] };
      this.dragBadge = null;
      this.set({}, true);
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('dblclick', (e) => {
      const { x, y } = this.local(e);
      const L = this.poster.layout(this.board.w, this.board.h);
      const inside = (b: { x: number; y: number; w: number; h: number }) => x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4;
      if (inside(L.copy)) this.tune.focusField(y < L.copy.y + L.copy.split ? 'headline' : 'body');
      else if (L.words.some(inside)) this.tune.focusField('word');
    });
  }

  private insideBoard(x: number, y: number) { return x >= 0 && y >= 0 && x <= this.board.w && y <= this.board.h; }

  /** Which handle of the face box is under the pointer: a corner, an edge, inside, or none. */
  private faceHandle(x: number, y: number): FaceMode | null {
    const r = this.faceRect(), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const handles: [FaceMode, number, number][] = [['nw', r.x, r.y], ['ne', r.x + r.w, r.y], ['sw', r.x, r.y + r.h], ['se', r.x + r.w, r.y + r.h], ['n', cx, r.y], ['s', cx, r.y + r.h], ['w', r.x, cy], ['e', r.x + r.w, cy]];
    const hit = handles.find(([, a, b]) => Math.hypot(x - a, y - b) < 12);
    if (hit) return hit[0];
    return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h ? 'move' : null;
  }

  private faceMove(x: number, y: number) {
    const d = this.faceDrag;
    if (!d) {
      const m = this.faceHandle(x, y);
      const cursors: Record<FaceMode, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move' };
      this.ws.style.cursor = m ? cursors[m] : '';
      return;
    }
    const pr = this.photoRect(), s = d.start;
    const dx = (x - d.x) / pr.w, dy = (y - d.y) / pr.h, min = 0.04;
    let { x: fx, y: fy, w: fw, h: fh } = s;
    if (d.mode === 'move') { fx = clamp(s.x + dx, 0, 1 - s.w); fy = clamp(s.y + dy, 0, 1 - s.h); }
    else {
      if (d.mode.includes('w')) { fx = clamp(s.x + dx, 0, s.x + s.w - min); fw = s.x + s.w - fx; }
      if (d.mode.includes('e')) fw = clamp(s.w + dx, min, 1 - s.x);
      if (d.mode.includes('n')) { fy = clamp(s.y + dy, 0, s.y + s.h - min); fh = s.y + s.h - fy; }
      if (d.mode.includes('s')) fh = clamp(s.h + dy, min, 1 - s.y);
    }
    this.faceBox = { x: fx, y: fy, w: fw, h: fh };
    this.dirty = true;
  }

  private dragTo(x: number, y: number) {
    const d = this.drag!;
    const W = this.board.w, H = this.board.h, s = d.start;
    const L = this.poster.layout(W, H);
    const mmW = POSTER_PRINT.mm[0];
    const mm = (px: number) => `${((px / W) * mmW).toFixed(1).replace('.', ',')} mm`;
    const dx = x - d.x, dy = y - d.y;
    if (d.kind === 'photo') {
      const ph = { ...s.photo, x: clamp(s.photo.x + dx / W), y: clamp(s.photo.y + dy / H) };
      this.poster.set({ photo: ph });
      this.dragBadge = { x: x + 16, y: y + 14, text: `X: ${mm(ph.x * W)}\nY: ${mm(ph.y * H)}` };
    } else {
      const cs = structuredClone(s.circles);
      const c = cs[d.i];
      if (d.kind === 'move') {
        let cx = c.x * W + dx, cy = c.y * H + dy;
        // smart guides: centre of the artboard, the other lens, the face, the type guide
        const other = L.circles[1 - d.i];
        const tx = [W / 2, other.cx, L.face.cx, L.guideX], ty = [H / 2, other.cy, L.face.cy];
        this.snaps = { x: [], y: [] };
        for (const v of tx) if (Math.abs(cx - v) < 6) { cx = v; this.snaps.x.push(v); break; }
        for (const v of ty) if (Math.abs(cy - v) < 6) { cy = v; this.snaps.y.push(v); break; }
        c.x = cx / W; c.y = cy / H;
        this.dragBadge = { x: x + 16, y: y + 14, text: `⊣ ${mm(cx - c.r * W)}\n⊤ ${mm(cy - c.r * W)}` };
      } else if (d.kind === 'size') {
        const k = L.circles[d.i];
        const r = Math.max(12, Math.hypot(x - k.cx, y - k.cy));
        c.r = clamp(r / W, 0.04, 0.8);
        this.dragBadge = { x: x + 16, y: y + 14, text: `W: ${mm(c.r * W * 2)}\nH: ${mm(c.r * W * 2)}` };
      } else {
        const fw = L.face.w || W * 0.5;
        c.dx = clamp(s.circles[d.i].dx + dx / fw, -1.5, 1.5);
        c.dy = clamp(s.circles[d.i].dy + dy / fw, -1.5, 1.5);
        this.dragBadge = { x: x + 16, y: y + 14, text: `X: ${mm(dx)}\nY: ${mm(dy)}` };
      }
      this.poster.set({ circles: cs });
    }
    this.dirty = true;
    this.tune.refresh();
  }

  // ------------------------------------------------------------------ frame loop

  private tick = (now: number) => {
    requestAnimationFrame(this.tick);
    if (this.play) {
      const elapsed = (now - this.t0) * this.speed;
      let p = this.p0, left = elapsed;
      while (p < STEPS) {
        const i = Math.floor(p), ms = STEP_MS[i] * (1 - (p - i));
        if (left < ms) { p += left / STEP_MS[i]; left = 0; break; }
        left -= ms; p = i + 1;
      }
      this.p = Math.min(STEPS, p);
      if (this.p >= STEPS) this.play = false;
      this.dirty = true;
      this.tune.refreshStep();
    }
    // build the heavy layers a few ms per frame so no step stalls on its first draw
    if (this.warmer && this.photoReady) {
      const until = performance.now() + (this.play ? 5 : 12);
      while (performance.now() < until) { if (this.warmer.next().done) { this.warmer = null; break; } }
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.render();
  };

  private render() {
    const step = Math.min(STEPS - 1, Math.floor(this.p)), t = this.p >= STEPS ? 1 : this.p - step;
    const presenting = this.p < STEPS && step === STEPS - 1;
    const g = this.canvas.getContext('2d')!;
    if (!this.photoReady) {
      g.fillStyle = '#fff'; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
      // the title card can show before the photo arrives
      this.poster.draw(this.canvas as unknown as CanvasLike, { step: 0, t: 0 });
    } else if (this.stage === 'face') {
      const dpr = this.canvas.width / this.board.w, r = this.photoRect();
      g.fillStyle = '#fff'; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
      g.drawImage(this.photoSrc!, r.x * dpr, r.y * dpr, r.w * dpr, r.h * dpr);
      const f = this.faceRect();
      this.overlay.hide();
      this.overlay.faceBox({ x: this.board.x + f.x, y: this.board.y + f.y, w: f.w, h: f.h });
      return;
    } else if (this.abMode === 'A' && !this.play) this.poster.drawPhoto(this.canvas as unknown as CanvasLike);
    else this.poster.draw(this.canvas as unknown as CanvasLike, { step, t }, this.drag?.kind === 'photo');

    // the reveal: the poster alone on black, easing back a little
    const k = presenting ? ease(clamp(t / 0.12)) : 0;
    this.curtain.style.opacity = String(k);
    const scale = presenting ? 1 - 0.12 * ease(t) : 1;
    this.boardEl.style.transform = `translate(${this.board.x}px, ${this.board.y}px) scale(${scale})`;
    this.boardEl.style.zIndex = presenting ? '5' : '';
    this.label.style.visibility = presenting ? 'hidden' : 'visible';
    // the reveal is the poster alone; Tune steps aside until it lands
    this.tune.el.style.visibility = presenting && innerWidth >= 760 ? 'hidden' : '';

    const L = this.poster.layout(this.board.w, this.board.h);
    const scene: Scene = {
      board: this.board, L,
      brows: this.poster.browLines(this.board.w, this.board.h),
      mmW: POSTER_PRINT.mm[0],
      laceThumb: this.laceThumbs.get(this.poster.options.lace) ?? '',
      photoThumb: this.photoThumb,
    };
    if (this.p < STEPS) this.overlay.render(step, t, scene);
    else if (this.stage !== 'edit' || (!this.picked && !this.keyFocus())) this.overlay.hide();
    else this.overlay.editing(scene, { sel: this.sel, active: !!this.drag, snapX: this.snaps.x, snapY: this.snaps.y, badge: this.dragBadge, pin: this.pinAt(this.sel, L), showPin: this.picked || this.drag?.kind === 'face' || this.drag?.kind === 'move' || this.drag?.kind === 'size' || this.keyFocus() });
  }

  get debug() {
    return {
      progress: () => this.p,
      playing: () => this.play,
      ready: () => this.photoReady && !this.warmer && !this.play && !this.busy && !this.dirty,
      stage: () => this.stage,
      face: () => this.subject.face,
      options: () => this.poster.options,
      skip: () => this.scrub(STEPS, true),
      board: () => this.board,
      link: () => this.link(),
      layout: () => this.poster.layout(this.board.w, this.board.h),
    };
  }
}
