import { Texturizer, PRESETS, serializePreset, parsePreset, toCSS, type Preset, type Layer, type BlendMode } from 'texturize';
import { LAYERS, LAYER_ORDER, BLEND_MODES, BLEND_LABELS, createLayer, normalizePreset, slugOf } from 'texturize/internal';
import { h, icon, toast, download, copy } from './ui/dom';
import { control, type TextureSlotHost } from './ui/controls';
import { resolveTexture, photoAssets, assetUrl } from './assets';
import { exportLoop, videoSupported } from './video';
import { detectSubject } from 'texturize/subject';
import type { Subject } from 'texturize';
import SUBJECTS from './subjects.json';

// the bundled samples ship their subject, so the first print lands on the face without waiting for MediaPipe
const BAKED = new URLSearchParams(location.search).has('nocache') ? {} : (SUBJECTS as unknown as Record<string, Subject>);

type Tab = 'library' | 'layers' | 'export';
type ExportKind = 'png' | 'video' | 'css' | 'json' | 'code';

interface Sample { name: string; url: string; thumb: string }

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const isAnimated = (p: Preset) => p.layers.some((l) => l.enabled && LAYERS[l.type]?.animatable && l.params.animate === true);

export class App {
  // engines: one draws the stage, one draws library thumbnails and exports
  private tx: Texturizer;
  private thumbTx: Texturizer;
  private source: HTMLImageElement | HTMLCanvasElement | ImageBitmap | null = null;
  private sourceName = '';
  private sourceUrl = '';
  // the first sample is a 2:3 portrait, so the blank sheet already has its shape before the photo decodes
  private sourceSize = { w: 2, h: 3 };
  private preset: Preset;
  private presetIndex = 0;
  private selected = -1;
  private tab: Tab = 'library';
  private exportKind: ExportKind = 'png';
  private pngSize = '4K';
  private videoFormat: 'mp4' | 'webm' = 'mp4';
  private split = 0;
  private intro = true;
  private pulling = false;
  private passCv!: HTMLCanvasElement;
  private roller!: HTMLElement;
  private dragging = false;
  private compare = true;
  private peek = false;
  private undo: string[] = [];
  private redo: string[] = [];
  private userTex: { key: string; url: string }[] = [];
  private samples: Sample[] = [];
  private sampleIndex = 0;
  private frame = 0;
  private raf = 0;
  private dirty = true;
  private texPending = 0;
  private subject: Subject | undefined;
  private subjectTok = 0;
  private subjectDone = false;
  private subjectAt = 0;
  private thumbsDirty = true;
  private anim = 0;
  private lastRenderMs = 0;
  private busy = false;
  private thumbsReady = false;

  // dom
  private root: HTMLElement;
  private stage!: HTMLElement;
  private frameEl!: HTMLElement;
  private beforeCv!: HTMLCanvasElement;
  private splitEl!: HTMLElement;
  private fileEl!: HTMLElement;
  private tabsEl!: HTMLElement;
  private panes: Record<Tab, HTMLElement> = {} as Record<Tab, HTMLElement>;
  private thumbs: HTMLCanvasElement[] = [];
  private menu: HTMLElement | null = null;
  private host: TextureSlotHost;

  constructor(root: HTMLElement) {
    this.root = root;
    this.tx = new Texturizer({ resolveTexture, preserveDrawingBuffer: true });
    this.thumbTx = new Texturizer({ resolveTexture });
    this.preset = clone(PRESETS[0]);
    this.host = {
      userTextures: () => this.userTex,
      importTexture: () => this.importTexture(),
    };
    const photos = photoAssets();
    this.samples = photos.map((p) => ({ name: p.title, url: assetUrl(p.file), thumb: assetUrl(p.thumb) }));
    this.samples.push({ name: 'UI card', url: '/photos/ui-card.png', thumb: '/photos/ui-card.png' });
    this.build();
    this.blankSheet();
    this.bindKeys();
    this.bindDrop();
    new ResizeObserver(() => { this.layout(); this.movePill(); this.dirty = true; }).observe(this.stage);
    const first = this.samples.findIndex((s) => /portrait/i.test(s.url));
    this.loadSample(Math.max(0, first));
    this.tick();
  }

  // ------------------------------------------------------------------ build

  private build() {
    this.fileEl = h('span', { class: 'file' });
    const bar = h('header', { class: 'bar' },
      h('div', { class: 'mark' }, h('i'), 'texturize'),
      this.fileEl,
      h('button', { class: 'btn ghost icon keys-btn', title: 'Shortcuts', 'aria-label': 'Shortcuts', onclick: () => this.showKeys() }, '?'),
      h('button', { class: 'btn ghost', onclick: () => this.openImage() }, 'Open'),
      h('button', { class: 'btn primary', onclick: () => this.setTab('export') }, 'Export'),
    );

    this.beforeCv = h('canvas', { class: 'before', 'aria-label': 'Original' });
    const after = h('div', { class: 'after' }, this.tx.canvas as HTMLCanvasElement);
    (this.tx.canvas as HTMLCanvasElement).setAttribute('aria-label', 'Textured');
    this.splitEl = h('div', { class: 'split' }, h('div', { class: 'knob', role: 'slider', 'aria-label': 'Compare', tabindex: '0' }, icon.arrows()));
    this.passCv = h('canvas', { class: 'pass', 'aria-hidden': 'true' });
    this.roller = h('div', { class: 'roller', 'aria-hidden': 'true' });
    this.frameEl = h('div', { class: 'frame pulling' }, this.beforeCv, this.passCv, after, this.roller, this.splitEl,
      h('span', { class: 'tag l' }, 'Before'), h('span', { class: 'tag r' }, 'After'));
    this.stage = h('main', { class: 'stage' }, this.frameEl, h('div', { class: 'drop' }, 'Drop an image or preset'));
    this.bindCompare();

    const tabs: [Tab, string][] = [['library', 'Library'], ['layers', 'Layers'], ['export', 'Export']];
    const pill = h('div', { class: 'tab-pill' });
    this.tabsEl = h('div', { class: 'tabs', role: 'tablist' }, pill,
      tabs.map(([id, label]) => h('button', { class: 'tab', role: 'tab', id: `tab-${id}`, 'aria-selected': String(id === this.tab), onclick: () => this.setTab(id) }, label)));
    for (const [id] of tabs) this.panes[id] = h('section', { class: 'pane', role: 'tabpanel', 'aria-labelledby': `tab-${id}`, hidden: id !== this.tab });
    const panel = h('aside', { class: 'panel' }, this.tabsEl, ...Object.values(this.panes));
    this.root.replaceChildren(h('div', { class: 'app' }, bar, this.stage, panel));
    this.buildLibrary();
    this.buildLayers();
    this.buildExport();
    requestAnimationFrame(() => this.movePill());
  }

