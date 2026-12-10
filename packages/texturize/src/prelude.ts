/** Shared GLSL for every layer pass. */

export const VERT = /* glsl */ `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export const PRELUDE = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uPrev;
uniform sampler2D uSrc;
uniform sampler2D uBlue;
uniform sampler2D uTex;
uniform sampler2D uTexH;
uniform vec2 uRes;      // output size in device px
uniform float uUnit;    // device px per unit (short side = 1000 units)
uniform uint uSeed;     // per-layer seed
uniform float uFrame;
uniform float uTilt;
uniform vec2 uTilt2;    // pointer tilt, -1..1 each axis
uniform vec4 uFace;     // face box in output uv (x, y, w, h), top-left origin
uniform vec4 uEyes;     // left eye xy, right eye xy in output uv
uniform vec4 uSubj;     // subject box in output uv
uniform float uFaceOn;  // 1 when a face was detected
uniform float uSubjOn;  // 1 when a subject box is known
uniform vec3 uFocus;    // xy focus (output uv), z: 0 no subject given, 1 focus known, 2 subject without focus
uniform vec2 uBand;     // x: clear strip centre y (output uv), y: 1 when known
uniform vec4 uText[24]; // text line boxes found in the source (output uv, x y w h)
uniform int uTextN;
uniform float uTexAspect; // bound texture width / height
uniform float uOpacity;
uniform int uBlend;
uniform float uTexOn;   // 1 when a texture is bound for this layer
uniform float uTexHOn;  // 1 when a height map is bound
uniform float uTexMean; // mean luma of the bound texture
out vec4 outColor;

#define PI 3.14159265359
#define TAU 6.28318530718

// ---------- hashing (pcg3d, integer, deterministic) ----------
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
uvec3 cellKey(vec2 c, float salt) {
  ivec2 i = ivec2(floor(c)) + ivec2(32768);
  return uvec3(uint(i.x), uint(i.y), uSeed + uint(int(salt) * 7919));
}
float hash(vec2 c, float salt) { return float(pcg3d(cellKey(c, salt)).x) * (1.0 / 4294967296.0); }
vec2 hash2(vec2 c, float salt) { uvec3 h = pcg3d(cellKey(c, salt)); return vec2(h.xy) * (1.0 / 4294967296.0); }
vec3 hash3(vec2 c, float salt) { return vec3(pcg3d(cellKey(c, salt))) * (1.0 / 4294967296.0); }
float hashF(float a, float salt) { return hash(vec2(a, 0.0), salt); }

// ---------- noise ----------
float vnoise(vec2 x, float salt) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash(i, salt), b = hash(i + vec2(1, 0), salt);
  float c = hash(i + vec2(0, 1), salt), d = hash(i + vec2(1, 1), salt);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 x, float salt) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(x, salt + float(i) * 13.0); x = x * 2.03 + vec2(17.1, 9.7); a *= 0.5; }
  return s / 0.96875;
}
float fbm3(vec2 x, float salt) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * vnoise(x, salt + float(i) * 13.0); x = x * 2.07 + vec2(5.3, 11.9); a *= 0.5; }
  return s / 0.875;
}
// approximately gaussian, mean 0, sd ~0.29
float gnoise(vec2 x, float salt) {
  return (vnoise(x, salt) + vnoise(x + vec2(31.7, 11.3), salt + 3.0) + vnoise(x + vec2(7.1, 53.9), salt + 5.0)) / 3.0 * 2.0 - 1.0;
}
float blueAt(vec2 px, float salt) {
  vec2 o = floor(hash2(vec2(salt, 3.0), 91.0) * 128.0);
  return texelFetch(uBlue, ivec2(mod(floor(px) + o, 128.0)), 0).r;
}
// FM screen: a lattice of round ink dots (spacing s device px, jittered), each switched on when
// coverage passes its blue-noise rank. Overlapping discs merge into solids; no square texels.
float fmDots(vec2 p, float s, float cov, float salt, float rr) {
  vec2 g = p / s;
  vec2 c0 = floor(g);
  float ink = 0.0;
  float aa = max(0.75, s * 0.2) / s;
  // dot radius grows a little with coverage, like ink spreading on uncoated stock
  float r = rr * (0.92 + 0.16 * cov);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = c0 + vec2(i, j);
    float t = blueAt(c, salt);
    if (cov <= t * 0.985 + 0.0075) continue;
    vec2 jit = (hash2(c, salt + 7.0) - 0.5) * 0.5;
    float d = length(g - c - 0.5 - jit);
    ink = max(ink, 1.0 - smoothstep(r - aa, r + aa, d));
  }
  return ink;
}
float blueSmooth(vec2 x, float salt) {
  vec2 o = hash2(vec2(salt, 5.0), 93.0);
  return texture(uBlue, x / 128.0 + o).r;
}

// ---------- colour ----------
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toGam(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 linToOklab(vec3 c) {
  vec3 lms = mat3(0.4122214708, 0.2119034982, 0.0883024619,
                  0.5363325363, 0.6806995451, 0.2817188376,
                  0.0514459929, 0.1073969566, 0.6299787005) * c;
  lms = pow(max(lms, 0.0), vec3(1.0 / 3.0));
  return mat3(0.2104542553, 1.9779984951, 0.0259040371,
              0.7936177850, -2.4285922050, 0.7827717662,
             -0.0040720468, 0.4505937099, -0.8086757660) * lms;
}
vec3 oklabToLin(vec3 c) {
  vec3 lms = mat3(1.0, 1.0, 1.0,
                  0.3963377774, -0.1055613458, -0.0894841775,
                  0.2158037573, -0.0638541728, -1.2914855480) * c;
  lms = lms * lms * lms;
  return mat3(4.0767416621, -1.2684380046, -0.0041960863,
             -3.3077115913, 2.6097574011, -0.7034186147,
              0.2309699292, -0.3413193965, 1.7076147010) * lms;
}
vec3 mixOk(vec3 a, vec3 b, float t) {
  return clamp(toGam(oklabToLin(mix(linToOklab(toLin(a)), linToOklab(toLin(b)), t))), 0.0, 1.0);
}

// ---------- sampling ----------
vec2 toUv(vec2 p) { return vec2(p.x, uRes.y - p.y) / uRes; }
vec3 prevAt(vec2 p) { return texture(uPrev, toUv(p)).rgb; }
vec3 prevLod(vec2 p, float lod) { return textureLod(uPrev, toUv(p), max(lod, 0.0)).rgb; }
vec3 srcAt(vec2 p) { return texture(uSrc, toUv(p)).rgb; }
vec3 srcLod(vec2 p, float lod) { return textureLod(uSrc, toUv(p), max(lod, 0.0)).rgb; }
// Texture sampled in unit space, mirrored repeat, scale = units per texture side.
vec3 texAt(vec2 q, float scale) { return texture(uTex, q / scale).rgb; }
float texHAt(vec2 q, float scale) { return texture(uTexH, q / scale).r; }
vec2 unitRes() { return uRes / uUnit; }
// subject helpers: everything in units
vec2 faceC() { return (uFace.xy + uFace.zw * 0.5) * unitRes(); }
vec2 faceHS() { return uFace.zw * unitRes() * 0.5; }
float faceMask(vec2 q, float grow, float feather) {
  if (uFaceOn < 0.5) return 0.0;
  vec2 hs = faceHS() * vec2(1.25, 1.45) * grow;
  float k = length((q - faceC() + vec2(0.0, hs.y * 0.12)) / hs);
  return 1.0 - smoothstep(1.0 - feather, 1.0 + feather, k);
}

// 1 inside detected text lines (padded by 'pad' units, soft edge): collage keeps off headlines
float textMask(vec2 q, float pad) {
  vec2 ur = unitRes();
  float m = 0.0;
  for (int i = 0; i < 24; i++) {
    if (i >= uTextN) break;
    vec4 b = uText[i] * vec4(ur, ur);
    vec2 c = b.xy + b.zw * 0.5, hs = b.zw * 0.5 + pad;
    vec2 d = abs(q - c) - hs;
    float sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
    m = max(m, 1.0 - smoothstep(0.0, pad, sd));
  }
  return m;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float aaPx() { return 1.0 / uUnit; } // one device pixel in units
// soft round specks (toner, dust, pinholes): density per cell of size s units, radius range in units
float specks(vec2 q, float s, float density, vec2 rad, float salt) {
  vec2 g = q / s, c0 = floor(g);
  float m = 0.0;
  float aa = aaPx();
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = c0 + vec2(i, j);
    vec3 h = hash3(c, salt);
    if (h.x > density) continue;
    vec2 ctr = (c + 0.5 + (hash2(c, salt + 1.0) - 0.5) * 0.8) * s;
    float r = mix(rad.x, rad.y, h.y * h.y);
    // slightly irregular blob, not a perfect disc
    vec2 l = q - ctr;
    float ang = atan(l.y, l.x);
    float rb = r * (1.0 + 0.09 * sin(ang * 2.0 + h.z * 6.28) + 0.07 * sin(ang * 5.0 + h.y * 9.0));
    m = max(m, 1.0 - smoothstep(rb - aa * 0.8, rb + aa * 0.8, length(l)));
  }
  return m;
}

// Euclidean spot function, area-equalised: returns a threshold uniformly
// distributed over a halftone cell. Dots touch at 50% and invert above.
const float SPOT_LUT[33] = float[33](0.0,0.0202,0.0411,0.0627,0.0851,0.1085,0.1328,0.1582,0.1848,0.2128,0.2426,0.2742,0.3083,0.3454,0.3868,0.4347,0.4996,0.5653,0.6132,0.6546,0.6917,0.7258,0.7574,0.7872,0.8152,0.8418,0.8672,0.8915,0.9149,0.9373,0.9589,0.9798,1.0);
float spotEq(vec2 cellCoord) {
  vec2 f = fract(cellCoord) - 0.5;
  float t = 1.0 - ((cos(TAU * f.x) + cos(TAU * f.y)) * 0.25 + 0.5);
  float x = clamp(t, 0.0, 1.0) * 32.0;
  int i = int(min(floor(x), 31.0));
  return mix(SPOT_LUT[i], SPOT_LUT[i + 1], x - float(i));
}
// Coverage -> ink with a screen threshold, antialiased in screen space.
float screenInk(float cov, float thr) {
  float w = max(fwidth(thr) * 0.75, 1e-4);
  return smoothstep(thr - w, thr + w, cov);
}
float dotGain(float c, float g) { return clamp(c + g * 4.0 * c * (1.0 - c), 0.0, 1.0); }

// ---------- distance helpers ----------
float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

// ---------- procedural lace (shared by lace + foil masks) ----------
float laceNet(vec2 q, float cell) {
  // hexagonal tulle net
  vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(q / cell, s) - s * 0.5;
  vec2 b = mod(q / cell - s * 0.5, s) - s * 0.5;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  g = abs(g);
  float hex = max(dot(g, s * 0.5), g.x);
  return smoothstep(0.42, 0.5, hex);
}
// Organic lace: mirrored noise islands become motifs (dense cloth stitch with a
// raised cord outline, veins and eyelets); everything else is hexagonal tulle.
float laceProcedural(vec2 q, float scale, float salt) {
  vec2 p = q / scale;
  float P = 280.0;
  vec2 m = vec2(abs(fract(p.x / P) - 0.5) * P, p.y);
  float n = fbm3(m / 70.0, salt) * 0.85 + vnoise(m / 9.0, salt + 9.0) * 0.15;
  float d = n - 0.53;
  float aw = fwidth(n) * 1.2 + 1e-4;
  float inside = smoothstep(-aw, aw, d);
  float cord = 1.0 - smoothstep(0.007, 0.007 + aw, abs(d));
  float cord2 = 1.0 - smoothstep(0.004, 0.004 + aw, abs(d - 0.06));
  // cloth stitch: tight diagonal weave
  vec2 g = rot(0.785) * p / 1.15;
  vec2 gf = abs(fract(g) - 0.5);
  float cloth = 0.62 + 0.38 * smoothstep(0.12, 0.32, max(gf.x, gf.y));
  float cellPx = 1.15 * scale * uUnit;
  cloth = mix(0.8, cloth, smoothstep(1.2, 3.0, cellPx));
  // veins: openwork lines following a second noise field inside the motifs
  float n2 = fbm(m / 24.0 + 7.0, salt + 3.0);
  float vw = fwidth(n2) * 1.2 + 1e-4;
  float vein = 1.0 - smoothstep(0.006, 0.006 + vw, abs(fract(n2 * 5.0) - 0.5) / 5.0);
  // eyelets: small round holes
  vec2 ec = floor(m / 14.0);
  vec2 eo = (hash2(ec, salt + 5.0) - 0.5) * 6.0;
  float eye = step(0.82, hash(ec, salt + 6.0)) * (1.0 - smoothstep(2.0, 2.0 + aaPx() / scale * 1.5, length(fract(m / 14.0) * 14.0 - 7.0 - eo)));
  float motif = cloth * (1.0 - vein * 0.85) * (1.0 - eye) * smoothstep(0.0, 0.03, d);
  float net = laceNet(p, 4.0);
  net = mix(0.3, net, smoothstep(1.4, 3.2, 4.0 * scale * uUnit));
  float picot = 0.0;
  float v = mix(net * 0.85, motif, inside);
  return clamp(max(v, max(cord, cord2 * inside * 0.9) + picot), 0.0, 1.0);
}

// ---------- blend modes ----------
vec3 softLight(vec3 b, vec3 s) {
  vec3 d = mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, step(b, vec3(0.25)));
  return mix(b + (2.0 * s - 1.0) * (d - b), b - (1.0 - 2.0 * s) * b * (1.0 - b), step(s, vec3(0.5)));
}
vec3 setLum(vec3 c, float l) {
  c += l - luma(c);
  float L = luma(c), n = min(min(c.r, c.g), c.b), x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = L + (c - L) * L / max(L - n, 1e-5);
  if (x > 1.0) c = L + (c - L) * (1.0 - L) / max(x - L, 1e-5);
  return c;
}
vec3 blendMode(int m, vec3 b, vec3 s) {
  if (m == 1) return b * s;
  if (m == 2) return 1.0 - (1.0 - b) * (1.0 - s);
  if (m == 3) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (m == 4) return softLight(b, s);
  if (m == 5) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, s));
  if (m == 6) return min(b, s);
  if (m == 7) return max(b, s);
  if (m == 8) return 1.0 - min(vec3(1.0), (1.0 - b) / max(s, 1e-4));
  if (m == 9) return min(vec3(1.0), b / max(1.0 - s, 1e-4));
  if (m == 10) return max(b + s - 1.0, 0.0);
  if (m == 11) return abs(b - s);
  if (m == 12) return b + s - 2.0 * b * s;
  if (m == 13) return setLum(b, luma(s));
  return s;
}
`;

