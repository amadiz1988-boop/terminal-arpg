"""G8L-211 龍捲風捲起什麼顏色的土：每張戶外地圖的地面貼圖平均色（照各貼圖鋪了幾塊加權），寫成 ops/ro-stack/dashboard/odin-gfx-funnel-soil.mjs。
用法：python tools/weather-funnel/gen-soil.py [--check]   素材與讀法同 scripts/gen-odin-ground-kinds.py。需要 Pillow。"""
import collections, importlib.util, os, sys
HERE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
spec = importlib.util.spec_from_file_location('kinds', os.path.join(HERE, 'scripts/gen-odin-ground-kinds.py')); K = importlib.util.module_from_spec(spec); spec.loader.exec_module(K)
OUT = os.path.join(HERE, 'ops/ro-stack/dashboard/odin-gfx-funnel-soil.mjs')

rows, colour, groups = K.files(), {}, collections.defaultdict(list)
maps = {k.split('\\')[-1][:-4]: k for k in rows if k.endswith('.gnd')}
for m in sorted(K.outdoor(sorted(maps))):
    try:
        raw = open(K.path(rows, maps[m]), 'rb').read()
    except (OSError, TypeError):
        continue
    if raw[:4] != b'GRGN':
        continue
    total, n = [0, 0, 0], 0
    for t, count in collections.Counter(K.surfaces(raw)).items():
        if t not in colour:
            file = K.path(rows, 'data\\texture\\' + t)
            colour[t] = K.average(file) if file else None
        rgb = colour[t]
        if rgb and sum(rgb) > 60:  # 全黑的是地圖外面，不是地
            total = [a + b * count for a, b in zip(total, rgb)]
            n += count
    if n:
        groups[''.join('%x' % round(v / n / 17) for v in total)].append(m)

text = '''// G8L-211 龍捲風捲起什麼顏色的土：每張戶外地圖的地面平均色（每色 16 階）。由 tools/weather-funnel/gen-soil.py 產生，不要手改。@@N@@ 張。
const TABLE = '@@ROWS@@';
let soils = null;
export function soilOf(map) { // [紅, 綠, 藍] 0～1；沒列到＝null
  if (!soils) { soils = new Map(); for (const row of TABLE.split(' ')) for (const m of row.slice(3).split(',')) soils.set(m, [0, 1, 2].map(i => parseInt(row[i], 16) / 15)); }
  return soils.get(String(map).replace(/\\.\\w+$/, '')) ?? null;
}
// 給 funnel.frame({ groundOf })：腳下是海、沙還是土。ground＝讀好的地面（kinds、width、height，每塊 2×2 走路格）；wet(x, z)＝那裡是不是水面
export function groundOf(map, ground, wet = () => false) {
  const soil = soilOf(map) ?? undefined, K = ground?.kinds, cell = (v, n) => Math.min(n - 1, Math.max(0, v >> 1));
  return (x, z) => (wet(x, z) ? { kind: 'sea' } : { kind: K && K[cell(z, ground.height) * ground.width + cell(x, ground.width)] === 1 ? 'sand' : 'land', soil });
}
'''.replace('@@N@@', str(sum(map(len, groups.values())))).replace('@@ROWS@@', ' '.join(c + ','.join(groups[c]) for c in sorted(groups)))
if '--check' in sys.argv:
    sys.exit(0 if open(OUT, encoding='utf8', newline='').read() == text else '和 repo 裡的不一樣')
open(OUT, 'w', encoding='utf8', newline='').write(text)
print(len(text), '位元組', sum(map(len, groups.values())), '張', len(groups), '種顏色')
