"""Build the stationary NPC source inventory from pinned Web data and Native scripts."""
import argparse
import csv
from collections import Counter, deque
import hashlib
import json
from pathlib import Path
import re
import subprocess

DIRECTIVE = re.compile(r'^\s*(import|npc|delnpc)\s*:\s*([^\s/][^\s]*)')
PLACEMENT = re.compile(r'^([a-zA-Z0-9_@-]+),(\d+),(\d+),-?\d+\t+([^\t]+)\t+([^\t]+)\t+([^,\t{\s]+)')
WARP = re.compile(r'^([a-zA-Z0-9_@-]+),\d+,\d+,-?\d+\t+warp(?:2)?\t+[^\t]+\t+\d+,\d+,([a-zA-Z0-9_@-]+),')
KINDS = {'script', 'shop', 'cashshop', 'itemshop', 'pointshop', 'marketshop', 'barter'}
HIDDEN = {'-1', '45', '139', '32767', 'FAKENPC', 'WARPNPC', 'HIDDEN_NPC', 'HIDDEN_WARP_NPC', 'INVISIBLE'}
ID_FIELDS = ('npc_id', 'map', 'map_category', 'x', 'y', 'sprite', 'sprite_source', 'native_name', 'name', 'kind', 'source', 'source_line', 'status')

def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args])

# These indoor maps have direct paired city doors despite their no-warp-to map flag.
CITY_INTERIOR = {'har_in01', 'pub_cat', 'grademk', 'yuno_in02', 'arena_room'}

def scopes(records, edges, configured, towns):
    loaded = {row['id']: row for row in records if row['id'] in configured}
    if not towns or not towns <= configured:
        raise ValueError('Rainbow Bridge destinations are empty or missing from Native map config')
    interior = {key for key, row in loaded.items() if row['category'] == 'INTERIOR'}
    interior |= CITY_INTERIOR & configured
    covered = {key: 'TOWN' for key in sorted(towns)}
    entrances = {}
    queue = deque(sorted(towns))
    while queue:
        current = queue.popleft()
        for other, source in sorted(edges.get(current, {}).items()):
            if other in interior and other not in covered:
                parent = entrances.get(current)
                covered[other] = 'INTERIOR'
                entrances[other] = {'town': parent['town'] if parent else current,
                                    'from': current, **source}
                queue.append(other)
    return covered, entrances

def sprite_ids(header, custom):
    part = header.split('enum e_job_types',1)[1].split('{',1)[1].split('}',1)[0]
    part = re.sub(r'//[^\n]*|/\*.*?\*/', '', part, flags=re.S)
    result = {}
    value = -1
    for segment in part.split(','):
        m = re.fullmatch(r'\s*((?:JT_|NPC_RANGE)\w+)(?:\s*=\s*(-?(?:0x[\da-fA-F]+|\d+)))?\s*', segment)
        if not m:
            continue
        name, explicit = m.groups()
        value = int(explicit,0) if explicit else value+1
        result[name.removeprefix('JT_')] = value
    for name, value in re.findall(r'(?m)^\s*-\s*Name:\s*(\w+)\s*\n\s*Value:\s*(-?\d+)\b', custom):
        result[name] = int(value)
    return result

