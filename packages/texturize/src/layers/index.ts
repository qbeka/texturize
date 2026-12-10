import type { LayerDef } from '../types.js';
import { halftone } from './halftone.js';
import { riso } from './riso.js';
import { xerox } from './xerox.js';
import { screenprint } from './screenprint.js';
import { grain } from './grain.js';
import { dither } from './dither.js';
import { paper } from './paper.js';
import { lace } from './lace.js';
import { fabric } from './fabric.js';
import { duotone } from './duotone.js';
import { cutout } from './cutout.js';
import { lines } from './lines.js';
import { emboss } from './emboss.js';
import { letterpress } from './letterpress.js';
import { foil } from './foil.js';
import { dust } from './dust.js';
import { texture } from './texture.js';

export const LAYERS: Record<string, LayerDef> = Object.fromEntries(
  [duotone, halftone, riso, screenprint, xerox, dither, cutout, lace, fabric, paper, emboss, letterpress, foil, lines, grain, dust, texture].map((d) => [d.type, d]),
);
export const LAYER_ORDER = Object.keys(LAYERS);
