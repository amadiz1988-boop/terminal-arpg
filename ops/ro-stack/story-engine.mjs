// G8L-211 NPC 劇情引擎：純函式。輸入「文本、進度、指令、現在時間」，輸出新進度、要推的內容、要寫的東西；不碰網路、時鐘、資料庫，不改輸入。
// 沒解鎖的選項、沒拿到的線索、沒走到的結局一個字都不能出現在 push 裡，也不說還有幾個沒解鎖。
import { endingOf, hasClue, meets, wasAsked } from './story-text.mjs';

export const REPLY_MAX = 8 * 1024, BOOK_MAX = 16 * 1024, BOOK_ROWS = 40;
const live = v => v !== undefined && v !== null && v.retired !== true, own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const bytes = v => Buffer.byteLength(JSON.stringify(v));
const line = (id, row, mood) => ({ id, text: row.text ?? '', mood: row.mood ?? mood ?? 'calm' });
export const emptyProgress = () => ({ run: 1, clues: [], choices: {}, endings: [], asked: {} });

// 一份文本整理一次：線索是誰給的、哪些線索算支線、每位 NPC 的關鍵選擇
const known = new WeakMap();
function about(text) {
  let a = known.get(text); if (a) return a;
  const givers = new Map(), choices = new Map(), users = new Map(), side = new Set(), from = (clue, who) => { if (!givers.has(clue)) givers.set(clue, []); givers.get(clue).push(who); };
  for (const id in text.npcs) for (const q of text.npcs[id].asks ?? []) for (const c of q.gives ?? []) from(c, { npc: id, ask: q.id });
  for (const id in text.choices) {
    const c = text.choices[id]; if (!choices.has(c.npc)) choices.set(c.npc, []); choices.get(c.npc).push(c);
    for (const o of c.options) for (const g of o.gives ?? []) from(g, { npc: c.npc, choice: id, option: o.id });
  }
  const puzzles = Object.values(text.puzzles).filter(live);
  for (const p of puzzles) { from(p.gives, { puzzle: p.id }); for (const c of p.needs) { if (!users.has(c)) users.set(c, []); users.get(c).push(p); } }
  if (text.whole) for (const c of about(text.whole).side) side.add(c); // 只開幾章的那一份：主線支線照完整的分，不因為後面的章還沒開就變支線
  else for (const [c, ps] of users) if (ps.every(p => isSide(text, p))) side.add(c);
  for (const p of puzzles) if (isSide(text, p)) side.add(p.gives);
  const maps = new Map(); // 地圖 → 那裡到得了的人；keys＝畫面上點得到的寫法（會走動的角色編號、站著的位置）
  for (const id in text.bind.rows) {
    const row = text.bind.rows[id]; if (row['狀態'] !== '到得了' || !live(text.npcs[id])) continue;
    const keys = [...(text.bind.walks[id] ? [text.bind.walks[id]] : []), ...(row['點擊位置'] ?? '').split(';').map(s => s.trim()).filter(s => s && text.bind.at(s).includes(id))];
    if (!maps.has(row['地圖'])) maps.set(row['地圖'], []); maps.get(row['地圖']).push({ id, keys });
  }
  known.set(text, a = { givers, choices, side, maps }); return a;
}
export const giversOf = (text, clue) => about(text).givers.get(clue) ?? [], isSideClue = (text, clue) => about(text).side.has(clue);
// 支線謎題＝第 1 章裡、不是那一章大謎題的。別的章也可以有兩題，那不是支線
const isSide = (text, p) => p.chapter === 1 && text.chapters[1]?.puzzle !== p.id;
const chapterOf = (text, clue) => (about(text).side.has(clue.id) ? 0 : clue.chapter);

