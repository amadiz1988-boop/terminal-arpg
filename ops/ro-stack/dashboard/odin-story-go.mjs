// G8L-211 手札的彩蛋：「給我一點方向」問到第三次，旁白念一句，同一處浮出一片受祝福的蝴蝶翅膀，點了就飛到那個人旁邊。
// 去哪、給不給、念哪一句都由伺服器決定（op guide 第 3 步；彩虹橋只收「我要飛」）。翅膀是手札給的，不進背包、不扣道具。
// 沒聽完就飛走：飛的時候再補一句（createTrail）。不輪詢、沒有每格跑的程式：動畫全在 odin-story.css。
import { applySoundVolume, soundOff } from './audio-prefs.mjs';
import { npcClips } from './npc-clips.mjs';
import { voiceElement } from './npc-voice-player.mjs';
import { speak } from './odin-story-talk.mjs';

export const whom = r => `${r.twin ? '頭上有驚嘆號的' : ''}${r.name}`; // twin：同一張地圖還有同名的人
export const inside = r => (r.wait ? `他在屋裡，等一下就出來${r.wait > 1 ? `，大約 ${r.wait} 分鐘` : ''}。` : ''); // wait：還要幾分鐘
export const WING = Object.freeze({ show: 800, step: 32, read: 150, used: 2000, fade: 500, burst: 450, dust: 7 }); // 按下後幾毫秒開始浮現；逐字；沒有聲音時一個字算念多久；「使用了…」留多久；淡出；拍一下化成鱗粉多久、幾片
// 點下去的聲音＝原廠用蝴蝶翅膀回城的那一聲：物品 602 → itemskill AL_TELEPORT 3（rathena db/re/item_db_usable.yml:1086-1095）→ 離場 EF_TELEPORTATION／2（Legacy src/Engine/MapEngine/Entity.js:335,337）→ wav（src/DB/Effects/EffectTable.js:1681,6525）
export const FLAP = '/ro/client/fx/wav/effect/ef_teleportation.wav';
const LAYERS = ['ink', 'full', 'gold'], NAME = '受祝福的蝴蝶翅膀';

const BLOCKED = [['dead', '現在倒下了，起身之後再去。'], ['room', '聊天室中，先離開聊天室。'], ['mapChanging', '正在換地圖，等一下再按。'], ['ferry', '搭船中，下船之後再去。']];
export function blockedText(state) { // 現在不能飛的理由；能飛回 null
  if (!state) return '現在去不了，等一下再試。'; const left = Math.ceil(state.cooldownLeft ?? 0);
  return BLOCKED.find(([key]) => state[key])?.[1] ?? (left > 0 ? `剛飛過，再等 ${left} 秒。` : null);
}

// 念到第幾句：記在這台裝置，每個角色各記各的；伺服器照這個數字輪，全部念完一圈才會重複
export function wingTurns(win, id) {
  const key = `ro.story.wing.${id ?? ''}`; let at = {}; try { at = JSON.parse(win.localStorage.getItem(key)) ?? {}; } catch { /* 沒存過、不給存：從頭輪 */ }
  const n = k => (Number.isInteger(at[k]) && at[k] >= 0 && at[k] < 9999 ? at[k] : 0);
  return { now: () => ({ turn: n('wing'), hasty: n('hasty') }), next(k) { at = { ...at, [k]: n(k) + 1 }; try { win.localStorage.setItem(key, JSON.stringify(at)); } catch { /* 不給存 */ } } };
}

