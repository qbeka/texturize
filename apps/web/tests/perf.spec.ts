import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { waitGlobal, watchConsole, ROOT } from './helpers';

const out: Record<string, unknown> = {};

test('4K render with a 5-layer stack', async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto('/lab.html?bench=1');
  const r = await waitGlobal<{ median: number; readbackMs: number }>(page, '__labDone');
  out.engine = r;
  expect(r.median).toBeLessThan(100);
  expect(errors).toEqual([]);
});

test('live UI overlay frame cost', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1100 });
  await page.goto('/bench-live.html');
  const r = await waitGlobal<{ baseline: { meanMs: number; over20: number }; textured: { meanMs: number; over20: number } }>(page, '__bench', 60_000);
  out.live = r;
  expect(r.textured.meanMs).toBeLessThan(r.baseline.meanMs + 1);
  expect(r.textured.over20).toBeLessThanOrEqual(r.baseline.over20 + 2);
});

test('app UI motion holds 60fps (tabs, layer expand, preset switch)', async ({ page }) => {
  await page.goto('/studio.html');
  await page.waitForFunction(() => (window as unknown as { __app?: { thumbs: () => boolean } }).__app?.thumbs(), null, { timeout: 60_000 });
  await page.evaluate(() => {
    const w = window as unknown as { __iv: number[]; __run: boolean };
    w.__iv = []; w.__run = true;
    let last = 0;
    const step = (t: number) => { if (last) w.__iv.push(t - last); last = t; if (w.__run) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('l'); await page.waitForTimeout(250);
    await page.keyboard.press('['); await page.waitForTimeout(300);
    await page.keyboard.press('['); await page.waitForTimeout(300);
    await page.keyboard.press('g'); await page.waitForTimeout(250);
    await page.keyboard.press(String(i + 2)); await page.waitForTimeout(300);
  }
  const iv = await page.evaluate(() => { const w = window as unknown as { __iv: number[]; __run: boolean }; w.__run = false; return w.__iv; });
  const s = [...iv].sort((a, b) => a - b);
  const r = { frames: iv.length, meanMs: +(iv.reduce((a, b) => a + b, 0) / iv.length).toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2), over20: iv.filter((x) => x > 20).length, maxMs: +s[s.length - 1].toFixed(1) };
  out.uiMotion = r;
  expect(r.meanMs).toBeLessThan(18);
});

test('the workspace build holds 60fps from the first frame to the reveal', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const w = window as unknown as { __iv: number[]; __steps: number[] };
    w.__iv = []; w.__steps = [];
    let last = 0;
    const step = (t: number) => {
      if (last) { w.__iv.push(t - last); w.__steps.push(Math.floor((window as unknown as { __ws?: { progress(): number } }).__ws?.progress() ?? -1)); }
      last = t;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  await page.goto('/?demo');
  await page.waitForFunction(() => (window as unknown as { __ws?: { progress(): number } }).__ws?.progress() === 12, null, { timeout: 40_000 });
  const { iv, steps } = await page.evaluate(() => { const w = window as unknown as { __iv: number[]; __steps: number[] }; return { iv: w.__iv, steps: w.__steps }; });
  // from the first frame the build is on screen; the frames before the module loads are not ours
  const from = steps.findIndex((x) => x >= 0);
  const run = iv.slice(from);
  const s = [...run].sort((a, b) => a - b);
  const r = { frames: run.length, medianMs: +s[Math.floor(s.length / 2)].toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2), over20: run.filter((x) => x > 20).length, maxMs: +s[s.length - 1].toFixed(1) };
  out.workspaceBuild = r;
  expect(r.medianMs).toBeLessThan(17.5);
  expect(r.over20).toBeLessThan(run.length * 0.02);
});

test.afterAll(() => {
  writeFileSync(resolve(ROOT, 'tests/perf.json'), JSON.stringify({ date: new Date().toISOString(), ...out }, null, 2));
});
