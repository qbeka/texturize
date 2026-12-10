import type { LayerDef } from '../types.js';

export const emboss: LayerDef = {
  type: 'emboss',
  label: 'Emboss',
  blend: 'normal',
  mips: true,
  params: [
    { kind: 'select', key: 'mode', label: 'Mode', options: ['letterpress', 'emboss', 'deboss'], default: 'letterpress', main: true },
    { kind: 'number', key: 'depth', label: 'Depth', min: 0, max: 1, step: 0.01, default: 0.5, main: true },
    { kind: 'number', key: 'angle', label: 'Light', min: 0, max: 360, step: 1, default: 135, main: true },
    { kind: 'number', key: 'radius', label: 'Radius', min: 0.4, max: 8, step: 0.1, default: 1.6, main: true },
    { kind: 'number', key: 'squeeze', label: 'Ink squeeze', min: 0, max: 1, step: 0.01, default: 0.5 },
  ],
  glsl: /* glsl */ `
float heightAt(vec2 p, float lod) { return 1.0 - luma(prevLod(p, lod)); }
vec4 effect(vec2 p, vec2 q, vec3 base) {
  float r = max(u_radius * uUnit, 1.0);
  float lod = log2(r);
  float hl = heightAt(p - vec2(r, 0.0), lod), hr = heightAt(p + vec2(r, 0.0), lod);
  float hu = heightAt(p - vec2(0.0, r), lod), hd = heightAt(p + vec2(0.0, r), lod);
  vec2 g = vec2(hr - hl, hd - hu);
  float sgn = u_mode == MODE_EMBOSS ? 1.0 : -1.0;
  vec3 nrm = normalize(vec3(-g * sgn * 6.0 * u_depth, 1.0));
  float a = radians(u_angle);
  vec3 L = normalize(vec3(cos(a), sin(a), 0.9));
  float lit = dot(nrm, L) - L.z;
  vec3 col = base * (1.0 + lit * 1.4);
  col += vec3(max(lit, 0.0)) * 0.25 * u_depth;
  if (u_mode == MODE_LETTERPRESS) {
    // ink squeezes to the rim of the impression, solids show paper salt
    float edge = clamp(length(g) * 4.0, 0.0, 1.0);
    float ink = 1.0 - luma(base);
    col *= 1.0 - u_squeeze * 0.35 * edge * smoothstep(0.2, 0.6, ink);
    float salt = smoothstep(0.55, 0.9, fbm3(q * 0.9, 100.0));
    col = mix(col, col + (1.0 - col) * 0.35, salt * smoothstep(0.5, 0.9, ink) * u_squeeze * 0.6);
  }
  return vec4(col, 1.0);
}
`,
};
