// The performance on top of the artboard: a cursor that does each step, magenta smart guides with
// distance badges, transform boxes, and the menu, dialog and layer cards a step needs. Pure function of
// (step, t): the same frame comes back whether the build is playing or being scrubbed.
import type { PosterLayout } from 'texturize/poster';

export interface Rect { x: number; y: number; w: number; h: number }
export interface Scene {
  board: Rect;
  L: PosterLayout;
  brows: [[number, number], [number, number]][];
  /** artboard width in mm */
  mmW: number;
  laceThumb: string;
  photoThumb: string;
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const back = (t: number) => { const c = 1.5; return t <= 0 ? 0 : 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));

const ARROW = '<svg width="20" height="20" viewBox="0 0 20 20"><path d="M3 1.5v15.2l3.9-3.8 2.6 5.9 2.5-1.1-2.6-5.8h5.4z" fill="#111" stroke="#fff" stroke-width="1.1" stroke-linejoin="round"/></svg>';
const BRUSH = '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="5.5" fill="none" stroke="#fff" stroke-width="1"/><circle cx="10" cy="10" r="6.3" fill="none" stroke="rgba(0,0,0,.55)" stroke-width=".8"/></svg>';
const DROPPER = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M10.6 2.1a1.9 1.9 0 0 1 2.7 2.7l-1.4 1.4.7.7-1 1-.7-.7-5.2 5.2H3.6l-.9.9-.9-.9.9-.9v-2.1L7.9 4.2l-.7-.7 1-1 .7.7z" fill="#ddd"/></svg>';

