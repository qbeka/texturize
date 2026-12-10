// Dev helper: capture the page at set times after load to check an opening.
//   node scripts/timeline.mjs <outDir> [width] [height] [ms,ms,...] [path]
import { chromium } from '@playwright/test';
const out = process.argv[2], W = +(process.argv[3]||1440), H = +(process.argv[4]||900);
const b = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
const p = await b.newPage({ viewport: { width: W, height: H } });
const errs = []; p.on('console', m => { if (m.type()==='error' || m.type()==='warning') errs.push(m.type()+': '+m.text()); }); p.on('pageerror', e => errs.push('pageerror: '+e.message));
const t0 = Date.now();
p.goto('http://localhost:5171' + (process.argv[6] ?? '/'));
for (const t of (process.argv[5]||'250,500,750,1000,1500,2000,3000').split(',').map(Number)) {
  const wait = t - (Date.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  await p.screenshot({ path: `${out}/t${t}.png` }).catch(()=>{});
}
console.log(errs.join('\n') || 'console clean');
await b.close();