// 只開這幾章（open）、開不開支線（side）：裁出一份新的，沒開的線索、題目、抉擇、結局、過場都不在裡面，直接送請求也碰不到。
// 只有沒開內容的人整位拿掉（照沒有劇情的居民）；全部都開就是原本那一份。後面的章要用到前面的章，所以照順序開；lacks＝開了卻還解不開的章
export function openPart(text, { chapters, side }) {
  const all = Object.values(text.chapters).filter(live).map(c => c.chapter); if (side && all.every(n => chapters.includes(n))) return text;
  const a = about(text), pick = (o, ok) => Object.assign(Object.create(null), Object.fromEntries(Object.entries(o).filter(([id, v]) => ok(v, id)))), every = all.every(n => chapters.includes(n)), at = c => (a.side.has(c.id) ? side : chapters.includes(c.chapter));
  const clues = pick(text.clues, at), known = c => Object.hasOwn(clues, c), puzzles = pick(text.puzzles, z => (isSide(text, z) ? side : chapters.includes(z.chapter)));
  const choices = pick(text.choices, c => (c.side === true ? side : every || Boolean(c.when?.has?.length && c.when.has.every(known)))), npcs = Object.create(null), keep = new Map(), todo = [];
  const need = (who, ask) => { for (let q = text.npcs[who]?.asks?.find(x => x.id === ask); q; q = text.npcs[who].asks.find(x => x.id === q.after)) { if (!keep.has(who)) keep.set(who, new Set()); if (keep.get(who).has(q.id)) continue; keep.get(who).add(q.id); todo.push([who, q.when]); } };
  for (const id in text.npcs) for (const q of text.npcs[id].asks ?? []) if (q.gives?.some(known) || (q.ends === true && every)) need(id, q.id);
  for (const c of Object.values(choices)) { if (!keep.has(c.npc)) keep.set(c.npc, new Set()); todo.push([c.npc, c.when]); }
  while (todo.length) { const [who, when] = todo.pop(); for (const ref of when?.asked ?? []) { const [x, y] = ref.includes('.') ? ref.split('.') : [who, ref]; need(x, y); } } // 開著的題要先問過誰的哪一題
  for (const id in text.npcs) if (!keep.has(id) && !a.choices.has(id) && !(text.npcs[id].asks ?? []).some(q => q.gives?.length || q.ends === true)) keep.set(id, new Set()); // 本來就只有閒聊的人，跟哪一章都無關，照留
  for (const [id, ids] of keep) { // 純聊天的題照留；聊下去只會走到沒開的內容的不留
    const npc = text.npcs[id], asks = npc.asks ?? [], closed = q => q.gives?.length || q.ends === true || asksFor(q.id) || asks.some(x => x.after === q.id && closed(x)), asksFor = q => (a.choices.get(id) ?? []).some(c => !choices[c.id] && triggers(c).includes(q));
    npcs[id] = { ...npc, asks: asks.filter(q => ids.has(q.id) || (!closed(q) && !(q.when?.has ?? []).some(c => !known(c)))).map(q => (q.gives?.length ? { ...q, gives: q.gives.filter(known) } : q)) };
  }
  const films = text.films && { ...text.films, list: text.films.list.filter(f => (f.kind === 'side' ? side && choices[f.choice] : f.kind === 'ending' ? every : (f.chapter === undefined || chapters.includes(f.chapter)) && f.after.every(z => puzzles[z]))) };
  const part = { ...text, whole: text, later: !every, npcs, clues, puzzles, choices, chapters: pick(text.chapters, c => chapters.includes(c.chapter)), endings: every ? text.endings : {}, endingList: every ? text.endingList : [], films };
  part.lacks = Object.values(part.chapters).filter(c => live(c) && puzzles[c.puzzle]?.needs.some(n => !known(n))).map(c => c.chapter); return part;
}

