// G8L-211 簡體 → 台灣繁體（NPC 聊天、今日見聞）：模型偶爾混進簡體字，送出前一律過這裡。字表 zh-tw.json 由 scripts/gen-zh-tw.py 從 OpenCC（Apache-2.0）產生。
// 一定是簡體的字直接換；后、里、干這種繁體也有的字看前後文（最長的詞先比）。句子裡一個簡體字都沒有時只動下面 CLEAR 這幾個字，正確的繁體句子才不會被改
import table from './zh-tw.json' with { type: 'json' };

const pairs = s => { const c = [...s], m = new Map(); for (let k = 0; k < c.length; k += 2) m.set(c[k], c[k + 1]); return m; };
const one = pairs(table.one), many = pairs(table.many), both = pairs(table.both), CLEAR = new Set('里后面干松丑只板');
const words = new Map(table.words.split(' ').map(w => [w.slice(0, w.length / 2), w.slice(w.length / 2)])); // 字表裡都是一個字一個碼（gen-zh-tw.py 擋掉更長的）
export const SIMPLIFIED = new Set([...one.keys(), ...many.keys()]); // 一看就是簡體的字

export function traditional(text) {
  let mixed = false, s = '', out = ''; for (const c of String(text)) { if (SIMPLIFIED.has(c)) mixed = true; s += one.get(c) ?? c; }
  for (let i = 0; i < s.length;) {
    let hit = null; for (let n = 4; n > 1 && !hit; n--) { const w = s.slice(i, i + n), t = w.length === n ? words.get(w) : undefined; if (t !== undefined && (mixed || [...w].every((c, k) => c === t[k] || CLEAR.has(c)))) hit = t; }
    if (hit) { out += hit; i += hit.length; } else { const c = s[i++]; out += many.get(c) ?? (mixed ? both.get(c) : null) ?? c; }
  }
  return out;
}
// 整份資料一句一句換（欄位名也換），一句有簡體不會連累別句
export const traditionalAll = v => typeof v === 'string' ? traditional(v) : Array.isArray(v) ? v.map(traditionalAll) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [traditional(k), traditionalAll(x)])) : v;
