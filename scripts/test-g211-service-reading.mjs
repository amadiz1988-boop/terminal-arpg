// G8L-211（使用者 12/29）：服務頁一抵達就開，伺服器的第一份資料還沒到的那段時間寫「讀取中」，不寫「待同步／暫時無法使用」；
// 到了寫真正的原因；讀取失敗、或一直沒來，照舊寫原本的錯誤，不會永遠停在「讀取中」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountKafraSurface } from './lib/kafra-surface-fixture.mjs';
import { chain, flush, nativeModel, canDraw } from './lib/gacha-page-chain.mjs';

const ARRIVAL = '123e4567-e89b-42d3-a456-426614174000', HUB = { map: 'g8l_hub', phase: 'IDLE', mode: 'PERSISTENT_IDLE' };
const open = (options = {}) => {
  const waits = [], h = chain({ f: HUB, live: { map: 'g8l_hub' }, arrival: ARRIVAL,
    busTimers: { setTimer: (fn, ms) => { const t = { fn, ms }; waits.push(t); return t; }, clearTimer: t => { const at = waits.indexOf(t); if (at >= 0) waits.splice(at, 1); } }, ...options });
  return { h, waits };
};
const shown = h => { const text = h.text(); return { reading: text.split('讀取中').length - 1, unsynced: text.includes('待同步'), broken: text.includes('暫時無法使用') }; };
const hint = h => h.get("closedReason('draw', 'multi')");

