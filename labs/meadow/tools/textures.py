# 貼圖：把 scene/tex/*.png 壓成手機顯示晶片直接能讀的 ASTC，存成 scene/tex/*.astc（連縮小版一起，外面再包一層 gzip）；cover 要逐點準確，改存無損 WebP。
# 用法：pip install astc-encoder-py==0.1.12 pillow numpy && python3 tools/textures.py
# 壓縮器：astc-encoder-py（MIT，K0lb3），裡面是 Arm 官方的 astcenc（Apache-2.0）。只在產生檔案時用，網頁不帶。
import gzip, pathlib
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image
from astc_encoder import ASTCConfig, ASTCContext, ASTCImage, ASTCProfile, ASTCSwizzle, ASTCType

TEX = pathlib.Path(__file__).parent.parent / 'scene/tex'
# 名字：（一塊幾×幾格，要不要上下翻）。葉片有鏤空邊，用最細的一級；岩面和雲都是柔的，可以粗
PLAN = {'leaves': (4, True), 'life': (4, False), 'rock': (5, True), 'rockface': (6, True), 'clouds-lite': (6, True)}


def shrink(a):
    """和 generateMipmap 一樣：四格平均成一格，一路縮到 1×1"""
    out, f = [a], a.astype(np.float32)
    while max(f.shape[:2]) > 1:
        if f.shape[0] > 1: f = (f[0::2] + f[1::2]) / 2
        if f.shape[1] > 1: f = (f[:, 0::2] + f[:, 1::2]) / 2
        out.append(np.clip(np.rint(f), 0, 255).astype(np.uint8))
    return out


def one(name):
    size, flip = PLAN[name]; a = np.asarray(Image.open(TEX / f'{name}.png')); solid = a.shape[2] == 3; a = np.ascontiguousarray(a[::-1] if flip else a)
    if solid: a = np.dstack([a, np.full(a.shape[:2], 255, np.uint8)])
    c = ASTCContext(ASTCConfig(ASTCProfile.LDR, size, size, 1, 98.0)); parts, off = [], None
    for level in shrink(a):
        h, w = level.shape[:2]; d = c.compress(ASTCImage(ASTCType.U8, w, h, 1, level.tobytes()), ASTCSwizzle.from_str('RGB1' if solid else 'RGBA')); parts.append(d)
        if off is None:
            back = ASTCImage(ASTCType.U8, w, h, 1); c.decompress(d, back, ASTCSwizzle.from_str('RGBA')); off = np.sqrt(((np.frombuffer(back.data, np.uint8).reshape(h, w, 4).astype(float) - level) ** 2).mean((0, 1)))
    h, w = a.shape[:2]; raw = bytes([size, len(parts), w.bit_length() - 1, h.bit_length() - 1]) + b''.join(parts); z = gzip.compress(raw, 9, mtime=0); (TEX / f'{name}.astc').write_bytes(z)
    return f'{name:12} {size}×{size}　顯示晶片裡 {w * h * 4 * 4 // 3:>9,} → {len(raw):>9,}　下載 {(TEX / f"{name}.png").stat().st_size:>8,} → {len(z):>8,}　平均誤差 {" ".join(f"{v:.1f}" for v in off)}'


if __name__ == '__main__':
    with ProcessPoolExecutor(4) as pool:
        for line in pool.map(one, PLAN): print(line)
    Image.open(TEX / 'cover.png').save(TEX / 'cover.webp', lossless=True, quality=100, method=6, exact=True); assert Image.open(TEX / 'cover.webp').tobytes() == Image.open(TEX / 'cover.png').tobytes(); print('cover.webp（無損）', (TEX / 'cover.webp').stat().st_size)
