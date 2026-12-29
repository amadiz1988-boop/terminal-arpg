// G8L-291 居民跑來打招呼時出聲：頭上的話出現的那一刻，放同一位錄好的那一句。固定語音開著才載入（app.js）；聊天窗自己的聲音在 odin-npc-chat.mjs。
// 一次只有一個聲音：正在聊天、別的影音在播、別人正在說，就只出字；靜音、畫面在背景、還沒碰過畫面也是。要播的那一句才下載。
import { applySoundVolume, onAudioPrefs } from './audio-prefs.mjs';
import { npcClips } from './npc-clips.mjs';
import { lostBy, noteVoice, voiceElement } from './npc-voice-player.mjs';

export const VOICE = Object.freeze({ late: 2000, load: 3000 }); // 問伺服器超過多久就算了（話收掉時會自己停；使用者 12/30：有一些漏掉，900 → 2000）；開播最多等多久
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];

// ask(編號, 那句話) → { audioUrl } 或沒有；on()：這個帳號聽得到固定語音；silence()：一小段無聲的網址（iPhone 只准「在手勢裡播過的同一個元素」之後自己出聲）
export function createNpcVoice({ ask, on, silence, win = window, doc = document, rules = VOICE }) {
  let audio = null, ready = false, held = false, now = null, timer = 0;
  const stop = () => { win.clearTimeout(timer); if (now) { if (now.loading) npcClips(win).cancel(); now = null; audio.pause(); audio.removeAttribute('src'); } };
  const other = () => [...doc.querySelectorAll('audio:not(#bgm),video')].some(m => !m.paused && !m.ended && !m.muted);
  const may = () => { if (!ready || held || doc.hidden || !on() || other()) return false; applySoundVolume(audio, 0.35); return !audio.muted; };
  function unlock() {
    if (ready || !on()) return;
    audio ??= voiceElement(win); if (!audio.canPlayType('audio/ogg; codecs=opus')) return;
    audio.src = silence();
    void audio.play().then(() => { if (ready) return; ready = true; audio.pause(); for (const type of GESTURES) doc.removeEventListener(type, unlock, true); }, () => {}); // 被擋：下一次碰畫面再試
  }
  async function speak(id, text) { // id 空的＝別說了
    if (id === null) { stop(); return; }
    if (now && now.id !== String(id)) return;
    stop(); if (!/[^\p{P}\s]/u.test(text ?? '') || !may()) return;
    const mine = now = { id: String(id) };
    const clip = await Promise.race([Promise.resolve(ask(id, text)).catch(() => null), new Promise(done => { timer = win.setTimeout(() => { if (now === mine) noteVoice('lost'); done(); }, rules.late); })]); win.clearTimeout(timer);
    if (now !== mine) return;
    if (!/^\/ro\/audio\/npc-fixed\/[a-f0-9]{64}\.ogg$/.test(clip?.audioUrl ?? '') || !may()) { now = null; return; }
    timer = win.setTimeout(() => { noteVoice('lost'); stop(); }, rules.load); mine.loading = true;
    try { const src = await npcClips(win).load(clip.audioUrl); mine.loading = false; if (now !== mine) return; if (!may()) { stop(); return; } audio.clip = npcClips(win).blob(src); audio.src = src; await audio.play(); if (now === mine) { win.clearTimeout(timer); noteVoice('played'); } } catch (error) { mine.loading = false; if (now === mine) { stop(); noteVoice(lostBy(error)); } }
  }
  for (const type of GESTURES) doc.addEventListener(type, unlock, true);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) stop(); });
  doc.addEventListener('play', event => { if (event.target.id !== 'bgm' && !event.target.muted) stop(); }, true); // 別的影音開始播：讓它
  onAudioPrefs(() => { if (now && !may()) stop(); }, win);
  const ended = () => { if (audio && now && audio.ended) now = null; };
  return { unlock, stop, element: () => (ready ? audio : null), speak: (id, text) => { ended(); return speak(id, text); }, hold(value) { held = value; if (held) stop(); } };
}
