// G8L-211 NPC 劇情文本：讀、檢查、換版、編號對照。純伺服器程式，還沒接到 dashboard（接線由中控做）。
// 文本不在這個 repo：正式的放 <runtime>/npc-story/<版本>/，<runtime>/npc-story/current.json 寫 {"v":1,"version":"<版本>"}。沒有這個檔＝功能關著。
// 檢查的訊息只寫編號和原因，不寫台詞或線索內容，因為會進記錄檔。
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const live = v => v?.retired !== true;
const dict = () => Object.create(null);
const refOf = (ref, npc) => (ref.includes('.') ? ref : `${npc}.${ref}`);

// ---- 共用判斷（story-engine 也用這一份）----
// 進度：{ run, clues: [[編號, 取得時間, 第幾輪], …], choices: {"K1":"a"}, endings: […], asked: {"TST-001": 32 位元整數} }
export const hasClue = (progress, id) => progress.clues.some(c => c[0] === id && c[2] === progress.run);
export const wasAsked = (progress, npc, ask) => ((progress.asked[npc] ?? 0) >>> (Number(ask.slice(1)) - 1) & 1) === 1;

// 支線的選擇（B1）：跟關鍵選擇（K1）一樣記，只是數「選了幾個 a」和判斷結局時不算
export const isAside = id => id.startsWith('B');

// facts 四個查詢：clue(編號)、asked("TST-001.q2")、choice("K1") → 選了什麼、chosen("a") → 幾個選 a。不認得的條件一律不符合
function holds(when, npc, facts) {
  return Object.entries(when ?? {}).every(([kind, want]) => {
    if (kind === 'has') return want.every(facts.clue);
    if (kind === 'asked') return want.every(ref => facts.asked(refOf(ref, npc)));
    if (kind === 'choice') return Object.entries(want).every(([id, options]) => options.includes(facts.choice(id)));
    if (kind === 'chosen') return Object.entries(want).every(([side, least]) => facts.chosen(side) >= least);
    return false;
  });
}
export function meets(when, progress, npc) {
  return holds(when, npc, {
    clue: id => hasClue(progress, id),
    asked: ref => { const [who, ask] = ref.split('.'); return wasAsked(progress, who, ask); },
    choice: id => (Object.hasOwn(progress.choices, id) ? progress.choices[id] : undefined),
    chosen: side => Object.entries(progress.choices).filter(([id, v]) => v === side && !isAside(id)).length,
  });
}
// 由上往下第一個符合的；不寫 when 的一定符合
export const endingOf = (endings, progress) => endings.find(e => live(e) && meets(e.when, progress)) ?? null;

// ---- 讀 ----
// 佔用主程式超過 4 毫秒就讓別的工作先做
function breather(ms = 4) {
  let since = performance.now();
  return { due: () => performance.now() - since > ms, rest: async () => { await new Promise(next => { setImmediate(next); }); since = performance.now(); } };
}
function freeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const v of Object.values(value)) freeze(v);
  return Object.freeze(value);
}
export function* csvRows(source) {
  let row = [], cell = '', quoted = false;
  for (let i = source.charCodeAt(0) === 0xfeff ? 1 : 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) { if (c !== '"') cell += c; else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); yield row; row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); yield row; }
}

