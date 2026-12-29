// 全服氣象跑馬燈與主播語音（docs/cloud/weather-1-news.md 第 2、3、5 點）。什麼時候播、播什麼、誰播全由 odin-weather-events.mjs 照伺服器時間算，這裡只負責演。
// 預設關：伺服器設定 { on: true } 才 start；沒開就連這個檔、樣式、語音索引都不載。沒有輪詢：一顆計時器睡到下一則的時刻；語音是靜態檔，輪到那一句才讀。
// 字照 audio.currentTime 走；沒有語音（沒錄到、讀不到、不准播、靜音、關語音、卡住）就照每秒 PACE 字自己走。
import { applySoundVolume, audioPrefs, masterGain, onAudioPrefs } from './audio-prefs.mjs';
import { serverNow } from './odin-gfx-sky.mjs';
import { catchUp, nextNotice, noticesBetween, phaseAt } from './odin-weather-events.mjs';
import { shownText } from './odin-weather-spots.mjs';
import { Anchor } from './odin-weather-talk.mjs';

export const PACE = 4.5, HOLD_MS = 5000, FRESH_MS = 2 * 60e3, QUEUE = 3;
const TICK_MS = 100, WAIT_MS = 4000, STALL_MS = 3000, SLEEP_MS = 10 * 60e3, LOOK_BACK = 3600e3, RETRY_MS = 10 * 60e3, LOUD = 0.6, AHEAD_MS = [20e3, 240e3]; // AHEAD：播之前這段時間裡隨機一刻先把那一句抓好，全服不會同一秒來要同一個檔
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

