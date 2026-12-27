"""Propose a single reviewable Fish Audio voice per in-scope stationary character."""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import re

ROLE = {
    'guard': (r'守衛|衛兵|士兵|管理兵|軍團|十字軍|騎士|巡邏|看守|guardsman|sentry',
              {'authoritative','serious','confident','clear'}),
    'service': (r'傳送服務|店員|工讀生|接待|嚮導|向導|服務員|櫃台|售票|職員|管理員|接待員|導覽|員工',
                {'friendly','clear','professional','warm'}),
    'merchant': (r'店長|商人|小販|掌櫃|販賣商|老闆|酒保|調酒師|攤販|商販',
                 {'conversational','friendly','expressive'}),
    'speaker': (r'解說員|使臣|使節|情報員|信使|宣傳員|司儀|講師|教官|教練',
                {'clear','professional','announcer','narration'}),
    'artisan': (r'陷阱專家|鍊金術師|煉金術師|鐵匠|工匠|裁縫|修理工|獵人|鍛造師',
                 {'clear','professional','calm','measured'}),
    'mystic': (r'巫師|祭司|修女|和尚|僧侶|魔法師|占卜師|賢者',
                {'calm','measured','soft','storytelling'}),
    'resident': (r'青年|少年|少女|男子|女子|婦人|客人|顧客|村民|市民|旅客|旅人|船員|求職者|酒鬼|醉漢|爺爺|奶奶|老翁|老婦|老人|阿姨|大嬸|叔叔|伯父|老婆婆|小姐|居民|民眾',
                  {'conversational','friendly','warm','natural'}),
}
FEMALE = re.compile(r'奶奶|少女|女子|婦人|女士|阿姨|大嬸|老婦|小姐|老婆婆|修女')
MALE = re.compile(r'爺爺|少年|男子|男孩|老翁|醉漢|叔叔|伯父|和尚')
OLD = re.compile(r'爺爺|奶奶|老翁|老婦|老人|老婆婆|老先生')
YOUNG = re.compile(r'少年|少女|男孩|女孩')
NON_SPEAKER = re.compile(r'傳送限制器|魔物認養|^狗$|^貓$|^設備$|無名天翼角色|^未命名 NPC$')

def read_csv(path):
    with path.open(encoding='utf-8-sig', newline='') as file:
        return list(csv.DictReader(file))

def read_json(directory, name):
    return json.loads((directory / name).read_text(encoding='utf-8-sig'))

def traits(name, placements):
    if OLD.search(name):
        age = 'old'
    elif YOUNG.search(name):
        age = 'young'
    else:
        age = ''
    female, male = bool(FEMALE.search(name)), bool(MALE.search(name))
    gender = 'female' if female and not male else 'male' if male and not female else ''
    if not gender:
        sprite_genders = {m.group(1) for row in placements
                          if (m := re.match(r'^[248][A-Z]?_([MF])_', row['sprite_source']))}
        if len(sprite_genders) == 1:
            gender = {'F':'female','M':'male'}[sprite_genders.pop()]
    return gender, age

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('directory', type=Path)
    d = cli.parse_args().directory
    base = read_csv(d / 'npc-character-voice-index.csv')
    names = {r['角色編號']:r for r in read_csv(d / 'NPC角色中文清單.csv')}
    inv = {r['npc_id']:r for r in read_csv(d / 'npc-inventory.csv') if r['status']=='stationary_source'}
    public = read_json(d,'fish-popularity-zh.json')['models']
    catalog = read_json(d,'fish-catalog.json')['people']
    manual = read_json(d,'user-selected-voices.json')
    meta = {r['id']:r for r in public}
    for entry in catalog.values():
        for voice in entry['candidates']:
            meta.setdefault(voice['id'],voice)
    for choice in manual:
        meta[choice['reference_id']] = {**choice,'id':choice['reference_id']}
    named = {entry['candidate_id'] for entry in catalog.values() if entry['candidate_id']}
    usage = Counter(row['candidate_ids'] for row in base if row['candidate_ids'] and ';' not in row['candidate_ids'])
    out = []
    for row in base:
        name = names[row['character_id']]
        label = name['中文名稱']
        positions = [inv[k] for k in row['npc_ids'].split(';')]
        old_ids = row['candidate_ids'].split(';') if row['candidate_ids'] else []
        status = row['status']
        chosen = old_ids[0] if len(old_ids)==1 else ''
        basis = '沿用既有候選' if chosen else ''
        if not chosen and status=='needs_voice' and not NON_SPEAKER.search(label):
            match = next(((r,tags) for r,(pattern,tags) in ROLE.items() if re.search(pattern,label)),None)
            if match:
                role,tags = match
                gender,age = traits(label,positions)
                qualified = []
                for m in public:
                    model_tags = {value.casefold() for value in m.get('tags',[])}
                    strengths = len(tags & model_tags)
                    if (strengths < 2 or m['uses'] <= 1000 or 'zh' not in m['languages']
                        or (gender and gender not in model_tags) or (age and age not in model_tags)):
                        continue
                    qualified.append((m,strengths))
                if qualified:
                    model,_ = min(qualified,key=lambda q: (
                        -q[1], q[0]['id'] not in named, usage[q[0]['id']],
                        -q[0]['uses'], q[0]['id']))
                    chosen = model['id']
                    usage[chosen] += 1
                    status = 'zh_role_trial'
                    basis = '/'.join(x for x in [role,gender,age] if x)
        m = meta.get(chosen,{})
        out.append({**row,'中文名稱':label,'城鎮中文':name['城鎮'],
                    '室內地圖中文':name['室內地圖中文名'],
                    'primary_reference_id':chosen,'model_title':m.get('title',''),
                    'model_languages':';'.join(m.get('languages',[])),
                    'model_uses':m.get('uses',''),
                    'model_url':f'https://fish.audio/app/m/{chosen}/' if chosen else '',
                    'selection_basis':basis,'status':status})
    assert len(out)==2238 and len({row['character_id'] for row in out})==len(out)
    assert all(row['ready_for_generation']=='no' for row in out)
    assert all(row['primary_reference_id'] in meta for row in out if row['primary_reference_id'])
    assert all(row['primary_reference_id']==old['candidate_ids'] for row,old in zip(out,base,strict=True)
               if old['status'] in {'candidate','user_selected_trial'})
    assert all('zh' in row['model_languages'].split(';') and row['model_uses']>1000
               for row in out if row['status']=='zh_role_trial')
    with (d / 'npc-character-casting.csv').open('w',encoding='utf-8-sig',newline='') as file:
        writer = csv.DictWriter(file, list(out[0]), lineterminator='\n')
        writer.writeheader()
        writer.writerows(out)
    print(dict(Counter(row['status'] for row in out)))
    print('new distinct',len({r['primary_reference_id'] for r in out if r['status']=='zh_role_trial'}))

if __name__=='__main__':
    main()