const BIND_COLUMNS = ['劇情編號', 'npc_id', '名字', '地圖', '狀態', '點擊位置'], SPOT = /^([^:\s]+):([^:\s]+):(\d+,\d+)$/;
async function readBind(source, report, air) {
  const rows = dict(), casts = dict(), spots = dict(), order = dict(); let head = null, n = 0;
  for (const cells of csvRows(source)) {
    if (air.due()) await air.rest();
    if (!head) {
      head = cells.map(c => c.trim());
      for (const c of BIND_COLUMNS) if (!head.includes(c)) report.error('npc-bind.csv', `少了「${c}」這一欄`);
      continue;
    }
    const row = Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()])), id = row['劇情編號'];
    if (!id) continue;
    if (rows[id]) { report.error(id, '在 npc-bind.csv 重複'); continue; }
    rows[id] = Object.freeze(row); order[id] = n++;
    if (row.npc_id && row.npc_id !== id) { // 會走動的人
      if (casts[row.npc_id]) report.warn(id, `npc_id 和 ${casts[row.npc_id]} 一樣，只認前面那一位`); else casts[row.npc_id] = id;
    }
    for (const spot of (row['點擊位置'] ?? '').split(';').map(s => s.trim()).filter(Boolean)) {
      if (!SPOT.test(spot)) report.warn(id, '點擊位置格式不對，這一格點不到'); else if (!(spots[spot] ??= []).includes(id)) spots[spot].push(id);
    }
  }
  // 會走動的人出門後，他原本站的那一格就沒人了：綁在那一格的另一位改由他開口，和同一格好幾位一樣輪流
  const bodies = dict(); for (const c in casts) bodies[c] = [casts[c]];
  for (const spot in spots) { const [, map, cls] = SPOT.exec(spot); if (casts[cls] && rows[casts[cls]]['地圖'] === map) for (const id of spots[spot]) if (!bodies[cls].includes(id)) bodies[cls].push(id); }
  return Object.freeze({
    rows: Object.freeze(rows),
    cast: npcId => casts[String(npcId)] ?? null,
    body: npcId => bodies[String(npcId)] ?? [], // 這個會走動的角色替誰開口，本人排第一
    walks: Object.freeze(Object.fromEntries(Object.entries(bodies).flatMap(([c, ids]) => ids.map(id => [id, c])))), // 劇情編號 → 他跟著哪個會走動的角色
    // 同一格有好幾位就全部回，照對照表的順序；輪流開由呼叫的人決定
    at: spot => {
      const m = SPOT.exec(String(spot)); if (!m) return [];
      return [...new Set([...(spots[m[0]] ?? []), ...(spots[`${m[1]}:?:${m[3]}`] ?? [])])].sort((a, b) => order[a] - order[b]);
    },
  });
}

// ---- 檢查 ----
const FORM = { npc: /^[A-Z]{3}-\d{3}$/, ask: /^q[1-9]\d*$/, open: /^o[1-9]\d*$/, variant: /^v[1-9]\d*$/, clue: /^C\d{3}$/, puzzle: /^P\d{2}$/, choice: /^[KB][1-9]\d*$/, option: /^[a-z]$/, ending: /^E[1-9]\d*$/ };
const FIELDS = Object.fromEntries(Object.entries({
  chapters: 'v chapters daysLeft preface prefaceBy prefaceClue firstLetter wing wingHasty', wing: 'text audio starts', clues: 'v clues puzzles', choices: 'v choices endings', town: 'v town name status npcs', chapter: 'chapter name puzzle retired',
  clue: 'id name chapter page hint terms retired', puzzle: 'id chapter question needs ordered gives text retired',
  choice: 'id npc when text options side mood retired', option: 'id label text gives mood retired', ending: 'id name text when retired',
  npc: 'id name kind open opens asks chat mood retired', ask: 'id ask text after when gives ends variants mood retired', open: 'id when text mood retired', variant: 'id when text mood retired',
  chat: 'persona style start unlock locked unknown', unlock: 'id when text',
}).map(([k, v]) => [k, new Set(v.split(' '))]));
const MOODS = ['calm', 'happy', 'surprise', 'shy', 'angry', 'sad', 'sleepy', 'effort', 'yield'];
const LINE = 90, ASK = 30, ASIDE = 160, PREFACE = 160, MOST_ENDING_SETS = 3e6, MOST_ROUTES = 20_000;
const blank = s => typeof s !== 'string' || !s.trim();

