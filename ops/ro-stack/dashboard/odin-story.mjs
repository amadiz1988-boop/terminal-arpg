// G8L-211 劇情（主線、支線）在畫面這一頭的總管：伺服器說這個帳號開著（capabilities.story）才載。誰有劇情、誰頭上有記號、一問一答、手札，全部問伺服器，結果由既有的 social 推送帶回（同一個 commandId），不輪詢。
// 頭上的記號 odin-story-marks.mjs、對話小窗 odin-story-talk.mjs、手札 odin-story-book.mjs。接口：E:/codex-task-data/g211-story-game/接口.md。這裡不送任何遊戲指令。
import { mergeMarks } from './odin-story-marks.mjs';

export const STORY = Object.freeze({ wait: 10000 }); // 多久沒回就當結果未定（不自動重問）
const fail = (code, more) => Object.assign(new Error(code), { ...more, code });

// post(body)：送 /api/story，被直接回絕時丟 { code }；map()：角色現在在哪張圖；marks(表或 null)：記號換了；off()：伺服器把劇情關了
export function createStory({ post, map, marks: show = () => {}, off = () => {}, win = window, uuid = () => crypto.randomUUID(), rules = STORY }) {
  let towns = null, solve = false, dead = false, listening = false, where = null, looked = false, people = new Set(), marks = null; const waiting = new Map();
  const on = () => towns !== null && !dead;
  function lay(next) { marks = next; show(next); }
  function heard(event) {
    const r = event.detail?.story; if (!r || !on()) return; if (r.off === true) { stop(); off(); return; }
    if (r.marks && r.marks.map === map()) lay(mergeMarks(marks, r.marks)); // 記號一律照推來的，不管是不是這支手機問的
    const w = waiting.get(r.commandId); if (!w) return; waiting.delete(r.commandId); clearTimeout(w.timer); if (r.status === 'CONFIRMED') w.ok(r); else w.no(fail(r.error ?? 'story_unknown', { less: r.less, more: r.more })); // less、more：放在一起想，還少幾頁、幾頁用不到
  }
  function call(op, body = {}) { // 先記住這一筆再送：推送可能比回應早到
    if (!on()) return Promise.reject(fail('story_off')); const commandId = uuid();
    return new Promise((ok, no) => { const drop = error => { const w = waiting.get(commandId); if (!w) return; waiting.delete(commandId); clearTimeout(w.timer); no(error); }; waiting.set(commandId, { ok, no, timer: setTimeout(() => drop(fail('story_unknown')), rules.wait) }); Promise.resolve(post({ commandId, op, ...body })).catch(error => drop(fail(error?.code ?? error?.message ?? 'story_unknown'))); });
  }
  function look() { const at = where; looked = true; call('look').then(r => { if (at === where) people = new Set((r.people ?? []).map(String)); }, () => {}); } // 沒問到：不重試，下次換圖或重連再問
  function sync(fresh = false) { // 能力更新、換圖、重連都叫它；同一張圖沒事就什麼都不做
    if (!on()) return; const at = map(); if (at !== where) { where = at; looked = false; people = new Set(); if (marks) lay(null); } if (at !== null && towns.includes(at) && (fresh || !looked)) look();
  }
  function stop() { dead = true; towns = null; people = new Set(); if (marks) lay(null); for (const w of waiting.values()) { clearTimeout(w.timer); w.no(fail('story_off')); } waiting.clear(); win.removeEventListener('native:social', heard); listening = false; }
  // 畫面上點到的人（站著的「地圖:外觀:x,y」、走動的角色編號）→ 劇情裡的編號；沒有劇情回 null
  function find(id) { if (!on() || !people.size) return null; const who = String(id); if (people.has(who)) return who; const [m, cls, xy] = who.split(':'); return xy && people.has(`${m}:?:${xy}`) ? `${m}:?:${xy}` : null; }
  return {
    on, call, sync, solve: () => on() && solve, // 手札能不能「放在一起想想」
    allow(cap) { // capabilities.story：沒有這一欄＝沒開。被關掉之後，重新整理前都不再送
      if (dead) return; const next = Array.isArray(cap?.towns) ? cap.towns : null; if (next === null) { if (towns !== null) { stop(); dead = false; off(); } return; }
      solve = cap.solve === true; const same = towns !== null && towns.join() === next.join(); towns = next; if (!listening) { listening = true; win.addEventListener('native:social', heard); } if (!same) sync(true);
    },
    has: name => on() && towns.includes(name), // 這張圖有開劇情（含室內）
    find, marked(id) { const key = find(id); return key !== null && Boolean(marks?.on?.[key]); }, // marked：頭上現在有沒有記號
    opener(id) { const key = find(id), url = key && marks?.first?.[key]; return key ? (url ? { audioUrl: url } : {}) : null; }, // opener：現在點他，開場那句的錄音（先載用）；沒錄音回 {}，沒有劇情回 null
    target: id => (String(id).includes(':') ? { spot: String(id) } : { cast: Number(id) }),
    diagnostics: () => ({ on: on(), towns, where, looked, people: people.size, marks: marks ? Object.keys(marks.on).length : 0, waiting: waiting.size }),
  };
}