// 現在能問的：已經問過的，之後條件提高也不收回
const canAsk = (npc, a, p) => live(a) && (wasAsked(p, npc.id, a.id) || ((a.after === undefined || wasAsked(p, npc.id, a.after)) && meets(a.when, p, npc.id)));
const layer = (npc, after, p) => (npc.asks ?? []).filter(a => a.after === after && canAsk(npc, a, p));
// 問了 just 之後的清單：有追問就換成追問；沒有就留在同一層，這一層都問過了再往上一層
function menu(npc, p, just) {
  let rows = just === undefined ? [] : layer(npc, just, p), at = just;
  while (!rows.length && at !== undefined) {
    at = (npc.asks ?? []).find(a => a.id === at)?.after;
    if (at === undefined) break;
    const same = layer(npc, at, p); if (same.some(a => !wasAsked(p, npc.id, a.id))) rows = same;
  }
  if (!rows.length) rows = layer(npc, undefined, p);
  return rows.map(a => ({ id: a.id, ask: a.ask ?? '', asked: wasAsked(p, npc.id, a.id) }));
}
function gain(text, p, ids, now) { // 同一輪只給一次；上一輪有的，這一輪再拿到就改記這一輪
  const fresh = [...new Set(ids ?? [])].filter(id => live(text.clues[id]) && !hasClue(p, id));
  if (!fresh.length) return { p, gained: [] };
  return { p: { ...p, clues: [...p.clues.filter(c => !fresh.includes(c[0])), ...fresh.map(id => [id, now, p.run])] }, gained: fresh.map(id => ({ id, name: text.clues[id].name ?? '', hint: text.clues[id].hint ?? '' })) };
}
// 條件裡問的是自己的哪幾題；一題都沒有＝打招呼時就出現
const triggers = c => (c.when?.asked ?? []).map(r => r.split('.')).filter(r => r.length === 1 || r[0] === c.npc).map(r => r.at(-1));
function offer(text, npc, p, just) {
  const c = (about(text).choices.get(npc.id) ?? []).find(k => live(k) && own(p.choices, k.id) === undefined && meets(k.when, p, npc.id) && (just === undefined ? !triggers(k).length : triggers(k).includes(just)));
  return c && { choice: { id: c.id, text: c.text ?? '', options: c.options.filter(live).map(o => ({ id: o.id, label: o.label })) } };
}
const talk = (npc, rest) => {
  const push = { npc: npc.id, name: npc.name ?? '', ...(npc.kind && { kind: npc.kind }), ...rest }; // 太大先拿掉提示，手札裡看得到
  return bytes(push) > REPLY_MAX - 128 && push.gained.length ? { ...push, gained: push.gained.map(({ id, name }) => ({ id, name })) } : push;
};
const no = (error, more) => ({ error, ...(more && { push: more }) });

// 現在點這一位，他開場會說哪一句
export function opening(npc, p) {
  const o = (npc.opens ?? []).find(x => live(x) && meets(x.when, p, npc.id)); return o ? line(o.id, o, npc.mood) : line('open', { text: npc.open }, npc.mood);
}
// 這個指令說的是哪一位；同一格、同一個身體有好幾位時照 turn 輪流。給了進度 p：頭上有記號時只在有新線索的那幾位裡輪流（主線先），玩家是看著記號來點的
export function whoIs(text, command, turn = 0, p = null, options = {}) {
  if (command.op === 'choose') return text.choices[command.choice]?.npc ?? null;
  const ids = command.spot !== undefined ? text.bind.at(command.spot) : command.cast !== undefined ? text.bind.body(command.cast) : [command.npc];
  let here = ids.filter(id => live(text.npcs[id])); if (p && here.length > 1) { const marks = here.map(id => markOf(text, id, p, options)), best = ['main', 'side'].find(m => marks.includes(m)); if (best) here = here.filter((_, i) => marks[i] === best); } return here.length ? here[turn % here.length] : null;
}
// 進度裡這一版不認得的編號：留著，不顯示
export const strangers = (text, p) => [...p.clues.map(c => c[0]).filter(id => !text.clues[id]), ...Object.keys(p.choices).filter(id => !text.choices[id]), ...p.endings.filter(id => !text.endings[id]), ...Object.keys(p.asked).filter(id => !text.npcs[id])];

