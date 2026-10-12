"""Build RO-style pet companion sprite sheets.

Pokemon starters: user-licensed artwork in Pictures/ROIMG/御三家 (read-only) is cut out,
reduced to RO monster scale, recoloured with RO-like warm muted tones and a coloured
in-line outline, then animated with pixel-safe transforms.
Terasoid: its existing client-extracted Stone Age frames are re-rendered in the same RO
treatment with the baked ground shadow removed.
Emotes: original RO emotion.act/spr (see extract-ro-emotion.ps1 and
compose-ro-emotion-frames.mjs) are overlaid for each mood.

Usage: python scripts/build-ro-style-pets.py [--only id,id] [--preview-dir DIR]
Requires Pillow, numpy, scipy.
"""
import argparse
import hashlib
import json
import math
import os
from datetime import datetime, timezone

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.getcwd()
SOURCE_ROOT = os.path.join(os.path.expanduser('~'), 'Pictures', 'ROIMG', '御三家')
PET_ROOT = os.path.join(ROOT, 'ops', 'ro-stack', 'dashboard', 'assets', 'pets')
EMOTE_DIR = os.path.join(ROOT, 'tmp', 'ro-emotion')
VERSION = 'ro-v2'
CELL = 96
BASELINE = 92
DIRECTIONS = ['front', 'front-left', 'left', 'back-left', 'back', 'back-right', 'right', 'front-right']
EMOTE_ACT = {'heart': 3, 'note': 2, 'anger': 7, 'sob': 28, 'sweat': 5, 'yawn': 44}

SPECIES = [
    # id, display, folder, file, facing of the source art, target height, max width
    # HOLES lists source-pixel seeds of enclosed background gaps (between tail/arm/wing and body)
    ('charmander', '小火龍', '小火龍', '06.jpg', 'left', 50, 70),
    ('charmeleon', '火恐龍', '火恐龍', '01.jpg', 'right', 58, 72),
    ('charizard', '噴火龍', '噴火龍', '02.jpg', 'left', 78, 88),
    ('squirtle', '傑尼龜', '傑尼龜', '01.jpg', 'right', 48, 66),
    ('wartortle', '卡咪龜', '卡咪龜', '03.jpg', 'left', 56, 76),
    ('blastoise', '水箭龜', '水箭龜', '01.jpg', 'left', 64, 80),
    ('bulbasaur', '妙蛙種子', '妙蛙種子', '09.jpg', 'left', 44, 66),
    ('ivysaur', '妙蛙草', '妙蛙草', '01.jpg', 'right', 54, 78),
    ('venusaur', '妙蛙花', '妙蛙花', '14.jpg', 'right', 60, 86),
    ('pikachu', '皮卡丘', '皮卡丘', '15.jpg', 'left', 50, 66),
]

# frame lists: (dx, dy, scale_x, scale_y, lean, tint, tint_amount, mirror)
def F(dx=0, dy=0, sx=1.0, sy=1.0, lean=0, tint=None, amount=0.0, mirror=False):
    return dict(dx=dx, dy=dy, sx=sx, sy=sy, lean=lean, tint=tint, amount=amount, mirror=mirror)

RED = (255, 70, 50)
BLUE = (90, 120, 200)
NIGHT = (40, 50, 90)

