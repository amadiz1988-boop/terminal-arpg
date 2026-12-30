// G8L-211 NPC 語音在 iPhone 的播放器（使用者 2026-12-30：有字沒聲音、有些漏掉）。長得和 Audio 元素一樣，聊天窗和打招呼照舊用；能設音量的裝置直接給原本的 Audio，什麼都不變。
// iPhone（media-volume.js 有裝）：用頁面已經解鎖的 AudioContext 解碼播放——不需要手勢，音效拉桿也有效（WebKit bug 276813：Opus 走元素接增益，音量調不動）。
// 解不開、或 AudioContext 叫不醒，才退回同一個元素播。在手勢裡播無聲的那一下沒有 clip，固定走元素，把它解鎖。
// 用法：player.clip = Blob; player.src = 網址; await player.play()。CSP 不准 fetch blob:，所以要另外給 Blob。
import { onAudioPrefs, openSound, soundOff } from './audio-prefs.mjs';
const EVENTS = ['playing', 'pause', 'ended', 'error', 'timeupdate', 'durationchange', 'seeked', 'waiting'], WAKE = 400; // 叫醒 AudioContext 最多等幾毫秒
class VoicePlayer extends EventTarget {
  #win; #media; #run = null; #src = ''; #volume = 1; #muted = false; clip = null; // #run：這一次播放 { buffer, node, gain, from, media, over }
  constructor(win, media) {
    super(); this.#win = win; this.#media = media ?? new win.Audio();
    for (const type of EVENTS) this.#media.addEventListener(type, () => { if (this.#run?.media) this.dispatchEvent(new Event(type)); });
  }
  #level() { if (this.#run?.gain) this.#run.gain.gain.value = this.#muted ? 0 : this.#volume; this.#media.volume = this.#volume; this.#media.muted = this.#muted; }
  #drop() { const run = this.#run; this.#run = null; if (!run) return; if (run.media) this.#media.pause(); if (run.node) { run.node.onended = null; try { run.node.stop(); } catch { /* 已經停了 */ } this.#free(run); } }
  #free(run) { if (run.over) return; run.over = true; run.gain.disconnect(); this.#win.roMediaVolume.voice(-1); }
  canPlayType(type) { return this.#media.canPlayType(type); }
  get src() { return this.#src; }
  set src(value) { this.#drop(); this.#src = value; }
  removeAttribute(name) { if (name !== 'src') return; this.#drop(); this.#src = ''; this.clip = null; this.#media.removeAttribute('src'); }
  get volume() { return this.#volume; }
  set volume(value) { this.#volume = value; this.#level(); }
  get muted() { return this.#muted; }
  set muted(value) { this.#muted = Boolean(value); this.#level(); }
  get paused() { return !this.#run || (this.#run.media ? this.#media.paused : this.#run.over === true); }
  get ended() { return this.#run?.media ? this.#media.ended : this.#run?.over === true; }
  get error() { return this.#run?.media ? this.#media.error : null; }
  get duration() { return this.#run?.buffer?.duration ?? (this.#run?.media ? this.#media.duration : NaN); }
  get currentTime() { const run = this.#run; return run?.node ? Math.min(run.buffer.duration, Math.max(0, run.context.currentTime - run.from)) : run?.media ? this.#media.currentTime : 0; }
  pause() { if (!this.paused) { this.#drop(); this.dispatchEvent(new Event('pause')); } else this.#drop(); }
  async #decode() {
    const context = this.clip ? this.#win.pageAudioContext?.() : null; if (!context) return null;
    if (context.state !== 'running') { await Promise.race([context.resume(), new Promise(done => { this.#win.setTimeout(done, WAKE); })]); if (context.state !== 'running') return null; }
    return { context, buffer: await context.decodeAudioData(await this.clip.arrayBuffer()) };
  }
  async play() {
    this.#drop(); const run = this.#run = {}; let made = null;
    try { made = await this.#decode(); } catch { /* 解不開：下面用元素播 */ }
    if (this.#run !== run) throw new DOMException('stopped', 'AbortError');
    if (!made) { run.media = true; this.#media.src = this.#src; this.#level(); await this.#media.play(); return; }
    const { context, buffer } = made, node = context.createBufferSource(), gain = context.createGain();
    Object.assign(run, { context, buffer, node, gain, from: context.currentTime }); node.buffer = buffer; node.connect(gain); gain.connect(context.destination); this.#level();
    node.onended = () => { this.#free(run); if (this.#run === run) this.dispatchEvent(new Event('ended')); };
    this.#win.roMediaVolume.voice(1); node.start(); this.dispatchEvent(new Event('playing'));
  }
}
// media：已經在手勢裡播過的元素（沒有就自己做一個，第一次 play 要在手勢裡）
export const voiceElement = (win = window, media = null) => (win.roMediaVolume && !(media instanceof VoicePlayer) ? new VoicePlayer(win, media) : media ?? new win.Audio());
// 有錄音的話遇到聲音關著（居民、劇情、手札重聽、播報同一句同一個做法）：給一顆鈕，按了把聲音打開、從頭說；在別的地方打開也一樣。回傳收掉它的函式
export const SOUND_OFF = '聲音已關，點這裡打開';
export function askSound(place, again, win = window, doc = win.document) {
  const key = doc.createElement('button'), end = () => { off(); key.remove(); }, off = onAudioPrefs(() => { if (soundOff()) return; end(); again(); }, win);
  key.type = 'button'; key.className = 'lg-key sound-off'; key.textContent = SOUND_OFF; key.addEventListener('click', event => { event.stopPropagation(); openSound(); }); place(key);
  return end;
}
// 真機紀錄（odin-hunt-diary.mjs 的 voice 那一筆）：這一頁 NPC 語音播了幾句（played）、字先出完聲音才到（late）、沒等到（lost）、手機擋下（blocked）、解不開（decode）、當時關著音效（silent）、用過幾次麥克風（mic）。只有次數，不記內容
// 點居民的第一句：taps 有錄音的點了幾次、heard 出了聲幾次、fast 其中 0.3 秒內幾次、tapMs 出聲合計毫秒、tapMax 最慢幾毫秒（taps 減 heard＝有錄音卻沒出聲）
// 播報（天氣、航班、機長，odin-weather-news.mjs）一段一段算：news 有出聲、newsBlocked 手機擋下、newsDecode 解不開、newsLost 沒等到；沒去要音檔的：newsMuted 靜音或音效關、newsZero 音量 0、newsOff 語音鈕關、newsNone 這句沒有錄音
const counts = { played: 0, late: 0, lost: 0, blocked: 0, decode: 0, silent: 0, mic: 0, taps: 0, heard: 0, fast: 0, tapMs: 0, tapMax: 0, news: 0, newsBlocked: 0, newsDecode: 0, newsLost: 0, newsMuted: 0, newsZero: 0, newsOff: 0, newsNone: 0 }, write = () => void import('./odin-hunt-diary.mjs').then(diary => diary.noteDiary('voice', counts)).catch(() => {});
export const noteVoice = way => { counts[way]++; write(); };
export const noteTap = ms => { if (ms === null) counts.taps++; else { const n = Math.round(ms); counts.heard++; counts.fast += n <= 300; counts.tapMs += n; counts.tapMax = Math.max(counts.tapMax, n); } write(); };
export const lostBy = error => ({ NotAllowedError: 'blocked', NotSupportedError: 'decode', EncodingError: 'decode' })[error?.name] ?? 'lost';
