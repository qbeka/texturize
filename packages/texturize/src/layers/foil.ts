import type { LayerDef } from '../types.js';

export const foil: LayerDef = {
  type: 'foil',
  label: 'Foil',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'select', key: 'metal', label: 'Metal', options: ['gold', 'silver', 'copper', 'holo'], default: 'gold', main: true },
    { kind: 'select', key: 'mask', label: 'Where', options: ['shadows', 'highlights', 'lace', 'all'], default: 'shadows', main: true },
    { kind: 'number', key: 'threshold', label: 'Threshold', min: 0, max: 1, step: 0.01, default: 0.32, main: true },
    { kind: 'number', key: 'rough', label: 'Crinkle', min: 0, max: 1, step: 0.01, default: 0.4, main: true },
    { kind: 'number', key: 'tilt', label: 'Tilt', min: -1, max: 1, step: 0.01, default: 0.15 },
    { kind: 'number', key: 'scale', label: 'Lace scale', min: 0.2, max: 4, step: 0.05, default: 1 },
  ],
  glsl: /* glsl */ `
float foilMask(vec2 p, vec2 q, vec3 base) {
  if (u_mask == MASK_ALL) return 1.0;
  if (u_mask == MASK_LACE) return laceProcedural(q, u_scale, 7.0);
  // mask from the original image, smoothed first so the die has clean shapes, then cut with a 1px edge
  float l = luma(srcLod(p, log2(max(2.2 * uUnit, 1.0))));
  // the die only carries real shapes: small features (an iris, a stray hair) drop out by area
  float lb = luma(srcLod(p, log2(max(14.0 * uUnit, 1.0))));
  l = max(l, mix(l, lb, 0.65));
  float v = u_mask == MASK_SHADOWS ? u_threshold - l : l - (1.0 - u_threshold);
  float w = max(fwidth(v), 1e-4) * 0.75;
  return smoothstep(-w, w, v);
}
// Hot-stamped foil is a mirror on a nearly flat sheet: one broad light band sweeps across it with tilt,
// a few long gentle waves bend the band, and the die leaves a crisp 1px edge. No noise inside the foil.
vec3 tone(float L) {
  vec3 dark, mid, hi;
  if (u_metal == METAL_SILVER) { dark = vec3(0.16, 0.17, 0.19); mid = vec3(0.62, 0.64, 0.67); hi = vec3(0.98, 0.98, 0.99); }
  else if (u_metal == METAL_COPPER) { dark = vec3(0.22, 0.08, 0.04); mid = vec3(0.78, 0.40, 0.24); hi = vec3(1.0, 0.86, 0.74); }
  else { dark = vec3(0.22, 0.13, 0.03); mid = vec3(0.74, 0.54, 0.2); hi = vec3(1.0, 0.88, 0.52); }
  return L < 0.55 ? mix(dark, mid, smoothstep(0.0, 0.55, L)) : mix(mid, hi, smoothstep(0.55, 1.0, L));
}
// Smooth sheet warp: a few long, slow waves (analytic, no noise lattice), so reflections stay glassy.
vec2 sheetSlope(vec2 q) {
  vec2 g = vec2(0.0);
  vec2 k1 = vec2(0.0071, 0.0029), k2 = vec2(-0.0033, 0.0062), k3 = vec2(0.0049, -0.0052), k4 = vec2(0.0121, 0.0088);
  g += k1 * cos(dot(q, k1) * TAU + 1.3) * 1.0;
  g += k2 * cos(dot(q, k2) * TAU + 4.1) * 1.0;
  g += k3 * cos(dot(q, k3) * TAU + 2.2) * 0.8;
  g += k4 * cos(dot(q, k4) * TAU + 5.7) * 0.25;
  return g * TAU * 9.0;
}
// One soft, broad highlight band (the light reflected in the foil) plus a weak second one.
float envL(vec2 r) {
  float band = 0.7 * exp(-pow((r.y - 0.05) / 0.1, 2.0)) + 0.45 * exp(-pow((r.y - 0.05) / 0.3, 2.0));
  float band2 = 0.35 * exp(-pow((r.y + 0.6) / 0.22, 2.0));
  float ambient = 0.05 + 0.12 * smoothstep(-1.2, 1.0, r.y);
  return clamp(ambient + band + band2, 0.0, 1.0);
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  float m = foilMask(p, q, base);
  if (m <= 0.0) return vec4(base, 0.0);
  vec2 ur = unitRes();
  vec2 t2 = uTilt2 + vec2(u_tilt, 0.0);
  vec2 slope = sheetSlope(q) * u_rough * 0.014;
  // the band runs diagonally across the sheet and slides with tilt
  vec2 pos = q / max(ur.x, ur.y) - 0.5;
  vec2 dir = normalize(vec2(0.45, 1.0));
  float ry = dot(pos, dir) * 1.6 + slope.y * 3.0 + slope.x * 1.2 + t2.y * 0.9 + t2.x * 0.6;
  float rx = dot(pos, vec2(dir.y, -dir.x)) + slope.x * 2.0;
  float L = envL(vec2(rx, ry));
  vec3 col;
  if (u_metal == METAL_HOLO) {
    float hue = fract(ry * 0.7 + rx * 0.4);
    vec3 lab = vec3(0.55 + 0.4 * L, 0.12 * cos(hue * TAU), 0.12 * sin(hue * TAU));
    col = clamp(toGam(oklabToLin(lab)), 0.0, 1.0);
  } else col = tone(L);
  // hot foil picks up the paper's tooth a little: very faint, soft, no blocks
  col *= 0.985 + 0.03 * (blueSmooth(p / max(uUnit * 0.9, 1.0), 117.0) - 0.5);
  col += vec3(1.0, 0.9, 0.62) * smoothstep(0.88, 1.0, L) * 0.1;
  // the die edge: a 1px bright lip on the lit side, a faint dark line opposite
  float mx = foilMask(p + vec2(uUnit, 0.0) * 0.9, q + vec2(0.9, 0.0), base);
  float my = foilMask(p + vec2(0.0, uUnit) * 0.9, q + vec2(0.0, 0.9), base);
  float rim = clamp((m - mx) * 0.6 + (m - my) * 0.9, -1.0, 1.0);
  col *= 1.0 + rim * 0.3;
  return vec4(col, m);
}
`,
};
