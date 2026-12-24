"""G8L-211 大範圍傷害技能真正多大（地面被掀開多大一塊用）：從伺服器的 rAthena 技能資料（db/re/skill_db.yml，連 db/import/ 的覆蓋一起）產生
ops/ro-stack/dashboard/odin-skill-areas.mjs。一條通用規則，不寫任何單招特例（使用者 12/24：「技能太多，不可能每一個都個別做效果」）。

範圍＝伺服器算傷害的格數：SplashArea；地面技能用 Unit 的 Layout＋Range；-1＝全螢幕（SplashArea）或不規則形狀（Layout，當 3 格）。每一級可以不一樣。

用法：python scripts/gen-odin-skill-areas.py [--write | --check] [rathena 的 db 資料夾]   （預設讀 RATHENA_DB 或正式機那一份，只讀；--check：和 repo 裡的一樣嗎，技能資料改了要重產）
"""
import os, sys
import yaml

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, 'ops/ro-stack/dashboard/odin-skill-areas.mjs')
DB = os.environ.get('RATHENA_DB', 'C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/rathena/db')
FULL, LIMIT = -1, 6 * 1024


def load(folder):
    skills = {}
    for part in ('re', 'import'):  # 後讀的蓋前面的同一欄
        file = os.path.join(folder, part, 'skill_db.yml')
        if part == 'import' and not os.path.exists(file):
            continue
        with open(file, encoding='utf8') as f:
            for s in (yaml.load(f, Loader=getattr(yaml, 'CSafeLoader', yaml.SafeLoader)) or {}).get('Body') or []:
                skills.setdefault(s['Id'], {}).update(s)
    return [skills[k] for k in sorted(skills)]


def levels(v, key, top):  # 每一級多少；表裡列到第幾級就幾個（超過最高等級的是怪物、裝備用的）
    if not isinstance(v, list):
        return [v or 0] * top
    by, out, last = {x['Level']: x.get(key, 0) for x in v}, [], 0
    for n in range(1, max(top, max(by)) + 1):
        last = by.get(n, last)
        out.append(last)
    return out


def radii(s):
    unit, top = s.get('Unit') or {}, s.get('MaxLevel', 1)
    a, b, c = levels(s.get('SplashArea'), 'Area', top), levels(unit.get('Layout'), 'Size', top), levels(unit.get('Range'), 'Size', top)
    n = max(len(a), len(b), len(c))
    a, b, c = ((x + [x[-1]] * n)[:n] for x in (a, b, c))
    return [FULL if x == FULL else max(x, (3 if y == FULL else y) + max(0, z)) for x, y, z in zip(a, b, c)]


def code(r):
    return '*' if r == FULL else '0123456789abcdefghijklmnopqrstuvwxyz'[min(r, 35)]


def row(s):
    if s.get('Type') not in ('Weapon', 'Magic', 'Misc') or (s.get('DamageFlags') or {}).get('NoDamage'):
        return None
    r = radii(s)
    if not any(r):
        return None
    return f"{s['Id']}:" + (code(r[0]) if len(set(r)) == 1 else ''.join(map(code, r)))


def module(folder):
    found = [x for x in map(row, load(folder)) if x]
    return f'''// G8L-211 大範圍傷害技能真正多大（odin-gfx-touch.mjs：地面被掀開多大一塊）：由 scripts/gen-odin-skill-areas.py 從伺服器的 rAthena 技能資料產生，不要手改。{len(found)} 招；沒有範圍的不列。
// 每一筆：技能編號:每一級幾格（36 進位，*＝全螢幕，每級一樣只寫一個）。N 格＝(2N＋1) 見方
const TABLE = '{' '.join(found)}';
let areas = null;
export function areaOf(id, level = 0) {{ // 這一招這一級幾格（全螢幕＝Infinity）；不是大範圍傷害技能回 0
  areas ??= new Map(TABLE.split(' ').map(x => x.split(':'))); const m = areas.get(String(id)); if (!m) return 0; const c = m[Math.min(m.length, Math.max(1, level || 1)) - 1]; return c === '*' ? Infinity : parseInt(c, 36);
}}
export const areaIds = () => TABLE.split(' ').map(x => parseInt(x, 10)); // 測試用：全部編號
'''


if __name__ == '__main__':
    paths = [a for a in sys.argv[1:] if not a.startswith('--')]
    text = module(paths[0] if paths else DB)
    size = len(text.encode('utf8'))
    print(size, '位元組', text.count(' ', text.index("TABLE = '"), text.index("';", text.index("TABLE = '"))) - 1, '招')
    if size > LIMIT:
        sys.exit(f'表超過 {LIMIT} 位元組')
    if '--write' in sys.argv:
        with open(OUT, 'w', encoding='utf8', newline='\n') as f:
            f.write(text)
        print('寫好', OUT)
    if '--check' in sys.argv and open(OUT, encoding='utf8').read() != text:
        sys.exit('odin-skill-areas.mjs 不是最新的（技能資料改過）：python scripts/gen-odin-skill-areas.py --write')
