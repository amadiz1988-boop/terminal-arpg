#!/usr/bin/env python3
"""前後圖比對：python3 tools/compare.py <前資料夾> <後資料夾> [併排圖輸出.jpg]
每個場景印：平均差（0～255）、差超過 8 的像素比例、差超過 24 的像素比例、最大差。同名 png 才比；資料夾可以多一層。"""
import sys, pathlib
import numpy as np
from PIL import Image, ImageDraw
a, b = (dict((p.name, p) for p in pathlib.Path(d).rglob('*.png')) for d in sys.argv[1:3]); rows = []
for n in sorted(a.keys() & b.keys()):
    x, y = (np.asarray(Image.open(d[n]).convert('RGB')).astype(int) for d in (a, b)); d = np.abs(x - y).max(2)
    print(f'{n[:-4]:9} 平均 {np.abs(x - y).mean():.3f}　>8：{(d > 8).mean() * 100:.2f}%　>24：{(d > 24).mean() * 100:.3f}%　最大 {d.max()}')
    rows.append([x, y, np.repeat(np.clip(d * 4, 0, 255)[..., None], 3, 2)])
if len(sys.argv) > 3:  # 每個場景三張：前、後、差（放大 4 倍）
    h, w = rows[0][0].shape[:2]; s = 0.5; W, H = int(w * s), int(h * s); out = Image.new('RGB', (W * 3 * len(rows), H))
    for i, r in enumerate(rows):
        for k, im in enumerate(r): out.paste(Image.fromarray(im.astype('uint8')).resize((W, H), Image.LANCZOS), ((i * 3 + k) * W, 0))
    out.save(sys.argv[3], quality=88)
