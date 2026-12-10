import type { LayerDef } from '../types.js';

export const cutout: LayerDef = {
  type: 'cutout',
  label: 'Cutout',
  blend: 'normal',
  params: [
    { kind: 'select', key: 'shape', label: 'Shape', options: ['torn', 'rect', 'ellipse', 'strip'], default: 'torn', main: true },
    { kind: 'select', key: 'effect', label: 'Effect', options: ['invert', 'knockout', 'tint', 'offset'], default: 'invert', main: true },
    { kind: 'number', key: 'x', label: 'X', min: 0, max: 1, step: 0.005, default: 0.5, main: true },
    { kind: 'number', key: 'y', label: 'Y', min: 0, max: 1, step: 0.005, default: 0.42, main: true },
    { kind: 'number', key: 'w', label: 'Width', min: 0.02, max: 1.4, step: 0.005, default: 0.62 },
    { kind: 'number', key: 'h', label: 'Height', min: 0.02, max: 1.4, step: 0.005, default: 0.16 },
    { kind: 'number', key: 'rotate', label: 'Rotate', min: -45, max: 45, step: 0.5, default: -3 },
    { kind: 'number', key: 'edge', label: 'Edge', min: 0, max: 1, step: 0.01, default: 0.5 },
    { kind: 'number', key: 'shadow', label: 'Shadow', min: 0, max: 1, step: 0.01, default: 0.35 },
    { kind: 'color', key: 'color', label: 'Color', default: '#e3342f' },
    { kind: 'select', key: 'anchor', label: 'Anchor', options: ['none', 'eyes', 'face', 'subject'], default: 'none' },
  ],
  glsl: /* glsl */ `
float shapeSd(vec2 q, vec2 c, vec2 hs, float ang) {
  vec2 l = rot(-radians(ang)) * (q - c);
  if (u_shape == SHAPE_ELLIPSE) {
    float k = length(l / hs);
    return (k - 1.0) * min(hs.x, hs.y);
  }
  float d = sdBox(l, hs);
  if (u_shape == SHAPE_TORN || u_shape == SHAPE_STRIP) {
    // torn paper: multi-scale jagged displacement along the edge
    float t = (l.x + l.y) ;
    float j = (fbm(vec2(t / 26.0, d / 40.0), 90.0) - 0.5) * 22.0 + (vnoise(vec2(t / 2.5, 0.0), 91.0) - 0.5) * 4.0;
    d += j * u_edge * (u_shape == SHAPE_STRIP ? 0.6 : 1.0);
  } else {
    d += (vnoise(q * 0.8, 92.0) - 0.5) * 0.8 * u_edge;
  }
  return d;
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec2 ur = unitRes();
  vec2 c = vec2(u_x, u_y) * ur;
  vec2 hs = vec2(u_w * ur.x, u_h * ur.y) * 0.5;
  float ang = u_rotate;
  if (u_anchor == ANCHOR_EYES && uFaceOn > 0.5) {
    // the strip runs along the eye line, its height follows the eye distance
    vec2 le = uEyes.xy * ur, re = uEyes.zw * ur;
    vec2 dv = re - le;
    float ed = max(length(dv), 1.0);
    c = (le + re) * 0.5 + vec2(0.0, ed * 0.04);
    ang = degrees(atan(dv.y, dv.x)) + u_rotate * 0.35;
    hs.y = ed * (u_h / 0.075) * 0.36;
  } else if (u_anchor == ANCHOR_EYES && uBand.y > 0.5) {
    // no face: the strip crosses the subject on the clearest band, off any headline
    c = vec2(uFocus.z > 0.5 && uFocus.z < 1.5 ? uFocus.x * ur.x : c.x, uBand.x * ur.y);
  } else if (u_anchor == ANCHOR_FACE && uFaceOn > 0.5) {
    c = faceC() + (vec2(u_x, u_y) - 0.5) * faceHS() * 4.0;
    hs = faceHS() * vec2(u_w, u_h) * 4.0;
  } else if (u_anchor == ANCHOR_SUBJECT && uSubjOn > 0.5) {
    c = (uSubj.xy + vec2(u_x, u_y) * uSubj.zw) * ur;
    hs = vec2(u_w, u_h) * min(uSubj.z * ur.x, uSubj.w * ur.y) * 0.5 * 1.3;
  }
  if (u_shape == SHAPE_STRIP) hs.x = max(hs.x, ur.x * 0.75);
  float d = shapeSd(q, c, hs, ang);
  float aa = aaPx();
  float inside = 1.0 - smoothstep(-aa, aa, d);
  // drop shadow from the lifted paper
  float ds = shapeSd(q - vec2(2.5, 4.0), c, hs, ang);
  float shadow = (1.0 - smoothstep(-2.0, 14.0, ds)) * u_shadow * 0.45;
  vec3 col = base * (1.0 - shadow);
  vec3 piece;
  if (u_effect == EFFECT_INVERT) piece = 1.0 - base;
  else if (u_effect == EFFECT_KNOCKOUT) piece = u_color * (0.94 + 0.06 * fbm3(q / 3.0, 93.0));
  else if (u_effect == EFFECT_TINT) piece = base * u_color;
  else piece = prevAt(p + vec2(hs.x * 0.06, -hs.y * 0.18) * uUnit);
  // torn edges reveal the white paper core
  if (u_shape == SHAPE_TORN || u_shape == SHAPE_STRIP) {
    float rimW = (1.0 + 3.0 * vnoise(q / 6.0, 94.0)) * u_edge;
    float rim = smoothstep(-rimW - aa, -rimW + aa, d) * inside;
    piece = mix(piece, vec3(0.97, 0.96, 0.93) * (0.93 + 0.07 * vnoise(q * 1.5, 95.0)), rim);
  }
  return vec4(mix(col, piece, inside), 1.0);
}
`,
};
