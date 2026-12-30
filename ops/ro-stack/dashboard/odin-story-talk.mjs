// G8L-211 劇情對話的小窗（使用者 12/30：主線、支線先做選項，不自由聊天）：他說一句、下面幾個問題，按了才問下一句。站在人像橫幅（hero-card.mjs 聊天版）裡，沒有打字框、沒有錄音。
// 要問什麼、回什麼都由伺服器決定（接口：open／ask／bye），這裡只照畫。字和固定語音一起出來；不能播就逐字出來。不送任何遊戲指令：掛機中的角色照掛機。
import { applySoundVolume, onAudioPrefs, soundOff } from './audio-prefs.mjs';
import { validCaptionStarts } from './npc-caption-timing.mjs';
import { npcClips } from './npc-clips.mjs';
import { openStoryChoice, openStoryEnding } from './odin-story-choice.mjs';
import { askSound, lostBy, noteVoice, voiceElement } from './npc-voice-player.mjs';

export const TALK = Object.freeze({ step: 32, late: 900, gap: 6000, idle: 180000, keep: 6 }); // 逐字一個字幾毫秒、聲音晚多久字先出、晚多久就不等了、多久沒動作自己收、同一窗最多記幾句（收成小條用最後一句）
export const REFUSED = Object.freeze({ story_far: '走近一點再說', story_locked: '現在還問不了這個', story_busy: '等他說完', story_off: '這位現在不方便說話', story_npc_unknown: '這位現在不方便說話', story_chosen: '這件事你已經決定了' });
const LOST = '剛剛沒接上，想問的話再按一次', met = new Map(); // met：這一頁裡每個人給過哪些問題（下次多出來的就是線索帶來的）

