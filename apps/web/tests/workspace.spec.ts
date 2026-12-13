import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { ROOT } from './helpers';

const SHOTS = resolve(ROOT, 'tests/screens');
type Box = { x: number; y: number; w: number; h: number };
type WS = { progress(): number; playing(): boolean; ready(): boolean; stage(): string; face(): Box | undefined; options(): { circles: { x: number; y: number; r: number; dx: number; dy: number }[]; headline: string; accent: string; word: string; lace: string; layers: Record<string, boolean> }; board(): Box };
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
    // read a copy, so the test's readbacks don't count against the board canvas
    const src = document.querySelector<HTMLCanvasElement>('.board canvas')!;
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d')!;
    g.drawImage(src, 0, 0);
    const d = g.getImageData(Math.round(c.width * x0), Math.round(c.height * y0), Math.round(c.width * (x1 - x0)), Math.round(c.height * (y1 - y0))).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] < 700) n++;
    return n / (d.length / 16);
  }, region);
}


test('first screen: the sample poster and a place for your photo inside a second, nothing playing', async ({ page }) => {
  const log = watch(page);
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.getByText('Drop your photo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try with sample' })).toBeVisible();
  await finished(page);
  expect(Date.now() - t0).toBeLessThan(3000);
  expect(await ws(page, (w) => w.playing())).toBe(false);
  expect(await ws(page, (w) => w.stage())).toBe('start');
  expect(await inked(page)).toBeGreaterThan(0.5);
  expect(await page.locator('.board .label').textContent()).toBe('Sample');
  await expect(page.locator('.tune')).toBeHidden();
  await page.screenshot({ path: resolve(SHOTS, 'workspace-start.png') });
  await page.getByRole('button', { name: 'Try with sample' }).click();
  expect(await ws(page, (w) => w.stage())).toBe('edit');
  await expect(page.locator('.tune')).toBeVisible();
  // no timeline in the product: arrows do nothing until a lens is picked
  await page.keyboard.press('ArrowLeft');
  expect(await ws(page, (w) => w.progress())).toBe(12);
  expect(log).toEqual([]);
});

