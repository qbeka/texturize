import './demo.css';
import { Texturizer, PRESETS, presetByName, texturize, type Preset, type Subject } from 'texturize';
import { LAYERS, slugOf, hasPreset } from 'texturize/internal';
import { detectSubject } from 'texturize/subject';
import { resolveTexture } from './assets';
import { CARD_CSS, CARD_HTML } from './ui-card';
import { h, icon } from './ui/dom';

const qs = new URLSearchParams(location.search);
const FILM = qs.get('film') === '1';
const MANUAL = qs.get('clock') === 'manual';
const PORTRAIT = '/photos/portrait-studio-short-hair.jpg';
// presets come and go in the library; only show the ones that exist
const CHIPS = ['Photomontage', 'Letterpress', 'Riso Pink and Blue', 'Xerox', 'Newsprint', 'Screenprint', 'Lace'].filter(hasPreset);

// ------------------------------------------------------------------ shared
const subjects = new WeakMap<HTMLImageElement, Promise<Subject | undefined>>();
/** Face and subject box for collage placement, detected once per image. */
export function subjectFor(img: HTMLImageElement): Promise<Subject | undefined> {
  let s = subjects.get(img);
  if (!s) {
    s = detectSubject(img, { wasmBase: '/mediapipe', modelBase: '/models' }).catch(() => undefined);
    subjects.set(img, s);
  }
  return s;
}

export async function loadPortrait(): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = PORTRAIT;
  await img.decode();
  return img;
}

function injectCardCss() {
  const style = document.createElement('style');
  style.textContent = CARD_CSS;
  document.head.append(style);
}