  private movePill() {
    const pill = this.tabsEl.querySelector<HTMLElement>('.tab-pill')!;
    const cur = this.tabsEl.querySelector<HTMLElement>(`#tab-${this.tab}`)!;
    pill.style.width = `${cur.offsetWidth}px`;
    pill.style.transform = `translateX(${cur.offsetLeft - 12}px)`;
    pill.style.left = '12px';
  }

  setTab(t: Tab) {
    this.tab = t;
    for (const [id, el] of Object.entries(this.panes)) el.hidden = id !== t;
    this.tabsEl.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.id === `tab-${t}`)));
    this.movePill();
    if (t === 'layers') this.buildLayers();
    if (t === 'export') this.buildExport();
  }

  // --------------------------------------------------------------- library

  private buildLibrary() {
    const pane = this.panes.library;
    const ar = `${this.sourceSize.w}/${this.sourceSize.h}`;
    this.thumbs = [];
    const samples = h('div', { class: 'samples' },
      this.samples.map((s, i) => h('button', { class: 'sample', title: s.name, 'aria-label': s.name, 'aria-pressed': String(i === this.sampleIndex && this.sourceName === s.name), onclick: () => this.loadSample(i) }, h('img', { src: s.thumb, alt: '' }))),
      h('button', { class: 'sample add', title: 'Open image', 'aria-label': 'Open image', onclick: () => this.openImage() }, icon.plus()),
    );
    const grid = h('div', { class: 'lib' });
    PRESETS.forEach((p, i) => {
      const cv = h('canvas');
      this.thumbs.push(cv);
      grid.append(h('button', { class: 'card', 'aria-pressed': String(i === this.presetIndex), style: { '--ar': ar } as unknown as Partial<CSSStyleDeclaration>, onclick: () => this.pickPreset(i) },
        h('div', { class: 'thumb' }, cv),
        h('span', { class: 'name', title: p.name }, p.name)));
    });
    pane.replaceChildren(samples, h('div', { class: 'sep' }), grid);
    grid.querySelectorAll<HTMLElement>('.card').forEach((c) => c.style.setProperty('--ar', ar));
    this.thumbsDirty = true;
  }

  private async renderThumbs() {
    if (!this.source || this.busy || this.texPending) return;
    // hold the last frame until scans arrive, so the procedural fallback never flashes
    if (!this.tx.hasAllTextures(this.preset)) {
      this.texPending++;
      this.tx.loadTextures(this.preset).finally(() => { this.texPending--; this.dirty = true; });
      return;
    }
    this.thumbsDirty = false;
    this.thumbsReady = false;
    const cw = this.thumbs[0]?.parentElement?.clientWidth || 96;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(cw * dpr);
    const hh = Math.round((w * this.sourceSize.h) / this.sourceSize.w);
    this.thumbTx.setSource(this.source);
    for (let i = 0; i < PRESETS.length; i++) {
      const p = i === this.presetIndex ? this.preset : PRESETS[i];
      await this.thumbTx.loadTextures(p);
      this.thumbTx.render(p, { width: w, height: hh, minUnit: 0.25, subject: this.subject });
      const cv = this.thumbs[i];
      if (!cv) return;
      cv.width = w; cv.height = hh;
      cv.getContext('2d')!.drawImage(this.thumbTx.canvas as HTMLCanvasElement, 0, 0);
      if (i % 3 === 2) await new Promise((r) => requestAnimationFrame(r));
    }
    this.thumbTx.trim();
    this.thumbsReady = true;
  }

  private refreshCurrentThumb = debounce(() => {
    const cv = this.thumbs[this.presetIndex];
    if (!cv || !this.source || !cv.width) return;
    this.thumbTx.setSource(this.source);
    this.thumbTx.render(this.preset, { width: cv.width, height: cv.height, minUnit: 0.25, subject: this.subject });
    cv.getContext('2d')!.drawImage(this.thumbTx.canvas as HTMLCanvasElement, 0, 0);
  }, 200);

  pickPreset(i: number) {
    if (i < 0 || i >= PRESETS.length) return;
    this.pushUndo();
    this.presetIndex = i;
    this.preset = clone(PRESETS[i]);
    this.selected = -1;
    this.panes.library.querySelectorAll('.card').forEach((c, j) => c.setAttribute('aria-pressed', String(j === i)));
    this.changed(false);
    if (this.tab === 'layers') this.buildLayers();
  }

  // ---------------------------------------------------------------- layers

  private buildLayers() {
    const pane = this.panes.layers;
    const list = h('div', { class: 'layers', role: 'listbox', 'aria-label': 'Layers' });
    // top of the list = last layer drawn, like every design tool
    const order = this.preset.layers.map((_, i) => i).reverse();
    for (const i of order) list.append(this.layerItem(i));
    const addBtn = h('button', { class: 'btn sm ghost', 'aria-label': 'Add layer', onclick: (e: MouseEvent) => this.openAddMenu(e.currentTarget as HTMLElement) }, icon.plus(), 'Add');
    const seed = h('div', { class: 'ctl' },
      h('label', null, 'Seed'),
      h('span', { class: 'val', style: 'text-align:left' }, String(this.preset.seed)),
      h('button', { class: 'btn sm icon ghost', title: 'New seed (R)', 'aria-label': 'New seed', onclick: () => this.reseed() }, icon.shuffle()));
    pane.replaceChildren(
      h('div', { class: 'h' }, h('span', null, this.preset.name), addBtn),
      list,
      h('div', { class: 'sep' }),
      seed,
    );
  }

  private layerItem(i: number): HTMLElement {
    const l = this.preset.layers[i];
    const def = LAYERS[l.type];
    const sel = i === this.selected;
    const item = h('div', { class: `layer${l.enabled ? '' : ' off'}`, role: 'option', 'aria-selected': String(sel), draggable: 'true', 'data-i': String(i) });
    const row = h('div', { class: 'layer-row' },
      h('span', { class: 'grip', 'aria-hidden': 'true' }, icon.grip()),
      h('button', { class: 'eye', 'aria-label': l.enabled ? 'Hide layer' : 'Show layer', onclick: (e: Event) => { e.stopPropagation(); this.toggleLayer(i); } }, l.enabled ? icon.eye() : icon.eyeOff()),
      h('button', { class: 'layer-name', onclick: () => this.selectLayer(sel ? -1 : i) }, l.name ?? def.label),
      h('span', { class: 'layer-blend' }, l.blend === def.blend ? '' : BLEND_LABELS[l.blend]),
      h('button', { class: 'chev', 'aria-label': sel ? 'Collapse' : 'Expand', onclick: () => this.selectLayer(sel ? -1 : i) }, icon.chev()),
    );
    item.append(row, h('div', { class: 'layer-body' }, h('div', null, sel ? this.layerBody(i) : null)));
    // drag to reorder
    item.addEventListener('dragstart', (e) => { e.dataTransfer!.setData('text/x-layer', String(i)); e.dataTransfer!.effectAllowed = 'move'; item.classList.add('dragging'); });
    item.addEventListener('dragend', () => item.classList.remove('dragging'));
    item.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('text/x-layer')) return;
      e.preventDefault();
      const r = item.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      item.classList.toggle('drop-before', before);
      item.classList.toggle('drop-after', !before);
    });
    item.addEventListener('dragleave', () => item.classList.remove('drop-before', 'drop-after'));
    item.addEventListener('drop', (e) => {
      const from = Number(e.dataTransfer?.getData('text/x-layer'));
      item.classList.remove('drop-before', 'drop-after');
      if (Number.isNaN(from)) return;
      e.preventDefault();
      e.stopPropagation();
      const r = item.getBoundingClientRect();
      const visualBefore = e.clientY < r.top + r.height / 2;
      // list is reversed: visually above = later in the stack
      let to = visualBefore ? i + 1 : i;
      if (from < to) to--;
      this.moveLayer(from, to);
    });
    return item;
  }

  private layerBody(i: number): HTMLElement {
    const l = this.preset.layers[i];
    const def = LAYERS[l.type];
    const inner = h('div', { class: 'inner' });
    const set = (key: string, v: unknown, commit: boolean) => {
      if (commit) this.pushUndo();
      l.params[key] = v as never;
      this.changed(true);
    };
    const main = def.params.filter((p) => p.main);
    const rest = def.params.filter((p) => !p.main);
    for (const p of main) inner.append(control(p, l.params[p.key], (v, c) => set(p.key, v, c), this.host));
    const extra = h('div', { class: 'inner', style: 'padding:0;display:none' });
    for (const p of rest) extra.append(control(p, l.params[p.key], (v, c) => set(p.key, v, c), this.host));
    // opacity + blend always live in "more"
    const op = { kind: 'number' as const, key: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, default: 1 };
    extra.append(control(op, l.opacity, (v, c) => { if (c) this.pushUndo(); l.opacity = v as number; this.changed(true); }, this.host));
    const blend = h('select', { class: 'sel', 'aria-label': 'Blend' }, BLEND_MODES.map((m) => h('option', { value: m }, BLEND_LABELS[m])));
    blend.value = l.blend;
    blend.addEventListener('change', () => { this.pushUndo(); l.blend = blend.value as BlendMode; this.changed(true); this.buildLayers(); });
    extra.append(h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, 'Blend'), blend));
    extra.append(h('div', { class: 'row-actions' },
      h('button', { class: 'btn sm ghost', onclick: () => this.duplicateLayer(i) }, icon.dup(), 'Duplicate'),
      h('button', { class: 'btn sm ghost', onclick: () => this.deleteLayer(i) }, icon.trash(), 'Delete')));
    const more = h('button', { class: 'more', 'aria-expanded': 'false' }, icon.chev(), 'More');
    more.addEventListener('click', () => {
      const open = extra.style.display === 'none';
      extra.style.display = open ? 'flex' : 'none';
      more.setAttribute('aria-expanded', String(open));
      (more.firstChild as SVGElement).style.transform = open ? 'rotate(90deg)' : '';
    });
    inner.append(more, extra);
    return inner;
  }

  selectLayer(i: number) {
    this.selected = i;
    if (this.tab !== 'layers') this.setTab('layers');
    else this.buildLayers();
  }

  private toggleLayer(i: number) {
    const l = this.preset.layers[i];
    if (!l) return;
    this.pushUndo();
    l.enabled = !l.enabled;
    this.changed(true);
    this.buildLayers();
  }

  private moveLayer(from: number, to: number) {
    const ls = this.preset.layers;
    if (from === to || to < 0 || to >= ls.length) return;
    this.pushUndo();
    const [l] = ls.splice(from, 1);
    ls.splice(to, 0, l);
    if (this.selected === from) this.selected = to;
    this.changed(true);
    this.buildLayers();
  }

  private deleteLayer(i: number) {
    if (!this.preset.layers[i]) return;
    this.pushUndo();
    this.preset.layers.splice(i, 1);
    this.selected = Math.min(this.selected, this.preset.layers.length - 1);
    this.changed(true);
    this.buildLayers();
  }

  private duplicateLayer(i: number) {
    this.pushUndo();
    const c = clone(this.preset.layers[i]);
    c.seed = ((c.seed ?? 0) + 1) >>> 0;
    this.preset.layers.splice(i + 1, 0, c);
    this.selected = i + 1;
    this.changed(true);
    this.buildLayers();
  }

  private addLayer(type: string) {
    this.pushUndo();
    // in the app, new lace and paper layers start from a real scan
    const init: Record<string, unknown> = type === 'lace' ? { texture: 'lace/lace-collar-black' } : type === 'paper' ? { texture: 'paper/paper-cold-press', stock: 0.5 } : {};
    const l: Layer = createLayer(type, init, { seed: this.preset.layers.length });
    this.preset.layers.push(l);
    this.selected = this.preset.layers.length - 1;
    this.changed(true);
    this.setTab('layers');
    this.buildLayers();
  }

  private openAddMenu(anchor: HTMLElement) {
    this.closeMenu();
    const r = anchor.getBoundingClientRect();
    let hl = 0;
    const items = LAYER_ORDER.map((t) => h('button', { onclick: () => { this.closeMenu(); this.addLayer(t); } }, LAYERS[t].label));
    const menu = h('div', { class: 'menu', role: 'menu', style: { top: `${r.bottom + 6}px`, right: `${innerWidth - r.right}px` } }, items);
    const paint = () => items.forEach((b, j) => b.classList.toggle('hl', j === hl));
    paint();
    menu.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { hl = (hl + 1) % items.length; paint(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { hl = (hl - 1 + items.length) % items.length; paint(); e.preventDefault(); }
      else if (e.key === 'Enter') { items[hl].click(); e.preventDefault(); }
      else if (e.key === 'Escape') this.closeMenu();
      e.stopPropagation();
    });
    document.body.append(menu);
    menu.tabIndex = -1;
    menu.focus();
    this.menu = menu;
    setTimeout(() => addEventListener('pointerdown', this.outside, { once: true }), 0);
  }
  private outside = (e: Event) => { if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu(); };
  private closeMenu() { this.menu?.remove(); this.menu = null; }

  private reseed() {
    this.pushUndo();
    this.preset.seed = (Math.random() * 1e6) | 0;
    this.changed(true);
    if (this.tab === 'layers') this.buildLayers();
  }

  // ---------------------------------------------------------------- export

  private buildExport() {
    const pane = this.panes.export;
    const kinds: [ExportKind, string][] = [['png', 'PNG'], ['video', 'Loop'], ['css', 'CSS'], ['json', 'Preset'], ['code', 'Code']];
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Format' },
      kinds.map(([k, label]) => h('button', { 'aria-pressed': String(k === this.exportKind), onclick: () => { this.exportKind = k; this.buildExport(); } }, label)));
    const body = h('div', { style: 'margin-top:14px' });
    const note = h('div', { class: 'note' });
    const prog = h('div', { class: 'progress', style: 'visibility:hidden' }, h('i'));
    const setProg = (p: number | null) => { prog.style.visibility = p === null ? 'hidden' : 'visible'; (prog.firstChild as HTMLElement).style.width = `${(p ?? 0) * 100}%`; };
    const k = this.exportKind;
    if (k === 'png') {
      const sizes = ['1x', '2K', '4K', '8K'].sort((a, b) => this.exportDims(a)[0] * this.exportDims(a)[1] - this.exportDims(b)[0] * this.exportDims(b)[1]);
      const dims = (s: string) => this.exportDims(s);
      const sizeSeg = h('div', { class: 'seg' }, sizes.map((s) => h('button', { 'aria-pressed': String(s === this.pngSize), onclick: () => { this.pngSize = s; this.buildExport(); } }, s === '1x' ? 'Original' : s)));
      const [w, hh] = dims(this.pngSize);
      body.append(
        h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, 'Size'), sizeSeg),
        h('div', { class: 'ex-row' }, h('button', { class: 'btn primary', onclick: () => this.exportPNG(note, setProg) }, 'Download PNG')),
        prog, note);
    } else if (k === 'video') {
      const fseg = h('div', { class: 'seg' }, (['mp4', 'webm'] as const).map((f) => h('button', { 'aria-pressed': String(f === this.videoFormat), onclick: () => { this.videoFormat = f; this.buildExport(); } }, f.toUpperCase())));
      body.append(
        h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, 'Format'), fseg),
        h('div', { class: 'ex-row' }, h('button', { class: 'btn primary', disabled: !videoSupported() || !isAnimated(this.preset), onclick: () => this.exportVideo(note, setProg) }, `Download ${this.videoFormat.toUpperCase()}`)),
        prog, note);
      if (!videoSupported()) note.textContent = 'This browser has no video encoder';
    } else {
      const text = this.exportText(k);
      const ta = h('textarea', { class: k === 'code' ? 'ex-out wrap' : 'ex-out', wrap: k === 'code' ? 'soft' : 'off', readonly: true, spellcheck: false, 'aria-label': 'Output' });
      ta.value = text.body;
      const row = h('div', { class: 'ex-row' },
        h('button', { class: 'btn primary', onclick: async () => { await copy(this.exportText(k).body); toast('Copied'); } }, 'Copy'),
        k === 'json' ? h('button', { class: 'btn', onclick: () => download(new Blob([this.exportText(k).body], { type: 'application/json' }), `${slugOf(this.preset.name)}.json`) }, 'Download') : null,
        k === 'json' ? h('button', { class: 'btn', onclick: () => this.importPresetFile() }, 'Import') : null,
      );
      body.append(ta, row);
    }
    pane.replaceChildren(seg, body);
  }

  private exportDims(size: string): [number, number] {
    const { w, h: hh } = this.sourceSize;
    const long = size === '1x' ? Math.max(w, hh) : size === '2K' ? 2048 : size === '4K' ? 3840 : 7680;
    const cap = Math.min(long, this.tx.maxSize);
    const s = cap / Math.max(w, hh);
    return [Math.round(w * s), Math.round(hh * s)];
  }

  private exportText(k: ExportKind): { body: string; note: string } {
    const json = serializePreset(this.preset);
    if (k === 'json') return { body: json, note: `${this.preset.layers.length} layers` };
    if (k === 'css') {
      // CSS keeps to what CSS can do on any layout: the tone filter and a small tiling grain.
      // Collage pieces (lace, strips, rules) need the element's own size, so they stay in the canvas and live modes.
      const out = toCSS(this.preset, { size: 600 });
      const cls = out.className;
      const note = '';
      const usage = `\n\n<!-- usage -->\n<div class="${cls}"><!-- your UI --></div>`;
      return { body: `${out.svg}\n\n<style>\n${out.css}\n</style>${usage}`, note };
    }
    // library looks go by name; edited looks ship their JSON once in a script tag
    const lib = PRESETS.find((p) => serializePreset(p) === json);
    const slug = slugOf(this.preset.name) || 'look';
    const anim = isAnimated(this.preset) ? ' animate' : '';
    const head = `<script type="module">\n  import 'texturize/element';\n</script>\n\n`;
    const body = lib
      ? `${head}<texture-surface preset="${slugOf(lib.name)}" mode="backdrop"${anim}>\n  <!-- your UI -->\n</texture-surface>`
      : `${head}<script type="application/json" id="${slug}">\n${serializePreset(this.preset, 0)}\n</script>\n\n<texture-surface preset="#${slug}" mode="backdrop"${anim}>\n  <!-- your UI -->\n</texture-surface>\n\n<!-- or save the JSON as ${slug}.json and use preset="./${slug}.json" -->`;
    return { body, note: lib ? 'Library look by name' : 'Edited look' };
  }

  private async exportPNG(note: HTMLElement, setProg: (p: number | null) => void) {
    if (!this.source || this.busy) return;
    this.busy = true;
    const [w, hh] = this.exportDims(this.pngSize);
    setProg(0.2);
    await new Promise((r) => setTimeout(r, 30));
    try {
      await this.tx.loadTextures(this.preset);
      const t0 = performance.now();
      const px = this.tx.renderPixels(this.preset, { width: w, height: hh, frame: this.frame, subject: this.subject });
      const ms = performance.now() - t0;
      setProg(0.6);
      const cv = h('canvas', { width: w, height: hh });
      cv.getContext('2d')!.putImageData(new ImageData(px.data, px.width, px.height), 0, 0);
      const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'));
      if (!blob) throw new Error('Could not encode PNG');
      download(blob, `${slugOf(this.preset.name)}-${w}x${hh}.png`);
      note.textContent = `${w} × ${hh} · rendered in ${Math.round(ms)} ms · ${(blob.size / 1e6).toFixed(1)} MB`;
    } catch (e) {
      note.textContent = String((e as Error).message ?? e);
    } finally {
      this.tx.trim();
      setProg(null);
      this.busy = false;
      this.dirty = true;
    }
  }

  private async exportVideo(note: HTMLElement, setProg: (p: number | null) => void) {
    if (!this.source || this.busy) return;
    this.busy = true;
    const loop = this.preset.loop ?? { fps: 12, frames: 24 };
    const long = Math.min(1920, Math.max(this.sourceSize.w, this.sourceSize.h));
    const s = long / Math.max(this.sourceSize.w, this.sourceSize.h);
    try {
      await this.tx.loadTextures(this.preset);
      const blob = await exportLoop(this.tx, this.preset, {
        format: this.videoFormat, width: Math.round(this.sourceSize.w * s), height: Math.round(this.sourceSize.h * s),
        fps: loop.fps, frames: loop.frames, repeats: 4, onProgress: (p) => setProg(p), subject: this.subject,
      });
      download(blob, `${slugOf(this.preset.name)}.${this.videoFormat}`);
      note.textContent = `${(blob.size / 1e6).toFixed(1)} MB`;
    } catch (e) {
      note.textContent = String((e as Error).message ?? e);
    } finally {
      this.tx.trim();
      setProg(null);
      this.busy = false;
      this.dirty = true;
    }
  }

  // ---------------------------------------------------------------- import

  private pick(accept: string): Promise<File | null> {
    return new Promise((res) => {
      const i = h('input', { type: 'file', accept });
      i.addEventListener('change', () => res(i.files?.[0] ?? null));
      i.click();
    });
  }

  async openImage() {
    const f = await this.pick('image/*,.json,application/json');
    if (f) await this.importFile(f);
  }

  private async importPresetFile() {
    const f = await this.pick('.json,application/json');
    if (f) await this.importFile(f);
  }

  private async importFile(f: File, asTexture = false) {
    if (f.type === 'application/json' || f.name.endsWith('.json')) {
      this.importPresetText(await f.text());
      return;
    }
    if (!f.type.startsWith('image/')) { toast('Unsupported file'); return; }
    const bmp = await createImageBitmap(f, { colorSpaceConversion: 'none' });
    if (asTexture) { this.addUserTexture(f.name, bmp); return; }
    this.setSource(bmp, f.name);
  }

  private importPresetText(text: string) {
    try {
      const p = parsePreset(text);
      this.pushUndo();
      this.preset = p;
      this.presetIndex = PRESETS.findIndex((x) => x.name === p.name);
      this.selected = -1;
      this.changed(true);
      this.buildLibrary();
      this.setTab('layers');
      toast(`Imported ${p.name}`);
    } catch (e) {
      toast(String((e as Error).message));
    }
  }

  private addUserTexture(name: string, bmp: ImageBitmap): string {
    const key = `user/${slugOf(name.replace(/\.[^.]+$/, '')) || 'texture'}-${this.userTex.length + 1}`;
    this.tx.registerTexture(key, bmp);
    this.thumbTx.registerTexture(key, bmp);
    const c = h('canvas', { width: 76, height: 76 });
    c.getContext('2d')!.drawImage(bmp, 0, 0, 76, 76);
    this.userTex.push({ key, url: c.toDataURL() });
    return key;
  }

  private async importTexture(): Promise<string | null> {
    const f = await this.pick('image/*');
    if (!f) return null;
    const bmp = await createImageBitmap(f, { colorSpaceConversion: 'none' });
    return this.addUserTexture(f.name, bmp);
  }

  private bindDrop() {
    const drop = this.stage.querySelector('.drop')!;
    let depth = 0;
    addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; drop.classList.add('on'); } });
    addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) drop.classList.remove('on'); });
    addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
    addEventListener('drop', async (e) => {
      depth = 0; drop.classList.remove('on');
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      e.preventDefault();
      // dropping onto a texture slot imports as a texture
      const asTex = !!(e.target as HTMLElement).closest?.('.texs');
      await this.importFile(f, asTex);
      if (asTex) { toast('Texture added'); this.buildLayers(); }
    });
    addEventListener('paste', async (e) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      if (item) { const f = item.getAsFile(); if (f) await this.importFile(f); return; }
      const text = e.clipboardData?.getData('text');
      if (text && text.trim().startsWith('{')) this.importPresetText(text);
    });
  }

  // ---------------------------------------------------------------- source

  async loadSample(i: number) {
    const s = this.samples[i];
    if (!s) return;
    this.sampleIndex = i;
    try {
      const img = new Image();
      img.src = s.url;
      await img.decode();
      this.setSource(img, s.name, s.url);
    } catch {
      toast('Could not load sample');
    }
  }

  setSource(src: HTMLImageElement | HTMLCanvasElement | ImageBitmap, name: string, url = '') {
    this.source = src;
    this.sourceName = name;
    this.sourceUrl = url;
    const w = (src as HTMLImageElement).naturalWidth || src.width;
    const hh = (src as HTMLImageElement).naturalHeight || src.height;
    this.sourceSize = { w, h: hh };
    this.tx.setSource(src);
    // find the face once per image so collage pieces land on the person
    this.subject = undefined;
    this.subjectDone = false;
    const tok = ++this.subjectTok;
    const baked = BAKED[url];
    if (baked) { this.subject = baked; this.subjectDone = true; }
    else void detectSubject(src, { wasmBase: '/mediapipe', modelBase: '/models' }).then((sub) => {
      if (tok !== this.subjectTok) return;
      this.subject = sub;
      this.subjectDone = true;
      this.dirty = true;
      this.thumbsDirty = true;
    });
    this.intro = true;
    this.subjectAt = performance.now();
    this.blankSheet();
    this.fileEl.textContent = `${name} · ${w}×${hh}`;
    this.layout();
    this.buildLibrary();
    this.dirty = true;
  }

  // ----------------------------------------------------------------- stage

  private layout() {
    const r = this.stage.getBoundingClientRect();
    const pad = r.width < 760 ? 14 : 28;
    const aw = Math.max(50, r.width - pad * 2), ah = Math.max(50, Math.min(r.height - pad * 2, innerHeight * 0.92));
    const s = Math.min(aw / this.sourceSize.w, ah / this.sourceSize.h);
    const w = Math.round(this.sourceSize.w * s), hh = Math.round(this.sourceSize.h * s);
    this.frameEl.style.width = `${w}px`;
    this.frameEl.style.height = `${hh}px`;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.beforeCv.width = Math.round(w * dpr);
    this.beforeCv.height = Math.round(hh * dpr);
    if (this.source) {
      const ctx = this.beforeCv.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.source as CanvasImageSource, 0, 0, this.beforeCv.width, this.beforeCv.height);
    }
    this.applySplit();
  }

  private bindCompare() {
    const knob = this.splitEl.querySelector<HTMLElement>('.knob')!;
    let drag = false;
    const at = (e: PointerEvent) => {
      const r = this.frameEl.getBoundingClientRect();
      this.split = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      this.compare = true;
      this.applySplit();
    };
    this.frameEl.addEventListener('pointerdown', (e) => { this.stopSweep(); drag = true; this.dragging = true; this.frameEl.setPointerCapture(e.pointerId); at(e); });
    this.frameEl.addEventListener('pointermove', (e) => { if (drag) at(e); });
    this.frameEl.addEventListener('pointerup', () => { drag = false; this.dragging = false; this.applySplit(); });
    this.frameEl.addEventListener('pointercancel', () => { drag = false; this.dragging = false; this.applySplit(); });
    knob.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        this.split = Math.min(1, Math.max(0, this.split + (e.key === 'ArrowLeft' ? -0.05 : 0.05)));
        this.applySplit();
        e.preventDefault();
        e.stopPropagation();
      }
    });
  }

  private stopSweep() {
    for (const a of this.pullAnims) a.finish();
  }

  private pullAnims: Animation[] = [];

  // hide the print and show a blank sheet until the next pull
  private blankSheet() {
    for (const a of this.pullAnims) a.cancel();
    this.pullAnims = [];
    this.frameEl.classList.add('pulling', 'blank');
    this.frameEl.style.background = sheetColor(this.preset);
  }

  // The opening: the print is pulled onto a blank sheet the way a press lays it down, first the key plate,
  // then the full print with its accent ink. Web Animations keep running when the main thread is busy
  // and land on the final frame even in a background tab, so the stage can never stall on a blank or the original.
  private pull() {
    const cw = this.frameEl.clientWidth, ch = this.frameEl.clientHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const size = { width: Math.round(cw * dpr), height: Math.round(ch * dpr), subject: this.subject };
    this.blankSheet();
    this.frameEl.classList.remove('blank');
    this.compare = true;
    this.split = 0;
    this.applySplit();
    const first = firstPass(this.preset);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (first && !reduce) {
      this.tx.render(first, size);
      this.passCv.width = this.tx.canvas.width; this.passCv.height = this.tx.canvas.height;
      this.passCv.getContext('2d')!.drawImage(this.tx.canvas as HTMLCanvasElement, 0, 0);
    } else this.passCv.width = 0;
    this.tx.render(this.preset, { ...size, frame: this.frame });
    if (reduce) { this.endPull(); return; }
    this.pulling = true;
    const after = this.frameEl.querySelector<HTMLElement>('.after')!;
    const ease = 'cubic-bezier(0.65, 0, 0.35, 1)';
    // the roller lays the key plate on the way down and the accent ink on the way back up
    const down = { wipe: [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }], roll: [{ transform: 'translateY(-14px)' }, { transform: `translateY(${ch + 14}px)` }] };
    const up = { wipe: [{ clipPath: 'inset(100% 0 0 0)' }, { clipPath: 'inset(0% 0 0 0)' }], roll: [{ transform: `translateY(${ch + 14}px)` }, { transform: 'translateY(-14px)' }] };
    const plates: [HTMLElement, typeof down, number, number][] = first ? [[this.passCv, down, 0, 380], [after, up, 380, 360]] : [[after, down, 0, 460]];
    this.pullAnims = [];
    for (const [el, dir, delay, duration] of plates) {
      this.pullAnims.push(el.animate(dir.wipe, { duration, delay, easing: ease, fill: 'both' }));
      this.pullAnims.push(this.roller.animate(dir.roll, { duration, delay, easing: ease, fill: delay ? 'forwards' : 'both' }));
    }
    void Promise.all(this.pullAnims.map((a) => a.finished)).then(() => this.endPull(), () => {});
  }

  private endPull() {
    for (const a of this.pullAnims) a.cancel();
    this.pullAnims = [];
    this.pulling = false;
    this.frameEl.classList.remove('pulling');
    this.frameEl.style.background = '';
    this.applySplit();
  }

  private applySplit() {
    const s = this.peek ? 1 : this.compare ? this.split : 0;
    const after = this.frameEl.querySelector<HTMLElement>('.after')!;
    after.style.clipPath = `inset(0 0 0 ${s * 100}%)`;
    this.splitEl.style.left = `${s * 100}%`;
    this.splitEl.style.opacity = this.compare && !this.peek ? '1' : '0';
    const [l, r] = this.frameEl.querySelectorAll<HTMLElement>('.tag');
    const live = this.dragging || this.peek;
    l.style.opacity = live && s > 0.12 ? '1' : '0';
    r.style.opacity = live && s < 0.88 ? '1' : '0';
    this.splitEl.querySelector('.knob')!.setAttribute('aria-valuenow', String(Math.round(s * 100)));
  }

  // ----------------------------------------------------------------- loop

  private changed(editing: boolean) {
    this.dirty = true;
    if (editing) {
      this.refreshCurrentThumb();
      if (this.tab === 'export') this.buildExport();
    }
  }

  private tick = () => {
    this.raf = requestAnimationFrame(this.tick);
    if (!this.source || this.busy) return;
    const animated = isAnimated(this.preset) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (animated) {
      const fps = this.preset.loop?.fps ?? 12;
      const f = Math.floor((performance.now() / 1000) * fps) % (this.preset.loop?.frames ?? 24);
      if (f !== this.anim) { this.anim = f; this.dirty = true; }
    }
    // hold the last frame until the preset's scans resolve, so the stage never shows the procedural fallback
    if (this.dirty && !this.tx.hasAllTextures(this.preset)) {
      if (!this.texPending) {
        this.texPending++;
        this.tx.loadTextures(this.preset).finally(() => { this.texPending--; });
      }
    } else if (this.dirty && this.intro) {
      // a new photo waits a moment for its face, so the collage doesn't jump right after the pull
      if (this.subjectDone || performance.now() - this.subjectAt > 1200) {
        this.intro = false;
        this.dirty = false;
        this.frame = animated ? this.anim : 0;
        this.pull();
      }
    } else if (this.dirty) {
      this.dirty = false;
      this.frame = animated ? this.anim : 0;
      const cw = this.frameEl.clientWidth, ch = this.frameEl.clientHeight;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const t0 = performance.now();
      this.tx.render(this.preset, { width: Math.round(cw * dpr), height: Math.round(ch * dpr), frame: this.frame, subject: this.subject });
      this.lastRenderMs = performance.now() - t0;
    }
    if (this.thumbsDirty && !this.intro && !this.pulling) this.renderThumbs();
  };

  // ---------------------------------------------------------------- history

  private pushUndo() {
    this.undo.push(JSON.stringify({ p: this.preset, i: this.presetIndex }));
    if (this.undo.length > 100) this.undo.shift();
    this.redo = [];
  }
  private restore(from: string[], to: string[]) {
    const s = from.pop();
    if (!s) return;
    to.push(JSON.stringify({ p: this.preset, i: this.presetIndex }));
    const { p, i } = JSON.parse(s);
    this.preset = normalizePreset(p);
    this.presetIndex = i;
    this.selected = Math.min(this.selected, this.preset.layers.length - 1);
    this.panes.library.querySelectorAll('.card').forEach((c, j) => c.setAttribute('aria-pressed', String(j === i)));
    this.changed(true);
    if (this.tab === 'layers') this.buildLayers();
  }

  // ---------------------------------------------------------------- keys

  private bindKeys() {
    addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); this.openImage(); return; }
      if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); this.setTab('export'); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); this.exportKind = 'png'; this.setTab('export'); this.panes.export.querySelector<HTMLButtonElement>('.btn.primary')?.click(); return; }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.restore(this.redo, this.undo) : this.restore(this.undo, this.redo); return; }
      if (mod && e.key.toLowerCase() === 'c' && !typing && !window.getSelection()?.toString()) { e.preventDefault(); copy(serializePreset(this.preset)); toast('Preset copied'); return; }
      if (typing || mod || e.altKey && !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const k = e.key;
      if (k >= '1' && k <= '9') { this.pickPreset(Number(k) - 1); return; }
      switch (k) {
        case 'ArrowRight': case 'j': if (t.getAttribute('role') !== 'slider' && (t as HTMLInputElement).type !== 'range') { this.pickPreset((this.presetIndex + 1) % PRESETS.length); e.preventDefault(); } break;
        case 'ArrowLeft': case 'k': if (t.getAttribute('role') !== 'slider' && (t as HTMLInputElement).type !== 'range') { this.pickPreset((this.presetIndex - 1 + PRESETS.length) % PRESETS.length); e.preventDefault(); } break;
        case 'g': this.setTab('library'); break;
        case 'l': this.setTab('layers'); break;
        case 'e': this.setTab('export'); break;
        case 'c': case '\\': this.compare = !this.compare; this.applySplit(); break;
        case ' ': if (!this.peek) { this.peek = true; this.applySplit(); } e.preventDefault(); break;
        case 'r': this.reseed(); break;
        case 'a': this.setTab('layers'); requestAnimationFrame(() => this.panes.layers.querySelector<HTMLElement>('[aria-label="Add layer"]')?.click()); break;
        case '[': case ']': {
          const n = this.preset.layers.length;
          if (!n) break;
          // [ moves up the visual list (later layers), ] moves down
          const cur = this.selected < 0 ? (k === '[' ? -1 : n) : this.selected;
          this.selectLayer(Math.min(n - 1, Math.max(0, cur + (k === '[' ? 1 : -1))));
          break;
        }
        case 'h': if (this.selected >= 0) this.toggleLayer(this.selected); break;
        case 'Backspace': case 'Delete': if (this.selected >= 0) this.deleteLayer(this.selected); break;
        case 'ArrowUp': if (e.altKey && this.selected >= 0) { this.moveLayer(this.selected, this.selected + 1); e.preventDefault(); } break;
        case 'ArrowDown': if (e.altKey && this.selected >= 0) { this.moveLayer(this.selected, this.selected - 1); e.preventDefault(); } break;
        case 'Escape': this.closeMenu(); document.querySelector('.sheet-bg')?.remove(); if (this.selected >= 0) this.selectLayer(-1); break;
        case '?': this.showKeys(); break;
      }
    });
    addEventListener('keyup', (e) => { if (e.key === ' ' && this.peek) { this.peek = false; this.applySplit(); } });
  }

  private showKeys() {
    document.querySelector('.sheet-bg')?.remove();
    const keys: [string, string][] = [
      ['Open image', '⌘O'], ['Export', '⌘E'], ['Download PNG', '⌘S'], ['Copy preset', '⌘C'],
      ['First nine looks', '1 to 9'], ['Next / previous', '← →'], ['Library / Layers / Export', 'G L E'], ['Compare', 'C'],
      ['Hold for original', 'Space'], ['New seed', 'R'], ['Add layer', 'A'], ['Select layer', '[ ]'],
      ['Hide layer', 'H'], ['Move layer', '⌥↑ ⌥↓'], ['Delete layer', '⌫'], ['Undo / redo', '⌘Z ⇧⌘Z'],
    ];
    const bg = h('div', { class: 'sheet-bg', onclick: (e: Event) => { if (e.target === bg) bg.remove(); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Shortcuts' }, h('h2', null, 'Shortcuts'),
        h('div', { class: 'keys' }, keys.map(([a, b]) => h('div', null, a, h('span', { class: 'kbd' }, b))))));
    document.body.append(bg);
  }

  // test hooks
  get debug() {
    return {
      preset: () => this.preset,
      pick: (i: number) => this.pickPreset(i),
      lastRenderMs: () => this.lastRenderMs,
      ready: () => !!this.source && !this.pulling && !this.intro && this.subjectDone && !this.dirty && !this.texPending && this.tx.hasAllTextures(this.preset),
      thumbs: () => this.thumbsReady,
      engine: this.tx,
      subject: () => this.subject,
      sourceUrl: () => this.sourceUrl,
      stageSize: () => ({ w: this.tx.canvas.width, h: this.tx.canvas.height }),
    };
  }
}

