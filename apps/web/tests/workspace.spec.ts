import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { ROOT } from './helpers';

const SHOTS = resolve(ROOT, 'tests/screens');
type WS = { progress(): number; playing(): boolean; ready(): boolean; options(): { circles: { x: number; y: number; r: number; dx: number; dy: number }[]; headline: string; accent: string }; board(): { x: number; y: number; w: number; h: number } };
const ws = <T,>(page: Page, f: (w: WS) => T) => page.evaluate(`(${f.toString()})(window.__ws)`) as Promise<T>;

function watch(page: Page) {
  const out: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') out.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => out.push(e.message));
  return out;
}

async function finished(page: Page) {
  await page.waitForFunction(() => (window as unknown as { __ws?: { ready(): boolean; progress(): number } }).__ws?.ready() && (window as unknown as { __ws: { progress(): number } }).__ws.progress() >= 12, null, { timeout: 60_000 });
}

/** Share of the artboard's pixels that are not near-white. */
async function inked(page: Page, region = [0, 0, 1, 1]) {
  return page.evaluate(([x0, y0, x1, y1]) => {
    const c = document.querySelector<HTMLCanvasElement>('.board canvas')!;
    const g = c.getContext('2d')!;
    const d = g.getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.round(c.width * (x1 - x0)), Math.round(c.height * (y1 - y0))).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] < 700) n++;
    return n / (d.length / 16);
  }, region);
}

test('the opening shows the title and the photo inside the first second, console clean', async ({ page }) => {
  const log = watch(page);
  await page.goto('/');
  await page.waitForTimeout(700);
  expect(await ws(page, (w) => w.playing())).toBe(true);
  expect(await ws(page, (w) => w.progress())).toBeLessThan(1);
  // the face is already sliding in on the right half
  expect(await inked(page, [0.6, 0, 1, 1])).toBeGreaterThan(0.25);
  await page.screenshot({ path: resolve(SHOTS, 'workspace-opening.png') });
  expect(await page.locator('.board .label').textContent()).toBe('Artboard 1');
  expect(log).toEqual([]);
});

test('the build plays every step and lands on the editable poster', async ({ page }) => {
  test.setTimeout(60_000);
  const log = watch(page);
  const seen = new Set<number>();
  await page.goto('/');
  const t0 = Date.now();
  while (Date.now() - t0 < 25_000) {
    const p = await ws(page, (w) => w.progress());
    seen.add(Math.floor(p));
    if (p >= 12) break;
    await page.waitForTimeout(150);
  }
  for (let i = 0; i < 12; i++) expect(seen.has(i), `step ${i}`).toBe(true);
  await finished(page);
  expect(await page.locator('.curtain').evaluate((e) => getComputedStyle(e).opacity)).toBe('0');
  expect(await page.locator('.tune').isVisible()).toBe(true);
  expect(log).toEqual([]);
});

test('a click skips to the poster, arrows step through the build', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(300);
  await page.locator('.board canvas').click();
  expect(await ws(page, (w) => w.progress())).toBe(12);
  await page.keyboard.press('ArrowLeft');
  expect(await ws(page, (w) => w.progress())).toBe(11);
  await page.keyboard.press('Home');
  expect(await ws(page, (w) => w.progress())).toBe(0);
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  expect(await ws(page, (w) => w.progress())).toBe(6);
  await page.keyboard.press('End');
  expect(await ws(page, (w) => w.progress())).toBe(12);
});

test('drag a lens with snapping guides, resize it, move the face inside, undo', async ({ page }) => {
  const log = watch(page);
  await page.goto('/?still=1');
  await finished(page);
  const b = await ws(page, (w) => w.board());
  const box = await page.locator('.ws').boundingBox();
  const c0 = (await ws(page, (w) => w.options().circles))[0];
  const cx = box!.x + b.x + c0.x * b.w, cy = box!.y + b.y + c0.y * b.h;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 40, cy + 30, { steps: 6 });
  await expect(page.locator('.ov .badge')).toBeVisible();
  await page.screenshot({ path: resolve(SHOTS, 'workspace-drag.png') });
  await page.mouse.up();
  const c1 = (await ws(page, (w) => w.options().circles))[0];
  expect(c1.x).toBeLessThan(c0.x - 0.03);
  expect(c1.y).toBeGreaterThan(c0.y + 0.015);
  // the rim resizes
  const rx = box!.x + b.x + c1.x * b.w + c1.r * b.w, ry = box!.y + b.y + c1.y * b.h;
  await page.mouse.move(rx, ry); await page.mouse.down(); await page.mouse.move(rx + 30, ry, { steps: 4 }); await page.mouse.up();
  const c2 = (await ws(page, (w) => w.options().circles))[0];
  expect(c2.r).toBeGreaterThan(c1.r + 0.03);
  // shift and arrows move the face inside the lens
  await page.keyboard.press('Shift+ArrowRight');
  const c3 = (await ws(page, (w) => w.options().circles))[0];
  expect(c3.dx).toBeCloseTo(c2.dx + 0.01, 5);
  await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z');
  const back = (await ws(page, (w) => w.options().circles))[0];
  expect(back.x).toBeCloseTo(c0.x, 5);
  expect(log).toEqual([]);
});

