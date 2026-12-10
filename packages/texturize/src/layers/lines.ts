import type { LayerDef } from '../types.js';

export const lines: LayerDef = {
  type: 'lines',
  label: 'Line accents',
  blend: 'multiply',
  plate: true,
  params: [
    { kind: 'select', key: 'style', label: 'Style', options: ['rules', 'frame', 'circle', 'marks', 'underline', 'scribble'], default: 'rules', main: true },
    { kind: 'color', key: 'color', label: 'Color', default: '#e3242b', main: true },
    { kind: 'number', key: 'width', label: 'Weight', min: 0.5, max: 14, step: 0.1, default: 2.6, main: true },
    { kind: 'number', key: 'count', label: 'Count', min: 1, max: 12, step: 1, default: 3, main: true },
    { kind: 'number', key: 'x', label: 'X', min: 0, max: 1, step: 0.005, default: 0.5 },
    { kind: 'number', key: 'y', label: 'Y', min: 0, max: 1, step: 0.005, default: 0.4 },
    { kind: 'number', key: 'size', label: 'Size', min: 0.05, max: 1, step: 0.005, default: 0.3 },
    { kind: 'number', key: 'angle', label: 'Angle', min: -90, max: 90, step: 0.5, default: -8 },
    { kind: 'number', key: 'wobble', label: 'Wobble', min: 0, max: 1, step: 0.01, default: 0.3 },
    { kind: 'select', key: 'anchor', label: 'Anchor', options: ['none', 'face'], default: 'none' },
  ],
  glsl: /* glsl */ `
float wob(float t, float salt) { return (vnoise(vec2(t / 60.0, salt), 60.0) - 0.5) * 2.0; }
float rules(vec2 q, vec2 ur) {
  float d = 1e9;
  vec2 dir = vec2(cos(radians(u_angle)), sin(radians(u_angle)));
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 c = ur * 0.5;
  float span = length(ur);
  for (int i = 0; i < 12; i++) {
    if (float(i) >= u_count) break;
    float fi = float(i);
    vec3 h = hash3(vec2(fi, 1.0), 61.0);
    float off = (h.x - 0.5) * 0.85 * dot(abs(nrm), ur);
    float s = mix(-0.6, 0.1, h.y) * span, e = mix(-0.1, 0.6, h.z) * span;
    vec2 a = c + nrm * off + dir * s, b = c + nrm * off + dir * e;
    vec2 qq = q + nrm * wob(dot(q, dir), fi) * u_wobble * 3.0;
    d = min(d, sdSegment(qq, a, b) - u_width * (0.5 + 0.35 * hashF(fi, 62.0)));
  }
  return d;
}
float frame(vec2 q, vec2 ur) {
  float inset = u_size * min(ur.x, ur.y) * 0.25;
  vec2 o = (hash2(vec2(2.0), 63.0) - 0.5) * 18.0;
  vec2 lo = vec2(inset) + o, hi = ur - vec2(inset) + o;
  float ov = 26.0;
  float d = 1e9;
  vec2 qq = q + vec2(wob(q.y, 1.0), wob(q.x, 2.0)) * u_wobble * 2.5;
  d = min(d, sdSegment(qq, vec2(lo.x - ov, lo.y), vec2(hi.x + ov, lo.y)));
  d = min(d, sdSegment(qq, vec2(lo.x - ov, hi.y), vec2(hi.x + ov, hi.y)));
  d = min(d, sdSegment(qq, vec2(lo.x, lo.y - ov), vec2(lo.x, hi.y + ov)));
  d = min(d, sdSegment(qq, vec2(hi.x, lo.y - ov), vec2(hi.x, hi.y + ov)));
  return d - u_width * 0.5;
}
float circle(vec2 q, vec2 ur) {
  vec2 c = vec2(u_x, u_y) * ur;
  float R = u_size * min(ur.x, ur.y) * 0.5;
  if (u_anchor == ANCHOR_FACE && uFaceOn > 0.5) {
    // ring the head: centre a little above the face box, radius from its height
    c = faceC() + vec2(faceHS().x * 0.08, -faceHS().y * 0.12);
    R = faceHS().y * (u_size / 0.36) * 1.12;
  } else if (u_anchor == ANCHOR_FACE && uFocus.z > 1.5) {
    return 1e9;
  } else if (u_anchor == ANCHOR_FACE && uFocus.z > 0.5) {
    // no face: ring the busiest spot (the tower, the product shot), smaller than a head ring
    c = uFocus.xy * ur;
    R = u_size * min(ur.x, ur.y) * 0.3;
  }
  vec2 l = rot(radians(u_angle)) * (q - c);
  l.x /= 1.25;
  float rho = length(l), th = atan(l.y, l.x) + PI;
  float d = 1e9;
  for (int k = 0; k < 2; k++) {
    float T = th + TAU * float(k);
    if (T > TAU * 1.18) continue;
    float r = R * (1.0 + 0.05 * T / TAU + u_wobble * 0.05 * sin(3.0 * T + 1.3) + u_wobble * 0.03 * sin(7.0 * T));
    float w = u_width * (0.55 + 0.45 * smoothstep(0.0, 0.6, T) * smoothstep(TAU * 1.18, TAU * 0.9, T));
    d = min(d, abs(rho - r) - w * 0.5);
  }
  return d;
}
float marks(vec2 q, vec2 ur) {
  float m = 28.0, L = 34.0, d = 1e9;
  for (int i = 0; i < 4; i++) {
    vec2 s = vec2(i == 1 || i == 3 ? 1.0 : 0.0, i >= 2 ? 1.0 : 0.0);
    vec2 corner = mix(vec2(m), ur - vec2(m), s);
    vec2 dx = vec2(s.x > 0.5 ? 1.0 : -1.0, 0.0), dy = vec2(0.0, s.y > 0.5 ? 1.0 : -1.0);
    d = min(d, sdSegment(q, corner + dx * 6.0, corner + dx * (6.0 + L)));
    d = min(d, sdSegment(q, corner + dy * 6.0, corner + dy * (6.0 + L)));
  }
  for (int i = 0; i < 2; i++) {
    vec2 c = vec2(ur.x * 0.5, i == 0 ? m * 0.9 : ur.y - m * 0.9);
    d = min(d, abs(length(q - c) - 9.0));
    d = min(d, sdSegment(q, c - vec2(16.0, 0.0), c + vec2(16.0, 0.0)));
    d = min(d, sdSegment(q, c - vec2(0.0, 16.0), c + vec2(0.0, 16.0)));
  }
  return d - u_width * 0.3;
}
float underline(vec2 q, vec2 ur) {
  vec2 c = vec2(u_x, u_y) * ur;
  float L = u_size * ur.x;
  vec2 l = rot(radians(u_angle)) * (q - c);
  float t = clamp(l.x / L + 0.5, 0.0, 1.0);
  float y = sin(t * PI * 0.8) * 6.0 * u_wobble + wob(l.x, 3.0) * 3.0 * u_wobble;
  float taper = mix(0.35, 1.0, smoothstep(0.0, 0.2, t)) * mix(1.0, 0.4, smoothstep(0.75, 1.0, t));
  return sdSegment(vec2(l.x, l.y - y), vec2(-L * 0.5, 0.0), vec2(L * 0.5, 0.0)) - u_width * taper;
}
float scribble(vec2 q, vec2 ur) {
  vec2 c = vec2(u_x, u_y) * ur;
  float S = u_size * min(ur.x, ur.y);
  vec2 l = rot(radians(u_angle)) * (q - c);
  float d = 1e9;
  int n = int(u_count) + 2;
  vec2 prev = vec2(-S * 0.5, 0.0);
  for (int i = 1; i < 14; i++) {
    if (i > n) break;
    float fi = float(i);
    vec2 h = hash2(vec2(fi, 4.0), 64.0);
    vec2 cur = vec2(-S * 0.5 + S * fi / float(n), (mod(fi, 2.0) * 2.0 - 1.0) * S * (0.15 + 0.1 * h.x) + (h.y - 0.5) * S * 0.08);
    d = min(d, sdSegment(l, prev, cur));
    prev = cur;
  }
  return d - u_width * 0.5;
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec2 ur = unitRes();
  float d;
  if (u_style == STYLE_FRAME) d = frame(q, ur);
  else if (u_style == STYLE_CIRCLE) d = circle(q, ur);
  else if (u_style == STYLE_MARKS) d = marks(q, ur);
  else if (u_style == STYLE_UNDERLINE) d = underline(q, ur);
  else if (u_style == STYLE_SCRIBBLE) d = scribble(q, ur);
  else d = rules(q, ur);
  // screen-printed ink edge and density
  d += (vnoise(q * 0.9, 65.0) - 0.5) * 0.5 * (0.4 + u_wobble);
  float aa = aaPx() * 0.8;
  float cov = 1.0 - smoothstep(-aa, aa, d);
  float dens = 0.88 + 0.12 * vnoise(q * 0.35, 66.0);
  // rules and rings break where the source has text, like a paste-up that respects the type
  if (u_style != STYLE_FRAME) cov *= 1.0 - textMask(q, 10.0);
  return vec4(u_color, cov * dens);
}
`,
};
