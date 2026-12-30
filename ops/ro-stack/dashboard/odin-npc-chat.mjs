// G8L-211 和 NPC 聊天的小窗（使用者 12/25）：他站在玩家面前時，按第六顆「要聊聊嗎」打開；打字或按住說話，他回一句話加一個表情。
// 只送「他是誰、玩家說了什麼」到 /api/social/npc，結果由既有的 social 推送帶回（同一個 commandId）；不問第二次、不輪詢。角色照常掛機，不送任何遊戲指令。
// 只在按下按鈕時載入（odin-greet-bar.mjs）。伺服器做的事：npc-chat.mjs。
import { acquireMicrophone, bindRecording, stopTracks } from './voice-recording.mjs';
import { applySoundVolume, audioPrefs, onAudioPrefs, soundOff } from './audio-prefs.mjs';
import { validCaptionStarts } from './npc-caption-timing.mjs';
import { npcClips } from './npc-clips.mjs';
import { askSound, lostBy, noteVoice, voiceElement } from './npc-voice-player.mjs';
import { sysLine } from './odin-npc-sys-lines.mjs';
import { createPatience } from './odin-chat-patience.mjs';

export const CHAT = Object.freeze({ idle: 15000, typing: 40000, part: 1800, answer: 14000, step: 32, keep: 5000, reach: 60, least: 400,
  live: 2000, gap: 6000, // 現場產生的聲音：最多等多久才先出字、下一段最多等多久
}); // 多久沒理他就走（字打到一半、鍵盤開著就多等）、不想聊時道別多留多久、等回話最久多久、逐字一個字幾毫秒、道別後留多久、按住時滑開幾點算取消、錄音最短
const MAX = 100, ROWS = 78, LINE = 44; // 一句最多幾個字；橫幅裡對話最高三行、最矮（和右邊兩顆鈕一樣高）幾點
// 表情代號（伺服器 npc-chat.mjs MOODS 同一份）→ RO 表情編號（emotion-contract.mjs）、動作（odin-town-greet.mjs）；臉的圖由橫幅給
export const MOODS = Object.freeze({ calm: [null, 'still'], happy: [18, 'hop'], surprise: [0, 'back'], shy: [40, 'still'], angry: [6, 'still'], sad: [28, 'still'], sleepy: [45, 'still'], effort: [27, 'hop'], yield: [4, 'back'] });
// 出錯時由他自己說（odin-npc-sys-lines.mjs），不出現系統字（使用者 12/25）；只有麥克風、瀏覽器的問題照實寫在小字
const ERRORS = { npc_chat_off: 'gone', npc_chat_closed: 'gone', npc_voice_limit: 'many', npc_voice_too_large: 'long', npc_chat_too_long: 'long', npc_voice_format: 'unheard' };

// 手機錄的（mp4／webm）→ 16 kHz、16 位元、單聲道 WAV；離線解碼器會直接換好取樣率
export async function toWav(bytes, most = 15000, Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext) {
  const audio = await new Offline(1, 1, 16000).decodeAudioData(bytes), n = Math.min(audio.length, most * 16), all = Array.from({ length: audio.numberOfChannels }, (_, k) => audio.getChannelData(k));
  const v = new DataView(new ArrayBuffer(44 + n * 2)), put = (at, s) => { for (let k = 0; k < s.length; k++) v.setUint8(at + k, s.charCodeAt(k)); };
  put(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, n * 2, true);
  for (let k = 0; k < n; k++) { let s = 0; for (const c of all) s += c[k]; v.setInt16(44 + k * 2, Math.max(-1, Math.min(1, s / all.length)) * 32767, true); }
  return v.buffer;
}

