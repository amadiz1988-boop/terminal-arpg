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
     ('Tony Jaa','Tom Cruise','Jason Momoa','Keanu Reeves','Dwayne Johnson','周星馳','館長')),
    ('shop', r'\b(?:merchant|vendor|shopkeeper|trader|dealer|seller|storekeeper)\b|商人|老闆|販賣',
     ('伍佰','李立群','費玉清','蔡康永','周杰倫','彭于晏','Joeman','蔡阿嘎')),
    ('host', r'\b(?:receptionist|guide|kafra|secretary|attendant|concierge)\b|接待|嚮導|卡普拉|秘書',
     ('Emma Watson','楊丞琳','王心凌','孫燕姿','Angelina Jolie','Taylor Swift','蔡阿嘎')),
    ('healer', r'\b(?:healer|nurse|doctor|priest|bishop|monk)\b|醫生|護士|祭司|修女',
     ('Angelina Jolie','孫燕姿','Emma Watson','梁朝偉','Hugh Jackman')),
    ('performer', r'\b(?:bard|musician|dancer|singer|performer|minstrel)\b|詩人|歌手|舞者',
     ('張惠妹','Lady Gaga','Taylor Swift','蕭敬騰','林志炫','周杰倫')),
    ('craft', r'\b(?:blacksmith|armorer|tailor|refiner|smith|craftsman|cook|chef)\b|鐵匠|精煉|裁縫|廚師',
     ('李立群','伍佰','Joeman','Mark Rober','館長')),
    ('villager', r'\b(?:villager|resident|townsman|townswoman|citizen|local|farmer|fisherman|traveler|traveller)\b|村民|居民|旅人|漁夫|農夫',
     ('蔡康永','蔡阿嘎','孫燕姿','楊丞琳','Joeman','伍佰')),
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

def main():
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ('inventory','seed','pinned','out'):
        p.add_argument('--'+arg,type=Path,required=True)
    a = p.parse_args()
    people = json.loads(a.seed.read_text(encoding='utf-8-sig'))
    pins = json.loads(a.pinned.read_text(encoding='utf-8-sig'))
    labels = {s['npc_id']:s for s in people if s.get('npc_id')}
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
    role_models = {}
    for role,_,names in ROLE_RULES:
        role_models[role] = [name for name in names if (catalog.get(name) or {}).get('candidate_id')]
    with a.inventory.open(encoding='utf-8-sig',newline='') as f:
        rows = list(csv.DictReader(f))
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
        else:
            for role_name,regex,_ in ROLE_RULES:
                if re.search(regex,row['name'],re.I):
                    role = role_name
                    options = role_models[role]
                    if options:
                        person = options[offsets[role]%len(options)]
                        offsets[role] += 1
                        voice = catalog[person]['candidate_id']
                        status = 'role_casting_candidate'
                        association = 'role_only'
                    else:
                        status = 'no_role_voice_in_catalog'
                    break
        assignments.append({'npc_id':key,'npc_name':row['name'],'role':role,'person':person,
                            'association':association,'reference_id':voice,'status':status,
                            'fish_audio_url':f'https://fish.audio/app/m/{voice}/' if voice else '',
                            'ready_for_generation':'no'})
    with (a.out/'npc-voice-index.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer = csv.DictWriter(f,list(assignments[0]))
        writer.writeheader()
        writer.writerows(assignments)
    data = {'checked_utc':datetime.now(timezone.utc).isoformat(), 'queries':len(queries), 'pages_per_query':1,
            'models_per_query':50, 'sort_by':'score', 'people':catalog, 'role_pools':role_models,
            'counts':dict(Counter(row['status'] for row in assignments))}
    (a.out/'fish-catalog.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'queries':len(queries),'query_errors':sum(bool(v[1]) for v in results.values()),
                      'people_with_exact_candidate':sum(bool(v['candidate_id']) for v in catalog.values()),
                      **data['counts']}, ensure_ascii=False))

if __name__=='__main__':
    main()
