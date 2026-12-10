import type { LayerDef } from '../types.js';

export const duotone: LayerDef = {
  type: 'duotone',
  label: 'Gradient map',
  blend: 'normal',
  params: [
    { kind: 'colors', key: 'stops', label: 'Stops', default: ['#16151d', '#e3342f', '#f6efe3'], min: 2, max: 5, main: true },
    { kind: 'number', key: 'contrast', label: 'Contrast', min: 0.4, max: 3, step: 0.01, default: 1.15, main: true },
    { kind: 'number', key: 'mid', label: 'Midpoint', min: -0.5, max: 0.5, step: 0.01, default: 0, main: true },
  ],
  glsl: /* glsl */ `
vec3 stopLab(int i) { return linToOklab(toLin(u_stops[clamp(i, 0, u_stops_n - 1)])); }
vec4 effect(vec2 p, vec2 q, vec3 base) {
  float l = luma(base);
  l = clamp(l + u_mid * (1.0 - abs(2.0 * l - 1.0)), 0.0, 1.0);
  // smooth contrast curve around 0.5
  float k = u_contrast;
  l = l < 0.5 ? 0.5 * pow(2.0 * l, k) : 1.0 - 0.5 * pow(2.0 * (1.0 - l), k);
  float n = float(u_stops_n - 1);
  float x = clamp(l, 0.0, 0.99999) * n;
  int i = int(floor(x));
  float f = x - float(i);
  vec3 p0 = stopLab(i - 1), p1 = stopLab(i), p2 = stopLab(i + 1), p3 = stopLab(i + 2);
  vec3 lab = 0.5 * (2.0 * p1 + (-p0 + p2) * f + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f * f + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f * f * f);
  return vec4(clamp(toGam(oklabToLin(lab)), 0.0, 1.0), 1.0);
}
`,
};