// choose：手札要不要帶第幾輪和走過的結局。extras＝手札要多帶的東西（story-films 的 bookExtras），沒有過場就沒有。again＝從頭再走一次，抉擇和「問過」要在同一個交易裡清掉。
// 回 { progress, push, save, asked, again? } 或 { error, push? }。save＝線索、選擇、結局有變，要寫好才能推；asked＝哪一位的「問過」變了，可以晚點寫
export function step(text, progress, command, now, turn = 0, { choose = false, extras = null } = {}) {
  if (command.op === 'book') return { progress, push: { book: book(text, progress, command, choose, extras) }, save: false, asked: null };
  if (command.op === 'restart') {
    if (!progress.endings.length) return no('story_locked'); if (command.run !== progress.run) return no('story_run'); // 重送、別台裝置已經重來過
    return { progress: { ...progress, run: progress.run + 1, choices: {}, asked: {} }, push: { run: progress.run + 1 }, save: true, asked: null, again: true };
  }
  if (command.op === 'solve') return solve(text, progress, command.clues, now);
  if (command.op === 'choose' && own(progress.choices, command.choice) !== undefined) return no('story_chosen', { chosen: { id: command.choice, option: progress.choices[command.choice] } });
  const id = whoIs(text, command, turn), npc = id && text.npcs[id];
  if (!live(npc)) return no(command.op === 'choose' ? 'story_locked' : 'story_npc_unknown');
  if (command.op === 'open') {
    return { progress, push: talk(npc, { line: opening(npc, progress), asks: menu(npc, progress), gained: [], ...offer(text, npc, progress) }), save: false, asked: null };
  }
  if (command.op === 'ask') {
    const a = (npc.asks ?? []).find(x => x.id === command.ask); if (!a || !canAsk(npc, a, progress)) return no('story_locked'); // 不存在和還不能問，回得一模一樣
    const v = (a.variants ?? []).find(x => live(x) && meets(x.when, progress, id)), old = own(progress.asked, id) ?? 0, mask = (old | (1 << (Number(a.id.slice(1)) - 1))) >>> 0; // 變化看問之前的情況
    const got = gain(text, mask === old ? progress : { ...progress, asked: { ...progress.asked, [id]: mask } }, a.gives, now), { gained } = got; let { p } = got, end = null;
    if (a.ends === true) { end = endingOf(text.endingList, p); if (end && !p.endings.includes(end.id)) p = { ...p, endings: [...p.endings, end.id] }; }
    return { progress: p, push: talk(npc, { line: v ? line(`${a.id}.${v.id}`, v, a.mood) : line(a.id, a), asks: menu(npc, p, a.id), gained, ...offer(text, npc, p, a.id), ...(end && { ending: { id: end.id, name: end.name ?? '', text: end.text ?? '' } }) }),
      save: p.clues !== progress.clues || p.endings !== progress.endings, asked: mask === old ? null : id };
  }
  const c = text.choices[command.choice], o = live(c) && c.options.find(x => x.id === command.option);
  if (!o || !live(o) || !meets(c.when, progress, id)) return no('story_locked');
  const { p, gained } = gain(text, { ...progress, choices: { ...progress.choices, [c.id]: o.id } }, o.gives, now);
  return { progress: p, push: talk(npc, { line: line(`${c.id}.${o.id}`, o), asks: menu(npc, p, triggers(c).at(-1)), gained }), save: true, asked: null };
}

