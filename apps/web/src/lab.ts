// Internal lab: renders presets on an image for visual iteration and tests.
// ?img=/photos/x.jpg  ?preset=Name  ?w=900  ?single=1 (one big canvas)
import { PRESETS, Texturizer, presetByName, parsePreset, type Preset } from 'texturize';
import { normalizePreset } from 'texturize/internal';
import { resolveTexture } from './assets';
import { detectSubject, saliency } from 'texturize/subject';
import type { Subject } from 'texturize';

const qs = new URLSearchParams(location.search);
const W = Number(qs.get('w') ?? 640);

function testCard(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 1500;
  const g = c.getContext('2d')!;
  const lg = g.createLinearGradient(0, 0, 1200, 0);
  lg.addColorStop(0, '#000'); lg.addColorStop(1, '#fff');
  g.fillStyle = lg; g.fillRect(0, 0, 1200, 300);
  const cols = ['#e63946', '#f1c453', '#2a9d8f', '#264653', '#8ecae6', '#ffb4a2'];
  cols.forEach((col, i) => { g.fillStyle = col; g.fillRect(i * 200, 300, 200, 300); });
  const rg = g.createRadialGradient(600, 1050, 40, 600, 1050, 420);
  rg.addColorStop(0, '#f6d5c0'); rg.addColorStop(0.6, '#b07a5a'); rg.addColorStop(1, '#2b1d16');
  g.fillStyle = rg; g.fillRect(0, 600, 1200, 900);
  g.fillStyle = '#111'; g.font = 'bold 140px Helvetica'; g.fillText('PRINT', 360, 1420);
  return c;
}

