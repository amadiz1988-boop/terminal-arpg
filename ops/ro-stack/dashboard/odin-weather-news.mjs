// 全服氣象跑馬燈與主播語音（docs/cloud/weather-1-news.md 第 2、3、5 點）。什麼時候播、播什麼、誰播全由 odin-weather-events.mjs 照伺服器時間算，這裡只負責演。
// 預設關：伺服器設定 { on: true } 才 start；沒開就連這個檔、樣式、語音索引都不載。沒有輪詢：一顆計時器睡到下一則的時刻；語音是靜態檔，輪到那一句才讀。
// 字照 audio.currentTime 走；沒有語音（沒錄到、讀不到、不准播、靜音、關語音、卡住）就照每秒 PACE 字自己走。
import { applySoundVolume, audioPrefs, masterGain, onAudioPrefs } from './audio-prefs.mjs';
import { serverNow } from './odin-gfx-sky.mjs';
import { catchUp, nextNotice, noticesBetween } from './odin-weather-events.mjs';

export const PACE = 4.5, HOLD_MS = 5000, FRESH_MS = 2 * 60e3, QUEUE = 3;
const TICK_MS = 100, WAIT_MS = 4000, STALL_MS = 3000, SLEEP_MS = 10 * 60e3, LOOK_BACK = 3600e3, RETRY_MS = 10 * 60e3, LOUD = 0.6;
const VOICE_KEY = 'g8l-weather-voice', CSS = '/odin-weather-news.css';

// 伺服器推下來的設定。index 只收自己網站的路徑
export const weatherSetting = raw => ({ on: raw?.on === true, voice: raw?.voice !== false, index: typeof raw?.index === 'string' && /^\/(?![/\\])/.test(raw.index) ? raw.index : null });
// 念到第 t 秒，前面幾個字已經出口（starts 由小到大）
export function charsAt(starts, t) { let lo = 0, hi = starts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] <= t) lo = m + 1; else hi = m; } return lo; }
const paced = n => Array.from({ length: n }, (_, i) => i / PACE);
// 時間表要和要念的字一個一個對得上，對不上就當沒有語音
export const timingFits = (timing, text) => timing?.text === text && Array.isArray(timing.starts) && timing.starts.length === [...text].length && timing.starts.every((s, i, a) => Number.isFinite(s) && s >= 0 && (i === 0 || s >= a[i - 1]));
// 索引 → 這一句、這位主播的檔。句子用全文對；主播順序＝整份索引裡第一次出現的先後，全服同一份索引就同一位
export function variantOf(index, text, host) {
  const lines = Array.isArray(index?.lines) ? index.lines : [], voices = [...new Set(lines.flatMap(l => (l.variants ?? []).map(v => v.voice_id)))], id = voices[host % voices.length];
  const v = lines.find(l => l.text === text)?.variants?.find(x => x.voice_id === id); return v?.ready === true && v.audio && v.timing ? v : null;
}

