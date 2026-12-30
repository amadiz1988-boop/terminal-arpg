// G8L-211 iPhone 音量（使用者 2026-12-30：音樂調到很小還是很大聲）。iOS 不准網頁設 audio／video 的 volume：設了沒有用，下一拍讀回來又是 1
// （Apple「Device-Specific Considerations」）。能設的裝置在下面第二個 return 就離開，音量什麼都不動。
// 不能設的：把 volume 補成真的有用——值自己記著，元素正在播的時候接進頁面共用的 AudioContext（app.js pageAudioContext）的增益，停了就拆開。
// 每一處照舊寫 element.volume = 0.3（大廳音樂、原廠 BGM.js、服務音樂、影片、音效退回元素播放、大招壓低音樂、淡入淡出），不用各自改。
// CSP media-src 'self' blob:：能播的都同源，接進去不會因為跨來源變無聲。
(function () {
  'use strict';
  const proto = window.HTMLMediaElement?.prototype, probe = proto && document.createElement('audio');
  if (!probe) return;
  // 玩家按下去聽的語音訊息（<audio controls>），每一種裝置都一樣：照人聲的拉桿（audio-prefs.mjs applyVoiceVolume 同一條）、和其他人聲一起放大
  document.addEventListener('play', ({ target }) => {
    const prefs = window.roAudio?.get(); if (!prefs || target.localName !== 'audio' || !target.controls) return;
    target.volume = Math.sqrt(Math.max(0, Math.min(1, prefs.soundVolume / 100))) * Math.max(0, Math.min(1, (prefs.masterVolume ?? 100) / 100));
    void import('./voice-loudness.mjs').then(voice => voice.liftVoice(target, voice.LIFT.message)).catch(() => {});
  }, true);
  // 不能「設了馬上讀回來」判斷：iPhone 當下會讀到剛設的值，下一拍才自己改回去（WebKit HTMLMediaElement::setVolume 的 m_volumeRevertTask）。12/30 就是這樣誤判成「能設」，整份沒有啟動。
  let locked = /iPhone|iPod/.test(navigator.userAgent);
  try { locked ||= probe.matches(':volume-locked'); } catch { /* 舊瀏覽器不認得這個選擇器 */ }
  if (!locked) { probe.volume = 0.5; if (probe.volume === 0.5) return; }
  const levels = new WeakMap(), nodes = new WeakMap(), lifts = new WeakMap(), heard = new WeakSet(), always = new WeakSet(); // 設過的音量；接好的 { source, gain }（一個元素一輩子只能接一次）；要放大的人聲（voice-loudness.mjs liftVoice）；裝過監聽的；錄過影的（音量 100 也要接，才錄得到）
  const playing = new Set(); // 正在播的：停了就放手，不留住元素
  let context = null, voices = 0; // window.roMediaVolume.dead：時鐘停住叫不醒（npc-voice-player.mjs wakeAudio 量的）；這時接上去會沒聲音，元素照原樣響
  const level = element => (element.muted ? 0 : levels.get(element) ?? 1);
  const wake = () => { if (context && context.state !== 'running' && !document.hidden) void context.resume().catch(() => {}); };
  // 側邊靜音鍵、別的 App 的音樂：只有 Web Audio 在響時 iOS 當成「環境音」（靜音鍵會關掉），元素在響時是「播放」（不理靜音鍵）。接進增益之後照舊當「播放」。
  // 'play-and-record'：麥克風開著（voice-recording.mjs），不要動
  function session() {
    const now = navigator.audioSession; if (!now || now.type === 'play-and-record') return;
    const type = voices > 0 || [...playing].some(element => nodes.has(element) && level(element) > 0) ? 'playback' : 'auto';
    if (now.type !== type) now.type = type;
  }
  function route(element) {
    if (!context) {
      context = window.pageAudioContext?.() ?? null; if (!context) return;
      context.addEventListener('statechange', () => { if (context.state === 'running') for (const one of playing) route(one); else if (playing.size) wake(); }); // 來電、切到背景：回來就接著響
    }
    let node = nodes.get(element);
    if (!node) {
      if ((element.muted || (level(element) === 1 && !lifts.has(element))) && !always.has(element)) return; // 本來就對，不用接
      if (context.state !== 'running' || window.roMediaVolume.dead) { wake(); return; } // 還沒被手勢叫醒：接上去會變成沒聲音，先照原樣響，醒了（statechange）再接
      try { node = { source: context.createMediaElementSource(element), gain: context.createGain() }; } catch { return; }
      node.source.connect(node.gain); node.end = node.gain; nodes.set(element, node);
    }
    if (node.end === node.gain && lifts.has(element)) { const { head, end } = lifts.get(element)(context); node.gain.disconnect(); node.gain.connect(head); node.end = end; }
    node.gain.gain.value = level(element);
    if (playing.has(element)) node.end.connect(context.destination);
    session();
  }
  const play = event => { playing.add(event.target); route(event.target); wake(); };
  const stop = event => { playing.delete(event.target); nodes.get(event.target)?.end.disconnect(); session(); };
  function listen(element) {
    if (heard.has(element)) return; heard.add(element);
    for (const type of ['play', 'playing']) element.addEventListener(type, play);
    for (const type of ['pause', 'ended', 'emptied', 'error']) element.addEventListener(type, stop);
    element.addEventListener('volumechange', () => { if (playing.has(element)) route(element); }); // 靜音開關也在這裡
  }
  Object.defineProperty(proto, 'volume', { configurable: true, enumerable: true,
    get() { return levels.get(this) ?? 1; },
    set(value) {
      value = Number(value); if (!(value >= 0 && value <= 1)) throw new DOMException('volume is 0 to 1', 'IndexSizeError');
      const was = levels.get(this) ?? 1; levels.set(this, value); listen(this);
      if (!this.paused) { playing.add(this); route(this); }
      if (was !== value) queueMicrotask(() => this.dispatchEvent(new Event('volumechange'))); // 能設的瀏覽器會發
    },
  });
  // 狀態寫 running 但時鐘停住的（來電、麥克風之後），上面的 wake 看不出來：再量一次，停了就重新叫醒
  const check = () => { wake(); if (!document.hidden) void import('./npc-voice-player.mjs').then(player => player.wakeAudio()).catch(() => {}); };
  document.addEventListener('visibilitychange', check);
  for (const type of ['touchend', 'click']) document.addEventListener(type, check, { capture: true, passive: true }); // iOS 要真的手勢才肯叫醒；pointerdown 不一定算
  // voice(+1／-1)：NPC 語音直接解碼播放（npc-voice-player.mjs），沒有元素在響也要當「播放」。record：錄影前先接好（app.js pageAudioCopy）
  window.roMediaVolume = { dead: false, lift(element, make) { lifts.set(element, make); listen(element); if (!element.paused) { playing.add(element); route(element); } }, clock(ok) { const back = ok && this.dead; this.dead = !ok; if (back) for (const one of playing) route(one); }, record(element) { if (!element || element.paused) return; always.add(element); listen(element); playing.add(element); route(element); }, voice(change) { voices = Math.max(0, voices + change); session(); } };
})();
