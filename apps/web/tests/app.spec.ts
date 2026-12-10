import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { watchConsole, waitGlobal, ROOT } from './helpers';

const shots = resolve(ROOT, 'tests/screens');
mkdirSync(shots, { recursive: true });

async function ready(page: Page) {
  await page.waitForFunction(() => {
    const a = (window as unknown as { __app?: { ready: () => boolean } }).__app;
    return a && a.ready();
  }, null, { timeout: 60_000 });
  await page.waitForTimeout(600);
}
const presetName = (page: Page) => page.evaluate(() => (window as unknown as { __app: { preset: () => { name: string } } }).__app.preset().name);

test('app loads with live library thumbnails and no console errors', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/studio.html');
  await ready(page);
  await page.waitForFunction(() => (window as unknown as { __app: { thumbs: () => boolean } }).__app.thumbs(), null, { timeout: 30_000 });
  const cards = page.locator('.card canvas');
  await expect(cards).toHaveCount(13);
  // every thumbnail has real pixels (not blank)
  const blank = await page.evaluate(() => [...document.querySelectorAll<HTMLCanvasElement>('.card canvas')].filter((c) => {
    if (!c.width) return true;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let min = 255, max = 0;
    for (let i = 0; i < d.length; i += 4 * 97) { const l = d[i] + d[i + 1] + d[i + 2]; min = Math.min(min, l); max = Math.max(max, l); }
    return max - min < 30;
  }).length);
  expect(blank).toBe(0);
  await page.screenshot({ path: resolve(shots, 'app-library.png') });
  expect(errors).toEqual([]);
});

test('keyboard: presets, tabs, layers, compare, undo', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/studio.html');
  await ready(page);
  await page.keyboard.press('2');
  expect(await presetName(page)).toBe('Riso Pink and Blue');
  await page.keyboard.press('ArrowRight');
  expect(await presetName(page)).toBe('Riso Fluoro');
  await page.keyboard.press('1');
  await page.keyboard.press('l');
  await expect(page.locator('#tab-layers')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('[');
  await expect(page.locator('.layer[aria-selected="true"]')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({ path: resolve(shots, 'app-layers.png') });
  const before = await page.evaluate(() => (window as unknown as { __app: { preset: () => { layers: { enabled: boolean }[] } } }).__app.preset().layers.filter((l) => l.enabled).length);
  await page.keyboard.press('h');
  const after = await page.evaluate(() => (window as unknown as { __app: { preset: () => { layers: { enabled: boolean }[] } } }).__app.preset().layers.filter((l) => l.enabled).length);
  expect(after).toBe(before - 1);
  await page.keyboard.press('Meta+z');
  const undone = await page.evaluate(() => (window as unknown as { __app: { preset: () => { layers: { enabled: boolean }[] } } }).__app.preset().layers.filter((l) => l.enabled).length);
  expect(undone).toBe(before);
  // compare toggle hides the split
  await page.keyboard.press('c');
  await expect(page.locator('.split')).toHaveCSS('opacity', '0');
  await page.keyboard.press('c');
  await page.keyboard.press('?');
  await expect(page.locator('.sheet')).toBeVisible();
  await page.screenshot({ path: resolve(shots, 'app-shortcuts.png') });
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('drag to compare moves the split', async ({ page }) => {
  await page.goto('/studio.html');
  await ready(page);
  const frame = page.locator('.frame');
  const box = (await frame.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const clip = await page.locator('.after').evaluate((e) => (e as HTMLElement).style.clipPath);
  expect(clip).toMatch(/inset\(0(px)? 0(px)? 0(px)? 2\d(\.\d+)?%\)/);
  await page.screenshot({ path: resolve(shots, 'app-compare.png') });
});

test('preset JSON exports and imports back', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/studio.html');
  await ready(page);
  await page.keyboard.press('4');
  await page.keyboard.press('e');
  await page.getByRole('button', { name: 'Preset' }).click();
  const json = await page.locator('.ex-out').inputValue();
  expect(JSON.parse(json).name).toBe('Xerox');
  await page.screenshot({ path: resolve(shots, 'app-export-json.png') });
  await page.keyboard.press('1');
  // paste the JSON back in
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text', text);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
  }, json);
  expect(await presetName(page)).toBe('Xerox');
  for (const k of ['CSS', 'Code']) {
    await page.keyboard.press('e');
    await page.getByRole('button', { name: k, exact: true }).click();
    if (k === 'CSS') await expect(page.locator('.ex-out')).toHaveValue(/<filter/, { timeout: 15_000 });
    const text = await page.locator('.ex-out').inputValue();
    expect(text.length).toBeGreaterThan(100);
    if (k === 'Code') expect(text).toContain('preset="xerox"');
    await page.screenshot({ path: resolve(shots, `app-export-${k.toLowerCase()}.png`) });
  }
  expect(errors).toEqual([]);
});

test('stage preview matches the engine render for every library preset', async ({ page }) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/studio.html');
  await ready(page);
  const n = await page.locator('.card').count();
  const diffs: string[] = [];
  for (let i = 0; i < n; i++) {
    await page.evaluate((k) => (window as unknown as { __app: { pick: (i: number) => void } }).__app.pick(k), i);
    // scans must resolve promptly: the stage loads them itself instead of waiting on the thumbnail pass
    await page.waitForFunction(() => (window as unknown as { __app: { ready: () => boolean } }).__app.ready(), null, { timeout: 8_000 });
    await page.waitForTimeout(150);
    const d = await page.evaluate(() => {
      const a = (window as unknown as { __app: { preset: () => unknown; engine: { canvas: HTMLCanvasElement; renderPixels: (p: unknown, o: unknown) => { data: Uint8ClampedArray; width: number; height: number } }; subject: () => unknown } }).__app;
      const cv = a.engine.canvas;
      const c2 = document.createElement('canvas');
      c2.width = cv.width; c2.height = cv.height;
      const g = c2.getContext('2d')!;
      g.drawImage(cv, 0, 0);
      const stage = g.getImageData(0, 0, cv.width, cv.height).data;
      const ref = a.engine.renderPixels(a.preset(), { width: cv.width, height: cv.height, frame: 0, subject: a.subject() });
      let sum = 0, cnt = 0;
      for (let k = 0; k < stage.length; k += 4 * 7) { sum += Math.abs(stage[k] - ref.data[k]) + Math.abs(stage[k + 1] - ref.data[k + 1]) + Math.abs(stage[k + 2] - ref.data[k + 2]); cnt += 3; }
      return { name: (a.preset() as { name: string }).name, mean: sum / cnt };
    });
    if (d.mean >= 2) diffs.push(`${d.name}: ${d.mean.toFixed(2)}`);
  }
  expect(diffs).toEqual([]);
});

