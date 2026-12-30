// G8L-211 NPC 劇情的過場：讀和檢查 films.json、哪一支輪到誰看、重看、媒體檔給不給、手札裡多出來的人和過場。
// 不碰網路、時鐘、資料庫；受理和存檔在 story-service.mjs，路由在 dashboard.mjs。
// 沒看過的過場一個字都不能說，也不能說還有幾支；編號不存在和還不能看，回得一模一樣。
// films.json 和文本放在一起（<runtime>/npc-story/<版本>/），媒體檔在 <runtime>/npc-story/media/，檔名＝內容的 sha256。沒有 films.json＝沒有過場，其他照常。
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { giversOf, isSideClue, peopleOn } from './story-engine.mjs';
import { hasClue, isAside, meets, wasAsked } from './story-text.mjs';

export const FILM_MAX = 16 * 1024; // 一支過場推給網頁最多這麼大
const MEDIA = '/api/story/media/', NAME = { video: /^[0-9a-f]{64}\.mp4$/, poster: /^[0-9a-f]{64}\.webp$/, audio: /^[0-9a-f]{64}\.ogg$/ };
export const mediaName = name => typeof name === 'string' && Object.values(NAME).some(form => form.test(name));
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v), live = v => isObject(v) && v.retired !== true, own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

// ---- 讀和檢查 ----
const KINDS = ['opening', 'cover', 'chapter', 'ending', 'side'], LINE = 90, MOST = 99;
const FIELDS = { file: ['v', 'films'], film: ['id', 'kind', 'chapter', 'after', 'ending', 'choice', 'cuts'], cut: ['when', 'video', 'poster', 'seconds', 'lines', 'art'], line: ['at', 'text', 'audio', 'starts'] };
const second = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 3600;
const freeze = v => { if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };

// story-text 的 loadStory 檢查完文本之後叫這一支。錯誤記在 report（整版不換，照舊用上一版）；回 { list, files }，一支都放不出來就是 null
// 訊息只寫編號和原因，不寫旁白、不寫檔名，因為會進記錄檔
export async function loadFilms(dir, { text, report, air, warn }) {
  const { error } = report; let body, data;
  try { body = await readFile(join(dir, 'films.json'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') error('films.json', `讀不到（${e.code}）`); return null; }
  try { data = JSON.parse(body.replace(/^\uFEFF/, '')); } catch { error('films.json', '不是正確的 JSON'); return null; }
  if (!isObject(data)) { error('films.json', '最外層要是物件'); return null; }
  if (data.v !== 1) error('films.json', '格式版本不是 1');
  const known = (id, kind, o) => { for (const k of Object.keys(o)) if (!FIELDS[kind].includes(k)) report.warn(id, `不認得的欄位 ${k}`); }; known('films.json', 'file', data);
  if (!Array.isArray(data.films) || !data.films.every(isObject) || data.films.length > MOST) { error('films.json', `films 要是清單，每一項是一支，最多 ${MOST} 支`); return null; }
  let stored = new Set();
  try { stored = new Set(await readdir(join(dir, '..', 'media'))); } catch (e) { if (e.code !== 'ENOENT') error('media', `讀不到（${e.code}）`); }
  const list = [], ids = new Set(), files = new Set(), lost = [];
  for (const f of data.films) {
    if (air.due()) await air.rest();
    const { id, kind, after = [] } = f; if (typeof id !== 'string' || !/^[A-Z]\d{1,3}$/.test(id)) { error('films.json', '編號格式不對'); continue; }
    if (ids.has(id)) error(id, '編號重複'); ids.add(id); known(id, 'film', f);
    if (!KINDS.includes(kind)) error(id, `kind 只能是 ${KINDS.join('、')}`);
    if (f.chapter !== undefined || kind === 'cover' || kind === 'chapter') if (!live(own(text.chapters, f.chapter) ?? text.chapters[f.chapter])) error(id, 'chapter 不在 chapters.json');
    if (!Array.isArray(after) || (kind === 'chapter' && !after.length)) error(id, 'after 要是清單，章的過場至少要一題'); else for (const p of after) if (!isObject(text.puzzles[p])) error(id, `after 指到不存在的謎題 ${p}`);
    if ((kind === 'ending') !== (f.ending !== undefined) || (kind === 'ending' && !isObject(text.endings[f.ending]))) error(id, 'ending 要指到一個有的結局，而且只有結局的過場能寫');
    if ((kind === 'side') !== (f.choice !== undefined) || (kind === 'side' && !(isAside(String(f.choice)) && isObject(text.choices[f.choice])))) error(id, 'choice 要指到一個有的支線選擇（B 開頭），而且只有支線的過場能寫');
    if (!Array.isArray(f.cuts) || !f.cuts.length || f.cuts.length > MOST || !f.cuts.every(isObject)) { error(id, 'cuts 要是清單，至少一支'); continue; }
    const cuts = f.cuts.map((c, i) => {
      const at = `${id}.${i + 1}`, cut = readCut(at, c); known(at, 'cut', c); condition(at, c.when);
      if (i < f.cuts.length - 1 && !Object.keys(isObject(c.when) ? c.when : {}).length) error(at, '沒有條件的只能放最後，不然後面的永遠輪不到');
      const ok = (c.video !== undefined || c.poster !== undefined) && cut.files.every(name => stored.has(name)); // 少一個檔就整支不送，也不改放下一支：那是別的條件的
      if (ok) for (const name of cut.files) files.add(name); else lost.push(at);
      return { when: c.when, view: ok ? { id, ...cut.view } : null, files: ok ? cut.files : [], ...(c.art !== undefined && { art: readArt(at, c.art) }) };
    });
    list.push({ id, kind, chapter: f.chapter, after, ending: f.ending, ...(kind === 'side' && { choice: f.choice, asks: asksFor(f.choice) }), cuts });
  }
  if (report.failed()) return null;
  if (lost.length) { report.warn('films.json', `少了檔案，先不送：${lost.join('、')}`); warn(`npc story: 過場少了檔案，先不送：${lost.slice(0, 20).join('、')}${lost.length > 20 ? `…共 ${lost.length} 支` : ''}`); }
  return files.size ? Object.freeze({ list: freeze(list), files }) : null;

  // 支線過場要問完的題：選了哪一邊 → 條件寫著選那一邊的每一題。同一題看兩個支線選擇的不算（不一定問得到），停用的也不算
  function asksFor(choice) {
    const out = {};
    for (const npc of Object.values(text.npcs)) if (live(npc)) for (const a of npc.asks ?? []) {
      const on = a.when?.choice; if (live(a) && isObject(on) && on[choice] && Object.keys(on).filter(isAside).length === 1) for (const side of on[choice]) (out[side] ??= []).push([npc.id, a.id]);
    }
    return out;
  }
  // 手札裡怎麼放這張圖（只有手札用，過場不送）：as 畫上去 drawn（沒寫就是）、貼照片 photo；box 圖裡真的畫到的範圍 [x, y, 寬, 高]（像素），沒寫就整張
  function readArt(at, art) {
    const { as = 'drawn', box, ...more } = isObject(art) ? art : { as: '' }, [x, y, w, h] = Array.isArray(box) ? box : [0, 0, 1, 1];
    if (!['drawn', 'photo'].includes(as) || Object.keys(more).length || (box !== undefined && (!Array.isArray(box) || box.length !== 4)) || ![x, y, w, h].every(v => Number.isInteger(v) && v >= 0 && v <= 8192) || !w || !h) { error(at, 'art 要寫成 { as: drawn 或 photo, box: [x, y, 寬, 高] }'); return undefined; }
    return { as, ...(box && { box }) };
  }
  function readCut(at, c) {
    const used = [], name = (kind, value) => { if (typeof value !== 'string' || !NAME[kind].test(value)) { error(at, `${kind} 要是 64 碼加副檔名`); return undefined; } used.push(value); return MEDIA + value; };
    const view = { ...(c.video !== undefined && { video: name('video', c.video) }), ...(c.poster !== undefined && { poster: name('poster', c.poster) }), ...(c.seconds !== undefined && { seconds: c.seconds }), lines: [] };
    if (c.seconds !== undefined && !(second(c.seconds) && c.seconds > 0)) error(at, 'seconds 要是大於 0 的秒數');
    if (c.lines !== undefined && (!Array.isArray(c.lines) || !c.lines.every(isObject))) error(at, 'lines 要是清單');
    else for (const l of c.lines ?? []) {
      known(at, 'line', l); if (!second(l.at)) error(at, '字幕的 at 要是秒數');
      if (typeof l.text !== 'string' || !l.text.trim() || [...l.text].length > LINE || /[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(l.text)) error(at, `字幕要是 1 到 ${LINE} 字，不能有換行、角括號、控制字元`);
      if (l.starts !== undefined && !(Array.isArray(l.starts) && l.starts.every(second))) error(at, 'starts 要是秒數的清單');
      view.lines.push({ at: l.at, text: l.text, ...(l.audio !== undefined && { audioUrl: name('audio', l.audio) }), ...(l.starts !== undefined && { captionStarts: l.starts }) });
    }
    if (Buffer.byteLength(JSON.stringify(view)) > FILM_MAX - 64) error(at, '字幕太多，太大送不出去');
    return { view, files: [...new Set(used)] };
  }
  // 跟台詞的 when 同一套；這裡沒有「自己」，所以 asked 一定要寫全名
  function condition(at, when) {
    if (when === undefined) return; if (!isObject(when)) { error(at, 'when 要是物件'); return; }
    for (const [kind, want] of Object.entries(when)) {
      if (kind === 'has' && Array.isArray(want)) { for (const c of want) if (!isObject(text.clues[c])) error(at, `條件指到不存在的線索 ${c}`); }
      else if (kind === 'asked' && Array.isArray(want)) { for (const ref of want) { const [who, ask] = String(ref).split('.'); if (!(text.npcs[who]?.asks ?? []).some(a => a.id === ask)) error(at, `asked 要寫成「人.題」，而且要有這一題（${ref}）`); } }
      else if (kind === 'choice' && isObject(want)) {
        for (const [k, picks] of Object.entries(want)) {
          if (!isObject(text.choices[k]) || !Array.isArray(picks) || !picks.length) error(at, `條件的關鍵選擇 ${k} 不存在，或沒列出選項`);
          else for (const o of picks) if (!text.choices[k].options.some(x => x.id === o)) error(at, `條件指到不存在的選項 ${k}.${o}`);
        }
      } else if (kind === 'chosen' && isObject(want)) { for (const n of Object.values(want)) if (!Number.isInteger(n) || n < 1) error(at, 'chosen 要是 1 以上的整數'); }
      else error(at, `不認得的條件 ${kind}`);
    }
  }
}

// ---- 輪到誰、看過沒有 ----（p＝整份進度；seen 沒有就是一支都沒看過）
const solved = (text, p, id) => { const z = text.puzzles[id]; return Boolean(z && hasClue(p, z.gives)); };
const told = (p, f) => { const side = own(p.choices, f.choice); return side !== undefined && (own(f.asks, side) ?? []).every(([npc, ask]) => wasAsked(p, npc, ask)); };
const past = (text, p, f) => f.after.every(id => solved(text, p, id));
const ready = (text, p, f) => past(text, p, f) && (f.kind === 'opening' ? p.clues.some(([id]) => text.clues[id] && !isSideClue(text, id)) : f.kind === 'ending' ? p.endings.includes(f.ending) : f.kind === 'side' ? told(p, f) : true);
const skipped = (text, p, f) => f.kind === 'cover' && past(text, p, f) && solved(text, p, text.chapters[f.chapter]?.puzzle); // 那一章已經解完：封面不自動放，直接算看過
const watched = (text, p, f) => (p.seen ?? []).includes(f.id) || skipped(text, p, f);
const cutOf = (p, f) => { const cut = f.cuts.find(c => meets(c.when, p)); return cut?.view ? cut : null; };
const filmOf = (text, id) => text.films.list.find(f => f.id === id);
const sheet = (p, f) => { const { view, files } = cutOf(p, f); return { id: f.id, view, files }; };
// 封面不算在內：要翻到那一章才輪到
const due = (text, p, open = ready) => text.films.list.find(f => f.kind !== 'cover' && open(text, p, f) && !watched(text, p, f) && cutOf(p, f));

// 這個結果要不要帶一支過場：問、想、選＝剛剛才輪到的；開手札＝之前沒看到的補放，沒有就看這一章的封面。回 { id, view, files } 或 null
export function filmFor(text, before, p, op, book) {
  if (!text.films || op === 'seen' || op === 'film') return null;
  let f = null;
  if (op === 'book') f = due(text, p, (...all) => ready(...all) || (all[2].kind === 'opening' && past(...all))) ?? text.films.list.find(c => c.kind === 'cover' && c.chapter === book.chapter && book.chapters.some(t => t.chapter === c.chapter) && ready(text, p, c) && !watched(text, p, c) && cutOf(p, c));
  else if (before !== p) f = due(text, p, (_, now, x) => ready(text, now, x) && !ready(text, before, x));
  return f ? sheet(p, f) : null;
}
// op seen、film。offered＝這次上線送過的過場（Map）。沒輪到、不存在、檔案不在，都是同一句
export function filmStep(text, p, { op, film: id }, offered) {
  const f = filmOf(text, id), no = { error: 'story_film' }; if (!f) return no;
  if (op === 'film') return watched(text, p, f) && cutOf(p, f) ? { progress: p, push: {}, film: sheet(p, f), save: false, asked: null } : no;
  if (watched(text, p, f)) return { progress: p, push: {}, save: false, asked: null };
  return offered.has(id) || due(text, p) === f ? { progress: { ...p, seen: [...(p.seen ?? []), id] }, push: {}, save: true, asked: null } : no;
}
// 本來就要寫進度的時候，順便把「直接算看過」的封面記下來，換一輪之後也還是看過
export function withCovers(text, p) {
  const more = (text.films?.list ?? []).filter(f => skipped(text, p, f) && !(p.seen ?? []).includes(f.id)).map(f => f.id);
  return more.length ? { ...p, seen: [...(p.seen ?? []), ...more] } : p;
}
// 媒體檔：看過的、正輪到的那一支，而且是照現在的條件挑中的
export const mayLoad = (text, p, name) => { const next = due(text, p); return text.films.list.some(f => (f === next || watched(text, p, f)) && cutOf(p, f)?.files.includes(name)); };

// ---- 手札 ----（給 story-engine 的 book：head＝這一章看過的過場，row＝一條線索多出來的欄位；都算在一頁的大小裡）
export function bookExtras(text, p, voice, face = () => undefined) {
  const shown = text.films.list.filter(f => watched(text, p, f) && cutOf(p, f));
  return {
    tabs: shown.some(f => f.kind === 'side') ? [0] : [], // 看過支線過場的，手札一定翻得到支線那一頁
    head(chapter, tabs) {
      const last = Math.max(1, ...tabs), at = f => f.kind === 'side' ? 0 : f.chapter ?? (f.kind === 'ending' ? last : 1); // 沒寫哪一章：開場放第 1 章，結局放翻得到的最後一章
      const films = shown.filter(f => at(f) === chapter).map(f => { const cut = cutOf(p, f), { poster } = cut.view; return { id: f.id, ...(poster && { poster }), ...(poster && cut.art && { art: cut.art }) }; });
      return films.length ? { films } : {};
    },
    row(id) {
      const film = shown.find(f => f.kind === 'chapter' && f.after.some(z => text.puzzles[z]?.gives === id)), who = whoSaid(text, p, id, voice, face);
      return { ...(film && { film: film.id }), ...(who && { who }) };
    },
  };
}
// 真的是他說的才有。兩位都可能、也可能是自己想通的、那一句現在有別的說法，都分不出來，就不寫
function whoSaid(text, p, id, voice, face) {
  const all = giversOf(text, id), told = g => (g.ask ? wasAsked(p, g.npc, g.ask) : g.choice ? own(p.choices, g.choice) === g.option : text.puzzles[g.puzzle].needs.every(c => p.clues.some(k => k[0] === c)));
  const sure = all.filter(told), g = sure.length === 1 ? sure[0] : !sure.length && all.length === 1 ? all[0] : null; if (!g?.npc) return null;
  const npc = text.npcs[g.npc], ask = g.ask && npc.asks.find(a => a.id === g.ask); if (ask && (ask.variants ?? []).some(v => live(v) && meets(v.when, p, g.npc))) return null;
  const said = (ask || text.choices[g.choice].options.find(o => o.id === g.option)).text, key = peopleOn(text, text.bind.rows[g.npc]?.['地圖']).find(n => n.id === g.npc)?.keys[0];
  const picture = key && face(key);
  return key && said ? { npc: g.npc, key, name: npc.name ?? '', ...(picture && { face: picture }), said: { text: said, ...voice(g.npc, said) } } : null;
}
