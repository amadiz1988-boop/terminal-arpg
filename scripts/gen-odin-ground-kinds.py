"""G8L-211 踩到的是什麼地：掃全部戶外地圖的地面貼圖，照貼圖名（看不出來的照平均色）找出 沙、雪，
寫成 ops/ro-stack/dashboard/odin-ground-kinds.mjs 的查表（貼圖名的 24 位元雜湊）。開圖時背景執行緒查一次，遊戲中只讀一格。

用法：python scripts/gen-odin-ground-kinds.py [--write | --check | --sheet 圖檔]   （--check：和 repo 裡的一樣嗎；--sheet：每一類最常用的貼圖拼成一張，給人看分得對不對）
素材：RO_CLIENT_FULL_ROOT（預設 E:/codex-task-data/ro-client-full，MANIFEST.csv＋extract/raw；同 scripts/lib/odin-rbl-assets.mjs）。需要 Pillow。
"""
import base64, collections, csv, json, os, re, struct, subprocess, sys
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.environ.get('RO_CLIENT_FULL_ROOT', 'E:/codex-task-data/ro-client-full')
OUT = os.path.join(HERE, 'ops/ro-stack/dashboard/odin-ground-kinds.mjs')
NONE, SAND, SNOW = range(3)  # 草地、泥土、石板沒有反應（使用者 12/25 看過樣片：「看起來不如不要」），和水、岩漿一樣算 NONE
NAMES = ['沒反應', '沙', '雪']
LEAST = 24  # 全部戶外地圖加起來不到這麼多塊的貼圖不列（查不到就沒有反應）


def low(s):  # 只把英文字母變小寫：韓文是原始位元組，不能動（odin-ground-kinds.mjs kindOf 同一個規則）
    return ''.join(chr(ord(c) + 32) if 'A' <= c <= 'Z' else c for c in s).replace('/', '\\').strip()


def crc(s):  # FNV-1a，取 24 位元
    h = 2166136261
    for c in s:
        h = ((h ^ ord(c)) * 16777619) & 0xFFFFFFFF
    return (h ^ (h >> 24)) & 0xFFFFFF


def files():
    rows = {}
    with open(f'{ROOT}/MANIFEST.csv', encoding='utf8', newline='') as f:
        lines = csv.reader(f)
        next(lines)
        for c in lines:
            if len(c) < 10:
                continue
            k = low(base64.b64decode(c[0]).decode('latin1'))
            if (k.endswith('.gnd') or '\\texture\\' in k) and (k not in rows or c[9].strip() == '1'):
                rows[k] = (c[3], c[2])
    return rows


def path(rows, key):
    v = rows.get(key)
    return v and os.path.join(ROOT, 'extract', 'raw', re.sub(r'\.grf$', '', v[0], flags=re.I), *v[1].split('\\'))


def outdoor(maps):  # 哪些圖是戶外：照遊戲自己的規則（odin-gfx-sky.mjs climateOf）
    js = "import('./ops/ro-stack/dashboard/odin-gfx-sky.mjs').then(m=>{let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify(Object.fromEntries(JSON.parse(s).map(x=>[x,m.climateOf(x)])))))})"
    r = subprocess.run(['node', '-e', js], input=json.dumps(maps), capture_output=True, text=True, cwd=HERE, check=True)
    return {m: c for m, c in json.loads(r.stdout).items() if c != 'indoor' and not re.match(r'\d@', m)}


def surfaces(raw):  # 一張地圖：每塊地面用哪張貼圖
    w, h = struct.unpack_from('<II', raw, 6)
    n, size = struct.unpack_from('<II', raw, 18)
    o = 26
    tex = [low(raw[o + i * size:o + (i + 1) * size].split(b'\0')[0].decode('latin1')) for i in range(n)]
    o += n * size
    lights, lx, ly, ls = struct.unpack_from('<IIII', raw, o)
    o += 16 + lights * lx * ly * ls * 4
    tiles = struct.unpack_from('<I', raw, o)[0]
    o += 4
    which = [struct.unpack_from('<H', raw, o + i * 40 + 32)[0] for i in range(tiles)]
    o += tiles * 40
    for i in range(w * h):
        t = struct.unpack_from('<i', raw, o + i * 28 + 16)[0]
        if 0 <= t < tiles and which[t] < n:
            yield tex[which[t]]


def average(file):
    try:
        raw = Image.open(file).convert('RGB').resize((32, 32)).tobytes()
        px = [q for q in zip(raw[::3], raw[1::3], raw[2::3]) if not (q[0] > 200 and q[1] < 60 and q[2] > 200)]
        return tuple(sum(q[i] for q in px) / max(1, len(px)) for i in range(3))
    except Exception:
        return None


