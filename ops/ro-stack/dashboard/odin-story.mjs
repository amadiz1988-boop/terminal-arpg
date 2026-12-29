// G8L-211 劇情（主線、支線）在畫面這一頭的總管：伺服器說這個帳號開著（capabilities.story）才載。誰有劇情、誰頭上有記號、一問一答、手札，全部問伺服器，結果由既有的 social 推送帶回（同一個 commandId），不輪詢。
// 頭上的記號 odin-story-marks.mjs、對話小窗 odin-story-talk.mjs、手札 odin-story-book.mjs。接口：E:/codex-task-data/g211-story-game/接口.md。這裡不送任何遊戲指令。
import { mergeMarks } from './odin-story-marks.mjs';

export const STORY = Object.freeze({ wait: 10000, note: 4200 }); // 多久沒回就當結果未定（不自動重問）、線索提示留多久
const fail = code => Object.assign(new Error(code), { code });

// post(body)：送 /api/story，被直接回絕時丟 { code }；map()：角色現在在哪張圖；marks(表或 null)：記號換了；off()：伺服器把劇情關了
export function createStory({ post, map, marks: show = () => {}, off = () => {}, win = window, uuid = () => crypto.randomUUID(), rules = STORY }) {
  let towns = null, dead = false, listening = false, where = null, looked = false, people = new Set(), marks = null; const waiting = new Map();
  const on = () => towns !== null && !dead;
  function lay(next) { marks = next; show(next); }
  function heard(event) {
    const r = event.detail?.story; if (!r || !on()) return; if (r.off === true) { stop(); off(); return; }
    if (r.marks && r.marks.map === map()) lay(mergeMarks(marks, r.marks)); // 記號一律照推來的，不管是不是這支手機問的
    const w = waiting.get(r.commandId); if (!w) return; waiting.delete(r.commandId); clearTimeout(w.timer); if (r.status === 'CONFIRMED') w.ok(r); else w.no(fail(r.error ?? 'story_unknown'));
  }
  function call(op, body = {}) { // 先記住這一筆再送：推送可能比回應早到
    if (!on()) return Promise.reject(fail('story_off')); const commandId = uuid();
    return new Promise((ok, no) => { const drop = error => { const w = waiting.get(commandId); if (!w) return; waiting.delete(commandId); clearTimeout(w.timer); no(error); }; waiting.set(commandId, { ok, no, timer: setTimeout(() => drop(fail('story_unknown')), rules.wait) }); Promise.resolve(post({ commandId, op, ...body })).catch(error => drop(fail(error?.code ?? error?.message ?? 'story_unknown'))); });
  }
  function look() { const at = where; looked = true; call('look').then(r => { if (at === where) people = new Set((r.people ?? []).map(String)); }, () => { if (at === where) looked = false; }); } // 沒問到：下次換圖、重連、狀態更新時再問
  function sync(fresh = false) { // 能力更新、換圖、重連都叫它；同一張圖沒事就什麼都不做
    if (!on()) return; const at = map(); if (at !== where) { where = at; looked = false; people = new Set(); if (marks) lay(null); } if (at !== null && towns.includes(at) && (fresh || !looked)) look();
  }
  function stop() { dead = true; towns = null; people = new Set(); if (marks) lay(null); for (const w of waiting.values()) { clearTimeout(w.timer); w.no(fail('story_off')); } waiting.clear(); win.removeEventListener('native:social', heard); listening = false; }
  return {
    on, call, sync,
    allow(cap) { // capabilities.story：沒有這一欄＝沒開。被關掉之後，重新整理前都不再送
      if (dead) return; const next = Array.isArray(cap?.towns) ? cap.towns : null; if (next === null) { if (towns !== null) { stop(); dead = false; off(); } return; }
      const same = towns !== null && towns.join() === next.join(); towns = next; if (!listening) { listening = true; win.addEventListener('native:social', heard); } if (!same) sync(true);
    },
    // 畫面上點到的人（站著的「地圖:外觀:x,y」、走動的角色編號）→ 劇情裡的編號；沒有劇情回 null
    find(id) { if (!on() || !people.size) return null; const who = String(id); if (people.has(who)) return who; const [m, cls, xy] = who.split(':'); return xy && people.has(`${m}:?:${xy}`) ? `${m}:?:${xy}` : null; },
    target: id => (String(id).includes(':') ? { spot: String(id) } : { cast: Number(id) }),
    diagnostics: () => ({ on: on(), towns, where, looked, people: people.size, marks: marks ? Object.keys(marks.on).length : 0, waiting: waiting.size }),
  };
}

// 新線索：一行提示，按了開手札，過幾秒自己收
export function createGainNote({ home, open, doc = document, rules = STORY }) {
  let note = null, timer = 0; const drop = () => { clearTimeout(timer); note?.remove(); note = null; };
  return { drop, show(list) { drop(); const place = home(); if (!place || !list.length) return; note = doc.createElement('button'); note.type = 'button'; note.className = 'story-gained'; note.setAttribute('role', 'status'); const b = doc.createElement('b'), s = doc.createElement('span'), last = list.at(-1); b.textContent = `鬼島手札新增一頁：${list.map(c => c.name).join('、')}`; s.textContent = last.hint ?? ''; note.append(b, ...(s.textContent ? [s] : [])); note.addEventListener('click', () => { drop(); open(); }); note.addEventListener('pointerdown', event => event.stopPropagation()); place.append(note); timer = setTimeout(drop, rules.note); } };
}
