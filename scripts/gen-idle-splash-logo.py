#!/usr/bin/env python3
"""Regenerate the IDLE splash logo from the Hub logo (G8L-211 idle-splash).

Input : scripts/idle-splash-src/hub-icon-512.png (g8land-hub public/app-icon/icon-512.png, read-only copy)
Output: ops/ro-stack/dashboard/app-icon/idle-icon-512.png (512) and idle-splash.webp (320, same as Hub splash.webp)
Run   : python scripts/gen-idle-splash-logo.py [--check]   (--check regenerates in memory and compares)
The golden "Hub" word is erased (colour mask + inpaint) and redrawn as "IDLE" with the same look:
heavy sans, vertical gold gradient, thin dark outline, purple offset shadow, same cap height/baseline, right aligned.
"""
import sys, json
from pathlib import Path
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'scripts/idle-splash-src/hub-icon-512.png'
OUT = ROOT / 'ops/ro-stack/dashboard/app-icon'
FONT = 'C:/Windows/Fonts/ariblk.ttf'
CAP_TOP, BASELINE, RIGHT = 391, 434, 506     # measured on the Hub logo: H cap top / baseline / right edge of "b"
SHADOW = (5, 5, 5)                            # dx, dy, blur-free copy; matches the Hub purple drop
SS = 4
CX, CY, R = 0.502 * 512, 0.445 * 512, 0.402 * 512   # wafer circle (same numbers as splash.js)

def erase_hub(im):
    a = np.array(im.convert('RGB')).astype(int)
    h, w, _ = a.shape
    yy, xx = np.mgrid[0:h, 0:w]
    roi = (xx >= 350) & (yy >= 380) & (yy <= 452)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    gold = (r > 120) & (r - b > 70) & (r >= g) & (g > b)
    dark_edge = (r > 40) & (r < 110) & (g < r) & (b < r + 10) & (r - b > -5) & (g > 25) & (r - b >= -10) & ~(b > 90)
    purple = (b > 80) & (b - g > 45) & (r > 50) & (r < 160)
    outside = (xx - CX) ** 2 + (yy - CY) ** 2 > (R + 5) ** 2
    mask = roi & (gold | (outside & (purple | dark_edge)))
    mask = cv2.dilate(mask.astype(np.uint8) * 255, np.ones((5, 5), np.uint8))
    out = cv2.inpaint(a.astype(np.uint8), mask, 3, cv2.INPAINT_TELEA)
    # outside the wafer the background is the flat base colour: snap near-bg inpaint noise to it
    bg = np.array([30, 18, 56])
    near = outside & roi & (np.abs(out.astype(int) - bg).sum(-1) < 60) & (mask > 0)
    out[near] = bg
    return Image.fromarray(out).convert('RGBA')

def gold_gradient(height):
    stops = [(0, (255, 235, 100)), (.12, (252, 214, 70)), (.5, (200, 150, 20)), (.62, (208, 158, 18)), (1, (232, 180, 28))]
    col = np.zeros((height, 3))
    for y in range(height):
        t = y / max(1, height - 1)
        for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
            if t0 <= t <= t1:
                k = (t - t0) / (t1 - t0); col[y] = [c0[i] + (c1[i] - c0[i]) * k for i in range(3)]; break
    return col

def draw_idle(base):
    cap = BASELINE - CAP_TOP
    probe = ImageFont.truetype(FONT, 200)
    size = round(200 * cap / (probe.getbbox('H')[3] - probe.getbbox('H')[1]) * SS) // SS
    font = ImageFont.truetype(FONT, size * SS)
    box = font.getbbox('IDLE', anchor='ls')           # left, top, right, bottom relative to baseline origin
    W, H = 512 * SS, 512 * SS
    ox = RIGHT * SS - box[2]
    oy = BASELINE * SS
    glyph = Image.new('L', (W, H), 0)
    ImageDraw.Draw(glyph).text((ox, oy), 'IDLE', font=font, fill=255, anchor='ls')
    outline = glyph.filter(ImageFilter.MaxFilter(2 * SS * 1 + 1))                  # ~1px dark outline
    shadow = Image.new('L', (W, H), 0); shadow.paste(outline.filter(ImageFilter.MaxFilter(SS + 1)), (SHADOW[0] * SS, SHADOW[1] * SS))
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    def put(mask, rgb): layer.paste(Image.new('RGBA', (W, H), rgb + (255,)), (0, 0), mask)
    put(shadow, (92, 52, 150)); put(outline, (58, 36, 40))
    grad = gold_gradient(cap * SS)
    gimg = np.zeros((H, W, 3), np.uint8)
    for i in range(cap * SS):
        y = CAP_TOP * SS + i
        if 0 <= y < H: gimg[y, :, :] = grad[i]
    gimg[:CAP_TOP * SS] = grad[0]; gimg[BASELINE * SS:] = grad[-1]
    layer.paste(Image.fromarray(gimg).convert('RGBA'), (0, 0), glyph)
    layer = layer.resize((512, 512), Image.LANCZOS)
    out = base.copy(); out.alpha_composite(layer)
    a = np.array(layer)[..., 3]
    ys, xs = np.nonzero(a > 8)
    return out, (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)

def build():
    base = erase_hub(Image.open(SRC))
    full, bbox = draw_idle(base)
    small = full.resize((320, 320), Image.LANCZOS)
    return full, small, bbox

# R0/R1: home-screen icons (same names/sizes/RGB as the old G8LAND icons), downscaled from idle-icon-512
ICONS = {'icon-512.png': 512, 'icon-192.png': 192, 'apple-touch-icon.png': 180}

def build_icons(full):
    rgb = full.convert('RGB')
    return {n: (rgb if sz == 512 else rgb.resize((sz, sz), Image.LANCZOS)) for n, sz in ICONS.items()}

if __name__ == '__main__':
    full, small, bbox = build()
    l, t, r, b = bbox
    clip = dict(top=round(t / 512 * 100 - 2, 1), bottom=round(100 - b / 512 * 100 - 1, 1), left=round(l / 512 * 100 - 2, 1))
    print('IDLE bbox(512px):', bbox, ' sp-hub clip-path: inset(%(top)s%% 0 %(bottom)s%% %(left)s%%)' % clip)
    if '--check' in sys.argv:
        old = Image.open(OUT / 'idle-icon-512.png').convert('RGBA')
        ok = list(old.getdata()) == list(full.getdata())
        for n, im in build_icons(full).items():
            ok = ok and list(Image.open(OUT / n).convert('RGB').getdata()) == list(im.getdata())
        sys.exit(0 if ok else 1)
    OUT.mkdir(parents=True, exist_ok=True)
    full.save(OUT / 'idle-icon-512.png', optimize=True)
    small.save(OUT / 'idle-splash.webp', quality=90, method=6)
    for n, im in build_icons(full).items():
        im.save(OUT / n, optimize=True)
