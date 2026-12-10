# texturize plan

## Goal
A poster you make from your own photo: drop it in and the finished poster is there at once, every part of it editable and exportable at print size. The reel-style build, step by step on an artboard with a cursor, is a demo at `/?demo`. Underneath it, the studio: one WebGL2 engine that makes photos, posters and live web UI look printed.

## Research notes

How the best tools get a print look, and what I take from each.

- **Photoshop poster workflow** (the inspiration reel: fashion portrait, lace masks, inverted cutouts, red line accents, magazine/pop look). The look is a stack: tone reduction (gradient map or duotone), a screen (halftone, Bitmap mode diffusion), layer masks made from real textures (lace scans), selective inversions, hand-placed accents, then paper and grain on top in Multiply/Overlay. So the engine is a layer stack with blend modes and masks, not a single filter.
- **Real AM halftone** is threshold-array screening: an imagesetter compares each device pixel's tone against a spot function tiled on a rotated grid. The classic Euclidean spot `(cos 2pi x + cos 2pi y)/4 + 0.5` gives round dots that touch at 50% and invert above it. CMYK uses 15/75/0/45 degree screens, which produces the rosette. Realism comes from dot gain (midtone spread), slightly ragged dot edges (ink on fibre) and density variation, not from perfect circles.
- **FM / stochastic screening** and **riso grain** are blue-noise thresholding. Riso duplicators render grey with an error-diffusion-like grain, each drum lands with up to ~1 mm misregistration, solids show ink starvation (streaky low density along the drum direction) and pinholes. Overprints behave like multiply (transparent soy inks).
- **Ink separation for spot inks**: work in optical density (Beer-Lambert), `D = -log(reflectance)`. Each ink has a density vector; solving `D_target = sum(a_i * D_ink_i)` by least squares gives physically plausible amounts for 2 or 3 arbitrary inks (pink + blue riso, red + black screenprint). Much better than mapping channels.
- **Photocopy/xerox**: steep contrast with spatially uneven exposure, toner speckle in whites and dropouts in blacks, edges that fatten (toner bleed), drum streaks, generation loss.
- **Film grain**: grain is a function of exposure. It peaks in the midtones and shadows and fades in clipped highlights, is not uniform white noise, has a size (dye clouds), and is mostly luminance with a little chroma. Animated grain flickers per frame (12 to 24 fps); for video export it stays deterministic per frame index.
- **Dither**: blue noise (void-and-cluster) looks natural, Bayer looks digital/retro. From the smooth-gradients skill: mix in Oklab, dither last after encoding, float intermediates, triangular +-1 level output dither, keep the pattern still when recorded.
- **Shader tools** (Paper.design shaders, Unicorn Studio, Spline): uniforms with a few well-named sliders per effect, seeded noise, and presets that are small JSON. Paper.design's halftone exposes per-channel flood/gain for misregistration, which I mirror as per-ink offsets.
- **Pure CSS fallback**: SVG filters can do a real halftone (luma + tiled radial dot via feImage/feTile + arithmetic composite + steep transfer = threshold), duotone (feComponentTransfer tables), misregistration (feOffset per channel) and grain (feTurbulence). These run on DOM in every browser.

