// G8L-211 phone-std 8e（使用者 12/22「海姆達爾傳送為什麼要到 40 MB」「太大了，業界怎麼做」）：整頁一捲過場影片（heimdall-media.mjs filmReel）。
// 規則一句話：世界地圖傳送和服務共用同一個 <video>；平常不掛影片（沒有解碼器），只把下一支的壓縮檔放在記憶體；玩家按下的那個手勢裡掛上去並解鎖，
//   演完、跳過、取消、失敗、沒人要都立刻拿下來；影片每次照演，不重抓檔案。
// 真模組（傳送 createHeimdallMedia、服務 createServiceMedia 接在同一個元素上），只有 DOM、影片與網路是假的。每個判斷點一個變異，必須紅。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), source = file => readFileSync(join(DASH, file), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'g211-film-reel-')), MEDIA = 'heimdall-media.mjs', SERVICE = 'service-entry-heimdall.mjs';
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
let made = 0;
// 兩支模組放同一個資料夾：服務那支 import 到的就是（可能改壞的）這一份
async function load(file, from, to) {
  const at = join(dir, `m${made++}`); mkdirSync(at);
  for (const name of [MEDIA, SERVICE]) { let text = source(name); if (name === file) { assert.equal(text.split(from).length, 2, `變異錨點要剛好一處：${from}`); text = text.replace(from, () => to); } writeFileSync(join(at, name), text); }
  const [media, service] = await Promise.all([MEDIA, SERVICE].map(name => import(pathToFileURL(join(at, name)).href)));
  return { ...media, ...service };
}
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const urls = { live: new Set(), made: 0 }, create = URL.createObjectURL, revoke = URL.revokeObjectURL; // 記憶體網址：做幾個、收幾個
URL.createObjectURL = blob => { const u = create.call(URL, blob); urls.live.add(u); urls.made++; return u; }; URL.revokeObjectURL = u => { urls.live.delete(u); revoke.call(URL, u); };

