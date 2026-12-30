// G8L-211 iPhone 音量與 NPC 語音（使用者 2026-12-30：音樂調到很小還是很大聲；有字沒聲音、有些漏掉）。真的瀏覽器跑真的檔案，手機的限制用假的：
//   volume 設了沒用（當下讀得到、下一拍改回 1）；play() 不在手勢裡就被拒（除非那個元素在手勢裡播過）；AudioContext 不在手勢裡叫不醒；麥克風用過後停在通話模式。
// 量的是真的送到喇叭前的聲音大小（440 Hz，Goertzel），期望值是拉桿的比例，不是抄程式。最後一段把每條規則改壞，都要紅。真的 iPhone 要使用者驗。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), AMP = 0.5, NEAR = 0.02;
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
function tone(seconds, amp = AMP) { // 440 Hz，16-bit 單聲道
  const rate = 48000, n = rate * seconds, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) wav.writeInt16LE(Math.round(amp * 32767 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  return wav;
}
// 人聲（使用者 12/30：有些人大聲、有些人小聲）：檔案本身多大都拉到同一個大小（voice-loudness.mjs：手機聽到的 -12 LUFS；440 Hz 換算成檔案振幅 0.424），再照拉桿開根號
const VOICE = 0.848, voice = slider => VOICE * Math.sqrt(slider / 100);
const LONG = tone(30), SHORT = tone(2, 0.12), CLIP = `/ro/audio/npc-fixed/${'a'.repeat(64)}.ogg`;
function appSlice(app) { // app.js 真的那一段：pageAudioContext、pageAudioCopy
  const from = app.indexOf('function pageAudioContext('), end = app.indexOf('\n}\n', app.indexOf('function pageAudioCopy(')) + 3;
  assert.ok(from >= 0 && end > from);
  return `let combatAudioContext = null; const $ = s => document.querySelector(s); const odinMusicAudio = document.getElementById('eye');\n${app.slice(from, end)}`;
}
const PAGE = '<!doctype html><meta charset="utf-8"><audio id="bgm" loop src="/long.wav"></audio><audio id="eye" loop src="/long.wav"></audio><audio id="note" controls src="/long.wav"></audio><video id="film" src="/long.wav"></video><button id="tap">tap</button><div id="home"></div><script src="/media-volume.js"></script><script src="/app-slice.js"></script>';

let browser;
before(async () => { browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); });
after(async () => { await browser?.close(); });

