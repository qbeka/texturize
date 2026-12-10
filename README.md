# texturize

One WebGL2 engine that makes photos, posters and live web UI look printed: riso, halftone, photocopy, screenprint, letterpress, grain, dither, paper, lace and collage cutouts that find the face, as a small JSON layer stack.

![Vogue Collage on a portrait and a UI card](tests/screens/demo.png)

## Run

```bash
pnpm install
pnpm dev            # app on http://localhost:5171, demo on /demo/, film on /demo/?film=1
pnpm test           # unit tests + Playwright (Chrome)
pnpm build
```

## App

Drop or paste an image (or press ⌘O). The library renders every look on your image. Layers lets you toggle, reorder and tune each layer. Drag across the canvas to compare, or hold Space for the original. Export a PNG up to 8K, an MP4/WebM grain loop, a CSS version, the preset JSON or a web component snippet. Press ? for every shortcut.

## Engine

```ts
import { Texturizer } from 'texturize';
import { detectSubject } from 'texturize/subject';

const tx = new Texturizer();
tx.setSource(image);
await tx.renderAsync('vogue-collage', { subject: await detectSubject(image) });
document.body.append(tx.canvas);

// off-screen, any size up to the GPU limit, top row first
const { data } = tx.renderPixels('vogue-collage', { width: 7680, height: 4320 });
```

Size defaults to the image. Every render method takes a preset object or a library name. `subject` (face, eyes and subject box from MediaPipe, plus text lines and a focus point from an edge map) lets the eye strip, circle and lace land on the person, and on photos without a face keeps the strip off text. `detectSubject` fetches the MediaPipe wasm from jsDelivr and pinned models from Google unless you pass `wasmBase` and `modelBase` (the app serves both locally). `tilt: [x, y]` moves the light on letterpress and the foil layer.

A preset is plain JSON:

```json
{
  "version": 1, "name": "Riso Pink/Blue", "seed": 11,
  "layers": [
    { "type": "riso", "params": { "inks": ["#ff48b0", "#0078bf"], "misreg": 3, "grain": 1.7 } },
    { "type": "paper", "params": { "texture": "paper/paper-cold-press", "tint": "#f9f7f2" } }
  ]
}
```

Sizes are in units where the short side is 1000, so a thumbnail and an 8K export match. Same seed, same pixels. The CC0 paper, fabric and lace scans ship in the package.

## Live UI

```html
<script type="module">import 'texturize/element';</script>
<texture-surface preset="vogue-collage" mode="backdrop" animate>
  <!-- your UI -->
</texture-surface>
```

`preset` takes a library name, `#id` of a JSON script tag, or a `.json` URL. In code: `texturize(element, preset)`. Text and controls stay readable: tone layers filter only text-free parts, collage pieces move off content, and lace and lines open around it. Nothing runs per frame except a grain frame swap. `toCSS(preset)` returns a WebGL-free SVG filter and a tiling grain, a few KB, that fits any layout. Collage pieces need the canvas or live mode.

## Files

- `packages/texturize` engine, presets, CSS export, live UI, subject detection, scans
- `apps/web` app, `/demo/`, lab and benchmark pages, Playwright tests
- `PLAN.md` decisions, `EVIDENCE.md` measurements, `ASSETS.md` licences