// 索引（build-weather-pack.mjs）：lines 一句一位一個檔；時間表寫在索引裡（starts）或另一個檔（timing）。hosts＝主播的臉。所有路徑都相對索引、只收自己網站
function createSpeaker({ fetcher, now }) {
  let url = null, index = null, failedAt = -Infinity, loading = null, kept = null; // kept：先抓好的那一句 { src, blob }
  const json = (path, signal) => fetcher(path, { signal }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
  const at = p => { const u = new URL(p, new URL(url, 'http://self')); if (u.host !== 'self') throw new Error('foreign voice'); return u.pathname + u.search; };
  const drop = () => { if (kept) URL.revokeObjectURL(kept.blob); kept = null; };
  async function open(from) { // 讀不到回 null，十分鐘內不再試
    if (!from || (from === url && !index && now() - failedAt < RETRY_MS)) return null;
    if (from !== url) { url = from; index = loading = null; drop(); }
    if (index) return index;
    try { index = await (loading ??= json(from)); } catch { failedAt = now(); } finally { loading = null; }
    return index;
  }
  return {
    async clip(from, text, host, signal) {
      if (!(await open(from)) || signal?.aborted) return null;
      const v = variantOf(index, text, host); if (!v) return null;
      try { const timing = Array.isArray(v.starts) ? { text, starts: v.starts } : await json(at(v.timing), signal), src = at(v.audio); return timingFits(timing, text) ? { src: kept?.src === src ? kept.blob : src, path: src, starts: timing.starts, quiet: v.quiet ?? [] } : null; } catch { return null; }
    },
    async face(from, host) { const list = (await open(from))?.hosts; try { return Array.isArray(list) && list.length ? { ...list[host % list.length], img: at(list[host % list.length].img) } : null; } catch { return null; } },
    async ahead(from, notice) { // 先抓下一則的聲音（圖集交給瀏覽器快取）
      const word = notice.words.find(w => w.voice), clip = word && await this.clip(from, word.text, notice.host); if (!clip || kept?.src === clip.path) return;
      try { const r = await fetcher(clip.path); if (!r.ok) return; const blob = URL.createObjectURL(await r.blob()); drop(); kept = { src: clip.path, blob }; } catch { /* 播的時候再讀一次 */ }
    },
    drop,
  };
}

const TAGS = Object.freeze({ blue: '氣象提醒', yellow: '氣象特報', orange: '氣象警報', red: '大型警報', wonder: '天象奇觀' });
const minutes = ms => Math.max(1, Math.round(ms / 60e3));
// 展開後那一行：在哪裡、現在怎樣、還有多久
export function whereText(e, ms) {
  const p = e.phases, phase = phaseAt(e, ms), say = phase === 'forecast' ? `約 ${minutes(p.warn - ms)} 分後開始` : phase === 'warn' ? `正在形成，約 ${minutes(p.peak - ms)} 分後最強` : phase === 'peak' ? `進行中，約 ${minutes(p.clear - ms)} 分後結束` : phase === 'fade' ? `快結束了，剩約 ${minutes(p.clear - ms)} 分` : '已結束';
  return `${e.placeName}・${say}`;
}
// visit(event) → { text, why, go } 或 null：「飛到現場看」那顆鈕（why＝不能去的原因）
function createBar(doc, { onVoice, voiceOn, visit, now }) {
  const el = (tag, name, text) => { const n = doc.createElement(tag); if (name) n.className = name; if (text) n.textContent = text; return n; };
  const root = el('section', 'weather-news'), box = el('span', 'wn-face'), line = el('button', 'wn-line'), head = el('span', 'wn-head'), name = el('b', 'wn-name'), tag = el('b', 'wn-tag'), view = el('span', 'wn-view'), track = el('span', 'wn-track'), said = el('span', 'wn-said'), rest = el('span', 'wn-rest'), full = el('div', 'wn-full'), where = el('p', 'wn-where'), why = el('p', 'wn-why'), foot = el('footer'), go = el('button', 'wn-go'), voice = el('button', 'wn-voice'), shut = el('button', 'wn-shut', '關閉');
  root.setAttribute('role', 'status'); root.hidden = true; for (const b of [line, go, voice, shut]) b.type = 'button';
  track.append(said, rest); view.append(track); head.append(name, tag); line.append(head, view); foot.append(go, voice, shut); full.append(where, why, foot); full.hidden = true; root.append(box, line, full);
  let chars = [], shown = -1, open = false, notice = null, trip = null, anchor = null;
  const paintVoice = () => { voice.textContent = voiceOn() ? '語音：開' : '語音：關'; voice.setAttribute('aria-pressed', String(voiceOn())); };
  const paintTrip = () => { trip = notice && visit?.(notice.event); go.hidden = !trip; why.hidden = !trip?.why; where.textContent = whereText(notice.event, now()); if (trip) { go.textContent = trip.text; go.disabled = Boolean(trip.why); why.textContent = trip.why ?? ''; } };
  const setOpen = on => { open = on; full.hidden = !on; root.classList.toggle('is-open', on); line.setAttribute('aria-expanded', String(on)); if (on) { paintVoice(); paintTrip(); } place(); };
  line.addEventListener('click', () => setOpen(!open)); shut.addEventListener('click', () => setOpen(false)); voice.addEventListener('click', () => { onVoice(!voiceOn()); paintVoice(); });
  go.addEventListener('click', () => { const t = trip; setOpen(false); if (t && !t.why) t.go(); });
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) root.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 不讓搖桿、轉鏡頭跟著動
  function place() { // 正在念的字留在框裡：細條往左推，兩行的往上推，展開就整段都看得到
    const strip = getComputedStyle(track).whiteSpace === 'pre'; let x = 0, y = 0;
    if (!open && strip) { const room = view.clientWidth; x = Math.min(Math.max(0, said.offsetWidth - room * 0.8), Math.max(0, track.scrollWidth - room)); }
    else if (!open) { const high = parseFloat(getComputedStyle(track).lineHeight) || 23; y = Math.min(Math.max(0, said.offsetHeight - high), Math.max(0, track.scrollHeight - view.clientHeight)); }
    track.style.transform = x || y ? `translate(${-Math.round(x)}px, ${-Math.round(y)}px)` : '';
  }
  return {
    root, isOpen: () => open,
    show(next, host) {
      notice = next; const text = shownText(notice.words.map(w => w.text).join('')); chars = [...text]; shown = -1; root.dataset.grade = notice.grade; root.dataset.notice = notice.id; line.setAttribute('aria-label', `氣象播報：${text}`);
      name.textContent = host?.name ?? ''; tag.textContent = TAGS[notice.grade] ?? '氣象特報'; root.classList.toggle('no-face', !host); if (host) root.style.setProperty('--wn-host', host.color); anchor?.free(); anchor = host ? new Anchor(box, host, '') : null;
      root.hidden = false; setOpen(false); doc.documentElement.classList.add('weather-news-on'); this.reach(0);
    },
    talk(o) { anchor?.play({ ...o, serious: notice?.grade === 'red' }); }, hush() { anchor?.stop(); },
    reach(n) { // 前 n 個字已經出口
      if (n === shown) return; shown = n; said.textContent = chars.slice(0, n).join(''); rest.textContent = chars.slice(n).join(''); place();
    },
    hide() { anchor?.free(); anchor = null; setOpen(false); root.hidden = true; doc.documentElement.classList.remove('weather-news-on'); },
  };
}

