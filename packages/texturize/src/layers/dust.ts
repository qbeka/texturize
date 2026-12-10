import type { LayerDef } from '../types.js';

export const dust: LayerDef = {
  type: 'dust',
  label: 'Dust',
  blend: 'normal',
  plate: true,
  animatable: true,
  params: [
    { kind: 'number', key: 'amount', label: 'Specks', min: 0, max: 1, step: 0.01, default: 0.35, main: true },
    { kind: 'number', key: 'hairs', label: 'Hairs', min: 0, max: 1, step: 0.01, default: 0.25, main: true },
    { kind: 'number', key: 'scratches', label: 'Scratches', min: 0, max: 1, step: 0.01, default: 0.15, main: true },
    { kind: 'select', key: 'tone', label: 'Tone', options: ['dark', 'light'], default: 'dark', main: true },
    { kind: 'bool', key: 'animate', label: 'Animate', default: false },
  ],
  glsl: /* glsl */ `
vec4 effect(vec2 p, vec2 q, vec3 base) {
  float a = 0.0;
  // specks
  float cs = 34.0;
  vec2 ci = floor(q / cs);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = ci + vec2(i, j);
    vec3 h = hash3(c, 120.0);
    if (h.z > u_amount * 0.45) continue;
    vec2 pos = (c + h.xy) * cs;
    float r = 0.35 + pow(hash(c, 121.0), 3.0) * 2.4;
    vec2 d = q - pos;
    float ang = atan(d.y, d.x);
    float rr = r * (0.75 + 0.5 * vnoise(vec2(ang * 1.5, h.x * 10.0), 122.0));
    a = max(a, 1.0 - smoothstep(rr - aaPx(), rr + aaPx(), length(d)));
  }
  // hairs: thin curved fibres
  float hs = 260.0;
  vec2 hi = floor(q / hs);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = hi + vec2(i, j);
    vec3 h = hash3(c, 123.0);
    if (h.z > u_hairs * 0.7) continue;
    vec2 pos = (c + h.xy) * hs;
    float ang = hash(c, 124.0) * TAU, len = 30.0 + 70.0 * hash(c, 125.0), bend = (hash(c, 126.0) - 0.5) * 0.04;
    vec2 l = rot(-ang) * (q - pos);
    float t = clamp(l.x, -len * 0.5, len * 0.5);
    // a real fibre wanders and tapers, it is never a clean arc
    float y = bend * t * t + (vnoise(vec2(t / 9.0, h.x * 50.0), 131.0) - 0.5) * 3.0 + (vnoise(vec2(t / 2.5, h.y * 50.0), 132.0) - 0.5) * 0.8;
    float d = length(vec2(l.x - t, l.y - y));
    float taper = 1.0 - smoothstep(len * 0.3, len * 0.5, abs(t));
    // 0.6 to 1.4 device px, a little out of focus, never a clean bright line
    float wdt = max((0.12 + 0.2 * vnoise(vec2(t / 6.0, h.z * 30.0), 133.0)) * (0.4 + 0.6 * taper), 0.3 / uUnit);
    float soft = aaPx() * 1.8;
    a = max(a, (1.0 - smoothstep(wdt - soft * 0.3, wdt + soft, d)) * (0.32 + 0.25 * taper));
  }
  // long vertical scratches
  float sx = q.x / 140.0;
  float id = floor(sx);
  float hsx = hash(vec2(id, 9.0), 127.0);
  if (hsx < u_scratches * 0.25) {
    float x = (id + hash(vec2(id, 10.0), 128.0)) * 140.0 + (vnoise(vec2(q.y / 200.0, id), 129.0) - 0.5) * 10.0;
    float broken = step(0.35, vnoise(vec2(q.y / 90.0, id), 130.0));
    a = max(a, (1.0 - smoothstep(0.15, 0.15 + aaPx() * 1.2, abs(q.x - x))) * broken * 0.35);
  }
  // dust settles on the print, but a hair across a face reads as a flaw in the photo: keep faces clear
  a *= 1.0 - faceMask(q, 1.35, 0.35);
  vec3 col = u_tone == TONE_LIGHT ? vec3(0.98, 0.97, 0.95) : vec3(0.09, 0.08, 0.08);
  return vec4(col, a);
}
`,
};
