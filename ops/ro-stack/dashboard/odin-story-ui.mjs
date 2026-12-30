// G8L-211 劇情在探索畫面上的東西：和有劇情的人說話、新線索的一行提示、手札的入口。伺服器說這個帳號開著才載（app.js applyStory）；沒開什麼都不會有。
import { createStory } from './odin-story.mjs';
import { loadSprites } from './chat-emotes.mjs';
import { createStoryMarks, markIcon, markPicture } from './odin-story-marks.mjs';
import { REFUSED, openStoryTalk } from './odin-story-talk.mjs';
import { fetchSerif, openStoryBook, serifReady } from './odin-story-book.mjs';
import { npcFace, portraitOf } from './hero-card.mjs';
import { lookPicture } from './odin-look-picture.mjs';

const NOTE = 4200, BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; // 提示留多久；沒有人像的東西
const BOOK = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M12 6.2C10 4.7 7.3 4.2 4 4.5v13.3c3.3-.3 6 .2 8 1.7 2-1.5 4.7-2 8-1.7V4.5c-3.3-.3-6 .2-8 1.7Zm0 0v13.3"/></svg>';

// 手札裡的小人像。own：伺服器給他是哪一張（站著的居民：{ from } 或整份）；沒給就照 hero-card.mjs npcFace 找，外觀寫 ? 的只比地圖和座標；找不到回 null（只寫名字）
export function faceOf(F, key, own) {
  const { town = {}, look = {} } = F ?? {}, at = String(key ?? '').split(':'), k = at[1] === '?' ? Object.keys({ ...town, ...look._as }).find(n => { const p = n.split(':'); return p[0] === at[0] && p[2] === at[2]; }) : key;
  const f = k || own ? npcFace(k ?? '', { own, town, look: n => look[n] }) : null; return f ? portraitOf({ own: f })('own', 'calm', 'big') : null;
}
// 沒有人像、有外觀編號的人：從客戶端的走路圖拿正面站著那一格（和招呼用的同一種小人），小圖。真的要畫到他才抓；抓不到就只寫名字
export async function walkFace(key, doc = document, fetchImpl = globalThis.fetch) {
  const kind = String(key ?? '').split(':')[1]; if (!/^\d+$/.test(kind ?? '')) return null;
  const { default: names } = await import('./vendor/rbl/DB/Monsters/MonsterTable.js'); if (!Object.hasOwn(names, kind)) return null; const [{ default: SPR }, { default: ACT }] = await Promise.all([import('./vendor/rbl/Loaders/Sprite.js'), import('./vendor/rbl/Loaders/Action.js')]);
  const [spr, act] = await Promise.all(['spr', 'act'].map(async ext => { const r = await fetchImpl(`/ro/client/rbl/data/sprite/npc/${encodeURIComponent(names[kind].toLowerCase())}.${ext}`); if (!r.ok) throw new Error(`${ext} ${r.status}`); return r.arrayBuffer(); })); return lookPicture(new SPR(spr).compile(), new ACT(act), doc)?.url ?? null;
}
export const pageOf = r => ({ ...r.book, ...(r.film && { film: r.film }) }); // 翻開手札的結果：輪到要放的過場在書頁旁邊（r.film），一起交給手札
// post(body)、map()：同 createStory；layer()：探索層（沒有就不畫）；shelf()：手札的入口掛在哪，還沒打開的探索層也算；voice()：手勢裡解鎖過的播放器；faces()：人像名單 { town: town-faces, look: look-faces }（手札裡的小人像，第一次有人要畫才抓）；me()：自己的角色 { id, name }（手札扉頁、記住看到哪）；hush(開著)：對話時打招呼的聲音讓開
export function mountStory({ post, map, layer, shelf = layer, voice = () => null, hush = () => {}, faces = null, me = () => null, doc = document, win = window }) {
  let paint = null, latest = null, note = null, timer = 0, entry = null, book = null, fresh = false, album = null; const news = new Set(); // news：還沒翻開看過的新線索
  const story = createStory({ post, map, win, marks: m => { latest = m; paint?.set(m); door(); }, off: clear });
  function drop() { clearTimeout(timer); note?.remove(); note = null; }
  function say(title, hint = '', act = null) { // 一行提示，過幾秒自己收
    drop(); const home = layer(); if (!home) return; note = doc.createElement(act ? 'button' : 'div'); note.className = 'story-gained'; note.setAttribute('role', 'status'); if (act) { note.type = 'button'; note.addEventListener('click', () => { drop(); act(); }); }
    const b = doc.createElement('b'); b.textContent = title; note.append(b); if (hint) { const s = doc.createElement('span'); s.textContent = hint; note.append(s); } note.addEventListener('pointerdown', event => event.stopPropagation()); home.append(note); timer = setTimeout(drop, NOTE);
  }
  function door() { // 手札的入口：有新的一頁就亮一個小點，開過就沒有
    const want = story.on() && latest !== null, home = shelf(); if (!want || !home) { entry?.remove(); entry = null; return; }
    if (!entry) { entry = doc.createElement('button'); entry.type = 'button'; entry.className = 'story-open'; entry.innerHTML = `<i>${BOOK}</i>`; entry.addEventListener('pointerdown', event => event.stopPropagation()); entry.addEventListener('click', () => read()); fetchSerif(doc); }
    entry.setAttribute('aria-label', fresh ? '手札，有新的一頁' : '手札'); entry.dataset.fresh = fresh ? '1' : ''; if (entry.parentNode !== home) home.append(entry);
  }
  const face = (key, own) => (album ??= Promise.resolve(faces?.()).catch(() => { album = null; return null; })).then(F => faceOf(F, key, own) ?? walkFace(key, doc).catch(() => null));
  function read() { if (book || !story.on()) return; drop(); let shut = false; book = openStoryBook({ home: doc.body, face, me: me(), voice, hush, fresh: [...news], send: async (op, body) => { const r = await story.call(op, body); if (op === 'solve' && shut && r.gained?.length) gained(r.gained); /* 等的時候關了手札：一樣說多了一頁 */ return op === 'book' ? pageOf(r) : op === 'guide' ? r.guide : r; }, solve: () => story.solve(), icon: kind => markIcon(kind, { sprites: loadSprites }), seen: () => { fresh = false; door(); }, done: () => { shut = true; book = null; news.clear(); } }); }
  async function film(f) { // 第一次看的過場：放完或跳過都記一次。載不到就算了，下次開手札伺服器會再給
    try { const [{ openStoryReplay }, serif] = await Promise.all([import('./odin-story-replay.mjs'), serifReady(doc, (f.lines ?? []).map(l => l?.text).join(''))]); await new Promise(ok => { openStoryReplay({ film: f, serif, home: doc.body, doc, win, leave: '跳過', done: ok }); }); } catch { return; } void story.call('seen', { film: f.id }).catch(() => {});
  }
  function gained(list) { fresh = true; for (const c of list) news.add(c.id); door(); say(`手札新增一頁：${list.map(c => c.name).join('、')}`, list.at(-1).hint, read); }
  function clear() { drop(); book?.close(); news.clear(); fresh = false; door(); }
  win.addEventListener('native:state', () => { story.sync(); door(); }); win.addEventListener('native:reenter', () => story.sync(true));
  return {
    on: story.on, has: story.has, find: story.find, marked: story.marked, opener: story.opener, allow(cap) { story.allow(cap); door(); },
    stage(stage) { if (!paint && stage?.story) { paint = stage.story(deps => createStoryMarks({ ...deps, picture: () => markPicture({ sprites: loadSprites }) })); paint.set(latest); } },
    async open({ key, id, sheet, card, stay, done }) { // 點了有劇情的人（odin-greet-bar.mjs）：問到第一句才開小窗；說不成就一行字
      const voiceAudio = voice(); let first; try { if (!card) throw Object.assign(new Error('no card'), { code: 'story_off' }); first = await story.call('open', story.target(key)); } catch (error) { say(REFUSED[error?.code] ?? '這位現在沒有回應，等一下再試'); throw error; }
      const blank = { color: '#6f7f9a', faces: { calm: BLANK } }, who = first.kind === 'thing' ? blank : sheet; if (!card.show({ id, name: first.name, ...(who && { who: { ...who, name: first.name } }) })) card.show({ id, name: first.name, who: { ...blank, name: first.name } });
      hush(true); return openStoryTalk({ npc: { id: first.npc, name: first.name }, first, send: story.call, card, stay, gained, film, voiceAudio, done: why => { hush(false); done(why); }, doc, win });
    },
    read, diagnostics: () => ({ ...story.diagnostics(), book: Boolean(book), fresh, marks: paint?.diagnostics() ?? null }),
  };
}