// 一份問題清單 → 畫的順序：新的在最上面，問過的沉到最下面；had：上一次給過的編號（null＝第一次見，不標新）
export function askRows(asks, had) {
  const rows = asks.map(a => ({ ...a, fresh: had !== null && !a.asked && !had.has(a.id) })), rank = a => (a.asked ? 2 : a.fresh ? 0 : 1);
  return rows.map((a, i) => [a, i]).toSorted((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([a]) => a);
}

export const SPOKEN = /^\/(?:ro\/audio\/npc-fixed|api\/story\/media)\/[a-f0-9]{64}\.ogg$/; // 有錄音的網址
// 一句話：字和聲音一起出。回 { all() 全部顯示, stop() 不聽了 }；over()：唸完、停掉或沒接上
export function speak({ line, into, win, step, player, over = () => {} }) {
  const doc = into.ownerDocument, chars = [...line.text], spans = chars.map((c, i) => { const s = doc.createElement('span'); s.textContent = c; s.style.animationDelay = `${i * step}ms`; return s; });
  const events = new AbortController(), { signal } = events; let audio = null, frame = 0, off = () => {};
  const show = () => { if (!into.childNodes.length) into.append(...spans); }, all = () => { win.cancelAnimationFrame(frame); show(); for (const s of spans) { s.style.animation = 'none'; s.style.opacity = '1'; } };
  const stop = () => { if (signal.aborted) return; events.abort(); off(); win.cancelAnimationFrame(frame); audio?.pause(); audio?.removeAttribute('src'); };
  if (line.audioUrl && soundOff()) { // 字照出；下面一顆鈕，打開聲音就從頭說這句
    noteVoice('silent'); show(); let next = null; const end = askSound(key => into.after(key), () => { into.replaceChildren(); next = speak({ line, into, win, step, player, over }); }, win);
    return { all: () => (next ? next.all() : all()), stop: () => { end(); if (next) next.stop(); else stop(); } };
  }
  if (!SPOKEN.test(line.audioUrl ?? '') || !win.Audio) { show(); return { all, stop }; }
  audio = player(); if (!audio.canPlayType('audio/ogg; codecs=opus') || audio.muted) { audio = null; show(); return { all, stop }; }
  const clips = npcClips(win), starts = validCaptionStarts(line.text, line.captionStarts) ? line.captionStarts : null; let shown = false;
  const lost = error => { if (signal.aborted) return; noteVoice(lostBy(error)); if (!shown) show(); else all(); stop(); };
  const late = setTimeout(() => { shown = true; show(); }, TALK.late);
  const never = setTimeout(lost, TALK.gap, { name: 'NotSupportedError' }); signal.addEventListener('abort', () => { clearTimeout(late); clearTimeout(never); clips.cancel(); over(); });
  const tick = () => { const t = audio.currentTime, long = audio.duration, n = starts ? starts.filter(at => at <= t).length : Number.isFinite(long) && long > 0 ? Math.ceil(t / long * spans.length) : spans.length; for (const [i, s] of spans.entries()) s.style.opacity = i < n ? '1' : '0'; if (!audio.paused && !audio.ended) frame = win.requestAnimationFrame(tick); };
  audio.addEventListener('playing', () => { clearTimeout(late); clearTimeout(never); noteVoice(shown ? 'late' : 'played'); if (shown) return; shown = true; for (const s of spans) s.style.animation = 'none'; show(); tick(); }, { once: true, signal }); // 字已經先出了就不倒回去
  audio.addEventListener('ended', () => { all(); over(); }, { once: true, signal }); audio.addEventListener('error', () => lost({ name: 'NotSupportedError' }), { once: true, signal });
  applySoundVolume(audio, 0.35); off = onAudioPrefs(() => applySoundVolume(audio, 0.35), win); clips.begin?.();
  void clips.load(line.audioUrl).then(src => { if (signal.aborted) return; audio.clip = clips.blob(src); audio.src = src; return audio.play(); }).catch(lost);
  return { all, stop };
}

// npc { id, name }；first：open 的結果；send(op, 欄位) → 結果（Promise，被回絕時丟 { code }）；card：hero-card 的 card（沒有人像的 thing 也用它，只是沒有臉）；gained(線索們)；film(過場) → 放完或跳過的 Promise；done(原因) 收掉之後；voiceAudio：手勢裡解鎖過的播放器
export function openStoryTalk({ npc, first, send, card, stay = () => {}, gained = () => {}, film = null, done = () => {}, voiceAudio = null, doc = document, win = window, rules = TALK }) {
  const el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; }, key = (cls, text) => Object.assign(el('button', cls, text), { type: 'button' });
  const box = el('section', 'odin-chat odin-story'), head = el('header', ''), log = el('div', 'odin-story-say'), note = el('p', 'odin-story-note'), list = el('div', 'odin-story-asks'), leave = key('odin-story-bye', '先這樣');
  const thing = first.kind === 'thing'; box.dataset.kind = first.kind ?? 'person'; box.setAttribute('aria-label', thing ? '看到的東西' : `和${npc.name}說話`); head.append(el('b', '', thing ? '' : npc.name), key('', '✕')); box.append(head, log, note, list, leave); note.hidden = true; note.setAttribute('role', 'status');
  let open = true, busy = false, voice = null, timer = 0, veil = null;
  const tip = text => { note.textContent = text; note.hidden = !text; }, alive = () => { clearTimeout(timer); stay(rules.idle + 15000); timer = setTimeout(() => close('idle'), rules.idle); };
  const more = () => { list.dataset.more = list.scrollTop + list.clientHeight < list.scrollHeight - 6 ? '1' : ''; };
  function say(line) { // 一句換一句：舊的不留（要回頭看，去手札）
    voice?.stop(); const p = el('p', 'npc'); p.dataset.line = line.id ?? ''; log.replaceChildren(p); log.scrollTop = 0; voice = speak({ line, into: p, win, player: () => (voiceAudio = voiceElement(win, voiceAudio)), step: rules.step }); card.face(line.mood ?? 'calm');
  }
  function offer(asks) {
    const had = met.get(npc.id) ?? null, rows = askRows(asks, had); met.set(npc.id, new Set([...(had ?? []), ...asks.map(a => a.id)]));
    list.replaceChildren(...rows.map(a => { const b = key('odin-story-ask', a.ask); b.dataset.ask = a.id; if (a.asked) { b.dataset.asked = '1'; b.setAttribute('aria-label', `${a.ask}（問過了）`); } if (a.fresh) { b.dataset.fresh = '1'; b.prepend(el('i', '', '新')); } b.addEventListener('click', () => void ask(a.id, b)); return b; })); list.scrollTop = 0; more();
  }
  function take(r) { say(r.line); if (r.choice || r.ending || (r.film && film)) follow(r); else offer(r.asks ?? []); if (r.gained?.length) gained(r.gained); }
  function follow(r) { // 接著是過場、關鍵選擇或結局：先讓他把這句說完，按了才往下
    const b = key('odin-story-ask odin-story-next', thing ? '繼續看' : '聽下去'); list.replaceChildren(b); list.scrollTop = 0; more();
    b.addEventListener('click', async () => { if (!open || busy || veil?.on()) return; alive(); voice?.stop();
      if (r.film && film) { busy = true; await film(r.film); busy = false; if (open) alive(); if (!r.choice && !r.ending) { if (open) offer(r.asks ?? []); return; } if (!open && !r.ending) return; } // 過場先放；放的時候小窗被收掉，結局照樣要給
      if (r.ending) { if (open) offer(r.asks ?? []); openStoryEnding({ ending: r.ending, home: doc.body, doc, win }); return; } // 結局不跟著小窗收：按「繼續」才關
      veil = openStoryChoice({ choice: r.choice, name: thing ? '' : npc.name, home: doc.body, doc, win, words: REFUSED, pick: option => { alive(); return send('choose', { choice: r.choice.id, option }); }, done: next => { if (!open || !next) return; if (next.refused) { offer(r.asks ?? []); tip(REFUSED[next.refused] ?? LOST); } else { tip(''); take(next); } } }); });
  }
  async function ask(id, b) {
    if (busy || !open) return; busy = true; tip(''); alive(); box.dataset.busy = '1'; b.dataset.on = '1'; voice?.stop();
    try { const r = await send('ask', { npc: npc.id, ask: id }); if (open) take(r); }
    catch (error) { if (open) { voice?.all(); tip(REFUSED[error?.code] ?? LOST); } }
    finally { busy = false; delete box.dataset.busy; delete b.dataset.on; }
  }
  function close(why = 'x') { if (!open) return; open = false; clearTimeout(timer); voice?.stop(); veil?.close(); if (why !== 'off') void send('bye', { npc: npc.id }).catch(() => {}); done(why); }
  leave.addEventListener('click', () => close('x')); head.querySelector('button').addEventListener('click', () => close('x')); log.addEventListener('click', () => voice?.all()); list.addEventListener('scroll', more, { passive: true });
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) box.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 點窗不轉鏡頭、不走路
  card.expand(box); take(first); alive(); win.requestAnimationFrame(more);
  return { close, state: () => ({ open, busy, npc: npc.id }) };
}