// 手札上看得到問題的謎題：這一輪有至少一條它要的線索
const solved = (p, z) => hasClue(p, z.gives), usable = (text, p) => Object.values(text.puzzles).filter(z => live(z) && (live(text.clues[z.gives]) || solved(p, z)));
const visible = (text, p) => usable(text, p).filter(z => z.needs.some(c => hasClue(p, c)));
function solve(text, p, clues, now) {
  if (!clues.every(c => hasClue(p, c))) return no('story_no_link'); // 自己沒有的，回得和合不起來一樣
  let best = null;
  for (const z of visible(text, p)) {
    if (solved(p, z)) continue;
    const less = z.needs.filter(c => !clues.includes(c)).length, more = clues.filter(c => !z.needs.includes(c)).length;
    if (less && more) continue;
    if (!less && !more && (z.ordered !== true || z.needs.every((c, i) => c === clues[i]))) {
      const { p: next, gained } = gain(text, p, [z.gives], now); return { progress: next, push: { line: { text: z.text ?? '', mood: 'calm' }, gained,
        solved: { chapter: isSide(text, z) ? 0 : z.chapter, ...(text.chapters[z.chapter]?.puzzle === z.id && { done: true }), ...daysLeft(text, next) } }, save: true, asked: null };
    }
    if (!best || less + more < best.off) best = { off: less + more, less, more }; // 頁數對、順序不對是 0，最接近，所以不附數字
  }
  return no('story_no_link', best?.less ? { less: best.less } : best?.more ? { more: best.more } : undefined);
}

// 離約期滿還有幾天：只看解開了幾題大謎題，不管哪幾題
function daysLeft(text, p) {
  const n = Object.values(text.chapters).filter(c => live(c) && text.puzzles[c.puzzle] && solved(p, text.puzzles[c.puzzle])).length, days = text.daysLeft?.[n - 1];
  return days === undefined ? {} : { daysLeft: days };
}

function book(text, p, { chapter, page = 1 }, choose, extras) {
  const ends = choose ? p.endings.filter(id => text.endings[id]).map(id => ({ id, name: text.endings[id].name ?? '' })) : []; // 只列走過的，也不說還有幾個
  const mine = p.clues.filter(c => text.clues[c[0]]), puzzles = visible(text, p), pageOf = z => (isSide(text, z) ? 0 : z.chapter), has = new Set(mine.map(c => chapterOf(text, text.clues[c[0]])));
  const name = n => (has.has(n) && live(text.chapters[n]) ? { name: text.chapters[n].name ?? '' } : {}); // 還沒拿到任何一頁的章，不送章名
  const done = n => { const z = text.puzzles[text.chapters[n]?.puzzle]; return Boolean(z && solved(p, z)); };
  const tabs = [...new Set([...has, ...puzzles.map(pageOf), ...extras?.tabs ?? []])].sort((a, b) => (a || Infinity) - (b || Infinity)), at = chapter ?? tabs[0] ?? 1; // 支線放最後
  const first = page === 1 && at > 0 && at === (tabs.find(n => n > 0) ?? at), days = p.clues.map(c => c[1]).filter(t => t > 0); // 書的最前面（扉頁的日期、序）只跟第一章的第一頁送；since＝記下第一條線索的時間
  const out = { chapter: at, ...name(at), ...(choose && { run: p.run }), ...(ends.length && { endings: ends }), page, more: false, ...daysLeft(text, p), chapters: tabs.map(n => ({ chapter: n, ...name(n), ...(done(n) && { done: true }) })), puzzles: puzzles.filter(z => pageOf(z) === at).map(z => ({ question: z.question ?? '', solved: solved(p, z) })), ...(first && text.preface?.length && { preface: text.preface, ...(text.prefaceBy && { prefaceBy: text.prefaceBy }) }), ...(first && days.length && { since: Math.min(...days) }), ...extras?.head(at, tabs), clues: [] };
  const room = BOOK_MAX - 256 - bytes(out); let n = 1, used = 0, rows = 0;
  for (const [id, , run] of mine) {
    const c = text.clues[id]; if (chapterOf(text, c) !== at) continue;
    const row = { id, name: c.name ?? '', page: c.page ?? '', hint: c.hint ?? '', ...from(text, p, id), ...(run !== p.run && { old: true }), ...extras?.row(id) };
    while (bytes(row) > room && row.page) row.page = row.page.slice(0, row.page.length >> 1); // 一條就超過整頁：只留得下的部分
    const size = bytes(row) + 1;
    if (rows && (rows === BOOK_ROWS || used + size > room)) { n++; used = 0; rows = 0; }
    if (n > page) { out.more = true; break; }
    if (n === page) out.clues.push(row);
    used += size; rows++;
  }
  return out;
}
// from：那個人的名字；自己想出來的是 null；分不出是誰就不寫（不能猜，猜錯等於說出還有誰會給）
function from(text, p, id) {
  const all = about(text).givers.get(id) ?? [], sure = all.filter(g => (g.ask ? wasAsked(p, g.npc, g.ask) : g.choice ? own(p.choices, g.choice) === g.option : false)), who = sure[0] ?? (all.length === 1 ? all[0] : null);
  return who ? { from: who.puzzle ? null : text.npcs[who.npc]?.name ?? '' } : {};
}