test('PNG and MP4 export download', async ({ page }) => {
  await page.goto('/studio.html');
  await ready(page);
  await page.keyboard.press('e');
  await page.getByRole('button', { name: 'Original' }).click();
  const [png] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download PNG/ }).click()]);
  const pngPath = resolve(ROOT, 'tests/screens/export.png');
  await png.saveAs(pngPath);
  expect(statSync(pngPath).size).toBeGreaterThan(50_000);
  // Loop export is only enabled when a layer moves
  await expect(page.getByRole('button', { name: 'Loop' })).toBeVisible();
  await page.evaluate(() => { const l = (window as unknown as { __app: { preset: () => { layers: { type: string; params: Record<string, unknown> }[] } } }).__app.preset().layers.find((x) => x.type === 'grain')!; l.params.animate = true; });
  await page.keyboard.press('e');
  await page.getByRole('button', { name: 'Loop' }).click();
  const [mp4] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), page.getByRole('button', { name: /Download MP4/ }).click()]);
  const mp4Path = resolve(ROOT, 'tests/screens/export.mp4');
  await mp4.saveAs(mp4Path);
  expect(statSync(mp4Path).size).toBeGreaterThan(20_000);
});

type Film = { duration: number; seek: (t: number) => Promise<void>; stateAt: (t: number) => { beat: string; zoom: number; final: number; card: { reveal: number }; done: boolean } };
const film = (page: Page) => page.evaluate(() => (window as unknown as { __film: Film }).__film.duration);

test('demo: split stays inside the frame, chips swap the preset', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/demo/');
  await waitGlobal(page, '__demoReady');
  await page.waitForTimeout(500);
  // the split line spans exactly the photo frame, no overshoot
  const r = await page.evaluate(() => {
    const f = document.querySelector('.frame')!.getBoundingClientRect();
    const s = document.querySelector('.frame .split')!.getBoundingClientRect();
    return { ft: f.top, fb: f.bottom, st: s.top, sb: s.bottom };
  });
  expect(Math.abs(r.st - r.ft)).toBeLessThan(1);
  expect(Math.abs(r.sb - r.fb)).toBeLessThan(1);
  await page.screenshot({ path: resolve(shots, 'demo.png') });
  // drag compares both sides at once
  const box = (await page.locator('.frame').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const split = await page.evaluate(() => (window as unknown as { __demo: { split: () => number } }).__demo.split());
  expect(split).toBeGreaterThan(0.7);
  await page.getByRole('button', { name: 'Xerox' }).click();
  await expect(page.locator('h1')).toHaveText('Xerox');
  expect(errors).toEqual([]);
});

