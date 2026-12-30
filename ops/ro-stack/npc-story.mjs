// G8L-211 NPC 劇情接線：開關、資料庫、給網頁的能力欄位。對話規則在 story-engine.mjs，受理和排隊在 story-service.mjs，文本在 story-text.mjs。
// 預設關。私有檔 <runtime>/npc-story/config.json（不進 repo）：
//   { "enabled": true, "towns": ["prontera"], "testers": [帳號編號], "testTowns": ["geffen"], "indoor": false }
//   再加 "chapters": [1], "side": false ＝全部的人只開這幾章、不開支線；要多開一章就加進去再重讀。沒寫 chapters＝全開。testers 一律看得到全部的章
//   "sameMap": true ＝手札的蝴蝶翅膀在同一張地圖也飛（遊戲伺服器要先認得 storyGo；沒開就只說人在這張地圖上）
//   towns＝全部的人都看得到的城；testTowns＝只有 testers 看得到的城；indoor＝連那座城的室內一起開。文本寫「草稿」的城，永遠只有 testers 看得到。
// 開機和 config-reload 各讀一次，不定時重讀。關著就不讀文本、不碰資料庫、網頁也沒有這一欄。
// 退回舊版文本：enabled 改 false → 重讀設定 → current.json 改回舊版 → enabled 改 true → 重讀設定（直接改會因為「上一版的編號不見了」被擋）。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { castAt, whereIs } from './dashboard/odin-town-plan.mjs';
import { mapsOf, openPart } from './story-engine.mjs';
import { loadFilms, mediaName } from './story-films.mjs';
import { createStory } from './story-service.mjs';
import { createStoryText } from './story-text.mjs';

const OPS = ['look', 'open', 'ask', 'bye', 'book', 'guide', 'solve', 'choose', 'restart', 'seen', 'film']; // seen、film 只有載到過場時才收
const NONE = new Set(), OFF = Object.freeze({ enabled: false, towns: [], testTowns: [], testers: NONE, indoor: false, chapters: null, side: true, sameMap: false });

// 同時最多幾句，其他的排著：伺服器重開後大家一起回來，不能把整個網站的連線佔滿
function lane(most) {
  let running = 0; const waiting = [];
  return async work => {
    if (running >= most) await new Promise(go => { waiting.push(go); }); else running++;
    try { return await work(); } finally { const go = waiting.shift(); if (go) go(); else running--; }
  };
}

