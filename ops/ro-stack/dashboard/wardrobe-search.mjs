// 同 Legacy StorageCommon.js:418,564-565，只篩呼叫端當下的清單，不自行更新擁有狀態。
// 同義組互相獨立，不能把冠、盔都展開成帽。要加同義詞只改這裡。
const GROUPS = [
  ['貓', '貓咪', '喵', '喵咪', '喵喵'], ['帽', '帽子', '帽兒'],
  ['頭盔', '盔', '頭鎧'], ['頭冠', '王冠', '皇冠', '冠冕'],
  ['翅膀', '羽翼', '翅翼', '雙翼'], ['狗', '狗狗', '汪汪'], ['兔', '兔子', '兔兔'],
  ['眼鏡', '眼鏡框'], ['面具', '假面'], ['背包', '後背包', '揹包'], ['頭髮', '假髮', '髮型'],
];
const SHADES = [['紅'], ['橙', '橘'], ['黃', '金'], ['綠'], ['青'], ['藍'], ['紫'], ['粉', '粉紅'], ['棕', '褐', '咖啡'], ['黑'], ['灰', '銀'], ['白']];
export const COLORS = [['紅', '#e2574c'], ['橙', '#f0923c'], ['黃', '#f4cf4a'], ['綠', '#5cb867'], ['青', '#4cc3c0'], ['藍', '#4a86e8'], ['紫', '#9a6be0'],
  ['粉', '#f39ac0'], ['棕', '#9a6a45'], ['黑', '#2c2c36'], ['灰', '#9aa0aa'], ['白', '#ffffff']].map(([name, css]) => ({name, css}));
export const WORDS = ['假髮', '帽子', '翅膀', '天使', '惡魔', '花', '貓', '兔耳', '頭冠', '蝴蝶結'];

// 兩端折成相同字形，不更動顯示名；一簡對多繁的字也能反查。對照表隨標籤資料一起延遲載入。
let fold, folded, looked, synonyms, shades;
const normalize = text => { let value = ''; for (const c of text.toLowerCase()) value += fold.get(c) ?? c; return value; };
const keep = (map, key, make) => { let value = map.get(key); if (value === undefined) map.set(key, value = make()); return value; };
const cached = text => keep(folded, text, () => normalize(text));
const NONE = {tags: [], colors: []};
const foldLook = one => one ? keep(looked, one, () => ({tags: one.tags.map(normalize), colors: one.colors.map(normalize)})) : NONE;
function setup(pairs) {
  const chars = [...pairs], index = groups => new Map(groups.map(group => group.map(normalize)).flatMap(group => group.map(word => [word, group])));
  fold = new Map(); folded = new Map(); looked = new WeakMap();
  for (let i = 0; i < chars.length; i += 2) fold.set(chars[i + 1], chars[i]);
  synonyms = index(GROUPS); shades = index(SHADES);
}
setup('');

let loading;
/** 載入標籤與繁簡對照；回 look(編號) → {colors, tags} 或 null。失敗回 null，仍可用名字找，下次再試。 */
export const loadSearch = () => loading ??= import('./wardrobe-search-data.generated.mjs').then(({pairs, wardrobeLooks}) => {
  setup(pairs);
  return id => wardrobeLooks.get(id) ?? null;
}).catch(() => (loading = null));

function parse(term) {
  const hue = shades.get(term.replace(/色$/u, ''));
  if (hue) return {term, variants: hue, hue: hue[0] + '色'};
  const same = synonyms.get(term) ?? (term.endsWith('耳') && synonyms.get(term.slice(0, -1))?.map(word => word + '耳'));
  return {term, variants: same || [term]};
}
function score(name, tags, colors, {term, variants, hue}) {
  if (hue === '红色' || hue === '紅色') name = name.replaceAll('粉' + hue[0], '粉');
  if (name === term) return 6;
  if (name.includes(term)) return 5;
  if (variants.some(word => name.includes(word))) return 4;
  if (hue) return colors[0] === hue ? 3 : colors.includes(hue) ? 2 : 0;
  if (tags.includes(term)) return 3;
  return variants.some(word => tags.some(tag => tag.includes(word))) ? 2 : 0;
}
// 首欄為零，允許略過品名前綴。
function distance(term, text) {
  const row = Array.from({length: term.length + 1}, (_, i) => i);
  let best = term.length;
  for (const c of text) {
    let diagonal = 0;
    for (let j = 1; j < row.length; j++) {
      const old = row[j];
      row[j] = Math.min(old + 1, row[j - 1] + 1, diagonal + Number(c !== term[j - 1]));
      diagonal = old;
    }
    best = Math.min(best, row[term.length]);
  }
  return best;
}

// 打錯一個字：從品名與標籤裡找只差一字、最常出現的同長度詞（天史→天使、圣旦→聖誕）。
function respell(term, rows) {
  const counts = new Map(), size = term.length;
  if (size < 2) return null;
  for (const {name, tags} of rows) for (const text of [name, ...tags]) for (let i = 0; i + size <= text.length; i++) {
    let wrong = 0;
    for (let j = 0; j < size && wrong < 2; j++) wrong += text[i + j] !== term[j];
    if (wrong === 1) { const word = text.slice(i, i + size); counts.set(word, (counts.get(word) ?? 0) + 1); }
  }
  let best = null;
  for (const [word, n] of counts) if (n > (counts.get(best) ?? 0)) best = word;
  return best;
}
const sum = points => points.reduce((a, b) => a + b, 0);

/** 回 {ids, near}。全部詞都符合的排前、同分已擁有在前、再來編號大的在前；沒有任何一件全符合時 near 為 true，回最接近的至多 12 件（毫無關係就是空的）。 */
export function searchCostumes({query, ids, nameOf, look, owned}) {
  let terms = [...new Set(normalize(query.trim()).split(/\s+/u).filter(Boolean))].map(parse);
  if (!terms.length) return {ids: [...ids], near: false};
  const rows = ids.map(id => ({id, name: cached(nameOf(id) ?? ''), ...foldLook(look?.(id)), total: 0}));
  const match = () => rows.filter(row => {
    row.points = terms.map(token => score(row.name, row.tags, row.colors, token)); row.total = sum(row.points);
    return row.points.every(Boolean);
  });
  const done = (found, near) => {
    found.sort((a, b) => b.total - a.total || Number(owned?.has(b.id) ?? 0) - Number(owned?.has(a.id) ?? 0) || b.id - a.id);
    return {ids: (near ? found.slice(0, 12) : found).map(row => row.id), near};
  };
  const exact = match();
  if (exact.length) return done(exact, false);
  const typed = terms;
  terms = typed.map((token, i) => { const word = rows.some(row => row.points[i]) ? null : respell(token.term, rows); return word ? parse(word) : token; });
  const fixed = match();
  if (fixed.length) return done(fixed, true);
  // 再不行才算到最佳子字串的編輯距離；差超過一半不算接近。藍色和粉色只差一字，但不是接近。
  const memo = new Map();
  return done(rows.filter(row => {
    let close = row.points.some(Boolean);
    terms.forEach(({term, hue}, i) => {
      if (row.points[i]) return;
      let edits = term.length;
      if (!hue) {
        edits = distance(term, row.name);
        for (const word of row.tags) edits = Math.min(edits, keep(memo, term + ' ' + word, () => distance(term, word)));
      }
      close ||= edits * 2 <= term.length;
      row.total -= edits * (6 * terms.length + 1);
    });
    return close;
  }), true);
}
