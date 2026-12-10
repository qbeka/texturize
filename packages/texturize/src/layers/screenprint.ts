import type { LayerDef } from '../types.js';

export const screenprint: LayerDef = {
  type: 'screenprint',
  label: 'Screenprint',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'colors', key: 'inks', label: 'Inks', default: ['#e8412c', '#1d1c1a'], min: 1, max: 4, main: true },
    { kind: 'number', key: 'simplify', label: 'Simplify', min: 0, max: 1, step: 0.01, default: 0.45, main: true },
    { kind: 'number', key: 'misreg', label: 'Misregister', min: 0, max: 8, step: 0.1, default: 1.8, main: true },
    { kind: 'number', key: 'edge', label: 'Edge', min: 0, max: 1, step: 0.01, default: 0.45, main: true },
    { kind: 'number', key: 'mesh', label: 'Mesh', min: 0, max: 1, step: 0.01, default: 0.35 },
    { kind: 'number', key: 'spread', label: 'Spread', min: -0.3, max: 0.3, step: 0.01, default: 0 },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f1ece1' },
    { kind: 'select', key: 'screen', label: 'Plates', options: ['solid', 'halftone'], default: 'solid' },
    { kind: 'number', key: 'cell', label: 'Dot size', min: 3, max: 30, step: 0.5, default: 10 },
  ],
  glsl: /* glsl */ `
vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec3 col = u_paper;
  int n = u_inks_n;
  float lod = log2(max(u_simplify * 9.0 * uUnit, 1.0));
  for (int i = 0; i < 4; i++) {
    if (i >= n) break;
    float fi = float(i);
    vec2 off = (hash2(vec2(fi, 7.0), 70.0) - 0.5) * 2.0 * u_misreg * uUnit;
    vec2 pi = p + off;
    float d = 1.0 - luma(prevLod(pi, lod));
    // ink i prints where darkness exceeds its band threshold (lightest ink first)
    float thr = (fi + 1.0) / (float(n) + 1.0) - u_spread;
    vec2 qi = pi / uUnit;
    float rough = (vnoise(qi * 0.45, 71.0 + fi) - 0.5) * 0.7 + (vnoise(qi * 1.7, 72.0 + fi) - 0.5) * 0.3;
    float v = d - thr + rough * u_edge * 0.09;
    if (u_screen == SCREEN_HALFTONE) {
      // coarse hand-cut halftone per plate (each at its own angle), solid where the tone saturates
      float tone = clamp((d - thr) / 0.34 + 0.5, 0.0, 1.0);
      float ang = radians(15.0 + fi * 30.0);
      float st = spotEq(rot(ang) * qi / u_cell);
      v = (tone - st + rough * u_edge * 0.05) * step(0.015, tone) - (1.0 - step(0.015, tone));
    }
    float w = max(fwidth(v), 0.004);
    float cov = smoothstep(-w, w, v);
    // ink film: mesh texture, flood unevenness, pinholes
    vec2 m = rot(radians(22.0)) * qi * TAU / 2.6;
    float mesh = 0.5 + 0.5 * sin(m.x) * sin(m.y);
    float flood = vnoise(vec2(qi.x / 220.0, qi.y / 60.0), 73.0 + fi);
    float dens = 0.96 - u_mesh * 0.16 * mesh - 0.08 * flood;
    float pin = specks(qi, 14.0, 0.18, vec2(0.4, 1.0), 74.0 + fi);
    cov *= dens * (1.0 - pin);
    // screen inks are near-opaque but darker overprints build up
    vec3 ink = u_inks[i];
    col = mix(col, mix(ink, col * ink, 0.6), cov);
  }
  return vec4(col, 1.0);
}
`,
};
