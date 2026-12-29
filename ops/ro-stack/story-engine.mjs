// G8L-211 NPC 劇情引擎：純函式。輸入「文本、進度、指令、現在時間」，輸出新進度、要推的內容、要寫的東西；不碰網路、時鐘、資料庫，不改輸入。
// 沒解鎖的選項、沒拿到的線索、沒走到的結局一個字都不能出現在 push 裡，也不說還有幾個沒解鎖。
import { endingOf, hasClue, meets, wasAsked } from './story-text.mjs';

export const REPLY_MAX = 8 * 1024, BOOK_MAX = 16 * 1024, BOOK_ROWS = 40;
const live = v => v !== undefined && v !== null && v.retired !== true, own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const bytes = v => Buffer.byteLength(JSON.stringify(v)), prefix = id => id.slice(0, 3);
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
  for (const [c, ps] of users) if (ps.every(p => isSide(text, p))) side.add(c);
  for (const p of puzzles) if (isSide(text, p)) side.add(p.gives);
  known.set(text, a = { givers, choices, side }); return a;
}
// 支線謎題＝第 1 章裡、不是那一章大謎題的。別的章也可以有兩題，那不是支線
const isSide = (text, p) => p.chapter === 1 && text.chapters[1]?.puzzle !== p.id;
const chapterOf = (text, clue) => (about(text).side.has(clue.id) ? 0 : clue.chapter);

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
  const push = { npc: npc.id, name: npc.name ?? '', ...rest }; // 太大先拿掉提示，手札裡看得到
  return bytes(push) > REPLY_MAX - 128 && push.gained.length ? { ...push, gained: push.gained.map(({ id, name }) => ({ id, name })) } : push;
};
const no = (error, more) => ({ error, ...(more && { push: more }) });

// 這個指令說的是哪一位；同一格有好幾位時照 turn 輪流
export function whoIs(text, command, turn = 0) {
  if (command.op === 'choose') return text.choices[command.choice]?.npc ?? null;
  const ids = command.spot !== undefined ? text.bind.at(command.spot) : [command.cast !== undefined ? text.bind.cast(command.cast) : command.npc];
  const here = ids.filter(id => live(text.npcs[id])); return here.length ? here[turn % here.length] : null;
}
// 判斷時要用到哪幾座城的「問過」（編號前三個字母）
export function townsFor(text, npcId) {
  const npc = text.npcs[npcId], whens = [...(npc.opens ?? []), ...(npc.asks ?? []), ...(npc.asks ?? []).flatMap(a => a.variants ?? []), ...(about(text).choices.get(npcId) ?? [])];
  return [...new Set([prefix(npcId), ...whens.flatMap(r => r.when?.asked ?? []).filter(r => r.includes('.')).map(prefix)])];
}
// 手札要寫「從誰那裡得到」：有好幾位會給同一條時，才需要知道問過誰
export function townsForBook(text, p) {
  return [...new Set(p.clues.map(([id]) => (about(text).givers.get(id) ?? []).filter(g => g.ask)).filter(g => g.length > 1).flat().map(g => prefix(g.npc)))];
}
// 進度裡這一版不認得的編號：留著，不顯示
export const strangers = (text, p) => [...p.clues.map(c => c[0]).filter(id => !text.clues[id]), ...Object.keys(p.choices).filter(id => !text.choices[id]), ...p.endings.filter(id => !text.endings[id]), ...Object.keys(p.asked).filter(id => !text.npcs[id])];

// 回 { progress, push, save, asked } 或 { error, push? }。save＝線索、選擇、結局有變，要寫好才能推；asked＝哪一位的「問過」變了，可以晚點寫
export function step(text, progress, command, now, turn = 0) {
  if (command.op === 'book') return { progress, push: { book: book(text, progress, command) }, save: false, asked: null };
  if (command.op === 'solve') return solve(text, progress, command.clues, now);
  if (command.op === 'choose' && own(progress.choices, command.choice) !== undefined) return no('story_chosen', { chosen: { id: command.choice, option: progress.choices[command.choice] } });
  const id = whoIs(text, command, turn), npc = id && text.npcs[id];
  if (!live(npc)) return no(command.op === 'choose' ? 'story_locked' : 'story_npc_unknown');
  if (command.op === 'open') {
    const o = (npc.opens ?? []).find(x => live(x) && meets(x.when, progress, id));
    return { progress, push: talk(npc, { line: o ? line(o.id, o, npc.mood) : line('open', { text: npc.open }, npc.mood), asks: menu(npc, progress), gained: [], ...offer(text, npc, progress) }), save: false, asked: null };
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
      const { p: next, gained } = gain(text, p, [z.gives], now); return { progress: next, push: { line: { text: z.text ?? '', mood: 'calm' }, gained }, save: true, asked: null };
    }
    if (!best || less + more < best.off) best = { off: less + more, less, more }; // 頁數對、順序不對是 0，最接近，所以不附數字
  }
  return no('story_no_link', best?.less ? { less: best.less } : best?.more ? { more: best.more } : undefined);
}

function book(text, p, { chapter, page = 1 }) {
  const mine = p.clues.filter(c => text.clues[c[0]]), puzzles = visible(text, p), pageOf = z => (isSide(text, z) ? 0 : z.chapter), has = new Set(mine.map(c => chapterOf(text, text.clues[c[0]])));
  const name = n => (has.has(n) && live(text.chapters[n]) ? { name: text.chapters[n].name ?? '' } : {}); // 還沒拿到任何一頁的章，不送章名
  const done = n => { const z = text.puzzles[text.chapters[n]?.puzzle]; return Boolean(z && solved(p, z)); };
  const tabs = [...new Set([...has, ...puzzles.map(pageOf)])].sort((a, b) => (a || Infinity) - (b || Infinity)), at = chapter ?? tabs[0] ?? 1; // 支線放最後
  const out = { chapter: at, ...name(at), page, more: false, chapters: tabs.map(n => ({ chapter: n, ...name(n), ...(done(n) && { done: true }) })), puzzles: puzzles.filter(z => pageOf(z) === at).map(z => ({ question: z.question ?? '', solved: solved(p, z) })), clues: [] };
  const room = BOOK_MAX - 256 - bytes(out); let n = 1, used = 0, rows = 0;
  for (const [id, , run] of mine) {
    const c = text.clues[id]; if (chapterOf(text, c) !== at) continue;
    const row = { id, name: c.name ?? '', page: c.page ?? '', hint: c.hint ?? '', ...from(text, p, id), ...(run !== p.run && { old: true }) };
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
