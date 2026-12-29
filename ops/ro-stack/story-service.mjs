// G8L-211 NPC 劇情：受理、排隊、存取介面。還沒接路由和資料庫（接線由中控做）。
// 先回 202，結果用 send 推（同一個 commandId）。能不能問、得到什麼，全部由 story-engine 判斷；這裡只管順序、次數、距離和存檔。
import { createCoalescedKeyWriter } from './dashboard-write-scheduler.mjs';
import { emptyProgress, step, strangers, townsFor, townsForBook, whoIs } from './story-engine.mjs';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, NEAR = 6, BODY_MAX = 1024, REMEMBER = 32, WAITING = 8, IDLE_MS = 30 * 60_000, SESSIONS = 5000, TRIES = 20, SPOTS = 32;
const word = v => typeof v === 'string' && v.length > 0 && v.length <= 64, whole = (v, least) => Number.isInteger(v) && v >= least && v <= 9999;
const SHAPE = {
  open: b => ['npc', 'spot', 'cast'].filter(k => b[k] !== undefined).length === 1 && (b.cast !== undefined ? word(b.cast) || Number.isInteger(b.cast) : word(b.npc ?? b.spot)),
  ask: b => word(b.npc) && word(b.ask), choose: b => word(b.choice) && word(b.option), bye: b => word(b.npc),
  solve: b => Array.isArray(b.clues) && b.clues.length >= 2 && b.clues.length <= 5 && b.clues.every(word) && new Set(b.clues).size === b.clues.length,
  book: b => (b.chapter === undefined || whole(b.chapter, 0)) && (b.page === undefined || whole(b.page, 1)),
};
const FIELDS = { open: ['npc', 'spot', 'cast'], ask: ['npc', 'ask'], choose: ['choice', 'option'], solve: ['clues'], book: ['chapter', 'page'], bye: ['npc'] };

// 只給中控之後接，這裡不執行
export const STORY_TABLES = `CREATE TABLE IF NOT EXISTS web_story_progress (
  char_id INT UNSIGNED NOT NULL PRIMARY KEY,
  run SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  clues JSON NOT NULL,
  choices JSON NOT NULL,
  endings JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS web_story_asked (
  char_id INT UNSIGNED NOT NULL,
  town CHAR(3) NOT NULL,
  npc SMALLINT UNSIGNED NOT NULL,
  asked INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (char_id, town, npc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`;

// 站著的：同一張地圖、任何一個點擊位置 6 格內；會走動的、沒寫位置的、拿不到座標的：只看同一張地圖
function isNear(text, npc, place) {
  if (!place?.map) return false;
  const row = text.bind.rows[npc], spots = (row['點擊位置'] ?? '').split(';').map(s => /^([^:]+):[^:]+:(\d+),(\d+)$/.exec(s.trim())).filter(Boolean);
  if (row.npc_id !== npc || !spots.length) return row['地圖'] === place.map;
  return spots.some(([, map, x, y]) => map === place.map && (!Number.isFinite(place.x) || !Number.isFinite(place.y) || Math.max(Math.abs(place.x - x), Math.abs(place.y - y)) <= NEAR));
}

