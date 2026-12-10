// Tune: the floating dark controls panel, after mini-editor's. Scrub bars fill the whole row, the
// label sits left and the mono value right; double-click a label to reset it.
import { POSTER_DEFAULTS, POSTER_LAYERS, POSTER_STEPS, type PosterOptions } from 'texturize/poster';

export interface LaceChoice { key: string; label: string; thumb: string }
export interface TuneHost {
  options(): PosterOptions;
  set(o: Partial<PosterOptions>, commit: boolean): void;
  progress(): number;
  playing(): boolean;
  scrub(v: number, commit: boolean): void;
  togglePlay(): void;
  undo(): void; redo(): void; canUndo(): boolean; canRedo(): boolean;
  ab(): 'A' | 'B'; setAB(v: 'A' | 'B'): void;
  laces(): LaceChoice[];
  ownLace(): void;
  save(): void;
  copyLink(): void;
  downloadJSON(): void;
  loadJSON(): void;
  status(): string;
  /** The reel demo plays the build; the product shows the finished poster with layer toggles. */
  demo(): boolean;
  placeFace(): void;
}

const I = {
  tune: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 4h6M12 4h1M3 12h1M7 12h6"/><circle cx="10.5" cy="4" r="1.5"/><circle cx="5.5" cy="12" r="1.5"/></svg>',
  undo: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4 2.5 7l3 3"/><path d="M3 7h6.5a3.5 3.5 0 0 1 0 7H8"/></svg>',
  redo: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 4l3 3-3 3"/><path d="M13 7H6.5a3.5 3.5 0 0 0 0 7H8"/></svg>',
  play: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M5 3.2v9.6c0 .4.4.6.7.4l7.2-4.8a.5.5 0 0 0 0-.8L5.7 2.8c-.3-.2-.7 0-.7.4z"/></svg>',
  pause: '<svg viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="3" width="2.6" height="10" rx=".8"/><rect x="9.4" y="3" width="2.6" height="10" rx=".8"/></svg>',
  close: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
};

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}

type Getter = () => number;
interface BarSpec { label: string; get: Getter; set: (v: number, commit: boolean) => void; min: number; max: number; step: number; fmt?: (v: number) => string; reset?: () => void; ticks?: number }

export class Tune {
  readonly el: HTMLElement;
  readonly pill: HTMLElement;
  private host: TuneHost;
  private refreshers: (() => void)[] = [];
  private stepBar!: () => void;
  private playBtn!: HTMLButtonElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private abEl!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private laceRow!: HTMLElement;

  constructor(host: TuneHost) {
    this.host = host;
    this.el = h('div', { class: 'tune', 'data-open': 'true', role: 'region', 'aria-label': 'Tune' });
    this.pill = h('button', { class: 'pill', 'data-open': 'true', 'aria-label': 'Open Tune', html: `${I.tune}<span>Tune</span>` });
    this.pill.addEventListener('click', () => this.open(true));
    this.build();
  }

  open(v: boolean) {
    this.el.dataset.open = String(v);
    this.pill.dataset.open = String(v);
  }

  private icon(svg: string, label: string, on: () => void, cls = 'ic') {
    const b = h('button', { class: cls, 'aria-label': label, title: label, html: svg });
    b.addEventListener('click', on);
    return b;
  }

