// Live UI overlay cost: frame timing with six textured cards (animated grain) vs none.
import '@fontsource-variable/inter';
import { texturize, presetByName, type LiveHandle } from 'texturize';
import { CARD_CSS, CARD_HTML } from './ui-card';
import { resolveTexture } from './assets';

const qs = new URLSearchParams(location.search);
const PRESET = qs.get('preset') ?? 'Vogue Collage';
const st = document.createElement('style'); st.textContent = CARD_CSS; document.head.append(st);
const g = document.getElementById('g')!;
const cards = Array.from({ length: 6 }, () => { const c = document.createElement('div'); c.className = 'uicard'; c.innerHTML = CARD_HTML; g.append(c); return c; });
const mover = document.getElementById('mover')!;

function measure(ms: number): Promise<{ frames: number; meanMs: number; p95Ms: number; over20: number; scriptMs: number }> {
  return new Promise((res) => {
    const iv: number[] = [];
    let last = 0, start = 0, script = 0;
    const step = (t: number) => {
      const s0 = performance.now();
      mover.style.transform = `translate(${(t / 4) % 1200}px, ${300 + Math.sin(t / 300) * 200}px)`;
      script += performance.now() - s0;
      if (!start) start = t;
      if (last) iv.push(t - last);
      last = t;
      if (t - start < ms) requestAnimationFrame(step);
      else {
        const s = [...iv].sort((a, b) => a - b);
        res({ frames: iv.length, meanMs: +(iv.reduce((a, b) => a + b, 0) / iv.length).toFixed(2), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(2), over20: iv.filter((x) => x > 20).length, scriptMs: +(script / iv.length).toFixed(3) });
      }
    };
    requestAnimationFrame(step);
  });
}

async function run() {
  await document.fonts.ready;
  const base = await measure(3000);
  const preset = structuredClone(presetByName(PRESET)!);
  // turn on animated grain so the plate cycles frames
  if (!preset.layers.some((l) => l.type === 'grain')) preset.layers.push({ type: 'grain', enabled: true, opacity: 1, blend: 'normal', params: { amount: 0.3, size: 1.1, color: 0.1, response: 'film', animate: true } });
  preset.layers.forEach((l) => { if (l.type === 'grain' || l.type === 'dust') l.params.animate = true; });
  const t0 = performance.now();
  const handles: LiveHandle[] = cards.map((c) => texturize(c, preset, { mode: 'backdrop', animate: true, resolveTexture }));
  await Promise.all(handles.map((h) => h.ready));
  const setupMs = performance.now() - t0;
  await new Promise((r) => setTimeout(r, 300));
  const live = await measure(3000);
  const draw = handles.map((h) => h.stats.drawMs);
  const plate = handles.map((h) => h.stats.lastRenderMs);
  (window as unknown as { __bench: unknown }).__bench = {
    preset: PRESET, cards: cards.length, cardSize: `${cards[0].offsetWidth}x${cards[0].offsetHeight}`, dpr: devicePixelRatio,
    baseline: base, textured: live,
    plateSetupMs: +setupMs.toFixed(1), plateRenderMsPerCard: plate.map((x) => +x.toFixed(1)),
    cycleDrawMs: +(draw.reduce((a, b) => a + b, 0) / draw.length).toFixed(3),
  };
}
run();