test('抵達就開：第一份資料還沒到，價錢、按鈕、說明都是「讀取中」，按鈕不能按；到了就是真的數字', async () => {
  const { h } = open();
  try {
    await flush();
    assert.equal(h.get('liveEntry.reason'), 'GACHA_NATIVE_CONTRACT_PENDING');
    assert.deepEqual(shown(h), { reading: 4, unsynced: false, broken: false }, '每次、抽 1、抽 10、說明');
    assert.equal(h.get('walletView.render(), document.querySelector("#wallet").children.at(-1).textContent'), '讀取中', '擁有數');
    assert.equal(canDraw(h), false);
    h.db.native = nativeModel(5); h.hub.exportGacha(7, { rev: 5, gen: 3 }); await flush();
    assert.deepEqual(shown(h), { reading: 0, unsynced: false, broken: false }); assert.equal(hint(h), ''); assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});
test('資料到了但不能抽：寫真正的原因', async () => {
  const { h } = open();
  try {
    await flush(); assert.equal(hint(h), '讀取中');
    const native = nativeModel(5); native.admission = { service_gacha_draw: false, service_gacha_redeem: true };
    native.machines = { ...native.machines, multi: { ...native.machines.multi, available: false, admission: { 1: false, 10: false }, reason: 'GACHA_INVENTORY_FULL' } };
    h.db.native = native; h.hub.exportGacha(7, { rev: 5, gen: 3 }); await flush();
    assert.equal(hint(h), '抽取暫時無法使用（原因:GACHA_INVENTORY_FULL）');
  } finally { h.stop(); }
});
test('一直沒來：頁面等推送的期限到了，照舊寫原本的錯誤，只等一次', async () => {
  const { h, waits } = open();
  try {
    await flush();
    assert.deepEqual(waits.map(t => t.ms), [6000]);
    waits[0].fn(); await flush();
    assert.deepEqual(shown(h), { reading: 0, unsynced: true, broken: true }); assert.match(hint(h), /暫時無法使用（原因:GACHA_NATIVE_CONTRACT_PENDING）/);
    assert.equal(waits.length, 0);
    h.db.native = null; h.hub.exportGacha(7, { rev: 6, gen: 3 }); await flush();
    assert.equal(waits.length, 0, '再讀一次還是沒有：不重新等'); assert.match(hint(h), /暫時無法使用/);
  } finally { h.stop(); }
});
test('讀取失敗：照舊寫原本的錯誤與重新讀取', async () => {
  const { h } = open({ failRead: () => true });
  try { await flush(); assert.equal(h.text().includes('讀取中'), false); assert.match(h.text(), /讀取失敗，請按「重新讀取轉蛋狀態」/); } finally { h.stop(); }
  const later = open({ f: {}, live: { map: 'pay_dun00', revision: 5 }, failRead: n => n === 2 }); // 抵達後補讀的那一次失敗：價錢、擁有數也不再寫「讀取中」
  try {
    await flush(); later.h.hub.push(7, HUB); await flush();
    assert.equal(later.h.get('gachaHub.recovery()'), 'error');
    assert.deepEqual(shown(later.h), { reading: 0, unsynced: true, broken: false }); assert.match(hint(later.h), /讀取失敗/);
  } finally { later.h.stop(); }
});
test('換分頁不算逾時；關掉頁面就不再等；不是剛抵達的，照舊', async () => {
  const { h, waits } = open();
  try {
    await flush(); h.get("showPage('exchange'), showPage('gacha')"); await flush();
    assert.equal(hint(h), '讀取中');
    const drawn = h.text(); h.leave(); waits[0].fn(); await flush(); assert.equal(h.text(), drawn, '關掉後不再畫');
  } finally { h.stop(); }
  const other = open({ arrival: null });
  try { await flush(); assert.match(hint(other.h), /暫時無法使用/); assert.equal(other.waits.length, 0); } finally { other.h.stop(); }
});
test('精煉、轉職：資料還沒到寫「讀取中」，不寫「沒有裝備」「請重新開啟」；讀取失敗的精煉不停在「讀取中」', () => {
  const read = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
  const empty = /'svc-note town-service-empty',(.*?)\)\);/.exec(read('refine-frozen-ui.mjs'))[1];
  const said = controller => Function('controller', `return ${empty}`)(controller);
  assert.deepEqual([said({ snapshot: undefined, state: 'IDLE' }), said({ snapshot: undefined, state: 'UNCERTAIN' }), said({ snapshot: {}, state: 'IDLE' }), said({ snapshot: { consistent: true }, state: 'IDLE' })],
    ['讀取中', '沒有可以精煉的裝備', '讀取中', '沒有可以精煉的裝備']);
  const job = read('job-change-ui.mjs'), paint = /const paintChoices = \(\) => \{([\s\S]*?)\n    if \(!snapshot\.available\)/.exec(job)[1];
  const jobSaid = snapshot => { let text = ''; Function('snapshot', 'body', 'footer', 'confirm', 'create', 'results', 'window', paint)(snapshot, { replaceChildren() {}, append(...n) { text = n.map(x => x.words ?? '').join(''); } }, {}, {}, (_t, _c, words) => ({ words, setAttribute() {}, append() {} }), null, {}); return text; };
  assert.equal(jobSaid(null), '讀取中'); assert.match(jobSaid({ consistent: false }), /請重新開啟/);
});
test('倉庫：第一次讀取還沒回來寫「讀取中」，不叫人按「核對」；沒讀到照舊', () => {
  const controller = { state: 'IDLE', snapshot: null, detail: null, pending: null, busy: false, arriving: true }, ui = mountKafraSurface(controller);
  assert.deepEqual([ui.meter(), ui.notice.textContent], ['讀取中', '讀取中']);
  Object.assign(controller, { arriving: false, state: 'UNCERTAIN' }); controller.update('UNCERTAIN', null, null);
  assert.deepEqual([ui.meter(), /請按「核對」/.test(ui.notice.textContent)], ['倉庫資料尚未核對', true]);
  const mount = readFileSync(new URL('../ops/ro-stack/dashboard/kafra-surface.mjs', import.meta.url), 'utf8');
  assert.match(mount, /controller\.arriving=pending;/); assert.match(mount, /activate=fresh=>\{controller\.arriving=false;/);
});
test('影片沒有封面的服務（拍賣場）：不墊小圖，也不把整頁弄成「服務尚未就緒」', async () => {
  const { stillBehind } = await import('../ops/ro-stack/dashboard/service-ahead.mjs');
  const drawn = [], film = { querySelector: sel => (sel === 'video' ? video : null), prepend: n => drawn.push(n) }, video = { poster: '', readyState: 0 };
  stillBehind({ querySelector: sel => (sel === '.svc-film' ? film : video) });
  assert.deepEqual(drawn, []);
});
