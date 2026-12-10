// Public API: render (Texturizer), texture live UI (texturize), export CSS (toCSS), and presets.
export { Texturizer } from './engine.js';
export type { TexturizerOptions, SourceInput, TextureResolver } from './engine.js';
export { texturize } from './live.js';
export type { LiveOptions, LiveHandle } from './live.js';
export { toCSS } from './css.js';
export type { CSSExport } from './css.js';
export { PRESETS, presetByName } from './presets.js';
export { parsePreset, serializePreset, PresetError } from './schema.js';
export type { Preset, Layer, BlendMode, RenderOptions, Subject } from './types.js';
