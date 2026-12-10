# texturize

![The first screen: the sample poster and a place for your photo](tests/screens/workspace-start.png)

Drop a photo and you get a print-ready textured poster of it straight away, with the lace relief, two lenses, pen marks, type and damask tiles all yours to change

## Run

```bash
pnpm install
pnpm dev            # http://localhost:5171
pnpm test           # unit tests and Playwright in Chrome
```

## Make yours

Drop, paste or pick a photo, or press Try with sample. The finished poster renders in well under a second, even from a 6000 px original, which gets scaled to 4096 px on the way in. When the detector finds no face, a box comes up for you to drag onto it, and place face in Tune brings it back any time.

![Placing the face by hand on a photo without one](tests/screens/workspace-place-face.png)

Drag a lens or its rim, drag the face inside a picked lens by the dot on it, or drag anywhere else to move the photo, with magenta guides snapping to the centre, the other lens and the face. Double-click the type to edit it. Tune holds the headline, body and vertical word, the accent colour, the lace (filet, three CC0 museum scans or a scan of your own), relief, dots and grain, the lens sizes, the photo framing, and layer toggles for each part of the poster. ⌘Z undoes and ? lists the shortcuts.

![Editing your own photo](tests/screens/workspace-own-photo.png)

⌘S saves a 2400 × 3000 PNG, 8 × 10 in at 300 dpi. Copy link puts your settings in the URL, and preset json saves a file you can drop back in or hand to the CLI. Your photo never leaves your machine.

## Demo

[`/?demo`](http://localhost:5171/?demo) plays the poster being built step by step on the artboard, cursor, menus and all, in about seventeen seconds.

![The demo building the poster](tests/screens/poster-demo.gif)

## CLI

texturize isn't on npm, so build it from this repo first

```bash
pnpm install && pnpm --filter texturize build
pnpm poster me.jpg -o me-poster.png
pnpm poster me.jpg --headline "Late summer in the city" --word Heatwave --accent "#1d4fd8" --lace needle
pnpm poster me.jpg --preset me-poster.json --off tiles,grain
```

It renders through @napi-rs/canvas with the bundled Inter and Geist Mono, about 1.3 s for a print on an M-series Mac. A skin-tone guess frames the face, and `--face x,y,w,h` (fractions of the photo) puts it right when the guess is off. `pnpm poster --help` lists the rest.

## In code

```ts
import { Poster } from 'texturize/poster';
import { detectSubject } from 'texturize/subject';

const poster = new Poster({ options: { headline: 'Late summer in the city', accent: '#1d4fd8' } });
poster.setPhoto(image, await detectSubject(image));

const canvas = Object.assign(document.createElement('canvas'), { width: 2400, height: 3000 });
poster.draw(canvas);                       // the finished poster
poster.draw(canvas, { step: 6, t: 0.5 });  // halfway through the lenses
```

It's plain Canvas2D, so it also runs in Node when you pass `createCanvas`. Load Inter Variable and Geist Mono Variable on the page, or pass your own stacks in `fonts: { sans, mono }`. `encodePosterOptions` and `decodePosterOptions` read and write the share codes, and the same seed always draws the same grain and stitches.

## Studio

The texture engine underneath lives at `/studio.html`, a WebGL2 layer stack of riso, halftone, photocopy, screenprint, letterpress, grain, dither, paper, lace and cutouts, with PNG, video, CSS and web component export.

```ts
import { Texturizer } from 'texturize';
import { detectSubject } from 'texturize/subject';

const tx = new Texturizer();
tx.setSource(image);
await tx.renderAsync('photomontage', { subject: await detectSubject(image) });
```

```html
<script type="module">import 'texturize/element';</script>
<texture-surface preset="photomontage" mode="backdrop" animate>
  <!-- your UI -->
</texture-surface>
```

## Files

- `packages/texturize` the poster, the engine, the CLI, presets, live UI, subject detection, scans and fonts
- `apps/web` the workspace, the studio, `/demo/`, lab pages and Playwright tests
- `PLAN.md` decisions, `EVIDENCE.md` measurements, `ASSETS.md` licences
