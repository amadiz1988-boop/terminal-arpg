"""Count one voice task per evidenced identity within each Rainbow Bridge town."""
import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import json
from pathlib import Path

# Quest declarations with distinct spawn suffixes for the same named character.
NAMED_SOURCES = {
    'npc/re/quests/quests_rockridge.txt': {'Karam Pucci', 'Ivoka Skudi'},
    'npc/re/quests/quests_16_2.txt': {'Philopontess', 'Skia', 'Lazy', 'Arivero Yurhik', 'Crux'},
    'npc/re/quests/quests_17_1.txt': {'Philofontes', 'Lazy', 'Aas', 'Kaya Tos', 'Commander Est'},
    'npc/re/jobs/3-2/minstrel.txt': {'Karian'},
}
ALIASES = {'Philopontess': 'Philofontes'}
GENERIC_TEMPLATES = {'dummy_npc', 'dummy_cloaked_npc'}

def rows(path):
    with path.open(encoding='utf-8-sig', newline='') as file:
        return list(csv.DictReader(file))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    directory = args.directory
    meta = json.loads((directory/'inventory-provenance.json').read_text(encoding='utf-8'))
    entrance = meta['interior_entrances']
    inv = {r['npc_id']: r for r in rows(directory/'npc-inventory.csv') if r['status']=='stationary_source'}
    voice = {r['npc_id']: r for r in rows(directory/'npc-voice-index.csv') if r['status']!='non_dialogue_object'}
    assert voice.keys() <= inv.keys()

    def scope(row):
        return entrance.get(row['map'],{}).get('town',row['map'])

    def display(row):
        return row['native_name'].split('::',1)[0].split('#',1)[0].strip()

    def script_name(row):
        return row['native_name'].split('::')[-1]

    def source_key(row):
        return (scope(row), row['source'], script_name(row), display(row), row['sprite'])

    roots = {source_key(row) for row in inv.values() if not row['kind'].startswith('duplicate(')}
    groups = defaultdict(list)
    for key in voice:
        row = inv[key]
        town, name = scope(row), display(row)
        if name in NAMED_SOURCES.get(row['source'], ()):
            identity = (town,'verified_named',ALIASES.get(name,name))
        elif row['kind'].startswith('duplicate('):
            target = row['kind'][10:-1]
            if name and target not in GENERIC_TEMPLATES:
                identity = (town,'native_duplicate',row['source'],target,name,row['sprite'])
            else:
                identity = (town,'placement',key)
        elif source_key(row) in roots and name:
            identity = (town,'native_duplicate',row['source'],script_name(row),name,row['sprite'])
        else:
            identity = (town,'placement',key)
        groups[identity].append(key)

    out = []
    for identity, keys in groups.items():
        variants = [voice[k] for k in keys]
        models = sorted({row['reference_id'] for row in variants if row['reference_id']})
        selected = sorted({row['reference_id'] for row in variants if row['association']=='user_selected'})
        if selected:
            status = 'user_selected_trial' if len(selected)==1 else 'multiple_user_choices_review'
        elif len(models)>1:
            status = 'multiple_candidates_review'
        else:
            status = 'candidate' if models else 'needs_voice'
        leader = variants[0]
        out.append(dict(character_id=hashlib.sha256(json.dumps(identity,ensure_ascii=False).encode()).hexdigest()[:20],
                        town=identity[0], name=leader['npc_name'] or inv[keys[0]]['native_name'],
                        identity_basis=identity[1] if len(keys)>1 else 'single_location',
                        placement_count=len(keys), npc_ids=';'.join(keys),
                        candidate_ids=';'.join(selected or models), status=status, ready_for_generation='no'))
    assert sum(r['placement_count'] for r in out)==len(voice)
    assert len({r['character_id'] for r in out})==len(out)
    assert all({scope(inv[k]) for k in r['npc_ids'].split(';')}=={r['town']} for r in out)
    with (directory/'npc-character-voice-index.csv').open('w',encoding='utf-8-sig',newline='') as file:
        writer = csv.DictWriter(file,list(out[0]),lineterminator='\n')
        writer.writeheader()
        writer.writerows(sorted(out,key=lambda r:(r['town'],r['name'],r['character_id'])))
    print(json.dumps({'placements':len(voice),'characters':len(out),'removed_duplicates':len(voice)-len(out),
                      'merged_groups':sum(r['placement_count']>1 for r in out),
                      'statuses':dict(Counter(r['status'] for r in out))}))

if __name__=='__main__':
    main()
