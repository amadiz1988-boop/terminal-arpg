// G8L-211 phone-std 8a／8b：看不到的東西不佔資源。
// 8a 規則一句話：眼睛全螢幕（蓋住所有傳送／服務按鈕）時，兩支過場影片的元素放掉影片（解碼器），位元組留在瀏覽器快取；離開全螢幕就在同一個元素把同一支載回來；
//     演出中、解鎖中、不在全螢幕時一律不放（影片每次都要照演）。
// 8b 規則一句話：排行榜頁沒顯示、小地圖不在畫面上（捲走、換頁籤、被全螢幕蓋住）就沒有每格重畫；回到畫面上立刻接上。
// 每個判斷點一個變異，必須紅。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), url = file => pathToFileURL(join(DASH, file)).href;
const source = file => readFileSync(join(DASH, file), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'g211-phone-idle-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
let made = 0;
async function load(file, from, to) {
  if (from === undefined) return import(url(file));
  const text = source(file);
  assert.equal(text.split(from).length, 2, `變異錨點要剛好一處：${from}`);
  const out = join(dir, `m${made++}.mjs`);
  writeFileSync(out, text.replace(from, () => to).replace("from './heimdall-media.mjs'", `from '${url('heimdall-media.mjs')}'`));
  return import(pathToFileURL(out).href);
}
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

class Video extends EventTarget {
  attrs = {}; dataset = {}; classes = new Set(); loads = []; plays = 0; paused = true; currentTime = 0; hidden = true; instant = true; readyState = 0; pendingPlays = false;
  classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) };
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; }
  set src(v) { this.attrs.src = v; } get src() { return this.attrs.src ?? ''; }
  load() { this.loads.push(this.attrs.src ?? null); this.readyState = this.attrs.src && this.instant ? 4 : 0; } // 沒有 src 的 load()＝解碼器還回去（HTML 規格：networkState EMPTY）
  arrive() { this.readyState = 4; this.dispatchEvent(new Event('canplay')); }
  pause() { this.paused = true; } play() { this.plays++; this.paused = false; return this.pendingPlays ? new Promise(() => {}) : Promise.resolve(); }
}
// 兩支影片同一張表：傳送（heimdall-media.mjs createHeimdallMedia）、服務（service-entry-heimdall.mjs createServiceMedia）
const KINDS = {
  傳送: { file: 'heimdall-media.mjs', make: (mod, video, opts) => { const node = () => new Video();
    return mod.createHeimdallMedia({ video, overlay: node(), status: node(), body: node(), createImage: () => ({}), wide: () => false, random: () => 0,
      timing: { login: 5, readiness: 15, load: 40, playback: 60 }, ...opts }); }, start: media => media.play({ mapId: 'geffen', name: '吉芬' }) },
  服務: { file: 'service-entry-heimdall.mjs', make: (mod, video, { prefetch: _, ...opts }) => mod.createServiceMedia(video, { timing: { login: 5, load: 40, playback: 60 }, ...opts }), start: media => media.play() },
};
async function rig(kind, mod, { instant = true } = {}) {
  const video = Object.assign(new Video(), { instant }), kept = [], ahead = [], screen = { full: false };
  const media = KINDS[kind].make(mod, video, { covered: () => screen.full, keep: file => kept.push(file), prefetch: except => ahead.push(except) });
  return { media, video, kept, ahead, enter() { screen.full = true; media.release(); }, leave() { screen.full = false; media.resume(); }, screen, play: () => KINDS[kind].start(media) };
}
const RULES = {
  async 全螢幕放掉離開載回(kind, mod) {
    const r = await rig(kind, mod);
    assert.equal(await r.media.preload(), 'READY'); const film = r.video.src; assert.ok(film);
    r.enter();
    assert.deepEqual([r.video.getAttribute('src'), r.video.loads.at(-1)], [null, null], '全螢幕：元素沒有影片、解碼器還回去');
    assert.deepEqual(r.kept, [film], '那支影片的位元組留在瀏覽器快取');
    const loads = r.video.loads.length; r.media.release(); r.media.release();
    assert.equal(r.video.loads.length, loads, '已經放掉：不重複做');
    r.leave();
    assert.deepEqual([r.video.src, r.video.loads.at(-1)], [film, film], '離開全螢幕：同一個元素載回同一支（沒播過就不重抽）');
    assert.equal(await r.media.preload(), 'READY');
    const p = r.play(); await tick(2); assert.equal(r.video.paused, false, '照演'); r.video.dispatchEvent(new Event('ended')); assert.equal(await p, 'ended'); r.media.dispose();
  },
  async 視窗模式不放(kind, mod) {
    const r = await rig(kind, mod); await r.media.preload(); const loads = r.video.loads.length;
    r.media.release(); assert.equal(r.video.loads.length, loads, '不在全螢幕：影片一直備著'); assert.ok(r.video.src);
    r.media.resume(); assert.equal(r.video.loads.length, loads, '沒放掉過：離開全螢幕不重載'); r.media.dispose();
  },
  async 還在載就等載完(kind, mod) {
    const r = await rig(kind, mod, { instant: false }); void r.media.preload(); const film = r.video.src;
    r.enter(); assert.equal(r.video.src, film, '載到一半不砍（砍了那次載入永遠不會結束）');
    r.video.arrive(); await tick(1); assert.equal(r.video.getAttribute('src'), null, '載完才放掉'); r.leave(); assert.equal(r.video.src, film);
    const q = await rig(kind, mod, { instant: false }); void q.media.preload(); q.enter(); q.leave(); q.video.arrive(); await tick(1);
    assert.ok(q.video.src, '載完時已經離開全螢幕：留著'); r.media.dispose(); q.media.dispose();
  },
  async 演出中不放(kind, mod) {
    const r = await rig(kind, mod); const p = r.play(); await tick(2); const film = r.video.src;
    r.enter(); assert.equal(r.video.src, film, '影片正在演'); r.video.dispatchEvent(new Event('ended')); assert.equal(await p, 'ended'); r.media.dispose();
  },
  async 解鎖中不放(kind, mod) {
    const r = await rig(kind, mod); await r.media.preload(); r.video.pendingPlays = true; r.media.unlock();
    r.enter(); assert.ok(r.video.src, '點擊解鎖還沒完成（iPhone 的有聲播放靠它）'); r.media.dispose();
  },
  async 播過的放掉後換一支(kind, mod) {
    const r = await rig(kind, mod); const p = r.play(); await tick(2); const film = r.video.src; r.video.dispatchEvent(new Event('ended')); await p; r.media.stop(); await tick(1);
    r.enter(); assert.equal(r.video.getAttribute('src'), null, '播過的那支也放掉'); r.leave();
    assert.ok(r.video.src && r.video.src !== film, '下一趟照舊抽另一支結尾');
    const next = r.play(); await tick(2); const second = r.video.src; r.video.dispatchEvent(new Event('ended')); await next; r.media.stop(); await tick(1); await r.media.preload();
    assert.notEqual(r.video.src, second, '沒進全螢幕也照舊：演完換一支'); r.media.dispose();
  },
  async 登入時已在全螢幕(kind, mod) {
    const r = await rig(kind, mod); r.screen.full = true; r.media.scheduleLogin({}); await tick(20);
    assert.equal(r.video.loads.length, 0, '不建解碼器'); if (kind === '傳送') assert.deepEqual(r.ahead, [null], '三支的位元組先抓');
    r.leave(); assert.ok(r.video.src, '離開全螢幕才載'); r.media.dispose();
  },
  async 省流量不自己載(kind, mod) {
    const r = await rig(kind, mod); r.media.scheduleLogin({ saveData: true }); await tick(20); r.enter(); r.leave();
    assert.deepEqual([r.video.loads.length, r.kept.length, r.ahead.length], [0, 0, 0], '玩家要省流量：進出全螢幕也不下載'); r.media.dispose();
  },
};
for (const kind of Object.keys(KINDS)) for (const [name, rule] of Object.entries(RULES)) void test(`8a ${kind}影片：${name}`, { timeout: 30000 }, async () => rule(kind, await load(KINDS[kind].file)));
async function clickPlays(mod) {
  const r = await rig('服務', mod, { instant: false }); r.video.pendingPlays = true;
  r.media.unlock(); assert.equal(r.video.plays, 1, '手指按下'); r.media.unlock(); assert.equal(r.video.plays, 2, '點擊也要播：iPhone 只認點擊這一下，影片還在載也一樣'); r.media.dispose();
}
void test('8a 服務影片：影片還在載時，點擊那一下照樣解鎖', { timeout: 30000 }, async () => clickPlays(await load('service-entry-heimdall.mjs')));
void test('8a 位元組：低優先抓一次整檔，失敗不影響玩家', async () => {
  const { keepFilmBytes } = await load('heimdall-media.mjs'), asked = []; let read = 0;
  keepFilmBytes('/a.mp4', (file, init) => { asked.push([file, init.priority]); return Promise.resolve({ arrayBuffer: async () => { read++; } }); }); await tick(1);
  assert.deepEqual([asked, read], [[['/a.mp4', 'low']], 1]); keepFilmBytes('/b.mp4', () => Promise.reject(Error('斷線'))); keepFilmBytes('/c.mp4', null); await tick(1);
});