## Poster decisions
- **Product first, demo apart**: the staged build is a pleasure to watch once and a wait every time after, so `/` opens on the sample poster beside a drop target and never plays it. The build steps live on as layer toggles in Tune.
- **No dead ends on import**: anything over 4096 px is scaled down before detection and drawing, a photo under 1200 px renders with a note that the print will look soft, a file that isn't an image says so and leaves the poster alone, and a photo with no face found opens a box to drag onto the face. A skin-tone guess places that box when it lands near the middle; otherwise it starts centred.
- **Canvas2D, not the WebGL engine**: the poster is a fixed composition with type, clipped lenses and a relief, all of which Canvas2D does directly, and it runs unchanged in Node through `@napi-rs/canvas` for the CLI. Every canvas comes from a `createCanvas` factory.
- **The build is a pure function of `{ step, t }`**: twelve steps from the title card to the reveal. The workspace drives `t` from a clock, the Tune bar scrubs it, and tests and the lab draw any state directly.
- **Filet lace**: the damask ornament is rasterised onto a 40 × 40 cell grid, which reads as crochet at poster scale and stays crisp at print size. The museum scans stay as choices, and your own scan goes through the same levels and mask.
- **Relief, not lace**: as in the reel, the lace becomes a mask with 0% fill and only its emboss survives. A fine and a broad blur of the mask give the height, lit from the top left, split into a screen highlight and a multiply shadow, and masked to the subject so a white backdrop stays clean.
- **No stalls**: the relief, grain and dots build a few milliseconds per frame from generators while the earlier steps play, so the build holds 60 fps (EVIDENCE.md).
- **Lenses in face widths**: each lens stores its centre and radius as fractions of the sheet, and the face offset inside it in face widths, so a new photo lands the eyes in the lenses without retuning.
- **Ink follows the ground**: type over a dark part of the photo switches to light ink.
- **Share codes** hold only what differs from the defaults, base64url, and are sanitised on the way in. The photo and your own scan stay on your machine.
- **Workspace UI** follows the dark Tune panel from mini-editor on a pure white page, with mm rulers measured off the 8 × 10 in sheet.
- **CLI face guess**: MediaPipe doesn't run in Node, so the CLI guesses the face from skin tone, dropping the darker skin-coloured pixels (hair) with an Otsu split. On the two bundled portraits its box overlaps MediaPipe's by IoU 0.72 and 0.41, and `--face` overrides it.

## Studio decisions
- **Units**: every size is in "units" where the shorter image side is 1000 units. Thumbnails, the editor and an 8K export all look the same. Below ~2 device px per halftone cell the screen fades to its average tone so thumbnails don't alias.
- **Determinism**: all noise is integer-hashed (pcg3d) from unit-space lattice coordinates plus the preset seed plus layer index. No `Math.random` in rendering. Animated layers add the frame index to the seed. Same seed and size gives identical pixels (tested).
- **Pipeline**: source texture, then each layer is one full-screen pass that reads the previous result (with mipmaps for cell-sized blur), computes its effect and composites with its own blend mode, opacity and seed. Ping-pong RGBA16F targets, RGBA8 above 4K to fit 8K in memory. Final pass dithers to 8 bit.
- **Blend modes**: print-shop names map to standard math: Knockout (normal), Overprint (multiply), Screen, Overlay, Soft light, Hard light, Darken, Lighten, Color burn, Color dodge, Linear burn, Difference, Exclusion, Luminosity.
- **Live UI** (`texturize(el, preset)` and `<texture-surface>`): first version put every content-independent layer on one multiply plate, which turned coloured ink (red lines, red paper) black when stacked under the tone filter. Final split: tone layers (halftone, riso, duotone, xerox, dither, screenprint, emboss) compile to one SVG filter on the element; surface layers (paper, fabric, texture) render once into a canvas under the content; ink layers (lace, lines, dust) render on white and on black, are difference-matted into a true RGBA plate and sit above with normal blending, so colours stay exact; grain renders on mid grey and uses `overlay`, with a few pre-rendered frames cycled for animation; cutouts become clip-path polygons using `backdrop-filter: invert(1)` with a torn white rim. The overlay has no `overflow:hidden` or radius, since either makes a backdrop root and kills the invert. Zero per-frame shader work (measured in EVIDENCE.md).
- **Lace**: the procedural lace looked cartoonish next to real lace, so presets use museum scans (CC0) through a derived mask (`scripts/make-lace-masks.py`: blur-subtract background, stretch levels). Procedural lace stays as the offline fallback.
- **Paper**: presets use the ambientCG/Wikimedia paper scans with the procedural fibre, fold and crease on top; the scan supplies real tooth, the procedural part supplies the fold placement.
- **CSS fallback**: thresholded noise uses `fractalNoise` stretched to the full 0..1 range through a colour matrix, which reads like blue-noise dither instead of turbulence speckle.
- **Video loop**: frame-by-frame render via WebCodecs (H.264 into MP4, VP9 into WebM) with mp4-muxer/webm-muxer, so it is deterministic and not real-time capture. Grain is still per frame inside one loop, and the loop seams because frame N wraps to frame 0.
- **App stack**: Vite + vanilla TypeScript, no framework. The panel is small and the canvas is WebGL, so a framework buys nothing. Inter (OFL) and Geist Mono (OFL) via fontsource.
- **Look**: light warm-white ground, black grotesk, 1px hairlines, a mono label style for numbers, one accent (print red) used only for the active state. Reference screenshots taken of ramp.com, emilkowal.ski and paper.design before designing.
- **Library**: curated presets in `packages/texturize/src/presets.ts`, thumbnails rendered on the user's own image. Real CC0 scans (paper, card, newsprint, lace, fabric) via ambientCG, Poly Haven, Wikimedia, Met Open Access, listed in ASSETS.md. Every texture slot also has a procedural fallback so the engine works with zero assets.
- **Imports**: images (as the canvas source, or as a texture source for paper/lace/fabric/texture layers), preset JSON (paste or file). Imported textures are kept in memory only; preset JSON references them by key.

