// G8L-211 NPC 劇情：受理、排隊、存取介面。資料庫、開關和路由在 npc-story.mjs。
// 先回 202，結果用 send 推（同一個 commandId）。能不能問、得到什麼，全部由 story-engine 判斷；這裡只管順序、次數、距離和存檔。
import { AsyncLocalStorage } from 'node:async_hooks';
import { createCoalescedKeyWriter } from './dashboard-write-scheduler.mjs';
import { bookExtras, filmFor, filmStep, mayLoad, withCovers } from './story-films.mjs';
import { besideCell, emptyProgress, guide, lineAt, markOf, marksOn, nextPerson, opening, peopleOn, step, strangers, twinsOf, walksIn, whoIs } from './story-engine.mjs';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, NEAR = 6, BODY_MAX = 1024, REMEMBER = 32, WAITING = 8, IDLE_MS = 30 * 60_000, SESSIONS = 5000, TRIES = 20, SPOTS = 32, OFFERS = 4;
const outsideRequest = AsyncLocalStorage.snapshot(); // 回了 202 之後才做的事，不算在那個請求裡
const word = v => typeof v === 'string' && v.length > 0 && v.length <= 64, whole = (v, least) => Number.isInteger(v) && v >= least && v <= 9999;
const SHAPE = {
  look: () => true, guide: b => (b.step === 1 || b.step === 2 || b.step === 3) && [b.turn, b.hasty].every(n => n === undefined || whole(n, 0)) && (b.kind === undefined || b.kind === 'main' || b.kind === 'side'),
  open: b => ['npc', 'spot', 'cast'].filter(k => b[k] !== undefined).length === 1 && (b.cast !== undefined ? word(b.cast) || Number.isInteger(b.cast) : word(b.npc ?? b.spot)),
  ask: b => word(b.npc) && word(b.ask), choose: b => word(b.choice) && word(b.option), bye: b => word(b.npc),
  solve: b => Array.isArray(b.clues) && b.clues.length >= 2 && b.clues.length <= 5 && b.clues.every(word) && new Set(b.clues).size === b.clues.length,
  seen: b => word(b.film), film: b => word(b.film),
  restart: b => whole(b.run, 1),
  book: b => (b.chapter === undefined || whole(b.chapter, 0)) && (b.page === undefined || whole(b.page, 1)),
};
const FIELDS = { look: [], guide: ['step', 'kind', 'turn', 'hasty'], open: ['npc', 'spot', 'cast'], ask: ['npc', 'ask'], choose: ['choice', 'option'], solve: ['clues'], book: ['chapter', 'page'], bye: ['npc'], restart: ['run'], seen: ['film'], film: ['film'] };

// 站著的：同一張地圖、任何一個點擊位置 6 格內；會走動的、沒寫位置的、拿不到座標的：只看同一張地圖
function isNear(text, npc, place, walks) {
  if (!place?.map) return false;
  const row = text.bind.rows[npc], spots = (row['點擊位置'] ?? '').split(';').map(s => /^([^:]+):[^:]+:(\d+),(\d+)$/.exec(s.trim())).filter(Boolean);
  if (text.bind.walks[npc] || !spots.length || walksIn(text, npc, walks)) return row['地圖'] === place.map;
  return spots.some(([, map, x, y]) => map === place.map && (!Number.isFinite(place.x) || !Number.isFinite(place.y) || Math.max(Math.abs(place.x - x), Math.abs(place.y - y)) <= NEAR));
}

// 等太久就當失敗：那個角色後面的指令才不會一直排著。資料庫那邊可能還是會寫進去，所以寫進度要認版次（npc-story.mjs 的 rev）
function within(ms, promise) {
  const limit = AbortSignal.timeout(ms);
  return Promise.race([promise, new Promise((_, no) => { limit.addEventListener('abort', () => no(limit.reason), { once: true }); })]);
}

