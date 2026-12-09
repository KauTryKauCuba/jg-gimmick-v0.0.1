#!/usr/bin/env python3
"""Turn a hand-print image (dark ink on a white background) into the scanner's hand mask.

The output is a white PNG whose transparency follows the ink: the scanner tints it
(teal when idle, glowing mint when scanned), so the original ink colour doesn't matter.

Usage:
    python3 scripts/make-hand-mask.py <input image> [output png]

Default output: src/assets/hand-print.png
Needs Pillow:  pip3 install pillow
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops

WIDTH = 1000          # output width in px (plenty for the 1080px-wide Sunmi screen)
WHITE_LEVEL = 246     # paper: this light or lighter becomes fully transparent
INK_LEVEL = 92        # ink: this dark or darker becomes fully opaque
FADE = 0.10           # fade the bottom 10% (wrist) into the scanner


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / 'src/assets/hand-print.png'

    im = Image.open(src).convert('RGB')
    r, g, b = im.split()
    darkest = ImageChops.darker(ImageChops.darker(r, g), b)

    span = WHITE_LEVEL - INK_LEVEL
    alpha = darkest.point(lambda v: max(0, min(255, round((WHITE_LEVEL - v) * 255 / span))))

    # Crop to the hand (ink only), with a little padding.
    box = darkest.point(lambda v: 255 if v < 200 else 0).getbbox()
    if not box:
        sys.exit('No ink found: is the background white?')
    pad = round(max(im.size) * 0.015)
    box = (max(0, box[0] - pad), max(0, box[1] - pad), min(im.width, box[2] + pad), min(im.height, box[3] + pad))
    alpha = alpha.crop(box)

    h = round(alpha.height * WIDTH / alpha.width)
    alpha = alpha.resize((WIDTH, h), Image.LANCZOS)

    # Soft fade at the bottom.
    fade_px = round(h * FADE)
    grad = Image.new('L', (1, h), 255)
    for y in range(h - fade_px, h):
        t = (y - (h - fade_px)) / fade_px
        grad.putpixel((0, y), round(255 * (1 - t) ** 1.5))
    alpha = ImageChops.multiply(alpha, grad.resize((WIDTH, h)))

    mask = Image.new('RGBA', (WIDTH, h), (255, 255, 255, 0))
    mask.putalpha(alpha)
    out.parent.mkdir(parents=True, exist_ok=True)
    mask.save(out, optimize=True)
    print(f'Saved {out} ({WIDTH}x{h}), cropped from {box} of {im.size}')


if __name__ == '__main__':
    main()
