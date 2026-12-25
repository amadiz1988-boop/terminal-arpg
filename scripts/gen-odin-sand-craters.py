"""G8L-211 大範圍技能在沙地打出來的坑：離線先算好 3 款坑的高低圖（坑、斷斷續續的矮沙堤）、1 張散落的沙塊（撒在坑邊和外圈，大小固定、不跟著坑放大）與 1 張整片翻亂的沙（無縫、大小淺坑疊在一起），
存成一張灰階小圖（WebP），寫進 ops/ro-stack/dashboard/odin-sand-craters.mjs。遊戲中打到的那一刻才把幾個坑印到一塊地上，明暗用當下的太陽方向算（odin-gfx-prints.mjs）。

高低的意思：負的往下挖、正的堆起來。坑：1＝坑底那麼深；散落的沙塊：1＝LUMP×半寬；翻亂的沙：1＝TALL 格。堆出來的沙坡用「太陡就滑下去」反覆推到停（乾沙休止角約 34 度），所以坡看起來是鬆的。
用法：python scripts/gen-odin-sand-craters.py [--write | --check] [--preview 圖檔]    需要 numpy、Pillow。種子固定；--check 比的是解開後的高低（不同版的 WebP 壓出來位元組會不同）。
"""
import base64, io, os, re, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, 'ops/ro-stack/dashboard/odin-sand-craters.mjs')
SIZE, FINE = 128, 4                 # 一款幾點見方；先用幾倍大算再縮小
EDGE = 0.46                         # 坑緣在半徑的幾成（其餘是堤與濺出去的沙）
DEEP, SLOPE = 0.40, 0.68            # 坑深是坑半徑的幾成；34 度
CELLS, TALL = 4, 0.2                # 翻亂的沙：一張蓋幾格見方、1＝幾格高
LUMP = 0.1                          # 散落的沙塊：1＝半寬的幾成
SCALE = 100                         # 灰階 128＝平的，差 100＝1


def lattice(rng, n, across):        # 平滑的亂數，無縫
    k = rng.random((across, across)) * 2 - 1
    t = np.arange(n) / n * across
    i = np.floor(t).astype(int)
    f = t - i
    f = f * f * (3 - 2 * f)
    a, b = i % across, (i + 1) % across
    rows = k[a][:, :] * (1 - f)[:, None] + k[b][:, :] * f[:, None]
    return rows[:, a] * (1 - f) + rows[:, b] * f


def ring(rng, theta, lobes):        # 繞坑一圈的起伏 -1～1
    k = rng.random(lobes) * 2 - 1
    t = (theta / (2 * np.pi) % 1) * lobes
    i = np.floor(t).astype(int)
    f = t - i
    f = f * f * (3 - 2 * f)
    return k[i % lobes] * (1 - f) + k[(i + 1) % lobes] * f


def settle(h, steep, rounds):       # 一點之間高低差超過 steep 的地方往低處滑
    for _ in range(rounds):
        move = np.zeros_like(h)
        for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)):
            slip = np.clip(h - np.roll(h, sh, axis=ax) - steep, 0, None) * 0.22
            move -= slip
            move += np.roll(slip, -sh, axis=ax)
        h = h + move
    return h


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def shrink(h):
    n = h.shape[0] // FINE
    return h.reshape(n, FINE, n, FINE).mean(axis=(1, 3))