// text：帳號 => 他看得到的文本（story-text 的 current，或只開幾章的 openPart），沒有就是關著。maps(帳號) → 這個帳號開了哪些地圖（Set）；沒給＝不分地圖、也不算記號
// face(點他用的編號) → 人像（同 npc-chat 的 op stand），沒有就 undefined。ops：開了哪些指令；沒有 choose 就沒有關鍵選擇和結局。voice(帳號, 編號, 台詞) → { audioUrl, captionStarts }
export function createStory({ text, store, where, send, now = Date.now, allowed = () => true, maps, ops = Object.keys(SHAPE), voice = () => undefined, face = () => undefined, timeoutMs = 5000, warn = console.warn, passable = () => true, roam = () => null, sameMap = () => false }) { // passable、roam、sameMap：蝴蝶翅膀的落點（下面 nextStop）
  const canChoose = ops.includes('choose');
  const sessions = new Map(), late = new Map(); // late：還沒寫進去的「問過」，"角色:編號" → { run: 第幾輪問的, asked: 整數 }；從頭再走一次之後，上一輪的不算
  const asked = createCoalescedKeyWriter({ write: async keys => {
    const rows = keys.filter(key => late.has(key)).map(key => { const [who, npc] = key.split(':'); return { key, value: late.get(key), row: { id: Number(who), town: npc.slice(0, 3), npc: Number(npc.slice(4)), ...late.get(key) } }; });
    try { if (rows.length) await within(timeoutMs, store.saveAsked(rows.map(r => r.row))); } finally { for (const r of rows) if (late.get(r.key) === r.value) late.delete(r.key); }
  } });
  function noteAsked(who, npc, run, value) {
    const key = `${who}:${npc}`; if (!late.has(key) && late.size >= 4096) late.delete(late.keys().next().value);
    late.set(key, { run, asked: value }); asked.note(key);
  }

  function session(id) {
    const s = sessions.get(id) ?? { progress: null, asked: {}, shown: null, results: new Map(), tries: [], turns: new Map(), talk: null, told: new Set(), offers: new Map(), loading: null, tail: Promise.resolve(), waiting: 0 }; // offers：這次上線送過的過場 → 它的媒體檔
    sessions.delete(id); sessions.set(id, s); s.at = now(); s.gone = false; // 最近用的排最後
    for (const [other, o] of sessions) { // 有人用時順便清，不另外計時
      if (now() - o.at < IDLE_MS && sessions.size <= SESSIONS) break;
      if (!o.waiting && o !== s) sessions.delete(other);
    }
    return s;
  }
  async function load(id, s, story) { // 這次上線第一次用到才讀，一次讀完
    const { progress, asked: rows = [] } = await within(timeoutMs, store.load(id)), { run: round = 1, clues = [], choices = {}, endings = [], seen = [], rev } = progress ?? {}, before = {};
    for (const r of rows) before[`${r.town}-${String(r.npc).padStart(3, '0')}`] = r.asked >>> 0;
    for (const [key, value] of late) if (key.startsWith(`${id}:`) && value.run === round) { const npc = key.slice(key.indexOf(':') + 1); before[npc] = ((before[npc] ?? 0) | value.asked) >>> 0; }
    s.progress = { run: round, clues, choices, endings, ...(seen.length && { seen }), ...(rev !== undefined && { rev }) }; s.asked = before;
    const odd = strangers(story, { ...s.progress, asked: {} }); if (odd.length) warn(`npc story: 角色 ${id} 的進度有這一版不認得的編號（留著）：${odd.slice(0, 10).join('、')}`);
  }
  const loaded = (id, s, story) => (s.loading ??= load(id, s, story).finally(() => { s.loading = null; })); // 指令和媒體檔同時要，也只讀一次
  // 這張地圖每一位「現在點他，開場那句」的錄音網址：畫面先載好，一點就出聲。沒錄音的不列
  function voices(account, s, story, map) {
    const p = { ...emptyProgress(), ...s.progress, asked: s.asked }, out = {};
    for (const key of new Set(peopleOn(story, map).flatMap(n => n.keys))) {
      const npc = whoIs(story, { op: 'open', [key.includes(':') ? 'spot' : 'cast']: key }, s.turns.get(key) ?? 0, p, { choose: canChoose }), url = npc && voice(account, npc, opening(story.npcs[npc], p).text)?.audioUrl; if (url) out[key] = url;
    }
    return out;
  }
  // 記號和開場錄音：這張地圖第一次＝整份（all），之後只送有變的
  function marks(account, s, story, map, open) {
    if (!open?.has(map)) { s.shown = null; return {}; }
    const on = marksOn(story, map, { ...emptyProgress(), ...s.progress, asked: s.asked }, { choose: canChoose }), first = voices(account, s, story, map), old = s.shown?.map === map ? s.shown : null; s.shown = { map, on, first };
    const any = x => Object.keys(x).length > 0; if (!old) return { marks: { map, all: true, on, ...(any(first) && { first }) } };
    const changed = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).map(k => [k, b[k] ?? null])), lit = changed(old.on, on), said = changed(old.first, first);
    return any(lit) || any(said) ? { marks: { map, on: lit, ...(any(said) && { first: said }) } } : {};
  }
  // 手札的蝴蝶翅膀：城名 → 人名 → 再問一次才給。s.hint 記著問到哪一步、說的是誰；跳步、換了下一位就從第一步來
  function nextStop(account, s, story, kind, place) { // 下一位和落點；沒開放、不知道人在哪、去不了＝null
    const open = maps?.(account), n = nextPerson(story, { ...emptyProgress(), ...s.progress, asked: s.asked }, kind, { here: place?.map, isOpen: who => !open || open.has(story.bind.rows[who]?.['地圖']), solve: ops.includes('solve'), choose: canChoose, roam });
    const cell = n && besideCell(n, passable, story, roam(n.map)); return cell ? { npc: n.npc, name: n.name, map: n.map, ...cell, at: { x: Math.round(n.x), y: Math.round(n.y), who: n.who }, ...(n.wait && { wait: Math.ceil(n.wait / 60_000) }), here: n.map === place?.map, ...(twinsOf(story, n.npc).length && { twin: 1 }) } : null; // twin：同一張地圖還有同名的人，要說「頭上有驚嘆號的」
  }
  function hint(account, s, story, { step: want, kind = 'main', turn = 0, hasty = 0 }, place, g) {
    const old = s.hint; s.hint = null; if (g.say !== 'town' && g.say !== 'person') return g;
    const n = nextStop(account, s, story, kind, place); if (!n) return g; const same = old?.npc === n.npc && old.kind === kind;
    if (want === 1) { s.hint = { kind, npc: n.npc, step: 1 }; return g; }
    if (!same || old.step < want - 1) { if (want === 2) return g; s.hint = { kind, npc: n.npc, step: 1 }; return { say: 'town', town: g.town }; } // 跳步、換了一位：從第一步來
    s.hint = { kind, npc: n.npc, step: want }; if (n.twin) g = { ...g, twin: 1 }; if (n.wait) g = { ...g, wait: n.wait };
    if (n.here && !sameMap()) return want === 2 ? { ...g, again: 1 } : { say: 'here', name: n.name, ...(n.twin && { twin: 1 }), ...(n.wait && { wait: n.wait }), spot: { map: n.map, ...n.at } };
    const said = (list, at) => list?.[lineAt(list.length, at, account.characterId)], line = said(story.wing, turn), late = line && said(story.wingHasty, hasty), clips = [line, late].map(l => l?.audioUrl?.slice(l.audioUrl.lastIndexOf('/') + 1)).filter(Boolean);
    if (clips.length) { s.offers.delete('wing'); s.offers.set('wing', clips); } // 拿得到這兩句的錄音
    return want === 2 ? { ...g, again: 1, ...(line?.audioUrl && { voice: line.audioUrl }) } : { ...g, say: 'wing', ...(line && { line }), ...(late && { hasty: late }), spot: { map: n.map, ...n.at } };
  }
  const reject = (error, more) => ({ status: 'REJECTED', error, ...more });
  async function run(account, s, body) {
    const id = account.characterId, latest = text(account), open = maps?.(account); if (!latest) return reject('story_off');
    if (body.op === 'bye') { // 跟同名、沒有新線索的那位聊完：說一聲要找的是另一位，同一位只說一次
      const who = s.talk?.npc, p = { ...emptyProgress(), ...s.progress, asked: s.asked }, mark = n => markOf(latest, n, p, { choose: canChoose }); s.talk = null;
      const wrong = who && s.progress && latest.npcs[who] && !s.told.has(who) && !mark(who) && twinsOf(latest, who).some(n => mark(n.id) === 'main'); if (wrong) s.told.add(who); return { status: 'CONFIRMED', ...(wrong && { twin: 1 }) };
    }
    const talking = s.talk && (body.op === 'choose' ? whoIs(s.talk.text, body) : body.npc) === s.talk.npc;
    const story = body.op !== 'open' && talking ? s.talk.text : latest; // 說到一半換版，這一段照舊的說完
    const whole = () => ({ ...emptyProgress(), ...s.progress, asked: s.asked }); let npc = null, turn = 0, near = true, place = null; const spoken = body.op === 'open' || body.op === 'ask' || body.op === 'choose';
    if (body.op === 'solve') {
      s.tries = s.tries.filter(t => now() - t < 60_000); if (s.tries.length >= TRIES) return reject('story_busy'); s.tries.push(now());
    }
    if (spoken) {
      turn = s.turns.get(String(body.spot ?? body.cast)) ?? 0; const shared = body.op === 'open' && whoIs(story, body, 0) !== whoIs(story, body, 1);
      if (shared && !s.progress) try { await loaded(id, s, story); } catch (e) { warn('npc story: 讀不到進度', e?.name); return reject('story_busy'); } // 好幾位共用時，要看進度才知道誰有新線索
      npc = whoIs(story, body, turn, shared ? whole() : null, { choose: canChoose });
      if (!npc) return reject(body.op === 'choose' ? 'story_locked' : 'story_npc_unknown');
      const row = story.bind.rows[npc]; if (open && !(open.has(row?.['地圖']) && row['狀態'] === '到得了')) return reject(body.op === 'choose' ? 'story_locked' : 'story_off'); // 選擇：不說出有這個編號
      place = await where(account); near = isNear(story, npc, place, roam(place?.map)); if (!near && body.op !== 'choose') return reject('story_far');
    }
    if (body.op === 'look' || body.op === 'guide' || body.op === 'restart') {
      place = await where(account); if (body.op === 'look' && !open?.has(place?.map)) { s.shown = null; return reject(place?.map ? 'story_off' : 'story_busy'); }
    }
    let result; const films = Boolean(latest.films);
    try {
      if (!s.progress) await loaded(id, s, story);
      if (body.op === 'look') { s.shown = null; const people = new Map(peopleOn(story, place.map).flatMap(n => n.keys.map(k => [k, story.npcs[n.id].name ?? '']))); return { status: 'CONFIRMED', people: [...people.keys()], names: [...people.values()], ...marks(account, s, story, place.map, open) }; }
      const point = how => guide(story, { ...emptyProgress(), ...s.progress, asked: s.asked }, how, { here: place?.map, isOpen: who => !open || open.has(story.bind.rows[who]?.['地圖']), solve: ops.includes('solve'), choose: canChoose });
      if (body.op === 'guide') return { status: 'CONFIRMED', guide: hint(account, s, story, body, place, point(body)) };
      result = body.op === 'seen' || body.op === 'film' ? filmStep(latest, whole(), body, s.offers)
        : step(story, whole(), body.op === 'open' ? { op: 'open', npc } : body, now(), 0, { choose: canChoose, extras: films && body.op === 'book' ? bookExtras(story, whole(), (who, line) => voice(account, who, line), face) : null });
      if (body.op === 'book' && !result.error && ['soon', 'closed'].includes(point({}).say)) result.push.book.soon = true; // 主線接下來要的還沒開放：手札寫「後續準備中」
    } catch (e) { warn('npc story: 讀不到進度', e?.name); return reject('story_busy'); } // 什麼都沒改，等一下再試
    if (result.error) return reject(result.error, result.push);
    if (!near) return reject('story_far'); // 選擇要先確定做得了才說太遠，不然等於說出有這個選擇
    const { asked: seen, ...progress } = result.save && films ? withCovers(latest, result.progress) : result.progress;
    if (!canChoose && result.push) { delete result.push.choice; delete result.push.ending; progress.endings = s.progress.endings; } // 選擇和結局還沒開：不說、也不記
    const film = films ? result.film ?? filmFor(latest, whole(), { ...progress, asked: seen }, body.op, result.push?.book) : null; // 要在記憶體換成新進度之前比
    if (result.save) {
      try { await within(timeoutMs, result.again ? store.restart(id, progress) : store.saveProgress(id, progress)); if (progress.rev !== undefined) progress.rev++; } catch (e) {
        s.progress = null; warn('npc story: 進度寫入結果未定', e?.name); return { status: 'UNKNOWN' }; // 不知道寫進去沒有：記憶體丟掉，下次照資料庫的
      }
    }
    s.progress = progress; s.asked = seen;
    if (film) { s.offers.delete(film.id); s.offers.set(film.id, film.files); if (s.offers.size > OFFERS) s.offers.delete(s.offers.keys().next().value); }
    if (result.asked) noteAsked(id, result.asked, progress.run, seen[result.asked]);
    const map = place?.map ?? s.shown?.map; if (result.again) s.talk = s.shown = null; // 記號整份重送
    if (body.op === 'open') {
      s.talk = { npc, text: story };
      const key = body.spot ?? body.cast; if (key !== undefined) { s.turns.delete(String(key)); s.turns.set(String(key), turn + 1); if (s.turns.size > SPOTS) s.turns.delete(s.turns.keys().next().value); }
    }
    const { push } = result, clip = npc && push.line && voice(account, npc, push.line.text); if (clip) Object.assign(push.line, clip);
    return { status: 'CONFIRMED', ...push, ...(film && { film: film.view }), ...((result.asked || result.save || (npc && s.shown?.map !== place?.map)) && marks(account, s, latest, map, open)) };
  }

  const fail = (status, error) => ({ status, body: { error } });
  function handle(account, body) {
    if (!account?.characterId) return fail(401, 'login_required');
    if (!text(account) || !allowed(account)) return fail(503, 'story_off');
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail(422, 'story_op');
    if (Buffer.byteLength(JSON.stringify(body)) > BODY_MAX) return fail(413, 'story_too_large');
    const { commandId, op } = body; if (typeof commandId !== 'string' || !UUID.test(commandId)) return fail(422, 'invalid_command_id');
    if (typeof op !== 'string' || !Object.hasOwn(SHAPE, op) || !ops.includes(op) || Object.keys(body).some(k => k !== 'commandId' && k !== 'op' && !FIELDS[op].includes(k)) || !SHAPE[op](body) || ((op === 'seen' || op === 'film') && !text(account).films)) return fail(422, 'story_op');
    const s = session(account.characterId), accepted = { status: 202, body: { commandId, status: 'ACCEPTED' } }, key = commandId.toLowerCase();
    const before = s.results.get(key); // 重送：做完的再推一次同樣的結果，還在做的等它推
    if (before) { if (before !== 'waiting') send(account, before); return accepted; }
    if (s.waiting >= WAITING) return fail(429, 'story_busy');
    s.results.set(key, 'waiting'); if (s.results.size > REMEMBER) s.results.delete(s.results.keys().next().value);
    s.waiting++; s.account = account;
    s.tail = s.tail.then(() => outsideRequest(async () => { // 同一個角色一次只做一個
      let out; try { out = await run(account, s, body); } catch (e) { warn('npc story failed', e?.name); out = { status: 'UNKNOWN' }; }
      const result = { commandId, op, ...out }, { marks: _, ...again } = result; if (s.results.has(key)) s.results.set(key, again); // 重送不帶記號：那時候的可能已經舊了
      s.waiting--; if (s.gone && !s.waiting) sessions.delete(account.characterId);
      try { send(account, result); } catch (e) { warn('npc story push failed', e?.name); }
    }));
    return accepted;
  }
  // 這個角色現在能不能拿這個媒體檔：看過的、正輪到他看的、剛剛送給他的。只看不寫；進度不在記憶體才讀一次。讀不到也說不能
  async function mayMedia(account, name) {
    const id = account?.characterId, t = id && text(account); if (!t || !allowed(account)) return false;
    if ([...sessions.get(id)?.offers.values() ?? []].some(files => files.includes(name))) return true;
    if (!t.films?.files.has(name)) return false;
    const s = session(id); try { if (!s.progress) await loaded(id, s, t); } catch (e) { warn('npc story: 讀不到進度', e?.name); return false; }
    return s.progress !== null && mayLoad(t, { ...emptyProgress(), ...s.progress, asked: s.asked }, name);
  }
  // 登出：做完手上的就丟掉
  function forget(characterId) { const s = sessions.get(characterId); if (!s) return; if (s.waiting) s.gone = true; else sessions.delete(characterId); }
  // 重讀設定之後：正在看的地圖被關掉的人，告訴他的畫面收起來；其他人下一次整份重送
  function recheck() {
    for (const s of sessions.values()) {
      if (!s.shown) continue; const { map } = s.shown; s.shown = null;
      if (text(s.account) && allowed(s.account) && (!maps || maps(s.account)?.has(map))) continue;
      try { send(s.account, { status: 'PUSHED', off: true }); } catch (e) { warn('npc story push failed', e?.name); }
    }
  }
  // 彩虹橋那一頭問的：玩家說「我要飛」，要飛去哪由這裡決定。三步走完、還是同一位才有；其他都是 null
  async function goTarget(account, kind = 'main') {
    const id = account?.characterId, story = id && text(account), s = sessions.get(id); if (!story || !allowed(account) || !s?.progress || s.hint?.step !== 3 || s.hint.kind !== kind) return null;
    const n = nextStop(account, s, story, kind, await where(account)); return n && n.npc === s.hint.npc && (!n.here || sameMap()) ? { map: n.map, x: n.x, y: n.y, here: n.here } : null;
  }
  return { handle, forget, recheck, mayMedia, goTarget, stats: () => ({ sessions: sessions.size, asked: asked.stats() }) };
}

