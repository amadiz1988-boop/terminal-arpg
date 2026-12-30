"""python -I scripts/wardrobe-colors.py 外部空目錄 < art.jsonl（Pillow）。"""
import base64
import colorsys
import json
import sys
from collections import Counter
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps


def wear(layers):
    parts = []
    for w, h, raw, x, y, mirror, sx, sy, angle, *tint in layers:
        im = Image.frombytes('RGBA', (w, h), base64.b64decode(raw))
        if tint:
            im = Image.merge('RGBA', [band.point(lambda v: v * factor / 255) for band, factor in zip(im.split(), tint[0])])
        if mirror:
            im = ImageOps.mirror(im)
        im = im.resize((max(1, round(w * sx)), max(1, round(h * sy)))).rotate(-angle, expand=True)
        parts.append((x - im.width // 2, y - im.height // 2, im))
    if parts:
        left, top = min(x for x, y, im in parts), min(y for x, y, im in parts)
        canvas = Image.new('RGBA', (max(x + im.width for x, y, im in parts) - left,
                                    max(y + im.height for x, y, im in parts) - top))
        for x, y, im in parts:
            canvas.alpha_composite(im, (x - left, y - top))
        return canvas


# 門檻用品名裡寫明顏色的 549 件（例：波浪假髮(紅)）調出來：第一主色對 79%，前三主色含正解 91%。
def color(r, g, b):
    hue, sat, val = colorsys.rgb_to_hsv(r, g, b)
    hue *= 360
    if val < 51 or (val < 111 and sat < .51):
        return '黑'
    if sat < .13:
        return '白' if val >= 215 else '灰'
    if hue >= 346 or hue < 8:
        if val < 179 and sat < .32:
            return '棕'
        return '粉' if sat < .44 and val >= 160 else '紅'
    if hue < 26:
        return '橙' if val >= 178 and sat >= .5 else '棕'
    if hue < 68:
        return '棕' if val < 130 else '黃'
    if 300 < hue < 330 and val > 200 and sat < .5:
        return '粉'
    for end, label in zip([160, 188, 262, 330, 346], '綠青藍紫粉'):
        if hue < end:
            return label


def palette(images):
    total = Counter()
    for im in images:
        counts = Counter()
        for n, (r, g, b, a) in im.getcolors(im.width * im.height):
            if a >= 96 and (r, g, b) != (255, 0, 255):
                label = color(r, g, b)
                # 描邊與陰影多半是黑、灰、棕，偏暗的像素也少算一點。
                counts[label] += n * a * {'黑': .61, '灰': .48, '棕': .23}.get(label, 1) * (.28 + max(r, g, b) / 255)
        size = sum(counts.values())
        total.update({k: v / size for k, v in counts.items()})
    return [k + '色' for k, v in total.most_common(3) if v >= .14 * sum(total.values())]


def sheets(out):
    font = ImageFont.truetype('C:/Windows/Fonts/msjh.ttc', 11)
    rows = []
    for line in sys.stdin.buffer:
        row = json.loads(line)
        images = [wear(row.pop('layers'))]
        icon = row.pop('icon', None)
        if icon:
            images.insert(0, Image.open(icon).convert('RGBA'))
        images = [im.crop(im.getbbox()) for im in images if im and im.getbbox()]
        row['colors'] = palette(images)
        row['sources'] = len(images)
        if not images:
            print('無圖', row['id'], row['name'])
            continue
        cell = Image.new('RGB', (152, 57), '#b6b5b7')
        for i, im in enumerate(images):
            im = ImageOps.contain(im, (70, 40), Image.Resampling.NEAREST)
            cell.paste(im, (36 + i * 74 - im.width // 2, 21 - im.height // 2), im)
        ImageDraw.Draw(cell).text((1, 40), str(row['id']) + row['name'], font=font, fill='black')
        rows.append((row, cell))
    rows.sort(key=lambda pair: (pair[0]['slots'][0], pair[0]['name'][::-1]))
    for start in range(0, len(rows), 48):
        sheet = Image.new('RGB', (918, 464), 'white')
        for i, (_, cell) in enumerate(rows[start:start+48]):
            sheet.paste(cell, (i % 6 * 153, i // 6 * 58))
        sheet.save(out / f'{start//48}.png')
    (out / 'colors.json').write_text(json.dumps([row for row, _ in rows], ensure_ascii=False), encoding='utf8')


if __name__ == '__main__':
    assert palette([Image.new('RGBA', (2, 2), 'red'), Image.new('RGBA', (4, 4))]) == ['紅色']
    dest = Path(sys.argv[1]).resolve()
    if dest.is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError('圖不可放在倉庫')
    dest.mkdir()
    sheets(dest)
