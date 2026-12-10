import type { LayerDef } from '../types.js';

export const lace: LayerDef = {
  type: 'lace',
  label: 'Lace',
  blend: 'normal',
  plate: true,
  params: [
    { kind: 'texture', key: 'texture', label: 'Lace', default: 'procedural', category: 'lace', main: true },
    { kind: 'select', key: 'mode', label: 'Mode', options: ['ink', 'mask', 'invert', 'knockout'], default: 'ink', main: true },
    { kind: 'select', key: 'region', label: 'Region', options: ['full', 'top', 'bottom', 'left', 'right', 'band', 'oval', 'corner'], default: 'full', main: true },
    { kind: 'number', key: 'coverage', label: 'Coverage', min: 0, max: 1, step: 0.01, default: 0.45, main: true },
    { kind: 'color', key: 'color', label: 'Color', default: '#f7f3ea' },
    { kind: 'number', key: 'scale', label: 'Scale', min: 0.2, max: 4, step: 0.05, default: 1 },
    { kind: 'number', key: 'rotate', label: 'Rotate', min: 0, max: 180, step: 1, default: 0 },
    { kind: 'number', key: 'threshold', label: 'Threshold', min: 0, max: 1, step: 0.01, default: 0.5 },
    { kind: 'bool', key: 'flipTex', label: 'Flip texture', default: false },
    { kind: 'number', key: 'feather', label: 'Feather', min: 0, max: 1, step: 0.01, default: 0.25 },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f4efe4' },
    { kind: 'bool', key: 'tile', label: 'Tile', default: false },
    { kind: 'bool', key: 'avoidFace', label: 'Keep off face', default: false },
  ],
  glsl: /* glsl */ `
float region(vec2 q) {
  vec2 ur = unitRes();
  vec2 uv = q / ur;
  float c = u_coverage, f = max(u_feather * 0.35, 0.001);
  float edge = (vnoise(q / 18.0, 80.0) - 0.5) * 0.08 * (0.3 + u_feather);
  if (u_region == REGION_FULL) return 1.0;
  if (u_region == REGION_TOP) return 1.0 - smoothstep(c - f, c + f, uv.y + edge);
  if (u_region == REGION_BOTTOM) return smoothstep(1.0 - c - f, 1.0 - c + f, uv.y + edge);
  if (u_region == REGION_LEFT) return 1.0 - smoothstep(c - f, c + f, uv.x + edge);
  if (u_region == REGION_RIGHT) return smoothstep(1.0 - c - f, 1.0 - c + f, uv.x + edge);
  if (u_region == REGION_BAND) return 1.0 - smoothstep(c * 0.5 - f, c * 0.5 + f, abs(uv.y - 0.5) + edge);
  if (u_region == REGION_CORNER) {
    float d = length((q - vec2(ur.x, 0.0)) / max(ur.x, ur.y));
    return 1.0 - smoothstep(c - f, c + f, d + edge);
  }
  vec2 o = (uv - 0.5) * vec2(ur.x / ur.y, 1.0);
  return smoothstep(c * 0.5 - f, c * 0.5 + f, length(o) + edge);
}
// bounding box of the region in units: xy min, zw max
vec4 regionBox(vec2 ur) {
  float c = u_coverage;
  if (u_region == REGION_TOP) return vec4(0.0, 0.0, ur.x, ur.y * c);
  if (u_region == REGION_BOTTOM) return vec4(0.0, ur.y * (1.0 - c), ur.x, ur.y);
  if (u_region == REGION_LEFT) return vec4(0.0, 0.0, ur.x * c, ur.y);
  if (u_region == REGION_RIGHT) return vec4(ur.x * (1.0 - c), 0.0, ur.x, ur.y);
  if (u_region == REGION_BAND) return vec4(0.0, ur.y * (0.5 - c * 0.5), ur.x, ur.y * (0.5 + c * 0.5));
  if (u_region == REGION_CORNER) { float r = c * max(ur.x, ur.y); return vec4(ur.x - r, 0.0, ur.x, r); }
  return vec4(0.0, 0.0, ur.x, ur.y);
}
// one placed instance of a scan (lace fragments are not seamless, so no tiling):
// cover-fit over the region box, scaled and rotated about its centre, soft at the scan's edge
float scanMask(vec2 q, vec2 ur) {
  vec4 b = regionBox(ur);
  vec2 ctr = (b.xy + b.zw) * 0.5, sz = max(b.zw - b.xy, vec2(1.0));
  float side = max(sz.x / uTexAspect, sz.y) * 1.08 * u_scale; // texture height in units
  vec2 l = rot(radians(u_rotate)) * (q - ctr);
  vec2 uv = l / vec2(side * uTexAspect, side) + 0.5;
  if (u_tile) uv = fract(uv);
  vec2 e = smoothstep(vec2(0.0), vec2(0.035), uv) * smoothstep(vec2(1.0), vec2(0.965), uv);
  float l0 = luma(texture(uTex, uv).rgb);
  l0 = u_flipTex ? 1.0 - l0 : l0;
  float w = 0.12;
  return smoothstep(u_threshold - w, u_threshold + w, l0) * e.x * e.y;
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec2 ur = unitRes();
  vec2 qr = rot(radians(u_rotate)) * (q - ur * 0.5) + ur * 0.5;
  float m;
  if (uTexOn > 0.5) {
    m = scanMask(q, ur);
  } else {
    m = laceProcedural(qr, u_scale, 1.0);
  }
  float r = region(q);
  if (u_avoidFace) r *= (1.0 - faceMask(q, 1.0, 0.25)) * (1.0 - textMask(q, 14.0));
  float a = m * r;
  if (u_mode == MODE_MASK) {
    // image shows only through the threads inside the region
    return vec4(u_paper, (1.0 - m) * r);
  }
  // invert the tone, keep the hue, so a sepia print doesn't turn teal
  if (u_mode == MODE_INVERT) return vec4(setLum(base, 1.0 - luma(base)), a);
  if (u_mode == MODE_KNOCKOUT) return vec4(u_paper, a);
  // printed lace: a little ink texture so threads read as ink, not vector
  float dens = 0.86 + 0.14 * vnoise(q * 0.6, 81.0);
  return vec4(u_color, a * dens);
}
`,
};
