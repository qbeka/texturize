import type { LayerDef } from '../types.js';

export const grain: LayerDef = {
  type: 'grain',
  label: 'Film grain',
  blend: 'normal',
  animatable: true,
  plate: true,
  mips: true,
  params: [
    { kind: 'number', key: 'amount', label: 'Amount', min: 0, max: 1, step: 0.01, default: 0.35, main: true },
    { kind: 'number', key: 'size', label: 'Size', min: 0.4, max: 4, step: 0.05, default: 1.1, main: true },
    { kind: 'number', key: 'color', label: 'Color', min: 0, max: 1, step: 0.01, default: 0.15, main: true },
    { kind: 'select', key: 'response', label: 'Response', options: ['film', 'flat'], default: 'film' },
    { kind: 'bool', key: 'animate', label: 'Animate', default: false, main: true },
    { kind: 'number', key: 'halation', label: 'Halation', min: 0, max: 1, step: 0.01, default: 0 },
  ],
  glsl: /* glsl */ `
float grainAt(vec2 q, float salt) {
  // dye clouds: two scales, roughly gaussian
  float s = max(u_size, 0.3);
  // silver clumps: fine grain gathered into irregular clusters a few grains wide
  float clump = 0.55 + 0.9 * vnoise(q / (s * 2.6), salt + 21.0);
  float g = gnoise(q / s, salt) * 0.6 + gnoise(q / (s * 0.5) + 13.1, salt + 9.0) * 0.5 * clump;
  // fine component keeps it crisp at 1:1 (smooth noise, never single texels)
  g += gnoise(q / (s * 0.3) + 31.7, salt + 17.0) * 0.3;
  return g;
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  if (u_halation > 0.0) {
    // light scattering back off the film base: a warm red rim around bright highlights
    vec3 wide = prevLod(p, log2(max(9.0 * uUnit, 1.0)));
    float hl = smoothstep(0.72, 0.98, luma(wide));
    base += vec3(1.0, 0.32, 0.12) * hl * (1.0 - smoothstep(0.75, 1.0, luma(base))) * u_halation * 0.5;
  }
  float L = luma(base);
  // exposure response: strongest in midtones and shadows, gone in clipped whites
  float resp = u_response == RESPONSE_FILM
    ? pow(clamp(4.0 * L * (1.0 - L), 0.0, 1.0), 0.55) * (1.0 - smoothstep(0.93, 1.0, L)) + 0.08 * (1.0 - L)
    : 1.0;
  float amp = u_amount * 0.32 * resp;
  float mono = grainAt(q, 1.0);
  vec3 chroma = vec3(grainAt(q + 3.7, 2.0), grainAt(q + 8.1, 3.0), grainAt(q + 1.3, 4.0));
  vec3 n = mix(vec3(mono), chroma, u_color * 0.6);
  // apply in a perceptual way: add in gamma space, compress near black
  vec3 c = base + n * amp * mix(vec3(0.6), vec3(1.0), smoothstep(0.0, 0.25, base));
  return vec4(c, 1.0);
}
`,
};