async function checkStory({ chapters, clues, choices, bind, towns, prev, report, air }) {
  const { error, warn } = report, allFinal = towns.length > 0 && towns.every(t => t.data.status === '定稿');
  const soft = final => (final ? error : warn), star = soft(allFinal); // ◇ 看那一座城；☆ 看全部的城
  let shaped = true; // 樣子壞了就不往下推「走不走得到」
  const bent = (id, why) => { shaped = false; error(id, why); };
  const fields = (id, kind, o) => { for (const k of Object.keys(o)) if (!FIELDS[kind].has(k)) warn(id, `不認得的欄位 ${k}`); if (o.mood !== undefined && !MOODS.includes(o.mood)) warn(id, '不認得的 mood'); };
  const list = (id, o, key, type = 'object') => {
    if (o[key] === undefined) return [];
    const good = Array.isArray(o[key]) ? o[key].filter(v => (type === 'object' ? isObject(v) : typeof v === type)) : [];
    if (good.length !== o[key]?.length || !Array.isArray(o[key])) bent(id, `${key} 要是清單，而且每一項的樣子要對`);
    return good;
  };
  // 同一組編號：格式、重複。at＝訊息要不要加上前面的編號
  const index = (rows, kind, at = '', into = dict()) => {
    for (const row of rows) {
      const id = `${at}${row.id}`;
      if (typeof row.id !== 'string' || !FORM[kind].test(row.id)) { bent(id, '編號格式不對'); continue; }
      if (into[row.id]) error(id, '編號重複'); else into[row.id] = row;
      fields(id, kind, row);
    }
    return into;
  };
  const words = (id, s, most, tell, what = '台詞') => {
    if (s !== undefined && typeof s !== 'string') return bent(id, `${what}要是文字`);
    if (blank(s)) tell(id, `${what}空白`);
    if (!s) return;
    if ([...s].length > most) tell(id, `${what}超過 ${most} 字`);
    if (/[\r\n]/.test(s)) error(id, `${what}有換行`);
    if (/[<>]/.test(s)) error(id, `${what}有角括號`);
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s.replace(/[\r\n]/g, ''))) error(id, `${what}有控制字元`);
    if (s !== s.trim()) error(id, `${what}頭尾有空白`);
    if (s !== s.normalize('NFC')) error(id, `${what}不是 NFC`);
    if (/[A-Za-z]{4,}/.test(s)) tell(id, `${what}有連續四個以上英文字母`);
  };

  fields('chapters.json', 'chapters', chapters); fields('clues.json', 'clues', clues); fields('choices.json', 'choices', choices);
  const text = { npcs: dict(), clues: index(list('clues.json', clues, 'clues'), 'clue'), puzzles: index(list('clues.json', clues, 'puzzles'), 'puzzle'), choices: index(list('choices.json', choices, 'choices'), 'choice'), endings: index(list('choices.json', choices, 'endings'), 'ending'), endingList: list('choices.json', choices, 'endings'), chapters: dict(), towns: dict(), townOf: dict() };
  const final = dict(), asksOf = dict();
  for (const { map, data } of towns) {
    const where = `towns/${map}`; fields(where, 'town', data);
    if (!['草稿', '定稿'].includes(data.status)) error(where, 'status 只能是「草稿」或「定稿」');
    text.towns[map] = { name: data.name ?? '', status: data.status };
    const npcs = list(where, data, 'npcs');
    for (const npc of npcs) {
      if (air.due()) await air.rest();
      index([npc], 'npc', '', text.npcs);
      if (text.npcs[npc.id] !== npc) continue; // 編號不對或重複，上面報過了
      final[npc.id] = data.status === '定稿'; text.townOf[npc.id] = map; asksOf[npc.id] = index(list(npc.id, npc, 'asks'), 'ask', `${npc.id}.`);
    }
  }

  // ---- 條件 ----
  const active = o => Object.values(o).filter(live), options = o => (Array.isArray(o.options) ? o.options.filter(v => isObject(v) && live(v)) : []);
  const sides = dict(); for (const c of active(text.choices)) if (!isAside(c.id)) for (const side of new Set(options(c).map(o => o.id))) sides[side] = (sides[side] ?? 0) + 1;
  const condition = (id, when, npc) => {
    if (when === undefined) return;
    if (!isObject(when)) return bent(id, 'when 要是物件');
    for (const [kind, want] of Object.entries(when)) {
      if (kind === 'has' || (kind === 'asked' && npc)) {
        for (const ref of list(id, when, kind, 'string')) {
          if (kind === 'has') { if (!text.clues[ref]) error(id, `條件指到不存在的線索 ${ref}`); continue; }
          const [who, ask] = refOf(ref, npc).split('.');
          if (!asksOf[who]?.[ask]) error(id, `條件指到不存在的選項 ${ref}`);
        }
      } else if (kind === 'asked') bent(id, 'asked 不能用在結局');
      else if (kind === 'choice' && isObject(want)) {
        for (const [k, picks] of Object.entries(want)) {
          if (!Array.isArray(picks) || !picks.length) bent(id, `條件 ${k} 要列出至少一個選項`);
          else if (!text.choices[k]) error(id, `條件指到不存在的關鍵選擇 ${k}`);
          else if (!npc && isAside(k)) error(id, `結局不能看支線的選擇 ${k}`);
          else for (const p of picks) if (!(text.choices[k].options ?? []).some?.(o => o?.id === p)) error(id, `條件指到不存在的選項 ${k}.${p}`);
        }
      } else if (kind === 'chosen' && isObject(want)) {
        if (npc) bent(id, 'chosen 只能用在結局');
        else for (const [side, n] of Object.entries(want)) if (!Number.isInteger(n) || n < 1 || n > (sides[side] ?? 0)) error(id, `chosen 的 ${side} 要是 1 到 ${sides[side] ?? 0}`);
      } else bent(id, `不認得的條件 ${kind}`);
    }
  };
  const gives = (id, o) => { const all = list(id, o, 'gives', 'string'); for (const c of all) if (!text.clues[c]) error(id, `給了不存在的線索 ${c}`); return all; };

  // ---- 人和選項 ----
  const terms = new Map(), sizes = new Set();
  for (const c of Object.values(text.clues)) for (const t of list(c.id, c, 'terms', 'string')) { const n = t.normalize('NFC'); if (n.trim()) { terms.set(n, c.id); sizes.add(n.length); } else warn(c.id, 'terms 有空白的一項'); }
  const spoils = s => { for (const n of sizes) for (let i = 0; i + n <= s.length; i++) { const hit = terms.get(s.slice(i, i + n)); if (hit) return hit; } return null; };
  const nothing = { run: 1, clues: [], choices: {}, endings: [], asked: {} };
  for (const id in text.npcs) {
    if (air.due()) await air.rest();
    const npc = text.npcs[id], tell = soft(final[id]), asks = asksOf[id], row = bind.rows[id];
    if (npc.kind !== undefined && npc.kind !== 'thing' && npc.kind !== 'animal') error(id, 'kind 只能不寫、thing 或 animal');
    const chat = npc.chat ?? {}; // 停用的人也查：這幾欄會一直送給 AI
    if (!isObject(chat)) bent(id, 'chat 要是物件');
    else {
      fields(`${id}.chat`, 'chat', chat);
      for (const k of ['persona', 'style', 'start', 'locked', 'unknown']) { const hit = typeof chat[k] === 'string' && spoils(chat[k].normalize('NFC')); if (hit) error(`${id}.${k}`, `洩漏線索 ${hit} 的字眼`); }
      for (const u of list(`${id}.chat`, chat, 'unlock')) { fields(`${id}.${u.id}`, 'unlock', u); condition(`${id}.${u.id}`, u.when, id); }
    }
    if (!live(npc)) continue;
    if (!row) error(id, 'npc-bind.csv 裡沒有這一位'); else if (row['名字'] !== npc.name) tell(id, '名字和 npc-bind.csv 不同');
    if (npc.chat) for (const k of ['locked', 'unknown']) words(`${id}.${k}`, chat[k], LINE, tell);
    words(`${id}.open`, npc.open, LINE, tell);
    for (const o of Object.values(index(list(id, npc, 'opens'), 'open', `${id}.`))) { condition(`${id}.${o.id}`, o.when, id); if (live(o)) words(`${id}.${o.id}`, o.text, LINE, tell); }
    for (const q in asks) {
      const ask = asks[q], at = `${id}.${q}`;
      if (Number(q.slice(1)) > 32) error(at, '選項超過 q32');
      condition(at, ask.when, id); gives(at, ask);
      if (ask.ends !== undefined && ask.ends !== true) error(at, 'ends 只能是 true');
      const variants = Object.values(index(list(at, ask, 'variants'), 'variant', `${at}.`));
      for (const v of variants) condition(`${at}.${v.id}`, v.when, id);
      if (!live(ask)) continue;
      words(at, ask.ask, ASK, tell, '問句'); words(at, ask.text, LINE, tell);
      for (const v of variants) if (live(v)) words(`${at}.${v.id}`, v.text, LINE, tell);
      let depth = 0;
      for (let up = ask; up.after !== undefined && depth <= 2; depth++) {
        const next = typeof up.after === 'string' ? asks[up.after] : null;
        if (!next || !live(next)) { bent(at, '追問接不回去'); break; }
        up = next;
      }
      if (depth > 2) bent(at, '追問超過兩層或繞圈');
    }
    if (shaped && !Object.values(asks).some(a => live(a) && a.after === undefined && meets(a.when, nothing, id))) tell(id, '沒有任何一開始就能問的選項');
  }

  // ---- 章、線索、謎題 ----
  for (const c of list('chapters.json', chapters, 'chapters')) {
    const id = `第 ${c.chapter} 章`; fields(id, 'chapter', c);
    if (!Number.isInteger(c.chapter) || c.chapter < 1) bent(id, '章要是 1 以上的整數'); else if (text.chapters[c.chapter]) error(id, '重複'); else text.chapters[c.chapter] = c;
  }
  const days = list('chapters.json', chapters, 'daysLeft', 'number'); if (days.some(n => !Number.isInteger(n) || n < 0)) error('chapters.json', 'daysLeft 要是 0 以上的整數');
  text.daysLeft = days;
  const preface = list('chapters.json', chapters, 'preface', 'string'); for (const p of preface) words('chapters.json', p, PREFACE, star, '序'); if (preface.join('').length > PREFACE) star('chapters.json', `序全部超過 ${PREFACE} 字，手札一頁放不下`);
  if (chapters.prefaceBy !== undefined) words('chapters.json', chapters.prefaceBy, 16, star, '序的落款');
  text.preface = Object.freeze(preface); text.prefaceBy = typeof chapters.prefaceBy === 'string' ? chapters.prefaceBy : ''; // 手札的序：一段一句；沒寫就沒有這一頁
  // 手札的蝴蝶翅膀：wing＝問到第三次才說的那一句，wingHasty＝沒聽完就飛走補的一句。一般台詞的樣子，audio 是劇情媒體的檔名；沒寫就不念，直接給翅膀
  for (const key of ['wing', 'wingHasty']) text[key] = Object.freeze(list('chapters.json', chapters, key).map((l, i) => {
    const at = `chapters.json ${key}.${i + 1}`; fields(at, 'wing', l); words(at, l.text, LINE, star);
    if (l.audio !== undefined && !/^[0-9a-f]{64}\.ogg$/.test(l.audio)) error(at, 'audio 要是 64 碼加 .ogg');
    if (l.starts !== undefined && !(Array.isArray(l.starts) && l.starts.every(n => Number.isFinite(n) && n >= 0))) error(at, 'starts 要是秒數的清單');
    return Object.freeze({ text: l.text, ...(l.audio !== undefined && { audioUrl: `/api/story/media/${l.audio}` }), ...(l.starts !== undefined && { captionStarts: l.starts }) });
  }));
  const chapterOk = n => Boolean(text.chapters[n] && live(text.chapters[n]));
  for (const c of active(text.chapters)) {
    const id = `第 ${c.chapter} 章`, puzzle = text.puzzles[c.puzzle];
    if (blank(c.name)) star(id, '沒有章名');
    if (!puzzle || !live(puzzle)) star(id, `大謎題 ${c.puzzle} 不存在`); else if (puzzle.chapter !== c.chapter) star(id, `大謎題 ${c.puzzle} 不在這一章`);
  }
  const given = new Set(), solvedBy = dict();
  for (const p of Object.values(text.puzzles)) {
    const needs = list(p.id, p, 'needs', 'string');
    if (p.ordered !== undefined && typeof p.ordered !== 'boolean') bent(p.id, 'ordered 只能是 true 或 false');
    if (needs.length < 2 || needs.length > 5 || new Set(needs).size !== needs.length) error(p.id, 'needs 要是 2 到 5 條不同的線索');
    for (const c of needs) if (!text.clues[c]) error(p.id, `needs 指到不存在的線索 ${c}`);
    if (!text.clues[p.gives]) error(p.id, '給了不存在的線索');
    if (!live(p)) continue;
    if (solvedBy[p.gives]) error(p.id, `和 ${solvedBy[p.gives]} 給同一條線索`); else solvedBy[p.gives] = p.id;
    given.add(p.gives); words(p.id, p.question, ASK, star, '問題'); words(p.id, p.text, ASIDE, star, '旁白');
    if (!chapterOk(p.chapter)) star(p.id, '章不在 chapters.json');
  }
  for (const c of Object.values(text.choices)) {
    const names = index(list(c.id, c, 'options'), 'option', `${c.id}.`), tell = soft(final[c.npc]);
    if (c.side !== (isAside(c.id) ? true : undefined)) error(c.id, '支線的選擇編號要用 B、而且寫 side: true；主線的都不要');
    if (!text.npcs[c.npc]) error(c.id, '指到不存在的 NPC'); else condition(c.id, c.when, c.npc);
    for (const o of Object.values(names)) {
      const at = `${c.id}.${o.id}`, gained = gives(at, o);
      if (!live(c) || !live(o)) continue;
      if (blank(o.label)) error(at, '按鈕字沒寫'); else words(at, o.label, ASK, tell, '按鈕字');
      words(at, o.text, LINE, tell); for (const g of gained) given.add(g);
    }
    if (live(c)) { words(c.id, c.text, LINE, tell); if (options(c).length < 2) error(c.id, '少於兩個選項'); }
  }
  for (const id in text.npcs) if (live(text.npcs[id])) for (const a of active(asksOf[id])) if (Array.isArray(a.gives)) for (const c of a.gives) given.add(c);
  for (const c of active(text.clues)) {
    if (air.due()) await air.rest();
    if (blank(c.name) || blank(c.page) || blank(c.hint)) star(c.id, '名字、手札內文或提示沒寫');
    if (!given.has(c.id)) star(c.id, '沒有人能給');
    if (!chapterOk(c.chapter)) star(c.id, '章不在 chapters.json');
  }

  // ---- 結局 ----
  const endings = active(text.endings);
  for (const [i, e] of endings.entries()) {
    const open = !isObject(e.when) || !Object.keys(e.when).length; condition(e.id, e.when, null);
    if (i === endings.length - 1 ? e.when !== undefined : open) error(e.id, '只有最後一個結局不寫條件，而且一定不能寫');
    if (blank(e.name)) star(e.id, '名字沒寫');
    words(e.id, e.text, ASIDE, star, '旁白');
  }
  if (!endings.length) error('choices.json', '沒有結局');
  if (shaped && endings.length) await everyEnding();
  if (shaped) await everyRoute();
  if (shaped && prev) await kept();
  return text;

  // 每一組選擇（含還沒選）配上結局用得到的線索有或沒有。只被 chosen 數到的選擇併成「各邊幾個」，不然組合數會爆
  async function everyEnding() {
    const named = new Set(endings.flatMap(e => Object.keys(e.when?.choice ?? {}))), usedClues = [...new Set(endings.flatMap(e => e.when?.has ?? []))].filter(c => text.clues[c] && live(text.clues[c]));
    const most = dict(); for (const e of endings) for (const [side, n] of Object.entries(e.when?.chosen ?? {})) most[side] = Math.max(most[side] ?? 0, n);
    let counted = new Map([['', {}]]); const exact = [];
    for (const c of active(text.choices)) {
      if (isAside(c.id)) continue;
      const picks = options(c).map(o => o.id);
      if (named.has(c.id)) { exact.push([c.id, [undefined, ...picks]]); continue; }
      const next = new Map();
      for (const made of counted.values()) for (const pick of [undefined, ...picks]) {
        const all = pick ? { ...made, [c.id]: pick } : made, sum = Object.keys(most).map(side => Math.min(most[side], Object.values(all).filter(v => v === side).length)).join();
        if (!next.has(sum)) next.set(sum, all);
      }
      counted = next;
    }
    const total = exact.reduce((n, [, picks]) => n * picks.length, counted.size * 2 ** usedClues.length);
    if (total > MOST_ENDING_SETS) return error('choices.json', `結局要比的組合有 ${total} 組，太多，檢查不完`);
    const reached = new Set(), sets = [...counted.values()]; let gap = false;
    for (let n = 0; n < total && (reached.size < endings.length || (!gap && endings.at(-1).when !== undefined)); n++) {
      if (n % 256 === 0 && air.due()) await air.rest();
      let rest = n; const take = size => { const i = rest % size; rest = Math.floor(rest / size); return i; };
      const made = { ...sets[take(sets.length)] }, clueRows = usedClues.filter(() => take(2)).map(c => [c, 0, 1]);
      for (const [id, picks] of exact) { const pick = picks[take(picks.length)]; if (pick) made[id] = pick; }
      const e = endingOf(endings, { ...nothing, clues: clueRows, choices: made }); if (e) reached.add(e.id); else gap = true;
    }
    if (gap) error('choices.json', '有一組選擇走不到任何結局');
    for (const e of endings) if (!reached.has(e.id)) error(e.id, '沒有任何一組選擇走得到');
  }

  // 走不走得到。條件只會越來越多人符合（沒有「不可以有」），所以能問的全問、能解的全解，剩下的就是真的走不到
  async function everyRoute() {
    const walk = async present => {
      const facts = new Set(), picked = dict(), trail = [], watch = new Map(), items = [];
      const look = { clue: id => facts.has(id), asked: ref => facts.has(ref), choice: id => picked[id], chosen: () => 0 };
      const alive = ids => (ids ?? []).filter(c => text.clues[c] && live(text.clues[c]));
      for (const id in text.npcs) {
        if (air.due()) await air.rest();
        if (live(text.npcs[id]) && present(id)) for (const a of active(asksOf[id])) items.push({ id: `${id}.${a.id}`, npc: id, when: a.when, need: a.after ? [`${id}.${a.after}`] : [], gives: alive(a.gives) });
      }
      for (const c of active(text.choices)) if (text.npcs[c.npc] && live(text.npcs[c.npc]) && present(c.npc)) items.push({ id: `?${c.id}`, npc: c.npc, when: c.when, need: [], gives: [] });
      for (const p of active(text.puzzles)) items.push({ id: p.id, need: p.needs, gives: alive([p.gives]) });
      for (const it of items) {
        if (air.due()) await air.rest();
        for (const f of [...it.need, ...(it.when?.has ?? []), ...(it.when?.asked ?? []).map(r => refOf(r, it.npc)), ...Object.keys(it.when?.choice ?? {})]) { if (!watch.has(f)) watch.set(f, []); watch.get(f).push(it); }
      }
      const add = (fact, queue) => { if (facts.has(fact)) return; facts.add(fact); trail.push(fact); for (const it of watch.get(fact) ?? []) queue.push(it); };
      const settle = async queue => {
        for (let n = 1; queue.length; n++) {
          if (n % 64 === 0 && air.due()) await air.rest();
          const it = queue.pop(); if (facts.has(it.id) || !it.need.every(f => facts.has(f)) || !holds(it.when, it.npc, look)) continue;
          add(it.id, queue); for (const c of it.gives) add(c, queue);
        }
      };
      await settle([...items]);
      return { facts, picked, trail, add, settle };
    };
    const big = active(text.chapters).filter(c => text.puzzles[c.puzzle] && live(text.puzzles[c.puzzle]));
    const now = await walk(id => bind.rows[id]?.['狀態'] === '到得了');
    for (const c of big) if (!now.facts.has(c.puzzle)) star(c.puzzle, '不做選擇、只靠現在到得了的人，解不開這個大謎題');
    let end = false; for (const id in text.npcs) for (const a of active(asksOf[id])) end ||= a.ends === true && now.facts.has(`${id}.${a.id}`);
    if (!end) star('choices.json', '不做選擇、只靠現在到得了的人，問不到任何會走到結局的選項');

    const all = active(text.choices), seen = new Set(); if (!all.length) return;
    const w = await walk(() => true); let routes = 0;
    const branch = async () => { // 一個選擇只能選一邊，所以每一邊分開走
      for (const c of all) if (w.facts.has(`?${c.id}`)) seen.add(c.id);
      const c = all.find(k => w.facts.has(`?${k.id}`) && !w.picked[k.id]);
      if (!c) return;
      for (const o of options(c)) {
        if (seen.size === all.length || ++routes > MOST_ROUTES) return;
        const mark = w.trail.length, queue = []; w.picked[c.id] = o.id; w.add(c.id, queue);
        for (const g of o.gives ?? []) if (text.clues[g] && live(text.clues[g])) w.add(g, queue);
        await w.settle(queue); await branch();
        while (w.trail.length > mark) w.facts.delete(w.trail.pop());
        delete w.picked[c.id];
      }
    };
    await branch();
    for (const c of all) if (!seen.has(c.id)) star(c.id, routes > MOST_ROUTES ? '選擇的走法太多，沒查完，不確定走不走得到' : '怎樣都走不到');
  }

  // 編號給了就不能刪，要用 retired
  async function kept() {
    const gone = id => error(id, '上一版有、這一版不見了（不要的要寫 retired，不能刪）');
    const compare = (was, is, at = '') => { for (const row of was ?? []) if (!(is ?? []).some(r => r.id === row.id)) gone(`${at}${row.id}`); };
    for (const group of ['clues', 'puzzles', 'choices', 'endings', 'npcs']) for (const id in prev[group]) {
      if (air.due()) await air.rest();
      const was = prev[group][id], is = text[group][id];
      if (!is) { gone(id); continue; }
      if (group === 'choices') compare(was.options, is.options, `${id}.`);
      if (group !== 'npcs') continue;
      compare(was.opens, is.opens, `${id}.`); compare(was.asks, is.asks, `${id}.`);
      for (const a of was.asks ?? []) { const b = (is.asks ?? []).find(x => x.id === a.id); if (b) compare(a.variants, b.variants, `${id}.${a.id}.`); }
    }
  }
}