// ---- 頭上的記號、一點方向 ----
export const peopleOn = (text, map) => about(text).maps.get(map) ?? [];
export const mapsOf = (text, town) => [...about(text).maps].filter(([, people]) => people.some(n => text.townOf[n.id] === town)).map(([map]) => map); // 一座城的街上和室內
// 站在他面前一直問下去（不去找別人）會走到的樣子：問得到的題、新線索
function talkOut(text, id, p) {
  const npc = text.npcs[id], fresh = [], can = new Set(); let q = p, more = true;
  while (more) {
    more = false;
    for (const a of npc.asks ?? []) {
      if (can.has(a.id) || !canAsk(npc, a, q)) continue;
      can.add(a.id); more = true;
      const gives = (a.gives ?? []).filter(c => live(text.clues[c]) && !hasClue(q, c)); fresh.push(...gives);
      q = { ...q, asked: { ...q.asked, [id]: ((own(q.asked, id) ?? 0) | (1 << (Number(a.id.slice(1)) - 1))) >>> 0 }, clues: [...q.clues, ...gives.map(c => [c, 0, q.run])] };
    }
  }
  return { p: q, fresh, can };
}
// 'main'｜'side'｜null：現在去跟他說話，拿得到新線索（choose 開了的話，或遇得到還沒決定的選擇）才有。沒說過話不算、只有閒聊不算
export function markOf(text, id, p, { choose = true } = {}) {
  const a = about(text), npc = text.npcs[id], choices = choose ? a.choices.get(id) ?? [] : [];
  if (!choices.length && !(npc.asks ?? []).some(q => q.gives?.length)) return null;
  const end = talkOut(text, id, p), found = [...end.fresh.map(c => !a.side.has(c)), ...choices.filter(c => live(c) && own(p.choices, c.id) === undefined && meets(c.when, end.p, id)).map(c => c.side !== true)];
  return found.includes(true) ? 'main' : found.length ? 'side' : null;
}
// 這張地圖上誰有記號：{ 點擊寫法: 'main'｜'side' }。同一格有兩位時，有一位是主線就算主線
export function marksOn(text, map, p, options) {
  const on = {};
  for (const n of peopleOn(text, map)) { const mark = markOf(text, n.id, p, options); if (mark) for (const k of n.keys) if (on[k] !== 'main') on[k] = mark; }
  return on;
}

