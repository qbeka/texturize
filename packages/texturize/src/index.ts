// Public API: render (Texturizer), texture live UI (texturize), export CSS (toCSS), and presets.
export { Texturizer } from './engine';
export type { TexturizerOptions, SourceInput, TextureResolver } from './engine';
export { texturize } from './live';
export type { LiveOptions, LiveHandle } from './live';
export { toCSS } from './css';
export type { CSSExport } from './css';
export { PRESETS, presetByName } from './presets';
export { parsePreset, serializePreset, PresetError } from './schema';
export type { Preset, Layer, BlendMode, RenderOptions, Subject } from './types';