// text：() => 目前的文本（story-text 的 current），沒有就是關著。store 的每個承諾都要有結果（逾時要自己 reject），不然那個角色會一直等
export function createStory({ text, store, where, send, now = Date.now, allowed = () => true, warn = console.warn }) {
  const sessions = new Map(), late = new Map(); // late：還沒寫進去的「問過」，"角色:編號" → 整數
  const asked = createCoalescedKeyWriter({ write: async keys => {
    const people = new Map();
    for (const key of keys) { const [who, npc] = key.split(':'), value = late.get(key); if (value === undefined) continue; if (!people.has(who)) people.set(who, []); people.get(who).push({ key, npc, value }); }
    let failed = null;
    for (const [who, rows] of people) {
      try { await store.saveAsked(Number(who), rows.map(r => ({ town: r.npc.slice(0, 3), npc: Number(r.npc.slice(4)), asked: r.value }))); } catch (e) { failed = e; }
      for (const r of rows) if (late.get(r.key) === r.value) late.delete(r.key);
    }
    if (failed) throw failed;
  } });
  function noteAsked(who, npc, value) {
    const key = `${who}:${npc}`; if (!late.has(key) && late.size >= 4096) late.delete(late.keys().next().value);
    late.set(key, value); asked.note(key);
  }

  function session(id) {
    const s = sessions.get(id) ?? { progress: null, asked: {}, towns: new Set(), results: new Map(), tries: [], turns: new Map(), talk: null, tail: Promise.resolve(), waiting: 0 };
    sessions.delete(id); sessions.set(id, s); s.at = now(); s.gone = false; // 最近用的排最後
    for (const [other, o] of sessions) { // 有人用時順便清，不另外計時
      if (now() - o.at < IDLE_MS && sessions.size <= SESSIONS) break;
      if (!o.waiting && o !== s) sessions.delete(other);
    }
    return s;
  }
  async function loadTowns(id, s, towns) {
    for (const town of towns) {
      if (s.towns.has(town)) continue;
      for (const r of await store.loadAsked(id, town) ?? []) s.asked[`${r.town}-${String(r.npc).padStart(3, '0')}`] = r.asked >>> 0;
      for (const [key, value] of late) if (key.startsWith(`${id}:${town}-`)) s.asked[key.slice(key.indexOf(':') + 1)] = value;
      s.towns.add(town);
    }
  }
  const reject = (error, more) => ({ status: 'REJECTED', error, ...more });
  async function run(account, s, body) {
    const id = account.characterId, latest = text(); if (!latest) return reject('story_off');
    if (body.op === 'bye') { s.talk = null; return { status: 'CONFIRMED' }; }
    const talking = s.talk && (body.op === 'choose' ? whoIs(s.talk.text, body) : body.npc) === s.talk.npc;
    const story = body.op !== 'open' && talking ? s.talk.text : latest; // 說到一半換版，這一段照舊的說完
    let npc = null, turn = 0, near = true; const spoken = body.op === 'open' || body.op === 'ask' || body.op === 'choose';
    if (body.op === 'solve') {
      s.tries = s.tries.filter(t => now() - t < 60_000); if (s.tries.length >= TRIES) return reject('story_busy'); s.tries.push(now());
    }
    if (spoken) {
      turn = s.turns.get(body.spot) ?? 0; npc = whoIs(story, body, turn);
      if (!npc) return reject(body.op === 'choose' ? 'story_locked' : 'story_npc_unknown');
      near = isNear(story, npc, await where(account)); if (!near && body.op !== 'choose') return reject('story_far');
    }
    let result;
    try {
      if (!s.progress) {
        const { run: round = 1, clues = [], choices = {}, endings = [] } = await store.loadProgress(id) ?? {}; s.progress = { run: round, clues, choices, endings };
        const odd = strangers(story, { ...s.progress, asked: {} }); if (odd.length) warn(`npc story: 角色 ${id} 的進度有這一版不認得的編號（留著）：${odd.slice(0, 10).join('、')}`);
      }
      await loadTowns(id, s, npc ? townsFor(story, npc) : body.op === 'book' ? townsForBook(story, s.progress) : []);
      result = step(story, { ...emptyProgress(), ...s.progress, asked: s.asked }, body, now(), turn);
    } catch (e) { warn('npc story: 讀不到進度', e?.name); return reject('story_busy'); } // 什麼都沒改，等一下再試
    if (result.error) return reject(result.error, result.push);
    if (!near) return reject('story_far'); // 選擇要先確定做得了才說太遠，不然等於說出有這個選擇
    const { asked: marks, ...progress } = result.progress;
    if (result.save) {
      try { await store.saveProgress(id, progress); } catch (e) {
        s.progress = null; warn('npc story: 進度寫入結果未定', e?.name); return { status: 'UNKNOWN' }; // 不知道寫進去沒有：記憶體丟掉，下次照資料庫的
      }
    }
    s.progress = progress; s.asked = marks;
    if (result.asked) noteAsked(id, result.asked, marks[result.asked]);
    if (body.op === 'open') {
      s.talk = { npc, text: story };
      if (body.spot !== undefined) { s.turns.delete(body.spot); s.turns.set(body.spot, turn + 1); if (s.turns.size > SPOTS) s.turns.delete(s.turns.keys().next().value); }
    }
    return { status: 'CONFIRMED', ...result.push };
  }

  const fail = (status, error) => ({ status, body: { error } });
  function handle(account, body) {
    if (!account?.characterId) return fail(401, 'login_required');
    if (!text() || !allowed(account)) return fail(503, 'story_off');
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail(422, 'story_op');
    if (Buffer.byteLength(JSON.stringify(body)) > BODY_MAX) return fail(413, 'story_too_large');
    const { commandId, op } = body; if (typeof commandId !== 'string' || !UUID.test(commandId)) return fail(422, 'invalid_command_id');
    if (typeof op !== 'string' || !Object.hasOwn(SHAPE, op) || Object.keys(body).some(k => k !== 'commandId' && k !== 'op' && !FIELDS[op].includes(k)) || !SHAPE[op](body)) return fail(422, 'story_op');
    const s = session(account.characterId), accepted = { status: 202, body: { commandId, status: 'ACCEPTED' } }, key = commandId.toLowerCase();
    const before = s.results.get(key); // 重送：做完的再推一次同樣的結果，還在做的等它推
    if (before) { if (before !== 'waiting') send(account, before); return accepted; }
    if (s.waiting >= WAITING) return fail(429, 'story_busy');
    s.results.set(key, 'waiting'); if (s.results.size > REMEMBER) s.results.delete(s.results.keys().next().value);
    s.waiting++;
    s.tail = s.tail.then(async () => { // 同一個角色一次只做一個
      let out; try { out = await run(account, s, body); } catch (e) { warn('npc story failed', e?.name); out = { status: 'UNKNOWN' }; }
      const result = { commandId, ...out }; if (s.results.has(key)) s.results.set(key, result);
      s.waiting--; if (s.gone && !s.waiting) sessions.delete(account.characterId);
      try { send(account, result); } catch (e) { warn('npc story push failed', e?.name); }
    });
    return accepted;
  }
  // 登出：做完手上的就丟掉
  function forget(characterId) { const s = sessions.get(characterId); if (!s) return; if (s.waiting) s.gone = true; else sessions.delete(characterId); }
  return { handle, forget, stats: () => ({ sessions: sessions.size, asked: asked.stats() }) };
}

// 測試用的記憶體存取。next({ fail: true }) 讓下一次寫入失敗；next({ slow: 承諾 }) 讓下一次寫入等到那個承諾
export function createMemoryStore() {
  const progress = new Map(), rows = new Map(), counts = { loadProgress: 0, loadAsked: 0, saveProgress: 0, saveAsked: 0 }; let plan = {};
  const write = async (name, done) => { counts[name]++; const { fail, slow } = plan; plan = {}; await slow; if (fail) throw new Error('write failed'); done(); };
  return {
    counts, progress, rows, next: p => { plan = p; },
    loadProgress: async id => { counts.loadProgress++; return structuredClone(progress.get(id) ?? null); },
    loadAsked: async (id, town) => { counts.loadAsked++; return [...rows.entries()].filter(([k]) => k.startsWith(`${id}:${town}:`)).map(([k, asked]) => ({ town, npc: Number(k.split(':')[2]), asked })); },
    saveProgress: (id, p) => write('saveProgress', () => progress.set(id, structuredClone(p))),
    saveAsked: (id, list) => write('saveAsked', () => { for (const r of list) rows.set(`${id}:${r.town}:${r.npc}`, r.asked); }),
  };
}
