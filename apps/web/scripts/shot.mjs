// Dev helper: node scripts/shot.mjs <url> <out.png> [width] [height] [waitGlobal] [fullPage]
import { chromium } from '@playwright/test';
const [url, out, w = '1440', h = '900', waitFor = '', full = ''] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +(process.env.DPR ?? 1) });
const errs = [];
p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(`${m.type()}: ${m.text()}`); });
p.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
await p.goto(url, { waitUntil: 'load' });
if (waitFor) {
  const v = await p.waitForFunction((g) => window[g], waitFor, { timeout: 110000 }).then((r) => r.jsonValue()).catch((e) => 'timeout ' + e.message);
  console.log('wait:', JSON.stringify(v));
} else await p.waitForTimeout(1500);
await p.screenshot({ path: out, fullPage: !!full });
if (errs.length) console.log(errs.join('\n'));
await b.close();
