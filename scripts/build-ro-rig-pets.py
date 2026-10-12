"""Build RO-style rigged pet sheets with per-frame limb motion.

Each species uses two authored views like original RO monsters: a front 3/4 view and a
back 3/4 view (both facing screen-left), mirrored to the 8 RO directions. Frames are
produced by linear-blend skinning with soft per-part weights and depth ordering, so legs,
arms, head and tail move independently per frame. Facial expressions are painted on
the source-resolution face before deformation. Output pixels then receive the RO
treatment (fixed palette, coloured in-line outline) and original RO emotion bubbles.

Usage: python scripts/build-ro-rig-pets.py [--only charmander] [--preview-dir DIR]
"""
import argparse
import importlib.util
import json
import math
import os
from datetime import datetime, timezone

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('ro_style_pets', os.path.join(HERE, 'build-ro-style-pets.py'))
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)

ROOT = os.getcwd()
VERSION = 'ro-v3'
CELL, BASELINE = base.CELL, base.BASELINE
PAD = 150


# ---------------------------------------------------------------- source views

def grok_views(path, view_indexes, holes):
    rgb = np.asarray(Image.open(path).convert('RGB')).astype(np.int32)
    mx, mn = rgb.max(2), rgb.min(2)
    candidate = (mn > 175) & ((mx - mn) < 28)
    labels, _ = ndimage.label(candidate)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    seeds = [labels[y, x] for x, y in holes if labels[y, x]]
    fg = ~np.isin(labels, np.concatenate([border[border > 0], np.array(seeds, dtype=labels.dtype)]))
    fg = ndimage.binary_opening(fg, iterations=2)
    parts, count = ndimage.label(fg)
    sizes = ndimage.sum(fg, parts, range(1, count + 1))
    boxes = []
    for i, size in enumerate(sizes):
        if size < 20000:
            continue
        ys, xs = np.where(parts == i + 1)
        boxes.append((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1, i + 1))
    boxes.sort()
    views = {}
    for name, index in view_indexes.items():
        x0, y0, x1, y1, label = boxes[index]
        mask = parts[y0:y1, x0:x1] == label
        rgba = np.zeros((y1 - y0, x1 - x0, 4), np.uint8)
        rgba[..., :3] = rgb[y0:y1, x0:x1]
        rgba[..., 3] = mask * 255
        views[name] = dict(image=rgba, box=[x0, y0, x1, y1])
    return views


# ---------------------------------------------------------------- face painting

def paint_face(rgba, face, expression):
    if not face or expression in (None, 'neutral'):
        return rgba
    img = Image.fromarray(rgba, 'RGBA')
    draw = ImageDraw.Draw(img)
    skin = tuple(int(v) for v in rgba[face['skin'][1], face['skin'][0], :3]) + (255,)
    ink = (52, 26, 18, 255)
    width = face.get('line', 7)
    for (cx, cy, rx, ry) in face['eyes']:
        box = [cx - rx - 2, cy - ry - 2, cx + rx + 2, cy + ry + 2]
        if expression in ('closed', 'joy', 'sleep'):
            draw.ellipse(box, fill=skin)
            if expression == 'joy':
                draw.arc([cx - rx, cy - ry * 0.4, cx + rx, cy + ry * 0.9], 200, 340, fill=ink, width=width)
            else:
                draw.arc([cx - rx, cy - ry * 0.8, cx + rx, cy + ry * 0.5], 20, 160, fill=ink, width=width)
        elif expression in ('angry', 'sad', 'tired'):
            lid = {'angry': 0.42, 'sad': 0.38, 'tired': 0.5}[expression]
            top = cy - ry - 3
            cut = cy - ry + 2 * ry * lid
            if expression == 'angry':
                inner = cx + rx if cx < face['center'] else cx - rx
                outer = cx - rx if cx < face['center'] else cx + rx
                draw.polygon([(outer - 4, top), (inner + 4 * np.sign(inner - outer), top), (inner, cut + ry * 0.25), (outer, cut - ry * 0.2)], fill=skin)
                draw.line([(outer, cut - ry * 0.2), (inner, cut + ry * 0.25)], fill=ink, width=width)
            elif expression == 'sad':
                inner = cx + rx if cx < face['center'] else cx - rx
                outer = cx - rx if cx < face['center'] else cx + rx
                draw.polygon([(outer - 4, top), (inner + 4 * np.sign(inner - outer), top), (inner, cut - ry * 0.25), (outer, cut + ry * 0.2)], fill=skin)
                draw.line([(outer, cut + ry * 0.2), (inner, cut - ry * 0.25)], fill=ink, width=width)
            else:
                draw.rectangle([cx - rx - 3, top, cx + rx + 3, cut], fill=skin)
                draw.line([(cx - rx, cut), (cx + rx, cut)], fill=ink, width=width)
    if expression == 'sad':
        cx, cy, rx, ry = face['eyes'][-1]
        draw.ellipse([cx - 7, cy + ry - 2, cx + 7, cy + ry + 20], fill=(150, 215, 255, 255), outline=(60, 110, 170, 255), width=3)
    out = np.asarray(img).copy()
    out[..., 3] = rgba[..., 3]
    return out