ANIMATIONS = {
    'idle': dict(delay=150, playback='loop', emote=None, frames=[
        F(), F(sy=1.02, sx=0.99), F(sy=1.04, sx=0.98), F(sy=1.04, sx=0.98), F(sy=1.02, sx=0.99), F(sy=0.99, sx=1.01)]),
    'walk': dict(delay=100, playback='loop', emote=None, frames=[
        F(dy=0, lean=-1, sy=0.98, sx=1.02), F(dy=-1, lean=-1), F(dy=-2, lean=0, sy=1.02), F(dy=-1, lean=1),
        F(dy=0, lean=1, sy=0.98, sx=1.02), F(dy=-1, lean=1), F(dy=-2, lean=0, sy=1.02), F(dy=-1, lean=-1)]),
    'run': dict(delay=62, playback='loop', emote=None, frames=[
        F(dy=0, lean=2, sy=0.95, sx=1.04), F(dy=-2, lean=2), F(dy=-4, lean=2, sy=1.04), F(dy=-2, lean=2),
        F(dy=0, lean=2, sy=0.95, sx=1.04), F(dy=-2, lean=2), F(dy=-4, lean=2, sy=1.04), F(dy=-2, lean=2)]),
    'happy': dict(delay=100, playback='once', emote='heart', frames=[
        F(sy=0.92, sx=1.06), F(dy=-5, sy=1.06, sx=0.96), F(dy=-10, sy=1.04), F(dy=-12), F(dy=-10),
        F(dy=-5, sy=1.04), F(sy=0.9, sx=1.08), F(dy=-3, sy=1.03), F(sy=0.96, sx=1.03), F()]),
    'play': dict(delay=90, playback='once', emote='note', frames=[
        F(lean=-2), F(dy=-3, lean=-1), F(dy=-5), F(dy=-3, lean=1), F(lean=2, mirror=True),
        F(dy=-3, lean=1, mirror=True), F(dy=-5, mirror=True), F(dy=-3, lean=-1, mirror=True),
        F(lean=-2), F(dy=-4, sy=1.04), F(sy=0.93, sx=1.05), F()]),
    'angry': dict(delay=80, playback='once', emote='anger', frames=[
        F(lean=2, sy=0.97), F(dx=2, lean=3, tint=RED, amount=0.28), F(dx=-2, lean=3), F(dx=2, lean=3, tint=RED, amount=0.32),
        F(dx=-2, lean=3), F(dx=1, lean=3, tint=RED, amount=0.25), F(dx=-1, lean=2, sy=1.03), F(dy=-2, lean=2, sy=1.05),
        F(lean=2, sy=0.95, sx=1.04), F(lean=1)]),
    'sad': dict(delay=140, playback='once', emote='sob', frames=[
        F(), F(sy=0.98, lean=-1, tint=BLUE, amount=0.08), F(sy=0.96, lean=-1, tint=BLUE, amount=0.14),
        F(sy=0.94, sx=1.02, lean=-2, tint=BLUE, amount=0.18), F(sy=0.93, sx=1.03, lean=-2, tint=BLUE, amount=0.2),
        F(sy=0.94, sx=1.02, lean=-2, tint=BLUE, amount=0.2), F(sy=0.92, sx=1.03, lean=-2, tint=BLUE, amount=0.2),
        F(sy=0.93, sx=1.03, lean=-2, tint=BLUE, amount=0.2), F(sy=0.92, sx=1.03, lean=-2, tint=BLUE, amount=0.2),
        F(sy=0.93, sx=1.03, lean=-2, tint=BLUE, amount=0.2)]),
    'pant': dict(delay=100, playback='once', emote='sweat', frames=[
        F(sy=0.96, sx=1.03, lean=1), F(sy=1.02, lean=1), F(sy=0.96, sx=1.03, lean=1), F(sy=1.02, lean=1),
        F(sy=0.96, sx=1.03, lean=1), F(sy=1.0, lean=1)]),
    'sleep': dict(delay=150, playback='hold', emote='yawn', frames=[
        F(), F(sy=1.03), F(sy=1.04), F(sy=0.98), F(sy=0.94, sx=1.03, tint=NIGHT, amount=0.08),
        F(sy=0.9, sx=1.05, tint=NIGHT, amount=0.14), F(sy=0.88, sx=1.06, tint=NIGHT, amount=0.18),
        F(sy=0.88, sx=1.06, tint=NIGHT, amount=0.2, emoteOff=True) if False else F(sy=0.88, sx=1.06, tint=NIGHT, amount=0.2)]),
}
EMOTE_HIDE_LAST = {'sleep'}