// now()：伺服器時刻（ms）；其餘參數給測試換假的
export function createWeatherNews({ doc = document, now = () => serverNow() ?? Date.now(), clock = () => performance.now(), fetcher = (...a) => fetch(...a), makeAudio = () => new Audio(), store = globalThis.localStorage, visit = null, random = Math.random } = {}) {
  let setting = weatherSetting(null), running = false, seen = 0, alarm = 0, early = 0, bar = null, audio = null, styled = null, unlisten = null, current = null, interrupted = false, dropped = 0;
  const queue = [], speaker = createSpeaker({ fetcher, now: clock });
  let voicePref = true; try { voicePref = store?.getItem(VOICE_KEY) !== 'off'; } catch { /* 無痕：照開 */ }
  const canSpeak = () => { const p = audioPrefs(); return setting.voice && voicePref && !p.muted && p.soundEnabled && p.soundVolume > 0 && masterGain(p) > 0; };
  const quiet = () => { bar?.hush(); if (audio) { audio.pause(); audio.removeAttribute('src'); } };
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
      if (began && !signal.aborted) { bar.talk({ text: word.text, starts: clip.starts, quiet: clip.quiet, audio }); return clip.starts; } quiet(); return null;
    } finally { clearTimeout(late); signal.removeEventListener('abort', stop); }
  }
  async function perform(notice, signal) {
    const [styledIn, host] = await Promise.all([style(), speaker.face(setting.index, notice.host)]); if (!styledIn || signal.aborted) return;
    if (!bar) { bar = createBar(doc, { voiceOn: () => voicePref, onVoice: on => api.voice(on), visit, now }); doc.body.append(bar.root); }
    bar.show(notice, host); let base = 0, heard = false;
    for (const word of notice.words) {
      const n = [...word.text].length, starts = await speak(word, notice, signal); if (signal.aborted) return;
      if (starts) heard = true; else if (!heard) bar.talk({ text: word.text, starts: paced(n) }); // 沒聲音（靜音）嘴跟著字動；剛念完一句、後面只有字的那段閉著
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
  function arm() {
    clearTimeout(alarm); clearTimeout(early); if (!running || doc.hidden) return; const t = now(), next = nextNotice(t), left = (next?.at ?? Infinity) - t;
    if (setting.voice && voicePref && left < SLEEP_MS + AHEAD_MS[1]) early = setTimeout(() => { if (canSpeak()) void speaker.ahead(setting.index, next); }, Math.max(0, left - AHEAD_MS[0] - random() * (AHEAD_MS[1] - AHEAD_MS[0])));
    alarm = setTimeout(wake, Math.min(SLEEP_MS, Math.max(20, (next?.at ?? Infinity) - t + 20))); } // 最多睡 10 分鐘：裝置時鐘和伺服器對過之後才不會差太多
  function wake() {
    if (!running || doc.hidden) return; const t = now(), missed = noticesBetween(Math.max(seen, t - LOOK_BACK), t), fresh = missed.filter(n => t - n.at <= FRESH_MS); seen = Math.max(seen, t);
    if (interrupted) { interrupted = false; put(fresh.at(-1) ?? catchUp(t)); } else if (fresh.length) fresh.forEach(put); else if (missed.length) put(catchUp(t));
    arm();
  }
  function sight() { // 背景不播：正在播的收掉、不排鬧鐘；回來補一則（剛發生的那則，或現在的狀況）
    if (!doc.hidden) { if (noticesBetween(Math.max(seen, now() - LOOK_BACK), now()).length) interrupted = true; wake(); return; }
    clearTimeout(alarm); clearTimeout(early); if (halt()) interrupted = true;
  }
  const api = {
    set(raw) {
      setting = weatherSetting(raw); if (setting.on === running) return; if (!setting.on) { api.stop(); return; }
      running = true; seen = now(); doc.addEventListener('visibilitychange', sight); unlisten = onAudioPrefs(volume); interrupted = true; wake();
    },
    voice(on) { voicePref = on === true; try { store?.setItem(VOICE_KEY, voicePref ? 'on' : 'off'); } catch { /* 這次照樣有效 */ } },
    stop() { running = false; clearTimeout(alarm); clearTimeout(early); speaker.drop(); doc.removeEventListener('visibilitychange', sight); unlisten?.(); unlisten = null; halt(); interrupted = false; bar?.root.remove(); bar = null; audio = null; doc.head.querySelector('link[data-weather-news]')?.remove(); styled = null; },
    state: () => ({ running, voice: voicePref, playing: current?.notice.id ?? null, queued: queue.length, dropped }),
  };
  return api;
}