# ---------------------------------------------------------------- rig + MLS

def rot(point, pivot, degrees):
    a = math.radians(degrees)
    x, y = point[0] - pivot[0], point[1] - pivot[1]
    return (pivot[0] + x * math.cos(a) - y * math.sin(a), pivot[1] + x * math.sin(a) + y * math.cos(a))


def _seg_t(px, py, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    length2 = dx * dx + dy * dy
    t = np.clip(((px - ax) * dx + (py - ay) * dy) / length2, 0, 1)
    return t, np.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _poly_t(px, py, points):
    """Distance to a polyline and normalised arc position along it."""
    lengths = [math.dist(points[i], points[i + 1]) for i in range(len(points) - 1)]
    total = sum(lengths)
    best = np.full(px.shape, np.inf)
    pos = np.zeros(px.shape)
    acc = 0.0
    for i, length in enumerate(lengths):
        t, d = _seg_t(px, py, points[i], points[i + 1])
        better = d < best
        best = np.where(better, d, best)
        pos = np.where(better, (acc + t * length) / total, pos)
        acc += length
    return pos, best


def smoothstep(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def rig_weights(rgba, rig):
    """Soft part weights for every source pixel (computed once per view)."""
    h, w = rgba.shape[:2]
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    blur = rig.get('blur', 7)
    soft = lambda m: ndimage.gaussian_filter(m.astype(np.float64), blur)
    tail_pos, tail_d = _poly_t(xs, ys, rig['tail'])
    tail = soft(tail_d < rig.get('tailRadius', 34))
    head = soft((ys < rig['neck'][1]) & (tail_d >= rig.get('tailRadius', 34)))
    parts = dict(tail=tail, tailPos=tail_pos, head=head * (1 - tail))
    for side in ('armL', 'armR'):
        shoulder, hand = rig[side]
        t, d = _seg_t(xs, ys, shoulder, hand)
        m = soft((d < rig.get('armRadius', 22)) & (t > 0.05)) * (1 - tail)
        parts[side] = m * smoothstep(t * 1.6)
    for side in ('legL', 'legR'):
        hip, foot = rig[side]
        t, d = _seg_t(xs, ys, hip, foot)
        m = soft((d < rig.get('legRadius', 34)) & (ys > hip[1] - 12)) * (1 - tail)
        parts[side] = m * smoothstep((t - 0.1) / 0.75)
    return parts


def _rot_arrays(x, y, cx, cy, degrees):
    a = np.radians(degrees)
    c, s = np.cos(a), np.sin(a)
    dx, dy = x - cx, y - cy
    return cx + dx * c - dy * s, cy + dx * s + dy * c


LIMBS = ('armL', 'armR', 'legL', 'legR', 'tail')


def underlay_source(rgba, weights):
    """Body-only layer: pixels covered by limbs are refilled from the nearest torso pixel,
    so a limb swinging away reveals body instead of an empty hole."""
    limb = np.max(np.stack([weights[n] for n in LIMBS]), axis=0)
    alpha = rgba[..., 3] > 0
    torso = alpha & (limb < 0.25)
    inside = ndimage.binary_erosion(ndimage.binary_fill_holes(torso | (alpha & (limb < 0.6))), iterations=1)
    fill = alpha & ~torso & inside
    out = rgba.copy()
    out[~torso & ~fill] = 0
    if fill.any():
        _, (iy, ix) = ndimage.distance_transform_edt(~torso, return_indices=True)
        out[fill] = rgba[iy[fill], ix[fill]]
    still = dict(weights)
    for n in LIMBS:
        still[n] = np.zeros_like(weights[n])
    return out, still


def lbs_render(rgba, rig, weights, pose, out_shape, offset, under=None):
    if under is not None:
        base_layer = lbs_render(under[0], rig, under[1], pose, out_shape, offset)
        top = lbs_render(rgba, rig, weights, pose, out_shape, offset)
        mask = top[..., 3] > 0
        base_layer[mask] = top[mask]
        return base_layer
    h, w = rgba.shape[:2]
    alpha = rgba[..., 3] > 0
    ys, xs = np.nonzero(alpha)
    x = xs.astype(np.float64)
    y = ys.astype(np.float64)
    W = {k: v[ys, xs] for k, v in weights.items()}
    cx, ground = rig['center'], rig['ground']

    def body(px, py):
        px = cx + (px - cx) * pose.get('sx', 1)
        py = ground + (py - ground) * pose.get('sy', 1)
        px, py = _rot_arrays(px, py, cx, ground, pose.get('lean', 0))
        return px + pose.get('dx', 0), py + pose.get('bob', 0)

    def body_pt(point):
        bx, by = body(np.array([point[0]], float), np.array([point[1]], float))
        return bx[0], by[0]

    qx, qy = body(x, y)
    nx, ny = body_pt(rig['neck'])
    hx, hy = _rot_arrays(qx, qy, nx, ny, pose.get('head', 0))
    hx, hy = hx + pose.get('headDx', 0), hy + pose.get('headDy', 0)
    qx, qy = qx + (hx - qx) * W['head'], qy + (hy - qy) * W['head']
    for side in ('armL', 'armR'):
        sx_, sy_ = body_pt(rig[side][0])
        qx, qy = _rot_arrays(qx, qy, sx_, sy_, pose.get(side, 0) * W[side])
    for side in ('legL', 'legR'):
        lift, step = pose.get(side, (0, 0))
        fx = x + step + pose.get('dx', 0)
        fy = y - lift + min(0, pose.get('bob', 0)) * pose.get('airborne', 0)
        wl = W[side]
        qx, qy = qx + (fx - qx) * wl, qy + (fy - qy) * wl
    bx, by = body_pt(rig['tail'][0])
    angle = pose.get('tail', 0) * (0.25 + 0.75 * W['tailPos']) * W['tail']
    qx, qy = _rot_arrays(qx, qy, bx, by, angle)
    qx = qx + pose.get('flame', 0) * W['tail'] * W['tailPos'] ** 3

    depth_map = rig['depth']
    names = ['tail', 'armL', 'armR', 'legL', 'legR', 'head']
    stack = np.stack([W[n] for n in names] + [np.full(x.shape, 0.5)])
    depth = np.array([depth_map[n] for n in names] + [depth_map['body']])[np.argmax(stack, axis=0)]
    order = np.argsort(depth, kind='stable')
    oh, ow = out_shape
    out = np.zeros((oh, ow, 4), np.uint8)
    px = np.rint(qx + offset).astype(int)[order]
    py = np.rint(qy + offset).astype(int)[order]
    colors = rgba[ys, xs][order]
    ok = (px >= 0) & (py >= 0) & (px < ow) & (py < oh)
    out[py[ok], px[ok]] = colors[ok]
    filled = out[..., 3] > 0
    closed = ndimage.binary_closing(filled, structure=np.ones((3, 3)), iterations=2) | filled
    gaps = closed & ~filled
    if gaps.any():
        _, (iy, ix) = ndimage.distance_transform_edt(~filled, return_indices=True)
        out[gaps] = out[iy[gaps], ix[gaps]]
    return out


# ---------------------------------------------------------------- RO treatment

class Palette:
    def __init__(self, rest_small, colors=32):
        rgb = self._grade(rest_small)
        alpha = rest_small[..., 3] > 0
        flat = rgb[alpha].astype(np.uint8)
        img = Image.fromarray(flat.reshape(1, -1, 3), 'RGB')
        self.image = img.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)

    @staticmethod
    def _grade(arr):
        rgb = arr[..., :3].astype(np.float32)
        gray = rgb.mean(axis=2, keepdims=True)
        rgb = gray + (rgb - gray) * 0.86
        rgb[..., 0] *= 1.03
        rgb[..., 2] *= 0.95
        rgb = np.clip((rgb - 128) * 1.04 + 128, 0, 255)
        lum = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
        alpha = arr[..., 3] > 0
        dark = (lum < 62) & alpha
        light = alpha & ~dark
        weight = ndimage.uniform_filter(light.astype(np.float32), size=5)
        for c in range(3):
            mean = ndimage.uniform_filter(rgb[..., c] * light, size=5) / np.maximum(weight, 1e-3)
            rgb[..., c] = np.where(dark & (weight > 0.05), mean * 0.42 + 10, rgb[..., c])
        return rgb

    def apply(self, small):
        rgb = self._grade(small)
        alpha = small[..., 3] > 0
        if alpha.any():
            rgb[~alpha] = rgb[alpha].mean(axis=0)
        quant = Image.fromarray(rgb.astype(np.uint8), 'RGB').quantize(palette=self.image, dither=Image.Dither.NONE)
        out = np.zeros_like(small)
        out[..., :3] = np.asarray(quant.convert('RGB'))
        out[..., 3] = small[..., 3]
        return base.colored_outline(out)


def shrink(big, scale):
    img = Image.fromarray(big, 'RGBA')
    size = (max(1, round(img.width * scale)), max(1, round(img.height * scale)))
    arr = np.asarray(img.resize(size, Image.Resampling.BOX)).copy()
    arr[..., 3] = np.where(arr[..., 3] >= 120, 255, 0)
    return arr


def tint(arr, color, amount):
    if not color or not amount:
        return arr
    out = arr.copy()
    rgb = out[..., :3].astype(np.float32)
    out[..., :3] = np.clip(rgb * (1 - amount) + np.array(color, np.float32) * amount, 0, 255).astype(np.uint8)
    return out


# ---------------------------------------------------------------- choreography

RED, BLUE, NIGHT = (255, 70, 50), (90, 120, 200), (40, 50, 90)


def wave(i, n, phase=0.0):
    return math.sin(2 * math.pi * i / n + phase)


def actions(scale):
    """Poses in source pixels; scale converts ~final-pixel intents to source pixels."""
    s = 1 / scale
    A = {}
    A['idle'] = dict(delay=120, playback='loop', emote=None, frames=[
        dict(bob=-1.2 * s * max(0, wave(i, 8)), sy=1 + 0.015 * wave(i, 8), tail=5 * wave(i, 8, 0.6),
             flame=0.6 * s * wave(i, 4), armL=3 * wave(i, 8), armR=-3 * wave(i, 8), head=1.5 * wave(i, 8, 1),
             face='closed' if i == 6 else 'neutral') for i in range(8)])

    def gait(n, lift, step, bob, arm, tail, lean):
        frames = []
        for i in range(n):
            t = 2 * math.pi * i / n
            frames.append(dict(
                legL=(lift * s * max(0, math.sin(t)), step * s * math.cos(t)),
                legR=(lift * s * max(0, -math.sin(t)), -step * s * math.cos(t)),
                bob=-bob * s * abs(math.sin(t)), armL=arm * math.cos(t), armR=arm * math.cos(t),
                tail=tail * math.sin(t), head=-lean * 0.5 + 2 * math.sin(2 * t), lean=-lean, flame=0.8 * s * math.sin(2 * t)))
        return frames

    A['walk'] = dict(delay=100, playback='loop', emote=None, frames=gait(8, 3.0, 2.2, 1.6, 16, 9, 2))
    A['run'] = dict(delay=62, playback='loop', emote=None, frames=gait(8, 5.0, 3.6, 3.0, 32, 16, 7))
    jump = [(0, 0.9, 1.08, 0, 'joy'), (-4, 1.05, 0.96, 1, 'joy'), (-10, 1.06, 0.95, 1, 'joy'), (-13, 1.0, 1.0, 1, 'joy'),
            (-10, 1.0, 1.0, 1, 'joy'), (-4, 1.04, 0.97, 1, 'joy'), (0, 0.88, 1.08, 0, 'joy'), (0, 1.0, 1.0, 0, 'neutral')]
    A['happy'] = dict(delay=100, playback='once', emote='heart', frames=[
        dict(bob=b * s, sy=sy, sx=sx, airborne=air, armL=-50 * air - 8, armR=-50 * air - 8, tail=-18 * air,
             legL=(2.5 * s * air, -1 * s * air), legR=(2.5 * s * air, 1 * s * air), head=-6 * air, face=f)
        for b, sy, sx, air, f in jump])
    A['play'] = dict(delay=100, playback='once', emote='note', frames=[
        dict(lean=9 * wave(i, 4), bob=-2.5 * s * abs(wave(i, 4)), armL=-80 + 25 * wave(i, 4), armR=-80 - 25 * wave(i, 4),
             legL=((3 * s if i % 4 == 1 else 0), 0), legR=((3 * s if i % 4 == 3 else 0), 0), tail=14 * wave(i, 4, 1),
             head=-8 * wave(i, 4), face='joy') for i in range(8)])
    A['angry'] = dict(delay=90, playback='once', emote='anger', frames=[
        dict(dx=(1.6 * s if i % 2 else -1.6 * s) if 1 <= i <= 5 else 0, head=-8, headDx=-1 * s, armL=28, armR=28,
             legL=((3 * s if i in (1, 5) else 0), 0), legR=((3 * s if i == 3 else 0), 0), tail=-22 - 6 * wave(i, 2),
             sy=0.97 if i in (2, 6) else 1.0, face='angry', tint=RED, amount=0.3 if i in (2, 4) else 0.0) for i in range(8)])
    sad = [0, 0.3, 0.6, 0.85, 1.0, 1.0]
    A['sad'] = dict(delay=150, playback='once', emote='sob', frames=[
        dict(head=14 * k, headDy=1.5 * s * k, sy=1 - 0.06 * k, armL=22 * k, armR=22 * k, tail=26 * k,
             face='sad' if k > 0.2 else 'neutral', tint=BLUE, amount=0.18 * k) for k in sad])
    A['pant'] = dict(delay=100, playback='once', emote='sweat', frames=[
        dict(bob=-1.2 * s * (i % 2), sy=0.96 if i % 2 == 0 else 1.02, lean=-4, head=6, armL=18, armR=18,
             tail=6 * wave(i, 2), face='tired') for i in range(6)])
    sleep = [0, 0.35, 0.65, 0.9, 1.0]
    A['sleep'] = dict(delay=160, playback='hold', emote='yawn', frames=[
        dict(sy=1 - 0.1 * k, sx=1 + 0.04 * k, head=9 * k, headDy=0.8 * s * k, armL=20 * k, armR=20 * k, tail=-18 * k,
             legL=(0, -1.5 * s * k), legR=(0, 1.5 * s * k), face='closed' if k > 0.5 else 'neutral',
             tint=NIGHT, amount=0.18 * k) for k in sleep])
    return A


# ---------------------------------------------------------------- species config

RIGS = {
    'charmander': dict(
        display='小火龍', folder='小火龍', grok=True, views={'front': 1, 'back': 3},
        holes=[(1334, 534)], target_height=52,
        rig=dict(
            front=dict(center=125, ground=395, neck=(115, 195),
                       body=[(130, 230), (120, 300), (85, 255), (180, 250), (130, 205), (120, 340)],
                       head=[(110, 10), (30, 60), (190, 60), (25, 150), (170, 170), (110, 110), (60, 180)],
                       armL=[(72, 215), (15, 250)], armR=[(165, 228), (208, 275)],
                       legL=[(78, 320), (52, 372)], legR=[(165, 330), (165, 392)],
                       tail=[(212, 318), (255, 300), (262, 205), (265, 140), (262, 78)],
                       depth=dict(tail=0, armR=1, legR=1.5, body=2, head=2.5, legL=3, armL=4)),
            back=dict(center=140, ground=380, neck=(135, 180),
                      body=[(140, 230), (140, 300), (95, 262), (190, 262), (140, 195), (120, 340)],
                      head=[(130, 10), (50, 80), (200, 80), (55, 160), (195, 160), (130, 110)],
                      armL=[(75, 205), (15, 250)], armR=[(185, 205), (208, 252)],
                      legL=[(85, 325), (48, 365)], legR=[(195, 335), (215, 372)],
                      tail=[(165, 305), (238, 330), (242, 275), (232, 212), (240, 125)],
                      depth=dict(armL=0, armR=0, legL=1, legR=1, body=2, head=2.5, tail=5))),
        face=dict(front=dict(skin=(85, 55), center=85, line=8, eyes=[(37, 110, 13, 32), (132, 118, 24, 33)]), back=None),
    ),
}

ROWS = ['front', 'front', 'back', 'back', 'back_m', 'back_m', 'front_m', 'front_m']


def steady_emote(emotes, name, index, count):
    data = emotes.frames[base.EMOTE_ACT[name]]
    total = len(data['images'])
    first, last = 3, max(4, int(total * 0.7))
    position = first + round(index * (last - first) / max(1, count - 1))
    box = data['union']
    return np.ascontiguousarray(data['images'][position][box[1]:box[3], box[0]:box[2]]), data['bubbleBottom']


def render_species(sid, cfg, emotes, preview_dir):
    folder = os.path.join(base.SOURCE_ROOT, cfg['folder'])
    grok_file = [f for f in sorted(os.listdir(folder)) if f.startswith('grok')][0]
    path = os.path.join(folder, grok_file)
    views = grok_views(path, cfg['views'], cfg['holes'])
    heights = [v['image'].shape[0] for v in views.values()]
    scale = cfg['target_height'] / max(heights)
    acts = actions(scale)
    palettes = {}
    for name, view in views.items():
        palettes[name] = Palette(shrink(view['image'], scale))

    weights = {name: rig_weights(view['image'], cfg['rig'][name]) for name, view in views.items()}
    rendered = {}
    for action, spec in acts.items():
        for name, view in views.items():
            rig = cfg['rig'][name]
            face = cfg['face'].get(name)
            image = view['image']
            h, w = image.shape[:2]
            cells = []
            for pose in spec['frames']:
                painted = paint_face(image, face, pose.get('face'))
                under = underlay_source(painted, weights[name])
                big = lbs_render(painted, rig, weights[name], pose, (h + PAD * 2, w + PAD * 2), PAD, under)
                small = palettes[name].apply(shrink(big, scale))
                small = tint(small, pose.get('tint'), pose.get('amount', 0))
                anchor = ((rig['center'] + PAD) * scale, (rig['ground'] + PAD) * scale)
                cell = Image.new('RGBA', (CELL, CELL))
                img = Image.fromarray(small, 'RGBA')
                cell.paste(img, (round(CELL / 2 - anchor[0]), round(BASELINE - anchor[1])), img)
                cells.append(cell)
            rendered[(action, name)] = cells

    out_dir = os.path.join(base.PET_ROOT, sid, VERSION)
    os.makedirs(out_dir, exist_ok=True)
    manifest_anims, outputs, sheets = {}, {}, {}
    for action, spec in acts.items():
        n = len(spec['frames'])
        sheet = Image.new('RGBA', (CELL * n, CELL * 8))
        for row, kind in enumerate(ROWS):
            view = kind.replace('_m', '')
            for i, cell in enumerate(rendered[(action, view)]):
                c = cell.transpose(Image.Transpose.FLIP_LEFT_RIGHT) if kind.endswith('_m') else cell.copy()
                body = base.bbox_of(c)
                hide = action == 'sleep' and i == n - 1
                if spec['emote'] and body and not hide:
                    base.overlay_emote(c, steady_emote(emotes, spec['emote'], i, n), body)
                sheet.paste(c, (i * CELL, row * CELL))
        file = action + '.webp'
        digest = base.save_webp(sheet, os.path.join(out_dir, file))
        sheets[action] = sheet
        manifest_anims[action] = dict(file=file, frames=n, frameDelayMs=spec['delay'], durationMs=n * spec['delay'],
                                      playback=spec['playback'],
                                      emote=(dict(name=spec['emote'], roEmotionAct=base.EMOTE_ACT[spec['emote']]) if spec['emote'] else None))
        outputs[action] = dict(width=sheet.width, height=sheet.height, sha256=digest)

    manifest = dict(
        id=sid, displayName=cfg['display'], version=VERSION, status='ro-style-rigged',
        generatedAt=datetime.now(timezone.utc).isoformat(timespec='seconds'), builder='scripts/build-ro-rig-pets.py',
        sourcePolicy='User-licensed source art read-only; never modified. No AI image generation was used by this builder.',
        sources=[dict(file=grok_file, path=path, sha256=base.sha256_file(path), views={k: dict(index=v, box=views[k]['box']) for k, v in cfg['views'].items()},
                      enclosedBackgroundSeeds=[list(p) for p in cfg['holes']], originalModified=False)],
        authoredViews={'front': 'front 3/4 facing screen-left', 'back': 'back 3/4 facing screen-left'},
        directionRows=dict(zip(base.DIRECTIONS, ROWS)),
        method=['two authored views like RO monster sprites', 'per-frame linear-blend skinning of head, torso, arms, legs and tail with depth-ordered compositing',
                'source-resolution facial expression painting', 'fixed per-view 32 colour palette', 'coloured in-line outline',
                'original RO emotion bubbles', 'lossless WebP'],
        frameCountReference='aligned to RO baphomet pet sheet: 8 / 8 / 8 / 6 / 5 frames per action',
        emoteSource=dict(act='data/sprite/이팩트/emotion.act', spr='data/sprite/이팩트/emotion.spr',
                         actSha256=emotes.meta['actSha256'], sprSha256=emotes.meta['sprSha256'], actions=base.EMOTE_ACT),
        logicalCell=dict(width=CELL, height=CELL), pivot=dict(x=CELL // 2, y=BASELINE), runtimeRow=6,
        moods={'喜': 'happy', '怒': 'angry', '哀': 'sad', '樂': 'play'},
        animations=manifest_anims, outputs=outputs,
    )
    with open(os.path.join(out_dir, 'manifest.json'), 'w', encoding='utf-8', newline='\n') as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
        handle.write('\n')
    if preview_dir:
        preview(sid, sheets, acts, preview_dir)
    return manifest


def preview(sid, sheets, acts, preview_dir):
    os.makedirs(preview_dir, exist_ok=True)
    order = ['idle', 'walk', 'run', 'happy', 'play', 'angry', 'sad', 'pant', 'sleep']
    width = max(len(acts[a]['frames']) for a in order)
    for rows, suffix in (([6], ''), ([0, 2, 4, 6], '-dirs')):
        board = Image.new('RGBA', (CELL * width, CELL * len(order) * len(rows)), (198, 214, 170, 255))
        y = 0
        for a in order:
            for r in rows:
                n = len(acts[a]['frames'])
                board.alpha_composite(sheets[a].crop((0, r * CELL, n * CELL, r * CELL + CELL)), (0, y))
                y += CELL
        board.resize((board.width * 2, board.height * 2), Image.Resampling.NEAREST).save(os.path.join(preview_dir, sid + '-rig' + suffix + '.png'))
    frames, durations = [], []
    for a in order:
        spec = acts[a]
        for _ in range(2 if spec['playback'] == 'loop' else 1):
            for i in range(len(spec['frames'])):
                bg = Image.new('RGBA', (CELL * 4, CELL), (198, 214, 170, 255))
                for k, r in enumerate([0, 2, 4, 6]):
                    bg.alpha_composite(sheets[a].crop((i * CELL, r * CELL, i * CELL + CELL, r * CELL + CELL)), (k * CELL, 0))
                frames.append(bg.resize((bg.width * 3, bg.height * 3), Image.Resampling.NEAREST).convert('P', palette=Image.Palette.ADAPTIVE))
                durations.append(spec['delay'])
        durations[-1] += 500
    frames[0].save(os.path.join(preview_dir, sid + '-rig.gif'), save_all=True, append_images=frames[1:], duration=durations, loop=0, disposal=2)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--only', default='')
    parser.add_argument('--preview-dir', default=os.path.join(ROOT, 'tmp', 'ro-style-pets-preview'))
    args = parser.parse_args()
    only = set(filter(None, args.only.split(',')))
    emotes = base.Emotes()
    for sid, cfg in RIGS.items():
        if only and sid not in only:
            continue
        manifest = render_species(sid, cfg, emotes, args.preview_dir)
        print('RO_RIG_PET', sid, {k: v['frames'] for k, v in manifest['animations'].items()})


if __name__ == '__main__':
    main()