/** Make a test photo in the page from a bundled one: scaled, cropped or darkened, as a JPEG. */
async function makePhoto(page: Page, o: { src: string; w: number; h: number; filter?: string }) {
  const b64 = await page.evaluate(async ({ src, w, h, filter }) => {
    const im = new Image(); im.src = src; await im.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    if (filter) g.filter = filter;
    const k = Math.max(w / im.naturalWidth, h / im.naturalHeight);
    g.drawImage(im, (w - im.naturalWidth * k) / 2, (h - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.85));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, o);
  return Buffer.from(b64, 'base64');
}

async function open(page: Page, file: { name: string; mimeType: string; buffer: Buffer } | string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open photo' }).click();
  await (await chooser).setFiles(file);
  await page.waitForTimeout(100);
  await page.waitForFunction(() => { const w = (window as unknown as { __ws: { ready(): boolean } }).__ws; return w.ready(); }, null, { timeout: 30_000 });
}

test('real photos: huge, tiny, dark, landscape, no face and a broken file all end on a poster or a clear message', async ({ page }) => {
  test.setTimeout(120_000);
  const log = watch(page);
  await page.goto('/');
  await finished(page);
  const portrait = '/photos/portrait-studio-short-hair.jpg';
  const cases = [
    { name: 'huge.jpg', src: portrait, w: 6000, h: 9000 },
    { name: 'tiny.jpg', src: portrait, w: 240, h: 360, toast: /small/ },
    { name: 'dark.jpg', src: '/photos/portrait-sunglasses-chair.jpg', w: 1200, h: 1500, filter: 'brightness(0.3)' },
    { name: 'landscape.jpg', src: '/photos/still-life-grapes.jpg', w: 1800, h: 1000 },
  ];
  for (const c of cases) {
    const t0 = Date.now();
    await open(page, { name: c.name, mimeType: 'image/jpeg', buffer: await makePhoto(page, c) });
    const ms = Date.now() - t0;
    const stage = await ws(page, (w) => w.stage());
    if (stage === 'face') await page.getByRole('button', { name: 'Done' }).click();
    expect(await ws(page, (w) => w.stage()), c.name).toBe('edit');
    expect(await inked(page), c.name).toBeGreaterThan(0.3);
    if (c.toast) await expect(page.locator('.toast')).toHaveText(c.toast);
    expect(ms, `${c.name} opens in ${ms} ms`).toBeLessThan(8000);
  }
  // the big one saves at print size too
  await open(page, { name: 'huge.jpg', mimeType: 'image/jpeg', buffer: await makePhoto(page, cases[0]) });
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  const png = readFileSync(await (await dl).path());
  expect(png.readUInt32BE(16)).toBe(2400);
  // a file that is not an image says so and leaves the poster as it was
  await open(page, { name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') });
  await expect(page.locator('.toast')).toHaveText(/Couldn't read that file/);
  expect(await ws(page, (w) => w.stage())).toBe('edit');
  expect(log).toEqual([]);
});

test('no face found: place the box by hand and the lenses follow it', async ({ page }) => {
  const log = watch(page);
  await page.goto('/');
  await finished(page);
  await open(page, resolve(ROOT, 'apps/web/public/photos/poster-grand-canyon-wpa.jpg'));
  expect(await ws(page, (w) => w.stage())).toBe('face');
  await expect(page.getByText('Drag the box onto the face')).toBeVisible();
  const before = await ws(page, (w) => w.face());
  const b = await ws(page, (w) => w.board());
  const box = await page.locator('.ws').boundingBox();
  const bx = await page.locator('.ov .box').boundingBox();
  const cx = bx!.x + bx!.width / 2, cy = bx!.y + bx!.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx, cy + 120, { steps: 5 }); await page.mouse.up();
  // drag the bottom right corner out
  const bx2 = await page.locator('.ov .box').boundingBox();
  await page.mouse.move(bx2!.x + bx2!.width, bx2!.y + bx2!.height); await page.mouse.down(); await page.mouse.move(bx2!.x + bx2!.width + 40, bx2!.y + bx2!.height + 40, { steps: 4 }); await page.mouse.up();
  await page.screenshot({ path: resolve(SHOTS, 'workspace-place-face.png') });
  void b; void box;
  await page.getByRole('button', { name: 'Done' }).click();
  const after = await ws(page, (w) => w.face());
  expect(after!.y).toBeGreaterThan(before!.y + 0.05);
  expect(after!.w).toBeGreaterThan(before!.w);
  expect(await ws(page, (w) => w.stage())).toBe('edit');
  // and again later from Tune
  await page.getByRole('button', { name: 'place face' }).click();
  expect(await ws(page, (w) => w.stage())).toBe('face');
  await page.keyboard.press('Escape');
  expect(await ws(page, (w) => w.face())).toEqual(after);
  expect(log).toEqual([]);
});

test('layers turn single parts of the poster off and on, and undo brings them back', async ({ page }) => {
  await page.goto('/?sample');
  await finished(page);
  const shot = () => page.locator('.board canvas').screenshot();
  const a = await shot();
  // lenses start off: a general texture tool, the lens layer is one a person turns on
  expect(await ws(page, (w) => w.options().layers.lenses)).toBe(false);
  await page.locator('.tune').getByRole('button', { name: 'lenses', exact: true }).click();
  expect(await ws(page, (w) => w.options().layers.lenses)).toBe(true);
  await expect(page.locator('.tune').getByRole('button', { name: 'lenses', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const b = await shot();
  expect(b.equals(a)).toBe(false);
  await page.keyboard.press('Meta+z');
  expect(await ws(page, (w) => w.options().layers.lenses)).toBe(false);
});

test('demo: the build shows the title and the photo inside the first second, console clean', async ({ page }) => {
  const log = watch(page);
  await page.goto('/?demo');
  await page.waitForTimeout(700);
  expect(await ws(page, (w) => w.playing())).toBe(true);
  expect(await ws(page, (w) => w.progress())).toBeLessThan(1);
  // the face is already sliding in on the right half
  expect(await inked(page, [0.6, 0, 1, 1])).toBeGreaterThan(0.25);
  await page.screenshot({ path: resolve(SHOTS, 'demo-opening.png') });
  expect(await page.locator('.board .label').textContent()).toBe('Artboard 1');
  expect(log).toEqual([]);
});

test('demo: the build plays every step and lands on the editable poster', async ({ page }) => {
  test.setTimeout(60_000);
  const log = watch(page);
  const seen = new Set<number>();
  await page.goto('/?demo');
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

test('demo: a click skips to the poster, arrows step through the build', async ({ page }) => {
  await page.goto('/?demo');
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
  await page.goto('/?sample');
  await finished(page);
  await page.locator('.tune').getByRole('button', { name: 'lenses', exact: true }).click();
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
  await page.goto('/?sample');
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

test('your own photo opens straight on its poster, Save exports 2400 x 3000', async ({ page }) => {
  test.setTimeout(90_000);
  const log = watch(page);
  await page.goto('/');
  await finished(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Drop your photo').click();
  await (await chooser).setFiles(resolve(ROOT, 'apps/web/public/photos/portrait-sunglasses-chair.jpg'));
  await page.waitForFunction(() => (window as unknown as { __ws: { stage(): string; ready(): boolean } }).__ws.stage() === 'edit' && (window as unknown as { __ws: { ready(): boolean } }).__ws.ready(), null, { timeout: 30_000 });
  expect(await ws(page, (w) => w.playing())).toBe(false);
  expect(await ws(page, (w) => w.progress())).toBe(12);
  await expect(page.locator('.tune')).toBeVisible();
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
  await page.goto('/?sample');
  await finished(page);
  await page.locator('#f-word').fill('Heatwave');
  await page.locator('#f-word').press('Tab');
  await page.getByRole('button', { name: 'copy link' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('?p=');
  await page.goto(link.replace(/^https?:\/\/[^/]+/, '') );
  await finished(page);
  expect(await page.evaluate(() => (window as unknown as { __ws: { options(): { word: string } } }).__ws.options().word)).toBe('Heatwave');
});

test('360 wide: the workspace stacks over Tune with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?sample');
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
  await page.goto('/?sample');
  await finished(page);
  await page.screenshot({ path: resolve(SHOTS, 'workspace.png') });
  await page.locator('.board canvas').screenshot({ path: resolve(SHOTS, 'poster.png') });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/');
  await finished(page);
  await page.screenshot({ path: resolve(SHOTS, 'workspace-start-360.png'), fullPage: true });
});

test('six steps of the build, side by side', async ({ page }) => {
  await page.setViewportSize({ width: 1880, height: 400 });
  await page.goto('/poster-lab.html?w=300&pick=1,2,3,5,6,11&t=0.85');
  await page.waitForFunction(() => (window as unknown as { __labDone?: boolean }).__labDone);
  await page.screenshot({ path: resolve(SHOTS, 'poster-steps.png'), clip: { x: 0, y: 0, width: 1880, height: 391 } });
});