def sha256_file(path):
    with open(path, 'rb') as handle:
        return hashlib.sha256(handle.read()).hexdigest()


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


# ---------- source cut-out and RO treatment ----------

HOLES = {
    'charizard': [(495, 385), (257, 216), (196, 289)],
    'charmeleon': [(287, 454)],
    'pikachu': [(507, 542)],
}


def cutout(path, holes=()):
    rgb = np.asarray(Image.open(path).convert('RGB')).astype(np.int32)
    dist = np.sqrt(((255 - rgb) ** 2).sum(axis=2))
    candidate = dist < 40
    labels, _ = ndimage.label(candidate)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    enclosed = []
    for x, y in holes:
        label = labels[y, x]
        if not label:
            raise RuntimeError('hole seed %s is not background-coloured in %s' % ((x, y), path))
        enclosed.append(label)
    background = np.isin(labels, np.concatenate([border[border > 0], np.array(enclosed, dtype=labels.dtype)]))
    fg = ~background
    fg = ndimage.binary_erosion(fg, iterations=2)
    parts, count = ndimage.label(fg)
    if count == 0:
        raise RuntimeError('empty cut-out ' + path)
    sizes = ndimage.sum(fg, parts, range(1, count + 1))
    keep = [i + 1 for i, s in enumerate(sizes) if s >= sizes.max() * 0.01]
    fg = np.isin(parts, keep)
    ys, xs = np.where(fg)
    top, bottom, left, right = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    rgba = np.zeros((bottom - top, right - left, 4), dtype=np.uint8)
    rgba[..., :3] = rgb[top:bottom, left:right]
    rgba[..., 3] = fg[top:bottom, left:right] * 255
    return Image.fromarray(rgba, 'RGBA'), dict(crop=[int(left), int(top), int(right), int(bottom)])


def reduce(image, target_h, max_w):
    scale = min(target_h / image.height, max_w / image.width)
    size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
    small = image.resize(size, Image.Resampling.BOX)
    arr = np.asarray(small).copy()
    arr[..., 3] = np.where(arr[..., 3] >= 120, 255, 0)
    return arr


def ro_palette(arr, colors=30):
    rgb = arr[..., :3].astype(np.float32)
    alpha = arr[..., 3] > 0
    gray = rgb.mean(axis=2, keepdims=True)
    rgb = gray + (rgb - gray) * 0.86
    rgb[..., 0] *= 1.03
    rgb[..., 2] *= 0.95
    rgb = np.clip((rgb - 128) * 1.04 + 128, 0, 255)
    # cartoon black line art becomes a dark shade of the neighbouring colour
    lum = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    dark = (lum < 62) & alpha
    light = alpha & ~dark
    weight = ndimage.uniform_filter(light.astype(np.float32), size=5)
    for c in range(3):
        mean = ndimage.uniform_filter(rgb[..., c] * light, size=5) / np.maximum(weight, 1e-3)
        rgb[..., c] = np.where(dark & (weight > 0.05), mean * 0.42 + 10, rgb[..., c])
    rgb[~alpha] = rgb[alpha].mean(axis=0)
    quant = Image.fromarray(rgb.astype(np.uint8), 'RGB').quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out = np.zeros_like(arr)
    out[..., :3] = np.asarray(quant.convert('RGB'))
    out[..., 3] = arr[..., 3]
    return colored_outline(out)


