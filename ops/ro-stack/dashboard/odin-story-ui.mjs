// G8L-211 劇情在探索畫面上的東西：和有劇情的人說話、新線索的一行提示、手札的入口。伺服器說這個帳號開著才載（app.js applyStory）；沒開什麼都不會有。
import { createStory } from './odin-story.mjs';
import { loadSprites } from './chat-emotes.mjs';
import { createStoryMarks, markPicture } from './odin-story-marks.mjs';
import { REFUSED, openStoryTalk } from './odin-story-talk.mjs';
import { fetchSerif, openStoryBook, serifReady } from './odin-story-book.mjs';
import { npcFace, portraitOf } from './hero-card.mjs';
import { blockedText, createTrail, inside, warmWing } from './odin-story-go.mjs';
import { storyDoor } from './odin-story-door.mjs';

const NOTE = 4200, BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; // 提示留多久；沒有人像的東西

// 手札裡的小人像。own：伺服器給他是哪一張（站著的居民：{ from } 或整份）；沒給就照 hero-card.mjs npcFace 找，外觀寫 ? 的只比地圖和座標；找不到回 null（只寫名字）
export function faceOf(F, key, own) {
  const { town = {}, look = {} } = F ?? {}, at = String(key ?? '').split(':'), k = at[1] === '?' ? Object.keys({ ...town, ...look._as }).find(n => { const p = n.split(':'); return p[0] === at[0] && p[2] === at[2]; }) : key;
  const f = k || own ? npcFace(k ?? '', { own, town, look: n => look[n] }) : null; return f ? portraitOf({ own: f })('own', 'calm', 'big') : null;
}
export const pageOf = r => ({ ...r.book, ...(r.film && { film: r.film }) }); // 翻開手札的結果：輪到要放的過場在書頁旁邊（r.film），一起交給手札
// post(body)、map()：同 createStory；layer()：探索層（沒有就不畫）；shelf()：手札的入口掛在哪，還沒打開的探索層也算；hall()：大廳左排（不在大廳就沒有），那裡也放一顆；voice()：手勢裡解鎖過的播放器；faces()：人像名單 { town: town-faces, look: look-faces }（手札裡的人像，第一次有人要畫才抓）；me()：自己的角色 { id, name }（手札扉頁、記住看到哪）；hush(開著)：對話時打招呼的聲音讓開
export function mountStory({ post, map, layer, shelf = layer, hall = () => null, voice = () => null, hush = () => {}, faces = null, me = () => null, travel = null, doc = document, win = window }) { // travel：手札的蝴蝶翅膀 { state() 現在能不能飛, fly(主線或支線) → 到了才完成的 Promise }（app.js）
  let paint = null, latest = null, note = null, timer = 0, entry = null, lobby = null, book = null, album = null; const news = new Set(); // news：還沒翻開看過的新線索
  const story = createStory({ post, map, win, marks: m => { latest = m; paint?.set(m); door(); }, off: clear });
  const trail = createTrail({ doc, win, voice, hush }); let dot = [], stood = false, looked = 0; // trail：飛走之後畫面下方那一條字；dot：「就在這張地圖上」時小地圖亮的那一點
  const wing = travel && { blocked: () => blockedText(travel.state()), hunting: () => travel.state()?.hunting === true, warm: (page, url) => warmWing(page, url, win), near: spot => { stood = false; dot = spot ? [{ ...spot, color: '#ffc93d', state: 'live' }] : []; },
    async fly(kind, hasty, spot) { try { await travel.fly(kind); } catch (error) { say(error?.message || '現在去不了，等一下再試'); return; } if (spot) wing.near(spot); /* 到了小地圖亮他的點 */ if (spot?.wait) say(inside(spot)); trail.show(hasty); } };
  function dotNow(where) { // 小地圖那一點跟著他走：小地圖自己要畫的時候才問，半秒最多一次；走了一格才換新的一份
    const d = dot[0]; if (d?.map !== where) return null; const t = win.performance.now(); if (d.who === undefined || t - looked < 500) return dot; looked = t;
    const at = paint?.spot?.(d.who), x = Math.round(at?.x ?? d.x), y = Math.round(at?.y ?? d.y); if (x !== d.x || y !== d.y) dot = [{ ...d, x, y }]; return dot;
  }
  function drop() { clearTimeout(timer); note?.remove(); note = null; }
  function say(title, hint = '', act = null) { // 一行提示，過幾秒自己收
    drop(); const home = layer() ?? doc.body; /* 奧丁之眼關著、在大廳：畫面上方照樣說 */ note = doc.createElement(act ? 'button' : 'div'); note.className = 'story-gained'; note.setAttribute('role', 'status'); if (act) { note.type = 'button'; note.addEventListener('click', () => { drop(); act(); }); }
    const b = doc.createElement('b'); b.textContent = title; note.append(b); if (hint) { const s = doc.createElement('span'); s.textContent = hint; note.append(s); } note.addEventListener('pointerdown', event => event.stopPropagation()); home.append(note); timer = setTimeout(drop, NOTE);
  }
  function door() { // 手札的入口（odin-story-door.mjs）：劇情開著就在，這張圖有沒有劇情（latest）都一樣，不然在狩獵地圖、世界樹就找不到手札
    const want = story.on(); if (want && !entry) { entry = storyDoor({ doc, win, read, me }); lobby = storyDoor({ doc, win, read, me, hall: true }); fetchSerif(doc); }
    for (const [d, home, place] of [[entry, want && shelf(), map()], [lobby, want && hall(), 'lobby']]) { if (!home) { d?.remove(); continue; } if (d.el.parentNode !== home) { home.append(d.el); d.dress(); } d.enter(place); } // 看不到的那一顆不動（enter）
  }
  const face = (key, own) => (album ??= Promise.resolve(faces?.()).catch(() => { album = null; return null; })).then(F => faceOf(F, key, own));
  function read() { if (book || !story.on()) return; drop(); entry?.opened(); lobby?.opened(); let shut = false; book = openStoryBook({ home: doc.body, face, me: me(), voice, hush, fresh: [...news], travel: wing, send: async (op, body) => { const r = await story.call(op, body); if (op === 'solve' && shut && r.gained?.length) gained(r.gained); /* 等的時候關了手札：一樣說多了一頁 */ return op === 'book' ? pageOf(r) : op === 'guide' ? r.guide : r; }, solve: () => story.solve(), done: () => { shut = true; book = null; news.clear(); } }); }
  async function film(f) { // 第一次看的過場：放完或跳過都記一次。載不到就算了，下次開手札伺服器會再給
    try { const [{ openStoryReplay }, serif] = await Promise.all([import('./odin-story-replay.mjs'), serifReady(doc, (f.lines ?? []).map(l => l?.text).join(''))]); await new Promise(ok => { openStoryReplay({ film: f, serif, home: doc.body, doc, win, leave: '跳過', done: ok }); }); } catch { return; } void story.call('seen', { film: f.id }).catch(() => {});
  }
  function gained(list) { for (const c of list) news.add(c.id); (lobby?.el.isConnected ? lobby : entry)?.got(doc.querySelector?.('.odin-story')); say(`手札新增一頁：${list.map(c => c.name).join('、')}`, list.at(-1).hint, read); }
  function clear() { drop(); trail.stop(); dot = []; book?.close(); news.clear(); door(); }
  win.addEventListener('native:state', () => { story.sync(); door(); if (dot.length) { if (map() === dot[0].map) stood = true; else if (stood) dot = []; } }); win.addEventListener('lobby:controls', door); win.addEventListener('native:reenter', () => story.sync(true));
  return {
    on: story.on, has: story.has, find: story.find, marked: story.marked, opener: story.opener, allow(cap) { story.allow(cap); door(); },
    stage(stage) { if (!paint && stage?.story) { paint = stage.story(deps => createStoryMarks({ ...deps, picture: () => markPicture({ sprites: loadSprites }) })); paint.set(latest); } },
    async open({ key, id, sheet, card, stay, done }) { // 點了有劇情的人（odin-greet-bar.mjs）：問到第一句才開小窗；說不成就一行字
      trail.stop(); if (dot.length && story.find(dot[0].who) === story.find(key)) dot = []; const voiceAudio = voice(); let first; try { if (!card) throw Object.assign(new Error('no card'), { code: 'story_off' }); first = await story.call('open', story.target(key)); } catch (error) { say(REFUSED[error?.code] ?? '這位現在沒有回應，等一下再試'); throw error; }
      const blank = { color: '#6f7f9a', faces: { calm: BLANK } }, who = first.kind === 'thing' ? blank : sheet; if (!card.show({ id, name: first.name, ...(who && { who: { ...who, name: first.name } }) })) card.show({ id, name: first.name, who: { ...blank, name: first.name } });
      hush(true); return openStoryTalk({ npc: { id: first.npc, name: first.name }, first, send: (op, body) => { const r = story.call(op, body); if (op === 'bye') r.then(a => { if (a.twin) say('你要找的是另一位，頭上有驚嘆號。'); }, () => {}); return r; }, card, stay, gained, film, voiceAudio, done: why => { hush(false); done(why); }, doc, win });
    },
    read, quiet: () => trail.stop(), minimapMark: dotNow, diagnostics: () => ({ ...story.diagnostics(), book: Boolean(book), marks: paint?.diagnostics() ?? null }),
  };
}