// 8b 與接線：從玩家頁原始碼取出那幾個函式，配假畫面跑
const UNCOVERED = { $: () => null, logRows() {}, followLogBottom() {}, odinDamageView: null, renderNativeLogFreshness() {}, payHall() {} }; // pageUncovered 補畫紀錄與大廳那幾支，這裡不測
const page = playerPageSource();
const cut = (text, start, end) => { const from = text.indexOf(start), to = text.indexOf(end, from); assert.ok(from >= 0 && to > from, `${start} … ${end}`); return text.slice(from, to); };
function frames() { let id = 0; const list = new Map(); return { raf: fn => { list.set(++id, fn); return id; }, cancel: n => list.delete(n), size: () => list.size, step: now => { const run = [...list.values()]; list.clear(); for (const fn of run) fn(now); } }; }
function ranking(text = page) {
  const f = frames(), nodes = new Map(); let active = false, paints = 0;
  const $ = key => { if (!nodes.has(key)) nodes.set(key, { on: [], append() {}, classList: { contains: c => c === 'active' && active }, addEventListener(type, fn) { this.on.push(fn); } }); return nodes.get(key); };
  const c = vm.createContext({ $, document: { createElement: () => ({}), querySelectorAll: () => [{ dataset: { rank: '1' } }] }, rankingJobIds: [], jobNames: {}, loadRanking() {}, rankingState: { entries: [{ rank: 1 }] },
    paintRankingCharacter: () => { paints++; }, requestAnimationFrame: f.raf, cancelAnimationFrame: f.cancel });
  vm.runInContext(cut(text, 'function setupRankings()', '\n}\n') + '\n}\nsetupRankings();', c);
  return { f, show(on) { active = on; }, tab() { for (const fn of $('[data-tab="rankings"]').on) fn(); }, paints: () => paints };
}
function rankingRule(text) {
  const r = ranking(text);
  assert.equal(r.f.size(), 0, '沒開排行榜：沒有每格迴圈');
  r.show(true); r.tab(); r.tab(); assert.equal(r.f.size(), 1, '連點頁籤也只有一條迴圈');
  r.f.step(16); r.f.step(32); assert.deepEqual([r.paints(), r.f.size()], [2, 1], '顯示時每格畫一次');
  r.show(false); r.f.step(48); r.f.step(64); assert.deepEqual([r.paints(), r.f.size()], [2, 0], '換到別頁：停');
  r.show(true); r.tab(); r.f.step(80); assert.equal(r.paints(), 3, '回來：接上');
}
void test('8b 排行榜：只在自己那頁顯示時跑', () => rankingRule());
async function wiring(text = page) {
  const log = []; let loaded = null;
  const c = vm.createContext({ ...UNCOVERED, minimapFrame: 1, requestAnimationFrame() {}, paintMinimap() {}, heimdallMedia: { release: () => log.push('傳送放'), resume: () => { log.push('傳送載'); return new Promise(ok => { loaded = ok; }); } }, window: { ServiceEntryContext: { film: on => log.push(on ? '服務載' : '服務放') } } });
  vm.runInContext(cut(text, 'function pageCovered()', 'function loadOdinExplore()'), c);
  c.pageCovered(); assert.deepEqual(log.splice(0), ['傳送放', '服務放']);
  c.pageUncovered(); await tick(); assert.deepEqual(log.splice(0), ['傳送載'], '先載傳送那支'); loaded('READY'); await tick(); assert.deepEqual(log, ['服務載'], '載好才輪到服務那支：一次只建一個解碼器');
}
void test('8a 接線：進全螢幕兩支都放，離開先載傳送那支', () => wiring());
function minimap(text = page) {
  const f = frames(); let draws = 0, sized = 0, full = false, seen = null;
  const ctx = new Proxy({}, { get: (_, k) => (k === 'fillRect' ? () => { draws++; } : () => {}), set: () => true }), canvas = { width: 300, height: 300, dataset: {}, getContext: () => ctx, closest: () => 'wrap' };
  const c = vm.createContext({ ...UNCOVERED, minimapFrame: null, minimapOnScreen: true, minimapLive: { players: [] }, minimapLastPaint: 0, minimapTracks: new Map([['m', { until: 1e9 }]]), damageFlashUntil: 0, mapField: null, $: () => canvas,
    syncMinimapCanvas: () => { sized++; }, document: { documentElement: { classList: { contains: k => k === 'odin-fs' && full } } }, requestAnimationFrame: f.raf, cancelAnimationFrame: f.cancel,
    IntersectionObserver: class { constructor(fn) { seen = on => fn([{ isIntersecting: !on }, { isIntersecting: on }]); } observe(node) { assert.equal(node, 'wrap'); } }, window: {}, heimdallMedia: null });
  vm.runInContext(cut(text, 'function paintMinimap(now)', '\n}\n') + '\n}\n' + cut(text, 'function pageUncovered()', '\n}\n') + '\n}\n' + cut(text, 'new IntersectionObserver((entries) => {\n  minimapOnScreen', '// G8L-211 S11-A'), c);
  return { f, see: on => seen(on), full(on) { full = on; if (!on) c.pageUncovered(); }, push() { if (!c.minimapFrame) c.minimapFrame = f.raf(c.paintMinimap); }, draws: () => draws, sized: () => sized };
}
function minimapRule(text) {
  const r = minimap(text); let now = 0; const run = n => { for (let i = 0; i < n; i++) r.f.step(now += 40); };
  r.push(); run(5); assert.equal(r.draws(), 5, '看得到、有東西在動：每格畫');
  r.see(false); run(5); assert.deepEqual([r.draws(), r.f.size()], [5, 0], '捲出畫面：停'); r.push(); run(1); assert.deepEqual([r.draws(), r.sized() > 5], [5, true], '收到新位置：只維持版面大小、不畫');
  r.see(true); run(1); assert.equal(r.draws(), 6, '回到畫面：立刻補畫');
  r.full(true); run(3); r.push(); run(3); assert.equal(r.draws(), 6, '被全螢幕蓋住：不畫'); r.full(false); run(1); assert.equal(r.draws(), 7, '離開全螢幕：立刻補畫');
}
void test('8b 小地圖：只在看得到時畫', () => minimapRule());