// 圖（--wing-*，私有素材）載到哪一層就畫哪一層；一張都沒有就只有字，一樣能點
const art = new Map();
function layer(page, name, win) {
  const [, , url] = /^url\((["']?)(.+)\1\)$/.exec(win.getComputedStyle(page).getPropertyValue(`--wing-${name}`).trim()) ?? []; if (!url) return Promise.reject(new Error('none'));
  if (!art.has(url)) { const img = new win.Image(); img.src = url; const got = img.decode(); art.set(url, got); got.catch(() => art.delete(url)); } return art.get(url);
}
export function warmWing(page, voice, win = window) { // 說出名字那一步就先載好
  for (const name of LAYERS) layer(page, name, win).catch(() => {}); if (voice && !soundOff()) Promise.resolve(npcClips(win).ahead([voice])).catch(() => {});
}
function picture(page, doc, win) {
  const box = doc.createElement('span'); box.className = 'story-wing-art'; box.setAttribute('aria-hidden', 'true');
  for (const name of LAYERS) layer(page, name, win).then(() => { const e = doc.createElement('i'); e.dataset.layer = name; box.append(e); box.dataset.has = '1'; }, () => {}); return box;
}

// 一句旁白寫在 into：字像墨水滲出來，跟著聲音走；聲音關著、載不到就只出字。heard()：聽完（看完）了沒
function narrate({ line, into, win, player, hush, now }) {
  let mode = 'text', audio = null; const at = now(), run = speak({ line: soundOff() ? { text: line.text } : line, into, win, step: WING.step, player: () => { mode = 'audio'; return (audio = player()); }, over: () => { mode = audio?.ended ? 'ended' : 'text'; hush(false); } });
  if (mode === 'audio') hush(true); // 居民的招呼先讓開
  return { stop: () => run.stop(), heard: () => mode === 'ended' || (mode === 'text' && now() - at >= [...line.text].length * WING.read) };
}

// 翅膀：r 伺服器給的 { name, line, hasty }；into 字幕寫在哪；since 按下去的時間。take(沒聽完？) → true 就是要飛了
export function createGift({ r, into, home, since, win, player, hush = () => {}, blocked, take, now = () => win.performance.now() }) {
  const doc = home.ownerDocument, page = home.closest('.story-book') ?? home, key = doc.createElement('button'), write = (tag, text) => { const e = doc.createElement(tag); e.textContent = text; return e; }; let busy = false, early = null;
  into.hidden = false; const voice = r.line ? (into.replaceChildren(), narrate({ line: r.line, into, win, player, hush, now })) : null;
  key.type = 'button'; key.className = 'story-wing'; key.style.setProperty('--wait', `${Math.max(0, Math.round(WING.show - (now() - since)))}ms`); const pic = picture(page, doc, win); key.append(pic, write('b', NAME), write('small', `去找${whom(r)}`)); home.append(key);
  key.addEventListener('click', async event => {
    event.stopPropagation(); if (busy) return; const no = blocked(); early ??= voice ? !voice.heard() : false; voice?.stop(); if (no) { into.textContent = no; return; }
    busy = true; const from = pic.getBoundingClientRect(); let go = false; try { go = await take(early); } finally { busy = false; } if (go) { busy = true; flap(win); burst(pic, from, doc); }
  });
  return { quiet: () => voice?.stop(), close() { voice?.stop(); key.remove(); } };
}

function flap(win) { if (soundOff()) return; const a = new win.Audio(FLAP); applySoundVolume(a, 0.2); a.play().then(() => win.roMediaVolume?.record(a), () => {}); } // 旁白是 0.35，壓在它下面
function burst(pic, at, doc) { // 拍一下，化成幾片金色鱗粉往上散。手札已經收了，所以掛在頁面上
  const box = doc.createElement('div'); box.className = 'story-wing-burst'; box.setAttribute('aria-hidden', 'true'); for (const k of ['left', 'top', 'width', 'height']) box.style.setProperty(k, `${at[k]}px`); box.append(pic);
  for (let i = 0; i < WING.dust; i++) { const e = doc.createElement('em'), side = i / (WING.dust - 1) - 0.5; e.style.setProperty('--x', `${Math.round(side * 150)}px`); e.style.setProperty('--y', `${-60 - (i * 37) % 50}px`); e.style.setProperty('--d', `${(i * 23) % 70}ms`); box.append(e); }
  doc.body.append(box); setTimeout(() => box.remove(), WING.burst + 100);
}

// 狩獵中先問：手札同一套的紙和墨色。cover(收掉它的函式或 null)：給手札的 Esc 用
export function askStop({ page, name, cover = () => {} }) {
  const doc = page.ownerDocument, el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; e.textContent = text; return e; };
  const veil = el('div', 'story-stop'), box = el('div', 'story-stop-box'), go = el('button', 'story-stop-key', '停下狩獵，飛過去'), no = el('button', 'story-stop-key', '先不要'), under = [...page.children], was = doc.activeElement;
  veil.setAttribute('role', 'alertdialog'); veil.setAttribute('aria-modal', 'true'); veil.setAttribute('aria-label', '會先停下狩獵'); go.type = no.type = 'button'; box.append(el('p', '', `去找${name}，會先停下狩獵。`), go, no); veil.append(box);
  for (const e of under) e.inert = true; page.append(veil); go.focus({ preventScroll: true });
  return new Promise(ok => { const end = yes => { cover(null); veil.remove(); for (const e of under) e.inert = false; if (!yes) was?.focus?.({ preventScroll: true }); ok(yes); }; cover(() => end(false)); go.addEventListener('click', () => end(true)); no.addEventListener('click', () => end(false)); });
}

// 飛到之後畫面下方中間那一條紙：「使用了受祝福的蝴蝶翅膀」，沒聽完就飛走的下面再接一句旁白。不擋操作；stop()：玩家去跟人說話，馬上收
export function createTrail({ doc, win, voice = () => null, hush = () => {} }) {
  let live = null, player = null; const stop = () => { live?.(); live = null; };
  function show(line = null) {
    stop(); const box = doc.createElement('div'), used = doc.createElement('small'), said = doc.createElement('p'), now = () => win.performance.now(); box.className = 'story-trail'; box.setAttribute('role', 'status'); used.textContent = `使用了${NAME}`; box.append(used); doc.body.append(box);
    let run = null, timer = 0; const bye = () => { run?.stop(); box.dataset.gone = '1'; timer = setTimeout(stop, WING.fade); }, wait = ms => { timer = setTimeout(() => { if (run && !run.heard()) wait(300); else bye(); }, ms); };
    live = () => { clearTimeout(timer); run?.stop(); box.remove(); };
    if (line) { box.append(said); run = narrate({ line, into: said, win, player: () => (player = voiceElement(win, player ?? voice())), hush, now }); } wait(WING.used);
  }
  return { show, stop };
}
