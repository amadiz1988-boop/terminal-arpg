"""重算 NPC 外觀重複統計。輸入全部唯讀；人工判讀放在 judgement.csv。

python3 build.py --npc-dir <npc-inventory.csv 所在資料夾> --npc-hpp <rAthena src/map/npc.hpp> --mob-db <rAthena db/re/mob_db.yml>
"""
import argparse, csv, json, re
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).parent
ap = argparse.ArgumentParser()
for flag in ('npc-dir', 'npc-hpp', 'mob-db'):
    ap.add_argument('--' + flag, type=Path, required=True)
args = ap.parse_args()


def read(path):
    with open(path, encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def write(name, head, rows):
    with open(HERE / name, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(head)
        w.writerows(rows)


def enum(text):
    part = text.split('enum e_job_types', 1)[1].split('{', 1)[1].split('}', 1)[0]
    part = re.sub(r'//[^\n]*|/\*.*?\*/', '', part, flags=re.S)
    out, value = {}, -1
    for seg in part.split(','):
        m = re.fullmatch(r'\s*(\w+)(?:\s*=\s*(-?\w+))?\s*', seg)
        if m:
            value = int(m[2], 0) if m[2] else value + 1
            out[m[1].removeprefix('JT_')] = value
    return out


ids = enum(args.npc_hpp.read_text(encoding='utf-8'))
const = {v: k for k, v in ids.items() if not k.startswith('NPC_RANGE')}
mobs = {int(i): n for i, n in re.findall(r'\n  - Id: (\d+)\n    AegisName: (\S+)', args.mob_db.read_text(encoding='utf-8'))}
inventory = read(args.npc_dir / 'npc-inventory.csv')
characters = {k: r for r in read(args.npc_dir / 'NPC角色中文清單.csv') for k in r['位置鍵'].split(';')}
entrances = json.loads((args.npc_dir / 'inventory-provenance.json').read_text(encoding='utf-8'))['interior_entrances']
judged = {int(r['外觀編號']): r for r in read(HERE / 'judgement.csv')}
tint = {r['城鎮代碼']: r['城鎮'] for r in read(HERE / 'town-tint.csv')}

# 沒有人像的外觀（依公開代號）；魔物博物館的展示品另外按來源檔判斷
NO_PORTRAIT = {722: '旗子', 888: '信箱', 857: '告示牌', 564: '自動販賣機', 10375: '自動販賣機', 406: '石碑裝置', 550: '洞穴裂縫',
               557: '土堆沙坑', 802: '控制器', 10007: '傳送點', 10005: '物件', 10131: '物件', 10429: '物件',
               1193: '物件', 1078: '植物', 81: '動物', 876: '動物', 890: '動物', 938: '動物', 955: '動物', 909: '動物', 10050: '動物', 1323: '動物'}
HUB_OBJECT = [('望遠鏡', '物件'), ('銅象', '雕像石碑'), ('銅像', '雕像石碑'), ('石碑', '雕像石碑'), ('留言板', '告示牌'), ('告示欄', '告示牌'),
              ('指路樹', '告示牌'), ('郵箱', '信箱'), ('寶箱', '物件'), ('惡靈箱', '物件'), ('聖誕樹', '物件'), ('聖誕長靴', '物件'), ('木馬', '物件')]
HUB_ANIMAL = {'狗', '惡惡喵', '青蛙', '駱駝', '企鵝老大', '企鵝老二'}
HUB_UNSURE = {'路西安的聲音', '未知', '工會副本', '組隊副本', '物品合成', '中級裝備合成', '翅膀合成', '初級手臂合成', '中級手臂合成',
              '裝飾品屬性轉移', '泡點高階兌換', '懸賞獎勵兌換', '雪人', '薑餅人', '優質薑餅人'}
STORY = re.compile(r'npc/(re/)?(quests|jobs|instances)/')


def name(row):
    zh = characters.get(row['npc_id'], {}).get('中文名稱', '')
    text = zh if zh and '待確認' not in zh and '未命名' not in zh else row['name'] or '未命名'
    return re.sub(r'\s+', ' ', text).strip()


def town(row):
    c = characters.get(row['npc_id'])
    return c['城鎮代碼'] if c else entrances[row['map']]['town'] if row['map'] in entrances else row['map']


def code(sprite):
    if sprite.lstrip('-').isdigit():
        n = int(sprite)
        return const.get(n) or mobs.get(n) or ('FAKENPC' if n == -1 else f'專案自訂外觀 {n}')
    return sprite


def no_portrait(row):
    sprite, label = int(row['sprite']), name(row)
    if 'monster_museum' in row['source'] and sprite in mobs and sprite not in const:
        return '魔物展示品'
    if sprite >= 19000:
        return '動物' if label in HUB_ANIMAL else next((kind for word, kind in HUB_OBJECT if word in label), None)
    return NO_PORTRAIT.get(sprite)


def names_of(rows, limit=None):
    c = Counter(map(name, rows))
    return '；'.join(f'{n}×{k}' if k > 1 else n for n, k in c.most_common(limit))


def towns_of(rows):
    return '；'.join(f'{tint[t]}×{k}' if k > 1 else tint[t] for t, k in Counter(map(town, rows)).most_common())


base = [r for r in inventory if r['status'] == 'stationary_source']
drawn, objects = defaultdict(list), defaultdict(list)
for r in base:
    kind = no_portrait(r)
    if kind:
        objects[(kind, r['sprite'], '固定位置')].append(r)
    else:
        drawn[int(r['sprite'])].append(r)
for r in inventory:
    if r['status'] == 'excluded_hidden':
        kind = '傳送點' if r['sprite'] in ('45', '139') else '透明控制器' if r['sprite'] in ('-1', '111', '844') else '盤點已列隱藏'
        objects[(kind, r['sprite'], '盤點已排除')].append(r)
    elif r['status'] == 'excluded_signage':
        objects[('告示牌', r['sprite'], '盤點已排除')].append(r)
    elif r['status'] == 'review_sprite':  # NINE_TAIL = 魔物 1180，腳本是隱形的狐靈
        objects[('透明控制器', r['sprite'], '盤點待確認')].append(r)

groups, pictures, mapping = [], [], []
for sprite, rows in drawn.items():
    named = {re.sub(r'\s+', ' ', n).strip() for n in judged.get(sprite, {}).get('有名有姓的角色（以；分隔）', '').split('；') if n.strip()}
    titled = {n for n in judged.get(sprite, {}).get('沒有專名的劇情角色（以；分隔）', '').split('；') if n}
    alias = {'斐揚元老 子堅': '子堅'}
    story, rest = defaultdict(list), []
    for r in rows:
        story[alias.get(name(r), name(r))].append(r) if name(r) in named | titled and STORY.match(r['source']) else rest.append(r)
    # 同一人在城內也有一般站位時併回他自己那張
    for r in rest[:]:
        if alias.get(name(r), name(r)) in story:
            story[alias.get(name(r), name(r))].append(r)
            rest.remove(r)
    look = judged[sprite]['外觀中文名'] if sprite in judged else name(rows[0])
    made = ([('共用' if len(rest) > 1 else '單人', look, rest)] if rest else []) + [('劇情人物' if len(rows) > len(v) else '單人', n, v) for n, v in story.items()]
    if len(rows) == 1:
        advice = '只有一位，畫一張'
    elif len(made) == 1:
        advice = '共用一張' if len({name(r) for r in rows}) > 1 else '同一角色或同職務，共用一張'
    elif rest:
        advice = f'共用一張，另有 {len(story)} 位劇情人物分開畫'
    else:
        advice = f'全部是劇情人物，分開畫 {len(story)} 張'
    note = '名稱是功能或非人角色，外觀要進遊戲確認' if sprite >= 19000 and name(rows[0]) in HUB_UNSURE else ''
    other = sorted({name(r) for r in rest} & named)
    groups.append([sprite, code(str(sprite)), look, len(rows), len({name(r) for r in rows}), len({town(r) for r in rows}), towns_of(rows), advice, len(made),
                   '；'.join(story) if len(made) > 1 else '', '；'.join(other), names_of(rows), note])
    for i, (kind, title, members) in enumerate(made):
        pictures.append([f'{sprite}-{i}', sprite, code(str(sprite)), title, kind, members])

groups.sort(key=lambda g: (-g[3], g[0]))
pictures.sort(key=lambda p: (-len(p[5]), -len({town(r) for r in p[5]}), p[1], p[0]))
total = sum(len(p[5]) for p in pictures)
run, out, cover = 0, [], {}
for rank, (pid, sprite, c, title, kind, members) in enumerate(pictures, 1):
    run += len(members)
    cover[rank] = run
    out.append([rank, pid, sprite, c, title, kind, len(members), f'{run / total:.1%}', towns_of(members), names_of(members, 8)])
    mapping += [[r['npc_id'], name(r), town(r), pid] for r in members]
mapping.sort()

write('looks.csv', ['外觀編號', '公開代號', '中文名', '共用位數', '不同名稱數', '城鎮數', '分布城鎮', '建議', '要畫張數', '分開畫的劇情人物', '有名字但非劇情（先共用）', '全部 NPC', '備註'], groups)
write('pictures.csv', ['優先順序', '圖編號', '外觀編號', '公開代號', '圖名', '類型', '涵蓋位數', '累計涵蓋', '分布城鎮', '代表 NPC'], out)
write('npc-picture-map.csv', ['位置鍵', '名稱', '城鎮代碼', '圖編號'], mapping)
write('no-portrait.csv', ['類別', '外觀編號', '公開代號', '來源狀態', '數量', '分布城鎮', '名稱'],
      [[k, s, code(s), st, len(v), towns_of(v), names_of(v, 12)] for (k, s, st), v in sorted(objects.items(), key=lambda x: (x[0][2] != '固定位置', x[0][0], -len(x[1])))])

hub = [p for p in pictures if p[1] >= 19000]
raw = Counter(r['sprite'] for r in base)
mixed = defaultdict(set)
for r in base:
    mixed[r['sprite']].add(r['sprite_source'].removeprefix('JT_'))
in_base = [r for (k, s, st), v in objects.items() if st == '固定位置' for r in v]
assert total + len(in_base) == len(base) == len({r['npc_id'] for r in base})
bad = {r['sprite_source'] for r in base if not r['sprite_source'].isdigit() and int(r['sprite']) < 19000 and str(ids.get(r['sprite_source'].removeprefix('JT_'))) != r['sprite']}
print(json.dumps({
    '固定位置': len(base), '統一後外觀': len(raw), '未統一時的寫法': len({r['sprite_source'] for r in base}), '兩種寫法混用': sum(len(v) > 1 for v in mixed.values()),
    '只出現一次': sum(v == 1 for v in raw.values()), '前100外觀涵蓋': round(sum(v for _, v in raw.most_common(100)) / len(base), 4), '公開表對不上': sorted(bad),
    '無人像位置': len(in_base), '無人像外觀': len({r['sprite'] for r in in_base}), '無人像分類': Counter(k for (k, s, st), v in objects.items() if st == '固定位置' for _ in v),
    '要人像位置': total, '要人像外觀': len(drawn), '要畫': len(pictures), '類型': Counter(p[4] for p in pictures), '世界樹自訂': len(hub), '待確認': sum(bool(g[12]) for g in groups),
    '涵蓋': {k: [cover[k], round(cover[k] / total, 4)] for k in (10, 20, 50, 100, 200)},
    '不含世界樹自訂': [total - len(hub), len(pictures) - len(hub), round(cover[50] / (total - len(hub)), 4)],
    '有名非劇情': sum(len(g[10].split('；')) for g in groups if g[10]), '第50張涵蓋': len(pictures[49][5]), '第51張涵蓋': len(pictures[50][5]),
}, ensure_ascii=False, indent=1))
