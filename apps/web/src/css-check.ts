// Pure CSS/SVG fallback check: the exported snippet applied to plain DOM, no WebGL.
import '@fontsource-variable/inter';
import '@fontsource-variable/geist-mono';
import { toCSS, presetByName } from 'texturize';
import { CARD_CSS, CARD_HTML } from './ui-card';

const st = document.createElement('style'); st.textContent = CARD_CSS; document.head.append(st);
const names = ['Photomontage', 'Riso Pink and Blue', 'Xerox', 'Newsprint', 'Screenprint', 'Dither', 'Letterpress', 'Lace'];
const g = document.getElementById('g')!;
async function main() {
for (const n of names) {
  // what the app's CSS export produces: filter + tiling grain, no baked plate
  const out = toCSS(presetByName(n), { size: 700 });
  (window as unknown as { __cssBytes: Record<string, number> }).__cssBytes ??= {};
  (window as unknown as { __cssBytes: Record<string, number> }).__cssBytes[n] = out.svg.length + out.css.length;
  const host = document.createElement('div');
  host.innerHTML = out.svg;
  document.body.append(host);
  const s = document.createElement('style'); s.textContent = out.css; document.head.append(s);
  const fig = document.createElement('figure');
  fig.innerHTML = `<div class="uicard ${out.className}" style="width:464px">${CARD_HTML}</div><figcaption>${n}${out.skipped.length ? ' · skipped ' + out.skipped.join(', ') : ''}</figcaption>`;
  g.append(fig);
}
await document.fonts.ready;
(window as unknown as { __ready: boolean }).__ready = true;
}
void main();