function phone({ ios }) { // 在頁面裡、所有程式之前跑
  const proto = HTMLMediaElement.prototype, play = Reflect.get(proto, 'play');
  window.nativePlays = []; window.sources = 0; window.gesture = false; window.sessions = [];
  const wrap = Reflect.get(AudioContext.prototype, 'createMediaElementSource');
  AudioContext.prototype.createMediaElementSource = function (element) { window.sources += 1; return wrap.call(this, element); };
  if (ios) {
    const set = new WeakMap(), matches = Element.prototype.matches; // 真的 iPhone：當下讀得到剛設的值，下一拍才改回 1（WebKit HTMLMediaElement::setVolume）
    Object.defineProperty(proto, 'volume', { configurable: true, enumerable: true, get() { return set.get(this) ?? 1; }, set(v) { set.set(this, v); setTimeout(() => set.delete(this)); } });
    if (ios !== 'old') Element.prototype.matches = function (css) { return css === ':volume-locked' ? this instanceof HTMLMediaElement : matches.call(this, css); };
    const open = new WeakSet();
    proto.play = function () { if (window.gesture) open.add(this); else if (!open.has(this)) return Promise.reject(new DOMException('no gesture', 'NotAllowedError')); window.nativePlays.push(this.id || this.src.slice(0, 5)); return play.call(this); };
    const resume = Reflect.get(AudioContext.prototype, 'resume');
    AudioContext.prototype.resume = function () { return window.gesture || window.openContext ? resume.call(this) : new Promise(() => {}); };
    let type = 'auto'; Object.defineProperty(navigator, 'audioSession', { value: { get type() { return type; }, set type(v) { type = v; window.sessions.push(v); } } });
  }
  window.inGesture = async run => { window.gesture = true; try { return await run(); } finally { window.gesture = false; } };
  window.settle = async seconds => { const c = window.pageAudioContext(), from = c.currentTime; while (c.currentTime < from + seconds) await new Promise(requestAnimationFrame); };
  window.heard = async () => { // 送到喇叭前的 440 Hz 有多大（檔案本身是 0.5）；回傳占檔案原音量的幾成
    const c = window.pageAudioContext(), a = c.createAnalyser(); for (let i = 0; i < 60 && c.state !== 'running'; i += 1) await new Promise(requestAnimationFrame); if (c.state !== 'running') return 0; a.fftSize = 16384; c.destination.connect(a); await window.settle(0.6);
    const x = new Float32Array(a.fftSize); a.getFloatTimeDomainData(x); c.destination.disconnect(a);
    const k = 2 * Math.cos(2 * Math.PI * 440 / c.sampleRate); let s1 = 0, s2 = 0, w = 0;
    for (let i = 0; i < x.length; i += 1) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (x.length - 1)); w += h; const s0 = x[i] * h + k * s1 - s2; s2 = s1; s1 = s0; }
    return 2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / w / 0.5;
  };
}
async function open(run, { ios = true, files = {}, slow = 0 } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...(ios === 'old' ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 Version/15.0 Mobile/15E148 Safari/604.1' } : {}) }), page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://localhost/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: PAGE });
    if (path === '/long.wav') return route.fulfill({ contentType: 'audio/wav', body: LONG });
    if (path === '/app-slice.js') return route.fulfill({ contentType: 'text/javascript', body: appSlice(files['app.js'] ?? read('app.js')) });
    if (path === CLIP) { if (slow) await new Promise(done => setTimeout(done, slow)); return route.fulfill({ contentType: 'audio/ogg', body: SHORT }); }
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: files[path.slice(1)] ?? read(path.slice(1)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(phone, { ios }); await page.goto('http://localhost/');
  try { const out = await run(page); assert.deepEqual(errors, []); return out; } finally { await context.close(); }
}
const near = (got, want, what) => assert.ok(Math.abs(got - want) < NEAR, `${what}: ${got.toFixed(3)}，應該是 ${want}`);

// ---- 每一種聲音跟著音量走 ----
const levels = files => open(page => page.evaluate(async () => {
  const out = {}; await window.inGesture(() => window.pageAudioContext().resume());
  for (const id of ['bgm', 'film', 'made']) { // 頁面上的音樂、影片、程式臨時做的（音效退回元素、服務音樂）
    const a = id === 'made' ? Object.assign(new Audio('/long.wav'), { loop: true }) : document.getElementById(id); out[id] = [];
    a.volume = 1; await window.inGesture(() => a.play());
    for (const v of [0.5, 0.1, 0, 1]) { a.volume = v; out[id].push([v, a.volume, await window.heard()]); }
    a.volume = 0.5; a.muted = true; out[id].push([0, 0, await window.heard()]); a.muted = false; out[id].push([0.5, 0.5, await window.heard()]);
    a.pause(); out[id].push([0, 0, await window.heard()]); await window.inGesture(() => a.play()); out[id].push([0.5, 0.5, await window.heard()]); a.pause();
  }
  return { out, sources: window.sources };
}), { files });
test('iPhone：音樂、影片、臨時的聲音都照音量：50%、10%、0、100%、靜音、停了再播', async () => {
  const { out, sources } = await levels();
  for (const [id, rows] of Object.entries(out)) for (const [i, [want, , got]] of rows.entries()) near(got, want, `${id} 第 ${i} 步`);
  assert.equal(sources, 3, '一個元素只接一次');
});
test('改之前的 iPhone：音量設了沒用（沒有 media-volume.js 就是使用者遇到的樣子）', async () => {
  const got = await open(page => page.evaluate(() => { const a = document.getElementById('bgm'); a.volume = 0.1; const now = a.volume; return new Promise(done => setTimeout(() => done([now, a.volume, window.sources]), 20)); }), { files: { 'media-volume.js': ' ' } });
  assert.deepEqual(got, [0.1, 1, 0], '當下讀得到 0.1，下一拍又是 1');
});
test('能設音量的裝置：完全不碰（沒裝、沒接、volume 還是瀏覽器自己的）', async () => {
  const got = await open(page => page.evaluate(async () => { const a = document.getElementById('bgm'); a.volume = 0.3; await a.play(); return [window.roMediaVolume, window.sources, Math.round(a.volume * 10), String(Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume').get).includes('native code')]; }), { ios: false });
  assert.deepEqual(got, [undefined, 0, 3, true]);
});
test('不認得 :volume-locked 的舊 iPhone：靠機型名稱認出來，照樣有用', async () => {
  const got = await open(page => page.evaluate(async () => { const a = document.getElementById('bgm'); await window.inGesture(() => window.pageAudioContext().resume()); a.volume = 0.1; await window.inGesture(() => a.play()); return window.heard(); }), { ios: 'old' });
  near(got, 0.1, '10%');
});
const woken = files => open(page => page.evaluate(async () => {
    const c = window.pageAudioContext(), a = document.getElementById('bgm'); await c.suspend(); a.volume = 0.1; await window.inGesture(async () => { window.gesture = true; const p = a.play(); window.gesture = false; await p; });
    const before = [window.sources, a.paused]; window.gesture = true; document.dispatchEvent(new Event('click')); window.gesture = false; const woke = await window.heard();
    await c.suspend(); window.gesture = true; document.dispatchEvent(new Event('visibilitychange')); window.gesture = false; return { before, woke, back: await window.heard() };
  }), { files });
test('還沒被手勢叫醒：先照原樣響、不會變沒聲音；醒了馬上照音量；來電打斷後回來接著響', async () => {
  const got = await woken();
  assert.deepEqual(got.before, [0, false]); near(got.woke, 0.1, '醒了'); near(got.back, 0.1, '回來');
});
test('語音訊息的播放列：沒人設過音量，照人聲的拉桿，再放大 2.5 倍；電腦也一樣', async () => {
  for (const ios of [true, false]) { const got = await open(page => page.evaluate(async () => { window.roAudio = { get: () => ({ soundVolume: 40, masterVolume: 50 }) }; await window.inGesture(() => window.pageAudioContext().resume()); await window.inGesture(() => document.getElementById('note').play()); await new Promise(r => setTimeout(r, 300)); return window.heard(); }), { ios }); near(got, Math.sqrt(0.4) * 0.5 * 2.5, `${ios ? 'iPhone' : '電腦'} 40% × 50%`); }
});
const filmed = (ios, files) => open(page => page.evaluate(async () => {
  const { liftVoice } = await import('/voice-loudness.mjs'), film = document.getElementById('film'), c = window.pageAudioContext(), out = []; await window.inGesture(() => c.resume()); await window.settle(0.05);
  const say = async volume => { film.volume = volume; await window.inGesture(() => film.play()); await new Promise(r => setTimeout(r, 300)); out.push(await window.heard()); };
  liftVoice(film, 2.5); liftVoice(film, 2.5); await say(0.5); film.pause(); await say(0.2); await say(0); await say(1); return out;
}), { ios, files });
test('★用元素播的人聲（海姆達爾、商人、影片）真的放大：拉桿照樣有用、停了再播還在、最大也不破（iPhone 和電腦）', async () => {
  for (const ios of [true, false]) { const [half, low, off, full] = await filmed(ios); near(half, 1.25, '50%'); near(low, 0.5, '20%'); near(off, 0, '0'); assert.ok(full > 1.4 && full <= 1.92, `檔案振幅 0.5，放大到 1.25 要被收在 0.95 內：${full}`); }
});
const recording = files => open(page => page.evaluate(async () => {
  const c = window.pageAudioContext(), eye = document.getElementById('eye'); await window.inGesture(() => c.resume()); const out = [];
  for (const v of [1, 0.5]) { eye.volume = v; await window.inGesture(() => eye.play()); const copy = window.pageAudioCopy(); out.push([v, await window.heard(), copy.stream.getAudioTracks().length]); copy.close(); }
  return out;
}), { files });
test('錄影照舊錄得到音樂：音量 100 也要、50 是一半，不會變兩份', async () => {
  for (const [v, got, tracks] of await recording()) { near(got, v, `錄影 ${v}`); assert.equal(tracks, 1); }
});
test('側邊靜音鍵：接上以後照舊當「播放」；麥克風開著時不去改；用完離開通話模式', async () => {
  const got = await open(page => page.evaluate(async () => {
    const a = document.getElementById('bgm'); await window.inGesture(() => window.pageAudioContext().resume()); a.volume = 0.4; await window.inGesture(() => a.play()); const playing = navigator.audioSession.type;
    const { acquireMicrophone, stopTracks } = await import('/voice-recording.mjs'); let during; await acquireMicrophone(async () => { during = navigator.audioSession.type; return { getTracks: () => [] }; }, { load: fn => fn() });
    a.volume = 0.3; const mic = navigator.audioSession.type; stopTracks({ getTracks: () => [] }); return { playing, during, mic, after: navigator.audioSession.type, level: await window.heard() };
  }));
  assert.deepEqual([got.playing, got.during, got.mic, got.after], ['playback', 'play-and-record', 'play-and-record', 'playback']); near(got.level, 0.3, '用完麥克風');
});

// 真的快取程式（asset-sw.js）交出的分段回應沒有網址、型別是 default（#1208）：接進 AudioContext 不可以變沒聲音。第二次從本機切；blob:（#1198 整支抓進記憶體的影片）也一樣
test('經過快取程式的分段、本機那份、blob: 影片：接進增益都有聲音，照音量', async () => {
  const FILE = '/assets/x/tone.0123456789abcdef.mp3', ranges = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname, send = (type, body, status = 200, more = {}) => { res.writeHead(status, { 'content-type': type, 'content-length': body.length, ...more }); res.end(body); };
    if (path === '/') return send('text/html', Buffer.from(PAGE));
    if (path === '/app-slice.js') return send('text/javascript', Buffer.from(appSlice(read('app.js'))));
    if (path === FILE) { const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ''); ranges.push(req.headers.range ?? '整檔'); if (!m) return send('audio/wav', LONG); const from = Number(m[1]), to = m[2] ? Number(m[2]) : LONG.length - 1; return send('audio/wav', LONG.subarray(from, to + 1), 206, { 'content-range': `bytes ${from}-${to}/${LONG.length}`, 'accept-ranges': 'bytes' }); }
    try { return send(TYPES[extname(path)] ?? 'application/octet-stream', Buffer.from(read(path.slice(1)))); } catch { return send('text/plain', Buffer.from(''), 404); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const context = await browser.newContext(), page = await context.newPage();
  try {
    await page.exposeFunction('asked', () => ranges.length); await page.addInitScript(phone, { ios: true }); await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(async () => { await navigator.serviceWorker.register('/asset-sw.js'); await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(done => navigator.serviceWorker.addEventListener('controllerchange', done, { once: true })); });
    const got = await page.evaluate(async file => {
      await window.inGesture(() => window.pageAudioContext().resume()); const out = {};
      const hear = async (name, element, src) => { element.src = src; element.volume = 0.5; await window.inGesture(() => element.play()); out[name] = await window.heard(); element.pause(); };
      await hear('first', new Audio(), file); for (let i = 0; i < 100 && !await caches.match(file); i += 1) await new Promise(done => setTimeout(done, 50)); out.stored = Boolean(await caches.match(file)); out.before = await window.asked(); await hear('again', new Audio(), file); out.after = await window.asked();
      const blob = await (await fetch(file)).blob(); await hear('film', document.getElementById('film'), URL.createObjectURL(blob)); return out;
    }, FILE);
    assert.ok(got.stored && got.before > 0 && got.after === got.before, `真的經過快取程式、第二次從本機給：${JSON.stringify(got)}`); for (const name of ['first', 'again', 'film']) near(got[name], 0.5, name);
  } finally { await context.close(); await new Promise(done => { server.close(done); server.closeAllConnections(); }); }
});

// ---- NPC 語音 ----
const talk = ({ files, slow, live, block, sound = 50, breakDecode } = {}) => open(page => page.evaluate(async ([clip, options]) => {
  const c = window.pageAudioContext(); if (!options.block) { await window.inGesture(() => c.resume()); } else await c.suspend(); window.prefs = { musicEnabled: true, soundEnabled: true, muted: false, soundVolume: options.sound, masterVolume: 100 }; window.roAudio = { get: () => window.prefs };
  if (options.breakDecode) c.decodeAudioData = () => Promise.reject(new DOMException('no opus', 'EncodingError'));
  const { openNpcChat } = await import('/odin-npc-chat.mjs'); let id; const done = [];
  // 沒有手勢解鎖過的播放器：200 毫秒計時器才到、手勢已過期的那種
  const chat = openNpcChat({ npc: { id: 5, name: '某人' }, home: document.getElementById('home'), fixedVoice: true, liveVoice: Boolean(options.live), post: async b => { id ??= b.commandId; }, act() {}, stay() {}, done: r => done.push(r.why) });
  await new Promise(r => setTimeout(r, 20)); const at = performance.now(), push = more => window.dispatchEvent(new CustomEvent('native:social', { detail: { npcChat: { commandId: id, ...more } } })), row = () => [...document.querySelectorAll('.odin-chat-log p.npc')].filter(p => !p.className.includes('dots')).at(-1)?.textContent;
  if (options.live) { push({ text: '今天風很大喔。帽子要抓緊！', left: 5, live: true }); const bytes = new Uint8Array(await (await fetch('/long.wav')).arrayBuffer()).slice(0, 44 + 48000 * 2 * 3), view = new DataView(bytes.buffer); view.setUint32(40, bytes.length - 44, true); view.setUint32(4, bytes.length - 8, true); let b = ''; for (const x of bytes) b += String.fromCharCode(x); await new Promise(r => setTimeout(r, options.live)); push({ live: { part: 0, of: 2, from: 0, n: 7, audio: btoa(b) } }); setTimeout(() => push({ live: { part: 1, of: 2, from: 7, n: 6, audio: btoa(b) } }), 2600); }
  else push({ text: '今天風很大喔。', left: 5, audioUrl: clip });
  const text = []; const watch = setInterval(() => { if (row() && !text.length) text.push(Math.round(performance.now() - at)); }, 20); await new Promise(r => setTimeout(r, options.slow ? options.slow + 400 : options.live ? 300 : 500));
  const out = { level: await window.heard(), text, row: row(), sources: window.sources, plays: window.nativePlays.length, session: navigator.audioSession?.type };
  if (options.live) { await new Promise(r => setTimeout(r, 2600)); out.second = await window.heard(); }
  window.prefs = { ...window.prefs, soundVolume: 10 }; window.dispatchEvent(new Event('ro-audio-change')); out.low = await window.heard();
  clearInterval(watch); chat.close(); out.closed = await window.heard(); return out;
}, [CLIP, { slow, live, block, sound, breakDecode }]), { files, slow });
test('★NPC 語音不靠手勢也有聲音，照音效音量走；關窗就停', async () => {
  const got = await talk(); near(got.level, voice(50), '50%'); near(got.closed, 0, '關窗'); assert.deepEqual([got.row, got.sources, got.plays, got.session], ['今天風很大喔。', 0, 0, 'playback']);
});
test('★預錄的一句下載慢（1.5 秒）：字先出，聲音到了照播', async () => {
  const got = await talk({ slow: 1500 }); assert.ok(got.text[0] >= 850 && got.text[0] < 1300, `字 ${got.text[0]} 毫秒`); near(got.level, voice(50), '晚到的聲音');
});
test('★現場的話：第一段很快、超過 2 秒才到，都有聲音；第二段晚一點也接著播；拉桿即時有效', async () => {
  for (const wait of [100, 2400]) { const got = await talk({ live: wait }); near(got.level, voice(50), `第一段等 ${wait}`); near(got.second, voice(50), `第二段（第一段等 ${wait}）`); near(got.low, voice(10), '拉到 10%'); assert.equal(got.row, '今天風很大喔。帽子要抓緊！'); }
});
test('★有人在說話：音樂和音效讓到三成，說完慢慢回來；一段一段接著說中間不放回來', async () => {
  const got = await open(page => page.evaluate(async clip => {
    const c = window.pageAudioContext(); await window.inGesture(() => c.resume()); const { voiceElement } = await import('/npc-voice-player.mjs'), a = voiceElement(), nap = ms => new Promise(r => setTimeout(r, ms)), blob = await (await fetch(clip)).blob(), out = [window.roVoiceDuck ?? 1];
    a.clip = blob; a.src = clip; a.volume = 0.7; await a.play(); await nap(500); out.push(window.roVoiceDuck); a.src = clip; await nap(200); out.push(window.roVoiceDuck); await a.play(); await nap(300); out.push(window.roVoiceDuck); a.pause(); await nap(1800); out.push(window.roVoiceDuck); return out;
  }, CLIP)); assert.deepEqual(got.map(v => Math.round(v * 100) / 100), [1, 0.3, 0.3, 0.3, 1]);
});
test('手機真的擋下：字照出、不報錯，記一筆原因', async () => {
  const got = await talk({ block: true }); assert.equal(got.row, '今天風很大喔。'); assert.equal(got.plays, 0);
  const counted = await open(page => page.evaluate(async () => { const { lostBy } = await import('/npc-voice-player.mjs'); return ['NotAllowedError', 'EncodingError', 'NotSupportedError', 'X'].map(name => lostBy({ name })); })); assert.deepEqual(counted, ['blocked', 'decode', 'decode', 'lost']);
});
test('解不開 Opus 的手機：退回解鎖過的同一個元素播', async () => {
  const got = await open(page => page.evaluate(async () => {
    const c = window.pageAudioContext(); await window.inGesture(() => c.resume()); c.decodeAudioData = () => Promise.reject(new DOMException('no opus', 'EncodingError')); const { voiceElement } = await import('/npc-voice-player.mjs');
    const a = voiceElement(); a.src = '/long.wav'; a.volume = 0.5; await window.inGesture(() => a.play()); a.pause(); a.clip = new Blob([new Uint8Array(9)]); a.src = '/long.wav'; await a.play(); const level = await window.heard(); return { level, same: voiceElement(window, a) === a, plays: window.nativePlays.length, paused: a.paused };
  }));
  near(got.level, 1.25, '元素（沒拉齊的放大 2.5 倍）'); assert.deepEqual([got.same, got.plays, got.paused], [true, 2, false]);
});

// ---- 聲音的時鐘停住（使用者 2026-12-30 iPhone：克里姆希爾特主動來聊，整段沒聲音，字只出第一個；一直點畫面才全部出來）----
// kind：still＝state 還是 running、時鐘不走，suspend 再 resume 才醒；dead＝怎麼叫都不醒；deaf＝interrupted，resume 不回應；when：'before' 開口前就停、'middle' 念到一半停
// spare：聊天的元素有沒有在手勢裡播過（有的話叫不醒還能退回元素）
const TEXTS = { fixed: '今天風很大喔。', live: '今天風很大喔。帽子要抓緊！' };
const stuck = ({ files, kind = 'still', when = 'before', live = false, spare = false, tap = 0, ms = 9000 } = {}) => open(page => page.evaluate(async ([clip, texts, o]) => {
  const c = window.pageAudioContext(), wait = ms => new Promise(r => setTimeout(r, ms)); await window.inGesture(() => c.resume()); await window.settle(0.05); window.openContext = true;
  const real = { suspend: c.suspend.bind(c), resume: c.resume.bind(c), state: () => Reflect.get(BaseAudioContext.prototype, 'state', c) }; let held = false;
  Object.defineProperty(c, 'state', { configurable: true, get: () => (!held ? real.state() : o.kind === 'deaf' ? 'interrupted' : 'running') });
  c.suspend = async () => { if (o.kind === 'still') held = false; await real.suspend(); }; c.resume = () => (held && o.kind === 'deaf' && !window.gesture ? new Promise(() => {}) : held && !(o.kind === 'deaf') ? Promise.resolve() : (held = false, real.resume()));
  const freeze = async () => { held = true; await real.suspend(); };
  window.roAudio = { get: () => ({ musicEnabled: true, soundEnabled: true, muted: false, soundVolume: 50, masterVolume: 100 }) }; let counts = {}; globalThis[Symbol.for('odin.hunt.diary')] = { carried: new WeakMap(), current: { note: (k, e) => { if (k === 'voice') counts = { ...e }; } } };
  const [{ openNpcChat }, { voiceElement }] = await Promise.all([import('/odin-npc-chat.mjs'), import('/npc-voice-player.mjs')]); let id, voiceAudio = null, hushed = 0;
  if (o.spare) { voiceAudio = voiceElement(); voiceAudio.src = '/long.wav'; await window.inGesture(() => voiceAudio.play()); voiceAudio.pause(); }
  if (o.when === 'before') await freeze();
  openNpcChat({ npc: { id: 5, name: '某人' }, home: document.getElementById('home'), fixedVoice: true, liveVoice: o.live, voiceAudio, post: async b => { id ??= b.commandId; hushed += b.op === 'hush'; }, act() {}, stay() {}, done() {} });
  await wait(20); const push = more => window.dispatchEvent(new CustomEvent('native:social', { detail: { npcChat: { commandId: id, ...more } } }));
  const seen = () => { const p = [...document.querySelectorAll('.odin-chat-log p.npc')].filter(p => !p.className.includes('dots')).at(-1); return [...(p?.children ?? [])].filter(x => x.style.opacity !== '0').length; };
  const at = performance.now(), rows = []; const watch = setInterval(() => { const n = seen(); if (n !== rows.at(-1)?.[1]) rows.push([Math.round(performance.now() - at), n]); }, 20);
  if (o.live) { push({ text: texts.live, left: 5, live: true }); const bytes = new Uint8Array(await (await fetch(clip)).arrayBuffer()); let b = ''; for (const x of bytes) b += String.fromCharCode(x); push({ live: { part: 0, of: 2, from: 0, n: 7, audio: btoa(b) } }); push({ live: { part: 1, of: 2, from: 7, n: 6, audio: btoa(b) } }); }
  else push({ text: texts.fixed, left: 5, audioUrl: clip });
  if (o.when === 'middle') { await wait(700); await freeze(); }
  if (o.tap) { await wait(o.tap); window.gesture = true; document.dispatchEvent(new Event('touchend')); window.gesture = false; }
  const total = [...(o.live ? texts.live : texts.fixed)].length; if (o.when !== 'middle') await wait(900); const loud = o.kind === 'still' ? await Promise.race([wait(1500).then(() => 0), window.heard()]) : null;
  while (performance.now() - at < o.ms && !(counts.stalled || counts.mute || counts.spare || rows.at(-1)?.[1] === total)) await wait(50); while (performance.now() - at < o.ms && rows.at(-1)?.[1] !== total) await wait(50); await wait(300); clearInterval(watch);
  const full = rows.find(r => r[1] === total)?.[0] ?? null; return { rows, full, first: rows.find(r => r[1] > 0)?.[0], back: rows.some((r, i) => i && r[1] < rows[i - 1][1]), counts, loud, plays: window.nativePlays.length, sources: window.sources, hushed, dead: window.roMediaVolume.dead };
}, [CLIP, TEXTS, { kind, when, live, spare, tap, ms }]), { files });
const told = (got, by, what) => { assert.ok(got.full !== null && got.full <= by, `${what}：字要在 ${by} 毫秒內出完 ${JSON.stringify(got)}`); assert.equal(got.back, false, `${what}：字不倒退 ${JSON.stringify(got.rows)}`); };
test('★時鐘停住（狀態還寫 running）：開口前就停的叫得醒，聲音照出、字和聲音對拍；錄好的和現場的都是', async () => {
  const fixed = await stuck({ ms: 4500 }); told(fixed, 3500, '錄好的'); assert.deepEqual([fixed.counts.frozen, fixed.counts.woke, fixed.counts.played + fixed.counts.late, fixed.counts.mute], [1, 1, 1, 0], JSON.stringify(fixed.counts)); near(fixed.loud, voice(50), '叫醒之後真的有聲音');
  const live = await stuck({ live: true, ms: 7000 }); told(live, 6000, '現場的'); assert.ok(live.full > 3000, `第二段等第一段念完：${live.full}`); assert.deepEqual([live.counts.frozen, live.counts.woke, live.counts.mute, live.hushed], [1, 1, 0, 0], JSON.stringify(live.counts));
});
test('★怎麼叫都不醒：退回元素播；元素也不行就只出字，每一句都出完', async () => {
  for (const kind of ['dead', 'deaf']) {
    const spare = await stuck({ kind, spare: true, live: true, ms: 9000 }); told(spare, 8000, `${kind} 元素`); assert.ok(spare.counts.spare === 2 && spare.plays === 3 && spare.sources === 0 && spare.dead, JSON.stringify(spare));
    for (const live of [false, true]) { const got = await stuck({ kind, live, ms: 7000 }); told(got, 3500, `${kind} 只出字`); assert.equal(got.counts.played + got.counts.late, 0, `沒出聲不能記成有播：${JSON.stringify(got.counts)}`); }
  }
});
test('★念到一半停住：0.4 秒後字自己往下走，後面那段照接；叫得醒就接著有聲音', async () => {
  for (const kind of ['dead', 'deaf']) for (const live of [false, true]) { const got = await stuck({ kind, live, when: 'middle', ms: 8000 }); told(got, live ? 6500 : 3200, `${kind} ${live}`); assert.equal(got.counts.stalled, 1, JSON.stringify(got.counts)); }
  const woke = await stuck({ when: 'middle', live: true, ms: 8000 }); told(woke, 6500, '叫醒'); assert.deepEqual([woke.counts.frozen, woke.counts.woke, woke.counts.stalled], [1, 1, 0], JSON.stringify(woke.counts));
});
const tapped = files => open(page => page.evaluate(async () => {
    const c = window.pageAudioContext(), a = document.getElementById('bgm'), proto = BaseAudioContext.prototype, wait = ms => new Promise(r => setTimeout(r, ms)); let held = false, kicks = 0; await window.inGesture(() => c.resume()); window.openContext = true;
    const suspend = c.suspend.bind(c), resume = c.resume.bind(c); Object.defineProperty(c, 'state', { get: () => (held ? 'running' : Reflect.get(proto, 'state', c)) }); c.suspend = () => { kicks += 1; held = false; return suspend(); }; c.resume = () => (held ? Promise.resolve() : resume());
    a.volume = 0.5; await window.inGesture(() => a.play()); const out = { before: await window.heard() };
    document.dispatchEvent(new Event('touchend')); await wait(600); out.calm = kicks;
    for (const type of ['touchend', 'click', 'visibilitychange']) { held = true; await suspend(); document.dispatchEvent(new Event(type)); await wait(1500); out[type] = held ? 0 : await window.heard(); } out.kicks = kicks; return out;
}), { files });
test('★點一下畫面、切回前景：停住的時鐘重新走，音樂跟著回來；好好的不去動它', async () => {
  const got = await tapped();
  assert.equal(got.calm, 0, '正常時不去動'); assert.equal(got.kicks, 3); for (const k of ['before', 'touchend', 'click', 'visibilitychange']) near(got[k], 0.5, k);
});
test('正常時：字和聲音照舊對拍，一開口就記一次，沒有誤判停住', async () => {
  const got = await stuck({ when: 'never', live: true, ms: 5000 }); told(got, 4600, '正常'); assert.ok(got.first < 400, `開口 ${got.first} 毫秒`); assert.ok(got.full > 3200, `第二段的字跟著聲音：${got.full}`);
  assert.deepEqual([got.counts.played, got.counts.frozen, got.counts.stalled, got.counts.spare, got.counts.mute], [1, 0, 0, 0, 0]);
});

// ---- 播報（天氣、航班、機長）：使用者 2026-12-30 iPhone 看到流星雨有字沒聲音 ----
// from：一上線那件事就在發生；locked：還沒碰過畫面，tap：第幾毫秒碰；slow：聲音檔多慢；logo：開場 logo 幾毫秒後收掉；say：飛空艇那條路
const LINE = '斐揚上空流星活動頻繁。', LOUD = voice(50), PACK = JSON.stringify({ hosts: [], lines: [{ text: LINE, variants: [{ voice_id: 'a', audio: CLIP, ready: true, starts: [...LINE].map((_, i) => i * 0.15) }] }] });
const cast = ({ files = {}, slow = 0, ...options } = {}) => open(page => page.evaluate(async ([line, o]) => {
  const c = window.pageAudioContext(), out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), t0 = performance.now(), since = () => performance.now() - t0; if (o.locked) await c.suspend(); else await window.inGesture(() => c.resume());
  window.prefs = { musicEnabled: true, soundEnabled: true, muted: false, soundVolume: o.off ? 0 : 50, masterVolume: 100 }; window.roAudio = { get: () => window.prefs }; let counts = null; globalThis[Symbol.for('odin.hunt.diary')] = { carried: new WeakMap(), current: { note: (kind, extra) => { if (kind === 'voice') counts = { ...extra }; } } };
  const { createWeatherNews } = await import('/odin-weather-news.mjs'), ms = Date.now(), notice = { id: 'w1:now', moment: 'now', at: ms, host: 0, grade: o.grade ?? 'wonder', words: [{ text: line, voice: true }], event: { id: 'w1', kind: 'meteors', name: '流星雨', placeName: '斐揚', phases: { announce: ms - 9e5, warn: ms - 6e4, peak: ms + 6e5, fade: ms + 9e5, clear: ms + 1e6 } } };
  const asked = [], kept = new Map(), news = createWeatherNews({ store: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) }, first: () => wait(o.logo ? 100 : 0).then(() => { out.askedFirst = asked.length; }), fetcher: (...a) => { asked.push(a[0]); return fetch(...a); }, source: { now: () => (o.say ? [] : [notice]), next: () => null } });
  const text = () => { const r = document.querySelector('.weather-news'); return r && !r.hidden ? r.querySelector('.wn-track').textContent : null; };
  if (o.logo) { const el = document.createElement('div'); el.id = 'splash'; document.body.append(el); }
  if (o.say) void news.say({ who: 'a', text: line, tag: '機長廣播', index: '/pack.json', kind: 'voyage' }); else news.set({ on: true, index: '/pack.json' });
  if (o.logo) { await wait(o.logo); out.behind = [text(), asked.filter(p => p.endsWith('.ogg')).length]; document.getElementById('splash').remove(); }
  if (o.tap) { await wait(o.tap); out.untouched = text(); out.kept = Object.keys(JSON.parse(kept.get('g8l-weather-heard') ?? '{}')).length; window.gesture = true; document.dispatchEvent(new Event('click')); setTimeout(() => { window.gesture = false; }, 30); }
  while (!text() && since() < 12000) await wait(20); out.at = Math.round(since()); out.text = text(); out.level = await window.heard();
  window.prefs = { ...window.prefs, soundVolume: 10 }; window.dispatchEvent(new Event('ro-audio-change')); out.low = await window.heard(); out.mouth = document.querySelector('.wn-said').textContent.length; news.stop(); out.stopped = await window.heard(); return { ...out, plays: window.nativePlays.length, counts };
}, [LINE, options]), { files: { 'pack.json': PACK, ...files }, slow });
test('★播報：不在手勢裡也有聲音（天氣、機長廣播同一條路），照拉桿走、字跟著動、收掉就停', async () => {
  for (const say of [false, true]) { const got = await cast({ say }); near(got.level, LOUD, '50%'); near(got.low, voice(10), '10%'); near(got.stopped, 0, '收掉'); assert.deepEqual([got.text, got.plays, got.counts.news, got.counts.newsBlocked], [LINE, 0, 1, 0]); assert.ok(got.mouth > 3); }
});
test('★剛登入就在發生：聲音要 5 秒才到，字和聲音一起出來；大型警報字馬上出、聲音晚到照播', async () => {
  const got = await cast({ slow: 5000 }); assert.ok(got.at >= 5000 && got.at < 8000, `${got.at} 毫秒`); near(got.level, LOUD, '一起出來');
  const red = await cast({ slow: 2000, grade: 'red' }); assert.ok(red.at < 2000, `警報 ${red.at} 毫秒`);
});
test('★還沒碰過畫面：等第一次碰才播；8 秒沒碰先出字，碰了還在發生就補播有聲音的', async () => {
  const soon = await cast({ locked: true, tap: 1500 }); assert.equal(soon.untouched, null); near(soon.level, LOUD, '碰了就播');
  const late = await cast({ locked: true, tap: 9000 }); assert.equal(late.untouched, LINE, '先出字'); near(late.level, LOUD, '補播'); assert.deepEqual([late.counts.news, late.counts.newsBlocked], [1, 1]);
});
test('★要出聲卻沒等到的不算播過：碰了畫面補播一次有聲音的；玩家自己關音效的算播過，拉起來才從頭出聲', async () => {
  const lost = await cast({ slow: 9000, tap: 9600 }); assert.deepEqual([lost.untouched, lost.kept], [LINE, 0]); near(lost.level, LOUD, '補播'); assert.deepEqual([lost.counts.news, lost.counts.newsLost], [1, 1]);
  const off = await cast({ off: true, tap: 1500 }); assert.deepEqual([off.untouched, off.kept, off.counts.news, off.counts.newsZero], [LINE, 1, 1, 1]); near(off.level, 0, '碰畫面不會自己出聲'); near(off.low, voice(10), '玩家把音量拉起來：正在播的這則從頭出聲');
});
test('開場 logo 還在：不播，只把聲音抓好（排在居民第一句之後）；logo 收掉馬上有聲音', async () => {
  const got = await cast({ logo: 1200 }); assert.deepEqual(got.behind, [null, 1]); assert.equal(got.askedFirst, 0, '居民的先'); assert.ok(got.at < 2200, `${got.at} 毫秒`); near(got.level, LOUD, '收掉');
});

// ---- 改壞就要紅 ----
const swap = (file, from, to) => { const source = read(file); assert.equal(source.split(from).length, 2, `${file}: ${from}`); return { [file]: source.replace(from, to) }; };
for (const [name, files, run] of [
  ['設了馬上讀回來判斷（12/30 的誤判）', swap('media-volume.js', 'if (!locked) {', 'if (true) {'), async f => { for (const rows of Object.values((await levels(f)).out)) for (const [want, , got] of rows) near(got, want, '音量'); }],
  ['增益不跟著音量', swap('media-volume.js', 'node.gain.gain.value = level(element);', 'node.gain.gain.value = 1;'), async f => { for (const rows of Object.values((await levels(f)).out)) for (const [want, , got] of rows) near(got, want, '音量'); }],
  ['醒了不接', swap('media-volume.js', "if (context.state === 'running') for (const one of playing) route(one);", "if (context.state === 'running') ;"), async f => near((await woken(f)).woke, 0.1, '醒了')],
  ['音量 100 不接，錄影錄不到', swap('media-volume.js', ' && !always.has(element)', ''), async f => { for (const [v, got] of await recording(f)) near(got, v, '錄影'); }],
  ['iPhone 不放大', swap('media-volume.js', 'node.gain.disconnect(); node.gain.connect(head); node.end = end;', ''), async f => near((await filmed(true, f))[0], 1.25, '放大')],
  ['900 毫秒就整句不播', swap('odin-npc-chat.mjs', 'w.timer = setTimeout(() => { w.late = true; render(); }, 900);', 'w.timer = setTimeout(() => { stopVoice(); render(); }, 900);'), async f => near((await talk({ files: f, slow: 1500 })).level, voice(50), '晚到')],
  ['語音改回元素播放', swap('npc-voice-player.mjs', '((win.roMediaVolume || win.pageAudioContext) && ', '(false && '), async f => near((await talk({ files: f })).level, voice(50), '沒手勢')],
  ['語音不跟拉桿', swap('npc-voice-player.mjs', 'this.#muted ? 0 : this.#volume; this.#media.volume', '1; this.#media.volume'), async f => near((await talk({ files: f })).level, voice(50), '拉桿')],
  ['每一句不拉齊', swap('npc-voice-player.mjs', 'level(got.getChannelData(c), got.sampleRate);', ';'), async f => near((await talk({ files: f })).level, voice(50), '小聲的檔案')],
  ['播報用自己的音量', swap('odin-weather-news.mjs', 'applyVoiceVolume(audio)', 'audio.volume = 0.857'), async f => near((await cast({ files: f })).level, voice(50), '播報')],
  ['播報改回自己做 Audio', swap('odin-weather-news.mjs', 'makeAudio = () => voiceElement()', 'makeAudio = () => new Audio()'), async f => near((await cast({ files: f })).level, LOUD, '天氣')],
  ['機長廣播改回自己做 Audio', swap('odin-weather-news.mjs', 'makeAudio = () => voiceElement()', 'makeAudio = () => new Audio()'), async f => near((await cast({ files: f, say: true })).level, LOUD, '機長')],
  ['播報只等 4 秒', swap('odin-weather-news.mjs', 'LATE_MS = 8000', 'LATE_MS = 4000'), async f => near((await cast({ files: f, slow: 5000 })).level, LOUD, '慢')],
  ['擋下之後不補播', swap('odin-weather-news.mjs', 'noteVoice(why); owe(notice);', 'noteVoice(why);'), async f => near((await cast({ files: f, locked: true, tap: 9000 })).level, LOUD, '補播')],
  ['時鐘停住也當成有在播', swap('npc-voice-player.mjs', 'const goes = await moves(win, () => context.currentTime, STILL) || await wakeAudio(win); mine();', 'const goes = true;'), async f => assert.equal((await stuck({ files: f, kind: 'dead', ms: 4000 })).counts.played ?? 0, 0)],
  ['停住了字不自己走', swap('npc-voice-player.mjs', 'const t = run.slip ?', 'const t = false ?'), async f => told(await stuck({ files: f, kind: 'dead', when: 'middle', ms: 4500 }), 3200, '字')],
  ['停住了後面那段不接', swap('npc-voice-player.mjs', "noteVoice('stalled'); this.#halt(run); this.dispatchEvent(new Event('ended'));", ''), async f => told(await stuck({ files: f, kind: 'dead', live: true, when: 'middle', ms: 7000 }), 6500, '後面')],
  ['只 resume、不先 suspend', swap('npc-voice-player.mjs', 'await within(win, WAKE, context.suspend()); ', ''), async f => near((await stuck({ files: f, ms: 3000 })).loud, voice(50), '叫醒')],
  ['點畫面不量時鐘', swap('media-volume.js', ".then(player => player.wakeAudio())", ''), async f => near((await tapped(f)).touchend, 0.5, '點一下')],
  ['時鐘死了還把元素接進去', swap('media-volume.js', ' || window.roMediaVolume.dead) {', ') {'), async f => assert.equal((await stuck({ files: f, kind: 'dead', spare: true, ms: 4000 })).sources, 0)],
]) test(`改壞要紅：${String(name)}`, async () => { await assert.rejects(run(files), assert.AssertionError); });
