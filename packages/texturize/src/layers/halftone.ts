import type { LayerDef } from '../types.js';

export const halftone: LayerDef = {
  type: 'halftone',
  label: 'Halftone',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'select', key: 'mode', label: 'Screen', options: ['cmyk', 'mono', 'lines', 'fm'], default: 'cmyk', main: true },
    { kind: 'number', key: 'cell', label: 'Size', min: 2, max: 40, step: 0.5, default: 7, main: true },
    { kind: 'number', key: 'angle', label: 'Angle', min: 0, max: 90, step: 1, default: 45, main: true },
    { kind: 'number', key: 'gain', label: 'Dot gain', min: 0, max: 0.5, step: 0.01, default: 0.12, main: true },
    { kind: 'number', key: 'rough', label: 'Rough', min: 0, max: 1, step: 0.01, default: 0.35 },
    { kind: 'number', key: 'contrast', label: 'Contrast', min: 0.5, max: 2.5, step: 0.01, default: 1.1 },
    { kind: 'color', key: 'ink', label: 'Ink', default: '#161514' },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f4efe4' },
    { kind: 'number', key: 'flats', label: 'Flats', min: 0, max: 6, step: 1, default: 0 },
    { kind: 'number', key: 'kStart', label: 'Black start', min: 0, max: 0.95, step: 0.01, default: 0.08 },
    { kind: 'number', key: 'density', label: 'Ink density', min: 0.4, max: 1, step: 0.01, default: 1 },
  ],
  glsl: /* glsl */ `
vec3 C_INK = vec3(0.0, 0.62, 0.89);
vec3 M_INK = vec3(0.92, 0.04, 0.55);
vec3 Y_INK = vec3(1.0, 0.93, 0.0);
vec3 K_INK = vec3(0.12, 0.11, 0.11);

// Ben-Day: snap coverage to a few flat tints (0, tints..., solid) with a soft edge, before screening
float flatTone(float v) {
  if (u_flats < 1.0) return v;
  float n = u_flats;
  float x = v * n;
  float i = floor(x), f = x - i;
  float s = i + smoothstep(0.45, 0.55, f);
  float t = s / n;
  // middle flats print as a single open dot tint, the last as solid
  return t >= 0.999 ? 1.0 : t * 0.62;
}
float contrastC(float c) { return clamp((c - 0.5) * u_contrast + 0.5, 0.0, 1.0); }

// Threshold for one screen at angle a (radians). Ragged edges come from fibre noise.
float screenThr(vec2 p, vec2 q, float cellPx, float a, float salt) {
  vec2 r = rot(a) * p / cellPx;
  float t;
  if (u_mode == MODE_LINES) t = abs(fract(r.y) - 0.5) * 2.0;
  else if (u_mode == MODE_FM) t = blueSmooth(p / max(cellPx * 0.28, 1.0), salt);
  // Ben-Day flats print round dots that never close into a checker of diamonds
  else if (u_flats >= 1.0) t = length(fract(r) - 0.5) * 1.41421;
  else t = spotEq(r);
  float fib = (vnoise(q * 1.9, salt + 40.0) - 0.5) * 0.6 + (vnoise(q * 5.3, salt + 41.0) - 0.5) * 0.4;
  return t + fib * u_rough * 0.18;
}

float inkOf(float cov, vec2 p, vec2 q, float cellPx, float a, float salt) {
  cov = dotGain(cov, u_gain);
  float thr = screenThr(p, q, cellPx, a, salt);
  // ink spreads into the stock: a soft dot edge (about 0.12 of a cell), never a razor
  float w = max(fwidth(thr) * 0.75, 0.035);
  float screened = smoothstep(thr - w, thr + w, cov);
  float fade = smoothstep(1.4, 3.0, cellPx);
  float dens = 0.9 + 0.1 * vnoise(q * 0.08, salt + 60.0);
  // no ink where there is no tone: rough edges must not seed stray dots on bare paper
  return mix(cov, screened, fade) * dens * smoothstep(0.004, 0.02, cov);
}

// CMYK separation of one colour: press tone curve (highlights open up to paper), GCR from kStart, Ben-Day flats.
vec4 separate(vec3 c) {
  vec3 cmy = 1.0 - vec3(contrastC(c.r), contrastC(c.g), contrastC(c.b));
  // the press curve: highlight dots are held back so light areas stay mostly paper
  if (u_flats < 1.0) cmy = pow(cmy, vec3(1.6));
  float k = min(min(cmy.r, cmy.g), cmy.b);
  float kg = smoothstep(u_kStart, 1.0, k);
  vec3 cm = clamp((cmy - kg * 0.75) / max(1.0 - kg * 0.75, 1e-3), 0.0, 1.0);
  cm = vec3(flatTone(cm.r), flatTone(cm.g), flatTone(cm.b));
  float kk = u_flats >= 1.0 ? smoothstep(0.4, 0.6, kg) : kg;
  return vec4(cm, kk);
}
// The tone a dot prints at. With flats, each dot takes one tone from its own cell centre, so a flat step
// never cuts through a dot (no rainbow wedges); otherwise the local tone, prefiltered to the screen.
float chanTone(int ch, vec2 p, float cellPx, float a, vec3 cLocal) {
  if (u_flats >= 1.0) {
    vec2 r = rot(a) * p / cellPx;
    vec2 pc = rot(-a) * ((floor(r) + 0.5) * cellPx);
    vec4 sc = separate(prevLod(pc, log2(max(cellPx * 0.6, 1.0))));
    vec4 sl = separate(cLocal);
    float tc = ch == 0 ? sc.x : ch == 1 ? sc.y : ch == 2 ? sc.z : sc.w;
    float tl = ch == 0 ? sl.x : ch == 1 ? sl.y : ch == 2 ? sl.z : sl.w;
    // solids follow the image's own edge, shared by every plate, so no plate steps out past another;
    // dots take one tone from their cell centre, so a flat step never cuts through a dot
    float solid = smoothstep(0.8, 0.98, tl);
    return mix(min(tc, 0.62), 1.0, solid);
  }
  vec4 s = separate(cLocal);
  return ch == 0 ? s.x : ch == 1 ? s.y : ch == 2 ? s.z : s.w;
}

vec4 effect(vec2 p, vec2 q, vec3 base) {
  float cellPx = u_cell * uUnit;
  vec3 c = prevLod(p, log2(max(cellPx * 0.3, 1.0)));
  float a0 = radians(u_angle);
  vec3 paper = u_paper;
  if (u_mode == MODE_CMYK) {
    float ra = a0 - radians(45.0);
    float ac = ra + radians(15.0), am = ra + radians(75.0), ay = ra, ak = ra + radians(45.0);
    float ic = inkOf(chanTone(0, p, cellPx, ac, c), p, q, cellPx, ac, 1.0);
    float im = inkOf(chanTone(1, p, cellPx, am, c), p, q, cellPx, am, 2.0);
    float iy = inkOf(chanTone(2, p, cellPx, ay, c), p, q, cellPx, ay, 3.0);
    float ik = inkOf(chanTone(3, p, cellPx, ak, c), p, q, cellPx, ak, 4.0);
    // process inks sit in the stock: each takes a little of the paper's colour
    vec3 col = paper;
    float dn = u_density;
    col *= mix(vec3(1.0), mix(C_INK, paper, 0.12), ic * dn);
    col *= mix(vec3(1.0), mix(M_INK, paper, 0.12), im * dn);
    col *= mix(vec3(1.0), mix(Y_INK, paper, 0.12), iy * dn);
    col *= mix(vec3(1.0), K_INK, ik * dn);
    return vec4(col, 1.0);
  }
  float cov = flatTone(1.0 - contrastC(luma(c)));
  float ink = inkOf(cov, p, q, cellPx, a0, 5.0);
  return vec4(mix(paper, u_ink, ink * u_density), 1.0);
}
`,
};
