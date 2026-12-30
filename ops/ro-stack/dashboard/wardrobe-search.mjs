// 同 Legacy StorageCommon.js:418,564-565，只篩呼叫端當下的清單，不自行更新擁有狀態。
import {pairs, wardrobeTags} from './wardrobe-search-data.generated.mjs';
export {wardrobeTags};

// 同義組互相獨立，不能把冠、盔都展開成帽。
const groups = [
  ['貓', '貓咪', '喵', '喵咪', '喵喵'], ['帽', '帽子', '帽兒'],
  ['頭盔', '盔', '頭鎧'], ['頭冠', '王冠', '皇冠', '冠冕'],
  ['翅膀', '羽翼', '翅翼', '雙翼'], ['狗', '狗狗', '汪汪'], ['兔', '兔子', '兔兔'],
  ['眼鏡', '眼鏡框'], ['面具', '假面'], ['背包', '後背包', '揹包'],
  ['粉', '粉紅'], ['棕', '褐', '咖啡'], ['橙', '橘'], ['灰', '銀'], ['黃', '金'],
];
export const wardrobeColors = Object.freeze(['紅色:#d94b49','橙色:#ef9035','黃色:#edc844','綠色:#53a55a',
  '青色:#38bdbc','藍色:#4e83dc','紫色:#965fcc','粉色:#ee8fbb','棕色:#955e41','黑色:#25232b',
  '灰色:#97979e','白色:#fafafa'].map(entry => {
  const [name, hex] = entry.split(':');
  return Object.freeze({name, hex});
}));

// 兩端折成相同字形，不更動顯示名；一簡對多繁的字也能反查。
const fold = new Map();
const chars = [...pairs];
for (let i = 0; i < chars.length; i += 2) fold.set(chars[i + 1], chars[i]);
function normalize(text) {
  let value = '';
  for (const c of text.toLowerCase()) value += fold.get(c) ?? c;
  return value;
}
const synonyms = new Map();
for (const group of groups.map(words => words.map(normalize))) {
  for (const word of group) synonyms.set(word, group);
}
const colors = new Set(wardrobeColors.map(({name}) => normalize(name[0])));
function alternatives(term) {
  const hue = term.replace(/色$/u, '');
  const shades = synonyms.get(hue) ?? [hue];
  if (colors.has(shades[0])) return shades;
  if (synonyms.has(term)) return synonyms.get(term);
  const cat = synonyms.get('猫');
  return cat.some(word => term === word + '耳') ? cat.map(word => word + '耳') : [term];
}

// 僅在嚴格交集為空時計算到最佳子字串的編輯距離。首欄為零，允許略過品名前綴。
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

function score(name, tags, {term, variants}) {
  if (name === term) return 6;
  if (name.includes(term)) return 5;
  if (variants.some(word => name.includes(word))) return 4;
  if (tags.includes(term)) return 3;
  return variants.some(word => tags.some(tag => tag.includes(word))) ? 2 : 0;
}

/** items: [{id, name, owned?, colors?}]；tags: {編號: [繁體詞,…]}。同分且擁有狀態相同保留原順序。 */
export function searchWardrobe(query, items, tags = wardrobeTags) {
  const terms = [...new Set(normalize(query.trim()).split(/\s+/u).filter(Boolean))]
    .map(term => ({term, variants: alternatives(term)}));
  if (!terms.length || !items.length) return {ids: items.map(item => item.id), near: false};
  const hits = [], misses = [];
  for (const item of items) {
    const name = normalize(item.name);
    const words = (tags[item.id] ?? []).concat(item.colors ?? []).map(normalize);
    let total = 0, missing = false;
    for (const token of terms) {
      const points = score(name, words, token);
      if (!points) missing = true;
      total += points;
    }
    const row = {id: item.id, owned: Boolean(item.owned), total};
    if (!missing) hits.push(row);
    else if (!hits.length) misses.push({row, name, words});
  }
  const near = !hits.length;
  if (near) {
    for (const {row, name, words} of misses) {
      for (const token of terms) {
        if (score(name, words, token)) continue;
        let edits = distance(token.term, name);
        for (const word of words) edits = Math.min(edits, distance(token.term, word));
        row.total -= edits * (6 * terms.length + 1);
      }
      hits.push(row);
    }
  }
  hits.sort((a, b) => b.total - a.total || b.owned - a.owned);
  return {ids: (near ? hits.slice(0, 5) : hits).map(row => row.id), near};
}

export function commonWardrobeTerms(items, tags = wardrobeTags) {
  const counts = new Map();
  const candidates = new Set('假髮 帽子 翅膀 天使 惡魔 花 可愛 動物 貓 貓耳 兔耳 頭冠 頭盔 蝴蝶結 眼鏡 機械 面具 背包 氣球 馬尾 羽毛'.split(' '));
  for (const {id} of items) {
    for (const word of new Set(tags[id])) {
      if (candidates.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word, count]) => ({word, count}));
}
