// 全服氣象跑馬燈與主播語音（docs/cloud/weather-1-news.md 第 2、3、5 點）。什麼時候播、播什麼、誰播全由 odin-weather-events.mjs 照伺服器時間算，這裡只負責演。
// 預設關：伺服器設定 { on: true } 才 start；沒開就連這個檔、樣式、語音索引都不載。沒有輪詢：一顆計時器睡到下一則的時刻；語音是靜態檔，輪到那一句才讀。
// 不是天氣的播報（機長、空服員、登艇）也用這一條：newsDesk().say({ who, text, … })，見最下面。
// 出聲用 NPC 語音那套播放器（npc-voice-player.mjs：iPhone 不必在手勢裡也播得出來）；聲音整檔先抓進記憶體，字和聲音一起出來，等不到（LATE_MS）才只出字。緊急的（urgent、紅色警報）字馬上出。
// 手機還沒讓玩家碰過＝擋聲音：等玩家第一次碰畫面；已經只出了字的，碰了之後事情還在發生就補播一次；沒等到、解不開的也一樣。logo 還在就先不播，只把聲音抓好。
// 玩家把聲音關著（總靜音、音效關、音量 0）：展開後那顆鈕寫「聲音已關，點這裡打開」；不管在哪裡打開，正在播的那一則都從頭再來一次。
// 字照 audio.currentTime 走；沒有語音（沒錄到、讀不到、不准播、靜音、關語音、卡住）就照每秒 PACE 字自己走。
import { applySoundVolume, audioPrefs, onAudioPrefs, openSound, soundOff } from './audio-prefs.mjs';
import { serverNow } from './odin-gfx-sky.mjs';
import { nextNotice, noticesNow, stateText } from './odin-weather-events.mjs';
import { shownText } from './odin-weather-spots.mjs';
import { picture, portrait } from './odin-weather-talk.mjs';
import { SOUND_OFF, lostBy, noteVoice, voiceElement } from './npc-voice-player.mjs';

export const PACE = 4.5, HOLD_MS = 5000;
const TICK_MS = 100, WAIT_MS = 4000, LATE_MS = 8000, KEEP = 6, // LATE：條出來之前最多等聲音多久；KEEP：記憶體留幾段（一段約 30 KB）
  STALL_MS = 3000, SLEEP_MS = 10 * 60e3, RETRY_MS = 10 * 60e3, LOUD = 0.6, AHEAD_MS = [20e3, 240e3]; // AHEAD：播之前這段時間裡隨機一刻先把那一句抓好，全服不會同一秒來要同一個檔
const VOICE_KEY = 'g8l-weather-voice', HEARD_KEY = 'g8l-weather-heard', CSS = '/odin-weather-news.css';

// 伺服器推下來的設定。index 只收自己網站的路徑
export const weatherSetting = raw => ({ on: raw?.on === true, voice: raw?.voice !== false, index: typeof raw?.index === 'string' && /^\/(?![/\\])/.test(raw.index) ? raw.index : null });
// 念到第 t 秒，前面幾個字已經出口（starts 由小到大）
export function charsAt(starts, t) { let lo = 0, hi = starts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] <= t) lo = m + 1; else hi = m; } return lo; }
const paced = n => Array.from({ length: n }, (_, i) => i / PACE);
// 時間表要和要念的字一個一個對得上，對不上就當沒有語音
export const timingFits = (timing, text) => timing?.text === text && Array.isArray(timing.starts) && timing.starts.length === [...text].length && timing.starts.every((s, i, a) => Number.isFinite(s) && s >= 0 && (i === 0 || s >= a[i - 1]));
// 一則由誰播（voice_id）：臉、名字、口型、聲音全照它。輪到的那位（順序＝整份索引裡第一次出現的先後，全服同一份索引就同一位）沒錄第一句時，直接用錄了那句的人：登船廣播一句只錄一位
const linesOf = index => (Array.isArray(index?.lines) ? index.lines : []);
export function voiceFor(index, words, host) {
  const lines = linesOf(index), order = [...new Set(lines.flatMap(l => (l.variants ?? []).map(v => v.voice_id)))], turn = order[host % order.length] ?? null;
  const own = words.filter(w => w.voice).map(w => lines.find(l => l.text === w.text)?.variants?.filter(v => v.ready === true).map(v => v.voice_id)).find(list => list?.length);
  return !own || own.includes(turn) ? turn : own[host % own.length];
}
// 索引 → 這一句、這位主播的檔，句子用全文對。他沒錄＝這句只有字，不會換別人的聲音
export function variantOf(index, text, voice) {
  const v = linesOf(index).find(l => l.text === text)?.variants?.find(x => x.voice_id === voice); return v?.ready === true && v.audio && (v.starts || v.timing) ? v : null;
}

