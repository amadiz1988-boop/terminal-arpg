// G8L-211 免登入手機測試頁（phone-lab.html）與本機推估表（phone-lab-estimate.mjs）：算法、一行結果、收件格式、整個流程。
// 流程用假舞台＋假時鐘：主程式每格 js 毫秒、顯示晶片每格 gpu 毫秒（等讀回 1 點才算），heat＝第幾格以後變慢。
// 沒有每格送出（flush）的話，攢著的格讀回時多花五成：和 iPhone 一樣會把連畫量高。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';
import { gameHour } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { NAMES, decode, encode, explain, isHot, judge, sentence, word } from '../ops/ro-stack/dashboard/phone-lab-result.mjs';
import { calibrate, fit, guess } from './phone-lab-estimate.mjs';
import { main as report } from './player-crash-report.mjs';

const D = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(D, f), 'utf8');
const take = (ms, main = 2) => ({ ms: Array(4).fill(ms), main: Array(4).fill(main) }), result = (rain, mobs, fly) => ({ version: 'abcd1234', px: '1170x2097', ...judge({ rain, mobs, fly }) });

test('one number per scene: a chunk somebody else slowed down does not count, a heavier chunk of the same path does', () => {
  const r = judge({ rain: [take(10), { ms: [40, 10, 10, 10], main: [9, 2, 2, 2] }, take(10), take(10)], fly: [{ ms: [4, 4, 4, 8], main: [1, 1, 1, 1] }, { ms: [9, 4, 4, 8], main: [1, 1, 1, 1] }] });
  assert.deepEqual(r.rows, [{ id: 'rain', ms: 10, main: 2 }, { id: 'fly', ms: 5, main: 1 }]); assert.equal(r.heat, 1);
});
test('the word follows the heaviest scene: 9 ms survives the phone at 54% speed, 16.7 is one frame', () => {
  const say = ms => word(result([take(3), take(3)], [take(ms)], [take(2)])); assert.deepEqual([9, 9.1, 16.7, 16.8].map(say), ['順', '勉強', '勉強', '不順']);
  assert.match(sentence(result([take(3), take(3)], [take(12)], [take(2)])), /^勉強：最重的是「普隆德拉野外 30 隻怪（遊戲 12 點）」，每格 12 毫秒/);
});
test('the rain measured again at the end tells a phone that got hot', () => {
  assert.equal(isHot(result([take(10), take(10), take(11), take(11)], [take(5)], [take(5)])), false); const hot = result([take(10), take(10), take(18), take(18.4)], [take(5)], [take(5)]);
  assert.equal(hot.heat, 1.8); assert.equal(isHot(hot), true); assert.match(explain(hot)[0], /手機變熱，最後是一開始的 1\.8 倍，這次不準/);
});
test('old new new old old new: the first old round against the last one, not the best of two against one', () => {
  const ab = list => judge({ 'strike-old': list.map(v => take(v)), 'strike-new': [take(5), take(5), take(5)] }).heat; assert.equal(ab([10, 9, 10]), 1, '中間那輪快一點不會讓手機看起來變涼'); assert.equal(ab([10, 10, 12]), 1.2);
});
test('the hours are what the titles say: a game day is two hours, so night has to be asked for in those two hours', () => {
  const src = read('phone-lab.mjs'), NIGHT = 20 + 22 / 12, at = h => Math.round(gameHour(Date.UTC(2027, 0, 5) + (h - 8) * 3600000) * 10) / 10; assert.ok(src.includes('const NIGHT = 20 + 22 / 12;') && src.includes('ms = Date.UTC(2027, 0, 5) + (s.hour - 8) * 3600000'));
  assert.deepEqual([at(NIGHT), at(17.42), at(21.5)], [22, 17, 18]); assert.doesNotMatch(src, /hour: 21\.5/); for (const [, h] of src.matchAll(/hour: ([\d.]+)/g)) assert.ok([12, 17].includes(at(+h)), `hour ${h}`);
  assert.ok(Object.entries(NAMES).filter(([, say]) => /夜/.test(say)).every(([, say]) => say.includes('遊戲 22 點')), '寫夜的都是遊戲 22 點');
});
test('the one line goes through the existing inbox unchanged and comes back; other lines are not ours', () => {
  const r = result([take(10.4, 3.2), take(10.4, 3.2)], [take(6.1)], [take(7.7)]), line = encode(r); assert.equal(line, 'L2|abcd1234|1170x2097|1|rain:10.4/3.2|mobs:6.1/2|fly:7.7/2'); assert.deepEqual(decode(` ${line}\n`), r);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx: line }] }).rows[0].fx, line);
  for (const other of ['q|0001|1170x2097|ends:1/1/1/1/1/1', '', null, 'L|x', 'L|x|y|1|hack:1/1', 'M|x|y|1|rain:1/1', 'L3|x|y|1|rain:1/1', 'L2|x|y|1|hack-old:1/1', 'L|x|y|0|rain:1/1', 'L|x|y|1|toString:1/1']) assert.equal(decode(other), null);
  assert.deepEqual(decode(line.replace('L2', 'L')), { ...r, old: true }, '舊量法的那一行讀得回來，也認得出來'); assert.match(explain(decode(line.replace('L2', 'L')))[0], /舊量法：整格偏高/); assert.doesNotMatch(explain(decode(line))[0], /舊量法/);
});
test('old against new: two rows of one scene, said as one sentence, through the same inbox', () => {
  const r = { version: 'abcd1234', px: '1170x2097', ...judge({ 'light-old': [take(8.4, 2), take(8.6, 2.4), take(8.2, 2)], 'light-new': [take(6.9, 2.5), take(6.8, 2.5), take(7, 2.6)] }) }, line = encode(r); assert.equal(line, 'L2|abcd1234|1170x2097|0.98|light-old:8.2/2|light-new:6.8/2.5'); assert.deepEqual(decode(line), r);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx: line }] }).rows[0].fx, line); assert.match(sentence(r), /^技能光.*換成新的，每格省 1\.4 毫秒（8\.2 → 6\.8），其中主程式多 0\.5 毫秒（2 → 2\.5）$/); assert.match(sentence({ ...r, rows: [r.rows[0], { ...r.rows[1], ms: 8.3 }] }), /每格差不多（8\.2 → 8\.3）/); assert.match(explain(r)[2], /：新：整格 6\.8、主程式 2\.5 毫秒/);
});
test('player-crash-report --fxprobe prints it in words beside the in-game probe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-lab-')), at = Date.UTC(2026, 11, 24, 3), out = [];
  try {
    const row = fx => JSON.stringify({ actionId: 'immersive_hunt_diag', at, charId: 1, rows: [{ kind: 'fxprobe', t: at, fx }] }); writeFileSync(join(dir, 'web-experience-telemetry-1.ndjson'), ['L2|abcd1234|1170x2097|1|rain:10.4/3.2', 'h2|0001|1170x2097|ends:5/1/1/5/1/1|0:16.7/99/5', 'L|abcd1234|1170x2097|1|rain:10.4/3.2', 'h|0001|1170x2097|ends:5/1/1/5/1/1|0:16.7/99/5'].map(x => `${row(x)}\n`).join(''));
    report(['--fxprobe', '--days', '1', '--dir', dir], { print: x => out.push(x), now: at + 1000 }); assert.match(out[0], /免登入測試頁（舞台檔 abcd1234.*\n.*世界樹夜雨抬頭（遊戲 22 點）：整格 10\.4、主程式 3\.2 毫秒/); assert.match(out[1], /耐熱/); assert.doesNotMatch(out[0] + out[1], /舊量法/); assert.match(out[2], /舊量法/); assert.match(out[3], /耐熱.*舊量法：連畫偏高/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the estimate: a line through zero, its error from leaving each phone point out, no number when it is too wide', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`), f = fit([{ phone: 10, x: 5 }, { phone: 22, x: 10 }, { phone: 27, x: 15 }]); near(f.k, 2); near(f.error, 0.5 * (2 + 2.2) / 1.8 - 1); assert.equal(f.n, 3);
  assert.equal(fit([{ phone: 10, x: 5 }]), null); assert.equal(fit([{ phone: 10, x: 5 }, { phone: 10, x: 0 }]), null);
  assert.equal(guess({ k: 2, error: 0.1, x: 'shaded' }, { shaded: 5 }), '10.0（9.0～11.0）'); assert.equal(guess({ k: 2, error: 0.41, x: 'shaded' }, { shaded: 5 }), '估不準'); assert.equal(guess(null, { shaded: 5 }), '估不準');
});
test('calibration: in-game points until the page has three of its own, never mixed', () => {
  const game = [{ ms: 10, main: 6, shaded: 5, webkit: 2 }, { ms: 10, shaded: 5 }, { main: 6, webkit: 2 }], page = [{ ms: 20, main: 2, shaded: 5, webkit: 2, page: true }, { ms: 20, main: 2, shaded: 5, webkit: 2, page: true }];
  assert.deepEqual(calibrate([...game, ...page]), { ms: { k: 2, error: 0.25, n: 2, x: 'shaded' }, main: { k: 3, error: 0.25, n: 2, x: 'webkit' } }, '點太少：對得再準也至少寫 25%'); assert.equal(calibrate(Array(6).fill(game[0])).ms.error, 0); assert.equal(calibrate([...game, ...page, page[0]]).ms.k, 4);
  const real = JSON.parse(readFileSync(new URL('./fixtures/phone-lab-points.json', import.meta.url), 'utf8')).points; for (const p of real) assert.ok(p.shaded > 0 && p.webkit > 0 && (p.ms > 0 || p.main > 0), JSON.stringify(p));
});