// 測試用的記憶體存取。next({ fail: true }) 讓下一次寫入失敗；next({ slow: 承諾 }) 讓下一次寫入等到那個承諾
export function createMemoryStore() {
  const progress = new Map(), rows = new Map(), counts = { loadProgress: 0, loadAsked: 0, saveProgress: 0, saveAsked: 0 }; let plan = {};
  const write = async (name, done) => { counts[name]++; const { fail, slow } = plan; plan = {}; await slow; if (fail) throw new Error('write failed'); done(); };
  return {
    counts, progress, rows, next: p => { plan = p; },
    async load(id) { return { progress: await this.loadProgress(id), asked: await this.loadAsked(id) }; },
    loadProgress: async id => { counts.loadProgress++; return structuredClone(progress.get(id) ?? null); },
    loadAsked: async id => { counts.loadAsked++; return [...rows.entries()].filter(([k]) => k.startsWith(`${id}:`)).map(([k, asked]) => ({ town: k.split(':')[1], npc: Number(k.split(':')[2]), asked })); },
    saveProgress: (id, p) => write('saveProgress', () => progress.set(id, structuredClone(p))),
    restart: (id, p) => write('saveProgress', () => { progress.set(id, structuredClone(p)); for (const k of rows.keys()) if (k.startsWith(`${id}:`)) rows.set(k, 0); }),
    saveAsked: list => write('saveAsked', () => { for (const r of list) if ((progress.get(r.id)?.run ?? 1) === r.run) rows.set(`${r.id}:${r.town}:${r.npc}`, r.asked); }),
  };
}
