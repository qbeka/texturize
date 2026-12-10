import type { LayerDef } from '../types.js';

export const texture: LayerDef = {
  type: 'texture',
  label: 'Texture',
  blend: 'multiply',
  plate: true,
  params: [
    { kind: 'texture', key: 'texture', label: 'Image', default: 'none', category: 'any', main: true },
    { kind: 'number', key: 'scale', label: 'Scale', min: 0.1, max: 4, step: 0.05, default: 1, main: true },
    { kind: 'number', key: 'contrast', label: 'Contrast', min: 0, max: 3, step: 0.01, default: 1, main: true },
    { kind: 'bool', key: 'mono', label: 'Mono', default: true, main: true },
  ],
  glsl: /* glsl */ `
vec4 effect(vec2 p, vec2 q, vec3 base) {
  if (uTexOn < 0.5) return vec4(base, 0.0);
  vec3 t = texAt(q, 1000.0 * u_scale);
  if (u_mono) t = vec3(luma(t));
  vec3 mean = u_mono ? vec3(uTexMean) : vec3(uTexMean);
  t = clamp((t - mean) * u_contrast + mix(mean, vec3(0.5), 0.0), 0.0, 1.0);
  // centre on white for multiply, on mid grey for overlay-type blends
  vec3 centre = (uBlend == 1 || uBlend == 6 || uBlend == 10) ? vec3(1.0) : vec3(0.5);
  return vec4(clamp(t - mean + centre, 0.0, 1.0), 1.0);
}
`,
};