// ------------------------------------------------------------------ page
async function page() {
  let presetName = CHIPS[0];
  let split = 0.5;
  const tx = new Texturizer({ resolveTexture, preserveDrawingBuffer: true });
  const photo = await loadPortrait();
  const subject = await subjectFor(photo);
  await document.fonts.ready;
  tx.setSource(photo);

  const beforeCv = h('canvas', { class: 'before' });
  const afterCv = tx.canvas as HTMLCanvasElement;
  afterCv.classList.add('after');
  const splitA = h('div', { class: 'split' }, h('div', { class: 'knob' }, icon.arrows()));
  const frame = h('div', { class: 'frame cmp', role: 'slider', tabindex: '0', 'aria-label': 'Compare photo', 'aria-valuemin': '0', 'aria-valuemax': '100' }, beforeCv, afterCv, splitA);

  const tcard = h('div', { class: 'uicard', html: CARD_HTML, 'aria-hidden': 'true' });
  const plain = h('div', { class: 'uicard plain', html: CARD_HTML });
  const splitB = h('div', { class: 'split' }, h('div', { class: 'knob' }, icon.arrows()));
  const stack = h('div', { class: 'ui-stack cmp' }, tcard, plain, splitB);
  const fit = h('div', { class: 'card-fit' }, stack);

  const title = h('h1', null, presetName);
  const meta = h('p', { class: 'meta' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Preset' },
    CHIPS.map((n) => h('button', { class: 'chip', 'aria-pressed': String(n === presetName), onclick: () => select(n) }, n)));
  const file = h('span', { class: 'file' }, h('i'), `${slugOf(presetName)}.json`);

  document.getElementById('demo')!.append(h('div', { class: 'd' },
    h('header', null,
      h('a', { class: 'mark', href: '/' }, h('i'), 'texturize'),
      h('a', { class: 'open', href: '/studio.html' }, 'Open studio')),
    h('main', null,
      h('div', { class: 'head' }, h('div', null, title, meta), chips),
      h('div', { class: 'pair' },
        h('figure', { class: 'plate' }, h('div', { class: 'well' }, frame), h('figcaption', null, h('span', null, 'Photo'), h('span', null, 'portrait-studio.jpg'))),
        file,
        h('figure', { class: 'plate' }, h('div', { class: 'well ui' }, fit), h('figcaption', null, h('span', null, 'Interface'), h('span', null, 'card.html')))))));

  // compare
  function applySplit(s: number) {
    split = Math.min(1, Math.max(0, s));
    afterCv.style.clipPath = `inset(0 0 0 ${split * 100}%)`;
    plain.style.clipPath = `inset(-40px ${(1 - split) * 100}% -40px -40px)`;
    splitA.style.left = splitB.style.left = `${split * 100}%`;
    frame.setAttribute('aria-valuenow', String(Math.round(split * 100)));
  }
  for (const el of [frame, stack]) {
    let drag = false;
    const at = (e: PointerEvent) => { const r = el.getBoundingClientRect(); applySplit((e.clientX - r.left) / r.width); };
    el.addEventListener('pointerdown', (e) => { drag = true; el.setPointerCapture(e.pointerId); at(e); });
    el.addEventListener('pointermove', (e) => { if (drag) at(e); });
    el.addEventListener('pointerup', () => { drag = false; });
    el.addEventListener('pointercancel', () => { drag = false; });
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') applySplit(split + (e.key === 'ArrowLeft' ? -0.05 : 0.05));
    const n = Number(e.key);
    if (n >= 1 && n <= CHIPS.length) select(CHIPS[n - 1]);
  });

  // layout: the photo fills its well, the card scales to the same visual height
  let cardW = 0, cardH = 0, cardScale = 1;
  function layout() {
    const well = frame.parentElement!;
    const ws = getComputedStyle(well);
    const aw = well.clientWidth - parseFloat(ws.paddingLeft) - parseFloat(ws.paddingRight);
    const ah = well.clientHeight - parseFloat(ws.paddingTop) - parseFloat(ws.paddingBottom);
    const s = Math.min(aw / photo.naturalWidth, ah / photo.naturalHeight);
    const w = Math.round(photo.naturalWidth * s), hh = Math.round(photo.naturalHeight * s);
    frame.style.width = `${w}px`;
    frame.style.height = `${hh}px`;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    beforeCv.width = Math.round(w * dpr);
    beforeCv.height = Math.round(hh * dpr);
    const ctx = beforeCv.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 0, 0, beforeCv.width, beforeCv.height);
    cardW = tcard.offsetWidth; cardH = tcard.offsetHeight;
    const uw = fit.parentElement!;
    const us = getComputedStyle(uw);
    const bw = uw.clientWidth - parseFloat(us.paddingLeft) - parseFloat(us.paddingRight);
    const bh = uw.clientHeight - parseFloat(us.paddingTop) - parseFloat(us.paddingBottom);
    const narrow = matchMedia('(max-width: 860px)').matches;
    cardScale = narrow ? Math.min(bw / cardW, 1.1) : Math.min(bw / cardW, Math.max(bh, hh) / cardH, 1.25);
    fit.style.width = `${Math.round(cardW * cardScale)}px`;
    fit.style.height = `${Math.round(cardH * cardScale)}px`;
    stack.style.transform = `scale(${cardScale.toFixed(4)})`;
  }

  let handle: ReturnType<typeof texturize> | null = null;
  let token = 0;
  async function render() {
    const my = ++token;
    const p: Preset = presetByName(presetName);
    await tx.loadTextures(p);
    if (my !== token) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    tx.render(p, { width: Math.round(frame.clientWidth * dpr), height: Math.round(frame.clientHeight * dpr), subject });
    title.textContent = p.name;
    file.lastChild!.textContent = `${slugOf(p.name)}.json`;
    meta.textContent = `${p.layers.filter((l) => l.enabled).length} layers, seed ${p.seed}`;
    chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === p.name)));
    const liveDpr = Math.min(3, dpr * Math.max(1, cardScale));
    if (!handle) { handle = texturize(tcard, p, { mode: 'backdrop', resolveTexture, dpr: liveDpr }); await handle.ready; }
    else await handle.update(p);
  }
  function select(n: string) { if (n !== presetName) { presetName = n; render(); } }

  layout();
  applySplit(split);
  await render();
  let raf = 0;
  new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { layout(); render(); }); }).observe(document.body);
  const w = window as unknown as Record<string, unknown>;
  w.__demoReady = true;
  w.__demo = { select, split: () => split, layers: () => presetByName(presetName).layers.map((l) => l.name ?? LAYERS[l.type]?.label) };
}

// ------------------------------------------------------------------ boot
async function boot() {
  injectCardCss();
  if (FILM) {
    const { runFilm } = await import('./film');
    await runFilm({ manual: MANUAL, subjectFor, loadPortrait });
  } else await page();
}
boot().catch((e) => console.error(e));
export { PRESETS };
