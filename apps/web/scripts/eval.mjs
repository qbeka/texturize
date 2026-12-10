// Dev helper: node scripts/eval.mjs <url> <waitGlobal> <js-expression>
import { chromium } from '@playwright/test';
const [url, waitFor, expr] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
p.on('pageerror', (e) => console.log('pageerror:', e.message));
await p.goto(url);
if (waitFor) await p.waitForFunction((g) => window[g], waitFor, { timeout: 110000 });
console.log(JSON.stringify(await p.evaluate(expr), null, 1));
await b.close();
