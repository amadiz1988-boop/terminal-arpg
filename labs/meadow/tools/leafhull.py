#!/usr/bin/env python3
"""葉片貼圖四格各找一個包得住所有葉子的多邊形，寫到 scene/hull.js。用法：python3 tools/leafhull.py [點數，預設 8]
往外多留 4 個圖素（512 格的 0.8%），縮小取樣時邊緣才不會被切到。"""
import sys, pathlib
import numpy as np
from PIL import Image, ImageFilter
ROOT = pathlib.Path(__file__).resolve().parent.parent / 'scene'; N = int(sys.argv[1]) if len(sys.argv) > 1 else 8; GROW = 4
alpha = np.asarray(Image.open(ROOT / 'tex/leaves.png').convert('RGBA'))[..., 3][::-1]  # 著色器裡的圖是上下翻過的
def convex(P):
    P = sorted(map(tuple, P)); out = []
    for run in (P, P[::-1]):
        h = []
        for p in run:
            while len(h) > 1 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0: h.pop()
            h.append(p)
        out += h[:-1]
    return [np.array(p, float) for p in out]
def fewer(P, k):  # 每次拿掉一條邊，讓兩邊的邊延長相交，挑多出來的面積最小的
    while len(P) > k:
        best, n = None, len(P)
        for i in range(n):
            a, b, c, d = P[i - 1], P[i], P[(i + 1) % n], P[(i + 2) % n]; u, v, w = b - a, c - d, c - b; det = u[0] * v[1] - u[1] * v[0]
            if abs(det) < 1e-9: continue
            s, t = (w[0] * v[1] - w[1] * v[0]) / det, (w[0] * u[1] - w[1] * u[0]) / det
            if s < 0 or t < 0: continue
            x = b + u * s
            if x.min() < -1e-6 or x.max() > 512 + 1e-6: continue
            g = abs((b[0] - x[0]) * (c[1] - x[1]) - (b[1] - x[1]) * (c[0] - x[0]))
            if best is None or g < best[0]: best = (g, i, x)
        _, i, x = best; P[i] = x; P.pop((i + 1) % n)
    return np.array(P)
out = []
for y in range(2):
    for x in range(2):
        m = Image.fromarray(((alpha[y * 512:(y + 1) * 512, x * 512:(x + 1) * 512] > 20) * 255).astype('uint8')).filter(ImageFilter.MaxFilter(GROW * 2 + 1)); ys, xs = np.nonzero(np.asarray(m))
        P = fewer(convex(np.concatenate([np.stack([xs + i, ys + j], 1) for i in (0, 1) for j in (0, 1)])), N); print(f'格 {x},{y}：面積 {abs(np.dot(P[:, 0], np.roll(P[:, 1], -1)) - np.dot(P[:, 1], np.roll(P[:, 0], -1))) / 2 / 512 ** 2:.3f}'); out += [round(v, 4) for v in (P / 256 - 1).ravel().tolist()]
(ROOT / 'hull.js').write_text(f'// 由 tools/leafhull.py 產生：葉片貼圖四格各一個 {N} 邊形（-1～1），格子順序 x + 2y\nexport const HULL_N = {N}, HULL = {out};\n')
