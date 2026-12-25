# G8L-211 簡體 → 台灣繁體的小字表：python -X utf8 scripts/gen-zh-tw.py   （要先 pip install opencc）→ ops/ro-stack/zh-tw.json
# 資料來自 OpenCC 的字典（Apache License 2.0，https://github.com/BYVoid/OpenCC）。只留 4 個字以內、逐字換會換錯的詞；用法在 ops/ro-stack/zh-tw.mjs
import json, os, subprocess, tempfile
import opencc

LIB = os.path.join(os.path.dirname(opencc.__file__), 'clib')
def table(name):
    out = os.path.join(tempfile.mkdtemp(), name + '.txt')
    subprocess.run([os.path.join(LIB, 'bin', 'opencc_dict'), '-i', os.path.join(LIB, 'share', 'opencc', name + '.ocd2'), '-o', out, '-f', 'ocd2', '-t', 'text'], check=True, stdout=subprocess.DEVNULL)
    return [line.rstrip('\n').split('\t') for line in open(out, encoding='utf8') if '\t' in line]

usual = dict(zip('臺溼嶽巖孃釦迴僱歎佈檯譁泄瞭喫羣峯牀裏粧蹟脣剷恆麪纔皁', '台濕岳岩娘扣回雇嘆布台嘩洩了吃群峰床裡妝跡唇鏟恆麵才皂'))  # 台灣平常的寫法，不用異體字
variant = {k: v.split(' ')[0] for k, v in table('TWVariants') if k != '台'}
tw = lambda s: ''.join(usual.get(variant.get(c, c), variant.get(c, c)) for c in s)
chars = {k: [tw(x) for x in v.split(' ')] for k, v in table('STCharacters') if len(k) == 1 and ord(k) < 0x20000}
chars['着'] = ['著']; chars['台'] = ['台']
for c in '准念只布扇了拚欲晒霉': chars[c] = [c, *[x for x in chars.get(c, []) if x != c]]  # 單獨出現時多半就是這個字；詞另外查
for c in '虫坏夸几种挂叶帘确党厂广极据适胜苹蜡腊蝎万': chars[c] = [x for x in chars[c] if x != c]  # 台灣不會這樣寫
chars['里'] = ['裡', '里']; chars['云'] = ['雲', '云']
right = {x for v in chars.values() for x in v}
simple = {k: v for k, v in chars.items() if k == '云' or (k not in v and k not in right)}  # 一看就是簡體
one = {k: v[0] for k, v in simple.items() if len(set(v)) == 1}
many = {k: v[0] for k, v in simple.items() if k not in one}  # 簡體，但要看詞：发 → 發／髮
both = {k: v[0] for k, v in chars.items() if k not in simple and v[0] != k}  # 繁體也有的字：后、里、干
unsure = set(many) | {k for k, v in chars.items() if k not in simple and (len(set(v)) > 1 or v[0] != k)} | {'台'}

phrases = {n: n for n in ['里希塔', '彭于宴', '涂璐熙']} | {a + '准': a + '準' for a in ['很', '真', '好', '超', '更', '比較']}  # 我們自己的人名；字典裡沒有的
phrases |= {a + '只': a + '隻' for a in '一二兩三四五六七八九十幾這那每'} | {a + '只' + b: a + '只' + b for a in '這那' for b in '是有能會要好剩想'} | {a + '里': a + '里' for a in '一二兩三四五六七八九十百千萬幾'}
phrases |= {'海里': '海裡', '谷里': '谷裡', '是只': '是只', '服干': '服乾', '干了': '乾了'} | {'干了' + a: '幹了' + a for a in '什一這那壞好大幾些'}
for k, v in table('STPhrases'):
    n, t = ''.join(one.get(c, c) for c in k), tw(v.split(' ')[0])
    if 2 <= len(n) <= 4 and len(t) == len(n) and all(ord(c) < 0x20000 for c in k + t) and any(c in unsure for c in n): phrases.setdefault(n, t)
words = {}
def convert(s, strong):
    out, i = '', 0
    while i < len(s):
        n = next((n for n in (4, 3, 2) if s[i:i + n] in words and len(s[i:i + n]) == n), 0)
        out += words[s[i:i + n]] if n else many.get(s[i]) or (both.get(s[i]) if strong else None) or s[i]; i += n or 1
    return out
for n in sorted(phrases, key=lambda x: (len(x), x)):
    if any(convert(n, strong) != phrases[n] for strong in (True, False)): words[n] = phrases[n]

pair = lambda t: ''.join(k + v for k, v in t.items())
with open(os.path.join(os.path.dirname(__file__), '../ops/ro-stack/zh-tw.json'), 'w', encoding='utf8', newline='\n') as f:
    json.dump({'from': 'OpenCC (Apache-2.0), scripts/gen-zh-tw.py', 'one': pair(one), 'many': pair(many), 'both': pair(both), 'words': ' '.join(k + v for k, v in words.items())}, f, ensure_ascii=False, indent=0); f.write('\n')
print(len(one), len(many), len(both), len(words))