## Scope
Engine layers: halftone (AM CMYK, mono dots, lines, FM), riso (2-3 inks), xerox, screenprint, grain, dither (blue noise, Bayer), paper (scan + procedural fibre/tooth, fold, crease), lace (mask, ink, invert), fabric, duotone/gradient map, cutout (rect, ellipse, strip, torn; invert, knockout, tint, shadow), lines (rules, frame, circle, marks, underline), emboss/letterpress, foil (gold, silver, holo), dust, texture (imported image).

App: drop/open image, library grid, layer list (toggle, reorder, delete, add), a few sliders per layer, seed, drag compare, export PNG (1x to 8K), MP4/WebM loop, CSS, preset JSON, web component snippet. Keyboard-first.

Demo `/demo/`: portrait before/after drag compare, and a live UI card textured with the same preset JSON. `?film=1` runs a 15 s scripted sequence on a steppable clock and sets `window.__filmDone`.

Tests: schema round-trip (vitest), determinism (Playwright, pixel hash on two renders and two page loads), screenshots of every preset, console-error checks.

## Not doing
- Raster capture of arbitrary live DOM into WebGL (html2canvas style). Too slow per frame; the SVG filter path covers live UI.
- Persisting imported textures inside preset JSON (keys only).

## Round 2 decisions (after review r1)
- **Riso**: dropped the smoothed blue-noise threshold (it made worms). Ink is now an FM screen of round dots on a jittered lattice, each switched on by its blue-noise rank (`fmDots`); dots merge into solids, no square texels. Paper went to white `#f9f7f2`. Shadows always overprint both drums. Fluoro is now fluorescent pink + yellow with a tone separation, so it reads as its own look (SSIM test keeps every pair under 0.9).
- **Foil**: rebuilt as a mirror: a soft studio environment (two softboxes, dark floor) sampled along the reflection of a gently waving sheet, roll grooves stretching highlights, a crisp 1px die edge, no noise inside. `tilt: [x, y]` moves the reflection, so pointer tilt makes it glint. The emboss layer is no longer used by any preset.
- **Letterpress**: new layer. A halftone (or solid) plate debossed into the sheet, raking light on the impression walls, crushed tooth inside, starved ink on tooth peaks and a squeeze ring at edges.
- **Specks**: toner, dust, pinholes and screenprint voids are soft irregular blobs from `specks()`; dust hairs wander and taper.
- **Halftone**: `flats` (Ben-Day tints before screening), `kStart` (black only in deep shadows for Pop Dots) and `density` (muddy newsprint shadows).
- **Lace**: scans are not seamless, so they are placed once per region (cover-fit, clamped, soft edge) instead of mirror-tiled. Invert keeps hue. `avoidFace` keeps lace off the face.
- **Subject-aware collage**: `texturize/subject` runs MediaPipe face detection and selfie segmentation once per image (CPU delegate, lazy-loaded; models in `/models`, wasm served from the package). A saliency pass is the fallback. Cutouts (`anchor: eyes | face | subject`) and the circle (`anchor: face`) follow it.
- **Live UI**: content stays readable. Tone filters go only on text-free parts, cutouts move to the nearest spot that clears every text box (shrinking, else dropped), and ink plates get soft holes around text.
- **API**: public entry is `Texturizer`, `texturize`, `toCSS`, `PRESETS`, `presetByName` (throws, lists names), `parsePreset`, `serializePreset`. Editor helpers moved to `texturize/internal`. Scans ship in the package with a generated index; the default resolver points at them.
- **Exports**: CSS bakes the plate (lace, lines, dust, paper pieces) into a PNG drawn by `::after`. Code export names library looks (`preset="photomontage"`) and puts edited looks in one JSON script tag.