// 變異：每個判斷點改壞一處，指定的規則必須紅
const T = '傳送', S = '服務';
const BAD = {
  '8a 不還解碼器': [T, 'gone = true; video.removeAttribute(\'src\'); video.load();', "gone = true; video.removeAttribute('src');", '全螢幕放掉離開載回'],
  '8a 服務不還解碼器': [S, "gone = true; video.removeAttribute('src'); video.load();", "gone = true; video.removeAttribute('src');", '全螢幕放掉離開載回'],
  '8a 位元組不留': [T, "keep(video.getAttribute('src')); promise", 'promise', '全螢幕放掉離開載回'],
  '8a 服務位元組不留': [S, "if (state === 'READY') keep(video.getAttribute('src')); else film = null;", "if (state !== 'READY') film = null;", '全螢幕放掉離開載回'],
  '8a 重抽': [T, 'if (!drawn) {', 'if (true) {', '全螢幕放掉離開載回'],
  '8a 服務重抽': [S, 'film ??= pickFilm', 'film = pickFilm', '全螢幕放掉離開載回'],
  '8a 視窗也放': [T, " || !covered()) return;", ') return;', '視窗模式不放'],
  '8a 服務視窗也放': [S, " || !covered()) return;", ') return;', '視窗模式不放'],
  '8a 沒放過也重載': [S, 'resume() { if (gone) void preload(); }', 'resume() { promise = null; void preload(); }', '視窗模式不放'],
  '8a 載到一半就砍': [T, "if (state === 'LOADING') { void promise.then(release); return; }", '', '還在載就等載完'],
  '8a 載完忘了放': [S, "if (state === 'LOADING') { void promise.then(release); return; }", "if (state === 'LOADING') return;", '還在載就等載完'],
  '8a 演出中也放': [T, 'if (accepted || unlockPending || !video.getAttribute', 'if (unlockPending || !video.getAttribute', '演出中不放'],
  '8a 服務演出中也放': [S, 'if (accepted || unlocking || !video.getAttribute', 'if (unlocking || !video.getAttribute', '演出中不放'],
  '8a 解鎖中也放': [T, 'if (accepted || unlockPending || !video.getAttribute', 'if (accepted || !video.getAttribute', '解鎖中不放'],
  '8a 服務解鎖中也放': [S, 'if (accepted || unlocking || !video.getAttribute', 'if (accepted || !video.getAttribute', '解鎖中不放'],
  '8a 播過不重抽': [T, 'played = drawn = false;', 'played = false;', '播過的放掉後換一支'],
  '8a 服務播過不重抽': [S, 'video.hidden = false; film = null;', 'video.hidden = false;', '播過的放掉後換一支'],
  '8a 登入照載': [T, 'if (covered()) { gone = true;', 'if (false) { gone = true;', '登入時已在全螢幕'],
  '8a 服務登入照載': [S, 'if(covered())gone=true;else if', 'if', '登入時已在全螢幕'],
  '8a 登入沒抓位元組': [T, 'if (!wide()) prefetch(null);', '', '登入時已在全螢幕'],
  '8a 省流量照載': [T, 'resume: () => (gone ? preload() : Promise.resolve())', 'resume: () => preload()', '省流量不自己載'],
};
for (const [name, [kind, from, to, rule]] of Object.entries(BAD)) void test(`變異 ${name} 必須紅`, { timeout: 30000 }, async () =>
  assert.rejects(async () => RULES[rule](kind, await load(KINDS[kind].file, from, to)), error => error instanceof assert.AssertionError, `${name} 沒被抓到`));
