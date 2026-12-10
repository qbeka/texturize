"""Derive clean luminance masks from the lace scans (threads white, ground black).
Local background is removed with a large blur, then levels are stretched.
Writes <slug>.mask.webp next to each scan. Run: python3 scripts/make-lace-masks.py"""
import glob, os
from PIL import Image, ImageFilter, ImageOps
import numpy as np

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'packages', 'texturize', 'textures', 'lace')
for f in sorted(glob.glob(os.path.join(root, '*.webp'))):
    if f.endswith(('.thumb.webp', '.mask.webp', '.height.webp')):
        continue
    im = ImageOps.grayscale(Image.open(f))
    a = np.asarray(im, dtype=np.float32) / 255.0
    bg = np.asarray(im.filter(ImageFilter.GaussianBlur(48)), dtype=np.float32) / 255.0
    hp = a - bg
    lo, hi = np.percentile(hp, 35), np.percentile(hp, 99.3)
    m = np.clip((hp - lo) / max(hi - lo, 1e-3), 0, 1)
    # also keep absolute brightness so solid cloth areas stay white
    ab = np.clip((a - np.percentile(a, 40)) / max(np.percentile(a, 99.5) - np.percentile(a, 40), 1e-3), 0, 1)
    out = np.clip(0.6 * m + 0.6 * ab, 0, 1) ** 1.2
    Image.fromarray((out * 255).astype(np.uint8)).save(f.replace('.webp', '.mask.webp'), quality=88)
    print('mask', os.path.basename(f))
