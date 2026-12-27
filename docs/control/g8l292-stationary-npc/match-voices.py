"""Find Fish Audio reference IDs and make a provisional casting table, without speech synthesis."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import argparse
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

ROLE_RULES = (
    ('guard', r'\b(?:guard|soldier|sentry|patrol|knight)\b|守衛|士兵|騎士',
     ('Leon S. Kennedy','Cloud Strife','Tony Jaa','Tom Cruise','Jason Momoa','Keanu Reeves','Dwayne Johnson','周星馳','館長')),
    ('shop', r'\b(?:merchant|vendor|shopkeeper|trader|dealer|seller|storekeeper)\b|商人|老闆|販賣',
     ('Tifa Lockhart','伍佰','李立群','費玉清','蔡康永','周杰倫','彭于晏','Joeman','蔡阿嘎')),
    ('host', r'\b(?:receptionist|guide|kafra|secretary|attendant|concierge)\b|接待|嚮導|卡普拉|秘書',
     ('派蒙','Aerith Gainsborough','Emma Watson','楊丞琳','王心凌','孫燕姿','Angelina Jolie','Taylor Swift','蔡阿嘎')),
    ('healer', r'\b(?:healer|nurse|doctor|priest|bishop|monk)\b|醫生|護士|祭司|修女',
     ('Mercy','Aerith Gainsborough','Angelina Jolie','孫燕姿','Emma Watson','梁朝偉','Hugh Jackman')),
    ('performer', r'\b(?:bard|musician|dancer|singer|performer|minstrel)\b|詩人|歌手|舞者',
     ('初音未來','芙寧娜','張惠妹','Lady Gaga','Taylor Swift','蕭敬騰','林志炫','周杰倫')),
    ('craft', r'\b(?:blacksmith|armorer|tailor|refiner|smith|craftsman|cook|chef)\b|鐵匠|精煉|裁縫|廚師',
     ('Tony Stark','李立群','伍佰','Joeman','Mark Rober','館長')),
    ('villager', r'\b(?:villager|resident|townsman|townswoman|citizen|local|farmer|fisherman|traveler|traveller)\b|村民|居民|旅人|漁夫|農夫',
     ('哆啦A夢','派蒙','蔡康永','蔡阿嘎','孫燕姿','楊丞琳','Joeman','伍佰')),
    ('young', r'(?!)', ('安妮亞·佛傑','派蒙','小智')),
)

ROLE_TAGS = {
    'guard': {'authoritative','assertive','commanding','confident'},
    'shop': {'conversational','friendly','sales','enthusiastic'},
    'host': {'host','announcer','friendly','professional'},
    'healer': {'calm','gentle','soothing','empathetic'},
    'performer': {'animated','playful','theatrical','energetic'},
    'craft': {'informative','clear','mature','professional'},
    'villager': {'conversational','friendly','natural','casual'},
    'young': {'young','playful'},
}

OBJECT_NAME = re.compile(
    r'^(?:mailbox|bulletin board|signpost|crack|suspicious sand pile|half flower)$|\bvending machine\b', re.I
)
OBJECT_SPRITE = re.compile(r'(?:^|_)VENDING_MACHINE\d*$|_BULLETIN_BOARD\d*$', re.I)
EXTRA_NAME_RULES = (
    ('guard', r'\b(?:guardsman|captain|gate\s*keeper|watchman|mercenary manager|battle recruiter)\b'),
    ('host', r'\b(?:teleport officer|warehouse manager|staff|messenger|spokesperson|employee|'
             r'pet groomer|maid|waiter|waitress|teacher|volunteer)\b'),
    ('craft', r'\b(?:bagger|gardener|artificer|repairman|stylist|butcher|worker|laborer|'
              r'item collector|carpenter|apprentice)\b'),
    ('healer', r'\b(?:nun|medic|pharmacist)\b'),
    ('performer', r'\b(?:choir member|actor|actress|magician|drama teacher)\b'),
    ('villager', r'\b(?:towner|customer|trainee|sailor|tourist|traveler|driver|'
                 r'old man|young man|grandma|grandpa|mom|dad)\b'),
    ('young', r'\b(?:child|kid|boy|girl)\b'),
)
SPRITE_ROLE_RULES = (
    ('guard', r'^(?:[248][A-Z]?_)?(?:[MF]_)?(?:SOLDIER|GUARD|KNIGHT|SWORDMAN)\d*$'),
    ('host', r'^(?:[248][A-Z]?_)?(?:[MF]_)?(?:TELEPORTER|KAFRA\d*|MAID\d*)$'),
    ('villager', r'^(?:[248][A-Z]?_)?(?:[MF]_)?(?:SAILOR|FISHERMAN|FARMER|DWARF)\d*$'),
    ('young', r'^(?:[248][A-Z]?_)?(?:[MF]_)?(?:KID|GIRL|BOY|FAIRYKID)\d*$'),
)

def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFKC',text).casefold() if c.isalnum())

def get_catalog(query):
    qs = urlencode({'title':query, 'page_size':50, 'page_number':1, 'sort_by':'score'})
    with urlopen('https://api.fish.audio/model?'+qs, timeout=15) as response:
        data = json.load(response)
    return data['items']

def voice_item(item):
    voice_id = item.get('_id','')
    if not re.fullmatch('[0-9a-f]{32}',voice_id):
        return None
    return {'id':voice_id, 'title':item.get('title',''), 'languages':item.get('languages') or [],
            'uses':item.get('task_count') or 0, 'licensed_flag':item.get('licensed'),
            'url':f'https://fish.audio/app/m/{voice_id}/'}

def rank_models(voices, aliases, language):
    exact = {normalize(a) for a in aliases}
    matched = [v for v in voices if normalize(v['title']) in exact]
    same_language = [v for v in matched if language in v['languages']]
    ranked = sorted(same_language,key=lambda v:(-v['uses'],v['id']))
    if not ranked:
        return ('language_unverified' if matched else 'no_exact_title'), None, matched
    if len(ranked)>1 and ranked[0]['uses']==ranked[1]['uses']:
        return 'tied', None, ranked
    return 'candidate_listening_required', ranked[0]['id'], ranked

def fetch_people(people):
    queries = sorted({term for entry in people for term in entry['aliases']})
    def lookup(term):
        try:
            return term, [v for raw in get_catalog(term) if (v:=voice_item(raw))], None
        except (HTTPError,URLError,TimeoutError,ValueError,KeyError) as exc:
            return term, [], f'{type(exc).__name__}: {exc}'
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = {term:(voices,error) for term,voices,error in pool.map(lookup,queries)}
    catalog = {}
    for entry in people:
        aliases = entry['aliases']
        models = {v['id']:v for q in aliases for v in results[q][0]}
        status, selected, candidates = rank_models(models.values(), aliases, entry['language'])
        failures = {q:results[q][1] for q in aliases if results[q][1]}
        if failures:
            status = 'catalog_partial'
            selected = None
        catalog[entry['person']] = {**entry,'status':status, 'candidate_id':selected,
                                    'candidates':candidates,'lookup_errors':failures}
    return catalog, {'checked_utc':datetime.now(timezone.utc).isoformat(),
                     'queries':len(queries), 'pages_per_query':1, 'models_per_query':50,
                     'sort_by':'score'}

def main():
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ('inventory','seed','pinned','out'):
        p.add_argument('--'+arg,type=Path,required=True)
    p.add_argument('--catalog-snapshot',type=Path)
    p.add_argument('--popularity-snapshot',type=Path)
    p.add_argument('--user-selected',type=Path)
    p.add_argument('--previous-index',type=Path, help='Retain prior choices for unchanged in-scope NPC keys')
    a = p.parse_args()
    people = json.loads(a.seed.read_text(encoding='utf-8-sig'))
    pins = json.loads(a.pinned.read_text(encoding='utf-8-sig'))
    labels = {s['npc_id']:s for s in people if s.get('npc_id')}
    if a.catalog_snapshot:
        snapshot = json.loads(a.catalog_snapshot.read_text(encoding='utf-8'))
        catalog = snapshot['people']
        checked = {key:snapshot[key] for key in ('checked_utc','queries','pages_per_query','models_per_query','sort_by')}
    else:
        catalog, checked = fetch_people(people)
    public = json.loads(a.popularity_snapshot.read_text(encoding='utf-8'))['models'] if a.popularity_snapshot else []
    role_models = {}
    named_ids = {v['candidate_id'] for v in catalog.values() if v['candidate_id']}
    for role,_,names in ROLE_RULES:
        options = [name for name in names if (catalog.get(name) or {}).get('candidate_id')]
        preferred = [name for name in options if catalog[name]['candidates'][0]['uses'] > 1000]
        matching = [v for v in public if v['id'] not in named_ids and v['uses'] > 1000
                    and 'zh' in v['languages'] and ROLE_TAGS[role].intersection(tag.casefold() for tag in v['tags'])]
        top = matching[:8]
        role_models[role] = [
            {'name':name,'id':catalog[name]['candidate_id'],'source':'named_catalog'}
            for name in preferred
        ] or [
            {'name':v['title'],'id':v['id'],'source':'popular_tag_match'}
            for v in top
        ] or [
            {'name':name,'id':catalog[name]['candidate_id'],'source':'named_catalog'}
            for name in options
        ]
    with a.inventory.open(encoding='utf-8-sig',newline='') as f:
        rows = list(csv.DictReader(f))
    selected_models = json.loads(a.user_selected.read_text(encoding='utf-8')) if a.user_selected else []
    suggestions = {model['suggested_npc_id']:model for model in selected_models if model.get('suggested_npc_id')}
    if len(suggestions) != sum(bool(model.get('suggested_npc_id')) for model in selected_models):
        raise ValueError('duplicate NPC key in user-selected voice suggestions')
    stationary_keys = {row['npc_id'] for row in rows if row['status']=='stationary_source'}
    if not suggestions.keys() <= stationary_keys:
        raise ValueError('user-selected voice target absent from stationary inventory')
    offsets = Counter()
    assignments = []
    for row in rows:
        if row['status'] != 'stationary_source':
            continue
        key = row['npc_id']
        person = ''
        voice = ''
        status = 'role_unconfirmed'
        role = ''
        association = ''
        basis = ''
        match = labels.get(key)
        if key in pins:
            person = match['person'] if match else pins[key].get('npc','')
            voice = pins[key]['reference_id']
            status = 'existing_user_choice'
            association = 'exact_npc_id'
        elif match:
            person = match['person']
            voice = catalog[person]['candidate_id'] or ''
            status = catalog[person]['status']
            association = 'exact_npc_id'
        elif OBJECT_NAME.search(row['name']) or OBJECT_SPRITE.search(row['sprite_source']):
            status = 'non_dialogue_object'
            basis = 'object name or sprite'
        else:
            name_rules = [(role_name, pattern) for role_name, pattern, _ in ROLE_RULES]
            for rules, field in ((name_rules + list(EXTRA_NAME_RULES), 'name'),
                                 (SPRITE_ROLE_RULES, 'sprite_source')):
                role = next((name for name, pattern in rules if re.search(pattern, row[field], re.I)), '')
                if not role:
                    continue
                basis = 'NPC name' if field == 'name' else 'Native sprite constant'
                options = role_models[role]
                if options:
                    # Keep the original name-rule rotation independent of new classifications.
                    key_offset = (role, field, any(name == role and re.search(pattern, row['name'], re.I)
                                                  for name, pattern in name_rules))
                    option = options[offsets[key_offset] % len(options)]
                    offsets[key_offset] += 1
                    person, voice = option['name'], option['id']
                    status = 'role_casting_candidate'
                    association = option['source']
                else:
                    status = 'no_role_voice_in_catalog'
                break
            if key in suggestions:
                option = suggestions[key]
                person, voice = option['title'], option['reference_id']
                role = option['suggested_role']
                status = 'user_selected_casting_candidate'
                association = 'user_selected'
                basis = option['suggestion_basis']
        assignments.append({'npc_id':key,'npc_name':row['name'],'role':role,'person':person,
                            'association':association,'casting_basis':basis,'reference_id':voice,'status':status,
                            'fish_audio_url':f'https://fish.audio/app/m/{voice}/' if voice else '',
                            'ready_for_generation':'no'})
    if a.previous_index:
        with a.previous_index.open(encoding='utf-8-sig',newline='') as f:
            previous = {row['npc_id']:row for row in csv.DictReader(f)}
        for index, row in enumerate(assignments):
            old = previous.get(row['npc_id'])
            if old and old['npc_name'] == row['npc_name'] and row['status'] != 'user_selected_casting_candidate':
                assignments[index] = old
    with (a.out/'npc-voice-index.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer = csv.DictWriter(f,list(assignments[0]))
        writer.writeheader()
        writer.writerows(assignments)
    data = {**checked, 'people':catalog, 'role_pools':role_models,
            'counts':dict(Counter(row['status'] for row in assignments))}
    (a.out/'fish-catalog.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'queries':checked['queries'],'query_errors':sum(len(v['lookup_errors']) for v in catalog.values()),
                      'people_with_exact_candidate':sum(bool(v['candidate_id']) for v in catalog.values()),
                      **data['counts']}, ensure_ascii=False))

if __name__=='__main__':
    main()