// 一個資料夾 → { text, errors, warnings }；有錯誤時 text 是 null。prev＝上一版，用來抓「編號不見了」
export async function loadStory(dir, { version = '', prev = null, films = null, warn = () => {} } = {}) { // films＝story-films 的 loadFilms；沒給就沒有過場
  const errors = [], warnings = [], air = breather();
  const report = { failed: () => errors.length > 0, error: (id, why) => errors.push(`${id}：${why}`), warn: (id, why) => warnings.push(`${id}：${why}`) };
  const source = async (name, or) => {
    try { return await readFile(join(dir, name), 'utf8'); } catch (e) { report.error(name, `讀不到（${e.code}）`); return or; }
  };
  const json = async name => {
    const body = await source(name, '{"v":1}'); let data;
    if (air.due()) await air.rest();
    try { data = JSON.parse(body.replace(/^\uFEFF/, '')); } catch { report.error(name, '不是正確的 JSON'); return {}; } // 不附原始錯誤：那裡面有原文
    if (!isObject(data)) { report.error(name, '最外層要是物件'); return {}; }
    if (data.v !== 1) report.error(name, '格式版本不是 1');
    return data;
  };
  const chapters = await json('chapters.json'), clues = await json('clues.json'), choices = await json('choices.json');
  const bind = await readBind(await source('npc-bind.csv', ''), report, air), towns = [];
  let files = [];
  try { files = (await readdir(join(dir, 'towns'))).filter(f => f.endsWith('.json')).sort(); } catch (e) { report.error('towns', `讀不到（${e.code}）`); }
  if (!files.length) report.error('towns', '沒有任何一座城');
  for (const file of files) towns.push({ map: file.slice(0, -5), data: await json(`towns/${file}`) });
  const text = await checkStory({ chapters, clues, choices, bind, towns, prev, report, air });
  const shown = films && !errors.length ? await films(dir, { text, report, air, warn }) : null;
  if (errors.length) return { text: null, errors, warnings };
  for (const group of [text.npcs, text.clues, text.puzzles, text.choices, text.endings, text.chapters]) {
    for (const id in group) { if (air.due()) await air.rest(); freeze(group[id]); }
    Object.freeze(group);
  }
  Object.freeze(text.endingList); Object.freeze(text.daysLeft); Object.freeze(text.townOf); freeze(text.towns);
  return { text: Object.freeze({ version, ...text, bind, ...(shown && { films: shown }) }), errors, warnings };
}