// 兩張表（sql/019-npc-story.sql）。值都是我們自己產生的數字和編號；sql 沒有參數化，所以文字一律再跳脫一次
export function createStoryStore(query, most = 4) {
  const turn = lane(most), sql = (...args) => turn(() => query(...args));
  const quote = v => `'${JSON.stringify(v).replaceAll('\\', '\\\\').replaceAll("'", "''")}'`, id = v => { if (!Number.isSafeInteger(v) || v < 0) throw new TypeError('story id'); return v; };
  return {
    ready: () => sql('SELECT p.rev,a.asked FROM web_story_progress p JOIN web_story_asked a ON a.char_id=p.char_id WHERE p.char_id=0;'),
    async load(who) { // 一次來回：進度一列（P）和問過的每一位（A）。CAST：不然 mysql2 會把 JSON 欄位先拆成物件，轉回文字就壞了
      const out = await sql(`SELECT 'P',run,rev,CAST(clues AS CHAR),CAST(choices AS CHAR),CAST(endings AS CHAR),CAST(seen AS CHAR) FROM web_story_progress WHERE char_id=${id(who)};SELECT 'A',town,npc,asked FROM web_story_asked WHERE char_id=${id(who)};`);
      let progress = { rev: 0 }; const asked = [];
      for (const row of out.split('\n').filter(Boolean)) {
        const [kind, a, b, c, d, e, f = '[]'] = row.split('\t');
        if (kind === 'P') progress = { run: Number(a), rev: Number(b), clues: JSON.parse(c), choices: JSON.parse(d), endings: JSON.parse(e), seen: JSON.parse(f) }; else asked.push({ town: a, npc: Number(b), asked: Number(c) });
      }
      return { progress, asked };
    },
    // 只有版次還是讀到的那一版才寫；別的寫入先到了就丟錯，讓人重讀
    async saveProgress(who, { run, clues, choices, endings, seen = [], rev }) {
      const row = [id(run), quote(clues), quote(choices), quote(endings), id(rev + 1)], films = seen.length ? quote(seen) : null; // 看過的過場只會變多，一支都沒看過就不用寫
      const out = await sql(rev === 0
        ? `INSERT IGNORE INTO web_story_progress (char_id,run,clues,choices,endings,rev${films ? ',seen' : ''}) VALUES (${id(who)},${row.join(',')}${films ? `,${films}` : ''});SELECT ROW_COUNT();`
        : `UPDATE web_story_progress SET run=${row[0]},clues=${row[1]},choices=${row[2]},endings=${row[3]},rev=${row[4]}${films ? `,seen=${films}` : ''} WHERE char_id=${id(who)} AND rev=${id(rev)};SELECT ROW_COUNT();`, 'player_required', `story:${who}`);
      if (out.trim() !== '1') throw Object.assign(new Error('STORY_REV'), { name: 'STORY_REV' });
    },
    // 從頭再走一次：一句改兩張表，加一輪、清抉擇、清「問過」一起成功或一起失敗。線索和結局不動
    async restart(who, { run, rev }) {
      const out = await sql(`UPDATE web_story_progress p LEFT JOIN web_story_asked a ON a.char_id=p.char_id SET p.run=${id(run)},p.choices='{}',p.rev=${id(rev + 1)},a.asked=0 WHERE p.char_id=${id(who)} AND p.rev=${id(rev)};SELECT ROW_COUNT();`, 'player_required', `story:${who}`);
      if (!(Number(out) >= 1)) throw Object.assign(new Error('STORY_REV'), { name: 'STORY_REV' }); // 列數＝進度 1 列＋清掉的「問過」
    },
    // 只寫得進同一輪的（還沒有進度那一列＝第 1 輪）：重來之後才到的「問過」不會又寫回去。LOCK：看完第幾輪到寫完之間，重來要等
    saveAsked: rows => sql(`INSERT INTO web_story_asked (char_id,town,npc,asked) SELECT v.char_id,v.town,v.npc,v.asked FROM (${rows.map((r, i) => { if (!/^[A-Z]{3}$/.test(r.town)) throw new TypeError('story town'); const as = name => (i ? '' : ` AS ${name}`); return `SELECT ${id(r.id)}${as('char_id')},'${r.town}'${as('town')},${id(r.npc)}${as('npc')},${id(r.asked)}${as('asked')},${id(r.run)}${as('run')}`; }).join(' UNION ALL ')}) v LEFT JOIN web_story_progress p ON p.char_id=v.char_id WHERE COALESCE(p.run,1)=v.run LOCK IN SHARE MODE ON DUPLICATE KEY UPDATE asked=web_story_asked.asked|VALUES(asked);`, 'player_required', 'story:asked'),
  };
}

// 會走動的居民：和玩家畫面同一份城鎮劇本（odin-town-plan.mjs），算落地那一刻的位置。who：寫法 → 第幾位（-1＝不會走）；at：他在哪、接下來往哪走，在屋裡就是他要出來的門口；seen：全部看得到的人（出門旅行的也算在，寧可多避）
const LAND = 1500, STEP = 1000, INSIDE = 45 * 60_000; // 受理到落地約 1～2 秒；看多遠當方向；最多往後找多久
export const walkers = (town, ms) => ({ who: key => castAt(town, key),
  at(p) { const at = whereIs(town, p, ms, { stay: true, wait: INSIDE }), then = at && !at.wait ? whereIs(town, p, ms + STEP, { stay: true }) : null; return at && { ...at, ...(then && Math.hypot(then.x - at.x, then.y - at.y) > 0.3 && { next: [then.x, then.y] }) }; },
  seen: () => new Map(town.data.cast.map((_, p) => [p, whereIs(town, p, ms, { stay: true })]).filter(([, at]) => at).map(([p, at]) => [p, [at.x, at.y]])) });

