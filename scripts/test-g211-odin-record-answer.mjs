// G8L-211 錄影一定有回應（使用者 2026-12-30 iPhone Safari 27.2：按錄影、按鈕有閃，再按一次什麼都沒跳出來）。真 WebKit 跑出貨的 odin-fullscreen.mjs；Playwright 的 WebKit 沒有
// 錄影器與網頁音訊，所以錄影器是假的，照 WebKit 原始碼的行為做（MediaRecorderPrivateEncoder.cpp：有聲音軌卻沒有聲音資料＝一筆都不給、停止後 stop 也不來；起錄失敗只有 error）。
// 期望值出自工作單：聲音停住 → 1.5 秒改只錄畫面並說「這段沒有聲音」；太久沒資料也改；錄不到要明說；正常的照舊帶聲音；每一段都留一筆手機紀錄。頁面時鐘是假的，只由 runFor 推進。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { devices, webkit } from 'playwright';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), FS = 'odin-fullscreen.mjs', TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/odin-eye.css"><body><main id="game">
<section class="window combat-window" id="win" style="height:400px"><div class="titlebar log-titlebar">LOG</div><div id="log" style="height:300px"><canvas id="c" width="320" height="240"></canvas></div></section></main>`;
let browser;
before(async () => { browser = await webkit.launch(); });
after(async () => { await browser?.close(); });

// clock：聲音時鐘走不走。how(有沒有聲音軌)：這支錄影器怎麼表現 { every：每秒給一筆, error：起錄後給錯誤, stops：停止會回話, last：停止時補一筆 }
function stand({ moving, withSound, silent }) {
  navigator.canShare = () => true; navigator.share = () => Promise.resolve();
  window.takes = []; window.sent = []; window.letGo = 0; window.sharedTypes = [];
  window.postHuntDiag = diag => { window.sent.push(diag); return Promise.resolve(true); };
  const t0 = performance.now();
  window.sound = () => ({ stream: { getAudioTracks: () => ['sound'] }, close: () => { window.letGo += 1; }, clock: () => (moving ? performance.now() - t0 : 7), was: moving ? 'running' : 'interrupted' });
  HTMLCanvasElement.prototype.captureStream = () => { const tracks = [{ stop() {} }]; return { tracks, addTrack: t => tracks.push(t), getTracks: () => tracks.filter(t => t.stop) }; };
  window.MediaRecorder = class {
    static isTypeSupported(type) { return type === 'video/mp4'; }
    constructor(stream, options) { this.mimeType = options.mimeType; this.state = 'inactive'; this.heard = stream.tracks.includes('sound'); this.how = this.heard ? withSound : silent; window.takes.push(this); }
    give() { this.ondataavailable?.({ data: new Blob([new Uint8Array(2048)]) }); }
    start(slice) {
      this.state = 'recording';
      if (this.how.every) this.timer = setInterval(() => this.give(), slice);
      if (this.how.error) setTimeout(() => { this.state = 'inactive'; this.onerror?.({ error: { name: this.how.error } }); }, 10);
    }
    requestData() { this.asked = true; }
    stop() { this.state = 'inactive'; clearInterval(this.timer); setTimeout(() => { if (this.how.last) this.give(); if (this.how.stops) this.onstop?.(); }, 1); }
  };
}
async function run(how, script, source) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] }), page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://localhost/**', route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: path === FS && source ? source : readFileSync(join(DASH, path)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(stand, how);
  await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000);
  await page.goto('http://localhost/');
  await page.evaluate(async () => {
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs'), w = document.getElementById('win');
    window.fs = createOdinFullscreen({ win: w, canvas: () => window.swapped ?? document.getElementById('c'), sound: window.sound });
    w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
  });
  const press = label => page.click(`.odin-fs-bar button[aria-label="${label}"]`, { force: true });
  const look = () => page.evaluate(() => ({ recording: window.fs.recording(), hint: document.querySelector('.odin-fs-hint')?.textContent ?? null, sheet: document.querySelector('.odin-fs-sheet p')?.textContent ?? null,
    takes: window.takes.map(t => t.heard), closed: window.letGo, asked: window.takes.at(-1)?.asked === true, sent: window.sent }));
  // 紀錄：伺服器同一個白名單收得下，拆成欄位
  const logged = async () => { const { sent } = await look(); assert.equal(sent.length, 1, '一段一筆紀錄'); const row = normalizeHuntDiag(sent[0])?.rows[0]; assert.equal(row?.kind, 'rec'); assert.ok(row.fx, '伺服器收得下'); return Object.fromEntries(row.fx.split(';').map(x => { const at = x.indexOf(':'); return [x.slice(0, at), x.slice(at + 1)]; })); };
  try { await press('全螢幕'); await press('錄影'); await script({ page, press, look, logged, wait: ms => page.clock.runFor(ms) }); assert.deepEqual(errors, []); } finally { await ctx.close(); }
}
const GOOD = { every: true, stops: true }, DEAD = {}, SAVED = '影片已錄好', NONE = '這次沒錄到，請再試一次', QUIET = '這段沒有聲音，只錄畫面';
const has = (got, want) => assert.deepEqual(Object.fromEntries(Object.keys(want).map(k => [k, got[k]])), want);

const CASES = {
  // 正常的手機：帶著聲音錄到底，第一筆 3 秒才到也不准改成沒聲音（WebKit 一段最短 1 秒、從關鍵影格切）
  '正常：帶聲音、有儲存視窗': [{ moving: true, withSound: GOOD, silent: GOOD }, async ({ press, look, logged, wait }) => {
    await wait(5000); has(await look(), { recording: true, hint: null, takes: [true] });
    await press('錄影'); await wait(5); has(await look(), { recording: false, sheet: SAVED, hint: null, asked: true, closed: 1 });
    has(await logged(), { type: 'mp4', first: '1.0', n: '5', snd: '1', ctx: 'running', end: 'stop', saved: '1', px: '320x240', swap: '0', why: 'ok' });
    await wait(4000); assert.equal((await look()).sent.length, 1, '逾時那一次不再收第二遍');
  }],
  '正常但短：還沒有資料就按停止，停止時才補一筆': [{ moving: true, withSound: { stops: true, last: true }, silent: DEAD }, async ({ press, look, logged, wait }) => {
    await wait(1600); assert.deepEqual((await look()).takes, [true], '聲音有在走，1.5 秒沒資料不算壞');
    await press('錄影'); await wait(5); has(await look(), { sheet: SAVED, hint: null }); has(await logged(), { n: '1', snd: '1', saved: '1' });
  }],
  // 使用者那一次：聲音停住，錄影器不給資料、停止也不回話
  '聲音停住：1.5 秒改只錄畫面，照樣存得到': [{ moving: false, withSound: DEAD, silent: GOOD }, async ({ press, look, logged, wait }) => {
    await wait(1499); has(await look(), { takes: [true], hint: null });
    await wait(1); has(await look(), { recording: true, takes: [true, false], hint: QUIET, closed: 1 });
    await wait(3000); await press('錄影'); await wait(5); has(await look(), { recording: false, sheet: SAVED });
    has(await logged(), { snd: '0', ctx: 'interrupted', n: '3', end: 'stop', saved: '1', why: 'clock' });
  }],
  '聲音停住、1.5 秒前就按停止、也不回話：3 秒後明說沒錄到': [{ moving: false, withSound: DEAD, silent: GOOD }, async ({ press, look, logged, wait }) => {
    await wait(500); await press('錄影'); await wait(2999); has(await look(), { recording: false, hint: null, sheet: null });
    await wait(1); has(await look(), { hint: NONE, sheet: null, takes: [true] }); has(await logged(), { first: 'none', n: '0', end: 'timeout', saved: '0' });
  }],
  '聲音有在走卻沒有資料：4 秒改只錄畫面': [{ moving: true, withSound: DEAD, silent: GOOD }, async ({ press, look, logged, wait }) => {
    await wait(3999); assert.deepEqual((await look()).takes, [true]); await wait(1); has(await look(), { takes: [true, false], hint: QUIET });
    await wait(2000); await press('錄影'); await wait(5); assert.equal((await look()).sheet, SAVED); has(await logged(), { saved: '1', why: 'slow' });
  }],
  '只錄畫面也沒有資料：自己停、明說沒錄到': [{ moving: true, withSound: DEAD, silent: { stops: true } }, async ({ look, logged, wait }) => {
    await wait(8010); has(await look(), { recording: false, hint: NONE, sheet: null }); has(await logged(), { n: '0', end: 'stop', saved: '0', why: 'slow.slow' });
  }],
  '起錄就給錯誤（沒有 stop 事件）：改只錄畫面': [{ moving: true, withSound: { error: 'NotSupportedError' }, silent: GOOD }, async ({ press, look, logged, wait }) => {
    await wait(10); has(await look(), { recording: true, takes: [true, false], hint: QUIET });
    await wait(2000); await press('錄影'); await wait(5); assert.equal((await look()).sheet, SAVED); has(await logged(), { snd: '0', saved: '1', why: 'NotSupportedError' });
  }],
  '兩次都給錯誤：明說沒錄到，按鈕不再閃': [{ moving: true, withSound: { error: 'UnknownError' }, silent: { error: 'UnknownError' } }, async ({ look, logged, wait }) => {
    await wait(3100); has(await look(), { recording: false, hint: NONE, sheet: null }); has(await logged(), { saved: '0', end: 'timeout', why: 'UnknownError.UnknownError' });
  }],
  '錄到一半停止不回話：手上的照樣存；畫布換過有記': [{ moving: true, withSound: { every: true }, silent: DEAD }, async ({ page, press, look, logged, wait }) => {
    await wait(3000); await page.evaluate(() => { window.swapped = document.createElement('canvas'); }); await press('錄影'); await wait(3000);
    has(await look(), { sheet: SAVED, hint: null }); has(await logged(), { n: '3', end: 'timeout', saved: '1', swap: '1' });
  }],
};
for (const [name, [how, script]] of Object.entries(CASES)) void test(name, { timeout: 60000 }, () => run(how, script));

const [NORMAL, SHORT, STILL, EARLY, SLOW, NEVER, ERROR, , LATE] = Object.keys(CASES);
const MUTANTS = [
  ['安靜結束（原本的寫法）', "if (!chunks.length) { showHint(recordBroken ? 'broken' : 'failed'); return; }", 'if (!chunks.length) return;', EARLY],
  ['停止只等 stop', 'view.setTimeout(finish, STOP_MS);', '', LATE],
  ['不看聲音時鐘', 'audio.clock() === beat', 'false', STILL],
  ['1.5 秒沒資料就當聲音壞了', '&& audio.clock() === beat', '', SHORT],
  ['沒資料不改', "if (audio) again(); else stopRecording(); }, DATA_MS)", '}, DATA_MS)', SLOW],
  ['改了不說', "showHint('silent');", '', STILL],
  ['重來還帶聲音', 'try { start(false); showHint', 'try { start(true); showHint', STILL],
  ['不接錯誤', 'if (mine !== rec || done) return;', 'return;', ERROR],
  ['逾時再收一遍', 'if (done) return;\n      done = true;', '', NORMAL],
  ['停止前不要資料', 'try { rec.requestData(); }', 'try { }', NORMAL],
  ['自己停了還在閃', 'if (audio) again(); else stopRecording(); }, DATA_MS)', 'if (audio) again(); }, DATA_MS)', NEVER],
  ['按了停止還會自己重錄', 'if (live() && beat', 'if (beat', EARLY],
  ['紀錄不送', 'sent = await view.postHuntDiag?.(', 'sent = await (() => false)(', NORMAL],
];
for (const [name, from, to, key] of MUTANTS) void test(`變異會紅：${name}`, { timeout: 60000 }, async () => {
  const text = read(FS); assert.equal(text.split(from).length, 2, `錨點剛好一處：${from}`);
  await assert.rejects(run(...CASES[key], text.replace(from, to)), error => error?.code === 'ERR_ASSERTION', `沒抓到：${name}`);
});
