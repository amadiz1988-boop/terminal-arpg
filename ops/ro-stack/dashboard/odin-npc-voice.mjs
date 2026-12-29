// G8L-291 居民跑來打招呼時出聲：頭上的話出現的那一刻，放同一位錄好的那一句。固定語音開著才載入（app.js）；聊天窗自己的聲音在 odin-npc-chat.mjs。
// 一次只有一個聲音：正在聊天、別的影音在播、別人正在說，就只出字；靜音、畫面在背景、還沒碰過畫面也是。
// near：畫面上的人等一下會說的第一句先載好（使用者 12/30：點下去第一句沒聲音）；logo 階段是 odin-first-words.mjs 挑人，進遊戲後是 odin-town-greet.mjs，數量和大小照 npc-clips.mjs 的上限。
import { applySoundVolume, audioPrefs, onAudioPrefs } from './audio-prefs.mjs';
import { npcClips } from './npc-clips.mjs';
import { lostBy, noteVoice, voiceElement } from './npc-voice-player.mjs';

export const VOICE = Object.freeze({ late: 2000, load: 3000 }); // 問伺服器超過多久就算了（話收掉時會自己停；使用者 12/30：有一些漏掉，900 → 2000）；開播最多等多久
const OURS = /^\/ro\/audio\/npc-fixed\/[a-f0-9]{64}\.ogg$/, KEEP = 600000; // 問到的網址記多久：錄音補上了，最慢這麼久就聽得到
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];

// ask(編號, 那句話) → { audioUrl } 或沒有；on()：這個帳號聽得到固定語音；silence()：一小段無聲的網址（iPhone 只准「在手勢裡播過的同一個元素」之後自己出聲）
// askAll([[編號, 那句話], …]) → 一次問完，照順序的網址或 null；沒給就一句一句問
export function createNpcVoice({ ask, askAll = null, on, silence, win = window, doc = document, rules = VOICE }) {
  let audio = null, ready = false, opening = null, held = false, now = null, timer = 0, known = new Map(), since = 0, wanted = '';
  const stop = () => { win.clearTimeout(timer); if (now) { if (now.loading) npcClips(win).cancel(); now = null; audio.pause(); audio.removeAttribute('src'); } };
  const other = () => [...doc.querySelectorAll('audio:not(#bgm),video')].some(m => !m.paused && !m.ended && !m.muted);
  const may = () => { if (!ready || held || doc.hidden || !on() || other()) return false; applySoundVolume(audio, 0.35); return !audio.muted; };
  const note = (key, asked) => { const url = asked.then(u => (OURS.test(u ?? '') ? u : null)); known.set(key, url); url.catch(() => { if (known.get(key) === url) known.delete(key); }); return url; };
  const find = (id, text) => { // 這一句的錄音網址，沒有就是 null；同一句只問一次
    const t = performance.now(), key = `${id} ${text}`; if (t - since > KEEP || known.size > 200) { known.clear(); since = t; }
    return known.get(key) ?? note(key, new Promise(done => { done(ask(id, text)); }).then(clip => clip?.audioUrl));
  };
  const can = () => { const p = audioPrefs(); return on() && !held && !doc.hidden && !win.navigator?.connection?.saveData && !p.muted && p.soundEnabled && p.soundVolume > 0 && p.masterVolume > 0; }; // 先載：還沒碰過畫面也可以
  async function near(list) { // [[編號, 那句話], …] 最近的在前；空的＝都不用了。同一批不重來
    const mine = can() ? list.map(p => p.join(' ')).join('\n') : ''; if (mine === wanted) return; wanted = mine;
    const fresh = askAll && mine ? list.filter(([id, text]) => !known.has(`${id} ${text}`)) : [], all = fresh.length ? Promise.resolve().then(() => askAll(fresh)) : null; for (const [k, [id, text]] of fresh.entries()) note(`${id} ${text}`, all.then(urls => urls?.[k]));
    const urls = mine && await Promise.all(list.map(p => find(...p).catch(() => null))); if (wanted === mine) await npcClips(win).near(urls ? urls.filter(Boolean) : []);
  }
  function unlock() {
    if (ready || !on()) return;
    audio ??= voiceElement(win); if (!audio.canPlayType('audio/ogg; codecs=opus')) return;
    audio.src = silence();
    const mine = opening = audio.play().then(() => { if (ready) return; ready = true; audio.pause(); for (const type of GESTURES) doc.removeEventListener(type, unlock, true); }, () => {}).then(() => { if (opening === mine) opening = null; }); // 被擋：下一次碰畫面再試
  }
  async function speak(id, text) { // id 空的＝別說了
    if (id === null) { stop(); return; }
    if (now && now.id !== String(id)) return;
    stop(); if (!/[^\p{P}\s]/u.test(text ?? '')) return;
    const mine = now = { id: String(id) }; while (!ready && opening) await opening; if (now !== mine) return; // 進遊戲後第一次碰畫面就是點他：等聲音打開再說
    if (!may()) { now = null; return; } wanted = '';
    const url = await Promise.race([find(id, text).catch(() => null), new Promise(done => { timer = win.setTimeout(() => { if (now === mine) noteVoice('lost'); done(); }, rules.late); })]); win.clearTimeout(timer);
    if (now !== mine) return;
    if (!url || !may()) { now = null; return; }
    timer = win.setTimeout(() => { noteVoice('lost'); stop(); }, rules.load); mine.loading = true;
    try { const src = await npcClips(win).load(url); mine.loading = false; if (now !== mine) return; if (!may()) { stop(); return; } audio.clip = npcClips(win).blob(src); audio.src = src; await audio.play(); if (now === mine) { win.clearTimeout(timer); noteVoice('played'); } } catch (error) { mine.loading = false; if (now === mine) { stop(); noteVoice(lostBy(error)); } }
  }
  for (const type of GESTURES) doc.addEventListener(type, unlock, true);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) stop(); });
  doc.addEventListener('play', event => { if (event.target.id !== 'bgm' && !event.target.muted) stop(); }, true); // 別的影音開始播：讓它
  onAudioPrefs(() => { if (now && !may()) stop(); }, win);
  const ended = () => { if (audio && now && audio.ended) now = null; };
  return { unlock, stop, can, near, element: () => (ready ? audio : null), speak: (id, text) => { ended(); return speak(id, text); }, hold(value) { held = value; if (held) stop(); } };
}