// 索引（build-weather-pack.mjs）：lines 一句一位一個檔；時間表寫在索引裡（starts）或另一個檔（timing）。hosts＝主播的臉。所有路徑都相對索引、只收自己網站
function createSpeaker({ fetcher, now }) {
  let url = null, index = null, failedAt = -Infinity, loading = null; const kept = new Map(); // kept：抓好（或正在抓）的聲音 路徑 → Promise { src, blob }，新的在後
  const json = (path, signal) => fetcher(path, { signal }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
  const at = p => { const u = new URL(p, new URL(url, 'http://self')); if (u.host !== 'self') throw new Error('foreign voice'); return u.pathname + u.search; };
  const drop = (paths = [...kept.keys()]) => { for (const p of paths) { void kept.get(p).then(s => URL.revokeObjectURL(s.src), () => {}); kept.delete(p); } };
  function sound(path, priority = 'auto') {
    const job = kept.get(path) ?? fetcher(path, { priority }).then(async r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); const blob = await r.blob(); return { blob, src: URL.createObjectURL(blob) }; });
    if (!kept.has(path)) job.catch(() => { if (kept.get(path) === job) kept.delete(path); }); kept.delete(path); kept.set(path, job); if (kept.size > KEEP) drop([kept.keys().next().value]);
    return job;
  }
  async function open(from) { // 讀不到回 null，十分鐘內不再試
    if (!from || (from === url && !index && now() - failedAt < RETRY_MS)) return null;
    if (from !== url) { url = from; index = loading = null; drop(); }
    if (index) return index;
    try { index = await (loading ??= json(from)); } catch { failedAt = now(); } finally { loading = null; }
    return index;
  }
  return {
    async voice(from, notice) { return voiceFor(await open(from), notice.words, notice.host); },
    async clip(from, { text, clip }, voice, priority) { // → { src, blob, starts, quiet }，沒有就 null。clip：自己帶聲音的那種
      try {
        if (clip) return { ...clip, ...await sound(clip.src, priority) };
        const v = variantOf(await open(from), text, voice); if (!v) return null;
        const timing = Array.isArray(v.starts) ? { text, starts: v.starts } : await json(at(v.timing)); return timingFits(timing, text) ? { ...await sound(at(v.audio), priority), starts: timing.starts, quiet: v.quiet ?? [] } : null;
      } catch { return null; }
    },
    async face(from, voice) { try { const h = (await open(from))?.hosts?.find(x => x.voice_id === voice); return h ? { ...h, img: at(h.img) } : null; } catch { return null; } },
    async ahead(from, notice, loud) { const voice = await this.voice(from, notice), h = await this.face(from, voice); if (h) void picture(h.img).done; if (loud) for (const word of notice.words) if (word.voice) await this.clip(from, word, voice, 'low'); }, // 先抓一則的主播圖和聲音（loud：聲音開著才抓）；抓不到，播的時候再讀一次
    drop: () => drop(),
  };
}