// 玩家要一點方向：只說城名，step 2 才說人名；不說線索、不說要問哪一題。here＝玩家現在的地圖；isOpen(編號)＝那位現在開放了沒；solve＝能不能把線索放在一起想
function guideCore(text, p, { step: depth, kind = 'main' }, { here, isOpen, solve: canSolve, choose: canChoose = true }) {
  const a = about(text), townOf = id => text.towns[text.townOf[id]]?.name ?? '', home = text.townOf[peopleOn(text, here)[0]?.id];
  const near = id => home !== undefined && text.townOf[id] === home, can = id => { const n = text.npcs[id], row = text.bind.rows[id]; return live(n) && row?.['狀態'] === '到得了'; };
  const main = Object.values(text.chapters).filter(live).sort((x, y) => x.chapter - y.chapter).map(c => text.puzzles[c.puzzle]).filter(live);
  const side = () => Object.values(text.puzzles).filter(z => live(z) && isSide(text, z) && z.needs.some(c => (a.givers.get(c) ?? []).some(g => g.npc && near(g.npc))));
  const left = (kind === 'side' ? side() : main).filter(z => !solved(p, z)); let closed = false, soon = false;
  const outs = new Map(), talked = id => { if (!outs.has(id)) outs.set(id, talkOut(text, id, p).can); return outs.get(id); };
  for (const z of left) {
    const seen = new Set(), found = [], todo = [{ clue: z.gives }]; let ready = false;
    const want = when => { for (const c of when?.has ?? []) todo.push({ clue: c }); };
    while (todo.length) {
      const { clue, npc, ask } = todo.pop(), key = clue ?? `${npc}.${ask}`; if (seen.has(key)) continue; seen.add(key);
      if (clue !== undefined) {
        if (hasClue(p, clue)) continue;
        for (const g of a.givers.get(clue) ?? []) {
          if (g.ask) todo.push({ npc: g.npc, ask: g.ask });
          else if (g.puzzle) { const { needs } = text.puzzles[g.puzzle]; if (needs.every(c => hasClue(p, c))) ready = true; for (const c of needs) todo.push({ clue: c }); }
        }
        continue;
      }
      if (!can(npc)) continue;
      if (talked(npc).has(ask)) { if (!wasAsked(p, npc, ask) || text.npcs[npc].asks.find(q => q.id === ask).gives?.some(c => !hasClue(p, c))) found.push(npc); continue; }
      for (let q = text.npcs[npc].asks.find(x => x.id === ask); q; q = text.npcs[npc].asks.find(x => x.id === q.after)) { // 還問不到：看缺什麼，往回找
        want(q.when); for (const ref of q.when?.asked ?? []) { const [who, other] = ref.includes('.') ? ref.split('.') : [npc, ref]; if (!wasAsked(p, who, other)) todo.push({ npc: who, ask: other }); }
      }
    }
    if (ready && canSolve) return { say: 'think' };
    if (ready) soon = true; // 線索夠了，但「放在一起想」還沒開：沒有別的事能做時要講清楚，不然像壞掉
    const open = found.filter(isOpen).sort((x, y) => near(y) - near(x) || (x < y ? -1 : x > y ? 1 : 0)); if (found.length > open.length) closed = true;
    if (open.length) return depth >= 2 ? { say: 'person', town: townOf(open[0]), name: text.npcs[open[0]].name ?? '', npc: open[0] } : { say: 'town', town: townOf(open[0]), npc: open[0] };
  }
  const wrote = p.endings.length && Object.values(text.npcs).some(n => (n.asks ?? []).some(q => q.ends === true && wasAsked(p, n.id, q.id))); // 走過的結局不分第幾輪，所以要看這一輪問過最後那一題沒
  if (!left.length && kind !== 'side' && main.length && !(canChoose ? wrote : p.endings.length)) return { say: canChoose && !text.later ? 'end' : 'soon' }; // 開著的章都解完了，後面還有
  return { say: soon ? 'soon' : closed ? 'closed' : 'none' };
}

export function guide(text, p, how, opts) { const { npc: _, ...rest } = guideCore(text, p, how, opts); return rest; }

