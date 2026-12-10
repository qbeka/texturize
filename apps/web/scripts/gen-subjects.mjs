// Bake detectSubject for the bundled sample photos, so the app's first print lands on the face
// without waiting for MediaPipe.   node scripts/gen-subjects.mjs   (needs the dev server on :5171)
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://localhost:5171/studio.html?nocache=1');
await p.waitForFunction(() => window.__app?.ready());
const n = await p.locator('.sample:not(.add)').count();
const out = {};
for (let i = 0; i < n; i++) {
  await p.locator('.sample:not(.add)').nth(i).click();
  await p.waitForTimeout(100);
  await p.waitForFunction(() => window.__app.ready());
  const { url, subject } = await p.evaluate(() => ({ url: window.__app.sourceUrl(), subject: window.__app.subject() }));
  out[url] = JSON.parse(JSON.stringify(subject, (_, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
}
await b.close();
writeFileSync(resolve(import.meta.dirname, '../src/subjects.json'), `{\n${Object.entries(out).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
console.log(Object.keys(out));