void test('變異 8a 點擊不播 必須紅', () => assert.rejects(async () => clickPlays(await load('service-entry-heimdall.mjs', "if(accepted || state==='FAILED')return;", "if(accepted || unlocking || state==='FAILED')return;")), assert.AssertionError));
const swap = (from, to) => { assert.equal(page.split(from).length, 2, `變異錨點要剛好一處：${from}`); return page.replace(from, () => to); };
for (const [name, rule, from, to] of [
  ['8b 排行榜不停', rankingRule, "if (!$('#rankings').classList.contains('active')) return;\n    document", 'document'],
  ['8b 排行榜重複開迴圈', rankingRule, 'cancelAnimationFrame(frame); frame = requestAnimationFrame(animate); });', 'frame = requestAnimationFrame(animate); });'],
  ['8b 排行榜回來不接', rankingRule, "$('[data-tab=\"rankings\"]').addEventListener('click', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(animate); });", ''],
  ['8b 小地圖捲走照畫', minimapRule, "if (!minimapOnScreen || document.documentElement", 'if (document.documentElement'],
  ['8b 小地圖全螢幕照畫', minimapRule, " || document.documentElement.classList.contains('odin-fs')) return;\n  const ctx", ') return;\n  const ctx'],
  ['8b 小地圖回來不補', minimapRule, '  if (minimapOnScreen && !minimapFrame) minimapFrame = requestAnimationFrame(paintMinimap);\n', ''],
  ['8b 小地圖看舊的那筆', minimapRule, 'minimapOnScreen = entries.at(-1).isIntersecting;', 'minimapOnScreen = entries[0].isIntersecting;'],
  ['8b 離開全螢幕不補', minimapRule, '  minimapFrame ??= requestAnimationFrame(paintMinimap);\n', ''],
]) void test(`變異 ${name} 必須紅`, () => assert.throws(() => rule(swap(from, to)), assert.AssertionError, `${name} 沒被抓到`));
void test('變異 8a 兩支同時載 必須紅', () => assert.rejects(() => wiring(swap('void Promise.resolve(heimdallMedia?.resume()).then(() => window.ServiceEntryContext?.film(true));', 'heimdallMedia?.resume(); window.ServiceEntryContext?.film(true);')), assert.AssertionError));
