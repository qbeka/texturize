# texturize

![The poster workspace with the finished poster and the Tune panel](tests/screens/workspace.png)

Open the app and the poster builds itself on an artboard in about seventeen seconds, then stays yours to edit

![Six steps of the build](tests/screens/poster-steps.png)

## Run

```bash
pnpm install
pnpm dev            # http://localhost:5171
pnpm test           # unit tests and Playwright in Chrome
```

## Your poster

Drop, paste or pick a photo and the build plays again on your face. Click the artboard to skip ahead, or step through the build with the arrow keys.

On the finished poster you can drag a lens or its rim, drag the face inside a picked lens by the dot on it, and drag anywhere else to move the photo, with magenta guides snapping to the centre, the other lens and the face. Double-click the type to edit it. Tune holds the headline, body, vertical word and title, the accent colour, the lace (filet, three CC0 museum scans or a scan of your own), relief, dots and grain.

⌘S saves a 2400 × 3000 PNG, 8 × 10 in at 300 dpi. Copy link puts your settings in the URL, and preset json saves a file you can drop back in or hand to the CLI. A and B in Tune flip between the plain photo and the poster.

## CLI

texturize isn't on npm, so build it from this repo first

```bash
pnpm install && pnpm --filter texturize build
pnpm poster me.jpg -o me-poster.png
pnpm poster me.jpg --headline "Late summer in the city" --word Heatwave --accent "#1d4fd8" --lace needle
pnpm poster me.jpg --preset me-poster.json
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