def read_native(root):
    scripts, manifests, missing, hashes = {}, set(), set(), {}
    def read(path):
        file = (root / path).resolve()
        file.relative_to(root)
        if not file.is_file():
            missing.add(path)
            return ''
        data = file.read_bytes()
        hashes[path] = hashlib.sha256(data).hexdigest()
        return data.decode('utf-8-sig', errors='replace')
    def visit(path):
        if path in manifests:
            return
        manifests.add(path)
        for line in read(path).splitlines():
            match = DIRECTIVE.match(line)
            if not match:
                continue
            action, child = match.groups()
            if action == 'import':
                visit(child)
            elif action == 'npc':
                scripts[child] = read(child)
            else:
                scripts.pop(child, None)
    visit('npc/re/scripts_main.conf')
    configured = set()
    seen = set()
    def maps(path):
        if path in seen:
            return
        seen.add(path)
        for line in read(path).splitlines():
            match = re.match(r'^\s*(map|delmap|import)\s*:\s*(\S+)', line)
            if not match:
                continue
            action, item = match.groups()
            if action == 'import':
                maps(item)
            elif action == 'map':
                configured.add(item)
            elif item == 'all':
                configured.clear()
            else:
                configured.discard(item)
    maps('conf/map_athena.conf')
    custom = read('db/import/const.yml')
    return scripts, configured, missing, hashes, custom

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ('web', 'native', 'out'):
        parser.add_argument('--'+flag, type=Path, required=True)
    parser.add_argument('--ref', default='origin/main')
    parser.add_argument('--native-code', type=Path, required=True)
    parser.add_argument('--native-ref', default='HEAD')
    parser.add_argument('--rainbow-towns', type=Path, required=True)
    args = parser.parse_args()
    source = git(args.web, 'rev-parse', args.ref).decode().strip()
    def web(path):
        return json.loads(git(args.web, 'show', source+':'+path))
    def paths(directory):
        return git(args.web, 'ls-tree', '-r', '--name-only', source, directory).decode().splitlines()
    scripts, configured, missing, hashes, custom = read_native(args.native.resolve())
    native_sha = git(args.native_code,'rev-parse',args.native_ref).decode().strip()
    constants = sprite_ids(git(args.native_code,'show',native_sha+':src/map/npc.hpp').decode(),custom)
    hidden = HIDDEN | {str(constants[key]) for key in (*HIDDEN,'CLEAR_NPC') if key in constants}
    signage = {str(value) for key,value in constants.items() if 'BULLETIN_BOARD' in key}
    def normalized(sprite):
        name = sprite.removeprefix('JT_')
        return str(constants.get(name,name))
    if not scripts or not configured:
        raise SystemExit('Missing Native script or map configuration')
    edges = {}
    for path, content in scripts.items():
        for line_number, line in enumerate(content.splitlines(), 1):
            match = WARP.match(line)
            if match:
                origin, target = match.groups()
                edges.setdefault(origin, {}).setdefault(target, {'source':path,'line':line_number})
    records = web('docs/openkore-reference/world-map-inventory.json')['records']
    rainbow = json.loads(args.rainbow_towns.read_text(encoding='utf-8-sig'))
    towns_from_bridge = {row['map'] for row in rainbow['visible_town_destinations']}
    covered, entrances = scopes(records, edges, configured, towns_from_bridge)
    towns = {}
    for path in paths('public/ro/data/town-life'):
        if path.endswith('.json') and not path.endswith('/travel.json'):
            data = web(path)
            if data['map'] in covered:
                towns[data['map']] = data
    names = {}
    for path in paths('public/ro/data/town-locals'):
        if path.endswith('.json'):
            names.update({key: val.get('name') for key,val in web(path).items() if isinstance(val,dict)})
    rows = []
    for path, content in scripts.items():
        comment = False
        for number, line in enumerate(content.splitlines(), 1):
            stripped = line.lstrip()
            if comment:
                if '*/' in stripped:
                    comment = False
                continue
            if stripped.startswith('/*'):
                comment = '*/' not in stripped
                continue
            match = PLACEMENT.match(line)
            if not match:
                continue
            map_id, x, y, kind, native, sprite = match.groups()
            if map_id not in covered or (kind not in KINDS and not kind.startswith('duplicate(')):
                continue
            native = native.strip()
            sprite_source = sprite
            sprite = normalized(sprite)
            id_key = f'{map_id}:{sprite}:{x},{y}'
            town = towns.get(map_id, {})
            point = [int(x), int(y)]
            moving = any(str(p['id']) == sprite and ('at' not in p or p['at'] == point)
                         for p in town.get('cast', []))
            gone = any([str(r[0]), *r[1:3]] == [sprite, *point] for r in town.get('gone', []))
            label = native.split('::',1)[0].split('#',1)[0].strip()
            if sprite in hidden or sprite_source.removeprefix('JT_') in {'CLEAR_NPC'}:
                status = 'excluded_hidden'
            elif moving or gone:
                status = 'excluded_moving' if moving else 'excluded_gone'
            elif sprite in signage or re.fullmatch(r'(?:signposts?|sign|bulletin board|公告牌|路標)', label, re.I):
                status = 'excluded_signage'
            elif not sprite.lstrip('-').isdigit():
                status = 'review_sprite'
            elif '\ufffd' in native:
                status = 'review_name_encoding'
            else:
                status = 'stationary_source'
            rows.append(dict(npc_id=id_key, map=map_id, map_category=covered[map_id], x=int(x), y=int(y),
                             sprite=sprite, sprite_source=sprite_source, native_name=native, name=names.get(id_key) or label,
                             kind=kind, source=path, source_line=number, status=status))
    overlaps = Counter(row['npc_id'] for row in rows if row['status'] == 'stationary_source')
    claimed = set()
    for row in rows:
        if row['status'] == 'stationary_source' and overlaps[row['npc_id']] > 1:
            row['status'] = 'review_key_collision'
        claimed.add(row['npc_id'])
    web_only = []
    for key,town in towns.items():
        for sprite,x,y in town.get('still', []):
            npc_id = f'{key}:{sprite}:{x},{y}'
            if npc_id not in claimed:
                web_only.append({'npc_id':npc_id,'map':key,'sprite':sprite,'x':x,'y':y,
                                 'name':names.get(npc_id),'status':'review_web_only'})
    rows.sort(key=lambda row:(row['map'],row['x'],row['y'],row['native_name']))
    args.out.mkdir(parents=True, exist_ok=True)
    with (args.out/'npc-inventory.csv').open('w', newline='', encoding='utf-8-sig') as file:
        writer = csv.DictWriter(file, ID_FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    meta = dict(web_sha=source, native_header_sha=native_sha, loaded_scripts=len(scripts), missing=sorted(missing),
                counts=dict(Counter(row['status'] for row in rows)),
                map_categories=dict(Counter(covered.values())), maps=covered,
                rainbow_town_destinations=rainbow['visible_town_destinations'],
                interior_entrances=entrances,
                web_only=web_only, source_sha256=hashes)
    (args.out/'inventory-provenance.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({**meta['counts'], **meta['map_categories'], 'web_only':len(web_only),
                      'missing':len(missing), 'loaded_scripts':len(scripts)}, ensure_ascii=False))

if __name__ == '__main__':
    main()
