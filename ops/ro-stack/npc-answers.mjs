// G8L-291 同一種問題重用 NPC 說過的回答（使用者 12/29；config.reuseAnswers，預設關）。問題分類在 npc-backup.mjs kinOf。
// 私有檔 <runtime>/npc-chat/answers.json：{ v:1, people:{ 編號:{ 題目:[[心情,話],…] } } }。只有 NPC 的話；玩家說了什麼、是誰，都不存。
import { readFile, rename, writeFile } from 'node:fs/promises';

export const START = 4, MOST = 8, SEEN = 60; // 一題有幾種說法才開始重用、最多留幾種、每個人對每位 NPC 記得最近幾句（只在記憶體）
// 換誰聽都對才收，拿不準就不收：跟聽的人有關、跟時間天氣有關、接著剛才說的、別人的近況
const YOU = /[你妳您]|冒險者|旅人|客人|朋友/, WHEN = /今天|今晚|昨|明天|剛|現在|目前|這幾天|最近|早上|中午|下午|傍晚|晚上|清晨|半夜|夜裡|天亮|天黑|雨|雪|霧|晴|陰天|太陽|月亮|星星|出門|旅行|聽說/;
const BACK = /說過|講過|問過|又|再|還是|也|一樣|上次|之前|前面|那個|那件|這個|這件|這裡|那裡|所以|不是說|對啊|沒錯|\d|[一二三四五六七八九十百]+級/;
export function shareable(text, { name = '', others = [], facts = [] } = {}) {
  const t = String(text).replace(/你呢？$/, ''); if ([...t].length < 4 || YOU.test(t) || WHEN.test(t) || BACK.test(t) || (name && t.includes(name)) || others.some(n => t.includes(n))) return false;
  const told = facts.join('\n'); for (let i = 0; i + 2 <= t.length; i++) { const w = t.slice(i, i + 3); if (/^[\u4e00-\u9fff]{3}$/.test(w) && told.includes(w)) return false; } // 說到這一刻才知道的事（所在地、職業、今天的見聞）
  return true;
}
const pairs = s => new Set([...s.replace(/[\p{P}\s]/gu, '')].map((c, i, a) => c + (a[i + 1] ?? ''))), alike = (a, b) => { const A = pairs(a), B = pairs(b), same = [...A].filter(x => B.has(x)).length; return same / (A.size + B.size - same) >= 0.5; };

export async function createAnswers({ file, roll = Math.random, warn = console.warn }) {
  let book = { v: 1, people: {} }, saving = null, dirty = false; const seen = new Map();
  try { const v = JSON.parse(await readFile(file, 'utf8')); if (v?.v === 1 && v.people) book = v; } catch (error) { if (error.code !== 'ENOENT') warn('npc answers not loaded', error.code ?? 'format'); } // 壞了就從頭收
  const list = (npc, key) => (Array.isArray(book.people[npc]?.[key]) ? book.people[npc][key] : []).filter(l => typeof l?.[1] === 'string'), mark = (who, npc, text) => { const k = `${who}:${npc}`, old = seen.get(k) ?? []; seen.delete(k); seen.set(k, [...old.filter(t => t !== text), text].slice(-SEEN)); if (seen.size > 2000) seen.delete(seen.keys().next().value); };
  function save() { dirty = true; saving ??= (async () => { while (dirty) { dirty = false; await writeFile(file + '.tmp', JSON.stringify(book)); await rename(file + '.tmp', file); } })().catch(error => warn('npc answers not saved', error?.code)).finally(() => { saving = null; }); }
  return {
    pick(who, npc, key, ok) { const all = list(npc, key).filter(l => ok(l[1])); if (all.length < START) return null; const old = seen.get(`${who}:${npc}`) ?? [], left = all.filter(l => !old.includes(l[1])); if (!left.length) return null; const [mood, text] = left[Math.min(left.length - 1, Math.floor(roll() * left.length))]; mark(who, npc, text); return { mood, text }; }, // 說法還不夠多、或他都聽過了：交給模型
    keep(who, npc, key, out) { mark(who, npc, out.text); const all = list(npc, key); if (all.length >= MOST || all.some(l => alike(l[1], out.text))) return false; (book.people[npc] ??= {})[key] = [...all, [out.mood ?? 'calm', out.text]]; save(); return true; },
    saved: async () => { await saving; },
  };
}