  private build() {
    const host = this.host;
    this.undoBtn = this.icon(I.undo, 'Undo', () => host.undo());
    this.redoBtn = this.icon(I.redo, 'Redo', () => host.redo());
    this.abEl = h('button', { class: 'ic ab', 'aria-label': 'Compare with the photo', title: 'Compare with the photo', html: '<b>A</b><b>B</b>' });
    this.abEl.addEventListener('click', () => { host.setAB(host.ab() === 'A' ? 'B' : 'A'); this.refresh(); });
    this.playBtn = this.icon(I.play, 'Play the build', () => host.togglePlay());
    const head = h('div', { class: 'head' },
      h('div', { class: 'title', html: `${I.tune}<span>Tune</span>` }),
      this.undoBtn, this.redoBtn, this.abEl, ...(host.demo() ? [this.playBtn] : []),
      this.icon(I.close, 'Close', () => this.open(false), 'ic close'));

    const o = () => host.options();
    const set = (p: Partial<PosterOptions>, c: boolean) => host.set(p, c);
    const pct = (v: number) => `${Math.round(v * 100)}`;
    const body = h('div', { class: 'body' });

    const sec: Record<string, Node[]> = {};
    // build
    const steps = POSTER_STEPS.length;
    const stepRow = this.bar({
      label: 'step', min: 0, max: steps, step: 1, ticks: steps - 1,
      get: () => host.progress(),
      set: (v, c) => host.scrub(v, c),
      fmt: (v) => { const i = Math.min(steps - 1, Math.floor(v)); const n = POSTER_STEPS[i]; return `${n} ${String(i + 1).padStart(2, '0')}/${steps}`; },
    });
    this.stepBar = this.refreshers[this.refreshers.length - 1];
    sec.build = [this.group('build'), h('div', { class: 'rows' }, stepRow)];

    // layers, like hiding layers in an editor
    const toggle = (k: (typeof POSTER_LAYERS)[number]) => {
      const b = h('button', { class: 'chip' }, k);
      b.addEventListener('click', () => set({ layers: { ...o().layers, [k]: !o().layers[k] } }, true));
      this.refreshers.push(() => b.setAttribute('aria-pressed', String(o().layers[k])));
      return b;
    };
    sec.layers = [this.group('layers'), h('div', { class: 'chips', role: 'group', 'aria-label': 'Layers' }, ...POSTER_LAYERS.map(toggle))];

    // photo
    const ph = (k: keyof PosterOptions['photo']) => ({ get: () => o().photo[k], set: (v: number, c: boolean) => set({ photo: { ...o().photo, [k]: v } }, c), reset: () => set({ photo: { ...o().photo, [k]: POSTER_DEFAULTS.photo[k] } }, true) });
    const faceBtn = h('button', { class: 'chip' }, 'place face');
    faceBtn.addEventListener('click', () => host.placeFace());
    sec.photo = [this.group('photo'), h('div', { class: 'rows' },
      this.bar({ label: 'zoom', min: 0.4, max: 2.5, step: 0.01, fmt: (v) => `${v.toFixed(2)}×`, ...ph('zoom') }),
      this.bar({ label: 'x', min: 0, max: 1, step: 0.005, fmt: pct, ...ph('x') }),
      this.bar({ label: 'y', min: 0, max: 1, step: 0.005, fmt: pct, ...ph('y') }),
      this.bar({ label: 'rotate', min: -30, max: 30, step: 0.5, fmt: (v) => `${v.toFixed(1)}°`, ...ph('rotate') })), h('div', { class: 'chips' }, faceBtn)];

    // lenses
    const lens = (i: 0 | 1, k: 'zoom' | 'r') => ({
      get: () => o().circles[i][k],
      set: (v: number, c: boolean) => { const cs = o().circles.map((x) => ({ ...x })) as PosterOptions['circles']; cs[i][k] = v; set({ circles: cs }, c); },
      reset: () => { const cs = o().circles.map((x) => ({ ...x })) as PosterOptions['circles']; cs[i][k] = POSTER_DEFAULTS.circles[i][k]; set({ circles: cs }, true); },
    });
    sec.lenses = [this.group('lenses'), h('div', { class: 'rows' },
      this.bar({ label: 'big size', min: 0.05, max: 0.6, step: 0.005, fmt: pct, ...lens(0, 'r') }),
      this.bar({ label: 'big zoom', min: 0.6, max: 2.5, step: 0.01, fmt: (v) => `${v.toFixed(2)}×`, ...lens(0, 'zoom') }),
      this.bar({ label: 'small size', min: 0.05, max: 0.6, step: 0.005, fmt: pct, ...lens(1, 'r') }),
      this.bar({ label: 'small zoom', min: 0.6, max: 2.5, step: 0.01, fmt: (v) => `${v.toFixed(2)}×`, ...lens(1, 'zoom') }))];

    // lace
    this.laceRow = h('div', { class: 'chips', role: 'group', 'aria-label': 'Lace' });
    const num = (k: 'relief' | 'laceScale' | 'dots' | 'grain') => ({ get: () => o()[k] as number, set: (v: number, c: boolean) => set({ [k]: v }, c), reset: () => set({ [k]: POSTER_DEFAULTS[k] }, true) });
    sec.lace = [this.group('lace'), this.laceRow, h('div', { class: 'rows' },
      this.bar({ label: 'relief', min: 0, max: 1, step: 0.01, fmt: pct, ...num('relief') }),
      this.bar({ label: 'size', min: 6, max: 40, step: 0.5, fmt: (v) => v.toFixed(1), ...num('laceScale') }))];
    this.refreshers.push(() => this.paintLaces());

    // words
    // the title card only shows during the build, so the product leaves it out
    sec.words = [this.group('words'),
      ...(host.demo() ? [this.field('title', 'title', false)] : []),
      this.field('headline', 'headline', false),
      this.field('body', 'body', true),
      this.field('word', 'vertical word', false)];

    // ink and finish
    const sw = h('input', { type: 'color', 'aria-label': 'Accent colour' }) as HTMLInputElement;
    const hex = h('input', { class: 'hex', 'aria-label': 'Accent hex', spellcheck: 'false', maxlength: '7' }) as HTMLInputElement;
    const swBox = h('span', { class: 'sw' }, sw);
    sw.addEventListener('input', () => set({ accent: sw.value }, false));
    sw.addEventListener('change', () => set({ accent: sw.value }, true));
    hex.addEventListener('change', () => { const v = hex.value.trim(); if (/^#?[0-9a-f]{6}$/i.test(v)) set({ accent: v.startsWith('#') ? v : `#${v}` }, true); else hex.value = o().accent; });
    this.refreshers.push(() => { const a = o().accent; swBox.style.background = a; if (document.activeElement !== sw) sw.value = a; if (document.activeElement !== hex) hex.value = a; });
    sec.ink = [this.group('ink'), h('div', { class: 'rows' },
      h('label', { class: 'swrow' }, h('span', { class: 'k' }, 'accent'), swBox, hex),
      this.bar({ label: 'dots', min: 0, max: 1, step: 0.01, fmt: pct, ...num('dots') }),
      this.bar({ label: 'grain', min: 0, max: 1, step: 0.01, fmt: pct, ...num('grain') }))];

    // share
    const chip = (label: string, on: () => void) => { const b = h('button', { class: 'chip' }, label); b.addEventListener('click', on); return b; };
    sec.share = [this.group('share'), h('div', { class: 'chips' }, chip('copy link', () => host.copyLink()), chip('preset json', () => host.downloadJSON()), chip('load json', () => host.loadJSON()))];
    const order = host.demo() ? ['build', 'photo', 'lenses', 'lace', 'words', 'ink', 'share'] : ['words', 'ink', 'lace', 'lenses', 'photo', 'layers', 'share'];
    for (const k of order) body.append(...sec[k]);

    this.statusEl = h('span', { class: 'status' });
    const save = h('button', { class: 'btn', html: 'Save <kbd>⌘S</kbd>' });
    save.addEventListener('click', () => host.save());
    const foot = h('div', { class: 'foot' }, this.statusEl, save);
    this.el.append(head, body, foot);
    this.refresh();
  }

  private group(name: string) { return h('div', { class: 'grp' }, name); }

  private field(key: 'title' | 'headline' | 'body' | 'word', label: string, area: boolean) {
    const id = `f-${key}`;
    const input = (area ? h('textarea', { class: 'text', id, spellcheck: 'false', rows: '3' }) : h('input', { class: 'text', id, spellcheck: 'false' })) as HTMLInputElement;
    input.addEventListener('input', () => this.host.set({ [key]: input.value }, false));
    input.addEventListener('change', () => this.host.set({ [key]: input.value }, true));
    // typing goes into the field, never to the workspace shortcuts
    input.addEventListener('keydown', (e) => e.stopPropagation());
    this.refreshers.push(() => { if (document.activeElement !== input) input.value = this.host.options()[key]; });
    return h('div', { class: 'fld' }, h('label', { for: id }, label), input);
  }

  focusField(key: 'title' | 'headline' | 'body' | 'word') {
    this.open(true);
    const f = this.el.querySelector<HTMLInputElement>(`#f-${key}`);
    f?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    f?.focus();
    f?.select();
  }

  private bar(s: BarSpec): HTMLElement {
    const fill = h('i', { class: 'fill' });
    const val = h('span', { class: 'v' });
    const kids: Node[] = [fill];
    if (s.ticks) kids.push(h('span', { class: 'ticks' }, ...Array.from({ length: s.ticks + 1 }, () => h('i'))));
    const k = h('span', { class: 'k' }, s.label);
    const bar = h('div', { class: 'bar', role: 'slider', tabindex: '0', 'aria-label': s.label, 'aria-valuemin': String(s.min), 'aria-valuemax': String(s.max) }, ...kids, k, val);
    const paint = () => {
      const v = s.get();
      fill.style.width = `${((v - s.min) / (s.max - s.min)) * 100}%`;
      val.textContent = s.fmt ? s.fmt(v) : String(v);
      bar.setAttribute('aria-valuenow', String(Math.round(v * 1000) / 1000));
      bar.setAttribute('aria-valuetext', val.textContent);
    };
    const snap = (v: number) => Math.min(s.max, Math.max(s.min, Math.round(v / s.step) * s.step));
    const at = (e: PointerEvent) => {
      const r = bar.getBoundingClientRect();
      return s.min + ((e.clientX - r.left) / r.width) * (s.max - s.min);
    };
    let down = false;
    bar.addEventListener('pointerdown', (e) => { down = true; bar.setPointerCapture(e.pointerId); bar.dataset.drag = 'true'; s.set(s.ticks ? at(e) : snap(at(e)), false); paint(); });
    bar.addEventListener('pointermove', (e) => { if (down) { s.set(s.ticks ? at(e) : snap(at(e)), false); paint(); } });
    const up = (e: PointerEvent) => { if (!down) return; down = false; bar.dataset.drag = 'false'; s.set(s.ticks ? at(e) : snap(at(e)), true); paint(); };
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
    bar.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      s.set(snap(s.get() + d * s.step * (e.shiftKey ? 10 : 1)), true);
      paint();
    });
    k.addEventListener('dblclick', () => { s.reset?.(); paint(); });
    this.refreshers.push(paint);
    return bar;
  }

  private paintLaces() {
    const cur = this.host.options().lace;
    const list = this.host.laces();
    const sig = list.map((l) => l.key).join(',') + '|' + cur;
    if (this.laceRow.dataset.sig === sig) return;
    this.laceRow.dataset.sig = sig;
    this.laceRow.replaceChildren(...list.map((l) => {
      const b = h('button', { class: 'chip', 'aria-pressed': String(l.key === cur) }, h('img', { src: l.thumb, alt: '' }), l.label);
      b.addEventListener('click', () => this.host.set({ lace: l.key }, true));
      return b;
    }), (() => { const b = h('button', { class: 'chip' }, 'your scan'); b.addEventListener('click', () => this.host.ownLace()); return b; })());
  }

  refresh() {
    for (const r of this.refreshers) r();
    this.refreshStep();
    this.undoBtn.disabled = !this.host.canUndo();
    this.redoBtn.disabled = !this.host.canRedo();
    const ab = this.host.ab();
    this.abEl.querySelectorAll('b').forEach((b, i) => b.dataset.on = String((i === 0) === (ab === 'A')));
    this.statusEl.textContent = this.host.status();
  }

  refreshStep() {
    this.stepBar();
    const playing = this.host.playing();
    this.playBtn.innerHTML = playing ? I.pause : I.play;
    this.playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play the build');
    this.playBtn.title = playing ? 'Pause' : 'Play the build';
  }
}
