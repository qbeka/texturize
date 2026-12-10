import type { LayerDef } from '../types.js';

export const dither: LayerDef = {
  type: 'dither',
  label: 'Dither',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'select', key: 'mode', label: 'Pattern', options: ['blue', 'bayer'], default: 'blue', main: true },
    { kind: 'number', key: 'pixel', label: 'Pixel', min: 0.5, max: 10, step: 0.1, default: 1.6, main: true },
    { kind: 'number', key: 'levels', label: 'Levels', min: 2, max: 8, step: 1, default: 2, main: true },
    { kind: 'select', key: 'palette', label: 'Color', options: ['ink', 'source'], default: 'ink', main: true },
    { kind: 'number', key: 'gamma', label: 'Gamma', min: 0.4, max: 2.2, step: 0.01, default: 1 },
    { kind: 'color', key: 'ink', label: 'Ink', default: '#141313' },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f2eee6' },
  ],
  glsl: /* glsl */ `
float bayer8(ivec2 c) {
  int x = c.x & 7, y = c.y & 7, v = 0;
  for (int b = 0; b < 3; b++) {
    int xb = (x >> b) & 1, yb = (y >> b) & 1;
    v |= ((xb ^ yb) << (2 * (2 - b) + 1)) | (yb << (2 * (2 - b)));
  }
  return (float(v) + 0.5) / 64.0;
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  float cell = max(floor(u_pixel * uUnit + 0.5), 1.0); // whole device px, no aliasing
  vec2 ci = floor(p / cell);
  vec3 c = prevLod((ci + 0.5) * cell, log2(cell));
  float t = u_mode == MODE_BAYER ? bayer8(ivec2(ci)) : blueAt(ci, 1.0);
  float lv = max(u_levels - 1.0, 1.0);
  if (u_palette == PALETTE_SOURCE) {
    vec3 v = pow(c, vec3(u_gamma)) * lv;
    return vec4(floor(v + t) / lv, 1.0);
  }
  float l = pow(luma(c), u_gamma) * lv;
  float lev = clamp(floor(l + t), 0.0, lv) / lv;
  return vec4(mixOk(u_ink, u_paper, lev), 1.0);
}
`,
};
