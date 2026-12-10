import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { portraitUrl, waitGlobal, watchConsole, ROOT } from './helpers';

type Hashes = Record<string, { a: string; b: string; other: string }>;

test('same seed gives identical pixels, a new seed changes them', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto(`/lab.html?hash=1&w=480&img=${portraitUrl()}`);
  const first = await waitGlobal<Hashes>(page, '__labDone');
  expect(Object.keys(first).length).toBeGreaterThanOrEqual(13);
  for (const [name, h] of Object.entries(first)) {
    expect(h.a, `${name} repeat`).toBe(h.b);
    expect(h.other, `${name} new seed`).not.toBe(h.a);
  }
  // a fresh page (new GL context, new compile) reproduces the same pixels
  await page.reload();
  await page.evaluate(() => { (window as unknown as Record<string, unknown>).__labDone = undefined; });
  await page.goto(`/lab.html?hash=1&w=480&img=${portraitUrl()}`);
  const second = await waitGlobal<Hashes>(page, '__labDone');
  for (const name of Object.keys(first)) expect(second[name].a, `${name} across loads`).toBe(first[name].a);
  expect(errors).toEqual([]);
});

test('screenshot of every preset', async ({ page }) => {
  const errors = watchConsole(page);
  const dir = resolve(ROOT, 'tests/screens');
  mkdirSync(dir, { recursive: true });
  await page.setViewportSize({ width: 900, height: 1200 });
  await page.goto(`/lab.html?w=880&img=${portraitUrl()}&subject=1`);
  const times = await waitGlobal<Record<string, number>>(page, '__labDone');
  const figs = page.locator('figure');
  const n = await figs.count();
  expect(n).toBe(Object.keys(times).length);
  for (let i = 0; i < n; i++) {
    const name = (await figs.nth(i).locator('figcaption').textContent())!.replace(/\s+\d+ms$/, '');
    await figs.nth(i).locator('canvas').screenshot({ path: resolve(dir, `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`) });
  }
  expect(errors).toEqual([]);
});

test('no two library looks are near-duplicates (SSIM < 0.9)', async ({ page }) => {
  await page.goto(`/lab.html?ssim=1&w=240&img=${portraitUrl()}&subject=1`);
  const r = await waitGlobal<{ max: { a: string; b: string; ssim: number } }>(page, '__labDone', 120_000);
  expect(r.max.ssim, `${r.max.a} vs ${r.max.b}`).toBeLessThan(0.9);
});

test('subject detection anchors the eye strip on a face', async ({ page }) => {
  await page.goto(`/lab.html?w=400&preset=Vogue%20Collage&img=${portraitUrl()}&subject=1`);
  await waitGlobal(page, '__labDone', 120_000);
  const s = await page.evaluate(() => (window as unknown as { __subject: { face?: unknown; eyes?: number[][] } }).__subject);
  expect(s.face).toBeTruthy();
  expect(s.eyes!.length).toBe(2);
});

test('400% crops of the print looks', async ({ page }) => {
  const dir = resolve(ROOT, 'tests/screens/zoom');
  mkdirSync(dir, { recursive: true });
  await page.setViewportSize({ width: 1700, height: 1400 });
  for (const [name, cx, cy] of [['Riso Pink/Blue', 0.45, 0.3], ['Riso Fluoro', 0.45, 0.3], ['Newsprint', 0.45, 0.3], ['Pop Dots', 0.5, 0.32], ['Xerox', 0.45, 0.25], ['Screenprint', 0.45, 0.3], ['Letterpress', 0.45, 0.3], ['Film 400', 0.45, 0.3]] as const) {
    await page.goto(`/lab.html?w=1600&preset=${encodeURIComponent(name)}&img=${portraitUrl()}&subject=1&zoom=4&cx=${cx}&cy=${cy}`);
    await waitGlobal(page, '__labDone', 120_000);
    await page.locator('figure canvas').first().screenshot({ path: resolve(dir, `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-400.png`) });
  }
});
