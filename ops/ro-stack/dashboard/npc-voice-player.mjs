// G8L-211 每一種人聲的播放器（使用者 2026-12-30：有字沒聲音、有些漏掉；有些人大聲、有些人小聲）。長得和 Audio 元素一樣，聊天窗、打招呼、劇情、播報都用它。
// 用頁面已經解鎖的 AudioContext 解碼播放——不需要手勢，拉桿也有效（WebKit bug 276813：Opus 走元素接增益，音量調不動）；解開之後先把這一句拉到一樣大（voice-loudness.mjs）。
// 解不開、或 AudioContext 叫不醒，才退回同一個元素播。在手勢裡播無聲的那一下沒有 clip，固定走元素，把它解鎖。
// 用法：player.clip = Blob; player.src = 網址; await player.play()。CSP 不准 fetch blob:，所以要另外給 Blob。
import { onAudioPrefs, openSound, soundOff } from './audio-prefs.mjs';
import { LIFT, level, liftVoice } from './voice-loudness.mjs';
// 聲音的時鐘會停（使用者 12/30 iPhone：整段沒聲音，字只出第一個就不動）：來電、麥克風、切走再回來之後，state 還寫著 running，currentTime 卻不再走。
// 所以只信「時鐘有沒有往前走」：走了才算開始播（playing 事件、play() 的結果）；停住就叫醒，叫不醒退回元素；播到一半停住，字照一般時間接著出，到長度就當這句說完。
const EVENTS = ['playing', 'pause', 'ended', 'error', 'timeupdate', 'durationchange', 'seeked', 'waiting'], WAKE = 400, STILL = 300, STALL = 400, SLOW = 2000; // 毫秒：叫 AudioContext 做事最多等多久；多久沒走算停住；播放中停多久字就自己走；解碼、元素開播最多等多久
const nap = (win, ms) => new Promise(done => { win.setTimeout(done, ms); });
const within = (win, ms, job) => Promise.race([Promise.resolve(job).then(() => true, () => false), nap(win, ms).then(() => false)]);
async function moves(win, read, ms) { const from = read(), end = performance.now() + ms; while (read() === from) { if (performance.now() >= end) return false; await nap(win, 15); } return true; }
let waking = null;
// 全頁共用的那個 AudioContext（app.js pageAudioContext）現在真的在走嗎？停住就叫醒；回傳走不走。音樂、音效、語音都接在上面，一起恢復。
// media-volume.js 每次點畫面、切回前景叫一次；語音開不了口時自己叫；錄影也可以用。同時只跑一個。state 是 running 時 resume() 什麼都不做，要先 suspend()
export function wakeAudio(win = window) {
  return waking ??= (async () => {
    const context = win.pageAudioContext?.(); if (!context) return false;
    const goes = () => (context.state === 'running' ? moves(win, () => context.currentTime, STILL) : false); let bad = context.state === 'interrupted';
    if (context.state !== 'running') await within(win, WAKE, context.resume());
    let ok = await goes();
    if (!ok && context.state === 'running') { bad = true; await within(win, WAKE, context.suspend()); await within(win, WAKE, context.resume()); ok = await goes(); }
    if (bad) { noteVoice('frozen'); if (ok) noteVoice('woke'); }
    win.roMediaVolume?.clock(ok); return ok;
  })().catch(() => false).finally(() => { waking = null; });
}
// 有人在說話時，背景音樂和戰鬥音效先小聲：剩幾成；幾毫秒壓下去；說完等多久、幾毫秒放回來（一句一句中間不會忽大忽小）。數字在 window.roVoiceDuck，音樂和舞台自己乘（app.js）
export const DUCK = Object.freeze({ to: 0.3, down: 150, wait: 600, up: 700 });
let talking = 0, moved = 0, began = 1, running = false;
function duck(win, change) {
  const was = talking; talking = Math.max(0, talking + change); if ((was > 0) === (talking > 0)) return;
  began = win.roVoiceDuck ?? 1; moved = win.performance.now(); if (running) return; running = true;
  const step = () => { const t = win.performance.now() - moved, k = talking ? t / DUCK.down : (t - DUCK.wait) / DUCK.up, u = Math.max(0, Math.min(1, k)), to = talking ? DUCK.to : 1; win.roVoiceDuck = began + (to - began) * u; win.dispatchEvent(new Event('ro-voice-duck')); running = u < 1; if (running) win.requestAnimationFrame(step); };
  step();
}
const SPARE = 1.4; // 時鐘叫不醒、退回元素播：沒有拉齊也接不了放大，檔案本身 -18 LUFS，元素最大只能原樣，能補多少補多少
class VoicePlayer extends EventTarget {
  // #run：這一次播放 { buffer, node, gain, from, media, over, began 真的在響, raw／seen 時鐘上次走到第幾秒／那是什麼時候, slip 停住之後字自己走 { from, at }, top 念到第幾秒（不倒退）, timer }
  #lift = false; #win; #media; #run = null; #src = ''; #volume = 1; #muted = false; #said = false; clip = null; // #said：正在說話
  constructor(win, media) {
    super(); this.#win = win; this.#media = media ?? new win.Audio();
    for (const type of EVENTS) this.#media.addEventListener(type, () => { const run = this.#run; if (run?.media && !run.over && (type !== 'playing' || run.began)) { this.#talk(run.began && this.clip !== null && !this.#media.paused && !this.#media.ended); this.dispatchEvent(new Event(type)); } });
  }
  #talk(on) { if (on !== this.#said) { this.#said = on; duck(this.#win, on ? 1 : -1); } }
  #level() { if (this.#run?.gain) this.#run.gain.gain.value = this.#muted ? 0 : this.#volume; this.#media.volume = Math.min(1, this.#volume * (this.clip && !this.#lift ? SPARE : 1)); this.#media.muted = this.#muted; }
  #drop() { const run = this.#run; this.#run = null; if (run) this.#halt(run); }
  #halt(run) { const quiet = run.over; this.#free(run); if (run.media) this.#media.pause(); if (run.node && !quiet) { run.node.onended = null; try { run.node.stop(); } catch { /* 已經停了 */ } } }
  #free(run) { this.#win.cancelAnimationFrame(run.timer); if (run.over) return; run.over = true; if (this.#run === run || !this.#run) this.#talk(false); if (run.gain) { run.gain.disconnect(); this.#win.roMediaVolume?.voice(-1); } }
  canPlayType(type) { return this.#media.canPlayType(type); }
  get src() { return this.#src; }
  set src(value) { this.#drop(); this.#src = value; }
  removeAttribute(name) { if (name !== 'src') return; this.#drop(); this.#src = ''; this.clip = null; this.#media.removeAttribute('src'); }
  get volume() { return this.#volume; }
  set volume(value) { this.#volume = value; this.#level(); }
  get muted() { return this.#muted; }
  set muted(value) { this.#muted = Boolean(value); this.#level(); }
  get paused() { const run = this.#run; return !run || run.over === true || (run.media && run.began ? this.#media.paused : false); }
  get ended() { const run = this.#run; return run?.over === true || (run?.media ? this.#media.ended : false); }
  get error() { return this.#run?.media ? this.#media.error : null; }
  get duration() { return this.#run?.buffer?.duration ?? (this.#run?.media ? this.#media.duration : NaN); }
  #raw(run) { return run.node ? Math.min(run.buffer.duration, Math.max(0, run.context.currentTime - run.from)) : run.media ? this.#media.currentTime : 0; }
  get currentTime() {
    const run = this.#run; if (!run) return 0; if (!run.timer) return this.#raw(run);
    const t = run.slip ? run.slip.from + (performance.now() - run.slip.at) / 1000 : this.#raw(run), long = this.duration; return run.top = Math.max(run.top, t > long ? long : t);
  }
  #watch(run) { // 說話時每次畫面更新看時鐘有沒有走。停住：字照一般時間走，同時去叫醒；到長度還沒回來就當這句說完，後面的照接。時鐘回來：字等聲音追上
    const raw = this.#raw(run), now = performance.now(); if (raw !== run.raw) { Object.assign(run, { raw, seen: now, slip: null }); return; }
    if (!run.slip) { if (now - run.seen < STALL) return; run.slip = { from: run.top, at: run.seen + STALL }; if (run.began) void wakeAudio(this.#win); }
    if (run.began && !(this.currentTime < this.duration)) { noteVoice('stalled'); this.#halt(run); this.dispatchEvent(new Event('ended')); }
  }
  pause() { if (!this.paused) { this.#drop(); this.dispatchEvent(new Event('pause')); } else this.#drop(); }
  async #decode() {
    const win = this.#win, context = win.pageAudioContext?.(); if (!context) return null;
    if ((context.state !== 'running' || win.roMediaVolume?.dead) && !await wakeAudio(win)) return null;
    let buffer = null; await within(win, SLOW, this.clip.arrayBuffer().then(bytes => context.decodeAudioData(bytes)).then(got => { for (let c = 0; c < got.numberOfChannels; c++) level(got.getChannelData(c), got.sampleRate); buffer = got; })); return buffer && { context, buffer };
  }
  async play() {
    this.#drop(); const win = this.#win, media = this.#media, run = this.#run = { raw: 0, seen: performance.now(), slip: null, top: 0 }, mine = () => { if (this.#run !== run) throw new DOMException('stopped', 'AbortError'); };
    if (!this.clip) { Object.assign(run, { media: true, began: true }); media.src = this.#src; this.#level(); await media.play(); return; } // 手勢裡播無聲的那一下：把元素解鎖
    const look = () => { if (run.over) return; run.timer = win.requestAnimationFrame(look); this.#watch(run); }; look(); // 只在說話那幾秒，跟著畫面更新看；說完、收掉就停
    const made = await this.#decode(); mine(); let still = Boolean(win.roMediaVolume?.dead);
    if (made) {
      const { context, buffer } = made, node = context.createBufferSource(), gain = context.createGain();
      Object.assign(run, { context, buffer, node, gain, from: context.currentTime }); node.buffer = buffer; node.connect(gain); gain.connect(context.destination); this.#level();
      node.onended = () => { this.#free(run); if (this.#run === run && run.began) this.dispatchEvent(new Event('ended')); };
      win.roMediaVolume?.voice(1); node.start();
      const goes = await moves(win, () => context.currentTime, STILL) || await wakeAudio(win); mine();
      if (goes) { run.began = true; this.#talk(!run.over); this.dispatchEvent(new Event('playing')); if (run.over && this.#run === run) this.dispatchEvent(new Event('ended')); return; }
      node.onended = null; try { node.stop(); } catch { /* 沒開始 */ } gain.disconnect(); win.roMediaVolume?.voice(-1); Object.assign(run, { node: null, gain: null }); still = true;
    }
    this.#lift = !still && win.pageAudioContext?.()?.state === 'running'; if (this.#lift) liftVoice(media, LIFT.spare, win); // 只是解不開、時鐘還在走：接放大
    run.media = true; media.src = this.#src; this.#level(); let refused = null; // 解不開，或叫不醒：同一個元素播（iPhone 要在手勢裡播過）
    const started = await within(win, SLOW, media.play().catch(error => { refused = error; throw error; })); mine();
    const goes = started && (await moves(win, () => media.currentTime, STALL) || media.ended); mine();
    if (!goes) { this.#drop(); throw refused ?? new DOMException('clock is still', 'FrozenError'); }
    run.began = true; this.#talk(true); if (still) noteVoice('spare'); this.dispatchEvent(new Event('playing'));
  }
}
// media：已經在手勢裡播過的元素（沒有就自己做一個，第一次 play 要在手勢裡）
export const voiceElement = (win = window, media = null) => ((win.roMediaVolume || win.pageAudioContext) && !(media instanceof VoicePlayer) ? new VoicePlayer(win, media) : media ?? new win.Audio());
// 有錄音的話遇到聲音關著（居民、劇情、手札重聽、播報同一句同一個做法）：給一顆鈕，按了把聲音打開、從頭說；在別的地方打開也一樣。回傳收掉它的函式
export const SOUND_OFF = '聲音已關，點這裡打開';
export function askSound(place, again, win = window, doc = win.document) {
  const key = doc.createElement('button'), end = () => { off(); key.remove(); }, off = onAudioPrefs(() => { if (soundOff()) return; end(); again(); }, win);
  key.type = 'button'; key.className = 'lg-key sound-off'; key.textContent = SOUND_OFF; key.addEventListener('click', event => { event.stopPropagation(); openSound(); }); place(key);
  return end;
}
// 真機紀錄（odin-hunt-diary.mjs 的 voice 那一筆）：這一頁 NPC 語音真的出聲幾句（played：時鐘有走才算）、字先出完聲音才到（late）、沒等到（lost）、手機擋下（blocked）、解不開（decode）、當時關著音效（silent）、用過幾次麥克風（mic）。只有次數，不記內容
// 點居民的第一句：taps 有錄音的點了幾次、heard 出了聲幾次、fast 其中 0.3 秒內幾次、tapMs 出聲合計毫秒、tapMax 最慢幾毫秒（taps 減 heard＝有錄音卻沒出聲）
// 播報（天氣、航班、機長，odin-weather-news.mjs）一段一段算：news 有出聲、newsBlocked 手機擋下、newsDecode 解不開、newsLost 沒等到；沒去要音檔的：newsMuted 靜音或音效關、newsZero 音量 0、newsOff 語音鈕關、newsNone 這句沒有錄音
// 聲音的時鐘：frozen 停住幾次、woke 其中叫醒幾次、spare 改用元素救回來幾句、stalled 播到一半停住沒救回來（字照走完）幾句、mute 整句只出字幾句
const counts = { played: 0, late: 0, lost: 0, blocked: 0, decode: 0, silent: 0, mic: 0, taps: 0, heard: 0, fast: 0, tapMs: 0, tapMax: 0, news: 0, newsBlocked: 0, newsDecode: 0, newsLost: 0, newsMuted: 0, newsZero: 0, newsOff: 0, newsNone: 0, frozen: 0, woke: 0, spare: 0, stalled: 0, mute: 0 }, write = () => void import('./odin-hunt-diary.mjs').then(diary => diary.noteDiary('voice', counts)).catch(() => {});
export const noteVoice = way => { counts[way]++; write(); };
export const noteTap = ms => { if (ms === null) counts.taps++; else { const n = Math.round(ms); counts.heard++; counts.fast += n <= 300; counts.tapMs += n; counts.tapMax = Math.max(counts.tapMax, n); } write(); };
export const lostBy = error => ({ NotAllowedError: 'blocked', NotSupportedError: 'decode', EncodingError: 'decode', FrozenError: 'mute' })[error?.name] ?? 'lost';
