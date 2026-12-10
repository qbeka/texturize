import type { LayerDef } from '../types.js';

// Letterpress: a relief plate inked and pressed into soft cotton stock.
// The plate (halftone or solid) debosses the sheet; light rakes across the impression walls;
// ink is pushed to the edge of each shape (squeeze ring) and misses the tooth peaks in light pressure.
export const letterpress: LayerDef = {
  type: 'letterpress',
  label: 'Letterpress',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'color', key: 'ink', label: 'Ink', default: '#1d2742', main: true },
    { kind: 'select', key: 'plate', label: 'Plate', options: ['halftone', 'solid'], default: 'halftone', main: true },
    { kind: 'number', key: 'depth', label: 'Depth', min: 0, max: 1, step: 0.01, default: 0.6, main: true },
    { kind: 'number', key: 'cell', label: 'Screen', min: 2, max: 16, step: 0.1, default: 4.5, main: true },
    { kind: 'number', key: 'threshold', label: 'Threshold', min: 0, max: 1, step: 0.01, default: 0.5 },
    { kind: 'number', key: 'squeeze', label: 'Ink squeeze', min: 0, max: 1, step: 0.01, default: 0.6 },
    { kind: 'number', key: 'coverage', label: 'Ink coverage', min: 0, max: 1, step: 0.01, default: 0.85 },
    { kind: 'color', key: 'paper', label: 'Paper', default: '#f6f2ea' },
    { kind: 'number', key: 'light', label: 'Light angle', min: 0, max: 360, step: 1, default: 135 },
  ],
  glsl: /* glsl */ `
// plate height at p: 1 where the plate touches the sheet. Soft at 'blur' units so walls have slope.
// The screen never gets finer than 4 output pixels: below that a 45 degree screen beats against the
// pixel grid into a coarse plaid on small prints (tiles, contact sheets). Small outputs keep the same
// number of dots per pixel, so the whole print scales like a smaller sheet of the same plate.
float cellUnits() { return max(u_cell, 4.0 / uUnit); }
float plateAt(vec2 p, float blur) {
  vec2 q = p / uUnit;
  if (u_plate == PLATE_SOLID) {
    vec3 c = srcLod(p, log2(max(blur * uUnit, 1.0)));
    float t = 1.0 - luma(c);
    float w = 0.08 + blur * 0.03;
    return smoothstep(u_threshold - w, u_threshold + w, t);
  }
  float cell = cellUnits(), k = cell / u_cell;
  // the tone a dot carries is read at the scale of its cell, so fine detail can't alias through the screen
  vec3 c = srcLod(p, log2(max(max(blur * uUnit, cell * uUnit * 0.3), 1.0)));
  float t = 1.0 - luma(c);
  // 45 degree AM screen; the dot edge is softened by the same blur
  t = pow(clamp((t - 0.16) / 0.8, 0.0, 1.0), 0.85);
  float thr = spotEq(rot(radians(45.0)) * q / cell);
  // ink spreads unevenly into the fibres, so each dot edge is a little ragged (scaled with the dots)
  thr += (fbm3(q / (1.3 * k), 122.0) - 0.5) * 0.22 + (vnoise(q / (0.6 * k), 123.0) - 0.5) * 0.08;
  float w = max(0.5 / (cell * uUnit), 0.02) + blur * 0.06;
  return smoothstep(thr - w, thr + w, t);
}
// impression depth at shape level: where the plate carries image at all, blurred by the sheet's cushion
float impress(vec2 p) {
  vec3 c = srcLod(p, log2(max(10.0 * uUnit, 1.0)));
  float t = 1.0 - luma(c);
  if (u_plate == PLATE_SOLID) return smoothstep(u_threshold - 0.2, u_threshold + 0.1, t);
  return smoothstep(0.1, 0.5, t);
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  // ink: the plate shape spread a little on uncoated stock (a soft edge, never a bevel)
  float ink = plateAt(p, 1.4);
  float core = plateAt(p, 0.0);
  // squeeze: ink pushed to the rim of each shape sits a touch darker
  float rim = smoothstep(0.08, 0.5, ink) * (1.0 - smoothstep(0.55, 0.95, core));
  // deboss of the whole printed area, lit by one raking light
  float e = 3.0 * uUnit;
  float hc = impress(p);
  float hx = impress(p + vec2(e, 0.0)) - impress(p - vec2(e, 0.0));
  float hy = impress(p + vec2(0.0, e)) - impress(p - vec2(0.0, e));
  vec2 grad = -vec2(hx, hy) * u_depth * 0.9;
  vec3 n = normalize(vec3(-grad, 1.0));
  float la = radians(u_light);
  vec3 L = normalize(vec3(cos(la), -sin(la), 0.9) + vec3(uTilt2 * 0.5, 0.0));
  float shade = dot(n, L) / L.z;
  // paper tooth: crushed flat inside the impression, so ink there is full; on the peaks outside it starves
  float tooth = fbm3(q / 1.4, 120.0);
  float crush = hc * u_depth;
  float a = ink * (u_coverage + (1.0 - u_coverage) * clamp(crush + 0.4, 0.0, 1.0));
  a *= 1.0 - (1.0 - crush) * smoothstep(0.6, 0.85, tooth) * 0.45;
  float film = 0.9 + 0.1 * fbm3(q / 3.0, 121.0);
  vec3 inkCol = u_ink * (1.0 - rim * u_squeeze * 0.3);
  vec3 paper = u_paper * (0.97 + 0.035 * (tooth - 0.5) * (1.0 - crush)) * (1.0 - 0.025 * crush);
  vec3 col = mix(paper, inkCol, clamp(a * film, 0.0, 1.0));
  col *= clamp(1.0 + (shade - 1.0) * 1.2, 0.75, 1.15);
  return vec4(col, 1.0);
}
`,
};