function el(cls: string, html = ''): HTMLElement {
  const e = document.createElement('div');
  e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export class Overlay {
  readonly root: HTMLElement;
  private hs: HTMLElement[] = [];
  private vs: HTMLElement[] = [];
  private badge = el('badge');
  private arrow = el('cursor', ARROW);
  private brush = el('cursor', BRUSH);
  private carry = el('carry');
  private box = el('box');
  private menu = el('card');
  private dialog = el('card');
  private layers = el('card');
  private blend = el('card');
  private menuItems: HTMLElement[] = [];
  private blendItems: HTMLElement[] = [];
  private shown = new Set<HTMLElement>();
  private pin = el('facepin');

  constructor(root: HTMLElement) {
    this.root = root;
    for (let i = 0; i < 4; i++) { this.hs.push(el('gd h')); this.vs.push(el('gd v')); }
    for (let i = 0; i < 8; i++) this.box.append(document.createElement('i'));
    const items: [string, string, boolean?][] = [['All', '⌘A'], ['Deselect', '⌘D', true], ['Inverse', '⇧⌘I'], ['', ''], ['Color Range…', ''], ['Subject', ''], ['Focus Area…', ''], ['', ''], ['Grow', '', true], ['Similar', '', true]];
    for (const [a, k, dim] of items) {
      if (!a) { this.menu.append(document.createElement('hr')); continue; }
      const it = el(`it${dim ? ' dim' : ''}`, `<span>${a}</span><kbd>${k}</kbd>`);
      this.menuItems.push(it);
      this.menu.append(it);
    }
    this.dialog.innerHTML = `<div class="row" style="font-weight:600">Color Range</div><div class="row"><span class="drop on">${DROPPER}</span><span class="drop">${DROPPER}</span><span class="drop">${DROPPER}</span></div><div class="row"><span class="chk"></span><span>Invert</span></div>`;
    for (const name of ['Normal', 'Multiply', 'Screen', 'Overlay', 'Soft Light']) {
      const it = el('it', `<span>${name}</span>`);
      this.blendItems.push(it);
      this.blend.append(it);
    }
    root.append(...this.hs, ...this.vs, this.box, this.pin, this.menu, this.dialog, this.layers, this.blend, this.carry, this.badge, this.arrow, this.brush);
    for (const e of root.children) (e as HTMLElement).style.visibility = 'hidden';
  }

  private show(e: HTMLElement, x: number, y: number, extra = '') {
    e.style.transform = `translate(${x}px, ${y}px)${extra}`;
    e.style.visibility = 'visible';
    this.shown.add(e);
  }
  private hline(i: number, y: number, x0: number, x1: number) { const e = this.hs[i]; e.style.width = `${Math.max(0, x1 - x0)}px`; this.show(e, x0, Math.round(y)); }
  private vline(i: number, x: number, y0: number, y1: number) { const e = this.vs[i]; e.style.height = `${Math.max(0, y1 - y0)}px`; this.show(e, Math.round(x), y0); }
  private say(x: number, y: number, text: string) { this.badge.textContent = text; this.show(this.badge, x, y); }
  private cursor(x: number, y: number, kind: 'arrow' | 'brush' = 'arrow') {
    if (kind === 'brush') this.show(this.brush, x - 10, y - 10);
    else this.show(this.arrow, x - 3, y - 1.5);
  }
  /** A blue transform box with handles, for the face while it is placed by hand. */
  faceBox(r: Rect) { this.frame(r); }

  private frame(r: Rect) {
    this.box.style.width = `${r.w}px`; this.box.style.height = `${r.h}px`;
    const hs = this.box.children;
    const pts = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
    pts.forEach(([a, b], i) => { const h = hs[i] as HTMLElement; h.style.left = `${a * r.w}px`; h.style.top = `${b * r.h}px`; });
    this.show(this.box, r.x, r.y);
  }
  private card(e: HTMLElement, x: number, y: number, scale: number, appear: number) {
    const s = scale * (0.96 + 0.04 * appear);
    e.style.opacity = String(appear);
    this.show(e, x, y, ` scale(${s})`);
  }

  hide() {
    for (const e of this.shown) e.style.visibility = 'hidden';
    this.shown.clear();
  }

  render(step: number, t: number, s: Scene) {
    this.hide();
    const { board: b, L } = s;
    const X = (fx: number) => b.x + fx, Y = (fy: number) => b.y + fy;
    const mm = (px: number) => `${((px / b.w) * s.mmW).toFixed(1).replace('.', ',')} mm`;
    const cs = Math.min(1, b.w / 430);
    const wsRight = this.root.clientWidth;

    switch (step) {
      case 0: case 1: {
        // the photo is dragged in from the right; its edge counts down to the artboard's left edge
        const slide = step === 0 ? 0.72 - 0.3 * ease(t) : 0.42 * (1 - ease(t));
        const ex = X(slide * b.w);
        this.hline(0, b.y, b.x - 6, wsRight);
        this.hline(1, b.y + b.h, b.x - 6, wsRight);
        this.hline(2, Y(L.title.y + L.title.h * 0.55), ex, X(b.w) + 24);
        if (step === 1 && t > 0.92) this.vline(0, b.x, b.y - 30, b.y + b.h + 30);
        const cx = ex + Math.min(70, b.w * 0.18), cy = Y(b.h * 0.72);
        this.cursor(cx, cy);
        this.say(cx - 6 - 76, cy - 44, `⊣ ${mm(slide * b.w)}\n⊥ 0,0 mm`);
        break;
      }
      case 2: {
        // the pen draws each brow, inner end to outer end
        const k = t < 0.5 ? 0 : 1, local = clamp(t < 0.5 ? t / 0.5 : (t - 0.5) / 0.5);
        const [a, c] = s.brows[k];
        this.cursor(X(lerp(a[0], c[0], local)), Y(lerp(a[1], c[1], local)), 'brush');
        break;
      }
      case 3: {
        // the scan is carried in from outside, dropped on the face, then scaled up over it
        const fx = X(L.face.cx), fy = Y(L.face.cy);
        if (t < 0.3) {
          const k = ease(t / 0.3);
          const x = lerp(wsRight + 30, fx, k), y = lerp(fy + b.h * 0.25, fy, k);
          this.carry.style.backgroundImage = `url(${s.laceThumb})`;
          this.show(this.carry, x - 10, y - 10);
          this.cursor(x, y);
        } else {
          const k = ease(seg(t, 0.3, 1));
          const side = Math.max(b.w, b.h) * 1.5 * (0.4 + 0.6 * k);
          const r = { x: fx - side / 2, y: fy - side / 2, w: side, h: side };
          this.frame(r);
          const cx = r.x + r.w, cy = r.y + r.h;
          const px = Math.min(cx, X(b.w) + 40), py = Math.min(cy, Y(b.h) + 30);
          this.cursor(px - 8, py - 8);
          this.say(px - 98, py - 52, `W: ${Math.round(100 + 52 * k)},0 %\nH: ${Math.round(100 + 52 * k)},0 %`);
        }
        break;
      }
      case 4: {
        // colour range: the menu, the eyedropper on a hole, invert; then the layer's fill goes to 0%
        const mx = b.x + 12 * cs, my = b.y + 10;
        if (t < 0.32) {
          const a = clamp(t / 0.06);
          this.card(this.menu, mx, my, cs, a);
          const hl = t > 0.2 ? 3 : t > 0.12 ? 2 : -1;
          this.menuItems.forEach((it, i) => it.classList.toggle('hl', i === hl));
          const iy = my + (8 + 22 * 4 + 9) * cs * (t > 0.2 ? 1 : seg(t, 0.06, 0.2));
          this.cursor(mx + 60 * cs, iy);
        } else if (t < 0.75) {
          const dx = X(b.w * 0.5), dy = Y(b.h * 0.08);
          this.card(this.dialog, dx, dy, cs, clamp((t - 0.32) / 0.05));
          const chk = this.dialog.querySelector('.chk')!;
          chk.classList.toggle('on', t >= 0.5);
          chk.innerHTML = t >= 0.5 ? '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2 2 4-4.4" stroke="#fff" stroke-width="1.6" fill="none"/></svg>' : '';
          // eyedropper on a hole in the lace, then over to the checkbox
          const hx = X(L.face.cx - b.w * 0.08), hy = Y(L.face.cy + b.h * 0.05);
          const cx = dx + 18 * cs, cy = dy + 90 * cs;
          const k = ease(seg(t, 0.42, 0.5));
          this.cursor(lerp(hx, cx, k), lerp(hy, cy, k));
          if (t > 0.6) this.layersCard(s, cs, t >= 0.7 ? 0 : 100, seg(t, 0.6, 0.65), false);
        } else {
          this.layersCard(s, cs, 0, 1, false);
        }
        break;
      }
      case 5: {
        this.layersCard(s, cs, 0, 1, true);
        break;
      }
      case 6: {
        // each lens is dragged out from its centre, with its size in mm and guides through the centre
        const i = t < 0.5 ? 0 : 1, local = clamp(t < 0.5 ? t / 0.5 : (t - 0.5) / 0.5);
        const c = L.circles[i];
        // the same overshoot the poster draws the lens with
        const r = c.r * back(local);
        this.hline(0, Y(c.cy), b.x, b.x + b.w);
        this.vline(0, X(c.cx), b.y, b.y + b.h);
        const px = X(c.cx + r * 0.72), py = Y(c.cy + r * 0.72);
        this.cursor(px, py);
        this.say(px + 14, py + 10, `W: ${mm(r * 2)}\nH: ${mm(r * 2)}`);
        break;
      }
      case 7: {
        // the word on its guide, typed three times
        this.vline(1, X(L.guideX), b.y - 20, b.y + b.h + 20);
        const i = Math.min(2, Math.floor(t * 3)), w = L.words[i], local = clamp(t * 3 - i);
        const y = w.down ? Y(w.y + w.h * local) : Y(w.y + w.h * (1 - local));
        this.cursor(X(L.guideX) + 10, y);
        this.say(X(L.guideX) + 24, y - 30, `⊣ ${mm(L.guideX)}`);
        break;
      }
      case 8: {
        // headline and body in their guide box
        const c = L.copy;
        this.hline(0, Y(c.y), b.x, b.x + b.w);
        this.hline(1, Y(c.y + c.h), b.x, X(L.guideX));
        this.vline(0, X(c.x), b.y + b.h * 0.5, b.y + b.h);
        this.vline(1, X(c.x + c.w), Y(c.y - 30), b.y + b.h);
        const k = clamp(t);
        const lines = c.headline.length + c.body.length;
        const li = Math.min(lines - 1, Math.floor(k * lines));
        const y = li < c.headline.length ? c.y + c.hSize * 0.9 + li * c.hLead : c.y + c.split + c.bSize * 0.9 + (li - c.headline.length) * c.bLead;
        this.cursor(X(c.x + c.w * ((k * lines) % 1)), Y(y) - 4);
        this.say(X(c.x + c.w) + 10, Y(c.y) - 4, `⊣ 0,0 mm\n⊤ ${mm(c.y - L.circles[1].cy - L.circles[1].r)}`);
        break;
      }
      case 9: {
        // one tile dropped and sized by its corner, then duplicated into the grid
        const [t0] = L.tiles;
        if (t < 0.4) {
          const k = 0.45 + 0.55 * (1 - (1 - t / 0.4) ** 3);
          const r = { x: X(t0.x), y: Y(t0.y), w: t0.w * k, h: t0.h * k };
          this.frame(r);
          this.cursor(r.x + r.w, r.y + r.h);
          this.say(r.x + r.w + 14, r.y + r.h - 6, `W: ${mm(r.w)}\nH: ${mm(r.h * 0.975)}`);
        } else {
          const i = Math.min(3, 1 + Math.floor((t - 0.4) / 0.15));
          const tile = L.tiles[i];
          this.frame({ x: X(tile.x), y: Y(tile.y), w: tile.w, h: tile.h });
          this.cursor(X(tile.x + tile.w * 0.55), Y(tile.y + tile.h * 0.55));
          this.hline(0, Y(tile.y), b.x, X(L.guideX));
          this.vline(0, X(tile.x), Y(L.copy.y), b.y + b.h);
        }
        break;
      }
      case 10: {
        // grey paper over the whole artboard, then its blend mode set to overlay
        if (t < 0.45) {
          this.frame({ x: b.x, y: b.y, w: b.w, h: b.h });
          this.vline(0, b.x + b.w, b.y - 10, b.y + b.h + 50);
          this.hline(0, b.y, b.x - 10, wsRight);
          const cx = X(b.w * 0.55), cy = Y(b.h * 0.42);
          this.cursor(cx, cy);
          this.say(X(b.w * 0.07), Y(b.h * 0.52), '⊣ 3,5 mm\n⊥ 3,2 mm');
        } else {
          const bx = b.x + 12 * cs, by = b.y + 10;
          const k = seg(t, 0.45, 0.5);
          this.card(this.blend, bx, by, cs, k);
          const hl = t > 0.75 ? 3 : t > 0.6 ? 2 : 1;
          this.blendItems.forEach((it, i) => it.classList.toggle('hl', i === hl));
          this.cursor(bx + 70 * cs, by + (12 + 22 * hl) * cs);
        }
        break;
      }
      default:
        break;
    }
  }

  /** The finished poster being edited: the selected lens's transform box, its face pin, snapped guides. */
  editing(s: Scene, o: { sel: number; active: boolean; snapX: number[]; snapY: number[]; badge: { x: number; y: number; text: string } | null; pin: [number, number]; showPin: boolean }) {
    this.hide();
    const b = s.board, c = s.L.circles[o.sel];
    if (!c) return;
    this.frame({ x: b.x + c.cx - c.r, y: b.y + c.cy - c.r, w: c.r * 2, h: c.r * 2 });
    if (o.showPin) this.show(this.pin, b.x + o.pin[0], b.y + o.pin[1]);
    o.snapX.forEach((x, i) => this.vline(i, b.x + x, b.y, b.y + b.h));
    o.snapY.forEach((y, i) => this.hline(i, b.y + y, b.x, b.x + b.w));
    if (o.badge) this.say(b.x + o.badge.x, b.y + o.badge.y, o.badge.text);
  }

  private layersCard(s: Scene, cs: number, fill: number, appear: number, dots: boolean) {
    const html = `<div class="row" style="justify-content:space-between"><span class="field">Opacity <b>100%</b></span><span class="field">Fill <b class="${fill === 0 ? 'hot' : ''}">${fill}%</b></span></div>`
      + (dots ? `<div class="lyr sel"><span class="th" style="background:radial-gradient(circle,#9a5a44 28%,transparent 32%) 0 0/5px 5px,#e9d8cc"></span><span>Dots</span><span class="fx">Multiply</span></div>` : '')
      + `<div class="lyr${dots ? '' : ' sel'}"><span class="th" style="background-image:url(${s.laceThumb})"></span><span class="th" style="background:#000 url(${s.laceThumb}) center/cover;filter:grayscale(1) contrast(3)"></span><span>Lace</span><span class="fx">fx</span></div>`
      + `<div class="lyr"><span class="th" style="background-image:url(${s.photoThumb})"></span><span>Photo</span></div>`;
    if (this.layers.innerHTML !== html) this.layers.innerHTML = html;
    const b = s.board;
    this.card(this.layers, b.x + b.w * 0.42, b.y + b.h * 0.62, cs, appear);
  }
}
