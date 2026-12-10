import { describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  Poster, POSTER_DEFAULTS, POSTER_STEPS, decodePosterOptions, encodePosterOptions, sanitizePosterOptions,
  type CanvasLike,
} from './index.js';
import { guessFace, main } from '../cli.js';

const create = (w: number, h: number) => createCanvas(w, h) as unknown as CanvasLike;

describe('share codes', () => {
  it('round-trip only what differs from the defaults', () => {
    const o = { ...POSTER_DEFAULTS, headline: 'Late summer in the city', accent: '#1d4fd8' };
    const code = encodePosterOptions(o);
    expect(code).not.toMatch(/[+/=]/);
    expect(decodePosterOptions(code)).toEqual({ headline: 'Late summer in the city', accent: '#1d4fd8' });
    expect(encodePosterOptions(POSTER_DEFAULTS)).toBe(encodePosterOptions({ ...POSTER_DEFAULTS }));
  });

  it('survive non-latin text', () => {
    const code = encodePosterOptions({ ...POSTER_DEFAULTS, word: 'Sonnenbrand é 日' });
    expect(decodePosterOptions(code).word).toBe('Sonnenbrand é 日');
  });

  it('ignore junk and clamp numbers', () => {
    expect(decodePosterOptions('not a code')).toEqual({});
    const o = sanitizePosterOptions({ relief: 40, grain: -3, accent: 'red', evil: '<script>', headline: 'x'.repeat(999) });
    expect(o.relief).toBeLessThanOrEqual(1);
    expect(o.grain).toBeGreaterThanOrEqual(0);
    expect(o.accent).toBeUndefined();
    expect('evil' in o).toBe(false);
    expect(o.headline!.length).toBeLessThanOrEqual(120);
  });

  it('keep layer toggles and a face far inside a lens', () => {
    const o = { ...POSTER_DEFAULTS, layers: { ...POSTER_DEFAULTS.layers, lenses: false } };
    o.circles = [{ ...o.circles[0], dx: -1.2 }, o.circles[1]];
    const back = decodePosterOptions(encodePosterOptions(o));
    expect(back.layers!.lenses).toBe(false);
    expect(back.layers!.pen).toBe(true);
    expect(back.circles![0].dx).toBe(-1.2);
    expect(sanitizePosterOptions({ layers: { grain: 'no', dots: false } }).layers).toEqual({ ...POSTER_DEFAULTS.layers, dots: false });
  });
});

describe('layout', () => {
  it('keeps the copy, words and tiles on the sheet at any print size', () => {
    for (const W of [400, 1000, 2400]) {
      const H = W * 1.25;
      const p = new Poster({ createCanvas: create });
      const L = p.layout(W, H);
      for (const b of [L.copy, ...L.words, ...L.tiles]) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(W);
        expect(b.y + b.h).toBeLessThanOrEqual(H);
      }
      expect(L.copy.headline.length).toBeLessThanOrEqual(3);
      expect(L.circles).toHaveLength(2);
    }
  });

  it('wraps a long headline instead of running off the sheet', () => {
    const p = new Poster({ createCanvas: create, options: { headline: 'The longest headline anyone has ever set on a poster like this' } });
    const L = p.layout(1000, 1250);
    expect(L.copy.headline.length).toBeGreaterThan(1);
  });
});

describe('draw', () => {
  it('renders every step without a photo and with one', () => {
    const photo = createCanvas(300, 400), g = photo.getContext('2d');
    g.fillStyle = '#d9a68a'; g.fillRect(0, 0, 300, 400);
    const p = new Poster({ createCanvas: create });
    const out = createCanvas(200, 250);
    p.draw(out as unknown as CanvasLike, { step: 0, t: 0.5 });
    p.setPhoto(photo as unknown as CanvasImageSource, { face: { x: 0.3, y: 0.2, w: 0.4, h: 0.3 } });
    for (let s = 0; s < POSTER_STEPS.length; s++) p.draw(out as unknown as CanvasLike, { step: s, t: 0.6 });
    p.draw(out as unknown as CanvasLike);
    const d = out.getContext('2d').getImageData(100, 60, 1, 1).data;
    expect(d[0]).toBeGreaterThan(d[2]);
  });

  it('is the same picture for the same seed', () => {
    const shot = (seed: number) => {
      const p = new Poster({ createCanvas: create, options: { seed } });
      const out = createCanvas(160, 200);
      p.draw(out as unknown as CanvasLike);
      return out.toBuffer('image/png').toString('base64');
    };
    expect(shot(3)).toBe(shot(3));
    expect(shot(3)).not.toBe(shot(4));
  });
});

describe('cli', () => {
  it('guesses a face from skin under a darker band of hair', () => {
    const w = 60, h = 80, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inFace = Math.hypot((x - 30) / 12, (y - 30) / 15) < 1;
      const hair = y < 18 && Math.abs(x - 30) < 16;
      const [r, g, b] = hair ? [110, 70, 50] : inFace ? [225, 175, 150] : [245, 245, 245];
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
    }
    const f = guessFace(px, w, h).face!;
    expect(f.x + f.w / 2).toBeCloseTo(0.5, 1);
    expect(f.y).toBeGreaterThan(0.12);
    expect(f.y).toBeLessThan(0.3);
    expect(guessFace(new Uint8ClampedArray(w * h * 4).fill(250), w, h)).toEqual({});
  });

  it('writes a print-size PNG', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'texturize-'));
    const out = join(dir, 'p.png');
    const photo = resolve(__dirname, '../../../../apps/web/public/photos/portrait-studio-short-hair.jpg');
    await main(['poster', photo, '-o', out, '--width', '600', '--word', 'Heatwave', '--accent', '1d4fd8', '--off', 'tiles,grain']);
    const png = readFileSync(out);
    expect(png.readUInt32BE(16)).toBe(600);
    expect(png.readUInt32BE(20)).toBe(750);
  }, 30_000);
});