def colored_outline(arr):
    alpha = arr[..., 3] > 0
    inner = ndimage.binary_erosion(alpha, structure=[[0, 1, 0], [1, 1, 1], [0, 1, 0]])
    edge = alpha & ~inner
    rgb = arr[..., :3].astype(np.float32)
    lum = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    shade = rgb * 0.48 + np.array([18, 8, 6], dtype=np.float32)
    rgb = np.where((edge & (lum > 45))[..., None], shade, rgb)
    out = arr.copy()
    out[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return out


# ---------- frame rendering ----------

def transform(sprite, anchor, frame):
    """sprite: RGBA array; anchor: (x, y) foot point inside sprite. Returns (array, anchor)."""
    img = Image.fromarray(sprite, 'RGBA')
    ax, ay = anchor
    if frame['mirror']:
        img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        ax = img.width - ax
    sx, sy = frame['sx'], frame['sy']
    if sx != 1 or sy != 1:
        w, h = max(1, round(img.width * sx)), max(1, round(img.height * sy))
        img = img.resize((w, h), Image.Resampling.NEAREST)
        ax, ay = ax * sx, ay * sy
    arr = np.asarray(img).copy()
    lean = frame['lean']
    if lean:
        h = arr.shape[0]
        pad = abs(lean)
        wide = np.zeros((h, arr.shape[1] + pad * 2, 4), dtype=np.uint8)
        for y in range(h):
            shift = round(lean * (1 - y / max(1, ay))) if y < ay else 0
            wide[y, pad + shift: pad + shift + arr.shape[1]] = arr[y]
        arr = wide
        ax += pad
    if frame['tint'] is not None and frame['amount']:
        tint = np.array(frame['tint'], dtype=np.float32)
        rgb = arr[..., :3].astype(np.float32)
        arr[..., :3] = np.clip(rgb * (1 - frame['amount']) + tint * frame['amount'], 0, 255).astype(np.uint8)
    return arr, (ax, ay)


def place(cell, arr, anchor, target):
    img = Image.fromarray(arr, 'RGBA')
    left = round(target[0] - anchor[0])
    top = round(target[1] - anchor[1])
    cell.alpha_composite(img, (0, 0), (0, 0)) if False else None
    layer = Image.new('RGBA', (CELL, CELL))
    layer.paste(img, (left, top), img)
    cell.alpha_composite(layer)


def bbox_of(cell):
    return Image.fromarray(np.asarray(cell)[..., 3]).getbbox()


class Emotes:
    def __init__(self):
        meta_path = os.path.join(EMOTE_DIR, 'frames.json')
        with open(meta_path, encoding='utf-8') as handle:
            self.meta = json.load(handle)
        with open(os.path.join(EMOTE_DIR, 'frames.raw'), 'rb') as handle:
            raw = handle.read()
        size = self.meta['size']
        self.frames = {}
        for item in self.meta['index']:
            images = [np.frombuffer(raw[o:o + size * size * 4], dtype=np.uint8).reshape(size, size, 4) for o in item['offsets']]
            union = None
            for image in images:
                box = Image.fromarray(image[..., 3]).getbbox()
                if box:
                    union = box if union is None else (min(union[0], box[0]), min(union[1], box[1]), max(union[2], box[2]), max(union[3], box[3]))
            middle = images[len(images) // 2][..., 3] > 0
            parts, count = ndimage.label(middle)
            sizes = ndimage.sum(middle, parts, range(1, count + 1))
            ys = np.where(parts == int(np.argmax(sizes)) + 1)[0]
            bubble_bottom = int(ys.max()) + 1 - union[1]
            self.frames[item['action']] = dict(delay=item['delay'], union=union, images=images, bubbleBottom=bubble_bottom)

    def frame(self, name, index, count, delay):
        data = self.frames[EMOTE_ACT[name]]
        position = min(len(data['images']) - 1, int(round(index * delay / max(1, data['delay']))))
        if count > 1 and index == count - 1:
            position = len(data['images']) - 1
        box = data['union']
        return np.ascontiguousarray(data['images'][position][box[1]:box[3], box[0]:box[2]]), data['bubbleBottom']


def overlay_emote(cell, emote_info, body_box):
    emote, bubble_bottom = emote_info
    img = Image.fromarray(emote, 'RGBA')
    cx = (body_box[0] + body_box[2]) / 2 + (body_box[2] - body_box[0]) * 0.18
    left = int(round(min(max(cx - img.width / 2, 0), CELL - img.width)))
    top = int(round(max(body_box[1] - bubble_bottom + 4, 0)))
    layer = Image.new('RGBA', (CELL, CELL))
    layer.paste(img, (left, top), img)
    cell.alpha_composite(layer)


def build_sheet(name, spec, row_source, emotes):
    frames = spec['frames']
    sheet = Image.new('RGBA', (CELL * len(frames), CELL * 8))
    for row in range(8):
        for index, frame in enumerate(frames):
            sprite, anchor, target = row_source(row, index, name)
            arr, new_anchor = transform(sprite, anchor, frame)
            cell = Image.new('RGBA', (CELL, CELL))
            place(cell, arr, new_anchor, target)
            body = bbox_of(cell)
            hide = name in EMOTE_HIDE_LAST and index == len(frames) - 1
            if spec['emote'] and body and not hide:
                overlay_emote(cell, emotes.frame(spec['emote'], index, len(frames), spec['delay']), body)
            sheet.paste(cell, (index * CELL, row * CELL))
    return sheet


def save_webp(image, path):
    image.save(path, format='WEBP', lossless=True, quality=100, method=6, exact=True)
    with open(path, 'rb') as handle:
        return sha256_bytes(handle.read())


# ---------- species sources ----------

def pokemon_source(entry):
    sid, display, folder, file, facing, target_h, max_w = entry
    path = os.path.join(SOURCE_ROOT, folder, file)
    cut, info = cutout(path, HOLES.get(sid, ()))
    base = ro_palette(reduce(cut, target_h, max_w))
    left = base if facing == 'left' else base[:, ::-1].copy()
    right = left[:, ::-1].copy()
    variants = {'front': base, 'left': left, 'right': right}
    rows = ['front', 'left', 'left', 'left', 'front', 'right', 'right', 'right']

    def row_source(row, index, name):
        sprite = variants[rows[row]]
        return sprite, (sprite.shape[1] / 2, sprite.shape[0]), (CELL / 2, BASELINE)

    source = dict(file=file, path=path, sha256=sha256_file(path), facing=facing,
                  crop=info['crop'], enclosedBackgroundSeeds=[list(p) for p in HOLES.get(sid, ())], targetHeight=target_h, maxWidth=max_w,
                  spriteSize=[int(base.shape[1]), int(base.shape[0])], originalModified=False)
    direction_note = {d: ('authored 3/4 view' if rows[i] == 'front' and i == 0 else
                          'mirrored authored 3/4 view' if rows[i] != 'front' else
                          'substituted with authored 3/4 view (no licensed back view)') for i, d in enumerate(DIRECTIONS)}
    return row_source, [source], direction_note


SHADOW = (64, 64, 55)


def strip_terasoid_shadow(cell):
    arr = np.asarray(cell).copy()
    match = (arr[..., 0] == SHADOW[0]) & (arr[..., 1] == SHADOW[1]) & (arr[..., 2] == SHADOW[2]) & (arr[..., 3] > 0)
    parts, count = ndimage.label(match)
    for i in range(1, count + 1):
        if (parts == i).sum() >= 12:
            arr[parts == i] = 0
    alpha = arr[..., 3] > 0
    parts, count = ndimage.label(alpha)
    if count > 1:
        sizes = ndimage.sum(alpha, parts, range(1, count + 1))
        keep = [i + 1 for i, s in enumerate(sizes) if s >= max(4, sizes.max() * 0.02)]
        arr[~np.isin(parts, keep)] = 0
    return arr


def ro_treat_pixel_art(arr):
    rgb = arr[..., :3].astype(np.float32)
    gray = rgb.mean(axis=2, keepdims=True)
    rgb = gray + (rgb - gray) * 0.92
    rgb[..., 0] *= 1.04
    rgb[..., 1] *= 1.01
    rgb[..., 2] *= 0.93
    out = arr.copy()
    out[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return colored_outline(out)


def terasoid_source():
    folder = os.path.join(PET_ROOT, 'terasoid')
    sheets = {}
    sources = []
    for name in ('idle', 'walk', 'happy'):
        path = os.path.join(folder, name + '.webp')
        image = Image.open(path).convert('RGBA')
        columns = image.width // CELL
        cells = [[ro_treat_pixel_art(strip_terasoid_shadow(image.crop((c * CELL, r * CELL, c * CELL + CELL, r * CELL + CELL))))
                  for c in range(columns)] for r in range(8)]
        sheets[name] = cells
        sources.append(dict(file=os.path.relpath(path, ROOT).replace('\\', '/'), sha256=sha256_file(path),
                            role='client-extracted Stone Age frames re-rendered', originalModified=False))
    feet = {}
    for r in range(8):
        bottoms = [Image.fromarray(c[..., 3]).getbbox()[3] for c in sheets['idle'][r]]
        feet[r] = max(bottoms)

    mapping = {'idle': 'idle', 'walk': 'walk', 'run': 'walk', 'happy': 'happy'}

    def row_source(row, index, name):
        cells = sheets[mapping.get(name, 'idle')][row]
        sprite = cells[index % len(cells)] if name in mapping else cells[0]
        return sprite, (CELL / 2, feet[row]), (CELL / 2, min(BASELINE, feet[row] + 6))

    direction_note = {d: 'client-extracted direction' for d in DIRECTIONS}
    return row_source, sources, direction_note, {k: len(v[0]) for k, v in sheets.items()}


def terasoid_animations(counts):
    anims = {k: dict(v) for k, v in ANIMATIONS.items()}
    anims['idle'] = dict(delay=100, playback='loop', emote=None, frames=[F()] * counts['idle'])
    anims['walk'] = dict(delay=167, playback='loop', emote=None, frames=[F()] * counts['walk'])
    anims['run'] = dict(delay=100, playback='loop', emote=None, frames=[F(lean=1)] * counts['walk'])
    anims['happy'] = dict(delay=100, playback='once', emote='heart', frames=[F()] * counts['happy'])
    return anims


def write_species(sid, display, row_source, sources, direction_note, anims, emotes, preview_dir, extra=None):
    out_dir = os.path.join(PET_ROOT, sid, VERSION)
    os.makedirs(out_dir, exist_ok=True)
    manifest_anims = {}
    outputs = {}
    previews = {}
    for name, spec in anims.items():
        sheet = build_sheet(name, spec, row_source, emotes)
        file = name + '.webp'
        digest = save_webp(sheet, os.path.join(out_dir, file))
        count = len(spec['frames'])
        manifest_anims[name] = dict(file=file, frames=count, frameDelayMs=spec['delay'],
                                    durationMs=count * spec['delay'], playback=spec['playback'],
                                    emote=(dict(name=spec['emote'], roEmotionAct=EMOTE_ACT[spec['emote']]) if spec['emote'] else None))
        outputs[name] = dict(width=sheet.width, height=sheet.height, sha256=digest)
        previews[name] = sheet
    manifest = dict(
        id=sid, displayName=display, version=VERSION, status='ro-style-derived',
        generatedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'),
        builder='scripts/build-ro-style-pets.py',
        sourcePolicy='User-licensed source art read-only; never modified. No AI image generation was used.',
        sources=sources,
        emoteSource=dict(archive='C:/Program Files (x86)/Gravity/RagnarokOnline/data0.grf',
                         archiveSha256='913402ace1d3c67818b4f070650a07eb157a6d62df9e394d596d59b4c7e6678a',
                         act='data/sprite/이팩트/emotion.act', spr='data/sprite/이팩트/emotion.spr',
                         actSha256=emotes.meta['actSha256'], sprSha256=emotes.meta['sprSha256'],
                         actions={k: v for k, v in EMOTE_ACT.items()}),
        logicalCell=dict(width=CELL, height=CELL), pivot=dict(x=CELL // 2, y=BASELINE),
        directions=DIRECTIONS, directionSources=direction_note, runtimeRow=6,
        moods={'喜': 'happy', '怒': 'angry', '哀': 'sad', '樂': 'play'},
        animations=manifest_anims, outputs=outputs,
        style=['RO 3/4 monster scale inside 96px cell', 'warm muted palette', 'coloured in-line outline',
               'cartoon line art recoloured to local dark shade', 'binary alpha', 'nearest-neighbour transforms',
               'original RO emotion bubbles', 'lossless WebP'],
    )
    if extra:
        manifest.update(extra)
    with open(os.path.join(out_dir, 'manifest.json'), 'w', encoding='utf-8', newline='\n') as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
        handle.write('\n')
    if preview_dir:
        write_preview(sid, previews, anims, preview_dir)
    return manifest


def write_preview(sid, sheets, anims, preview_dir):
    os.makedirs(preview_dir, exist_ok=True)
    scale = 3
    order = ['idle', 'walk', 'happy', 'angry', 'sad', 'play', 'pant', 'sleep']
    frames, durations = [], []
    for name in order:
        spec = anims[name]
        repeats = 2 if spec['playback'] == 'loop' else 1
        for _ in range(repeats):
            for i in range(len(spec['frames'])):
                cell = sheets[name].crop((i * CELL, 6 * CELL, i * CELL + CELL, 7 * CELL))
                bg = Image.new('RGBA', (CELL, CELL), (198, 214, 170, 255))
                bg.alpha_composite(cell)
                frames.append(bg.resize((CELL * scale, CELL * scale), Image.Resampling.NEAREST).convert('P', palette=Image.Palette.ADAPTIVE))
                durations.append(spec['delay'])
        durations[-1] += 500
    frames[0].save(os.path.join(preview_dir, sid + '.gif'), save_all=True, append_images=frames[1:], duration=durations, loop=0, disposal=2)
    strip = Image.new('RGBA', (CELL * len(order), CELL), (198, 214, 170, 255))
    for i, name in enumerate(order):
        pick = len(anims[name]['frames']) // 2
        strip.alpha_composite(sheets[name].crop((pick * CELL, 6 * CELL, pick * CELL + CELL, 7 * CELL)), (i * CELL, 0))
    strip.resize((strip.width * 2, strip.height * 2), Image.Resampling.NEAREST).save(os.path.join(preview_dir, sid + '-moods.png'))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--only', default='')
    parser.add_argument('--preview-dir', default=os.path.join(ROOT, 'tmp', 'ro-style-pets-preview'))
    args = parser.parse_args()
    only = set(filter(None, args.only.split(',')))
    emotes = Emotes()
    for missing in set(EMOTE_ACT.values()) - set(emotes.frames):
        raise RuntimeError('compose emotion action %d first' % missing)
    results = []
    for entry in SPECIES:
        if only and entry[0] not in only:
            continue
        row_source, sources, note = pokemon_source(entry)
        manifest = write_species(entry[0], entry[1], row_source, sources, note, ANIMATIONS, emotes, args.preview_dir)
        results.append((manifest['id'], manifest['sources'][0]['spriteSize']))
    if not only or 'terasoid' in only:
        row_source, sources, note, counts = terasoid_source()
        manifest = write_species('terasoid', '帖拉所伊朵', row_source, sources, note, terasoid_animations(counts), emotes,
                                 args.preview_dir, extra=dict(shadowRemoved=dict(rgb=list(SHADOW), rule='connected runs of >=12 px')))
        results.append(('terasoid', counts))
    for item in results:
        print('RO_STYLE_PET', *item)


if __name__ == '__main__':
    main()
