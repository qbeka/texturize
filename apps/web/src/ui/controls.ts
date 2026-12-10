import type { ParamSpec, ParamValue } from 'texturize/internal';
import { h, fmt } from './dom';
import { textureAssets, assetUrl } from '../assets';

export type OnChange = (v: ParamValue, commit: boolean) => void;

const LABELS: Record<string, string> = {
  cmyk: 'CMYK', mono: 'Mono', lines: 'Lines', fm: 'FM', grain: 'Grain', dots: 'Dots', blue: 'Blue noise', bayer: 'Bayer',
  ink: 'Ink', source: 'Source', none: 'None', half: 'Half', quarter: 'Quarter', letter: 'Letter', film: 'Film', flat: 'Flat',
  mask: 'Mask', invert: 'Invert', knockout: 'Knockout', full: 'Full', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right',
  band: 'Band', oval: 'Oval', corner: 'Corner', emboss: 'Emboss', print: 'Print', torn: 'Torn', rect: 'Rect', ellipse: 'Ellipse',
  strip: 'Strip', tint: 'Tint', offset: 'Offset', rules: 'Rules', frame: 'Frame', circle: 'Circle', marks: 'Marks',
  underline: 'Underline', scribble: 'Scribble', letterpress: 'Letterpress', deboss: 'Deboss', gold: 'Gold', silver: 'Silver',
  copper: 'Copper', holo: 'Holo', shadows: 'Shadows', highlights: 'Highlights', lace: 'Lace', all: 'All', dark: 'Dark', light: 'Light',
};
export const optLabel = (o: string) => LABELS[o] ?? o;

export interface TextureSlotHost {
  userTextures: () => { key: string; url: string }[];
  importTexture: () => Promise<string | null>;
}

export function control(spec: ParamSpec, value: ParamValue, on: OnChange, host: TextureSlotHost): HTMLElement {
  switch (spec.kind) {
    case 'number': {
      const val = h('span', { class: 'val' }, fmt(value as number, spec.step));
      const input = h('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: String(spec.step), 'aria-label': spec.label });
      input.value = String(value);
      const paint = () => input.style.setProperty('--p', `${((+input.value - spec.min) / (spec.max - spec.min)) * 100}%`);
      paint();
      input.addEventListener('input', () => { paint(); val.textContent = fmt(+input.value, spec.step); on(+input.value, false); });
      input.addEventListener('change', () => on(+input.value, true));
      input.addEventListener('dblclick', () => { input.value = String(spec.default); paint(); val.textContent = fmt(spec.default, spec.step); on(spec.default, true); });
      return h('div', { class: 'ctl' }, h('label', null, spec.label), input, val);
    }
    case 'select': {
      if (spec.options.length <= 4) {
        const seg = h('div', { class: 'seg', role: 'group', 'aria-label': spec.label });
        for (const o of spec.options) {
          const b = h('button', { type: 'button', 'aria-pressed': String(o === value) }, optLabel(o));
          b.addEventListener('click', () => {
            seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
            on(o, true);
          });
          seg.append(b);
        }
        return h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, spec.label), seg);
      }
      const sel = h('select', { class: 'sel', 'aria-label': spec.label }, spec.options.map((o) => h('option', { value: o }, optLabel(o))));
      sel.value = String(value);
      sel.addEventListener('change', () => on(sel.value, true));
      return h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, spec.label), sel);
    }
    case 'bool': {
      const sw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(!!value), 'aria-label': spec.label });
      sw.addEventListener('click', () => { const v = sw.getAttribute('aria-checked') !== 'true'; sw.setAttribute('aria-checked', String(v)); on(v, true); });
      return h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, spec.label), h('div', null, sw));
    }
    case 'color':
      return h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, spec.label), h('div', { class: 'swatches' }, swatch(value as string, (c, commit) => on(c, commit), spec.label)));
    case 'colors': {
      const list = [...(value as string[])];
      const wrap = h('div', { class: 'swatches' });
      const draw = () => {
        wrap.replaceChildren(...([
          ...list.map((c, i) => swatch(c, (nc, commit) => { list[i] = nc; on([...list], commit); }, `${spec.label} ${i + 1}`)),
          list.length < spec.max ? h('button', { type: 'button', class: 'sw-btn', 'aria-label': 'Add color', onclick: () => { list.push(list[list.length - 1] ?? '#000000'); draw(); on([...list], true); } }, '+') : null,
          list.length > spec.min ? h('button', { type: 'button', class: 'sw-btn', 'aria-label': 'Remove color', onclick: () => { list.pop(); draw(); on([...list], true); } }, '−') : null,
        ].filter(Boolean) as HTMLElement[]));
      };
      draw();
      return h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, spec.label), wrap);
    }
    case 'texture': {
      const wrap = h('div', { class: 'texs', role: 'group', 'aria-label': spec.label });
      const opts: { key: string; url?: string; label?: string }[] = [{ key: 'procedural' }];
      const cats = spec.category === 'any' ? undefined : spec.category;
      const lib = textureAssets(cats).concat(spec.category === 'paper' ? textureAssets('card').concat(textureAssets('newsprint')) : []);
      if (spec.category === 'any') opts[0] = { key: 'none', label: 'None' };
      for (const a of lib) opts.push({ key: `${a.category}/${a.slug}`, url: assetUrl(a.thumb) });
      for (const u of host.userTextures()) opts.push(u);
      const draw = (cur: string) => {
        wrap.replaceChildren(
          ...opts.map((o) => h('button', { type: 'button', class: o.key === 'procedural' ? 'tex proc' : 'tex', title: o.key.split('/').pop(), 'aria-label': o.key === 'procedural' ? 'Procedural' : o.key.split('/').pop(), 'aria-pressed': String(o.key === cur), onclick: () => { draw(o.key); on(o.key, true); } },
            o.url ? h('img', { src: o.url, alt: '', loading: 'lazy' }) : o.label ?? '')),
          h('button', { type: 'button', class: 'tex', title: 'Import', 'aria-label': 'Import texture', onclick: async () => {
            const key = await host.importTexture();
            if (key) { opts.push(host.userTextures().find((u) => u.key === key)!); draw(key); on(key, true); }
          } }, '+'),
        );
      };
      draw(String(value));
      return h('div', { class: 'ctl wide' }, h('span', { class: 'lbl' }, spec.label), wrap);
    }
  }
}

function swatch(color: string, on: (c: string, commit: boolean) => void, label: string): HTMLElement {
  const input = h('input', { type: 'color', 'aria-label': label });
  input.value = color;
  const b = h('label', { class: 'sw', style: { background: color } }, input);
  input.addEventListener('input', () => { b.style.background = input.value; on(input.value, false); });
  input.addEventListener('change', () => on(input.value, true));
  return b;
}
