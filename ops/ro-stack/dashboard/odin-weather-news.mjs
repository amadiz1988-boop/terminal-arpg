// 全服氣象跑馬燈與主播語音（docs/cloud/weather-1-news.md 第 2、3、5 點）。什麼時候播、播什麼、誰播全由 odin-weather-events.mjs 照伺服器時間算，這裡只負責演。
// 預設關：伺服器設定 { on: true } 才 start；沒開就連這個檔、樣式、語音索引都不載。沒有輪詢：一顆計時器睡到下一則的時刻；語音是靜態檔，輪到那一句才讀。
// 不是天氣的播報（機長、空服員、登艇）也用這一條：newsDesk().say({ who, text, … })，見最下面。
// 字照 audio.currentTime 走；沒有語音（沒錄到、讀不到、不准播、靜音、關語音、卡住）就照每秒 PACE 字自己走。
import { applySoundVolume, audioPrefs, masterGain, onAudioPrefs } from './audio-prefs.mjs';
import { serverNow } from './odin-gfx-sky.mjs';
import { nextNotice, noticesNow, stateText } from './odin-weather-events.mjs';
import { shownText } from './odin-weather-spots.mjs';
import { Anchor } from './odin-weather-talk.mjs';

export const PACE = 4.5, HOLD_MS = 5000;
const TICK_MS = 100, WAIT_MS = 4000, STALL_MS = 3000, SLEEP_MS = 10 * 60e3, RETRY_MS = 10 * 60e3, LOUD = 0.6, AHEAD_MS = [20e3, 240e3]; // AHEAD：播之前這段時間裡隨機一刻先把那一句抓好，全服不會同一秒來要同一個檔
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
    async voice(from, notice) { return voiceFor(await open(from), notice.words, notice.host); },
    async clip(from, text, voice, signal) {
      if (!(await open(from)) || signal?.aborted) return null;
      const v = variantOf(index, text, voice); if (!v) return null;
      try { const timing = Array.isArray(v.starts) ? { text, starts: v.starts } : await json(at(v.timing), signal), src = at(v.audio); return timingFits(timing, text) ? { src: kept?.src === src ? kept.blob : src, path: src, starts: timing.starts, quiet: v.quiet ?? [] } : null; } catch { return null; }
    },
    async face(from, voice) { try { const h = (await open(from))?.hosts?.find(x => x.voice_id === voice); return h ? { ...h, img: at(h.img) } : null; } catch { return null; } },
    async ahead(from, notice) { // 先抓下一則的聲音（圖集交給瀏覽器快取）
      const word = notice.words.find(w => w.voice), clip = word && await this.clip(from, word.text, await this.voice(from, notice)); if (!clip || kept?.src === clip.path) return;
      try { const r = await fetcher(clip.path); if (!r.ok) return; const blob = URL.createObjectURL(await r.blob()); drop(); kept = { src: clip.path, blob }; } catch { /* 播的時候再讀一次 */ }
    },
    drop,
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
  const paintVoice = () => { voice.textContent = voiceOn() ? '語音：開' : '語音：關'; voice.setAttribute('aria-pressed', String(voiceOn())); };
  const paintTrip = () => { trip = notice && (notice.say ? notice.trip : visit?.(notice.event)); go.hidden = !trip; why.hidden = !trip?.why; where.textContent = notice.say ? notice.where : notice.flight ? `${notice.flight.code}　${notice.flight.from} → ${notice.flight.to}` : whereText(notice.event, now()); if (trip) { go.textContent = trip.text; go.disabled = Boolean(trip.why); why.textContent = trip.why ?? ''; } };
  const setOpen = on => { open = on; full.hidden = !on; root.classList.toggle('is-open', on); line.setAttribute('aria-expanded', String(on)); if (on) { paintVoice(); paintTrip(); } place(); };
  // 倒數：照時刻自己算，條看得到才走，收起就停
  const count = () => { clearTimeout(tick); if (!notice?.flight || root.hidden) return; const t = flightText(notice.flight, now()); when.textContent = t.when; left.textContent = t.left; tick = setTimeout(count, 1000 - now() % 1000 + 5); };
  const leave = () => { const t = trip; setOpen(false); if (t && !t.why) t.go(); };
  line.addEventListener('click', () => { if (notice?.flight && !open) { if (notice.flight.step === 'gone') return; paintTrip(); if (trip && !trip.why) { leave(); return; } } setOpen(!open); }); // 航班：點整條就前往登船口；去不了才展開說原因
  shut.addEventListener('click', () => setOpen(false)); voice.addEventListener('click', () => { onVoice(!voiceOn()); paintVoice(); });
  go.addEventListener('click', leave);
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) root.addEventListener(type, event => event.stopPropagation(), { passive: true }); // 不讓搖桿、轉鏡頭跟著動
  function place() { // 正在念的字留在框裡：細條一頁一頁翻（第一頁停住；念完一句、下一句放不下就翻，左邊從句首開始；一句比框還長才在句中翻，留三個字銜接），兩行的往上推，展開就整段都看得到
    const strip = getComputedStyle(track).whiteSpace === 'pre'; let x = 0, y = 0;
    if (!open && strip) { const size = parseFloat(getComputedStyle(track).fontSize) || 14, done = said.offsetWidth; if (done < page) page = 0; const room = view.clientWidth - size, next = /[，。、；！？：]$/.test(said.textContent) ? rest.textContent.search(/[，。、；！？：]|$/) + 1 : 0; if (rest.textContent) { if (next && done - page + next * size > room) page = done; else if (done - page > room - size) page = done - 3 * size; } x = page; }
    else if (!open) { const high = parseFloat(getComputedStyle(track).lineHeight) || 23; y = Math.min(Math.max(0, said.offsetHeight - high), Math.max(0, track.scrollHeight - view.clientHeight)); }
    track.style.transform = x || y ? `translate(${-Math.round(x)}px, ${-Math.round(y)}px)` : '';
  }
  return {
    root, isOpen: () => open,
    show(next, host) {
      notice = next; const text = shownText(notice.words.map(w => w.text).join('')); chars = [...text]; shown = -1; page = 0; root.dataset.grade = notice.grade; root.dataset.notice = notice.id; root.dataset.kind = notice.kind ?? ''; line.setAttribute('aria-label', `${notice.say ? '' : '氣象'}播報：${text}`);
      const f = notice.flight; root.classList.toggle('is-flight', Boolean(f)); root.dataset.step = f?.step ?? ''; name.textContent = f ? `${f.from} → ${f.to}` : host?.name ?? ''; tag.textContent = f ? f.code : notice.event.show?.tag ?? TAGS[notice.grade] ?? '氣象特報'; root.classList.toggle('no-face', !host); if (host) root.style.setProperty('--wn-host', host.color); anchor?.free(); anchor = host ? new Anchor(box, host, '') : null;
      track.style.transition = 'none'; said.textContent = ''; rest.textContent = chars.join(''); track.style.transform = ''; void track.offsetWidth; track.style.transition = ''; // 換一句：先回到頂端再出現，不從上一句的位置捲回來
      root.hidden = false; count(); setOpen(false); doc.documentElement.classList.add('weather-news-on'); this.reach(0);
    },
    talk(o) { anchor?.play({ ...o, serious: notice?.grade === 'red' }); }, hush() { anchor?.stop(); },
    reach(n) { // 前 n 個字已經出口
      if (n === shown) return; shown = n; said.textContent = chars.slice(0, n).join(''); rest.textContent = chars.slice(n).join(''); place();
    },
    hide() { clearTimeout(tick); anchor?.free(); anchor = null; setOpen(false); root.hidden = true; doc.documentElement.classList.remove('weather-news-on'); },
  };
}