async function main() {
  const img = qs.get('img');
  let source: TexImageSource;
  if (img) {
    const im = new Image();
    im.src = img;
    await im.decode();
    source = im;
  } else source = testCard();
  const sw = (source as HTMLImageElement).naturalWidth || (source as HTMLCanvasElement).width;
  const sh = (source as HTMLImageElement).naturalHeight || (source as HTMLCanvasElement).height;
  const H = Math.round((W * sh) / sw);
  const tx = new Texturizer({ resolveTexture });
  tx.setSource(source);
  let list: Preset[] = PRESETS;
  const one = qs.get('preset');
  if (one) list = [one.startsWith('{') ? parsePreset(one) : presetByName(one)!];
  const grid = document.getElementById('grid')!;
  grid.style.setProperty('--w', `${Math.min(W, 900)}px`);
  const times: Record<string, number | string> = {};
  if (qs.get('bench')) {
    // 4K, five layers: gradient map, CMYK halftone, lace, paper, grain
    const bench = normalizePreset({ name: 'Bench', seed: 3, layers: [
      { type: 'duotone' }, { type: 'halftone' }, { type: 'lace', params: { region: 'left' } }, { type: 'paper' }, { type: 'grain' },
    ] });
    const bw = 3840, bh = 2160;
    tx.warm();
    const gl0 = tx.gl;
    tx.renderTimed(bench, { width: bw, height: bh });
    const runs: number[] = [];
    for (let i = 0; i < 12; i++) runs.push(tx.renderTimed(bench, { width: bw, height: bh, frame: i }));
    // amortised check: 10 renders back to back, one sync at the end
    const tb = performance.now();
    for (let i = 0; i < 10; i++) tx.render(bench, { width: bw, height: bh, frame: i });
    gl0.readPixels(0, 0, 1, 1, gl0.RGBA, gl0.UNSIGNED_BYTE, new Uint8Array(4));
    const batch10 = (performance.now() - tb) / 10;
    const t0 = performance.now();
    tx.renderPixels(bench, { width: bw, height: bh });
    const readback = performance.now() - t0;
    const big: number[] = [];
    const vogue = presetByName('Vogue Collage')!;
    await tx.loadTextures(vogue);
    tx.renderTimed(vogue, { width: bw, height: bh });
    for (let i = 0; i < 6; i++) big.push(tx.renderTimed(vogue, { width: bw, height: bh }));
    const t1 = performance.now();
    const px8 = tx.renderPixels(vogue, { width: 7680, height: 4320 });
    const eightK = performance.now() - t1;
    const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
    const gl = tx.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    (window as unknown as { __labDone: unknown }).__labDone = {
      size: `${bw}x${bh}`, layers: 5, runs: runs.map((r) => +r.toFixed(1)),
      median: +sorted(runs)[6].toFixed(1), min: +sorted(runs)[0].toFixed(1), max: +sorted(runs)[11].toFixed(1),
      readbackMs: +readback.toFixed(1),
      batch10PerFrameMs: +batch10.toFixed(1),
      vogue11Median: +sorted(big)[3].toFixed(1),
      eightK: { size: `${px8.width}x${px8.height}`, ms: +eightK.toFixed(1) },
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    };
    return;
  }
  if (qs.get('hash')) {
    // determinism probe: render each preset twice off-screen and hash the pixels
    const out: Record<string, unknown> = {};
    for (const p of list) {
      await tx.loadTextures(p);
      const a = fnv(tx.renderPixels(p, { width: W, height: H }).data);
      const b = fnv(tx.renderPixels(p, { width: W, height: H }).data);
      const other = fnv(tx.renderPixels({ ...p, seed: p.seed + 1 }, { width: W, height: H }).data);
      out[p.name] = { a, b, other };
    }
    (window as unknown as { __labDone: unknown }).__labDone = out;
    return;
  }
  // ?subject=1 MediaPipe, ?subject=sal saliency fallback; ?zoom=4&cx=.5&cy=.3 shows a nearest-neighbour crop; ?tilt=x,y
  let subject: Subject | undefined;
  const sq = qs.get('subject');
  if (sq === 'sal') subject = saliency(source as HTMLImageElement);
  else if (sq) subject = await detectSubject(source as HTMLImageElement, { wasmBase: '/mediapipe', modelBase: '/models' });
  (window as unknown as { __subject: unknown }).__subject = subject ?? null;
  const tq = qs.get('tilt')?.split(',').map(Number) as [number, number] | undefined;
  const zoom = Number(qs.get('zoom') ?? 0);
  if (qs.get('ssim')) {
    // pairwise SSIM between library looks (luma, 8px windows): no two should read the same
    const lum: Float32Array[] = [];
    for (const p of list) {
      await tx.loadTextures(p);
      const d = tx.renderPixels(p, { width: W, height: H, subject, minUnit: 0.42 }).data;
      const l = new Float32Array(W * H);
      for (let i = 0; i < l.length; i++) l[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
      lum.push(l);
    }
    const pairs: { a: string; b: string; ssim: number }[] = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) pairs.push({ a: list[i].name, b: list[j].name, ssim: +ssim(lum[i], lum[j], W, H).toFixed(3) });
    pairs.sort((x, y) => y.ssim - x.ssim);
    (window as unknown as { __labDone: unknown }).__labDone = { max: pairs[0], top: pairs.slice(0, 5) };
    return;
  }
  for (const p of list) {
    await tx.loadTextures(p);
    const ms = tx.renderTimed(p, { width: W, height: H, subject, tilt: tq, minUnit: Number(qs.get('min') ?? 0) });
    if (zoom > 1) {
      const cw = Math.round(W / zoom), ch = Math.round(Math.min(H, W) / zoom);
      const cx = Number(qs.get('cx') ?? 0.5) * W - cw / 2, cy = Number(qs.get('cy') ?? 0.5) * H - ch / 2;
      const c = document.createElement('canvas');
      c.width = cw * zoom; c.height = ch * zoom;
      const g = c.getContext('2d')!;
      g.imageSmoothingEnabled = false;
      g.drawImage(tx.canvas as HTMLCanvasElement, cx, cy, cw, ch, 0, 0, c.width, c.height);
      const fig = document.createElement('figure');
      fig.append(c);
      const cap = document.createElement('figcaption');
      cap.textContent = `${p.name} ${zoom * 100}%`;
      fig.append(cap);
      grid.append(fig);
      times[p.name] = Math.round(ms);
      continue;
    }
    times[p.name] = Math.round(ms);
    const fig = document.createElement('figure');
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d')!.drawImage(tx.canvas as HTMLCanvasElement, 0, 0);
    fig.append(c);
    const cap = document.createElement('figcaption');
    cap.textContent = `${p.name} ${Math.round(ms)}ms`;
    fig.append(cap);
    grid.append(fig);
  }
  (window as unknown as { __labDone: unknown }).__labDone = times;
}
main().catch((e) => { console.error(e); (window as unknown as { __labDone: unknown }).__labDone = { error: String(e) }; });

function fnv(d: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619);
  return (h >>> 0).toString(16);
}

function ssim(a: Float32Array, b: Float32Array, w: number, h: number): number {
  const C1 = 0.01 ** 2, C2 = 0.03 ** 2, n = 8;
  let sum = 0, cnt = 0;
  for (let y = 0; y + n <= h; y += n) for (let x = 0; x + n <= w; x += n) {
    let ma = 0, mb = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = (y + j) * w + x + i; ma += a[k]; mb += b[k]; }
    ma /= n * n; mb /= n * n;
    let va = 0, vb = 0, cv = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = (y + j) * w + x + i; const da = a[k] - ma, db = b[k] - mb; va += da * da; vb += db * db; cv += da * db; }
    va /= n * n - 1; vb /= n * n - 1; cv /= n * n - 1;
    sum += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
    cnt++;
  }
  return sum / cnt;
}
