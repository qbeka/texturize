# Evidence

Every number here comes from a test or page in this repo. Machine: Apple M5 Pro, Chrome (Playwright `channel: 'chrome'`, ANGLE Metal). Raw output of the last run: `tests/perf.json`.

## Poster

| What | Result | Where |
|---|---|---|
| Demo build, 1440 × 900, first frame to reveal | 1010 frames, median **16.7 ms**, p95 16.7 ms, 1 frame over 20 ms (33.4 ms) | `tests/perf.spec.ts › the workspace build holds 60fps` |
| First screen | sample poster and drop target ready well inside 3 s, nothing playing | `tests/workspace.spec.ts › first screen` |
| Open a photo to finished poster, 1440 × 900 | 0.38 to 0.56 s for eight photos, including a 6000 × 9000 JPEG, a 240 px one, a dark one, landscapes and a broken file | `apps/web` flow walk with Playwright, and `tests/workspace.spec.ts › real photos` (bound 8 s) |
| Dragging, 60 drag steps | lens: max 16.8 ms a frame; photo: median 16.7 ms, one 83 ms frame on release while the relief rebuilds | Playwright rAF intervals |
| Demo build, first frame shows the photo | the face is part way in at 0.7 s | `tests/workspace.spec.ts › demo: the build shows the title` |
| Save from the workspace | 2400 × 3000 PNG | `tests/workspace.spec.ts › your own photo runs the build again` |
| CLI, 2400 × 3000 print, Node 22 | 1.25 s wall, including startup | `time node packages/texturize/dist/cli.js poster …` |
| CLI face guess against MediaPipe | IoU 0.72 (studio portrait), 0.41 (sunglasses) | `guessFace` against `apps/web/src/subjects.json` |

## Engine speed

`apps/web/lab.html?bench=1`, test `tests/perf.spec.ts › 4K render with a 5-layer stack`.

| What | Result |
|---|---|
| 3840×2160, 5 layers (gradient map, CMYK halftone, lace, paper, grain), render + GPU sync | median **12.1 ms** (12 runs, 11.7 to 12.8) |
| Same stack, 10 renders back to back, one sync | **11.7 ms** per frame |
| Same stack incl. full 33 MB pixel readback | 200 ms |
| 3840×2160, Photomontage (7 layers) | median 16.3 ms |
| 7680×4320 export, Photomontage, render + readback | 997 ms |

Round 1 measured 9.5 ms for the same stack; round 2 added mipmaps on grain and placed lace scans (13.2 ms); round 4 is 12.1 ms. The 8K figure varies run to run with readback (873 ms in round 2). Render + GPU sync is timed with a 1-pixel `readPixels` after the draw calls, which blocks until the GPU finishes.

## Live UI overlay cost

`apps/web/bench-live.html`, test `tests/perf.spec.ts › live UI overlay frame cost`. Six cards textured with Photomontage plus animated grain (two runs agree within 0.1 ms; the earlier run had one frame over 20 ms in each condition), a moving element forcing a new frame every vsync, 3 s each.

| | mean frame | p95 | frames over 20 ms | script per frame |
|---|---|---|---|---|
| No texture | 16.67 ms | 16.8 ms | 0 | 0.013 ms |
| Six textured cards | 16.67 ms | 16.7 ms | 0 | 0.010 ms |

Grain frame swap (`drawImage` of a cached bitmap): below the 0.1 ms timer resolution. One-off plate render: 10.9 to 14.9 ms per card (round 4 adds a text-hole mask for the tone surface) (surface, matted ink layers, keep-holes around text, 6 grain frames).

## UI motion

Test `tests/perf.spec.ts › app UI motion holds 60fps`: tab switches, layer expand/collapse and preset switches (which re-render the stage) for ~4.5 s: 255 frames, mean **16.67 ms**, p95 16.7 ms, max 16.8 ms, 0 frames over 20 ms. UI transitions are 140 to 260 ms springs (`cubic-bezier(0.32,0.72,0,1)`); `prefers-reduced-motion` turns them off.

## Determinism

Test `tests/engine.spec.ts › same seed gives identical pixels`: every library preset is rendered twice off-screen and hashed (FNV-1a over all bytes), then again after a page reload with a fresh WebGL context. All hashes match; changing the seed changes every hash.

## Preset schema

`packages/texturize/src/schema.test.ts` (vitest, 7 tests): every library preset and a non-default layer of every type survive `serialize → parse` unchanged; serialising twice is byte-identical; bad values clamp; unknown types and versions are rejected.

## Visual checks

`tests/engine.spec.ts › screenshot of every preset` writes one image per preset to `tests/screens/`. `tests/app.spec.ts` writes the app states, the export panes, the demo and three film frames, and asserts zero console errors on every page.

## Round 2 checks