# 名字說得清楚的照名字；其餘照平均色（韓文檔名多半只有「地圖名＋編號」）。先寫的先比
KEYS = [
    (NONE, ('물', '바다', '용암', 'water', 'lava', '하늘', 'backside', 'black', 'jt_campf')),  # jt_campf：世界樹（splendide）草地裡的土步道，顏色像沙
    (NONE, ('일본바닥', 'moc_성내', 'las_city_bot', '라헬마을바닥', 'ecl_flower', 'dadami', 'xmas-s5')),  # 顏色像沙但不是沙（12/25 逐張看過）：天津町與崑崙的枯草地和石頭、夢羅克城內石板、起司城黃地、拉赫城內石板、花、榻榻米、圖案。平均色和真的沙重疊，收緊顏色分不開，只能認名字
    # 12/25 全部拼圖逐張看過，真的踩上去不會留腳印的：石磚與城牆、維恩斯的紅色裂岩（사막도시 只留沙的 09、10、11、16、18 與連接 22）、火山岩、山壁、卵石、落葉草地；冰。
    # 半沙半石的看玩家走得到的格子：沙佔一半以上才算沙
    (NONE, ('moc_runbw', 'mo-castle', 'moc-assin', 'des_min', 'des_inn', 'desert_chapel', *(f'사막도시_{n:02}' for n in (1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 14, 15, 17, 19)), '사막도시연결_20', '사막도시연결_21', '토르사막연결', 'moc_맨땅09', 'mocr_맨땅12', '해변모래바닥05', '해변모래바닥07', '태국해변가13', '태국해변가14')),
    (NONE, ('얼음', '빙판', 'crk_y_bot')),
    (SNOW, ('눈바닥', '눈길', 'snow')),
    (NONE, ('절벽', '도시', '돌', '바위', '벽', '계단', '타일', '보도', '블럭', '블록', '대리석', '도로', 'stone', 'rock', 'brick', 'tile', 'block', 'stair', 'road', 'wall', 'prt_y_bot', 'prt_ch_', 'pryd', 'bath')),
    (NONE, ('초원', '잔디', '풀', '숲', 'grass')),
    (SAND, ('모래', '사막', '해변', 'sand', 'desert')),
    (NONE, ('흙', '진흙', '밭', 'mud', 'dirt', 'soil')),
]


def kind(name, rgb, climates):
    try:
        text = name.encode('latin1').decode('cp949')
    except (UnicodeDecodeError, UnicodeEncodeError):
        text = name
    leaf = text.split('\\')[-1]
    r, g, b = rgb or (0, 0, 0)
    light, desert = 0.3 * r + 0.59 * g + 0.11 * b, climates.most_common(1)[0][0] == 'desert'
    green = g >= r - 2 and g > b * 1.16 and g - b > 13
    sandy = r > g > b and r - b >= 26 and light > (95 if desert else 150) and (desert or r - b >= 60)
    for k, words in KEYS:
        if '도시' in words and '사막도시' in leaf:  # 沙漠城鎮的地是沙
            continue
        if any(w in leaf for w in words):
            return NONE if k == SAND and green and max(rgb) - min(rgb) > 24 else k  # 山丘、崖邊整張是綠的：草
    if light < 22 or rgb is None:
        return NONE
    if light > 185 and b >= r + 8:
        return SNOW
    return SAND if sandy and not green else NONE


def scan():
    rows, use, where, climate = files(), collections.Counter(), collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter)
    maps = {k.split('\\')[-1][:-4]: k for k in rows if k.endswith('.gnd')}
    for m, c in outdoor(sorted(maps)).items():
        try:
            raw = open(path(rows, maps[m]), 'rb').read()
        except (OSError, TypeError):
            continue
        if raw[:4] != b'GRGN':
            continue
        for t in surfaces(raw):
            use[t] += 1
            where[t][m] += 1
            climate[t][c] += 1
    out = []
    for t, n in use.most_common():
        if n < LEAST:
            break
        file = path(rows, 'data\\texture\\' + t)
        rgb = average(file) if file else None
        out.append((t, n, kind(t, rgb, climate[t]), rgb, file, [m for m, _ in where[t].most_common(3)]))
    return out


