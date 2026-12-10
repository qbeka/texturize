// A red damask tile drawn from curves: a rosette, acanthus leaves and scrolls on the diagonals, a
// fleur on each edge that meets its neighbour, quarter rosettes in the corners. Drawn on one eighth of
// the tile and mirrored, then printed in two inks with a little misregistration and ink starvation.
import { ctx2d, mixHex, rng, type CanvasLike, type CreateCanvas, type Ctx } from './canvas.js';

function eighth(g: Ctx, bold: number) {
  // all coordinates in tile units: centre (0,0), edge at 0.5. `bold` also strokes every fill, which
  // filet needs so no shape is thinner than a mesh cell.
  const P = (f: () => void) => { g.beginPath(); f(); g.fill(); if (bold) { g.lineWidth = bold; g.stroke(); } };
  // rosette petal pointing along +x
  P(() => { g.moveTo(0.04, 0); g.bezierCurveTo(0.08, 0.06, 0.16, 0.05, 0.19, 0); g.bezierCurveTo(0.16, -0.05, 0.08, -0.06, 0.04, 0); });
  // acanthus leaf on the diagonal with two side lobes
  g.save(); g.rotate(Math.PI / 4);
  P(() => { g.moveTo(0.22, 0); g.bezierCurveTo(0.26, 0.07, 0.36, 0.08, 0.44, 0); g.bezierCurveTo(0.36, -0.08, 0.26, -0.07, 0.22, 0); });
  P(() => { g.moveTo(0.27, 0.02); g.bezierCurveTo(0.27, 0.09, 0.31, 0.13, 0.36, 0.12); g.bezierCurveTo(0.33, 0.09, 0.31, 0.05, 0.27, 0.02); });
  g.restore();
  // scroll: a curl from the axis up toward the leaf
  g.lineWidth = Math.max(0.022, bold); g.lineCap = 'round';
  g.beginPath();
  g.moveTo(0.21, 0.0);
  g.bezierCurveTo(0.3, 0.02, 0.33, 0.12, 0.27, 0.15);
  g.bezierCurveTo(0.23, 0.17, 0.21, 0.12, 0.25, 0.1);
  g.stroke();
  // fleur at the edge midpoint: half of a three-lobed bud that the next tile completes
  P(() => { g.moveTo(0.5, 0); g.bezierCurveTo(0.44, 0.0, 0.38, 0.03, 0.36, 0.0); g.bezierCurveTo(0.39, 0.06, 0.45, 0.07, 0.5, 0.055); });
  P(() => { g.arc(0.45, 0.09, 0.022, 0, Math.PI * 2); });
  // corner quarter rosette
  P(() => { g.moveTo(0.5, 0.5); g.bezierCurveTo(0.5, 0.42, 0.44, 0.38, 0.38, 0.4); g.bezierCurveTo(0.4, 0.44, 0.42, 0.48, 0.5, 0.5); });
  P(() => { g.arc(0.41, 0.41, 0.014, 0, Math.PI * 2); });
}

/** Draw the 8-fold ornament at the current transform (tile units, centred). */
export function ornament(g: Ctx, bold = 0) {
  for (let k = 0; k < 4; k++) for (const m of [1, -1]) {
    g.save(); g.rotate((k * Math.PI) / 2); g.scale(1, m); eighth(g, bold); g.restore();
  }
  // centre: a ring and a pip
  g.beginPath(); g.arc(0, 0, 0.05, 0, Math.PI * 2); g.fill();
}

export interface DamaskOptions { size: number; ink: string; seed: number; paper?: string }

/** One printed damask tile, `size` px square. */
export function damaskTile(create: CreateCanvas, o: DamaskOptions): CanvasLike {
  const S = Math.max(8, Math.round(o.size));
  const c = create(S, S), g = ctx2d(c);
  const r = rng(o.seed);
  const ground = o.ink, light = mixHex(o.ink, '#ffe9dc', 0.5), deep = mixHex(o.ink, '#2a0806', 0.35);
  g.fillStyle = ground; g.fillRect(0, 0, S, S);
  // a darker pass sits under the ornament, a hair off register
  for (const [col, dx, dy, a] of [[deep, 0.012, 0.01, 0.9], [light, 0, 0, 1]] as const) {
    g.save();
    g.translate(S * (0.5 + dx), S * (0.5 + dy)); g.scale(S, S);
    g.fillStyle = col; g.strokeStyle = col; g.globalAlpha = a;
    ornament(g);
    g.restore();
  }
  // the border rules
  g.strokeStyle = light; g.lineWidth = Math.max(1, S * 0.012);
  g.strokeRect(S * 0.035, S * 0.035, S * 0.93, S * 0.93);
  // ink starvation: the light ink skips on the paper's tooth
  const im = g.getImageData(0, 0, S, S), d = im.data;
  const [gr, gg, gb] = ground.startsWith('#') ? [parseInt(ground.slice(1, 3), 16), parseInt(ground.slice(3, 5), 16), parseInt(ground.slice(5, 7), 16)] : [200, 40, 40];
  for (let i = 0; i < d.length; i += 4) {
    const n = r();
    if (n < 0.06) { const t = 0.35 + r() * 0.4; d[i] += (gr - d[i]) * t; d[i + 1] += (gg - d[i + 1]) * t; d[i + 2] += (gb - d[i + 2]) * t; }
    else if (n > 0.985) { d[i] = Math.min(255, d[i] + 30); d[i + 1] = Math.min(255, d[i + 1] + 24); d[i + 2] = Math.min(255, d[i + 2] + 20); }
  }
  g.putImageData(im, 0, 0);
  return c;
}