export const MAIN = /* glsl */ `
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 q = p / uUnit;
  vec3 base = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0).rgb;
  vec4 e = effect(p, q, base);
  vec3 b = blendMode(uBlend, base, clamp(e.rgb, 0.0, 1.0));
  outColor = vec4(clamp(mix(base, b, clamp(e.a * uOpacity, 0.0, 1.0)), 0.0, 1.0), 1.0);
}
`;

/** Copies the source into the first buffer (cover-fit is done by the caller via uv transform). */
export const COPY_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform vec4 uCrop; // x, y, w, h in source uv (top-left origin)
uniform vec3 uFill;
uniform float uFillOn;
uniform float uSrcFlip;
out vec4 outColor;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uRes;
  vec2 uv = uCrop.xy + p * uCrop.zw;
  vec3 c = texture(uSrc, vec2(uv.x, uSrcFlip > 0.5 ? 1.0 - uv.y : uv.y)).rgb;
  outColor = vec4(mix(c, uFill, uFillOn), 1.0);
}
`;

/** Final pass: 8-bit output with triangular dither (+-uDither levels), mono, static. */
export const OUT_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform float uDither;
uniform float uFlip;
uniform vec2 uRes;
out vec4 outColor;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 tc = uFlip > 0.5 ? vec2(fc.x, uRes.y - fc.y) : fc;
  vec3 c = texelFetch(uPrev, ivec2(tc), 0).rgb;
  float n = ign(fc) + ign(fc + vec2(37.0, 17.0)) - 1.0;
  outColor = vec4(clamp(c + n * uDither / 255.0, 0.0, 1.0), 1.0);
}
`;