def module(found):
    codes = {}
    for t, _, k, *_ in found:
        h = crc(t)
        assert codes.get(h, k) == k, f'雜湊撞在一起而且種類不同：{t!r}'
        codes[h] = k
    rows = []
    for k in (SAND, SNOW):
        rows.append("  '" + base64.b64encode(b''.join(h.to_bytes(3, 'big') for h in sorted(h for h, v in codes.items() if v == k))).decode() + f"', // {NAMES[k]}")
    return TEMPLATE.replace('@@ROWS@@', '\n'.join(rows)).replace('@@COUNT@@', f'{len(codes):,}').replace('@@SAND@@', str(sum(v == SAND for v in codes.values()))).replace('@@SNOW@@', str(sum(v == SNOW for v in codes.values())))


TEMPLATE = '''// G8L-211 踩到的是什麼地（odin-gfx-touch.mjs、odin-gfx-prints.mjs）：由 scripts/gen-odin-ground-kinds.py 產生，不要手改。@@COUNT@@ 張戶外地面貼圖照貼圖名（看不出來的照平均色）找出沙 @@SAND@@ 張、雪 @@SNOW@@ 張；其他（草地、泥土、石板、水）沒有反應，不列。
// 開圖時背景執行緒（odin-rbl-worker-loads.mjs packGround）查一次，每塊地一個位元組；遊戲中只讀那一格，不看貼圖、不算顏色。
// 種類編號同 odin-gfx-touch-glsl.mjs LOOK：0 沒有反應、1 沙、2 雪。每一列：貼圖名雜湊（FNV-1a 折成 24 位元），3 個位元組一個。
const TABLE = [
@@ROWS@@
];
let codes = null;
export function kindOf(name) {
  if (!codes) { codes = new Map(); TABLE.forEach((row, k) => { const b = atob(row); for (let i = 0; i < b.length; i += 3) codes.set(b.charCodeAt(i) << 16 | b.charCodeAt(i + 1) << 8 | b.charCodeAt(i + 2), k + 1); }); }
  let h = 2166136261; for (const c of String(name).trim()) { const v = c === '/' ? 92 : c.charCodeAt(0); h = Math.imul(h ^ (v > 64 && v < 91 ? v + 32 : v), 16777619) >>> 0; } // 只把英文變小寫：韓文是原始位元組
  return codes.get((h ^ (h >>> 24)) & 0xffffff) ?? 0;
}
// 整張圖每塊地（2×2 走路格）是什麼：ground＝Legacy Loaders/Ground.js 讀好的那一份（測試給的假地面沒有 surfaces：回 null）
export function groundKinds({ width, height, textures, tiles, surfaces }) {
  if (!tiles || !surfaces) return null;
  const by = textures.map(kindOf), out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) { const t = tiles[surfaces[i].tile_up]; out[i] = t ? by[t.texture] : 0; }
  return out;
}
'''


def sheet(found, file):
    size, cols, rows = 96, 16, []
    for k in range(3):
        rows += [[x for x in found if x[2] == k][i * cols:(i + 1) * cols] for i in range(4 if k else 2)]
    im = Image.new('RGB', (cols * (size + 4), len(rows) * (size + 18)), (40, 40, 40))
    d = ImageDraw.Draw(im)
    for j, row in enumerate(rows):
        for i, (t, n, k, rgb, f, maps) in enumerate(row):
            try:
                im.paste(Image.open(f).convert('RGB').resize((size, size)), (i * (size + 4), j * (size + 18)))
            except Exception:
                pass
            d.text((i * (size + 4), j * (size + 18) + size + 2), f'{k} {maps[0][:12]}', fill=(255, 255, 255))
    im.save(file, quality=88)


if __name__ == '__main__':
    found = scan()
    text = module(found)
    for k in range(3):
        print(NAMES[k], sum(1 for x in found if x[2] == k), '張', sum(x[1] for x in found if x[2] == k), '塊')
    if '--list' in sys.argv:
        for x in found[:int(sys.argv[sys.argv.index('--list') + 1])]:
            print(NAMES[x[2]], x[1], x[0].encode('latin1').decode('cp949', 'replace'), x[3] and [round(v) for v in x[3]], x[5])
    if '--sheet' in sys.argv:
        sheet(found, sys.argv[sys.argv.index('--sheet') + 1])
    if '--write' in sys.argv:
        with open(OUT, 'w', encoding='utf8', newline='\n') as f:
            f.write(text)
        print('寫好', OUT, len(text), '位元組')
    if '--check' in sys.argv and open(OUT, encoding='utf8').read() != text:
        sys.exit('odin-ground-kinds.mjs 不是最新的：python scripts/gen-odin-ground-kinds.py --write')