const TAGS = Object.freeze({ blue: '氣象提醒', yellow: '氣象特報', orange: '氣象警報', red: '大型警報', wonder: '天象奇觀' });
// 展開後那一行：在哪裡、現在怎樣、還有多久
export const whereText = (e, ms) => `${e.placeName}・${stateText(e, ms)}`;
// 航班（notice.flight：{ code 班次, from 哪座城, to 飛到哪, arrive 抵達時刻, step 'soon'|'open'|'last'|'gone', at 開放、停止登船或出發的時刻, ship 海船, next 下一班那句 }）：一行字，時刻用玩家手機的時間
const hhmm = ms => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
export function flightText(f, ms) {
  const s = Math.max(0, Math.ceil((f.at - ms) / 1000)), left = `剩 ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, go = f.ship ? '開船' : '起飛', on = f.ship ? '登船' : '登艇';
  if (f.step === 'gone' || (f.step !== 'soon' && s === 0)) return ms < f.at + 14e3 || !f.next ? { when: `${f.ship ? '航向' : '飛往'}${f.to}`, left: ms < f.arrive ? `約 ${Math.max(1, Math.round((f.arrive - ms) / 60e3))} 分後抵達` : '已抵達' } : { when: '下一班', left: f.next }; // 出發公告先說飛去哪、多久到，再換成下一班
  return { when: `${hhmm(f.at)} ${f.step === 'soon' ? `開放${on}` : f.step === 'last' ? `停止${on}` : go}`, left };
}
// visit(event) → { text, why, go } 或 null：「飛到現場看」那顆鈕（why＝不能去的原因）
function createBar(doc, { onVoice, voiceOn, visit, now }) {
  const el = (tag, name, text) => { const n = doc.createElement(tag); if (name) n.className = name; if (text) n.textContent = text; return n; };
  const root = el('section', 'weather-news'), box = el('span', 'wn-face'), line = el('button', 'wn-line'), head = el('span', 'wn-head'), name = el('b', 'wn-name'), tag = el('b', 'wn-tag'), view = el('span', 'wn-view'), track = el('span', 'wn-track'), said = el('span', 'wn-said'), rest = el('span', 'wn-rest'), full = el('div', 'wn-full'), where = el('p', 'wn-where'), why = el('p', 'wn-why'), foot = el('footer'), flight = el('span', 'wn-flight'), when = el('b'), left = el('b', 'wn-left'), go = el('button', 'wn-go'), voice = el('button', 'wn-voice'), shut = el('button', 'wn-shut', '關閉');
  root.setAttribute('role', 'status'); root.hidden = true; for (const b of [line, go, voice, shut]) b.type = 'button';
  track.append(said, rest); view.append(track); head.append(name, tag); flight.append(when, left); line.append(head, flight, view); foot.append(go, voice, shut); full.append(where, why, foot); full.hidden = true; root.append(box, line, full);
  let chars = [], shown = -1, open = false, notice = null, trip = null, anchor = null, tick = 0, page = 0;
  const paintVoice = () => { const off = soundOff(); voice.classList.toggle('is-off', off); voice.textContent = off ? SOUND_OFF : voiceOn() ? '語音：開' : '語音：關'; voice.setAttribute('aria-pressed', String(!off && voiceOn())); };
  const paintTrip = () => { trip = notice && (notice.say ? notice.trip : visit?.(notice.event)); go.hidden = !trip; why.hidden = !trip?.why; where.textContent = notice.say ? notice.where : notice.flight ? `${notice.flight.code}　${notice.flight.from} → ${notice.flight.to}` : whereText(notice.event, now()); if (trip) { go.textContent = trip.text; go.disabled = Boolean(trip.why); why.textContent = trip.why ?? ''; } };
  const setOpen = on => { open = on; full.hidden = !on; root.classList.toggle('is-open', on); line.setAttribute('aria-expanded', String(on)); if (on) { paintVoice(); paintTrip(); } place(); };
  // 倒數：照時刻自己算，條看得到才走，收起就停
  const count = () => { clearTimeout(tick); if (!notice?.flight || root.hidden) return; const t = flightText(notice.flight, now()); when.textContent = t.when; left.textContent = t.left; tick = setTimeout(count, 1000 - now() % 1000 + 5); };
  const leave = () => { const t = trip; setOpen(false); if (t && !t.why) t.go(); };
  line.addEventListener('click', () => { if (notice?.flight && !open) { if (notice.flight.step === 'gone') return; paintTrip(); if (trip && !trip.why) { leave(); return; } } setOpen(!open); }); // 航班：點整條就前往登船口；去不了才展開說原因
  shut.addEventListener('click', () => setOpen(false)); voice.addEventListener('click', () => { if (soundOff()) { onVoice(true); openSound(); } else onVoice(!voiceOn()); paintVoice(); });
  go.addEventListener('click', leave);
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) root.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 不讓搖桿、轉鏡頭跟著動
  function place() { // 正在念的字留在框裡：細條一頁一頁翻（第一頁停住；念完一句、下一句放不下就翻，左邊從句首開始；一句比框還長才在句中翻，留三個字銜接），兩行的往上推，展開就整段都看得到
    const strip = getComputedStyle(track).whiteSpace === 'pre'; let x = 0, y = 0;
    if (!open && strip) { const size = parseFloat(getComputedStyle(track).fontSize) || 14, done = said.offsetWidth; if (done < page) page = 0; const room = view.clientWidth - size, next = /[，。、；！？：]$/.test(said.textContent) ? rest.textContent.search(/[，。、；！？：]|$/) + 1 : 0; if (rest.textContent) { if (next && done - page + next * size > room) page = done; else if (done - page > room - size) page = done - 3 * size; } x = page; }
    else if (!open) { const high = parseFloat(getComputedStyle(track).lineHeight) || 23; y = Math.min(Math.max(0, said.offsetHeight - high), Math.max(0, track.scrollHeight - view.clientHeight)); }
    track.style.transform = x || y ? `translate(${-Math.round(x)}px, ${-Math.round(y)}px)` : '';
  }
  return {
    root, isOpen: () => open, paintVoice,
    show(next, host) {
      const stay = open && notice === next; /* 同一則從頭再來：展開著的留著 */ notice = next; const text = shownText(notice.words.map(w => w.text).join('')); chars = [...text]; shown = -1; page = 0; root.dataset.grade = notice.grade; root.dataset.notice = notice.id; root.dataset.kind = notice.kind ?? ''; line.setAttribute('aria-label', `${notice.say ? '' : '氣象'}播報：${text}`);
      const f = notice.flight; root.classList.toggle('is-flight', Boolean(f)); root.dataset.step = f?.step ?? ''; name.textContent = f ? `${f.from} → ${f.to}` : host?.name ?? ''; tag.textContent = f ? f.code : notice.event.show?.tag ?? TAGS[notice.grade] ?? '氣象特報'; root.classList.toggle('no-face', !host); if (host) root.style.setProperty('--wn-host', host.color); anchor?.free(); anchor = host ? portrait(box, host) : null;
      track.style.transition = 'none'; said.textContent = ''; rest.textContent = chars.join(''); track.style.transform = ''; void track.offsetWidth; track.style.transition = ''; // 換一句：先回到頂端再出現，不從上一句的位置捲回來
      root.hidden = false; count(); setOpen(stay); doc.documentElement.classList.add('weather-news-on'); this.reach(0);
    },
    talk(o) { anchor?.play({ ...o, serious: notice?.grade === 'red' }); }, hush() { anchor?.stop(); },
    reach(n) { // 前 n 個字已經出口
      if (n === shown) return; shown = n; said.textContent = chars.slice(0, n).join(''); rest.textContent = chars.slice(n).join(''); place();
    },
    hide() { clearTimeout(tick); anchor?.free(); anchor = null; setOpen(false); root.hidden = true; doc.documentElement.classList.remove('weather-news-on'); },
  };
}

// now()：伺服器時刻（ms）；其餘參數給測試換假的
export function createWeatherNews({ doc = document, now = () => serverNow() ?? Date.now(), clock = () => performance.now(), fetcher = (...a) => fetch(...a), makeAudio = () => voiceElement(), store = globalThis.localStorage, visit = null, first = null, random = Math.random, source = { now: noticesNow, next: nextNotice } } = {}) {
  const lines = []; // say() 排的隊：{ notice, done }
  let setting = weatherSetting(null), running = false, alarm = 0, early = 0, said = 0, bar = null, audio = null, styled = null, unlisten = null, current = null, logo = null; const owed = new Set(), paid = new Set(); // owed：要出聲卻沒出成的（不算播過），等玩家碰畫面補一次；paid：補過了；logo：正在等開場 logo 收掉
  const speaker = createSpeaker({ fetcher, now: clock }), others = new Map(), speakerOf = n => { const from = n.index; if (!from || from === setting.index) return speaker; if (!others.has(from)) others.set(from, createSpeaker({ fetcher, now: clock })); return others.get(from); }, indexOf = n => n.index ?? setting.index;
  let voicePref = true; try { voicePref = store?.getItem(VOICE_KEY) !== 'off'; } catch { /* 無痕：照開 */ }
  const canSpeak = () => setting.voice && voicePref && !soundOff();
  const mutedBy = () => { const p = audioPrefs(); return !setting.voice || !voicePref ? 'newsOff' : p.muted || !p.soundEnabled ? 'newsMuted' : 'newsZero'; }; // 沒去要音檔的原因
  const quiet = () => { bar?.hush(); if (audio) { audio.pause(); audio.removeAttribute('src'); } };
  const volume = () => { if (audio) applySoundVolume(audio, LOUD); };
  let could = false; // 上次看的時候能不能出聲
  function hear() { // 玩家動了聲音設定：從不能出聲變成能，正在播的那則從頭再來
    volume(); bar?.paintVoice(); const can = canSpeak(), opened = can && !could; could = can;
    if (opened && current?.notice.words.some(w => w.voice)) { current.again = true; current.abort(); }
  }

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
  // 玩家下一次碰畫面（iPhone 只認 touchend、click）；在手勢裡順手把頁面的 AudioContext 叫醒
  const touch = signal => new Promise(done => { const off = new AbortController(), on = event => { if (bar?.root.contains(event.target)) return; off.abort(); void globalThis.pageAudioContext?.()?.resume().catch(() => {}); done(true); }; signal?.addEventListener('abort', () => off.abort()); for (const type of ['touchend', 'click', 'keydown']) doc.addEventListener(type, on, { capture: true, passive: true, signal: off.signal }); });
  async function speak(job, signal, notice, ms, held, recorded) { // recorded：這句該有聲音；job：speaker.clip() 的結果。回傳那一段（開始響了），或 null＝這段沒有語音。held：條還沒出來，可以等玩家碰畫面
    if (!canSpeak()) { if (recorded) noteVoice(mutedBy()); return null; } if (!job) { if (!notice.say) noteVoice('newsNone'); return null; }
    const limit = new AbortController(), stop = () => limit.abort(), late = setTimeout(stop, ms), cut = new Promise(done => { limit.signal.addEventListener('abort', () => done(null)); }); signal.addEventListener('abort', stop); let why = 'newsLost';
    try {
      const clip = await Promise.race([job, cut]); if (clip && !limit.signal.aborted && canSpeak()) {
        if (!audio) { audio = makeAudio(); audio.preload = 'auto'; }
        const play = () => { audio.src = clip.src; audio.clip = clip.blob; volume(); return Promise.race([audio.play().then(() => true, error => { why = { blocked: 'newsBlocked', decode: 'newsDecode' }[lostBy(error)] ?? 'newsLost'; return false; }), cut]); };
        let began = await play(); if (began === false && why === 'newsBlocked' && held && await Promise.race([touch(limit.signal), cut])) began = await play();
        if (began && !signal.aborted) { noteVoice('news'); return clip; } quiet();
      }
      if (!signal.aborted && canSpeak()) { noteVoice(why); owe(notice); }
      return null;
    } finally { clearTimeout(late); signal.removeEventListener('abort', stop); }
  }
  async function perform(notice, signal) {
    const urgent = notice.urgent || notice.grade === 'red', end = clock() + (urgent ? WAIT_MS : LATE_MS), desk = speakerOf(notice), from = indexOf(notice), soon = job => Promise.race([job, nap(Math.max(0, end - clock()), signal).then(() => null)]);
    const look = style(), who = notice.who ? Promise.resolve(notice.who) : desk.voice(from, notice), jobs = notice.words.map(word => (word.voice && canSpeak() ? who.then(voice => desk.clip(from, word, voice)) : null)), host = notice.face ?? await soon(who.then(voice => desk.face(from, voice))); if (!await look || signal.aborted) return;
    if (host) void picture(host.img).done;
    if (!bar) { bar = createBar(doc, { voiceOn: () => voicePref, onVoice: on => api.voice(on), visit: e => visit?.(e), now: () => now() }); doc.body.append(bar.root); }
    let base = 0, heard = false, shown = urgent; if (shown) bar.show(notice, host);
    for (const [i, word] of notice.words.entries()) {
      const n = [...word.text].length, clip = await speak(jobs[i], signal, notice, shown ? WAIT_MS : Math.max(0, end - clock()), !shown, word.voice), starts = clip?.starts; if (signal.aborted) return;
      if (!shown) { shown = true; bar.show(notice, host); }
      if (clip) { heard = true; bar.talk({ text: word.text, starts, quiet: clip.quiet, audio }); } else if (!heard) bar.talk({ text: word.text, starts: paced(n) }); // 沒聲音（靜音）嘴跟著字動；剛念完一句、後面只有字的那段閉著
      if (clip) await run(starts, base, () => (audio.error ? null : audio.currentTime), () => audio.ended, signal); else await run(paced(n), base, () => null, () => false, signal);
      if (signal.aborted) return; quiet(); base += n;
    }
    await nap(HOLD_MS, signal); while (!signal.aborted && bar.isOpen()) await nap(1000, signal); // 正在看全文就等玩家關
  }
  // 播過的記在這支手機上（重新整理、另一個分頁都不重播）：{ 'w123-0:now': 那件事結束的時刻 }，結束的順手清掉
  const heard = {}; const heardNow = () => { try { Object.assign(heard, JSON.parse(store?.getItem(HEARD_KEY) ?? '{}')); } catch { /* 無痕或壞掉：只記在這一頁 */ } return heard; };
  function remember({ id, event }) { heardNow()[id] = event.phases.clear; for (const [k, until] of Object.entries(heard)) if (!(until > now())) delete heard[k]; try { store?.setItem(HEARD_KEY, JSON.stringify(heard)); } catch { /* 這一頁照樣記得 */ } }
  const due = () => { const done = heardNow(); return source.now(now()).find(n => !(n.id in done) && !owed.has(n.id)); };
  function owe({ id, say, flight }) { // 天氣才補：航班過了那幾秒就只剩字，機長那幾句照航程走
    if (say || flight || paid.has(id) || owed.has(id)) return;
    delete heardNow()[id]; try { store?.setItem(HEARD_KEY, JSON.stringify(heard)); } catch { /* 這一頁照樣有效 */ }
    owed.add(id); if (owed.size === 1) void touch().then(() => { const late = [...owed]; owed.clear(); for (const x of late) paid.add(x); if (!running) return; if (late.includes(current?.notice.id)) current.abort(); void drain(); }); // 從頭再播。該不該播照現在這一刻，結束了就沒有
  }
  function curtain() { // 開場 logo 還蓋著：先不播，收掉那一刻再開始
    const el = doc.getElementById?.('splash'); if (!el) return false;
    if (!logo) { logo = new MutationObserver(() => { if (el.isConnected) return; logo.disconnect(); logo = null; void drain(); }); logo.observe(el.parentNode, { childList: true }); void Promise.resolve(first?.()).then(prime); } return true;
  }
  function prime() { // 進場就會播的那一則，聲音先抓好（排在居民的第一句之後）
    const notice = running ? due() : null; if (notice) void speakerOf(notice).ahead(indexOf(notice), notice, canSpeak());
  }
  async function drain() { // 一則一則來，每次都看現在這一刻：結束的自然就沒有了
    if (current || curtain()) return;
    while ((running || lines.length) && !doc.hidden) {
      const sky = running && !lines[0]?.notice.urgent ? due() : null, line = sky ? null : lines.shift(), notice = sky ?? line?.notice; if (!notice) return; // 緊急的 → 天氣 → 其他
      if (line && line.notice.event.phases.clear <= now()) { line.done(false); continue; } // 排到的時候已經過期
      let mine; if (!line) { remember(notice); source.took?.(notice); } unlisten ??= onAudioPrefs(hear);
      do { // again：聲音剛打開，同一則從頭
        mine = current = new AbortController(); mine.notice = notice; could = canSpeak();
        try { await perform(notice, mine.signal); } catch (error) { globalThis.console?.warn?.('Weather news skipped', error); }
        if (current === mine) quiet();
      } while (mine.again && current === mine);
      line?.done(!mine.signal.aborted); if (current !== mine) return; quiet(); bar?.hide(); current = null;
    }
  }
  function halt() { for (const l of lines.splice(0)) l.done(false); current?.abort(); current = null; quiet(); bar?.hide(); }
  function arm() {
    clearTimeout(alarm); clearTimeout(early); if (!running || doc.hidden) return; const t = now(), next = source.next(t), left = (next?.at ?? Infinity) - t;
    if (left < SLEEP_MS + AHEAD_MS[1]) early = setTimeout(() => void speaker.ahead(setting.index, next, canSpeak()), Math.max(0, left - AHEAD_MS[0] - random() * (AHEAD_MS[1] - AHEAD_MS[0])));
    alarm = setTimeout(wake, Math.min(SLEEP_MS, Math.max(20, (next?.at ?? Infinity) - t + 20))); // 最多睡 10 分鐘：裝置時鐘和伺服器對過之後才不會差太多
  }
  function wake() { if (!running || doc.hidden) return; void drain(); arm(); }
  function sight() { if (!doc.hidden) { wake(); return; } clearTimeout(alarm); clearTimeout(early); halt(); } // 背景不播、不排鬧鐘；回來只看當下
  const api = {
    set(raw) {
      setting = weatherSetting(raw); if (setting.on === running) return; if (!setting.on) { api.stop(); return; }
      running = true; doc.addEventListener('visibilitychange', sight); wake();
    },
    voice(on) { voicePref = on === true; try { store?.setItem(VOICE_KEY, voicePref ? 'on' : 'off'); } catch { /* 這次照樣有效 */ } hear(); },
    stop() { running = false; clearTimeout(alarm); clearTimeout(early); speaker.drop(); for (const s of others.values()) s.drop(); others.clear(); owed.clear(); logo?.disconnect(); logo = null; doc.removeEventListener('visibilitychange', sight); unlisten?.(); unlisten = null; halt(); bar?.root.remove(); bar = null; audio = null; doc.head.querySelector('link[data-weather-news]')?.remove(); styled = null; },
    use(o) { if (o.now) now = o.now; if (o.source) source = o.source; if (o.visit !== undefined) visit = o.visit; if (o.first) first = o.first; },
    // 別的播報也走這一條，一次一則、排隊，天氣先播；urgent（亂流、大浪）＝正在播的那則停下、不補播。沒開天氣也能用；背景時不播、不補。回傳 Promise：播完 true，沒播或中途被收掉 false
    // who 主播的 voice_id（臉、名字、口型、聲音都照他）；text 字幕；tag 名字旁的小標；index 另一份語音索引（預設天氣那份，句子用全文對）；
    // face 索引裡沒有的主播 { name, color, img, face, size, patch }；clip 自己帶聲音 { src, starts, quiet }；都沒有＝只有字、嘴跟著字動
    // button 可有可無 { text, go, why }；where 展開後那一行；until 過了這個時刻就不播；grade 'blue'｜'yellow'｜'orange'｜'red'（red＝嚴肅臉）
    // voice false＝這句只出字；kind 'voyage'（航程播音）：全螢幕直式不縮成細條，照一般直式
    say({ who = null, text, tag = '廣播', index = null, face = null, clip = null, button = null, where = '', until = Infinity, grade = 'blue', kind = '', urgent = false, voice = true }) {
      if (doc.hidden || !text) return Promise.resolve(false);
      doc.addEventListener('visibilitychange', sight);
      return new Promise(done => { const line = { done, notice: { say: true, urgent, kind, id: `say-${++said}`, grade, who, face, index, where, host: 0, words: [{ text, voice, clip }], trip: button && { why: null, ...button }, event: { show: { tag }, phases: { clear: until } } } }; if (urgent) { lines.unshift(line); if (current) { current.again = false; current.abort(); } } else lines.push(line); void drain(); });
    },
    look: wake, // 換了地圖：看看這裡有沒有該播的
    state: () => ({ running, voice: voicePref, playing: current?.notice.id ?? null }),
  };
  return api;
}
// 一頁只有一條：天氣、飛空艇、船都拿同一個
let desk = null;
export function newsDesk(options = {}) { if (desk) desk.use(options); else desk = createWeatherNews(options); return desk; }