class Node extends EventTarget {
  children = []; parentNode = null; dataset = {}; attrs = {}; classes = new Set(); style = { setProperty() {} }; hidden = false; textContent = '';
  classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) };
  get firstChild() { return this.children[0] ?? null; }
  insertBefore(node, before) { const old = node.parentNode; if (old) old.children.splice(old.children.indexOf(node), 1); const i = this.children.indexOf(before); this.children.splice(i < 0 ? this.children.length : i, 0, node); node.parentNode = this; return node; }
  append(...nodes) { for (const n of nodes) this.insertBefore(n, null); }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; }
}
// decoder：HTML 規格裡 load() 之後，有 src＝佔一個解碼器，沒有 src＝還回去
class Video extends Node {
  loads = []; plays = 0; paused = true; currentTime = 0; instant = true; readyState = 0; decoder = false; seen = []; reject = false;
  set src(v) { this.attrs.src = v; } get src() { return this.attrs.src ?? ''; }
  load() { this.loads.push(this.src || null); this.decoder = Boolean(this.src); this.readyState = this.src && this.instant ? 4 : 0; }
  arrive() { this.readyState = 4; this.dispatchEvent(new Event('canplay')); } finish() { this.dispatchEvent(new Event('ended')); } fail() { this.dispatchEvent(new Event('error')); }
  requestVideoFrameCallback(fn) { this.seen.push(fn); } frame() { for (const fn of this.seen.splice(0)) fn(); }
  pause() { this.paused = true; } play() { this.plays++; if (this.reject) return Promise.reject(Error('擋下')); this.paused = false; return Promise.resolve(); }
}
const shown = video => !video.hidden && !video.classes.has('hidden'), empty = video => [video.getAttribute('src'), video.decoder];
const WAITS = { login: 5, readiness: 300, load: 1500, playback: 1500, unused: 300 }; // 期限放寬：電腦忙時一卡就是上百毫秒，不能先到期；要等期限的地方等結果，不等固定毫秒
function rig(mod, { instant = true, first = '傳送', hold = false } = {}) {
  const video = Object.assign(new Video(), { instant }), overlay = new Node(), status = new Node(), stage = new Node(), skip = new Node(), asked = [], ahead = [], idles = [], stills = [], log = [], waits = [];
  const page = { wide: false, full: false, bytes: true, random: 0, clock: 0, turn: null, hold };
  overlay.append(new Node(), video, status); stage.append(skip);
  const common = { covered: () => page.full, prefetch: except => ahead.push(except), idle: fn => idles.push(fn), random: () => page.random, wide: () => page.wide, turn: fn => { page.turn = fn; }, diary: (...row) => log.push(row), now: () => page.clock,
    fetchImpl: (url, { priority, signal }) => { asked.push({ url, priority, signal }); const answer = { ok: page.bytes, status: page.bytes ? 200 : 404, blob: async () => new Blob([url]) }; return page.hold ? new Promise(ok => { waits.push(() => ok(answer)); }) : Promise.resolve(answer); } };
  const make = { 傳送: () => mod.createHeimdallMedia({ video, overlay, status, body: new Node(), createImage: () => { const i = {}; stills.push(i); return i; }, timing: WAITS, ...common }),
    服務: () => mod.createServiceMedia(video, { stage, timing: WAITS, ...common }) };
  const side = { [first]: make[first]() }, second = first === '傳送' ? '服務' : '傳送'; side[second] = make[second]();
  return { video, overlay, status, stage, skip, asked, ahead, stills, log, page, side, idles, names: () => asked.map(a => a.url.split('-transfer-')[1].split('.')[0]), arrive() { for (const ok of waits.splice(0)) ok(); }, run() { for (const fn of idles.splice(0)) fn(); },
    play: kind => (kind === '傳送' ? side.傳送.play({ mapId: 'geffen', name: '吉芬' }) : side.服務.play()), box: kind => (kind === '傳送' ? overlay : stage),
    async ready() { this.run(); if (!asked.length) void side.傳送.preload(); await tick(); }, async watch(kind) { side[kind].unlock(); const src = video.src, p = this.play(kind); await tick(1); const seen = shown(video); video.finish(); const end = await p; if (kind === '傳送') side.傳送.stop(); await tick(); return { src, end, seen }; },
    done() { side.傳送.dispose(); side.服務.dispose(); } };
}
const KINDS = ['傳送', '服務'], other = kind => KINDS[1 - KINDS.indexOf(kind)];
const RULES = {
  async 平常不掛影片(mod, kind) {
    const r = rig(mod, { first: kind }); assert.equal(await r.side.傳送.preload(), 'READY'); assert.equal(await r.side.服務.preload(), 'READY'); await r.side.傳送.preload('high');
    assert.deepEqual([r.asked.length, r.video.loads.length, r.video.plays, ...empty(r.video)], [1, 0, 0, null, false], '兩邊都要：壓縮檔抓一次，元素是空的、沒有解碼器'); r.done();
  },
  async 按下當下就掛上去(mod, kind) {
    const r = rig(mod); await r.ready(); r.side[kind].unlock(); // 下面都在同一個工作裡：iOS 只認手勢裡的 play()
    assert.deepEqual([r.video.src.startsWith('blob:'), r.video.decoder, r.video.plays, r.video.muted, shown(r.video) && r.video.parentNode !== r.overlay], [true, true, 1, true, false]);
    r.side[kind].unlock(); assert.deepEqual([r.video.plays, r.video.loads.length], [2, 1], '手指按下之後的點擊也要播（iPhone 只認點擊），影片不重掛');
    await tick(1); assert.deepEqual([r.video.paused, r.video.currentTime], [true, 0], '只是準備：停在開頭'); r.done();
  },
  async 演的那邊拿到元素(mod, kind) {
    const r = rig(mod); await r.ready(); if (kind === '傳送') { await r.watch('服務'); r.run(); await tick(); }
    r.side[kind].unlock(); const p = r.play(kind); await tick(1); const box = r.box(kind);
    assert.deepEqual([r.video.paused, shown(r.video), r.video.parentNode === box], [false, true, true]);
    assert.ok(box.children.indexOf(r.video) < box.children.indexOf(kind === '傳送' ? r.status : r.skip), '疊在狀態字與跳過鈕下面'); r.video.finish(); assert.equal(await p, 'ended'); r.done();
  },
  async 演完立刻拿下來(mod, kind) {
    const r = rig(mod); await r.ready(); urls.live.clear(); r.side[kind].unlock(); const p = r.play(kind); await tick(1); assert.equal(urls.live.size, 1); r.video.finish(); assert.equal(await p, 'ended'); await tick();
    assert.deepEqual([...empty(r.video), urls.live.size], [null, false, 0], '傳送：等抵達的那段也不留；記憶體網址收掉'); if (kind === '傳送') assert.equal(r.overlay.dataset.presentation, 'waiting', '畫面照舊等抵達'); r.done();
  },
  async 取消與失敗也拿下來(mod, kind) {
    const r = rig(mod); await r.ready(); let p = r.play(kind); await tick(1); r.side[kind].stop(); assert.equal(await p, 'cancelled'); assert.deepEqual(empty(r.video), [null, false], '中途停掉');
    r.run(); await tick(); r.video.reject = true; p = r.play(kind); assert.equal(await p, kind === '傳送' ? 'fallback' : 'failed'); await tick(); assert.deepEqual(empty(r.video), [null, false], '瀏覽器不讓播');
    r.video.reject = false; r.side[kind].stop(); r.run(); await tick(); r.video.instant = false; p = r.play(kind); assert.equal(await p, kind === '傳送' ? 'fallback' : 'failed'); await tick(); assert.deepEqual(empty(r.video), [null, false], '等不到可以播'); r.done();
  },
  async 沒人要就拿下來(mod, kind) {
    const r = rig(mod); await r.ready(); r.side[kind].unlock(); assert.ok(r.video.decoder); for (let i = 0; i < 100 && r.video.decoder; i++) await tick(20); assert.deepEqual(empty(r.video), [null, false], '手指滑開、沒點下去');
    r.side[kind].unlock(); r.side[kind].stop(); assert.deepEqual(empty(r.video), [null, false], '伺服器拒絕或同一張圖不演：當下拿掉'); await tick(1);
    const w = await r.watch(kind); assert.deepEqual([w.end, w.seen, r.asked.length], ['ended', true, 1], '下一次照演，沒演過的那支不重抓'); r.done();
  },
  async 剛按下的不會被另一邊收走(mod, kind) {
    const r = rig(mod); await r.ready(); r.side[kind].unlock(); r.side[other(kind)].stop(); assert.ok(r.video.decoder, '例如按服務的同時世界地圖正在關'); const p = r.play(kind); await tick(1); r.side[other(kind)].stop(); r.side[other(kind)].unlock();
    assert.deepEqual([r.video.paused, shown(r.video), r.video.loads.length, r.video.muted], [false, true, 1, kind === '服務'], '正在演：另一邊收場、按下都動不到'); r.video.finish(); assert.equal(await p, 'ended'); r.done();
  },
  async 換邊演就收掉前一邊(mod, kind) {
    const r = rig(mod); await r.ready(); const p = r.play(kind); await tick(1); const q = r.play(other(kind)); await tick(1); assert.equal(await p, 'cancelled', '前一邊的等待有結果，不會永遠掛著');
    await tick(1); assert.deepEqual([r.video.parentNode === r.box(other(kind)), r.video.paused, shown(r.video)], [true, false, true]); r.video.finish(); assert.equal(await q, 'ended'); r.done();
  },
  async 每趟換一支結尾(mod, kind) {
    const r = rig(mod); await r.ready(); for (const k of [kind, other(kind), kind, kind, other(kind)]) { const w = await r.watch(k); assert.deepEqual([w.end, w.seen], ['ended', true], `${k}：看得到`); const n = r.asked.length; assert.equal(r.idles.length, 1, '等閒置才抓下一支'); r.run(); await tick(); assert.equal(r.asked.length, n + 1); }
    const names = r.names(); for (let i = 1; i < names.length; i++) assert.notEqual(names[i], names[i - 1], '相鄰兩趟結尾不同，不論哪一邊演的'); assert.ok(r.asked.every(a => a.priority === 'low')); r.done();
  },
  async 還沒抓到手就按(mod, kind) {
    const r = rig(mod, { instant: false, hold: true }); void r.side.傳送.preload(); r.side[kind].unlock(); const url = r.asked[0].url;
    assert.deepEqual([r.video.src, r.video.plays, r.asked[0].signal.aborted], [url, 1, true], '直接用網址；抓到一半的那份不要了，不抓兩份'); const p = r.play(kind); r.video.arrive(); await tick(1); assert.ok(shown(r.video)); r.arrive(); await tick(); r.video.finish(); assert.equal(await p, 'ended'); assert.equal(r.asked.length, 1); r.done();
  },
  async 轉方向換版本(mod) {
    const r = rig(mod); await r.ready(); r.page.random = 0.5; r.page.wide = true; r.page.turn(); await tick(); assert.deepEqual(r.names(), ['stern', 'stern-wide'], '同一支結尾換橫版');
    r.page.turn(); await tick(); assert.equal(r.asked.length, 2, '沒變就不抓'); r.page.wide = false; r.page.full = true; r.page.turn(); await tick(); assert.equal(r.asked.length, 2, '全螢幕裡轉來轉去不抓'); r.page.full = false; r.side.傳送.turned(); await tick(); assert.deepEqual(r.names(), ['stern', 'stern-wide', 'stern'], '離開全螢幕才換回來');
    r.page.wide = true; r.side.服務.unlock(); assert.ok(r.video.src.includes('stern-wide'), '來不及換就按：直接用對的那一版'); await tick(1); const w = r.play('服務'); await tick(1); r.page.turn(); assert.ok(r.video.src.includes('stern-wide'), '正在演不換'); r.video.finish(); assert.equal(await w, 'ended'); r.done();
    const n = rig(mod); n.page.wide = true; n.page.turn(); assert.equal(n.asked.length, 0, '還沒要過影片：轉方向不抓'); n.done();
  },
  async 登入只抓一次(mod) {
    const r = rig(mod); r.side.服務.scheduleLogin({}); r.side.傳送.scheduleLogin({}); await tick(20); assert.deepEqual([r.asked.length, r.ahead, r.video.decoder], [1, ['stern'], false], '兩邊都排：抓一支，另外兩支只進瀏覽器快取');
    const s = rig(mod); s.side.傳送.scheduleLogin({ saveData: true }); s.side.服務.scheduleLogin({ effectiveType: '3g' }); await tick(20); assert.deepEqual([s.asked.length, s.ahead.length], [0, 0], '省流量：不先抓'); const w = await s.watch('服務'); assert.deepEqual([w.end, w.src.startsWith('/assets/')], ['ended', true], '要用時照演');
    const h = rig(mod); h.side.傳送.scheduleLogin({}, () => false); await tick(20); assert.equal(h.asked.length, 0, '畫面不在：不抓'); const d = rig(mod); d.page.wide = true; d.side.傳送.scheduleLogin({}); await tick(20); assert.deepEqual([d.asked.length, d.ahead.length], [1, 0], '電腦只抓要演的那支'); const q = rig(mod, { instant: false }); q.side.傳送.scheduleLogin({}); q.side.服務.unlock(); await tick(20); assert.deepEqual([q.asked.length, q.video.decoder], [0, true], '比計時器早按：元素自己在抓，不再多抓一份'); for (const x of [r, s, h, d, q]) x.done();
  },
  async 省流量演完不先抓(mod, kind) {
    const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { connection: { saveData: true } } });
    try { const r = rig(mod); await r.watch(kind); r.run(); await tick(); assert.equal(r.asked.length, 0); r.done(); } finally { Object.defineProperty(globalThis, 'navigator', was); }
  },
  async 檔案壞了重抓(mod, kind) {
    const r = rig(mod); r.page.bytes = false; assert.equal(await r.side.傳送.preload(), 'FAILED'); assert.equal(r.overlay.dataset.mediaState, 'FAILED'); r.page.bytes = true; assert.equal(await r.side.傳送.preload(), 'READY', '抓不到：下次再抓'); r.done();
    const q = rig(mod, { instant: false }); await q.ready(); const p = q.play(kind); q.video.fail(); assert.equal(await p, kind === '傳送' ? 'fallback' : 'failed'); q.side[kind].stop(); await tick(); q.run(); await tick(); assert.deepEqual([q.names(), q.side.傳送.state], [['stern', 'stern'], 'READY'], '解不開的那份丟掉、同一支重抓'); q.done();
  },
  async 日記(mod, kind) {
    const step = kind === '傳送' ? 'travel' : 'service', r = rig(mod); await r.ready(); r.page.clock = 1000; r.side[kind].unlock(); r.page.clock = 1040; r.side[kind].unlock(); const p = r.play(kind); await tick(1); assert.deepEqual(r.log, [], '還沒看到畫面'); r.page.clock = 1250; r.video.frame(); assert.deepEqual(r.log, [[step, 250]], '從第一下按到第一格'); r.video.finish(); await p; r.side.傳送.stop();
    r.run(); await tick(); const q = r.play(kind); await tick(1); r.video.frame(); assert.equal(r.log.length, 1, '不是玩家按的（登入還原）：不記'); r.video.finish(); await q; r.side.傳送.stop(); r.run(); await tick();
    r.video.instant = false; r.side[kind].unlock(); const w = r.play(kind); await w; assert.deepEqual(r.log.at(-1), [`${step}wait`], '走備用畫面'); r.done();
  },
  async 傳送畫面的底圖(mod) {
    for (const first of KINDS) { const r = rig(mod, { first }); assert.equal(r.stills.length, 0, '沒有影片時不載圖'); await r.side.服務.preload(); await r.side.傳送.preload(); assert.deepEqual([r.stills.length, r.overlay.dataset.mediaState, r.overlay.dataset.mediaEnding, r.overlay.dataset.mediaLayout], [1, 'READY', 'stern', 'portrait'], '不論誰先要：載一次、狀態照寫'); r.done(); }
  },
  async 二十趟不累積(mod) {
    const r = rig(mod); await r.ready(); urls.live.clear(); const before = urls.made; for (let i = 0; i < 20; i++) { const w = await r.watch(KINDS[i % 2]); assert.deepEqual([w.end, w.seen], ['ended', true]); r.run(); await tick(); }
    assert.deepEqual([urls.made - before, urls.live.size, ...empty(r.video), r.asked.length], [20, 0, null, false, 21], '每趟一個記憶體網址、都收掉；每支抓一次'); r.done();
  },
};
const ONCE = ['轉方向換版本', '登入只抓一次', '傳送畫面的底圖', '二十趟不累積'];
for (const [name, rule] of Object.entries(RULES)) for (const kind of ONCE.includes(name) ? [null] : KINDS) void test(`${name}${kind ? `（${kind}）` : ''}`, { timeout: 30000 }, async () => rule(await load(), kind));
void test('整頁只有一支影片，全螢幕不另走一套', () => {
  const entry = source('service-entry.mjs'), html = source('index.html'), app = source('app.js'), screen = source('odin-fullscreen.mjs');
  assert.doesNotMatch(entry, /el\('video'/); assert.match(entry, /createServiceMedia\(document\.querySelector\('#worldMapTravelVideo'\), \{stage:cinematic,/); assert.match(entry, /\.finally\(\(\)=>media\.stop\(\)\)/, '服務進場結束（含同一張圖不演影片）：拿下來');
  assert.equal(html.match(/<video id="worldMapTravelVideo" class="service-entry-film"/g)?.length, 1, '樣式兩邊都吃得到（service-entry.css .service-entry-film）');
  assert.match(app, /heimdallMedia\?\.turned\(\);/); assert.doesNotMatch(app, /pageCovered/); assert.doesNotMatch(screen, /entered/);
});

const BAD = [
  ['各自一捲', MEDIA, 'if (video[REEL]) return video[REEL];', '', '平常不掛影片'],
  ['備好就掛上去', MEDIA, "want.blob = blob; to('READY');", "want.blob = blob; to('READY'); void mount();", '平常不掛影片'],
  ['按下不掛', MEDIA, 'void mount(); video.muted = true;', 'video.muted = true;', '按下當下就掛上去'],
  ['點擊不播', MEDIA, 'if (owner) return;\n      presser', 'if (owner || presser) return;\n      presser', '按下當下就掛上去'],
  ['解鎖沒靜音', MEDIA, 'void mount(); video.muted = true;', 'void mount();', '按下當下就掛上去'],
  ['解鎖後不停', MEDIA, 'if (!owner && mounted) { video.pause(); video.currentTime = 0; }', '', '按下當下就掛上去'],
  ['元素不搬', MEDIA, 'if (video.parentNode && video.parentNode !== stage) stage.insertBefore(video, before);', '', '演的那邊拿到元素', '服務'],
  ['蓋住狀態字', MEDIA, 'reel.take(me, overlay, status,', 'reel.take(me, overlay, null,', '演的那邊拿到元素'],
  ['蓋住跳過鈕', SERVICE, 'stage?.firstChild', 'null', '演的那邊拿到元素', '服務'],
  ['另一邊藏的不清', MEDIA, "video.hidden = false; video.classList.remove('hidden');\n      return mount();", 'return mount();', '每趟換一支結尾'],
  ['傳送演完還掛著', MEDIA, '{ showFallback(destination); reel.drop(me); }\n        resolve', 'showFallback(destination);\n        resolve', '演完立刻拿下來'],
  ['服務演完還掛著', SERVICE, 'arrivedAsked=false;end();}});', 'arrivedAsked=false;}});', '演完立刻拿下來', '服務'],
  ['不還解碼器', MEDIA, "video.removeAttribute('src'); video.load();", "video.removeAttribute('src');", '演完立刻拿下來'],
  ['記憶體網址不收', MEDIA, 'if (made) URL.revokeObjectURL(made);', '', '演完立刻拿下來'],
  ['備用畫面時還掛著', MEDIA, "{ showFallback(destination); reel.drop(me); reel.waited('travel'); return 'fallback'; }", "{ showFallback(destination); reel.waited('travel'); return 'fallback'; }", '取消與失敗也拿下來'],
  ['沒人要還掛著', MEDIA, 'if (!owner) { presser = null; unmount(); }', '', '沒人要就拿下來'],
  ['拒絕後還掛著', MEDIA, 'if ((owner ?? presser ?? who) !== who) return false;', 'if (owner !== who) return false;', '沒人要就拿下來'],
  ['另一邊收走剛按下的', MEDIA, 'if ((owner ?? presser ?? who) !== who) return false;', 'if ((owner ?? who) !== who) return false;', '剛按下的不會被另一邊收走'],
  ['演出中照解鎖', MEDIA, 'if (owner) return;\n      presser', 'presser', '剛按下的不會被另一邊收走'],
  ['前一邊掛著', MEDIA, 'if (owner && owner !== who) lost?.();', '', '換邊演就收掉前一邊'],
  ['結尾重複', MEDIA, 'last = film.ending; film = null;', 'film = null;', '每趟換一支結尾'],
  ['壞掉後不再抓', MEDIA, 'else if (film && !film.blob && !bytes) more();', '', '檔案壞了重抓'],
  ['演完不抓下一支', MEDIA, 'film = null; forget(); more(); }', 'film = null; forget(); }', '每趟換一支結尾'],
  ['演完馬上抓', MEDIA, 'const more = () => idle(() => {', 'const more = () => (void prepare(), idle)(() => {', '每趟換一支結尾'],
  ['傳送播過不算', MEDIA, 'reel.give(me, played); played = false;', 'reel.give(me, false); played = false;', '每趟換一支結尾'],
  ['服務播過不算', SERVICE, 'video.hidden = false; played = true;', 'video.hidden = false;', '每趟換一支結尾', '服務'],
  ['抓兩份', MEDIA, "if (!made) forget(); // the element", '// the element', '還沒抓到手就按'],
  ['轉方向不換', MEDIA, 'if (film && !mounted && !covered()) void prepare();', '', '轉方向換版本'],
  ['全螢幕裡也換', MEDIA, 'if (film && !mounted && !covered()) void prepare();', 'if (film && !mounted) void prepare();', '轉方向換版本'],
  ['沒要過也抓', MEDIA, 'if (film && !mounted && !covered()) void prepare();', 'if (!mounted && !covered()) void prepare();', '轉方向換版本'],
  ['轉方向重抽', MEDIA, 'film = was ? filmOf(was.ending, wide()) :', 'film = false ? filmOf(was.ending, wide()) :', '轉方向換版本'],
  ['用錯版本', MEDIA, "if (film && (film.layout === 'wide') === wide()) return film;", 'if (film) return film;', '轉方向換版本'],
  ['登入抓兩次', MEDIA, 'if (loginTimer || bytes || deferHeimdallPreload(connection)) return;', 'if (bytes || deferHeimdallPreload(connection)) return;', '登入只抓一次'],
  ['早按還多抓一份', MEDIA, 'clearTimeout(loginTimer); loginTimer = null; // picked', '// picked', '登入只抓一次'],
  ['登入省流量照抓', MEDIA, 'if (loginTimer || bytes || deferHeimdallPreload(connection)) return;', 'if (loginTimer || bytes) return;', '登入只抓一次'],
  ['登入畫面不在照抓', MEDIA, 'if (!stillVisible()) return;', '', '登入只抓一次'],
  ['省流量照抓下一支', MEDIA, 'if (!deferHeimdallPreload(globalThis.navigator?.connection)) void prepare(); });', 'void prepare(); });', '省流量演完不先抓'],
  ['404 當成功', MEDIA, 'if (!response.ok) throw Error(String(response.status));', '', '檔案壞了重抓'],
  ['抓不到就算了', MEDIA, "{ bytes = stopFetch = null; to('FAILED'); }", "to('FAILED');", '檔案壞了重抓'],
  ['壞掉的留著用', MEDIA, 'if (film?.url === url) { delete film.blob; forget(); }', '', '檔案壞了重抓'],
  ['日記沒按也記', MEDIA, 'if (presser !== who) pressedAt = null;', 'pressedAt ??= 0;', '日記'],
  ['日記從最後一下算', MEDIA, 'pressedAt ??= now();', 'pressedAt = now();', '日記'],
  ['日記不記備用', MEDIA, 'waited(step) { diary(`${step}wait`); },', 'waited() {},', '日記'],
  ['底圖等傳送自己抓才有', MEDIA, 'reel.watch(show); show(reel.state, reel.film);', '', '傳送畫面的底圖'],
];
for (const [name, file, from, to, rule, kind = '傳送'] of BAD) void test(`變異 ${name} 必須紅`, { timeout: 30000 }, async () => {
  const mod = await load(file, from, to);
  await assert.rejects(async () => RULES[rule](mod, ONCE.includes(rule) ? null : kind), error => error instanceof assert.AssertionError, `${name} 沒被抓到`);
});