## Round 3 decisions (after review r2)
- **Riso**: the app exported at 1x where a unit is about 1 px, so FM dots were 1.7 px and read as square texels. Grains now have a 3.4 device px floor with a soft edge, a broad density drift over every tone, merge into a toothed film in solids, and later drums print as a translucent film so pink under blue is purple. Fluoro uses a lighter tone curve so highlights stay paper white.
- **Foil**: no value noise anywhere. A few long analytic sheet waves at low gain bend one diagonal highlight band that slides with tilt; gold stays gold at its peak. The die mask drops small features by area so only real shapes are stamped.
- **Letterpress**: no per-dot normals. Ink dots spread with a soft, ragged edge and a darker squeeze rim; the deboss is computed from the blurred tone at shape level and lit by one raking light.
- **Gate**: each of the three was checked at 400% against the reviewer's real scans in the app's own 1x export (`tests/screens/gate.png`). All three kept.
- **Paper**: brush-coat margins are measured on a 1000-unit short side, so thumbnails keep the image. The fold is one continuous crease, no dashed crack.
- **No face**: `detectSubject` adds `text` (edge-map line detection), `focus` (busiest non-text spot) and `band` (clearest strip position near the focus, off text). The strip uses `band`, the circle rings `focus`, and with a subject but no focus the circle is skipped.
- **CSS export**: dropped the baked plate. CSS ships only the filter and a tiling grain (1.6 to 4 KB) and respects any layout; collage pieces stay in canvas and live modes.
- **API**: `render` and `renderPixels` take a name like `renderAsync`. The segmenter model is pinned to version 1.
- **Live UI**: `svg, canvas, img, [role=img]` are kept clear by default.

## Round 4 decisions (after review r3, final pass)
- **Cut**: Gold Foil leaves the library. Three rounds in it still read as a gradient fill next to a real hot-foil scan. The `foil` layer type stays for anyone who wants it. The library has 13 looks.
- **Riso, kept**: the master's grain is finer than a pixel at print size, so each pixel now shows an ink density jittering around the tone (blue noise at about 1 px, amplitude following tone), with a ±15% density drift and a translucent second drum. It reads as the real riso tint at 400%. On very large outputs the grain resolves into soft specks.
- **Newsprint**: press tone curve (cmy^1.6) so highlights open to paper, dot gain 0.10, black from 45%, soft dot edges, process inks take 12% of the paper colour, greyer stock.
- **Pop Dots**: with flats, each dot takes its tone from its own cell centre, so a flat step never cuts through a dot.
- **Film 400 / dust**: hairs are 0.6 to 1.4 px, soft and mid-tone, and dust stays off faces.
- **Live UI**: the tone screen runs on a copy of the paper with a CSS mask that opens soft holes behind each text line box (masks apply after filters, so no fringe). Keep zones are the exact line boxes, not their full-width blocks. Charts, images and `[role=img]` are no-go zones for collage pieces, which shrink to 40% and then skip.
- **Images with text**: lace avoiding the face also avoids detected text, rules and rings break at text, free cutouts move off text (shared `place.ts`), and a text-heavy image gets no ring.
- **CSS export**: the filter goes on `::before` (a copy of the background) and on graphics, so text and controls stay sharp.
- **App**: the stage waits for its scans (preview equals export, tested per preset), sizes read Original / 2K / 4K / 8K by pixel count.
