import type { LayerDef } from '../types.js';

export const xerox: LayerDef = {
  type: 'xerox',
  label: 'Photocopy',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'number', key: 'contrast', label: 'Contrast', min: 1, max: 10, step: 0.1, default: 3.4, main: true },
    { kind: 'number', key: 'threshold', label: 'Exposure', min: 0.15, max: 0.85, step: 0.01, default: 0.48, main: true },
    { kind: 'number', key: 'toner', label: 'Toner', min: 0, max: 1, step: 0.01, default: 0.5, main: true },
    { kind: 'number', key: 'bleed', label: 'Bleed', min: 0, max: 1, step: 0.01, default: 0.4, main: true },
    { kind: 'number', key: 'streaks', label: 'Streaks', min: 0, max: 1, step: 0.01, default: 0.3 },
    { kind: 'number', key: 'grit', label: 'Grit', min: 0, max: 1, step: 0.01, default: 0.55 },
    { kind: 'color', key: 'ink', label: 'Toner colour', default: '#151413' },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f1efe9' },
  ],
  glsl: /* glsl */ `
vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec2 ur = unitRes();
  // toner bleed: blacks spread into whites around edges
  float l0 = luma(prevLod(p, log2(max(0.6 * uUnit, 1.0))));
  float lb = luma(prevLod(p, log2(max(3.5 * uUnit, 1.0))));
  float l = mix(l0, min(l0, lb * 0.92), u_bleed);
  // uneven exposure across the platen and a darker lid edge
  float thr = u_threshold + (fbm3(q / 260.0, 3.0) - 0.5) * 0.16;
  vec2 e = min(q, ur - q);
  float edge = 1.0 - smoothstep(0.0, 70.0, min(e.x, e.y));
  thr += edge * 0.18 * u_toner;
  // grit: toner clumps at the transfer edge
  float grit = (vnoise(q * 1.4, 4.0) - 0.5) * 0.55 + (vnoise(q * 0.7, 5.0) - 0.5) * 0.9 + (vnoise(q * 0.18, 6.0) - 0.5) * 0.5;
  float v = (l - thr + grit * u_grit * 0.16) * u_contrast + 0.5;
  float t = clamp(v, 0.0, 1.0);
  // toner specks in whites, dropouts in blacks
  // toner specks are fused blobs of a few particles: round, soft, 0.6 to 2 units
  float speck = specks(q, 5.0, 0.05 * u_toner, vec2(0.45, 1.3), 7.0);
  float speck2 = specks(q, 23.0, 0.35 * u_toner, vec2(0.8, 2.2), 9.0);
  t = min(t, 1.0 - max(speck, speck2 * 0.95));
  float drop = specks(q, 6.0, 0.08 * u_toner, vec2(0.4, 1.1), 10.0) * 0.7;
  t = max(t, drop * (1.0 - t) * 0.9);
  // drum streaks along the feed direction
  float s1 = smoothstep(0.93, 0.995, vnoise(vec2(q.x * 0.22, q.y * 0.0015), 11.0));
  float s2 = (vnoise(vec2(q.x * 0.03, q.y * 0.002), 12.0) - 0.5) * 0.12;
  t = clamp(t - u_streaks * (s1 * 0.55 + s2), 0.0, 1.0);
  float density = 0.92 + 0.08 * vnoise(q * 0.05, 13.0);
  vec3 ink = mix(u_paper, u_ink, density);
  return vec4(mix(ink, u_paper, t), 1.0);
}
`,
};
