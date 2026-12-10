// Poster lab: /poster-lab.html?w=1000 renders the finished poster; &steps=1 renders every build step, &pick=1,4,6 only those.
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/geist-mono';
import { Poster, POSTER_STEPS, drawFilet } from 'texturize/poster';
import SUBJECTS from './subjects.json';

const q = new URLSearchParams(location.search);
const W = Number(q.get('w') ?? 1000), H = Math.round((W * 5) / 4);
const url = q.get('img') ?? '/photos/portrait-studio-short-hair.jpg';
async function main() {
  await Promise.all(['700 20px "Inter Variable"', 'italic 800 20px "Inter Variable"', '400 20px "Geist Mono Variable"'].map((f) => document.fonts.load(f)));
  const im = new Image(); im.src = url; await im.decode();
  const poster = new Poster();
  poster.setPhoto(im, (SUBJECTS as unknown as Record<string, never>)[url]);
  if (q.get('lace')) {
    const l = new Image(); l.src = `/textures/lace/${q.get('lace')}.webp`; await l.decode();
    poster.setLace('scan', l); poster.set({ lace: 'scan', laceScale: 10 });
  }
  if (q.get('mask')) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    drawFilet((w: number, h: number) => Object.assign(document.createElement('canvas'), { width: w, height: h }) as never, c as never, { cell: Number(q.get('cell') ?? 12) * W / 1000, seed: 7 });
    document.body.append(c);
    (window as unknown as Record<string, unknown>).__labDone = true;
    return;
  }
  const pick = q.get('pick')?.split(',').map(Number);
  const states = q.get('steps') || pick
    ? POSTER_STEPS.map((_, i) => ({ step: i, t: q.get('t') ? Number(q.get('t')) : 1 })).filter((s) => !pick || pick.includes(s.step))
    : [{ step: 11, t: 1 }];
  const t0 = performance.now();
  for (const s of states) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    poster.draw(c, s);
    document.body.append(c);
  }
  (window as unknown as Record<string, unknown>).__ms = performance.now() - t0;
  (window as unknown as Record<string, unknown>).__labDone = true;
}
main();
