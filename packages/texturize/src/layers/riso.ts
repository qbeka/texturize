import type { LayerDef } from '../types.js';

export const riso: LayerDef = {
  type: 'riso',
  label: 'Riso',
  blend: 'normal',
  mips: true,
  animatable: false,
  params: [
    { kind: 'colors', key: 'inks', label: 'Inks', default: ['#ff48b0', '#0078bf'], min: 1, max: 3, main: true },
    { kind: 'number', key: 'misreg', label: 'Misregister', min: 0, max: 10, step: 0.1, default: 2.5, main: true },
    { kind: 'number', key: 'grain', label: 'Grain', min: 0.5, max: 6, step: 0.1, default: 1.3, main: true },
    { kind: 'number', key: 'starve', label: 'Starve', min: 0, max: 1, step: 0.01, default: 0.4, main: true },
    { kind: 'number', key: 'density', label: 'Density', min: 0.4, max: 1.6, step: 0.01, default: 1.0 },
    { kind: 'number', key: 'contrast', label: 'Contrast', min: 0.5, max: 2.5, step: 0.01, default: 1.15 },
    { kind: 'select', key: 'screen', label: 'Screen', options: ['grain', 'dots'], default: 'grain' },
    { kind: 'number', key: 'cell', label: 'Dot size', min: 2, max: 20, step: 0.5, default: 5 },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f7f5f0' },
    { kind: 'select', key: 'separation', label: 'Separation', options: ['color', 'tone'], default: 'color' },
  ],
  glsl: /* glsl */ `
// Separation in optical density: D_target = sum a_i * D_ink_i (least squares).
vec3 dens(vec3 c) { return -log(clamp(c, 0.02, 1.0)); }

vec3 separateColor(vec3 c) {
  vec3 t = dens(clamp((c - 0.5) * u_contrast + 0.5, 0.0, 1.0) / max(u_paper, vec3(0.05)));
  int n = u_inks_n;
  vec3 d0 = dens(u_inks[0]), d1 = dens(u_inks[1]), d2 = dens(u_inks[2]);
  if (n == 1) return vec3(clamp(dot(d0, t) / max(dot(d0, d0), 1e-4), 0.0, 1.0), 0.0, 0.0);
  if (n == 2) {
    float a = dot(d0, d0), b = dot(d0, d1), cc = dot(d1, d1);
    float r0 = dot(d0, t), r1 = dot(d1, t);
    float det = a * cc - b * b;
    vec2 x = det > 1e-5 ? vec2(cc * r0 - b * r1, a * r1 - b * r0) / det : vec2(r0 / a, 0.0);
    // re-solve with the other ink clamped so neither goes negative
    if (x.x < 0.0) x = vec2(0.0, r1 / cc);
    if (x.y < 0.0) x = vec2(r0 / a, 0.0);
    return vec3(clamp(x, 0.0, 1.0), 0.0);
  }
  mat3 M = mat3(d0, d1, d2);
  float det = determinant(M);
  vec3 x = abs(det) > 1e-4 ? inverse(M) * t : vec3(dot(d0, t) / dot(d0, d0), 0.0, 0.0);
  return clamp(x, 0.0, 1.0);
}

vec3 separate(vec3 c) {
  vec3 cc = clamp((c - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  float k = 1.0 - luma(cc);
  if (u_separation == SEPARATION_TONE) {
    // duotone-style plates: the last ink carries the light half, the first the shadows. Midtones are
    // darkened first (gamma 0.8 on luminance) and each drum is capped near 85% so faces keep their form.
    float kt = 1.0 - pow(luma(cc), 1.25);
    float lite = smoothstep(0.03, 0.62, kt) * 0.85, dark = smoothstep(0.3, 0.95, kt) * 0.85;
    if (u_inks_n == 1) return vec3(k, 0.0, 0.0);
    if (u_inks_n == 2) return vec3(dark, lite, 0.0);
    return vec3(dark, smoothstep(0.18, 0.8, k), lite);
  }
  vec3 x = separateColor(c);
  // darks need every drum: two-colour riso shadows are overprints, never one flat ink
  float shadow = smoothstep(0.3, 0.9, k);
  return max(x, vec3(shadow * 0.85));
}

float drum(int i, vec2 p, vec2 q) {
  float fi = float(i);
  vec2 off = (hash2(vec2(fi, 1.0), 11.0) - 0.5) * 2.0 * u_misreg;
  float ang = (hash(vec2(fi, 2.0), 12.0) - 0.5) * 0.004 * u_misreg;
  vec2 ctr = uRes * 0.5;
  vec2 pi = ctr + rot(ang) * (p - ctr) + off * uUnit;
  vec3 c = prevLod(pi, log2(max(u_grain * uUnit * 0.6, 1.0)));
  vec3 sep = separate(c);
  float a = (i == 0 ? sep.x : (i == 1 ? sep.y : sep.z)) * u_density;
  vec2 qi = pi / uUnit;
  // ink starvation: streaky low density along the feed direction, mostly in solids
  float streak = vnoise(vec2(qi.x / 60.0, qi.y / 600.0), 20.0 + fi);
  float blotch = fbm3(qi / 90.0, 23.0 + fi);
  float mottle = fbm3(qi / 6.0, 22.0 + fi);
  float solid = smoothstep(0.45, 0.95, a);
  a *= 1.0 - u_starve * (solid * (0.22 * smoothstep(0.45, 0.9, streak) + 0.3 * smoothstep(0.4, 0.8, blotch)) + 0.12 * (mottle - 0.3));
  float thr;
  if (u_screen == SCREEN_DOTS) {
    float ang2 = radians(fi == 0.0 ? 15.0 : (fi == 1.0 ? 75.0 : 45.0));
    thr = spotEq(rot(ang2) * pi / (u_cell * uUnit));
    thr += (vnoise(qi * 2.0, 30.0 + fi) - 0.5) * 0.12;
  } else {
    thr = -1.0;
  }
  float cov = clamp(a, 0.0, 1.0);
  float ink;
  if (thr < -0.5) {
    // the master is a fine stochastic screen: a dense grain film whose specks grow with tone,
    // so highlights are a light speckled tint, mids a mottled film, solids a full film with pinholes
    float sz = max(u_grain * uUnit * 0.32, 1.0);
    float g = 0.68 * blueSmooth(pi / sz, 40.0 + fi * 7.0) + 0.32 * blueSmooth(pi / (sz * 0.55), 47.0 + fi * 7.0);
    g = clamp((g - 0.5) * 1.45 + 0.5, 0.0, 1.0);
    // the rollers never lay ink evenly: a broad density drift over every tone, about 12% each way
    float lf = fbm3(qi / 40.0, 24.0 + fi) - 0.5;
    float cv = clamp(cov * (1.0 + 0.3 * lf), 0.0, 1.0) * smoothstep(0.02, 0.08, cov);
    // the master's grain is finer than a pixel at print size, so each pixel shows an ink density that
    // jitters around the tone: a continuous mottled film, paper stays paper and solids stay solid
    float amp = 1.1 * sqrt(cv * (1.0 - cv));
    ink = clamp(cv + (g - 0.5) * 2.0 * amp, 0.0, 1.0);
    // on very large outputs the specks are several pixels wide: let them resolve as soft grains
    float w = max(fwidth(g) * 0.7, 0.04);
    ink = mix(ink, smoothstep(g - w, g + w, cv), smoothstep(2.2, 3.5, sz));
  } else {
    float w = max(fwidth(thr) * 0.8, 0.04);
    ink = smoothstep(thr - w, thr + w, cov);
  }
  // pinholes in solids: soft round voids where the drum missed
  float pin = specks(qi, 9.0, 0.22, vec2(0.35, 1.1), 50.0 + fi) * smoothstep(0.6, 1.0, cov);
  ink *= 1.0 - pin * 0.85;
  return ink;
}

vec4 effect(vec2 p, vec2 q, vec3 base) {
  vec3 col = u_paper;
  for (int i = 0; i < 3; i++) {
    if (i >= u_inks_n) break;
    float ink = drum(i, p, q);
    // soy ink sits a touch translucent and uneven, so overprints read as a third colour
    // later drums sit over earlier ones as a translucent film, so pink under blue reads purple
    float film = (i == 0 ? 0.94 : 0.76) * (0.88 + 0.12 * fbm3(q / 3.5, 60.0 + float(i)));
    col *= mix(vec3(1.0), u_inks[i], ink * film);
  }
  return vec4(col, 1.0);
}
`,
};