// card：路過版橫幅（hero-card.mjs，已經滑入）：這裡的內容展開在它裡面，臉由它換；沒有（找不到臉）就自己畫一塊放進 home。城裡和野外同一套
// post(內容, 額外標頭)：送出，受理回 { commandId }；npc：{ id, name }；act(表情, 動作)：讓他演；stay(毫秒)：再留他多久，0＝可以走了；done({ why, low })：窗關了。why：x 按叉叉、no／mad 說了不想聊／生氣、bye 道別、end 聊完、idle 沒理他、lost 斷線、away 外面收的；low：玩家難過（這時不鬧他）；spoke：玩家回過話
// greeting：他主動開的窗（打倒天翼主角之後）。{ text, bye, urls: [第一句的錄音, 道別的錄音] }：這兩句是現成的，不問伺服器、不花錢；玩家真的回話才開始一場聊天。idle：多久沒理他就走（毫秒），沒給就照 CHAT.idle
export function openNpcChat({ npc, scene = null, post, act, stay, done = () => {}, voiceMs = 15000, card = null, home = document.querySelector('.odin-explore'), doc = document, win = window, uuid = () => crypto.randomUUID(), rules = CHAT, fixedVoice: recorded = false, liveVoice = false, voiceAudio = null, greeting = null, idle: patient = rules.idle }) {
  const fixedVoice = recorded || liveVoice; // 聽得到聲音的樣子：錄好的、現場產生的（liveVoice）都一樣
  const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const box = el('section', card ? 'odin-chat in-card' : 'odin-chat lg-over'), head = el('header'), left = el('small'), shut = el('button', '', '✕'), log = el('div', 'odin-chat-log'), note = el('p', 'odin-chat-note'), form = el('form'), mic = el('button', 'lg-key odin-chat-mic'), field = el('label', 'lg-field'), input = el('input'), go = el('button', 'lg-key', '送出'), asks = el('div', 'odin-chat-asks'); asks.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', `和${npc.name}聊天`); log.setAttribute('aria-live', 'polite'); shut.type = mic.type = 'button'; shut.setAttribute('aria-label', '不聊了'); mic.setAttribute('aria-label', '按住說話');
  if (fixedVoice) box.dataset.voice = 'on'; // 關著：不下載音檔，畫面和操作都照沒有語音的樣子
  mic.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 11a6 6 0 0 0 12 0M12 17v4"/></svg>';
  Object.assign(input, { type: 'text', maxLength: MAX, placeholder: '說點什麼…', autocomplete: 'off', enterKeyHint: 'send' }); input.setAttribute('aria-label', '要說的話');
  head.append(el('b', '', npc.name), left, shut); field.append(input); form.append(mic, field, go); const leave = new AbortController(), wait = createPatience({ doc, win, signal: leave.signal, late: () => { idling = true; if (greeting) farewell(); else void send({ op: 'bye', idle: true }); } }); box.append(head, log, note, asks, form, wait.bar); if (card) card.expand(box); else home.append(box);
  const scroll = () => { // 在橫幅裡：框照最後一來一往縮高（一行到三行）；一句就超過三行的，停在那句的開頭往下捲
    if (!card) { log.scrollTop = log.scrollHeight; return; } const all = [...log.children], last = all.at(-1); if (!last) return; const end = last.offsetTop + last.offsetHeight;
    if (fixedVoice && last.className === 'help') {
      const reply = all.findLast(p => p.className === 'npc') ?? last;
      const wanted = end - reply.offsetTop;
      log.style.height = `${wanted}px`;
      log.scrollTop = log.clientHeight >= wanted ? reply.offsetTop : last.offsetTop;
      more();
      return;
    }
    const from = all.findLast(p => p.className === 'me') ?? last, start = end - from.offsetTop <= ROWS ? from : all.findLast(p => p.className.startsWith('npc')) ?? last, tall = end - start.offsetTop, pad = Math.max(0, (LINE - tall) / 2); // 只有一行：上下留白，上一句才不會露半截
    if (pad) start.style.marginTop = last.style.marginBottom = `${pad}px`; log.style.height = `${Math.min(ROWS, tall + pad * 2)}px`; log.scrollTop = start.offsetTop - pad; more();
  };
  const more = () => { log.dataset.more = log.scrollTop + log.clientHeight < log.scrollHeight - 4 ? '1' : ''; }; if (card) log.addEventListener('scroll', more, { passive: true }); // 下面還有字：底邊漸淡，捲到底就消失
  const offer = list => { asks.replaceChildren(...list.slice(0, 3).map(text => { const b = el('button', 'lg-key', text); b.type = 'button'; b.addEventListener('click', () => ask(text)); return b; })); asks.hidden = !list.length; scroll(); }; // 備用對話時的三顆話題鈕
  let playback;
  let voiceEvents;
  let finishCaption;
  let closeTimer;
  let voiceGone; // 道別那句的聲音晚到又沒播成：不等了，照常走
  const speaker = () => (voiceAudio = voiceElement(win, voiceAudio)); // iPhone 換成直接解碼播放的，其他照舊是同一個 Audio
  const clips = fixedVoice ? npcClips(win) : null, soon = () => open && audible() && !doc.hidden && !win.navigator?.connection?.saveData; // 提前載：窗關了、靜音、背景、省流量都不載
  let live = null; // 現場產生的話（npc-live-voice.mjs）：一段一段推來，接著播
  const hush = () => { if (live && !live.over) void post({ commandId: uuid(), op: 'hush' }).catch(() => {}); stopVoice(); }; // 不聽了：伺服器也別再產生
  let muted = () => {}; // 「聲音已關」那顆鈕：收掉它
  const stopVoice = () => {
    muted(); live?.finish(); live = null;
    finishCaption?.();
    voiceEvents?.abort();
    playback?.pause();
    playback?.removeAttribute('src');
    playback = undefined;
  };
  const updateVoiceVolume = () => { if (!audible()) clips.cancel(); if (playback) applySoundVolume(playback, 0.35); if (live && !audible()) hush(); };
  const audible = () => { const p = audioPrefs(); return !p.muted && p.soundEnabled && p.soundVolume > 0 && p.masterVolume > 0; };
  const unsubscribeVoice = fixedVoice ? onAudioPrefs(updateVoiceVolume, win) : () => {};
  function playVoice({ text, audioUrl }, onReady, onLost) {
    stopVoice();
    if (!/[^\p{P}\s]/u.test(text) || !/^\/ro\/audio\/npc-fixed\/[a-f0-9]{64}\.ogg$/.test(audioUrl ?? '') || !win.Audio) return false;
    try {
      const audio = playback = speaker();
      if (!audio.canPlayType('audio/ogg; codecs=opus')) { stopVoice(); return false; }
      applySoundVolume(audio, 0.35);
      voiceEvents = new AbortController();
      const signal = voiceEvents.signal;
      if (audio.muted) { stopVoice(); return false; }
      const failed = error => { if (!signal.aborted) onLost(error); }, giveUp = setTimeout(failed, rules.gap); // 字先出完了還是等它，最多等這麼久
      signal.addEventListener('abort', () => clearTimeout(giveUp));
      audio.addEventListener('playing', () => { clearTimeout(giveUp); onReady(); }, { once: true, signal });
      audio.addEventListener('error', () => failed({ name: 'NotSupportedError' }), { once: true, signal });
      void clips.load(audioUrl).then(src => { if (signal.aborted) return; audio.clip = clips.blob(src); audio.src = src; return audio.play(); }).catch(failed);
      return true;
    } catch { stopVoice(); return false; }
  }
  // 現場的一句話。第一段夠快：字跟著聲音出來；太慢：字先全部顯示，聲音到了再播。show(p 的字)：交給它顯示
  function speech(id, ready) {
    const parts = [], events = new AbortController(), signal = events.signal; let at = -1, last = false, frame = 0, spans = null, gap = 0, late = false, out = 0; // late：字先出完了；out：出到第幾個字，出過的不收回去（長度晚一點才知道時，平均分的時刻會變）
    const wait = () => { clearTimeout(gap); gap = setTimeout(() => { noteVoice('lost'); me.finish(); }, rules.gap); }; // 下一段沒來（斷線）
    const reveal = count => { out = Math.max(out, count); if (spans) for (const [i, s] of spans.entries()) s.style.opacity = i < out ? '1' : '0'; };
    const guess = p => { // 沒有時間軸：照字數和標點平均分在聲音長度裡；長度還不知道先當一字 0.2 秒
      const w = (spans ?? []).slice(p.from, p.from + p.n).map(s => (/\p{P}/u.test(s.textContent) ? 1.5 : 1)), all = w.reduce((a, b) => a + b, 0), long = Number.isFinite(playback.duration) && playback.duration > 0 ? playback.duration : all * 0.2; let at = 0; return w.map(v => { const t = at / all * long; at += v; return t; });
    };
    const tick = () => { const p = parts[at]; if (!p || me.over) return; reveal(p.from + (p.starts ?? guess(p)).filter(t => t <= playback.currentTime).length); if (!playback.paused && !playback.ended) frame = win.requestAnimationFrame(tick); };
    function next() {
      const p = parts[at + 1]; if (!p) { if (last) me.finish(); else wait(); return; }
      clearTimeout(gap); at++; if (parts[at - 1]) win.URL.revokeObjectURL(parts[at - 1].url);
      const audio = playback = speaker(); applySoundVolume(audio, 0.35);
      if (at === 0) { audio.addEventListener('playing', () => noteVoice(late ? 'late' : 'played'), { once: true, signal }); audio.addEventListener('ended', () => { reveal(parts[at].from + parts[at].n); next(); }, { signal }); audio.addEventListener('error', () => { noteVoice('decode'); me.finish(); }, { signal }); audio.addEventListener('playing', () => { ready(); win.cancelAnimationFrame(frame); tick(); }, { signal }); }
      audio.clip = new win.Blob([Uint8Array.from(win.atob(p.audio), c => c.charCodeAt(0))], { type: 'audio/ogg' }); p.url = win.URL.createObjectURL(audio.clip); p.audio = null; audio.src = p.url; void audio.play().catch(error => { if (!me.over && parts[at] === p) { noteVoice(lostBy(error)); if (error.name !== 'FrozenError') { hush(); return; } reveal(p.from + p.n); ready(); next(); } }); // 聲音的時鐘停住、叫不醒：這一段只出字，下一段再試
    }
    const me = { id, over: false, done: null,
      add(p) { if (me.over) return; const idle = at === parts.length - 1 && (at < 0 || playback.ended); if (p.part === parts.length) { parts.push(p); last = p.part === p.of - 1; } else { last = true; noteVoice('lost'); } if (idle) next(); },
      show(list) { late = at < 0; if (at >= 0 && !me.over) { spans = list; reveal(0); tick(); } }, all() { reveal(Infinity); spans = null; },
      finish() { if (me.over) return; me.over = true; clearTimeout(gap); win.cancelAnimationFrame(frame); events.abort(); playback?.pause?.(); if (parts[at]) win.URL.revokeObjectURL(parts[at].url); me.all(); ready(); me.done?.(); } };
    wait(); return me;
  }
  const listen = () => liveVoice && audible() && !doc.hidden && Boolean(win.Audio) && Boolean(speaker().canPlayType('audio/ogg; codecs=opus'));
  let open = true, over = false, low = false, idling = false, waiting = null, rec = null, talkEnd = 0, entered = !greeting, spoke = false;
  const tip = text => { note.textContent = text; note.hidden = !text; scroll(); }; // 提示佔掉一行，對話要跟著捲到底
  const he = text => tip(npc.name + text); tip('');
  const paint = () => { const off = over || Boolean(waiting); go.disabled = off || !input.value.trim(); mic.disabled = off; asks.dataset.off = off ? 'yes' : 'no'; box.dataset.wait = waiting ? 'yes' : 'no'; };
  const alive = (read = 0) => { // 重新開始等他。read：他這句還要說多久；等回話、錄音時不倒數，字打到一半、鍵盤開著就多等
    if (over || idling) return; const t = performance.now(); if (read) talkEnd = t + read; const more = Math.max(0, talkEnd - t) + (input.value.trim() || home?.dataset.kb === '1' ? rules.typing - rules.idle : 0);
    stay(patient + more + rules.answer + 20000); if (waiting || rec) wait.hold(); else wait.start(patient, more);
  };
  let poked = 0; const poke = event => { const t = performance.now(); if (event.type === 'touchmove' && t - poked < 250) return; poked = t; alive(); }; // 在窗上點、捲都算理他；收成小條也是同一個外框
  for (const type of ['pointerdown', 'touchmove', 'wheel']) (box.closest?.('.hero-card') ?? box).addEventListener(type, poke, { capture: true, passive: true, signal: leave.signal });
  const tell = (text, url, end = false) => { const id = uuid(); waiting = { id, op: 'open' }; heard({ detail: { npcChat: { commandId: id, text, audioUrl: url, mood: end ? 'calm' : 'happy', ...(end && { end, left: 0 }) } } }); }; // 現成的一句：走伺服器推來的同一條路
  const farewell = () => { if (spoke) void post({ commandId: uuid(), op: 'bye' }).catch(() => {}); tell(greeting.bye, greeting.urls?.[1], true); };
  const enter = async () => { await post({ commandId: uuid(), op: 'open', quiet: true, npc: npc.id, ...scene }); entered = true; }; // 玩家第一次回話：這時才開始一場，開場白已經說過了
  const line = (who, text) => { const p = el('p', who, text); log.append(p); scroll(); return p; };
  function say(text, audio, timing) {
    const chars = [...text], p = line('npc', '');
    const spans = chars.map((c, index) => {
      const span = el('span', '', c);
      if (audio || live) span.style.animation = 'none';
      else span.style.animationDelay = `${index * rules.step}ms`;
      p.append(span);
      return span;
    });
    const showAll = () => { for (const span of spans) span.style.animation = 'none'; };
    if (live) { const mine = live; mine.show(spans); p.addEventListener('click', () => mine.all(), { once: true }); scroll(); return mine.over ? 0 : chars.length * 300; }
    if (audio && spans.length) {
      const starts = [0];
      for (let i = 1; i < chars.length; i++)
        starts.push(starts[i - 1] + (/\p{P}/u.test(chars[i - 1]) ? 1.5 : 1));
      const timed = validCaptionStarts(text, timing);
      const end = starts.at(-1), events = new AbortController();
      const startTime = audio.currentTime;
      let frame, visible = -1;
      const reveal = count => {
        if (visible === count) return;
        for (const [i, span] of spans.entries()) span.style.opacity = i < count ? '1' : '0';
        visible = count;
      };
      const update = () => {
        const duration = audio.duration - startTime;
        const elapsed = Math.max(0, audio.currentTime - startTime);
        const progress = Number.isFinite(duration) && duration > 0 ? elapsed / duration : 0;
        reveal(timed ? timing.filter(at => at <= audio.currentTime).length :
          starts.filter(at => at <= progress * end).length);
      };
      const tick = () => {
        update();
        if (!audio.paused && !audio.ended) frame = win.requestAnimationFrame(tick);
      };
      const resume = () => { win.cancelAnimationFrame(frame); tick(); };
      const finish = () => {
        events.abort();
        win.cancelAnimationFrame(frame);
        reveal(spans.length);
        if (finishCaption === finish) finishCaption = undefined;
      };
      finishCaption = finish;
      for (const event of ['timeupdate', 'durationchange', 'seeked'])
        audio.addEventListener(event, update, { signal: events.signal });
      audio.addEventListener('playing', resume, { signal: events.signal });
      for (const event of ['ended', 'error', 'pause', 'waiting'])
        audio.addEventListener(event, finish, { signal: events.signal });
      doc.addEventListener('visibilitychange', () => { if (doc.hidden) finish(); }, { signal: events.signal });
      p.addEventListener('click', finish, { once: true });
      tick();
    } else if (fixedVoice) p.addEventListener('click', showAll, { once: true });
    scroll();
    return audio && Number.isFinite(audio.duration)
      ? Math.max(0, (audio.duration - audio.currentTime) * 1000)
      : chars.length * rules.step;
  }
  const own = when => { tip(''); say(sysLine(npc.id, when)); };
  function close(after = 0, why = 'end') {
    if (!open) return; clearTimeout(closeTimer); const end = () => { if (!open) return; open = false; wait.stop(); clearTimeout(waiting?.timer); leave.abort(); clips?.cancel(); unsubscribeVoice(); hush(); win.removeEventListener('native:social', heard); win.visualViewport?.removeEventListener('resize', lift); if (!card) box.remove(); done({ why, low, spoke }); };
    over = true; wait.stop(); paint(); if (after) closeTimer = setTimeout(end, after); else end();
  }
  const bye = why => { stopVoice(); if (!over && entered) void post({ commandId: uuid(), op: 'bye' }).catch(() => {}); stay(0); close(0, why); };
  function result(r, why) { // 伺服器推來的那一句；沒等到就是 null
    const w = waiting; if (!w || !open) return; clearTimeout(w.timer); waiting = null; w.dots?.remove();
    if (r) mic.hidden = r.voice === false; // 備用對話時不收錄音
    if (r?.heard !== undefined) { if (r.heard) { input.value = r.heard; he('聽到的是這樣，對了就按送出'); } else own('unheard'); paint(); alive(); return; }
    if (!r && w.op === 'voice') { own(why ?? 'unheard'); paint(); alive(); return; } // 聽寫失敗：留在原地，還是可以打字
    if (!r) { if (w.op === 'say') { input.value = w.text; w.row?.remove(); } if (w.op !== 'say') { own('gone'); stay(4000); close(2500, idling ? 'idle' : 'lost'); return; } own(why ?? 'lost'); paint(); alive(); return; }
    const [emo, move] = MOODS[r.mood] ?? MOODS.calm; card?.face(MOODS[r.mood] ? r.mood : 'calm'); act(emo, move);
    const caption = say(r.text, live || w.late ? null : playback, r.captionStarts); // 話在小窗裡，頭上只冒表情
    if (r.help) line('help', r.help);
    low ||= r.low === true; offer(r.end ? [] : r.chips ?? []); if (!r.end && Array.isArray(r.next) && soon()) void clips?.ahead(r.next);
    tip(''); left.textContent = !r.end && r.left <= 3 ? '差不多要走了' : '';
    if (r.end) part(r, caption); else alive(caption);
    paint();
  }
  function part(r, caption) { // 道別那句說完才走
    const hold = r.leave || idling ? rules.part : rules.keep;
    const reason = idling ? 'idle' : r.leave ?? 'end';
    const audio = playback;
    if (live && !live.over) { // 說完才走
      const limit = Math.max(30000, caption + 2000); live.done = () => { if (open) close(hold, reason); }; stay(limit + hold + 2000); close(limit + hold, reason);
    } else if (audio && !audio.ended && !audio.error) {
      const limit = Math.max(30000, caption + 2000, [...r.text].length * 300 + 2000);
      const settle = () => { if (open && playback === audio) close(hold, reason); };
      voiceGone = () => { if (open) close(hold, reason); };
      for (const event of ['ended', 'error', 'pause']) // pause：來電、鎖螢幕停住的也算說完，不讓他站著等到上限
        audio.addEventListener(event, settle, { once: true, signal: voiceEvents.signal });
      stay(limit + hold + 2000);
      close(limit + hold, reason);
    } else {
      stay(caption + hold + 2000);
      close(caption + hold, reason);
    }
  }
  function unmute(r) { // 聲音關著說過的那一句：打開聲音就從頭說一次，字跟著聲音再走一遍
    muted = askSound(key => { note.replaceChildren(key); note.hidden = false; scroll(); }, () => {
      tip(''); if (!open || waiting) return; const old = [...log.children].findLast(p => p.className === 'npc');
      playVoice(r, () => { noteVoice('played'); const caption = say(r.text, playback, r.captionStarts); old?.replaceWith(log.lastElementChild); scroll(); if (r.end) part(r, caption); else alive(caption); }, error => { noteVoice(lostBy(error)); stopVoice(); });
    }, win, doc);
  }
  const heard = event => {
    const r = event.detail?.npcChat, w = waiting;
    if (typeof r?.live === 'object') { if (live?.id === r.commandId) live.add(r.live); return; }
    if (!r || !w || r.commandId !== w.id || w.held) return;
    w.held = true;
    clearTimeout(w.timer);
    const silent = !audible(), render = () => { if (waiting !== w || !open) return; result(r); if (fixedVoice && silent && soundOff() && r.audioUrl) unmute(r); };
    const lost = error => { noteVoice(lostBy(error)); stopVoice(); if (waiting === w) render(); else voiceGone?.(); };
    stopVoice(); voiceGone = undefined;
    if (r.help) { render(); return; }
    if (r.live === true && listen()) { live = speech(r.commandId, render); w.timer = setTimeout(render, rules.live); return; }
    if (fixedVoice && silent && r.audioUrl) noteVoice('silent');
    if (fixedVoice && !silent && r.audioUrl && playVoice(r, () => { noteVoice(w.late ? 'late' : 'played'); render(); }, lost)) {
      w.timer = setTimeout(() => { w.late = true; render(); }, 900); // 手機網路慢：字先出，聲音到了照播（使用者 12/30：有一些漏掉了；以前這時就整句不播）
    } else if (r.wait > 0) {
      w.timer = setTimeout(render, Math.min(r.wait, 1500));
    } else render();
  };
  async function send(body, extra) { // 先記住這一筆再送：推送可能比回應早到
    stopVoice(); if (!extra && listen()) body = { ...body, hear: true };
    const id = uuid(), w = waiting = { id, op: body.op ?? 'voice', text: body.text, timer: setTimeout(() => { if (waiting === w) result(null); }, rules.answer) };
    if (w.op === 'say') w.row = line('me', body.text); if (w.op !== 'voice') { w.dots = el('p', 'npc odin-chat-dots'); w.dots.append(el('i'), el('i'), el('i')); w.dots.setAttribute('aria-label', '想一下'); log.append(w.dots); scroll(); } else he('正在想你說了什麼…');
    paint(); if (!idling) wait.hold();
    try { if (w.op === 'say' || extra) { spoke = true; if (!entered) await enter(); } await post(extra ? body.wav : { commandId: id, ...body }, extra ? { ...extra, 'x-command-id': id } : null); }
    catch (error) { if (waiting !== w) return; const code = error?.code ?? error?.message; if (code === 'npc_chat_closed' || code === 'npc_chat_off') { clearTimeout(w.timer); waiting = null; w.dots?.remove(); own('gone'); stay(4000); close(2500, idling ? 'idle' : 'lost'); return; } result(null, ERRORS[code]); }
  }
  function ask(text) { if (!text || waiting || over) return; tip(''); alive(); void send({ op: 'say', text }); }
  form.addEventListener('submit', event => { event.preventDefault(); const text = input.value.trim(); if (!text || waiting || over) return; input.value = ''; ask(text); });
  input.addEventListener('input', () => { paint(); alive(); }); shut.addEventListener('click', () => bye('x'));
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) box.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 點窗不轉鏡頭、不走路

  async function record(event) { // 按住錄、放開送去轉文字、往上滑開取消
    if (rec || waiting || over) return; const Recorder = win.MediaRecorder; if (!win.navigator.mediaDevices?.getUserMedia || !Recorder) { tip('這個瀏覽器不能錄音，請用打字'); return; }
    const me = rec = { held: true, drop: false, y: event.clientY }; mic.dataset.on = 'yes'; he('在聽…說完就放開，往上滑取消'); alive();
    hush(); noteVoice('mic');
    let stream; try { stream = await acquireMicrophone(() => win.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }), { load: fn => fn() }); } catch { free(me); tip('沒有麥克風權限，請用打字'); return; }
    if (!me.held || !open) { stopTracks(stream); free(me); if (open) tip('可以說了，再按住一次'); return; } // 第一次問權限時手已經放開
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => Recorder.isTypeSupported?.(t)), chunks = [], r = new Recorder(stream, type ? { mimeType: type } : {}), from = performance.now();
    const life = bindRecording(r, stream, { signals: [leave.signal], onRelease: () => clearTimeout(me.timer), onMissingStop: () => { free(me); tip('錄音沒有完成，再說一次'); } });
    r.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    r.onstop = async () => { if (!life.finish()) return; const ms = performance.now() - from; free(me); if (me.drop || !open) { tip(''); return; } if (ms < rules.least) { tip('按住再說話'); return; }
      try { const wav = await toWav(await new Blob(chunks, { type: r.mimeType }).arrayBuffer(), voiceMs); if (open && !waiting) await send({ wav }, { 'content-type': 'audio/wav' }); } catch { own('unheard'); } };
    me.stop = life.stop; me.timer = setTimeout(life.stop, voiceMs); r.start();
  }
  function free(me) { if (rec === me) { rec = null; delete mic.dataset.on; if (open) alive(); } }
  const release = drop => { const me = rec; if (!me?.held) return; me.held = false; me.drop = drop; me.stop?.(); };
  mic.addEventListener('pointerdown', event => { event.preventDefault(); mic.setPointerCapture?.(event.pointerId); void record(event); });
  mic.addEventListener('pointerup', event => release(rec ? rec.y - event.clientY > rules.reach : false)); mic.addEventListener('pointercancel', () => release(true)); mic.addEventListener('contextmenu', event => event.preventDefault());

  const lift = () => { const was = home.dataset.kb, v = win.visualViewport, lost = v ? Math.max(0, win.innerHeight - v.height - v.offsetTop) : 0; home.dataset.kb = lost > 120 ? '1' : ''; home.style.setProperty('--kb', `${lost > 120 ? Math.round(lost) : 0}px`); if (card) scroll(); if (was !== undefined && was !== home.dataset.kb) alive(); }; // 手機鍵盤蓋住下面：往上讓（同 chat-room.mjs）
  win.visualViewport?.addEventListener('resize', lift); lift(); win.addEventListener('native:social', heard);
  if (fixedVoice) doc.addEventListener('visibilitychange', () => { if (doc.hidden) { clips.cancel(); if (liveVoice) hush(); } }, { signal: leave.signal });
  clips?.begin(); alive(); if (greeting) tell(greeting.text, greeting.urls?.[0]); else void send({ op: 'open', npc: npc.id, ...scene }); // scene：野外遇到的多帶 { where: 'field', beaten }
  return { close: () => { if (!open) return; if (!over) bye('away'); else if (playback) close(0, 'away'); }, state: () => ({ open, over, low, waiting: waiting?.op ?? null, recording: Boolean(rec) }) };
}