def crater(seed):
    rng, n = np.random.default_rng(seed), SIZE * FINE
    y, x = np.mgrid[0:n, 0:n]
    x, y = (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1
    turn, squash = rng.random() * np.pi, 0.84 + 0.14 * rng.random()
    u, v = x * np.cos(turn) + y * np.sin(turn), (y * np.cos(turn) - x * np.sin(turn)) / squash
    r, th = np.hypot(u, v), np.arctan2(v, u)
    a = EDGE * (1 + 0.20 * ring(rng, th, 5) + 0.07 * ring(rng, th, 11))
    q = r / a * (1 + 0.16 * lattice(rng, n, 9) + 0.11 * lattice(rng, n, 19) + 0.05 * lattice(rng, n, 41))  # 小的不規則用平面上的亂數：照角度算會變成一道一道放射的紋
    bowl = -np.clip(1 - q ** 2.0, 0, 1)   # 碗形：坑底只有中間一小塊平
    # 沙堤：靠坑那邊陡、往外慢慢低下去；高低差很多，有缺口
    height = np.clip(0.22 + 0.62 * ring(rng, th, 4) + 0.40 * ring(rng, th, 9) + 0.45 * lattice(rng, n, 13), 0.0, 1.0) * 0.70
    crest = 1.15 + 0.13 * ring(rng, th, 7)
    bank = height * np.where(q < crest, np.exp(-((q - crest) / 0.18) ** 2), np.exp(-(q - crest) / 0.34))
    lumps = lattice(rng, n, 11) * 0.45 + lattice(rng, n, 23) * 0.35 + lattice(rng, n, 58) * 0.30
    h = bowl + bank * (1 + 0.6 * lumps)
    h += 0.06 * lumps * smooth(2.0, 0.7, q) + 0.24 * lumps * smooth(0.45, 0.85, q) * smooth(1.3, 0.95, q)  # 坑壁塌下來的沙一塊一塊的
    h = settle(h, SLOPE * (2 / n) / (EDGE * DEEP) * 1.12, 90)
    return shrink(h * smooth(1.0, 0.80, np.hypot(x, y) + 0.05 * ring(rng, th, 9)))


def clod(h, x, y, cx, cy, s, tall, rng):  # 一塊沙疊上去：中心、大小；五六個隨便切的面，有稜有角
    dx, dy = x - cx, y - cy
    m = rng.integers(5, 8)
    t = (np.arange(m) + 0.75 * rng.random(m)) / m * 2 * np.pi
    k = np.min([1 - (dx * np.cos(a) + dy * np.sin(a)) / (s * w) for a, w in zip(t, 0.6 + 0.7 * rng.random(len(t)))], axis=0)
    on = (k > 0) & (np.hypot(dx, dy) < 2.2 * s)
    h[on] += np.minimum(k[on], 0.62) * s * tall


def debris(seed):                   # 散落的沙塊：少數幾塊大的帶著一堆碎的，擠成幾堆；有的半埋在鬆沙裡
    rng, n = np.random.default_rng(seed), SIZE * FINE
    y, x = np.mgrid[0:n, 0:n]
    x, y, h = (x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1, np.zeros((n, n))
    heaps = rng.normal(0, 0.40, (6, 2))
    for i in range(70):
        big = i < 4
        s = 0.075 + 0.045 * rng.random() if big else 0.020 + 0.045 * rng.random() ** 2.6
        cx, cy = np.clip(heaps[rng.integers(0, 6)] + rng.normal(0, 0.08 if big else 0.22, 2), -0.8, 0.8)
        h += 0.25 * (s / 0.1) * np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (1.8 * s) ** 2) * rng.random()
        clod(h, x, y, cx, cy, s, 7.5, rng)
    return shrink(settle(h, SLOPE * (2 / n) / LUMP * 1.5, 24) * smooth(1.0, 0.82, np.hypot(x, y)))


def churn(seed):                    # 整片翻亂的沙：大大小小的淺坑一個蓋一個、堆起來的沙一段一段的，加上散落的沙塊；上下左右接得起來。單位：格
    rng, n = np.random.default_rng(seed), SIZE * FINE
    h = 0.050 * lattice(rng, n, 5) + 0.030 * lattice(rng, n, 11)
    grit = lattice(rng, n, 41) * 0.6 + lattice(rng, n, 86) * 0.4

    def near(reach):                # 隨便挑一處：那附近一小塊的格子編號與離中心多遠（格），繞過邊界
        c, w = rng.random(2) * n, int(np.ceil(reach / CELLS * n))
        i, j = (int(c[0]) + np.arange(-w, w + 1)), (int(c[1]) + np.arange(-w, w + 1))
        return np.ix_(j % n, i % n), np.meshgrid((i + 0.5 - c[0]) / n * CELLS, (j + 0.5 - c[1]) / n * CELLS)
    for r in 0.18 + 0.50 * rng.random(46) ** 1.6:
        at, (dx, dy) = near(1.9 * r)
        th = np.arctan2(dy, dx)
        q = np.hypot(dx, dy) / (r * (1 + 0.26 * ring(rng, th, 5) + 0.14 * ring(rng, th, 11)))
        heap = np.clip(1.5 * ring(rng, th, 3) + 0.7 * ring(rng, th, 8), 0, 1) * np.exp(-((q - 1.2) / 0.26) ** 2) * 0.22 * r  # 沙只堆在幾段
        h[at] = h[at] * (1 - 0.8 * smooth(1.35, 0.7, q)) + heap - np.clip(1 - q ** 2.0, 0, 1) ** 1.3 * 0.24 * r
    for _ in range(60):
        s = 0.014 + 0.10 * rng.random() ** 3.0
        at, (dx, dy) = near(2.4 * s)
        part = h[at]
        clod(part, dx, dy, 0, 0, s, 1.0, rng)
        h[at] = part
    h = settle(h * (1 + 0.25 * grit) + 0.020 * grit, SLOPE * CELLS / n, 60)
    return shrink(h - h.mean()) / TALL


SEEDS, DEBRIS, CHURN = (3, 11, 20), 8, 5
code = lambda h: np.clip(np.round(128 + h * SCALE), 0, 255).astype(np.uint8)


def sheet():                        # 上面兩排：三款坑、散落的沙塊；最下面翻亂的沙（右邊空著＝平的）
    p = [code(crater(s)) for s in SEEDS] + [code(debris(DEBRIS))]
    return np.concatenate([np.hstack(p[:2]), np.hstack(p[2:]), np.hstack([code(churn(CHURN)), np.full((SIZE, SIZE), 128, np.uint8)])])


def module(art):
    b = io.BytesIO()
    Image.fromarray(art).convert('RGB').save(b, 'WEBP', quality=86, method=6)
    return f'''// G8L-211 大範圍技能在沙地打出來的坑（odin-gfx-prints.mjs 印到地上）：由 scripts/gen-odin-sand-craters.py 離線算好，不要手改。
// 一張灰階小圖 {art.shape[1]}×{art.shape[0]}：三款坑、一張散落的沙塊各 {SIZE} 點見方，最下面左邊是整片翻亂的沙（無縫、{CELLS}×{CELLS} 格）。128＝平的，差 {SCALE}＝1（坑：坑底那麼深；沙塊：半寬的 {LUMP}；翻亂的沙：{TALL} 格）。
// edge：坑緣在半徑的幾成；deep：坑深是坑半徑的幾成
export const CRATER = Object.freeze({{ size: {SIZE}, edge: {EDGE}, deep: {DEEP}, lump: {LUMP}, cells: {CELLS}, tall: {TALL}, scale: {SCALE} }});
export const CRATER_ART = '{base64.b64encode(b.getvalue()).decode()}'; // WebP
'''


if __name__ == '__main__':
    art = sheet()
    if '--preview' in sys.argv:
        Image.fromarray(art).resize((art.shape[1] * 4, art.shape[0] * 4), Image.BICUBIC).save(sys.argv[sys.argv.index('--preview') + 1])
    if '--write' in sys.argv:
        text = module(art)
        with open(OUT, 'w', encoding='utf8', newline='\n') as f:
            f.write(text)
        print('寫好', OUT, len(text), '位元組')
    if '--check' in sys.argv:
        had = np.asarray(Image.open(io.BytesIO(base64.b64decode(re.search(r"CRATER_ART = '([^']+)'", open(OUT, encoding='utf8').read())[1]))).convert('L')).astype(int)
        if had.shape != art.shape or np.abs(had - art).mean() > 3:
            sys.exit('odin-sand-craters.mjs 不是最新的：python scripts/gen-odin-sand-craters.py --write')
        print('一致')