test('the page is published, needs nothing inline (the site CSP) and names no player', () => {
  const html = read('phone-lab.html'), published = readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8'); for (const f of ['phone-lab.html', 'phone-lab.css', 'phone-lab.mjs', 'phone-lab-result.mjs']) assert.ok(published.includes(`"${f}"`), f);
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)/); const names = [...read('phone-lab.mjs').matchAll(/\bnm: '([^']*)'/g)].map(m => m[1]); assert.ok(names.length >= 3); assert.deepEqual([...new Set(names)], ['']);
});

// ---- 整個流程
let turn = 0; const FAKE = 'fake:stage';
const PAGE = /phone-lab\.mjs\?turn=\d+&cut$/, SENT = ' gl.flush();';
registerHooks({ resolve: (id, ctx, next) => (id === './odin-rbl-bundle/odin-rbl-stage.js' ? { url: `${FAKE}?v=0123456789abcdef&n=${turn}`, shortCircuit: true } : next(id, ctx)), load: (url, ctx, next) => (url.startsWith(FAKE) ? { format: 'module', source: 'export const createRblStage = o => globalThis.fakeStage(o);', shortCircuit: true } : PAGE.test(url) ? (({ source, ...x }) => { assert.equal(String(source).split(SENT).length, 2); return { ...x, source: String(source).replace(SENT, '') }; })(next(url, ctx)) : next(url, ctx)) });
async function run({ js = 2, gpu = 6, hot = null, login = false, hide = false, search = '?auto=1', cut = false, stuck = false, dead = null, lost = false, jam = false } = {}) { // stuck：玻璃換不過去（一直是舊的）
  let wall = 1000, owed = 0, frames = 0, loose = 0, fresh = false, kind = null; const kinds = [], swells = [], switched = [], strengths = [], charged = [], blade = { EntityManager: { forEach(f) { f({ GID: 110000001 }); if (/life=new/.test(search) && !lost) f({ GID: 1960000003 }); } }, ready: { beat: 'off', resting: false }, from: 0, charge(v) { charged.push(v); this.ready = v < 1 ? { beat: 'off', resting: false } : { ...this.ready, beat: 'beat' }; }, diagnostics() { if (this.ready.beat === 'beat' && globalThis.performance.now() - this.from > 32000) this.ready.resting = true; this.from ||= globalThis.performance.now(); return { ready: { ...this.ready } }; }, set lean(v) { switched.push(v); } }, map = { first: false, plain: false, top: false }, maps = [], covers = { on: false, shown: 0, turns: [], kinds: [], pose: null }, light = { get late() { return fresh; }, set late(v) { fresh = v; switched.push(v); } }; const real = { performance: globalThis.performance, Date: Date.now, random: Math.random, body: Object.getOwnPropertyDescriptors(Response.prototype) }, asked = [], events = [], fed = [], sight = [], disk = [], els = new Map();
  const el = id => els.get(id) ?? els.set(id, { id, textContent: '', className: '', value: '', hidden: false, disabled: false, style: {}, on: {}, kids: [], classList: { add() {} }, append(...x) { this.kids.push(...x); }, replaceChildren(...x) { this.kids = x; }, addEventListener(k, f) { this.on[k] = f; }, select() {} }).get(id), slow = () => (hot && frames > hot.at ? hot.times : 1);
  const camera = { modelView: new Float32Array(16), projection: new Float32Array(16), normalMat: new Float32Array(9), focus: new Float32Array(3), update() {} }, corners = []; let beads = null; const gl = { getExtension: name => (name === 'WEBGL_provoking_vertex' && dead !== 'corner' ? { FIRST_VERTEX_CONVENTION_WEBGL: 36429, LAST_VERTEX_CONVENTION_WEBGL: 36430, provokingVertexWEBGL(v) { assert.equal(beads, v === 36429, '細水珠跟著換到瀏覽器拿的那個角'); corners.push([v === 36429, fed.at(-1)]); } } : null), flush() { loose = 0; }, readPixels() { wall += owed * (loose > 1 ? 1.5 : 1); owed = loose = 0; } }; let active = false, flying = false, fit = null; const flights = [];
  const seams = { on: true, strips: 0 }, seamed = [], far = { on: true, n: 0, turns: [], diagnostics: () => ({ drawn: far.n }) }; let touch = null, sea = null, wet = 'none'; const rains = [], waves = [];
  const paint = []; const rain = { frame() { wet = 'now'; return 1; }, kit: { gl: new Proxy({}, { get: (_, k) => (/^[A-Z0-9_]+$/.test(k) ? k : (...a) => { if (k === 'drawArrays' || k === 'drawArraysInstanced' || k === 'drawElements') paint.push(k); return k.startsWith('create') || k === 'getUniformLocation' ? {} : /^get(Shader|Program)Parameter$/.test(k) ? dead !== 'twister' : k.endsWith('InfoLog') ? '壞了' : k === 'isEnabled' ? false : null; }) }) } }, sky = { tier: 0, target: 1.6, view: [], proj: [], center: [0, 0], wind: [0, 0], burst: 0 };
  globalThis.fakeStage = options => { touch = globalThis.localStorage.getItem('g8l-touch'); sea = globalThis.localStorage.getItem('g8l-sea');
    const loop = () => { wet = 'none'; rain.frame(sky); if (rains.at(-1) !== wet) rains.push(wet); const m = `${+map.first}${+map.plain}${+map.top}`; if (maps.at(-1) !== m) maps.push(m); frames++; loose++; if (seamed.at(-1) !== seams.on) seamed.push(seams.on); if (seams.on && dead !== 'seam') seams.strips = 9; if (far.turns.at(-1) !== far.on) far.turns.push(far.on); if (far.on && dead !== 'ridge') far.n++; wall += js * slow() * (fresh ? 1.5 : 1); owed += gpu * slow() * (fresh ? 0.5 : 1) * (kind === 'over' && fed.at(-1) === 'g8l_hub' ? 0.5 : 1) + ({ damp: 3, once: -1 }[kind] ?? 0); camera.update(0); if (covers.pose && flying) { const x = covers.pose({ main: { aim: [0, 0, 1] }, pip: 'x', comic: 'x' }), kind = x.pip ? 'pip' : x.comic ? `quad${x.comic.panels.length}` : 'one'; if (covers.kinds.at(-1) !== kind) covers.kinds.push(kind); if (covers.on && kind !== dead) { covers.shown++; owed -= 1; } } if (flying) flights.at(-1).push(camera.modelView[14]); if (options.enhance() !== 'std' || options.glassStrength() !== 'std') throw Error('標準畫質'); globalThis.localStorage.setItem('odin.hunt.diary', 'x'); requestAnimationFrame(loop); }; requestAnimationFrame(loop); const canvas = { style: {}, width: 300, height: 150 };
    return { canvas, size(w, h, d) { fit = [w * d, h * d]; }, open: () => ({ feed(e, base) { if (base) { [canvas.width, canvas.height] = fit; /* 和真的一樣：載到地圖才定下來 */ active = true; fed.push(base.map); } else sight.push(e); } }), active: () => active, ready: () => active, immersive(on) { flying = on; if (on) flights.push([]); }, cameraReset() { flying = false; }, cameraLook() {}, diagnostics: () => ({ settle: { tex: jam ? 1 : 0 }, gfx: { bake: { world: search.includes('ab=look') ? lost !== 'bake' : search.includes('bake=new') && !lost, town: search.includes('look=new') && !lost }, water: { live: (/[?&](sea|water)=new/.test(search) && (!lost || lost === 'calm')) || (search.includes('undersea=new') && !lost), S: swells.at(-1) ?? 0.28 } } }),
      strike: () => blade, probe: f => f({ balance: { pin: v => waves.push(['pin', v.sea ?? 1, frames, v]) }, parts: () => ({ gl, camera, gfx: { forceTime() {}, forceWeather() {}, light, map, rain, seams, water: { now: { force(S) { waves.push(['force', S, frames]); if (lost !== 'calm') swells.push(S); }, strike: () => { waves.push(['strike', 1, frames]); return lost ? null : {}; } } } }, glass: { force() {}, corner(first) { beads = first; }, use(k) { kinds.push(k); kind = stuck ? null : k; }, diagnostics: () => ({ ...((k, dry) => ({ over: k === 'over' || (!lost && (k === 'damp' || k === 'once' || (k === 'dry' && dry))), plan: k === 'once' ? 'over' : 'direct' }))(kind ?? (stuck ? null : /glass=(\w+)/.exec(search)?.[1]), fed.at(-1) !== 'g8l_hub'), lean: kind === 'new' ? 'wet' : null }) }, pose(fn) { covers.pose = fn; }, ridge: far, unseen: { get on() { return covers.on; }, turn(on) { covers.on = on; covers.turns.push(on); }, diagnostics: () => ({ shown: covers.shown }) } }), strength: f => { strengths.push(f()); }, hero: () => ({ x: 170, y: 200 }), local: e => events.push(e) }) };
  };
  const doc = { hidden: false, documentElement: el('html'), getElementById: el, createElement: () => ({ kids: [], append(...x) { this.kids.push(...x); } }), }, saved = Object.fromEntries(['window', 'document', 'location', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'fetch', 'createImageBitmap', 'phoneLab'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const put = (k, value) => Object.defineProperty(globalThis, k, { value, writable: true, configurable: true });
  put('window', globalThis); put('document', doc); put('location', { search, replace() {} }); put('localStorage', { getItem: k => { disk.push(k); return null; }, setItem: k => disk.push(k) }); put('performance', { now: () => wall }); put('createImageBitmap', async () => ({}));
  let ended = false; put('requestAnimationFrame', fn => { if (!ended) setImmediate(() => { wall += 1; if (hide && frames > 1500) doc.hidden = true; fn(wall); }); return 1; }); put('cancelAnimationFrame', () => {});
  put('fetch', async (url, o) => { asked.push([url, o]); return url.startsWith('/api/') ? new Response(login ? '{"ok":true}' : '{}', { status: login ? 202 : 401 }) : new Response('{"scope":{}}'); });
  try {
    await import(`../ops/ro-stack/dashboard/phone-lab.mjs?turn=${++turn}${cut ? '&cut' : ''}`); const lab = globalThis.phoneLab; while (!lab.done && !lab.error && !lab.moved) await new Promise(ok => setTimeout(ok, 5)); await new Promise(ok => setTimeout(ok, 5));
    return { lab, touch, sea, corners, swells, waves, asked, events, sight, switched, charged, strengths, kinds, maps, covers, seamed, far, fed, disk, flights, rains, paint, say: el('say'), sent: el('sent').textContent, took: el('took').textContent, rows: el('rows').kids.map(r => r.kids.map(c => c.textContent)), result: el('result'), go: el('go') };
  } finally {
    ended = true; await new Promise(ok => setTimeout(ok, 10)); for (const [k, d] of Object.entries(saved)) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; put('performance', real.performance); Date.now = real.Date; Math.random = real.random; for (const k of ['json', 'blob', 'arrayBuffer']) Object.defineProperty(Response.prototype, k, real.body[k]); delete globalThis.fakeStage;
  }
}
test('?auto=1 measures three scenes by itself: whole frame and main program, without a login the line is there to copy', { timeout: 120000 }, async () => {
  const r = await run(); assert.equal(r.lab.error, null); assert.deepEqual(r.rows, [['世界樹夜雨抬頭（遊戲 22 點）', '8.0', '2.0'], ['普隆德拉野外 30 隻怪（遊戲 12 點）', '8.0', '2.0'], ['沉浸運鏡（晴天，遊戲 12 點）', '8.0', '2.0']]); assert.match(r.say.textContent, /^順：/);
  assert.equal(r.lab.done.line, 'L2|01234567|1170x2097|1|rain:8/2|mobs:8/2|fly:8/2'); assert.deepEqual(r.switched, [], '平常不碰新舊開關'); assert.equal(r.touch, 'old', '雨、沙碰得到人預設開著：別的量測項固定關，不混進來'); assert.equal((await run({ search: '?auto=1&ab=touchsand' })).touch, 'new', '量它自己的時候才裝'); assert.deepEqual(r.charged, [], '平常不載斷界'); assert.equal(r.lab.done.sent, false); assert.match(r.sent, /複製結果/); assert.equal(r.result.hidden, false); assert.equal(r.go.disabled, false);
  assert.deepEqual(r.fed, ['g8l_hub', 'prt_fild08', 'g8l_hub'], '夜雨頭尾都量'); assert.equal(Math.max(...r.events.filter(e => e.e === 'in').map(e => e.id)) - 1900000000 + 1, 30);
  const blows = r.events.filter(e => e.e === 'act'); assert.ok(blows.length > 200, `每 9 格打 3 下 ${blows.length}`); assert.ok(blows.every(e => e.s === 10 && Number.isInteger(e.t) && e.t >= 1900000000 && e.t < 1900000030));
  assert.deepEqual(r.disk, [], '同一個網址的遊戲設定與當機日記不碰'); assert.deepEqual(r.asked.map(a => a[0]), ['/ro/client/rbl/scope.json', '/api/web-experience/telemetry']);
});
test('every frame of a burst is handed to the graphics chip (gl.flush): without it the page reads high', { timeout: 120000 }, async () => { const r = await run({ cut: true }); assert.equal(r.lab.error, null); assert.deepEqual(r.rows[0], ['世界樹夜雨抬頭（遊戲 22 點）', '11.0', '2.0'], '拿掉 flush：6 毫秒的顯示晶片讀成 9，上面那條就會紅'); });
test('?ab=strike: thirty mobs being fought, the blade full and nobody pressing (only the golden ring left), old new new old old new', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=strike' }); assert.equal(r.lab.error, null); assert.deepEqual(r.switched, [false, true, true, false, false, true]); assert.deepEqual(r.charged, [1, 1, 1, 1, 1, 1]); assert.match(r.lab.done.line, /\|strike-old:[\d.]+\/[\d.]+\|strike-new:/); assert.deepEqual(r.rows.map(x => x[0]), ['斷界神力滿、不出招（遊戲 12 點、30 隻怪）：舊', '斷界神力滿、不出招（遊戲 12 點、30 隻怪）：新']);
  assert.deepEqual(r.fed, ['prt_fild08']); assert.equal(Math.max(...r.events.filter(e => e.e === 'in').map(e => e.id)) - 1900000000 + 1, 30); assert.ok(r.events.filter(e => e.e === 'act').length > 100, '自動戰鬥照打');
});
test('?ab=light: one night scene with fire bolts, old new new old old new, two rows; an unknown name is the ordinary page', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=light' }); assert.equal(r.lab.error, null); assert.deepEqual(r.switched, [false, true, true, false, false, true]); assert.deepEqual(r.rows, [['技能光（遊戲 22 點、怪旁邊連放火箭術）：舊', '8.0', '2.0'], ['技能光（遊戲 22 點、怪旁邊連放火箭術）：新', '6.0', '3.0']]); assert.equal(r.lab.done.line, 'L2|01234567|1170x2097|1|light-old:8/2|light-new:6/3'); assert.match(r.say.textContent, /換成新的，每格省 2 毫秒（8 → 6），其中主程式多 1 毫秒/);
  assert.deepEqual(r.fed, ['prt_fild08']); const bolts = r.events.filter(e => e.e === 'skl'); assert.ok(bolts.length >= 6 * 3 && bolts.every(e => e.sk === 19 && e.s === 10 && e.t === 1900000000 && e.div === 10 && e.ty === 8), `火箭術 ${bolts.length}`); assert.equal(r.events.filter(e => e.e === 'act').length, 0); assert.equal(Math.max(...r.events.filter(e => e.e === 'in').map(e => e.id)), 1900000000, '一隻怪');
  const odd = await run({ search: '?auto=1&ab=toString' }); assert.equal(odd.rows.length, 3);
});
test('?ab=first|plain|maprain|maptop|glassoff: each switches only its own thing, in the scene it is about', { timeout: 600000 }, async () => {
  for (const [name, map, maps] of [['first', 'g8l_hub', ['000', '100', '000', '100']], ['plain', 'g8l_hub', ['000', '100', '110', '100', '110']], ['maprain', 'g8l_hub', ['000', '111', '000', '111']], ['maptop', 'prt_fild08', ['000', '111', '000', '111']], ['glassoff', 'g8l_hub', ['000']]]) {
    const r = await run({ search: `?auto=1&ab=${name}` }); assert.equal(r.lab.error, null); assert.deepEqual(r.fed, [map], name); assert.deepEqual(r.maps, maps, name); assert.deepEqual(r.strengths, name === 'glassoff' ? ['std', 'off', 'off', 'std', 'std', 'off'] : [], name); assert.deepEqual(r.kinds, [], name); assert.equal(r.rows.length, 2); assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), [`${name}-old`, `${name}-new`]);
  }
});
test('?ab=crowd: 40 players, then 200, dressed and walking, through the door the server uses', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=crowd' }); assert.equal(r.lab.error, null); assert.deepEqual(r.fed, ['g8l_hub']); assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), ['crowd-old', 'crowd-new']); assert.equal(r.events.length, 0, '不走只給畫面的那條路（那條不經過閘門）');
  const here = new Set(), sizes = []; let steps = 0; for (const e of r.sight.filter(e => e.id >= 1800000000)) { if (e.e === 'mv') { steps++; assert.ok(here.has(e.id)); if (sizes.at(-1) !== here.size) sizes.push(here.size); } else if (e.e === 'out') here.delete(e.id); else { assert.ok(!here.has(e.id)); here.add(e.id); assert.equal(e.kd, 'pc'); assert.equal(e.look.length, 12); assert.ok(Math.abs(e.x - 200) <= 14 && Math.abs(e.y - 170) <= 14, `${e.x},${e.y} 在視野外`); } }
  assert.deepEqual(sizes, [40, 200, 40, 200], '舊新新舊舊新'); assert.ok(steps > 300, `走了 ${steps} 步`);
});
test('?ab=glass: the three panes take turns on wet and on dry glass, each really running, and the sentence names the winner', { timeout: 600000 }, async () => {
  const turn3 = ['old', 'new', 'over', 'over', 'new', 'old'], r = await run({ search: '?auto=1&ab=glass' }); assert.equal(r.lab.error, null); assert.deepEqual(r.kinds, [...turn3, ...turn3, null], '濕、乾各一輪，量完換回安裝時的選擇'); assert.deepEqual(r.fed, ['g8l_hub', 'prt_fild08'], '場景每段只擺一次'); assert.deepEqual(r.strengths, []);
  assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), ['glasswet-old', 'glasswet-new', 'glasswet-over', 'glassdry-old', 'glassdry-new', 'glassdry-over']); assert.deepEqual(r.rows.map(x => x[0]), ['濕玻璃（遊戲 22 點夜雨抬頭）：現在的', '濕玻璃（遊戲 22 點夜雨抬頭）：省力三刀', '濕玻璃（遊戲 22 點夜雨抬頭）：疊上去版', '乾玻璃（遊戲 12 點晴天 30 隻怪）：現在的', '乾玻璃（遊戲 12 點晴天 30 隻怪）：省力三刀', '乾玻璃（遊戲 12 點晴天 30 隻怪）：疊上去版']);
  assert.match(r.say.textContent, /^濕玻璃（遊戲 22 點夜雨抬頭）：疊上去版最快，每格省 3 毫秒（現在 8／省力 8／疊上去 5）；乾玻璃（遊戲 12 點晴天 30 隻怪）：三種差不多，用現在的就好（現在 8／省力 8／疊上去 8）$/);
  assert.deepEqual(decode('L2|abcd1234|1170x2097|1|glass-old:8/2|glass-new:6/3').rows.map(x => x.id), ['glass-old', 'glass-new'], '12/24 中午以前用舊名字量的結果行還讀得回來');
  const no = await run({ search: '?auto=1&ab=glass', stuck: true }); assert.match(no.lab.error, /玻璃沒有換成要量的畫法（要 new、實際 old）/); assert.match(no.say.textContent, /^沒量成：/);
});
test('?ab=clouds: the clouds stop and go in turn; nothing else is pinned down', async () => {
  const r = await run({ search: '?auto=1&ab=clouds' }); assert.equal(r.lab.error, null); assert.match(r.lab.done.line, /clouds-old:[\d./]+\|clouds-new:[\d./]+$/); assert.deepEqual(r.waves.filter(w => w[3]?.clouds !== undefined).slice(-6).map(w => w[3]), [0, 1, 1, 0, 0, 1].map(clouds => ({ clouds })));
});
test('?ab=ridge: the far ridge on and off in turn from a level view; a ridge that was never drawn gives no number', async () => {
  const r = await run({ search: '?auto=1&ab=ridge' }); assert.equal(r.lab.error, null); assert.deepEqual(r.far.turns.slice(-4), [false, true, false, true]); assert.match(r.lab.done.line, /ridge-old:[\d./]+\|ridge-new:[\d./]+$/);
  const bad = await run({ search: '?auto=1&ab=ridge', dead: 'ridge' }); assert.ok(!bad.lab.done); assert.match(String(bad.lab.error), /遠山沒有畫出來/);
});
test('?ab=seam: the ground-seam strips on and off in turn; strips that were never drawn give no number', async () => {
  const r = await run({ search: '?auto=1&ab=seam' }); assert.equal(r.lab.error, null); assert.deepEqual(r.seamed.slice(-4), [false, true, false, true]); assert.match(r.lab.done.line, /seam-old:8\/2\|seam-new:8\/2$/);
  const bad = await run({ search: '?auto=1&ab=seam', dead: 'seam' }); assert.ok(!bad.lab.done); assert.match(String(bad.lab.error), /窄條沒有畫出來/);
});
test('?ab=corner: which corner of a triangle gives its flat value, last (WebGL) and first (what Metal does) in turn, on the rainy night and on thirty mobs; a browser without the switch gives no number', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=corner' }), turns = [false, true, true, false]; assert.equal(r.lab.error, null); assert.deepEqual(r.corners, [...turns.map(v => [v, 'g8l_hub']), ...turns.map(v => [v, 'prt_fild08'])]);
  assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), ['cornerrain-old', 'cornerrain-new', 'cornermobs-old', 'cornermobs-new']); assert.deepEqual((await run()).corners, [], '平常不碰');
  const no = await run({ search: '?auto=1&ab=corner', dead: 'corner' }); assert.ok(!no.lab.done); assert.match(String(no.lab.error), /沒有這個開關/);
});
test('?ab=covered: four panels then the leaving window, each set up once and switched old new new old, one table of four rows', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=covered' }); assert.equal(r.lab.error, null); assert.deepEqual(r.covers.turns, [false, true, true, false, false, true, true, false, false], '舊新新舊兩組，最後關掉'); assert.deepEqual(r.covers.kinds, ['quad4', 'pip']); assert.equal(r.covers.pose, null, '量完不留固定的擺法');
  assert.deepEqual(r.rows.map(x => x[1]), ['8.0', '7.0', '8.0', '7.0']); assert.equal(r.lab.done.line, 'L2|01234567|1170x2097|1|coveredquad-old:8/2|coveredquad-new:7/2|coveredpip-old:8/2|coveredpip-new:7/2'); assert.equal(decode(r.lab.done.line).rows.length, 4);
  assert.match(r.say.textContent, /四格分鏡）：換成新的，每格省 1 毫秒（8 → 7）.*。.*離場小視窗）：換成新的，每格省 1 毫秒/); assert.equal(r.asked.filter(a => a[0].startsWith('/api/')).length, 1, '一張表只送一次'); assert.equal(r.events.filter(e => e.e === 'act').length, 0, '不出手：技能光會讓遮罩整格不開');
  const plain = await run({ search: '?auto=1&ab=coveredpip' }); assert.equal(plain.lab.error, null); assert.equal(plain.rows.length, 2);
});
test('?ab=twister: the three places a tornado walks, each without and with it; a phone that cannot draw it gives no number', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=twister' }); assert.equal(r.lab.error, null); assert.deepEqual(r.fed, ['prt_fild08', 'moc_fild12', 'alberta']); assert.ok(r.paint.length > 100, `畫了 ${r.paint.length} 次`);
  assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), ['twistland', 'twistsand', 'twistsea'].flatMap(id => [`${id}-old`, `${id}-new`]));
  assert.match(String((await run({ search: '?auto=1&ab=twister', dead: 'twister' })).lab.error), /龍捲風沒有畫出來/); assert.equal((await run({ search: '?auto=1&ab=rainfill' })).paint.length, 0, '平常不碰');
});
test('?ab=rainfill: the same climb over Prontera with the rain and with no rain, one table of two rows', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=rainfill' }); assert.equal(r.lab.error, null); assert.deepEqual(r.fed, ['prontera'], '同一張圖只載一次'); assert.deepEqual(r.rains, ['now', 'none', 'now'], '有雨、沒雨、沒雨、有雨');
  assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), ['rainnone-old', 'rainnone-new']); assert.match(r.say.textContent, /^把雨整個關掉（普隆德拉暴雨、鏡頭往上飛，舊＝有雨，新＝沒雨）：/);
  const far = f => Math.max(...f.map(z => -z)), all = r.flights.flat(); assert.ok(far(all) > 180, `飛到 190 格高 ${far(all)}`); assert.equal((await run()).rains.join(), 'now', '平常不換雨');
});
test('?ab=spray: the same typhoon sea without and with the spray, then the second the big wave stands up and the second it runs down the glass', { timeout: 240000 }, async () => {
  const r = await run({ search: '?auto=1&ab=spray' }); assert.equal(r.lab.error, null); assert.equal(r.sea, 'new', '海面預設關，量它才開'); assert.deepEqual(r.fed, ['alberta'], '同一張圖只載一次'); assert.equal(r.events.filter(e => e.e === 'act' || e.e === 'skl').length, 0, '不出手：打鬥時大浪不打玩家');
  const pins = r.waves.filter(w => w[0] === 'pin').map(w => w[1]), turns = [0.99, 1, 1, 0.99], hits = r.waves.filter(w => w[0] === 'strike'); assert.deepEqual(pins, [1, ...turns, ...turns, ...turns, 1], '每段舊新新舊，頭尾放開'); assert.ok(r.waves.filter(w => w[0] === 'force').every(w => w[1] === 1)); assert.equal(hits.length, 4, '後兩段的新才叫大浪');
  const next = hits.map(([, , at]) => r.waves.find(w => w[0] === 'pin' && w[2] > at)[2] - at); assert.deepEqual(next.slice(0, 2).map(n => n >= 273 + 120 && n < 273 + 160), [true, true], `浪牆 ${next}`); assert.ok(next[2] >= 333 + 120 && next[2] < 333 + 160, `玻璃 ${next}`);
  assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), ['spraysea', 'spraywall', 'sprayglass'].flatMap(k => [`${k}-old`, `${k}-new`])); assert.match(r.say.textContent, /^暴風的浪花.*。大浪撲到眼前那一秒.*。海水打在玻璃上那一秒/); assert.equal((await run()).sea, null, '平常不動海面的開關');
  assert.match((await run({ search: '?auto=1&ab=spray', lost: true })).lab.error, /大浪沒有叫起來/);
});
for (const dead of ['quad4', 'pip']) test(`?ab=covered: nothing covered in ${dead} is said, never a number`, { timeout: 240000 }, async () => { const r = await run({ search: '?auto=1&ab=covered', dead }); assert.match(r.say.textContent, /蓋住的沒有生效/); assert.equal(r.lab.done, null); });
test('a phone already logged in: the same line goes to the existing inbox once, nothing else about the player', { timeout: 120000 }, async () => {
  const r = await run({ login: true }), [, [url, o]] = r.asked, body = JSON.parse(o.body); assert.equal(url, '/api/web-experience/telemetry'); assert.equal(r.lab.done.sent, true); assert.match(r.sent, /已經自動送出/); assert.equal(r.asked.length, 2);
  assert.equal(body.events[0].rows[0].fx, r.lab.done.line); assert.deepEqual(Object.keys(body.events[0]).sort(), ['actionId', 'dev', 'rows', 'timestamp', 'unclean']); assert.ok(Math.abs(body.events[0].timestamp - Date.now()) < 120000, '真的時間，不是量測用的假時鐘'); assert.equal(normalizeHuntDiag(body.events[0]).rows.length, 1);
});
test('a phone that slows down half way is told so', { timeout: 120000 }, async () => {
  const r = await run({ hot: { at: 1500, times: 1.8 } }); assert.match(r.say.textContent, /手機變熱，這次不準/); assert.equal(decode(r.lab.done.line).heat, 1.8);
});
test('every visit of the flight flies the same path', { timeout: 120000 }, async () => {
  const { flights: [, first, ...rest] } = await run(); assert.ok(new Set(first.map(x => x.toFixed(2))).size > 30, '鏡頭真的在走'); assert.equal(rest.length, 3); // 第一趟是先走一遍載素材
  for (const f of rest) { assert.equal(f.length, first.length); f.forEach((v, i) => assert.ok(Math.abs(v - first[i]) < 1e-3, `第 ${i} 格 ${v} ${first[i]}`)); }
});
void test('?ab=dry|wet|heat: the canvas is made with or without depth when the page opens, so the page reloads itself; heat also turns the three map knives, and glass that did not switch is not compared', { timeout: 600000 }, async () => {
  for (const [name, on] of [['dry', '000'], ['wet', '000'], ['heat', '111']]) {
    let search = `?ab=${name}`, r = null; const seen = [], maps = [], sent = []; for (let i = 0; i < 7 && !r?.lab.done; i++) { r = await run({ search: i ? search : `?ab=${name}&auto=1`, gpu: /glass=(dry|damp)/.test(search) ? 5 : 6, login: true }); assert.equal(r.lab.error, null); if (r.rows.length || r.lab.moved) maps.push(r.maps.at(-1)); sent.push(...r.asked.filter(a => a[0].startsWith('/api/'))); if (r.lab.moved) { search = r.lab.moved; seen.push(new URLSearchParams(search).get('glass')); } }
    const fresh = name === 'wet' ? 'damp' : 'dry'; assert.deepEqual(seen, ['old', fresh, fresh, 'old'], name); assert.deepEqual(maps.filter(Boolean).slice(-4), ['000', on, on, '000'], name); assert.equal(r.lab.done.line, `L2|01234567|1170x2097|1|${name}-old:8/2|${name}-new:7/2`); assert.equal(sent.length, 1); assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), [`${name}-old`, `${name}-new`]);
  }
  const bad = await run({ search: '?ab=dry&auto=1&glass=dry&so=2,2,2,2/8,8,8,8', lost: true }); assert.match(bad.lab.error, /玻璃沒有換成要量的畫法/); assert.equal(bad.lab.moved, undefined);
});
void test('?ab=pane: waits for the phone to cool, then four panes on wet and dry glass over four loads, there and back; a phone that got hot is measured once more by itself', { timeout: 600000 }, async () => {
  const go = async hotOn => { let search = '?ab=pane&auto=1', r = null; const seen = [], sent = [], kinds = []; for (let i = 0; i < 12 && !r?.lab.done; i++) { const q = new URLSearchParams(search); r = await run({ search, login: true, js: hotOn(q) ? 6 : 2 }); assert.equal(r.lab.error, null); sent.push(...r.asked.filter(a => a[0].startsWith('/api/'))); if (r.kinds.length) kinds.push(r.kinds.filter((k, n, all) => k !== all[n - 1])); if (r.lab.moved) { search = r.lab.moved; seen.push(new URLSearchParams(search)); } } return { r, seen, sent, kinds }; };
  const last = q => (q.get('so') ?? '').split(';').length === 3, a = await go(() => false); assert.deepEqual(a.seen.map(q => q.get('glass')), ['once', 'damp', 'damp', 'once']); assert.equal(a.sent.length, 1);
  assert.deepEqual(a.kinds, [['old', 'once', 'old', 'once', null], ['dry', 'damp', 'dry', null], ['dry', 'damp', 'dry', null], ['once', 'old', 'once', 'old', null]], '去和回整串倒過來');
  assert.match(a.r.lab.done.line, /^L2\|01234567\|1170x2097\|1\|panewet-old:8\/2\|panewet-dry:8\/2\|panewet-damp:11\/2\|panewet-once:7\/2\|panedry-old:8\/2\|panedry-dry:8\/2\|panedry-once:7\/2\|took:\d+;\d+c;\d+;\d+;\d+;\d+;use1$/);
  assert.match(a.r.took, /^共 \d+ 秒，沒有重量。第 1 輪：等手機涼 \d+ 秒，4 次載入各 \d+、\d+、\d+、\d+ 秒$/); assert.ok(explain(decode(a.r.lab.done.line)).at(-1) === a.r.took);
  assert.equal(decode(a.r.lab.done.line).rows.length, 7); assert.match(a.r.say.textContent, /^下雨（遊戲 22 點夜雨抬頭）：舊畫法 8、手機現在的預設 8、雨天也直接疊 11、一次合成 7（最快）；晴天/);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx: a.r.lab.done.line }] }).rows[0].fx, a.r.lab.done.line);
  const b = await go(q => last(q) && q.get('again') !== '1'); assert.equal(b.seen.length, 8, '熱了：整輪再來一次'); assert.deepEqual(b.seen.map(q => q.get('again')), [...Array(4).fill(null), ...Array(4).fill('1')]); assert.equal(b.sent.length, 1, '熱的那輪不送'); assert.match(b.r.took, /^共 \d+ 秒，手機變熱，自動重量了一輪，採用第 2 輪。第 1 輪：.*；第 2 輪：等手機涼 \d+ 秒，4 次載入各/); assert.equal(decode(b.r.lab.done.line).heat, 1);
  const c = await go(last); assert.equal(c.seen.length, 8, '只重量一輪'); assert.match(c.r.say.textContent, /手機變熱，這次不準/);
  // 六分鐘到了就交現有的：下一次載入來不及、載入卡住、變熱但沒時間重量、重量到一半
  const one = '2,2,2,2/8,8,8,8', A = [one, one, one, one].join('~'), B = [one, one, one].join('~'), H = A.replaceAll('8,8,8,8', '16,16,16,16'), ago = s => Date.now() - s * 1000, at = (glass, so, t0, log, more = '') => run({ search: `?ab=pane&auto=1&glass=${glass}&t0=${t0}&log=${log}&so=${so}${more}` });
  const late = await at('damp', A, ago(330), '60c,40'); assert.equal(late.lab.moved, undefined); assert.match(late.took, /沒有重量。時間到了，這一輪只量到一半/); assert.equal(decode(late.lab.done.line).spent.short, true); assert.equal(decode(late.lab.done.line).rows.length, 7);
  const jam = await run({ search: `?ab=pane&auto=1&glass=damp&t0=${ago(359.5)}&log=60c,40&so=${A}`, jam: true }); assert.equal(jam.lab.error, null); assert.equal(decode(jam.lab.done.line).rows.length, 4); assert.equal(decode(jam.lab.done.line).px, '1170x2097');
  const warm = await run({ search: `?ab=pane&auto=1&glass=once&t0=${ago(200)}&log=60c,40,40,40&so=${[A, B, B].join(';')}`, js: 6 }); assert.equal(warm.lab.moved, undefined, '剩不到一輪就不重量'); assert.match(warm.say.textContent, /手機變熱，這次不準/); assert.match(warm.took, /沒有重量/);
  const half = await at('damp', A, ago(340), '60c,40,40,40,40,40c,40', `&again=1&was=${[A, B, B, H].join(';')}`); assert.match(half.took, /自動重量了一輪，採用第 1 輪/); assert.equal(decode(half.lab.done.line).spent.short, false); assert.equal(isHot(decode(half.lab.done.line)), true);
  assert.match((await run({ search: '?ab=pane&auto=1&glass=damp&so=1/1~1/1~1/1~1/1', stuck: true })).lab.error, /玻璃沒有換成要量的畫法（要 damp、實際 old）/);
});
test('switching away stops it with a sentence, not a number', { timeout: 120000 }, async () => { const r = await run({ hide: true }); assert.match(r.say.textContent, /中途切走了/); assert.equal(r.lab.done, null); assert.equal(r.go.disabled, false); });
void test('?ab=bakerain|bakedusk|bakemobs|look|town|undersea|sea|storm|beach|water: the page reloads itself old new new old, the numbers travel in the address, one line at the end; a pack that did not load is not compared', { timeout: 600000 }, async () => {
  for (const [name, key, say] of [['bakerain', 'bake', '光影包'], ['bakedusk', 'bake', '光影包'], ['bakemobs', 'bake', '光影包'], ['look', 'look', '城鎮新畫面'], ['town', 'life', '會走動的居民'], ['undersea', 'undersea', '海底新畫面'], ['sea', 'sea', '海面'], ['storm', 'sea', '暴風的海'], ['beach', 'sea', '沙灘'], ['water', 'water', '河']]) {
    let search = `?ab=${name}`, r = null; const seen = [], sent = []; for (let i = 0; i < 7 && !r?.lab.done; i++) { r = await run({ search: i ? search : `?ab=${name}&auto=1`, gpu: search.includes(`${key}=new`) ? 5 : 6, login: true }); assert.equal(r.lab.error, null); assert.deepEqual(r.disk, []); sent.push(...r.asked.filter(a => a[0].startsWith('/api/'))); if (r.lab.moved) { search = r.lab.moved; seen.push(new URLSearchParams(search).get(key)); } }
    assert.deepEqual(seen, ['old', 'new', 'new', 'old'], '第一次只是換到舊的'); assert.equal(r.lab.done.line, `L2|01234567|1170x2097|1|${name}-old:8/2|${name}-new:7/2`); assert.equal(r.rows.length, 2); assert.match(r.say.textContent, new RegExp(`^${say}（.*）：換成新的，每格省 1 毫秒（8 → 7）`)); assert.equal(sent.length, 1, '四次只送一筆'); assert.deepEqual(decode(r.lab.done.line).rows.map(x => x.id), [`${name}-old`, `${name}-new`]);
  }
  for (const [ask, lost] of [['ab=bakerain&auto=1&bake=new&so=2,2,2,2/8,8,8,8', true], ['ab=look&auto=1&look=new&so=2,2,2,2/8,8,8,8', true], ['ab=look&auto=1&look=old', 'bake']]) { const bad = await run({ search: `?${ask}`, lost }); assert.match(bad.lab.error, /新光影沒有載到/, ask); assert.equal(bad.lab.moved, undefined); assert.equal(bad.go.disabled, false); } // look：舊的那次也要有光影包，只差城鎮質感
  assert.match((await run({ search: '?ab=town&auto=1&life=new&so=2,2,2,2/8,8,8,8', lost: true })).lab.error, /走動的人沒有載到/);
  assert.match((await run({ search: '?ab=undersea&auto=1&undersea=new&so=2,2,2,2/8,8,8,8', lost: true })).lab.error, /海底畫面沒有載對/);
  assert.match((await run({ search: '?ab=sea&auto=1&sea=new&so=2,2,2,2/8,8,8,8', lost: true })).lab.error, /海面沒有載對/);
  assert.match((await run({ search: '?ab=water&auto=1&water=new&so=2,2,2,2/8,8,8,8', lost: true })).lab.error, /河湖的水沒有載對/);
  for (const [name, S] of [['sea', null], ['storm', 1], ['beach', null]]) assert.deepEqual((await run({ search: `?ab=${name}&auto=1&sea=new&so=2,2,2,2/8,8,8,8` })).swells, [S, S], `${name}：每輪量之前浪直接到位`);
  assert.match((await run({ search: '?ab=storm&auto=1&sea=new&so=2,2,2,2/8,8,8,8', lost: 'calm' })).lab.error, /海面沒有載對/, '浪沒有到颱風級：這次不算');
});