test('demo: 390px stacks photo over card with no horizontal overflow', async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/demo/');
  await waitGlobal(page, '__demoReady');
  await page.waitForTimeout(500);
  const m = await page.evaluate(() => {
    const f = document.querySelector('.frame')!.getBoundingClientRect();
    const c = document.querySelector('.card-fit')!.getBoundingClientRect();
    return { sw: document.documentElement.scrollWidth, frameW: f.width, frameBottom: f.bottom, cardTop: c.top, cardLeft: c.left, cardRight: c.right };
  });
  expect(m.sw).toBeLessThanOrEqual(390);
  expect(m.frameW).toBeGreaterThan(220);
  expect(m.cardTop).toBeGreaterThan(m.frameBottom);
  expect(m.cardLeft).toBeGreaterThanOrEqual(0);
  expect(m.cardRight).toBeLessThanOrEqual(390);
  await page.screenshot({ path: resolve(shots, 'demo-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('film: manual clock is deterministic and walks the four beats', async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/demo/?film=1&clock=manual');
  await waitGlobal(page, '__demoReady');
  expect(await film(page)).toBe(13500);
  const beats = await page.evaluate(() => [0, 1900, 4000, 5900, 8000, 10000, 12500].map((t) => (window as unknown as { __film: Film }).__film.stateAt(t).beat));
  expect(beats).toEqual(['photo', 'macro', 'build', 'drop', 'interface', 'press', 'hero']);
  const s = await page.evaluate(() => { const f = (window as unknown as { __film: Film }).__film; return { macro: f.stateAt(1900).zoom, built: f.stateAt(5000).zoom, poster: f.stateAt(5000).final, card: f.stateAt(8000).card.reveal }; });
  expect(s.macro).toBeGreaterThanOrEqual(400);
  expect(s.built).toBe(100);
  expect(s.poster).toBe(1);
  expect(s.card).toBe(1);
  // no app chrome, no tagline, no real cursor; the hero ends on the wordmark and the JSON chip
  await expect(page.locator('header, .chips, button.chip, .line, .cursor')).toHaveCount(0);
  await expect(page.locator('.fs .wordmark')).toHaveText('texturize');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.fs')!).cursor)).toBe('none');
  const seek = (t: number) => page.evaluate((x) => (window as unknown as { __film: Film }).__film.seek(x), t);
  for (const t of [0, 3000, 7000, 10000, 13500]) {
    await seek(t);
    await page.screenshot({ path: resolve(shots, `film-${String(Math.floor(t / 1000)).padStart(2, '0')}.png`) });
  }
  expect(await page.evaluate(() => (window as unknown as { __filmDone?: boolean }).__filmDone)).toBe(true);
  // the same time gives the same pixels
  await seek(9000);
  const a = await page.screenshot();
  await seek(4000);
  await seek(9000);
  const b = await page.screenshot();
  expect(a.equals(b)).toBe(true);
  expect(errors).toEqual([]);
});

test('film: autoplay finishes in 13.5 s and sets __filmDone', async ({ page }) => {
  const errors = watchConsole(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/demo/?film=1');
  // frame 0 is the portrait, painted before the heavy renders finish
  await page.waitForSelector('.fs img.lvl', { state: 'visible', timeout: 5_000 });
  const early = await page.evaluate(() => { const i = document.querySelector<HTMLImageElement>('.fs img.lvl')!; const r = i.getBoundingClientRect(); return { done: i.complete && i.naturalWidth > 0, cover: r.left <= 1 && r.right >= innerWidth - 1 }; });
  expect(early).toEqual({ done: true, cover: true });
  await waitGlobal(page, '__demoReady');
  const t0 = Date.now();
  // frame pacing while the film plays
  const gaps = page.evaluate(() => new Promise<number[]>((done) => {
    const g: number[] = []; let last = performance.now();
    const tick = (t: number) => { g.push(t - last); last = t; if ((window as unknown as { __filmDone?: boolean }).__filmDone) done(g); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }));
  await waitGlobal(page, '__filmDone', 30_000);
  const took = Date.now() - t0;
  expect(took).toBeGreaterThan(12_500);
  expect(took).toBeLessThan(17_500);
  const g = (await gaps).slice(5).sort((x, y) => x - y);
  const p95 = g[Math.floor(g.length * 0.95)];
  console.log(`film frames: ${g.length}, median ${g[g.length >> 1].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`);
  expect(p95).toBeLessThan(25);
  expect(errors).toEqual([]);
});