// now()：伺服器時刻（ms）；其餘參數給測試換假的
export function createWeatherNews({ doc = document, now = () => serverNow() ?? Date.now(), clock = () => performance.now(), fetcher = (...a) => fetch(...a), makeAudio = () => new Audio(), store = globalThis.localStorage, visit = null, random = Math.random, source = { now: noticesNow, next: nextNotice } } = {}) {
  const lines = []; // say() 排的隊：{ notice, done }
  let setting = weatherSetting(null), running = false, alarm = 0, early = 0, said = 0, bar = null, audio = null, styled = null, unlisten = null, current = null;
  const speaker = createSpeaker({ fetcher, now: clock }), others = new Map(), speakerOf = n => { const from = n.index; if (!from || from === setting.index) return speaker; if (!others.has(from)) others.set(from, createSpeaker({ fetcher, now: clock })); return others.get(from); }, indexOf = n => n.index ?? setting.index;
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
  async function speak(word, voice, signal, notice) { // 回傳時間表，或 null＝這段沒有語音
    if (!word.voice || !canSpeak()) return null;
    const limit = new AbortController(), stop = () => limit.abort(), late = setTimeout(stop, WAIT_MS); signal.addEventListener('abort', stop);
    try {
      const clip = word.clip ?? await speakerOf(notice).clip(indexOf(notice), word.text, voice, limit.signal); if (!clip || limit.signal.aborted || !canSpeak()) return null;
      audio ??= makeAudio(); audio.preload = 'auto'; audio.src = clip.src; volume();
      const began = await Promise.race([audio.play().then(() => true, () => false), new Promise(done => { if (limit.signal.aborted) done(false); limit.signal.addEventListener('abort', () => done(false)); })]);
      if (began && !signal.aborted) { bar.talk({ text: word.text, starts: clip.starts, quiet: clip.quiet, audio }); return clip.starts; } quiet(); return null;
    } finally { clearTimeout(late); signal.removeEventListener('abort', stop); }
  }
  async function perform(notice, signal) {
    const desk = speakerOf(notice), [styledIn, voice] = await Promise.all([style(), notice.who ?? desk.voice(indexOf(notice), notice)]), host = notice.face ?? await desk.face(indexOf(notice), voice); if (!styledIn || signal.aborted) return;
    if (!bar) { bar = createBar(doc, { voiceOn: () => voicePref, onVoice: on => api.voice(on), visit: e => visit?.(e), now: () => now() }); doc.body.append(bar.root); }
    bar.show(notice, host); let base = 0, heard = false;
    for (const word of notice.words) {
      const n = [...word.text].length, starts = await speak(word, voice, signal, notice); if (signal.aborted) return;
      if (starts) heard = true; else if (!heard) bar.talk({ text: word.text, starts: paced(n) }); // 沒聲音（靜音）嘴跟著字動；剛念完一句、後面只有字的那段閉著
      if (starts) await run(starts, base, () => (audio.error ? null : audio.currentTime), () => audio.ended, signal); else await run(paced(n), base, () => null, () => false, signal);
      if (signal.aborted) return; quiet(); base += n;
    }
    await nap(HOLD_MS, signal); while (!signal.aborted && bar.isOpen()) await nap(1000, signal); // 正在看全文就等玩家關
  }
  // 播過的記在這支手機上（重新整理、另一個分頁都不重播）：{ 'w123-0:now': 那件事結束的時刻 }，結束的順手清掉
  const heard = {}; const heardNow = () => { try { Object.assign(heard, JSON.parse(store?.getItem(HEARD_KEY) ?? '{}')); } catch { /* 無痕或壞掉：只記在這一頁 */ } return heard; };
  function remember({ id, event }) { heardNow()[id] = event.phases.clear; for (const [k, until] of Object.entries(heard)) if (!(until > now())) delete heard[k]; try { store?.setItem(HEARD_KEY, JSON.stringify(heard)); } catch { /* 這一頁照樣記得 */ } }
  async function drain() { // 一則一則來，每次都看現在這一刻：結束的自然就沒有了
    if (current) return;
    while ((running || lines.length) && !doc.hidden) {
      const done = heardNow(), sky = running && !lines[0]?.notice.urgent ? source.now(now()).find(n => !(n.id in done)) : null, line = sky ? null : lines.shift(), notice = sky ?? line?.notice; if (!notice) return; // 緊急的 → 天氣 → 其他
      if (line && line.notice.event.phases.clear <= now()) { line.done(false); continue; } // 排到的時候已經過期
      const mine = current = new AbortController(); current.notice = notice; if (!line) { remember(notice); source.took?.(notice); }
      try { await perform(notice, mine.signal); } catch (error) { globalThis.console?.warn?.('Weather news skipped', error); }
      line?.done(!mine.signal.aborted); if (current !== mine) return; quiet(); bar?.hide(); current = null;
    }
  }
  function halt() { for (const l of lines.splice(0)) l.done(false); current?.abort(); current = null; quiet(); bar?.hide(); }
  function arm() {
    clearTimeout(alarm); clearTimeout(early); if (!running || doc.hidden) return; const t = now(), next = source.next(t), left = (next?.at ?? Infinity) - t;
    if (setting.voice && voicePref && left < SLEEP_MS + AHEAD_MS[1]) early = setTimeout(() => { if (canSpeak()) void speaker.ahead(setting.index, next); }, Math.max(0, left - AHEAD_MS[0] - random() * (AHEAD_MS[1] - AHEAD_MS[0])));
    alarm = setTimeout(wake, Math.min(SLEEP_MS, Math.max(20, (next?.at ?? Infinity) - t + 20))); // 最多睡 10 分鐘：裝置時鐘和伺服器對過之後才不會差太多
  }
  function wake() { if (!running || doc.hidden) return; void drain(); arm(); }
  function sight() { if (!doc.hidden) { wake(); return; } clearTimeout(alarm); clearTimeout(early); halt(); } // 背景不播、不排鬧鐘；回來只看當下
  const api = {
    set(raw) {
      setting = weatherSetting(raw); if (setting.on === running) return; if (!setting.on) { api.stop(); return; }
      running = true; doc.addEventListener('visibilitychange', sight); unlisten = onAudioPrefs(volume); wake();
    },
    voice(on) { voicePref = on === true; try { store?.setItem(VOICE_KEY, voicePref ? 'on' : 'off'); } catch { /* 這次照樣有效 */ } },
    stop() { running = false; clearTimeout(alarm); clearTimeout(early); speaker.drop(); others.clear(); doc.removeEventListener('visibilitychange', sight); unlisten?.(); unlisten = null; halt(); bar?.root.remove(); bar = null; audio = null; doc.head.querySelector('link[data-weather-news]')?.remove(); styled = null; },
    use(o) { if (o.now) now = o.now; if (o.source) source = o.source; if (o.visit !== undefined) visit = o.visit; },
    // 別的播報也走這一條，一次一則、排隊，天氣先播；urgent（亂流、大浪）＝正在播的那則停下、不補播。沒開天氣也能用；背景時不播、不補。回傳 Promise：播完 true，沒播或中途被收掉 false
    // who 主播的 voice_id（臉、名字、口型、聲音都照他）；text 字幕；tag 名字旁的小標；index 另一份語音索引（預設天氣那份，句子用全文對）；
    // face 索引裡沒有的主播 { name, color, img, face, size, patch }；clip 自己帶聲音 { src, starts, quiet }；都沒有＝只有字、嘴跟著字動
    // button 可有可無 { text, go, why }；where 展開後那一行；until 過了這個時刻就不播；grade 'blue'｜'yellow'｜'orange'｜'red'（red＝嚴肅臉）
    // voice false＝這句只出字；kind 'voyage'（航程播音）：全螢幕直式不縮成細條，照一般直式
    say({ who = null, text, tag = '廣播', index = null, face = null, clip = null, button = null, where = '', until = Infinity, grade = 'blue', kind = '', urgent = false, voice = true }) {
      if (doc.hidden || !text) return Promise.resolve(false);
      doc.addEventListener('visibilitychange', sight);
      return new Promise(done => { const line = { done, notice: { say: true, urgent, kind, id: `say-${++said}`, grade, who, face, index, where, host: 0, words: [{ text, voice, clip }], trip: button && { why: null, ...button }, event: { show: { tag }, phases: { clear: until } } } }; if (urgent) { lines.unshift(line); current?.abort(); } else lines.push(line); void drain(); });
    },
    look: wake, // 換了地圖：看看這裡有沒有該播的
    state: () => ({ running, voice: voicePref, playing: current?.notice.id ?? null }),
  };
  return api;
}
// 一頁只有一條：天氣、飛空艇、船都拿同一個
let desk = null;
export function newsDesk(options = {}) { if (desk) desk.use(options); else desk = createWeatherNews(options); return desk; }
