/** Moving a collage piece to the nearest spot that clears a set of boxes (text, controls, charts). */
export type Rect = { x: number; y: number; w: number; h: number };

export const hits = (a: Rect, list: Rect[], pad: number) =>
  list.some((b) => a.x < b.x + b.w + pad && a.x + a.w > b.x - pad && a.y < b.y + b.h + pad && a.y + a.h > b.y - pad);

export function placeClear(p: Record<string, unknown>, W: number, H: number, keep: Rect[]): boolean {
  for (const k of [1, 0.75, 0.55, 0.4]) {
    const q = { ...p, w: Number(p.w) * k, h: Number(p.h) * k };
    if (placeAt(q, W, H, keep)) { Object.assign(p, q); return true; }
  }
  return false;
}

export function placeAt(p: Record<string, unknown>, W: number, H: number, keep: Rect[]): boolean {
  const strip = p.shape === 'strip';
  const unit = Math.min(W, H) / 1000;
  const jag = Number(p.edge) * 22 * unit + 3;
  const hw = strip ? W / 2 : (Number(p.w) * W) / 2, hh = (Number(p.h) * H) / 2;
  // rotation widens the vertical footprint of a strip
  const tilt = Math.abs(Math.sin((Number(p.rotate) * Math.PI) / 180)) * hw;
  const box = (cx: number, cy: number): Rect => ({ x: cx - hw - jag, y: cy - hh - jag - (strip ? tilt : 0), w: 2 * (hw + jag), h: 2 * (hh + jag + (strip ? tilt : 0)) });
  const x0 = Number(p.x) * W, y0 = Number(p.y) * H;
  const cand: [number, number, number][] = [];
  const xs = strip ? [W / 2] : Array.from({ length: 21 }, (_, i) => (i / 20) * W);
  for (const x of xs) for (let j = 0; j <= 40; j++) {
    const y = (j / 40) * H;
    cand.push([x, y, Math.hypot((x - x0) / W, (y - y0) / H)]);
  }
  cand.sort((a, b) => a[2] - b[2]);
  for (const [x, y] of cand) {
    const b = box(x, y);
    if (!strip && (b.x < -hw * 0.3 || b.x + b.w > W + hw * 0.3)) continue;
    if (b.y + b.h < 0 || b.y > H) continue;
    if (!hits(b, keep, 2)) { p.x = x / W; p.y = y / H; return true; }
  }
  return false;
}