function createSpeaker({ fetcher, now }) {
  let url = null, index = null, failedAt = -Infinity;
  const json = (path, signal) => fetcher(path, { signal }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
  return {
    async clip(from, text, host, signal) { // 讀不到回 null；索引讀不到，十分鐘內不再試
      if (!from || (from === url && !index && now() - failedAt < RETRY_MS)) return null;
      if (from !== url) { url = from; index = null; }
      try { index ??= await json(from, signal); } catch { if (!signal.aborted) failedAt = now(); return null; }
      const v = variantOf(index, text, host); if (!v) return null;
      try { const at = p => { const u = new URL(p, new URL(from, 'http://self')); if (u.host !== 'self') throw new Error('foreign voice'); return u.pathname + u.search; }, timing = await json(at(v.timing), signal); return timingFits(timing, text) ? { src: at(v.audio), starts: timing.starts } : null; } catch { return null; }
    },
  };
}

function createBar(doc, { onVoice, voiceOn }) {
  const el = (tag, name, text) => { const n = doc.createElement(tag); if (name) n.className = name; if (text) n.textContent = text; return n; };
  const root = el('section', 'weather-news lg-over'), line = el('button', 'wn-line'), view = el('span', 'wn-view'), track = el('span', 'wn-track'), said = el('span', 'wn-said'), rest = el('span', 'wn-rest'), full = el('div', 'wn-full'), body = el('p'), foot = el('footer'), voice = el('button', 'wn-voice'), shut = el('button', 'wn-shut', '關閉');
  root.setAttribute('role', 'status'); root.hidden = true; for (const b of [line, voice, shut]) b.type = 'button';
  track.append(said, rest); view.append(track); line.append(el('b', 'wn-tag', '氣象警報'), view); foot.append(voice, shut); full.append(body, foot); full.hidden = true; root.append(line, full);
  let chars = [], shown = -1, open = false;
  const paintVoice = () => { voice.textContent = voiceOn() ? '語音：開' : '語音：關'; voice.setAttribute('aria-pressed', String(voiceOn())); };
  const setOpen = on => { open = on; full.hidden = !on; root.classList.toggle('is-open', on); line.setAttribute('aria-expanded', String(on)); if (on) paintVoice(); };
  line.addEventListener('click', () => setOpen(!open)); shut.addEventListener('click', () => setOpen(false)); voice.addEventListener('click', () => { onVoice(!voiceOn()); paintVoice(); });
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) root.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 不讓搖桿、轉鏡頭跟著動
  return {
    root, isOpen: () => open,
    show(notice) {
      const text = notice.words.map(w => w.text).join(''); chars = [...text]; shown = -1; root.dataset.grade = notice.grade; root.dataset.notice = notice.id; body.textContent = text; line.setAttribute('aria-label', `氣象警報：${text}`);
      setOpen(false); root.hidden = false; doc.documentElement.classList.add('weather-news-on'); this.reach(0);
    },
    reach(n) { // 前 n 個字已經出口；字比框長就往左推，正在念的字停在框的八成處
      if (n === shown) return; shown = n; said.textContent = chars.slice(0, n).join(''); rest.textContent = chars.slice(n).join('');
      const room = view.clientWidth, push = Math.min(Math.max(0, said.offsetWidth - room * 0.8), Math.max(0, track.scrollWidth - room)); track.style.transform = `translateX(${-Math.round(push)}px)`;
    },
    hide() { setOpen(false); root.hidden = true; doc.documentElement.classList.remove('weather-news-on'); },
  };
}