- **Distinct looks**: `tests/engine.spec.ts › no two library looks are near-duplicates` renders every library look at 240 px on the portrait and computes pairwise SSIM (luma, 8 px windows). Highest pair: Riso Pink/Blue vs Film 400 at **0.79**; Riso Pink/Blue vs Riso Fluoro **0.72** (round 1 they were near-identical).
- **Subject detection**: `› subject detection finds the face and both eyes`: MediaPipe finds the face and both eyes on the bundled portrait (face box 0.32, 0.21, 0.44 × 0.29; eyes at y 0.30 and 0.31). Same check by eye on a second portrait and a poster in `tests/screens/` and the lab.
- **400% crops**: `› 400% crops of the print looks` writes nearest-neighbour 4× crops of nine looks to `tests/screens/zoom/` (riso FM dots, rosettes, Ben-Day flats, toner blobs, letterpress deboss, foil).
- **Readable live UI**: on `/demo/` the Photomontage card keeps every label, amount and button clear; cutouts relocate to clear space (`tests/screens/demo.png`).
- **Exports**: `tests/app.spec.ts` asserts the CSS export contains an SVG filter and the Code export names a library look (`preset="xerox"`).

## Round 3 checks

- **App export path**: the reviewer's square riso dots came from 1x export, where a unit is about 1 device px and grains were 1.7 px. Five looks were exported again through the app's own Export › 1x › Download PNG (1280×1920) and cropped at 400%: `tests/screens/gate.png` puts them next to the reviewer's real scans (riso, hot foil, plate dots). Riso grains are now at least 3.4 px with soft round edges, pink under blue prints purple, solids merge into a toothed film, and Fluoro keeps paper white in highlights. Foil has no lattice noise, only one light band and a 1px die edge, and letterpress has no per-dot bevel. I scored Riso Pink/Blue 7, Riso Fluoro 7, Gold Foil 7 and Letterpress 7 against the scans; the round 3 reviewer disagreed on riso and foil (4), see round 4.
- **Distinct looks**: pairwise SSIM over all 14 looks at 240 px. Highest pair: Gold Foil vs Film 400 at **0.761** (round 2: 0.79).
- **Cyanotype thumbnail**: at the library's `minUnit: 0.42` the brush coat keeps the image with a 4 to 9% margin (`tests/screens/cyanotype-thumb.png`).
- **Fold**: one continuous crease, no dashes (`tests/screens/photomontage.png`, 400% crop in `tests/screens/zoom/`).
- **No face**: on the poster, a still life and the UI card (`tests/screens/collage-no-face.png`), the circle rings the busiest spot and the strip takes the clearest band off detected text. On a 1440×900 marketing-page screenshot the headline, subline and nav were detected and the strip went to the empty band below them.
- **CSS export**: 1.6 to 4.1 KB per look (filter plus tiling grain, no baked plate), measured on `css-check.html` for 8 looks. It fits any layout (`tests/screens/css-export-check.png`).
- **Copy and chrome**: no helper notes in Export. Loop is disabled when nothing moves. Before/After chips show only while comparing. The procedural swatch is a hatched tile with no text.
- **Film**: frame 0 is the portrait, there is no static stretch, the foil close-up uses the new foil, a second portrait snaps into the same collage, and it ends on the held hero with only the wordmark and JSON chip. Autoplay: 894 frames, median 16.7 ms, p95 16.8 ms.

## Round 4 checks (final pass)

- **Cut and why**: Gold Foil is out of the library and the film. After three rounds it still read as a gradient fill next to a real hot-foil scan (reviewer 4/10), and a quick fix would not make it a mirror. The `foil` layer type remains. The library is 13 looks.
- **Kept after one more attempt**: Riso Pink/Blue and Riso Fluoro. The grain is now finer than a pixel, so each pixel shows a mottled ink density around the tone, as on a real riso tint. `tests/screens/gate.png` shows rows Newsprint, Riso Pink/Blue, Riso Fluoro and Letterpress, each next to the reviewer's Commons scan and at two output sizes (1280 and 2560 px wide, 400% crops). The light-skin riso tint now reads as a fine pink film like the scan, not scattered discs or slivers.
- **Newsprint tone**: on the portrait's cheeks at 1280 px (two 120×90 px patches), paper share is **31 to 37%** (pixels within 0.09 RGB of the measured paper colour) and near-black is **0%** (round 3: 4% paper, 29 to 34% near-black on the reviewer's image). That is still under the reviewer's 45% target, because the soft dot edges count as ink in this measure.
- **Distinct looks**: the highest SSIM pair over the 13 looks is Film 400 vs Cyanotype at **0.737**.
- **Preview equals export**: `tests/app.spec.ts › stage preview matches the engine render for every library preset` compares the stage canvas with an off-screen render at the same size for every preset: mean abs diff under 2/255. It fails on the round 3 code (scans not loaded) and passes now.
- **Live card**: no tone screen behind or through any text line, and the chart is a no-go zone. On `/demo/` the red disc and the slice move to clear space or step back when there is none (`tests/screens/demo.png`).
- **CSS export**: 1.3 to 3.8 KB per look. The filter runs on a background copy and on graphics only, so all text in `tests/screens/css-export-check.png` is unfiltered.
- **Film**: 13.5 s, 406 frames, **17.5 MB** (H.264 CRF 18, yuv420p, BT.709), passes the banding check on 8 sampled frames, no pointer (asserted), no hold without motion, posters rendered at 2× and shown at 1:1 (no moiré at 1:1). Autoplay p95 16.8 ms.
- **Tests**: 18/18 Playwright, 7/7 vitest.
