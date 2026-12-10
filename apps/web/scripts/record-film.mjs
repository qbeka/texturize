// Render /demo/?film=1 to an MP4 frame by frame through the manual clock.
//   node scripts/record-film.mjs [out.mp4] [fps]
// Needs the dev server on :5171 and ffmpeg on PATH.
import { chromium } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const out = resolve(process.argv[2] ?? '../../tests/screens/film.mp4');
const fps = Number(process.argv[3] ?? 30);
// FRAMES_DIR keeps the PNG frames (for re-encoding); otherwise they go to a temp dir that is removed
const keep = process.env.FRAMES_DIR;
const dir = keep ?? mkdtempSync(join(tmpdir(), 'tx-film-'));
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('pageerror', e.message));
// FILM_BASE lets you record from a static build (vite preview) so dev-server reloads can't cut the run
await p.goto(`${process.env.FILM_BASE ?? 'http://localhost:5171'}/demo/?film=1&clock=manual`);
await p.waitForFunction(() => window.__demoReady, null, { timeout: 120_000 });
const duration = await p.evaluate(() => window.__film.duration);
const n = Math.round((duration / 1000) * fps) + 1;
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  await p.evaluate((t) => window.__film.seek(t), (i * 1000) / fps);
  await p.screenshot({ path: join(dir, `${String(i).padStart(5, '0')}.png`) });
}
await b.close();
console.log(`${n} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
// BT.709 tagged yuv420p with a static +-2 level luma grain, so x264 can't flatten smooth foil and shadows into bands
execFileSync('ffmpeg', [
  '-loglevel', 'error', '-y', '-framerate', String(fps), '-i', join(dir, '%05d.png'),
  '-vf', 'scale=1920:1080:out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv,noise=c0s=4:c0f=u',
  '-c:v', 'libx264', '-preset', 'veryslow', '-crf', process.env.CRF ?? '18', '-pix_fmt', 'yuv420p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-movflags', '+faststart', out,
], { stdio: 'inherit' });
if (!keep) rmSync(dir, { recursive: true, force: true });
console.log('wrote', out);