// now()：伺服器時刻（ms）；其餘參數給測試換假的
export function createWeatherNews({ doc = document, now = () => serverNow() ?? Date.now(), clock = () => performance.now(), fetcher = (...a) => fetch(...a), makeAudio = () => new Audio(), store = globalThis.localStorage } = {}) {
  let setting = weatherSetting(null), running = false, seen = 0, alarm = 0, bar = null, audio = null, styled = null, unlisten = null, current = null, interrupted = false, dropped = 0;
  const queue = [], speaker = createSpeaker({ fetcher, now: clock });
  let voicePref = true; try { voicePref = store?.getItem(VOICE_KEY) !== 'off'; } catch { /* 無痕：照開 */ }
  const canSpeak = () => { const p = audioPrefs(); return setting.voice && voicePref && !p.muted && p.soundEnabled && p.soundVolume > 0 && masterGain(p) > 0; };
  const quiet = () => { if (audio) { audio.pause(); audio.removeAttribute('src'); } };
  const volume = () => { if (audio) applySoundVolume(audio, LOUD); };

  function style() { // 第一則要出現時才載樣式；載不到就整個不顯示，不會跑出沒排版的字
    return styled ??= new Promise(done => { const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = CSS; link.dataset.weatherNews = ''; link.addEventListener('load', () => done(true)); link.addEventListener('error', () => { link.remove(); styled = null; done(false); }); doc.head.append(link); });
  }
  const nap = (ms, signal) => new Promise(done => { const end = () => { clearTimeout(t); signal.removeEventListener('abort', end); done(); }, t = setTimeout(end, ms); signal.addEventListener('abort', end); });
  // 一段字從第 0 個走到最後一個。read()：現在念到第幾秒，null＝語音斷了，從目前的字改用自己的速度接下去
  async function run(starts, base, read, over, signal) {
    let pace = null, from = 0, at = clock(), last = -1, moved = clock();
    while (!signal.aborted) {
      let n;
      if (!pace) {
        const t = read(); if (t !== null && t !== last) { last = t; moved = clock(); }
        n = Math.max(from, charsAt(starts, t ?? last)); from = n;
        if (over()) { bar.reach(base + starts.length); return; }
        if (t === null || !canSpeak() || clock() - moved > STALL_MS) { quiet(); pace = paced(starts.length - n); at = clock(); }
      }
      if (pace) { n = from + charsAt(pace, (clock() - at) / 1000); if (clock() - at >= (starts.length - from) / PACE * 1000) { bar.reach(base + starts.length); return; } }
      bar.reach(base + n); await nap(TICK_MS, signal);
    }
  }
  async function speak(word, notice, signal) { // 回傳時間表，或 null＝這段沒有語音
    if (!word.voice || !canSpeak()) return null;
    const limit = new AbortController(), stop = () => limit.abort(), late = setTimeout(stop, WAIT_MS); signal.addEventListener('abort', stop);
    try {
      const clip = await speaker.clip(setting.index, word.text, notice.host, limit.signal); if (!clip || limit.signal.aborted || !canSpeak()) return null;
      audio ??= makeAudio(); audio.preload = 'auto'; audio.src = clip.src; volume();
      const began = await Promise.race([audio.play().then(() => true, () => false), new Promise(done => { if (limit.signal.aborted) done(false); limit.signal.addEventListener('abort', () => done(false)); })]);
      if (began && !signal.aborted) return clip.starts; quiet(); return null;
    } finally { clearTimeout(late); signal.removeEventListener('abort', stop); }
  }
  async function perform(notice, signal) {
    if (!(await style()) || signal.aborted) return;
    if (!bar) { bar = createBar(doc, { voiceOn: () => voicePref, onVoice: on => api.voice(on) }); doc.body.append(bar.root); }
    bar.show(notice); let base = 0;
    for (const word of notice.words) {
      const n = [...word.text].length, starts = await speak(word, notice, signal); if (signal.aborted) return;
      if (starts) await run(starts, base, () => (audio.error ? null : audio.currentTime), () => audio.ended, signal); else await run(paced(n), base, () => null, () => false, signal);
      if (signal.aborted) return; quiet(); base += n;
    }
    await nap(HOLD_MS, signal); while (!signal.aborted && bar.isOpen()) await nap(1000, signal); // 正在看全文就等玩家關
  }
  async function drain() {
    if (current) return;
    while (running && queue.length) {
      const notice = queue.shift(); if (now() - notice.at > FRESH_MS) { dropped++; continue; }
      const mine = current = new AbortController(); current.notice = notice;
      try { await perform(notice, mine.signal); } catch (error) { globalThis.console?.warn?.('Weather news skipped', error); }
      if (current !== mine) return; quiet(); bar?.hide(); current = null;
    }
  }
  function put(notice) { if (!notice?.words.length) return; queue.push(notice); while (queue.length > QUEUE) { queue.shift(); dropped++; } void drain(); }
  function halt() { const was = current !== null || queue.length > 0; queue.length = 0; current?.abort(); current = null; quiet(); bar?.hide(); return was; }
  function arm() { clearTimeout(alarm); if (!running || doc.hidden) return; const t = now(), next = nextNotice(t); alarm = setTimeout(wake, Math.min(SLEEP_MS, Math.max(20, (next?.at ?? Infinity) - t + 20))); } // 最多睡 10 分鐘：裝置時鐘和伺服器對過之後才不會差太多
  function wake() {
    if (!running || doc.hidden) return; const t = now(), missed = noticesBetween(Math.max(seen, t - LOOK_BACK), t), fresh = missed.filter(n => t - n.at <= FRESH_MS); seen = Math.max(seen, t);
    if (interrupted) { interrupted = false; put(fresh.at(-1) ?? catchUp(t)); } else if (fresh.length) fresh.forEach(put); else if (missed.length) put(catchUp(t));
    arm();
  }
  function sight() { // 背景不播：正在播的收掉、不排鬧鐘；回來補一則（剛發生的那則，或現在的狀況）
    if (!doc.hidden) { if (noticesBetween(Math.max(seen, now() - LOOK_BACK), now()).length) interrupted = true; wake(); return; }
    clearTimeout(alarm); if (halt()) interrupted = true;
  }
  const api = {
    set(raw) {
      setting = weatherSetting(raw); if (setting.on === running) return; if (!setting.on) { api.stop(); return; }
      running = true; seen = now(); doc.addEventListener('visibilitychange', sight); unlisten = onAudioPrefs(volume); interrupted = true; wake();
    },
    voice(on) { voicePref = on === true; try { store?.setItem(VOICE_KEY, voicePref ? 'on' : 'off'); } catch { /* 這次照樣有效 */ } },
    stop() { running = false; clearTimeout(alarm); doc.removeEventListener('visibilitychange', sight); unlisten?.(); unlisten = null; halt(); interrupted = false; bar?.root.remove(); bar = null; audio = null; doc.head.querySelector('link[data-weather-news]')?.remove(); styled = null; },
    state: () => ({ running, voice: voicePref, playing: current?.notice.id ?? null, queued: queue.length, dropped }),
  };
  return api;
}
