export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'hard-light'
  | 'darken' | 'lighten' | 'color-burn' | 'color-dodge' | 'linear-burn'
  | 'difference' | 'exclusion' | 'luminosity';

export const BLEND_MODES: BlendMode[] = [
  'normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light',
  'darken', 'lighten', 'color-burn', 'color-dodge', 'linear-burn',
  'difference', 'exclusion', 'luminosity',
];

/** Print-shop names for the blend modes, shown in the app. */
export const BLEND_LABELS: Record<BlendMode, string> = {
  normal: 'Knockout', multiply: 'Overprint', screen: 'Screen', overlay: 'Overlay',
  'soft-light': 'Soft light', 'hard-light': 'Hard light', darken: 'Darken', lighten: 'Lighten',
  'color-burn': 'Color burn', 'color-dodge': 'Color dodge', 'linear-burn': 'Linear burn',
  difference: 'Difference', exclusion: 'Exclusion', luminosity: 'Luminosity',
};

export type ParamValue = number | string | boolean | string[];

export type ParamSpec =
  | { kind: 'number'; key: string; label: string; min: number; max: number; step: number; default: number; main?: boolean }
  | { kind: 'color'; key: string; label: string; default: string; main?: boolean }
  | { kind: 'colors'; key: string; label: string; default: string[]; min: number; max: number; main?: boolean }
  | { kind: 'select'; key: string; label: string; options: string[]; default: string; main?: boolean }
  | { kind: 'bool'; key: string; label: string; default: boolean; main?: boolean }
  | { kind: 'texture'; key: string; label: string; default: string; category: string; main?: boolean };

export interface LayerDef {
  type: string;
  label: string;
  params: ParamSpec[];
  /** GLSL defining `vec4 effect(vec2 p, vec2 q, vec3 base)`. p = device px (top-left), q = units. */
  glsl: string;
  /** Reads blurred versions of the previous result (needs mipmaps). */
  mips?: boolean;
  /** Default blend mode and whether the layer can be animated per frame. */
  blend: BlendMode;
  animatable?: boolean;
  /** Content-independent: renders the same over any image. Used for the live UI plate. */
  plate?: boolean;
}

export interface Layer {
  type: string;
  enabled: boolean;
  opacity: number;
  blend: BlendMode;
  /** Optional per-layer seed salt so two layers of one type differ. */
  seed?: number;
  name?: string;
  params: Record<string, ParamValue>;
}

export interface Preset {
  version: 1;
  name: string;
  seed: number;
  layers: Layer[];
  /** Loop settings for animated export. */
  loop?: { fps: number; frames: number };
}

/** Where the subject is, in source-image uv (0..1, top-left origin). See `texturize/subject`. */
export interface Subject {
  face?: { x: number; y: number; w: number; h: number };
  /** Left and right eye centres. */
  eyes?: [[number, number], [number, number]];
  box?: { x: number; y: number; w: number; h: number };
  /** The busiest non-text spot: where a circle goes when there is no face. */
  focus?: [number, number];
  /** Centre y of the clearest horizontal band through the subject, off any text: where a strip goes when there is no face. */
  band?: number;
  /** Lines of text found in the image. */
  text?: { x: number; y: number; w: number; h: number }[];
}

export interface RenderOptions {
  /** Output size in px. Defaults to the source size. */
  width?: number;
  height?: number;
  /** Frame index for animated layers. */
  frame?: number;
  /** Light direction for foil and relief, -1..1 (a number tilts on x only). */
  tilt?: number | [number, number];
  /** Face and subject position, so collage layers anchor to the photo. */
  subject?: Subject;
  /** Lower bound for device px per unit. Thumbnails use it so texture stays visible when tiny. */
  minUnit?: number;
  /** Final 8-bit dither amplitude in levels (default 1). */
  dither?: number;
}
