// G8L-211 12/17 使用者：切到別的 App 再回來，奧丁之眼畫面就定格、log 照跑，直到做下一個動作。
// 根因：分頁隱藏時伺服器不寫 sight 幀（state-sse-helpers holdsFrame），切回只補 delta；時間軸看到 ss 缺號就停下等 base，沒有人向 Native 要。
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createOdinSightLink, REQUEST_SETTLE_MS } from '../ops/ro-stack/dashboard/odin-sight-link.mjs';
import { holdsFrame, showViewer } from '../ops/ro-stack/state-sse-helpers.mjs';

let now, sent, link;
const self = { id: 7, kd: 'pc', cls: 0, x: 10, y: 10, dir: 4, st: 0, spd: 150, opt: 0, src: 'sight', nm: 'h', lv: 1, hp: 1, mhp: 1, look: Array(12).fill(0) };
const base = () => ({ v: 1, t: 'sight', k: 'base', ss: 0, epoch: 'e', cid: 7, ts: 1000 + now, why: 'OPEN', map: 'prt_sewb2', self });
const ev = (ss, over = {}) => ({ v: 1, t: 'sight', k: 'ev', ss, epoch: 'e', cid: 7, ts: 1000 + now, ev: [], ...over });
const push = frame => link.frame(frame, now, JSON.stringify(frame));
const settle = () => new Promise(resolve => setImmediate(resolve));

beforeEach(async () => {
  now = 0; sent = [];
  mock.method(performance, 'now', () => now);
  mock.method(globalThis, 'fetch', async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 202, headers: { 'content-type': 'application/json' } }); });
  link = createOdinSightLink({ charId: () => 7, viewerToken: () => 't', ready: () => true, closeView() {}, changed() {}, notify() {}, trace() {} });
  link.setWanted(true);
  link.state({ eye: { on: true }, map: 'prt_sewb2' });
  assert.equal(push(base()), true, '開眼的完整畫面有收下');
  assert.equal(push(ev(1)), true);
  await settle(); sent.length = 0; now = 60000; // 開著一陣子了
});
afterEach(() => { link.destroy(); mock.restoreAll(); });

test('切到背景少了幾幀：回來第一幀就向 Native 要一次完整畫面，收到後畫面續播', async () => {
  const viewer = { hidden: true, wantFull: null, gone: false };
  for (let ss = 2; ss <= 84; ss++) assert.equal(holdsFrame(viewer, { type: 'sight' }), true, '隱藏時伺服器不寫 sight');
  showViewer({ relay: { position: () => null, healthy: false } }, viewer, false);
  assert.equal(holdsFrame(viewer, { type: 'sight' }), false);
  assert.equal(push(ev(85)), false);
  for (let ss = 86; ss < 100; ss++) push(ev(ss)); // 等回覆時幀繼續來：不重複要
  await settle();
  assert.deepEqual(sent.map(r => [r.action, r.on]), [['odin_eye', true]], '剛好要一次');
  assert.equal(push(base()), true);
  assert.equal(push(ev(1)), true, '新的完整畫面之後續播');
  assert.equal(link.broken(), false);
  await settle(); assert.equal(sent.length, 1);
});
test('沒有缺號、或重複／舊的幀：不要完整畫面', async () => {
  push(ev(2)); push(ev(2)); push(ev(1)); push(ev(3, { epoch: 'old' }));
  await settle(); assert.deepEqual(sent, []);
});
test('一直壞：兩次要求至少隔 REQUEST_SETTLE_MS，不會洗指令', async () => {
  for (let t = 0; t < 20000; t += 100) { now = 60000 + t; push(ev(500 + t)); await settle(); push(base()); }
  await settle();
  assert.ok(sent.length >= 2 && sent.length <= 20000 / REQUEST_SETTLE_MS + 1, `送了 ${sent.length} 次`);
});
// 12/26 正式機：畫面環境被收掉（切 App）後重開連線，Native 的眼睛本來就開著，不會再推一次 eye；新連線要自己算開啟，不然底圖被扣 3 秒丟掉、三次後「奧丁之眼暫時打不開」。
test('重開連線（rebase）、眼睛本來就開著：不等 eye 再推，新底圖一到就收、畫面續播', async () => {
  link.rebase(); await settle(); assert.deepEqual(sent.map(r => r.on), [true], '要一次新底圖');
  assert.equal(link.isOpen(), true); assert.equal(push(ev(2)), false, '舊的一段剩下的幀不收');
  assert.equal(push(base()), true); assert.equal(push(ev(1)), true); assert.equal(link.diagnostics().hold_expired, 0); assert.equal(sent.length, 1);
});
test('Native 說眼睛關了才重開：等它推開啟，不自己當成開著', () => { link.state({ eye: { on: false } }); assert.equal(link.accepting(), true); assert.equal(link.isOpen(), false); });
