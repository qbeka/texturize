import type { LayerDef } from '../types.js';

export const paper: LayerDef = {
  type: 'paper',
  label: 'Paper',
  blend: 'normal',
  plate: true,
  params: [
    { kind: 'texture', key: 'texture', label: 'Stock', default: 'procedural', category: 'paper', main: true },
    { kind: 'number', key: 'tooth', label: 'Tooth', min: 0, max: 1, step: 0.01, default: 0.45, main: true },
    { kind: 'number', key: 'fibre', label: 'Fibre', min: 0, max: 1, step: 0.01, default: 0.35, main: true },
    { kind: 'select', key: 'fold', label: 'Fold', options: ['none', 'half', 'quarter', 'letter'], default: 'none', main: true },
    { kind: 'number', key: 'crease', label: 'Crumple', min: 0, max: 1, step: 0.01, default: 0 },
    { kind: 'number', key: 'foldDepth', label: 'Fold depth', min: 0, max: 1, step: 0.01, default: 0.6 },
    { kind: 'number', key: 'scale', label: 'Scale', min: 0.25, max: 4, step: 0.05, default: 1 },
    { kind: 'number', key: 'stock', label: 'Stock strength', min: 0, max: 1, step: 0.01, default: 0.7 },
    { kind: 'color', key: 'tint', label: 'Tint', default: '#f6f1e7' },
    { kind: 'select', key: 'coat', label: 'Coating', options: ['none', 'brush'], default: 'none' },
  ],
  glsl: /* glsl */ `
float fibres(vec2 q) {
  float f = 0.0;
  for (int i = 0; i < 3; i++) {
    float a = hashF(float(i), 3.0) * PI;
    vec2 r = rot(a) * q;
    f += smoothstep(0.62, 0.95, vnoise(vec2(r.x / 0.7, r.y / 22.0), 4.0 + float(i))) * 0.6;
  }
  return f + (fbm3(q / 2.2, 9.0) - 0.5) * 0.6;
}
float crumple(vec2 q) {
  float h = 0.0, a = 1.0;
  vec2 x = q / 220.0;
  for (int i = 0; i < 4; i++) {
    h += a * (1.0 - abs(vnoise(x, 20.0 + float(i)) * 2.0 - 1.0));
    x = rot(0.7) * x * 2.1 + 3.1; a *= 0.5;
  }
  return h;
}
// returns (shade, crack) for one fold line through point c with direction d
vec2 foldLine(vec2 q, vec2 c, vec2 d, float depth) {
  vec2 n = vec2(-d.y, d.x);
  float s = dot(q - c, n);
  float side = sign(s) * exp(-abs(s) / 300.0) * 0.06;
  // one continuous valley with a soft lit lip; the ink along it wears evenly, never in dashes
  float valley = -0.16 * exp(-(s * s) / 60.0);
  float lip = 0.06 * exp(-((s - 9.0) * (s - 9.0)) / 40.0);
  float crack = 0.12 * exp(-(s * s) / 8.0) * (0.7 + 0.3 * fbm3(vec2(dot(q, d) / 200.0, 0.0), 30.0));
  return vec2((side + valley + lip) * depth, crack * depth);
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec2 ur = unitRes();
  float sc = u_scale;
  vec3 albedo = u_tint;
  float h;
  if (uTexOn > 0.5) {
    vec3 t = texAt(q, 1000.0 * sc);
    vec3 rel = t / max(uTexMean, 0.05);
    albedo = u_tint * mix(vec3(1.0), rel, u_stock);
    h = uTexHOn > 0.5 ? texHAt(q, 1000.0 * sc) : luma(t) / max(uTexMean, 0.05) - 0.5;
    h = h * 0.8 + 0.2 * fbm3(q / (1.3 * sc), 2.0);
  } else {
    h = fbm(q / (1.6 * sc), 2.0);
  }
  float fib = fibres(q / sc);
  albedo *= 1.0 + u_fibre * 0.07 * fib;
  // ink skips the valleys of the tooth where coverage is light
  vec3 ink = 1.0 - base;
  float valley = smoothstep(0.35, 0.75, 1.0 - h);
  vec3 skip = u_tooth * valley * (1.0 - smoothstep(0.2, 0.95, ink)) * 0.85;
  ink *= 1.0 - skip;
  ink *= 1.0 + u_tooth * 0.12 * (h - 0.5);
  float shade = 1.0;
  float crack = 0.0;
  if (u_fold != FOLD_NONE) {
    vec2 r = vec2(0.0);
    if (u_fold == FOLD_HALF || u_fold == FOLD_QUARTER) r += foldLine(q, ur * 0.5, vec2(0.0, 1.0), u_foldDepth);
    if (u_fold == FOLD_QUARTER) r += foldLine(q, ur * 0.5, vec2(1.0, 0.0), u_foldDepth * 0.8);
    if (u_fold == FOLD_LETTER) {
      r += foldLine(q, vec2(0.0, ur.y / 3.0), vec2(1.0, 0.0), u_foldDepth);
      r += foldLine(q, vec2(0.0, ur.y * 2.0 / 3.0), vec2(1.0, 0.0), -u_foldDepth);
    }
    shade += r.x; crack = r.y;
  }
  if (u_crease > 0.0) {
    float e = 1.5;
    float hc = crumple(q), hx = crumple(q + vec2(e, 0.0)), hy = crumple(q + vec2(0.0, e));
    vec3 nrm = normalize(vec3((hc - hx) * 60.0, (hc - hy) * 60.0, 1.0));
    float lit = dot(nrm, normalize(vec3(-0.5, -0.6, 0.65)));
    shade += u_crease * (lit - 0.65) * 0.55;
  }
  ink *= 1.0 - crack * 0.85;
  if (u_coat == COAT_BRUSH) {
    // hand-brushed emulsion (cyanotype, gum print): only the coated area took the image.
    // Strokes run horizontally; bristles leave streaks and a ragged, dry-brush edge.
    // measured on a 1000-unit short side, so the margins are the same share of any output, thumbnails included
    float k = max(min(ur.x, ur.y) / 1000.0, 0.05);
    vec2 qs = q / k, us = ur / k;
    vec2 e = min(qs, us - qs);
    float bristle = fbm3(vec2(qs.x / 90.0, qs.y / 2.2), 140.0);
    float drag = fbm3(vec2(qs.x / 14.0, qs.y / 1.2), 141.0);
    float side = e.x - (40.0 + 26.0 * bristle + 10.0 * drag);
    float tb = e.y - (52.0 + 30.0 * fbm3(vec2(qs.x / 60.0, 0.5), 142.0) + 8.0 * fbm3(vec2(qs.x / 6.0, 3.5), 143.0));
    float d = min(side, tb);
    float coated = smoothstep(-1.5, 1.5, d);
    // thin streaks inside where the brush ran dry
    coated *= 1.0 - 0.2 * smoothstep(0.66, 0.82, drag) * smoothstep(40.0, 0.0, d);
    ink *= coated * (0.96 + 0.07 * bristle);
  }
  vec3 col = albedo * (1.0 - ink) * shade;
  return vec4(col, 1.0);
}
`,
};