// the colour of the stock a preset prints on, for the blank sheet before a pull
function sheetColor(p: Preset): string {
  const on = p.layers.filter((l) => l.enabled);
  const tint = on.find((l) => l.type === 'paper' && typeof l.params.tint === 'string')?.params.tint
    ?? on.find((l) => typeof l.params.paper === 'string')?.params.paper;
  return typeof tint === 'string' ? tint : '#f6f3ec';
}

// the key plate of a preset: the print without its accents (collage pieces, rules, lace, foil), or a riso
// print's first drum. Null when the look is a single pass.
const ACCENTS = new Set(['cutout', 'lines', 'lace', 'foil']);
function firstPass(p: Preset): Preset | null {
  const q = clone(p);
  let changed = false;
  for (const l of q.layers) if (l.enabled && ACCENTS.has(l.type)) { l.enabled = false; changed = true; }
  if (!changed) {
    const r = q.layers.find((l) => l.enabled && l.type === 'riso');
    const inks = r?.params.inks;
    if (r && Array.isArray(inks) && inks.length > 1) { r.params.inks = inks.slice(0, 1); changed = true; }
  }
  return changed ? q : null;
}

function debounce<T extends unknown[]>(fn: (...a: T) => void, ms: number) {
  let t = 0;
  return (...a: T) => { clearTimeout(t); t = window.setTimeout(() => fn(...a), ms); };
}
