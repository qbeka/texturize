import type { LayerDef } from '../types';
import { halftone } from './halftone';
import { riso } from './riso';
import { xerox } from './xerox';
import { screenprint } from './screenprint';
import { grain } from './grain';
import { dither } from './dither';
import { paper } from './paper';
import { lace } from './lace';
import { fabric } from './fabric';
import { duotone } from './duotone';
import { cutout } from './cutout';
import { lines } from './lines';
import { emboss } from './emboss';
import { letterpress } from './letterpress';
import { foil } from './foil';
import { dust } from './dust';
import { texture } from './texture';

export const LAYERS: Record<string, LayerDef> = Object.fromEntries(
  [duotone, halftone, riso, screenprint, xerox, dither, cutout, lace, fabric, paper, emboss, letterpress, foil, lines, grain, dust, texture].map((d) => [d.type, d]),
);
export const LAYER_ORDER = Object.keys(LAYERS);