// where(帳號) → { map, x, y }（記憶體，0 SQL）；send(帳號, 內容)；voice(帳號, npc_id, 台詞) → { audioUrl, captionStarts }
export async function createNpcStory({ dir, sql, where, send, voice = () => undefined, face, now, warn = console.warn, timeoutMs, passable, towns }) {
  let config = OFF, text = null, part = null, // part：全部的人看得到的那一份（只開幾章）
    everyone = NONE, testers = NONE; const store = createStoryStore(sql), current = () => text?.current() ?? null;
  const maps = account => (config.testers.has(Number(account?.accountId)) ? testers : everyone);
  const story = createStory({ text: account => (current() && (config.testers.has(Number(account?.accountId)) ? current() : part)), store, where, send, warn, maps, ops: OPS, allowed: account => maps(account).size > 0,
    voice: (account, npc, line) => voice(account, current()?.bind.rows[npc]?.npc_id ?? npc, line), ...(face && { face }), ...(now && { now }), ...(timeoutMs && { timeoutMs }), ...(passable && { passable }), ...(towns && { roam: map => { const town = towns(map); return town && walkers(town, (now ?? Date.now)() + LAND); } }), sameMap: () => config.sameMap });

  async function readConfig() {
    let c;
    try { c = JSON.parse((await readFile(join(dir, 'config.json'), 'utf8')).replace(/^\uFEFF/, '')); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') warn('npc story: 設定讀不到，先關著', e.code ?? e.name); return OFF; }
    const names = v => (Array.isArray(v) ? v.filter(t => typeof t === 'string') : []);
    return c?.enabled === true ? { enabled: true, towns: names(c.towns), testTowns: names(c.testTowns), testers: new Set((Array.isArray(c.testers) ? c.testers : []).filter(Number.isSafeInteger)), indoor: c.indoor === true,
      chapters: c.chapters === undefined ? null : Array.isArray(c.chapters) ? c.chapters.filter(Number.isInteger) : [], side: c.chapters === undefined ? c.side !== false : c.side === true, sameMap: c.sameMap === true } : OFF; // 寫錯了當沒開，不當全開
  }
  async function swap() {
    const next = await readConfig(); let report = { ok: true, enabled: false };
    if (next.enabled) {
      try { await store.ready(); } catch (e) { warn('npc story: 資料表還沒建好（sql/019-npc-story.sql），先關著', e?.code ?? e?.name); report = { ok: false, enabled: false, errors: ['web_story_progress／web_story_asked：讀不到'] }; }
      if (report.ok) { if (text) report = await text.reload(); else { text = await createStoryText({ dir, warn, films: loadFilms }); report = { ok: current() !== null, enabled: current() !== null, ...(current() && { version: current().version }) }; } }
    }
    config = report.enabled ? next : OFF; if (!report.enabled) text = null; // 關掉就把文本也放掉
    const t = current(); part = t && openPart(t, { chapters: config.chapters ?? Object.keys(t.chapters).map(Number), side: config.side }); if (part?.lacks?.length) warn(`npc story: 這幾章開了但解不開，前面的章也要開：${part.lacks.join('、')}`);
    const open = towns => new Set((t ? towns.filter(town => t.towns[town]) : []).flatMap(town => (config.indoor ? mapsOf(t, town) : [town])));
    everyone = open(config.towns.filter(town => t?.towns[town]?.status !== '草稿')); testers = open([...config.towns, ...config.testTowns]);
    story.recheck();
    return { ...report, maps: everyone.size, testMaps: testers.size, ...(part && config.chapters && { chapters: Object.keys(part.chapters).map(Number), side: config.side }) };
  }
  let tail = Promise.resolve(); const reload = () => (tail = tail.then(swap, swap));
  await reload();
  return {
    // GET /api/story/media/<檔名>：可以給就回檔案的位置，其他一律 null（不說是沒有這個檔，還是不能看）
    media: async (account, name) => (mediaName(name) && account && await story.mayMedia({ accountId: Number(account.accountId), characterId: Number(account.characterId) }, name) ? join(dir, 'media', name) : null),
    reload, forget: story.forget, stats: story.stats,
    handle: (account, body) => story.handle(account && { accountId: Number(account.accountId), characterId: Number(account.characterId) }, body),
    // 蝴蝶翅膀的落點：彩虹橋受理時問的，伺服器自己算（towns／chapters／side 都照設定）
    goTarget: (account, kind) => story.goTarget(account && { accountId: Number(account.accountId), characterId: Number(account.characterId) }, kind),
    capability: account => { const open = maps(account); return open.size ? { story: { towns: [...open], solve: true, choose: true, ...(current().films && { films: true }) } } : {}; }, // 沒開的帳號完全沒有這一欄
    // 這個聊天編號（會走動的角色編號，或「地圖:外觀:x,y」後面可能再接「:代號」）是不是開放中的劇情人物：是的話先不給自由聊天（防劇透還沒做）
    owns: (account, id) => {
      const open = maps(account), t = current() && (config.testers.has(Number(account?.accountId)) ? current() : part); if (!t || !open.size) return false;
      const ids = String(id).includes(':') ? t.bind.at(String(id).split(':').slice(0, 3).join(':')) : t.bind.body(id);
      return ids.some(who => t.npcs[who] && t.bind.rows[who]['狀態'] === '到得了' && open.has(t.bind.rows[who]['地圖']));
    },
  };
}
