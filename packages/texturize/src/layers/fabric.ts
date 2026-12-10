import type { LayerDef } from '../types.js';

export const fabric: LayerDef = {
  type: 'fabric',
  label: 'Fabric',
  blend: 'normal',
  plate: true,
  params: [
    { kind: 'texture', key: 'texture', label: 'Weave', default: 'procedural', category: 'fabric', main: true },
    { kind: 'number', key: 'strength', label: 'Strength', min: 0, max: 1, step: 0.01, default: 0.5, main: true },
    { kind: 'number', key: 'scale', label: 'Scale', min: 0.25, max: 4, step: 0.05, default: 1, main: true },
    { kind: 'select', key: 'mode', label: 'Mode', options: ['emboss', 'print'], default: 'emboss', main: true },
    { kind: 'number', key: 'rotate', label: 'Rotate', min: -45, max: 45, step: 0.5, default: 0 },
  ],
  glsl: /* glsl */ `
float weave(vec2 q) {
  float w = 3.2;
  vec2 c = floor(q / w), f = fract(q / w);
  float over = mod(c.x + c.y, 2.0);
  float jx = (vnoise(vec2(c.y, q.x / 30.0), 1.0) - 0.5) * 0.25;
  float jy = (vnoise(vec2(c.x, q.y / 30.0), 2.0) - 0.5) * 0.25;
  float warp = sin(clamp(f.x + jx, 0.0, 1.0) * PI);
  float weft = sin(clamp(f.y + jy, 0.0, 1.0) * PI);
  float h = mix(warp * (0.7 + 0.3 * sin(f.y * PI)), weft * (0.7 + 0.3 * sin(f.x * PI)), over);
  return h * (0.85 + 0.15 * vnoise(q / 1.5, 3.0));
}
vec4 effect(vec2 p, vec2 q, vec3 base) {
  float sc = u_scale;
  float h, hx, hy, e = 0.6 * sc;
  if (uTexOn > 0.5) {
    float s = 400.0 * sc;
    // a slight turn keeps the weave from lining up with the pixel grid
    vec2 qr = rot(radians(u_rotate)) * q;
    h = luma(texAt(qr, s)) / max(uTexMean, 0.05);
    hx = luma(texAt(qr + vec2(e, 0.0), s)) / max(uTexMean, 0.05);
    hy = luma(texAt(qr + vec2(0.0, e), s)) / max(uTexMean, 0.05);
  } else {
    h = weave(q / sc); hx = weave((q + vec2(e, 0.0)) / sc); hy = weave((q + vec2(0.0, e)) / sc);
  }
  if (u_mode == MODE_PRINT) {
    // ink sits on the raised threads, valleys stay lighter
    vec3 ink = 1.0 - base;
    ink *= mix(1.0, clamp(h * 1.15, 0.0, 1.2), u_strength);
    return vec4(1.0 - ink, 1.0);
  }
  vec3 nrm = normalize(vec3((h - hx) * 2.0, (h - hy) * 2.0, 1.0));
  float lit = dot(nrm, normalize(vec3(-0.5, -0.6, 0.7)));
  float shade = 1.0 + u_strength * ((lit - 0.7) * 1.1 + (h - 0.6) * 0.18);
  return vec4(base * shade, 1.0);
}
`,
};