// ---- 換版 ----
const VERSION = /^[A-Za-z0-9_-]{1,64}$/;
// dir＝<runtime>/npc-story。reload() 給現有的「重讀設定」呼叫；這裡不看檔案、不計時
export async function createStoryText({ dir, films, warn = console.warn }) {
  let current = null, running = null, waiting = null;
  async function swap() {
    let pointer;
    try { pointer = await readFile(join(dir, 'current.json'), 'utf8'); } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') { current = null; return { ok: true, enabled: false }; } // 沒放＝功能關著
      return refuse('current.json', [`current.json：讀不到（${e.code}）`]);
    }
    try { pointer = JSON.parse(pointer.replace(/^\uFEFF/, '')); } catch { return refuse('current.json', ['current.json：不是正確的 JSON']); }
    if (pointer?.v !== 1 || typeof pointer.version !== 'string' || !VERSION.test(pointer.version)) return refuse('current.json', ['current.json：格式或版本名不對']);
    try {
      const { text, errors, warnings } = await loadStory(join(dir, pointer.version), { version: pointer.version, prev: current, films, warn });
      if (!text) return refuse(pointer.version, errors);
      current = text; return { ok: true, enabled: true, version: text.version, warnings: warnings.slice(0, 50), warningCount: warnings.length };
    } catch (e) { return refuse(pointer.version, [`${pointer.version}：檢查時出錯（${e?.name}）`]); }
  }
  function refuse(wanted, errors) {
    warn(`npc story: ${wanted} 沒有換上，繼續用 ${current?.version ?? '（關著）'}；${errors.length} 個錯誤，例如 ${errors.slice(0, 5).join('、')}`);
    return { ok: false, enabled: current !== null, ...(current && { version: current.version }), wanted, errors: errors.slice(0, 50), errorCount: errors.length };
  }
  // 一次只讀一份；讀到一半又有人叫，就排一次在後面（再多人叫也是同一次），所以最後換上的一定是最新的
  function reload() {
    if (!running) return (running = swap().finally(() => { running = null; }));
    return (waiting ??= running.then(() => { waiting = null; return reload(); }));
  }
  await reload();
  return { reload, current: () => current };
}
