import { LAYERS } from './layers/index.js';
import { BLEND_MODES, type BlendMode, type Layer, type ParamSpec, type ParamValue, type Preset } from './types.js';
import { isHex } from './color.js';

export class PresetError extends Error {}

function normValue(spec: ParamSpec, v: unknown): ParamValue {
  switch (spec.kind) {
    case 'number': {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : spec.default;
      return Math.min(spec.max, Math.max(spec.min, n));
    }
    case 'color':
      return isHex(v) ? normHex(v) : spec.default;
    case 'colors': {
      const arr = Array.isArray(v) ? v.filter(isHex).map(normHex) : [];
      const out = arr.length >= spec.min ? arr.slice(0, spec.max) : spec.default.slice();
      return out;
    }
    case 'select':
      return typeof v === 'string' && spec.options.includes(v) ? v : spec.default;
    case 'bool':
      return typeof v === 'boolean' ? v : spec.default;
    case 'texture':
      return typeof v === 'string' && /^[\w\-./]+$/.test(v) ? v : spec.default;
  }
}

function normHex(h: string): string {
  let s = h.trim().toLowerCase().replace('#', '');
  if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  return `#${s}`;
}

export function defaultParams(type: string): Record<string, ParamValue> {
  const def = LAYERS[type];
  if (!def) throw new PresetError(`Unknown layer type "${type}"`);
  return Object.fromEntries(def.params.map((p) => [p.key, normValue(p, undefined)]));
}

export function createLayer(type: string, params: Record<string, unknown> = {}, extra: Partial<Layer> = {}): Layer {
  return normalizeLayer({ type, params, ...extra });
}

export function normalizeLayer(raw: unknown): Layer {
  if (!raw || typeof raw !== 'object') throw new PresetError('Layer must be an object');
  const r = raw as Record<string, unknown>;
  const type = String(r.type ?? '');
  const def = LAYERS[type];
  if (!def) throw new PresetError(`Unknown layer type "${type}"`);
  const rp = (r.params && typeof r.params === 'object' ? r.params : {}) as Record<string, unknown>;
  const params: Record<string, ParamValue> = {};
  for (const spec of def.params) params[spec.key] = normValue(spec, rp[spec.key]);
  const layer: Layer = {
    type,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
    opacity: typeof r.opacity === 'number' && Number.isFinite(r.opacity) ? Math.min(1, Math.max(0, r.opacity)) : 1,
    blend: BLEND_MODES.includes(r.blend as BlendMode) ? (r.blend as BlendMode) : def.blend,
    params,
  };
  if (typeof r.seed === 'number' && Number.isFinite(r.seed)) layer.seed = Math.floor(r.seed) >>> 0;
  if (typeof r.name === 'string' && r.name.trim()) layer.name = r.name.trim().slice(0, 60);
  return layer;
}

export function normalizePreset(raw: unknown): Preset {
  if (!raw || typeof raw !== 'object') throw new PresetError('Preset must be an object');
  const r = raw as Record<string, unknown>;
  if (r.version !== undefined && r.version !== 1) throw new PresetError(`Unsupported preset version ${String(r.version)}`);
  if (!Array.isArray(r.layers)) throw new PresetError('Preset needs a "layers" array');
  if (r.layers.length > 32) throw new PresetError('At most 32 layers');
  const preset: Preset = {
    version: 1,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 60) : 'Untitled',
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.floor(r.seed) >>> 0 : 1,
    layers: r.layers.map(normalizeLayer),
  };
  const loop = r.loop as Record<string, unknown> | undefined;
  if (loop && typeof loop === 'object') {
    const fps = Number(loop.fps), frames = Number(loop.frames);
    if (Number.isFinite(fps) && Number.isFinite(frames)) {
      preset.loop = { fps: Math.min(60, Math.max(1, Math.round(fps))), frames: Math.min(240, Math.max(1, Math.round(frames))) };
    }
  }
  return preset;
}

/** Compact JSON: parameters equal to their default are left out. */
export function serializePreset(p: Preset, space = 2): string {
  const n = normalizePreset(p);
  const out = {
    version: 1,
    name: n.name,
    seed: n.seed,
    ...(n.loop ? { loop: n.loop } : {}),
    layers: n.layers.map((l) => {
      const def = LAYERS[l.type];
      const params: Record<string, ParamValue> = {};
      for (const spec of def.params) {
        const v = l.params[spec.key];
        if (JSON.stringify(v) !== JSON.stringify(normValue(spec, undefined))) params[spec.key] = v;
      }
      return {
        type: l.type,
        ...(l.name ? { name: l.name } : {}),
        ...(l.enabled ? {} : { enabled: false }),
        ...(l.opacity !== 1 ? { opacity: round(l.opacity) } : {}),
        ...(l.blend !== def.blend ? { blend: l.blend } : {}),
        ...(l.seed !== undefined ? { seed: l.seed } : {}),
        ...(Object.keys(params).length ? { params } : {}),
      };
    }),
  };
  return JSON.stringify(out, null, space);
}

export function parsePreset(json: string): Preset {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new PresetError('Not valid JSON');
  }
  return normalizePreset(raw);
}

const round = (v: number) => Math.round(v * 1000) / 1000;
