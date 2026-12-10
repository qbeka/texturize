import { describe, expect, it } from 'vitest';
import { PRESETS } from './presets.js';
import { LAYERS } from './layers/index.js';
import { createLayer, normalizePreset, parsePreset, serializePreset, PresetError } from './schema.js';
import { mix32 } from './engine.js';

describe('preset schema', () => {
  it('round-trips every library preset through JSON', () => {
    for (const p of PRESETS) {
      const json = serializePreset(p);
      expect(parsePreset(json)).toEqual(p);
      // stable: serialising twice gives identical text
      expect(serializePreset(parsePreset(json))).toBe(json);
    }
  });

  it('round-trips a layer of every type with non-default values', () => {
    for (const type of Object.keys(LAYERS)) {
      const def = LAYERS[type];
      const params: Record<string, unknown> = {};
      for (const s of def.params) {
        if (s.kind === 'number') params[s.key] = s.min + (s.max - s.min) * 0.37;
        if (s.kind === 'select') params[s.key] = s.options[s.options.length - 1];
        if (s.kind === 'bool') params[s.key] = !s.default;
        if (s.kind === 'color') params[s.key] = '#12ab34';
        if (s.kind === 'colors') params[s.key] = Array.from({ length: s.max }, (_, i) => `#0${i}a0b0`);
        if (s.kind === 'texture') params[s.key] = 'paper/paper-kraft';
      }
      const p = normalizePreset({ name: type, seed: 42, layers: [createLayer(type, params, { opacity: 0.5, blend: 'multiply', seed: 9, enabled: false })] });
      expect(parsePreset(serializePreset(p))).toEqual(p);
    }
  });

  it('leaves defaults out of the JSON', () => {
    const p = normalizePreset({ name: 'g', seed: 1, layers: [{ type: 'grain' }] });
    expect(JSON.parse(serializePreset(p)).layers[0]).toEqual({ type: 'grain' });
  });

  it('clamps and repairs bad values', () => {
    const p = normalizePreset({
      name: '', seed: -5.7,
      layers: [{ type: 'halftone', opacity: 3, blend: 'nope', params: { cell: 9999, mode: 'xyz', ink: 'red', paper: '#ABC' } }],
    });
    const l = p.layers[0];
    expect(p.name).toBe('Untitled');
    expect(p.seed).toBe((-6 >>> 0));
    expect(l.opacity).toBe(1);
    expect(l.blend).toBe('normal');
    expect(l.params.cell).toBe(40);
    expect(l.params.mode).toBe('cmyk');
    expect(l.params.ink).toBe('#161514');
    expect(l.params.paper).toBe('#aabbcc');
  });

  it('rejects unknown layers, versions and bad JSON', () => {
    expect(() => normalizePreset({ layers: [{ type: 'sparkles' }] })).toThrow(PresetError);
    expect(() => normalizePreset({ version: 2, layers: [] })).toThrow(PresetError);
    expect(() => parsePreset('{nope')).toThrow(PresetError);
    expect(() => normalizePreset({ name: 'x' })).toThrow(PresetError);
  });

  it('keeps colour lists within their bounds', () => {
    const p = normalizePreset({ layers: [{ type: 'riso', params: { inks: ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000'] } }] });
    expect((p.layers[0].params.inks as string[]).length).toBe(3);
  });

  it('seeds hash deterministically', () => {
    expect(mix32(1, 2, 3)).toBe(mix32(1, 2, 3));
    expect(mix32(1, 2, 3)).not.toBe(mix32(1, 2, 4));
  });
});