test('words, accent and lace change the poster; double-click type edits it', async ({ page }) => {
  await page.goto('/?still=1');
  await finished(page);
  const b = await ws(page, (w) => w.board());
  const box = await page.locator('.ws').boundingBox();
  const copy = await page.evaluate(() => (window as unknown as { __ws: { layout(): { copy: { x: number; y: number; split: number } } } }).__ws.layout().copy);
  await page.mouse.dblclick(box!.x + b.x + copy.x + 20, box!.y + b.y + copy.y + copy.split * 0.4);
  await expect(page.locator('#f-headline')).toBeFocused();
  await page.locator('#f-headline').fill('Late summer in the city');
  await page.locator('#f-headline').press('Tab');
  expect(await ws(page, (w) => w.options().headline)).toBe('Late summer in the city');
  await page.locator('.hex').fill('#1d4fd8');
  await page.locator('.hex').press('Enter');
  expect(await ws(page, (w) => w.options().accent)).toBe('#1d4fd8');
  await page.getByRole('button', { name: 'needle' }).click();
  await page.waitForFunction(() => (window as unknown as { __ws: { options(): { lace: string } } }).__ws.options().lace === 'needle');
  await page.screenshot({ path: resolve(SHOTS, 'workspace-edited.png') });
});

test('your own photo runs the build again, Save exports 2400 x 3000', async ({ page }) => {
  test.setTimeout(90_000);
  const log = watch(page);
  await page.goto('/?still=1');
  await finished(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open photo' }).click();
  await (await chooser).setFiles(resolve(ROOT, 'apps/web/public/photos/portrait-sunglasses-chair.jpg'));
  await page.waitForFunction(() => (window as unknown as { __ws: { playing(): boolean } }).__ws.playing(), null, { timeout: 30_000 });
  await page.locator('.board canvas').click();
  await finished(page);
  await page.screenshot({ path: resolve(SHOTS, 'workspace-own-photo.png') });
  const dl = page.waitForEvent('download');
  await page.keyboard.press('Meta+s');
  const d = await dl;
  expect(d.suggestedFilename()).toBe('sunburn-poster.png');
  const png = readFileSync(await d.path());
  expect(png.readUInt32BE(16)).toBe(2400);
  expect(png.readUInt32BE(20)).toBe(3000);
  expect(log).toEqual([]);
});

test('a share link restores the poster', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/?still=1');
  await finished(page);
  await page.locator('#f-word').fill('Heatwave');
  await page.locator('#f-word').press('Tab');
  await page.getByRole('button', { name: 'copy link' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('?p=');
  await page.goto(link.replace(/^https?:\/\/[^/]+/, '') + '&still=1');
  await finished(page);
  expect(await page.evaluate(() => (window as unknown as { __ws: { options(): { word: string } } }).__ws.options().word)).toBe('Heatwave');
});

test('360 wide: the workspace stacks over Tune with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?still=1');
  await finished(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const wsBox = await page.locator('.ws').boundingBox();
  const tune = await page.locator('.tune').boundingBox();
  expect(tune!.y).toBeGreaterThanOrEqual(wsBox!.y + wsBox!.height - 1);
  const b = await ws(page, (w) => w.board());
  expect(b.x + b.w).toBeLessThanOrEqual(wsBox!.width);
  await page.screenshot({ path: resolve(SHOTS, 'workspace-360.png'), fullPage: true });
});

test('the finished poster at 1:1', async ({ page }) => {
  await page.goto('/?still=1');
  await finished(page);
  await page.screenshot({ path: resolve(SHOTS, 'workspace.png') });
  await page.locator('.board canvas').screenshot({ path: resolve(SHOTS, 'poster.png') });
});

test('six steps of the build, side by side', async ({ page }) => {
  await page.setViewportSize({ width: 1880, height: 400 });
  await page.goto('/poster-lab.html?w=300&pick=1,2,3,5,6,11&t=0.85');
  await page.waitForFunction(() => (window as unknown as { __labDone?: boolean }).__labDone);
  await page.screenshot({ path: resolve(SHOTS, 'poster-steps.png'), clip: { x: 0, y: 0, width: 1880, height: 391 } });
});