// 手札的蝴蝶翅膀：下一位是誰、站在哪一格。跟 guide 同一條判斷（現在有新線索、開放中才算）；
// 沒有名字、沒有固定位置（會走動的人）就回 null。編號只留在伺服器，不送去網頁。
const keysOf = (text, id) => { const row = text.bind.rows[id]; return [row?.npc_id ?? '', ...(row?.['點擊位置'] ?? '').split(';').map(v => v.trim())].filter(Boolean); };
export const walksIn = (text, id, walks) => Boolean(walks) && keysOf(text, id).some(k => walks.who(k) >= 0);
export function nextPerson(text, p, kind, opts) {
  const r = guideCore(text, p, { step: 2, kind }, opts); if (r.say !== 'person' || !r.name) return null;
  const row = text.bind.rows[r.npc], spot = (row?.['點擊位置'] ?? '').split(';').map(v => /^([^:]+):[^:]+:(\d+),(\d+)$/.exec(v.trim())).find(m => m && m[1] === row['地圖']);
  const map = row?.['地圖'], me = { npc: r.npc, name: r.name, town: r.town, map, kind }, keys = keysOf(text, r.npc), walks = opts.roam?.(map), i = walks ? keys.map(walks.who).find(p => p >= 0) : undefined;
  if (i !== undefined) { const at = walks.at(i); return at ? { ...me, who: keys.find(k => walks.who(k) === i), ...at } : null; } // 會走動的人：伺服器照城鎮劇本算他落地那一刻在哪（有原位的也一樣）
  return spot ? { ...me, who: spot[0], x: Number(spot[2]), y: Number(spot[3]) } : null;
}
// 同一張地圖上和他同名的其他人
export const twinsOf = (text, id) => peopleOn(text, text.bind.rows[id]?.['地圖']).filter(n => n.id !== id && text.npcs[n.id].name === text.npcs[id].name);
// 落點：他旁邊 2 格、再 3 格走得到的格子，都不行才 1 格（passable 由伺服器那邊的地圖資料回答）；找不到回 null。先要他是最近的一位，再挑他走的方向前面、離他近、離同名和其他人遠的。walks：這座城會走動的人（npc-story.mjs）
export function besideCell(person, passable, text = null, walks = null) {
  const { map, npc, x: X, y: Y, next } = person, mine = text && walks ? keysOf(text, npc).map(walks.who).find(p => p >= 0) : undefined, seen = walks?.seen() ?? new Map();
  const spots = L => L.flatMap(n => { const i = walks ? keysOf(text, n.id).map(walks.who).find(p => p >= 0) : undefined; if (i !== undefined) return i !== mine && seen.has(i) ? [seen.get(i)] : []; return keysOf(text, n.id).map(k => /^([^:]+):[^:]+:(\d+),(\d+)$/.exec(k)).filter(m => m?.[1] === map).map(m => [Number(m[2]), Number(m[3])]); });
  const others = text ? spots(peopleOn(text, map).filter(n => n.id !== npc)) : [], twins = text ? spots(twinsOf(text, npc)) : [], cells = [], gap = (L, x, y) => L.reduce((n, [p, q]) => Math.min(n, (p - x) ** 2 + (q - y) ** 2), 1e9);
  for (const [n, r] of [2, 3, 1].entries()) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const x = Math.round(X) + dx, y = Math.round(Y) + dy, d = (x - X) ** 2 + (y - Y) ** 2; if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !passable(map, x, y)) continue;
    const near = gap(others, x, y), ahead = next ? (next[0] - X) * (x - X) + (next[1] - Y) * (y - Y) : 0; cells.push([near > d ? 0 : 1, n, ahead > 0 ? 0 : 1, d, -gap(twins, x, y), -near, x, y]);
  }
  const [best] = cells.sort((a, b) => { const k = a.findIndex((v, n) => v !== b[n]); return k < 0 ? 0 : a[k] - b[k]; }); return best ? { x: best[6], y: best[7] } : null;
}
// 旁白輪著用：第 turn 次該念第幾句。每一圈把全部念完、順序打散，圈和圈之間也不會連著同一句。seed：每個角色的順序不一樣
export function lineAt(count, turn, seed = 0) {
  if (count < 3) return turn % Math.max(1, count);
  const lap = Math.floor(turn / count), mix = i => { let h = Math.imul(seed ^ Math.imul(lap + 1, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); return (h ^ (h >>> 13)) >>> 0; };
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => mix(a) - mix(b) || a - b);
  if (turn % count === 0 && lap > 0 && order[0] === lineAt(count, turn - 1, seed)) return order[1]; // 和上一圈最後一句同一句：跟第二句對調
  return turn % count === 1 && lap > 0 && order[0] === lineAt(count, turn - 2, seed) ? order[0] : order[turn % count];
}
