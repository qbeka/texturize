import { normalizePreset, PresetError } from './schema';
import type { Preset } from './types';

type Raw = { name: string; seed: number; loop?: { fps: number; frames: number }; layers: { type: string; [k: string]: unknown }[] };

const RAW: Raw[] = [
  {
    name: 'Vogue Collage',
    seed: 7,
    layers: [
      { type: 'duotone', params: { stops: ['#141313', '#77716b', '#f3eee4'], contrast: 1.35, mid: 0.04 } },
      { type: 'halftone', params: { mode: 'mono', cell: 4.2, angle: 45, gain: 0.1, rough: 0.45, contrast: 1.05, paper: '#f3eee4', ink: '#161514' } },
      { type: 'cutout', name: 'Eye strip', params: { shape: 'strip', effect: 'invert', y: 0.315, h: 0.075, rotate: -3.5, edge: 0.55, shadow: 0.4, anchor: 'eyes' } },
      { type: 'cutout', name: 'Red block', seed: 2, params: { shape: 'torn', effect: 'knockout', x: 0.16, y: 0.8, w: 0.22, h: 0.15, rotate: 5, color: '#e0332b', edge: 0.6, shadow: 0.3 } },
      { type: 'lace', params: { texture: 'lace/lace-collar-black', mode: 'ink', region: 'left', coverage: 0.34, color: '#f6f2ea', feather: 0.3, scale: 0.8, avoidFace: true } },
      { type: 'lace', name: 'Lace invert', seed: 3, params: { texture: 'lace/lace-needle-fragment', mode: 'invert', region: 'corner', coverage: 0.3, feather: 0.25, scale: 0.9, rotate: 20, avoidFace: true } },
      { type: 'lines', params: { style: 'rules', color: '#e3242b', width: 2.2, count: 4, angle: -11, wobble: 0.35 } },
      { type: 'lines', name: 'Circle', seed: 4, params: { style: 'circle', color: '#e3242b', width: 2.4, x: 0.56, y: 0.3, size: 0.36, angle: -8, wobble: 0.5, anchor: 'face' } },
      { type: 'paper', params: { texture: 'paper/paper-cold-press', stock: 0.55, tooth: 0.5, fibre: 0.3, fold: 'half', foldDepth: 0.5, crease: 0.1 } },
      { type: 'grain', params: { amount: 0.28, size: 1.1, color: 0.05 } },
      { type: 'dust', params: { amount: 0.25, hairs: 0.2, scratches: 0.0 } },
    ],
  },
  {
    name: 'Riso Pink/Blue',
    seed: 11,
    layers: [
      { type: 'riso', params: { inks: ['#ff48b0', '#0078bf'], misreg: 3, grain: 1.7, starve: 0.45, contrast: 1.05 } },
      { type: 'paper', params: { texture: 'paper/paper-cold-press', stock: 0.4, tooth: 0.55, fibre: 0.3, tint: '#f9f7f2' } },
      { type: 'grain', params: { amount: 0.12, size: 0.9, color: 0 } },
    ],
  },
  {
    name: 'Riso Fluoro',
    seed: 12,
    layers: [
      { type: 'riso', params: { inks: ['#ff48b0', '#ffe800'], separation: 'tone', misreg: 4, grain: 1.7, starve: 0.4, contrast: 1.0 } },
      { type: 'paper', params: { texture: 'paper/paper-cold-press', stock: 0.4, tooth: 0.5, fibre: 0.3, tint: '#f9f7f2' } },
    ],
  },
  {
    name: 'Xerox',
    seed: 21,
    layers: [
      { type: 'xerox', params: { contrast: 3.6, threshold: 0.47, toner: 0.55, bleed: 0.45, streaks: 0.35, grit: 0.6 } },
      { type: 'paper', params: { texture: 'procedural', tooth: 0.3, fibre: 0.25, tint: '#f2f0ea' } },
      { type: 'dust', params: { amount: 0.3, hairs: 0.3, scratches: 0 } },
    ],
  },
  {
    name: 'Newsprint',
    seed: 31,
    layers: [
      { type: 'halftone', params: { mode: 'cmyk', cell: 5.5, gain: 0.1, rough: 0.5, contrast: 0.95, paper: '#e9e6dc', density: 0.86, kStart: 0.45 } },
      { type: 'paper', params: { texture: 'paper/paper-old-yellowed', stock: 0.18, tooth: 0.35, fibre: 0.5, tint: '#ecebe6' } },
      { type: 'grain', params: { amount: 0.15, size: 0.8, color: 0 } },
    ],
  },
  {
    name: 'Pop Dots',
    seed: 41,
    layers: [
      { type: 'halftone', params: { mode: 'cmyk', cell: 11, gain: 0.06, rough: 0.2, contrast: 1.3, angle: 45, paper: '#f7f3ea', flats: 2, kStart: 0.82 } },
      { type: 'lines', params: { style: 'frame', color: '#141414', width: 4, size: 0.18, wobble: 0.1 } },
      { type: 'paper', params: { texture: 'procedural', tooth: 0.4, fibre: 0.3 } },
    ],
  },
  {
    name: 'Lace',
    seed: 51,
    layers: [
      { type: 'duotone', params: { stops: ['#231e1d', '#9b8c82', '#f5efe7'], contrast: 1.2 } },
      { type: 'lace', params: { texture: 'lace/lace-collar-black', mode: 'ink', region: 'top', coverage: 0.42, color: '#f8f4ec', feather: 0.35, scale: 1.1, avoidFace: true } },
      { type: 'lace', name: 'Lace invert', seed: 9, params: { texture: 'lace/lace-needle-fragment', mode: 'invert', region: 'bottom', coverage: 0.3, feather: 0.3, scale: 0.8, avoidFace: true } },
      { type: 'paper', params: { texture: 'procedural', tooth: 0.45, fibre: 0.35 } },
      { type: 'grain', params: { amount: 0.22 } },
    ],
  },
  {
    name: 'Screenprint',
    seed: 71,
    layers: [
      { type: 'screenprint', params: { inks: ['#f2b630', '#e8412c', '#1d1c1a'], simplify: 0.3, misreg: 2.2, edge: 0.5, paper: '#f4ede0', screen: 'halftone', cell: 9, mesh: 0.45 } },
      { type: 'paper', params: { texture: 'paper/paper-cold-press', stock: 0.45, tooth: 0.45, fibre: 0.3, tint: '#f6efe2' } },
    ],
  },
  {
    name: 'Letterpress',
    seed: 81,
    layers: [
      { type: 'letterpress', params: { ink: '#1d2742', plate: 'halftone', depth: 0.7, cell: 7, squeeze: 0.7 } },
      { type: 'paper', params: { texture: 'paper/paper-cold-press', stock: 0.55, tooth: 0.6, fibre: 0.35, tint: '#f7f3ea' } },
    ],
  },
  {
    name: 'Dither',
    seed: 91,
    layers: [
      { type: 'dither', params: { mode: 'blue', pixel: 1.4, levels: 2, ink: '#161514', paper: '#efebe2', gamma: 1.1 } },
    ],
  },
  {
    name: 'Bayer',
    seed: 92,
    layers: [
      { type: 'dither', params: { mode: 'bayer', pixel: 2.2, levels: 2, ink: '#1c1b5e', paper: '#e9e6dc' } },
      { type: 'paper', params: { texture: 'procedural', tooth: 0.25, fibre: 0.2 } },
    ],
  },
  {
    name: 'Film 400',
    seed: 101,
    loop: { fps: 12, frames: 24 },
    layers: [
      { type: 'duotone', opacity: 0.25, params: { stops: ['#1a1714', '#8f7f6c', '#f7eedf'], contrast: 1.0 } },
      { type: 'grain', params: { amount: 0.6, size: 1.3, color: 0.3, animate: true, halation: 0.7 } },
      { type: 'dust', params: { amount: 0.3, hairs: 0.25, scratches: 0.35, tone: 'light', animate: true } },
    ],
  },
  {
    name: 'Cyanotype',
    seed: 111,
    layers: [
      { type: 'duotone', params: { stops: ['#0b2550', '#2f5f9e', '#eef0ea'], contrast: 1.2 } },
      { type: 'fabric', params: { texture: 'fabric/fabric-rough-linen', strength: 0.2, mode: 'print', rotate: 3 } },
      { type: 'paper', params: { texture: 'paper/paper-cold-press', stock: 0.5, tooth: 0.6, fibre: 0.5, tint: '#f3f1ea', coat: 'brush' } },
      { type: 'grain', params: { amount: 0.18 } },
    ],
  },
];

export const PRESETS: Preset[] = RAW.map((r) => normalizePreset({ version: 1, ...r }));

/** Look up a library preset by name or slug ("Riso Pink/Blue", "riso-pink-blue"). Returns a fresh copy. */
export function presetByName(name: string): Preset {
  const k = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const p = PRESETS.find((q) => q.name.toLowerCase().replace(/[^a-z0-9]/g, '') === k);
  if (!p) throw new PresetError(`Unknown preset "${name}". Library: ${PRESETS.map((q) => slugOf(q.name)).join(', ')}`);
  return structuredClone(p);
}

/** True if a library preset has this name or slug. */
export function hasPreset(name: string): boolean {
  const k = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return PRESETS.some((q) => q.name.toLowerCase().replace(/[^a-z0-9]/g, '') === k);
}

export function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
