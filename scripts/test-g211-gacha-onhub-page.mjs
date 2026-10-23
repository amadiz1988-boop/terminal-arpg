// G8L-211 W2 fix3（整合預演 r2 §1，必過 2b 5/5 FAIL）：從野外按轉蛋，抵達世界樹後換到轉蛋頁，轉蛋頁 5/5 一直顯示「請先前往世界樹」。
// 轉蛋頁只在載入時讀兩次 /api/gacha，那時伺服器還看到野外地圖；它自己的推送（SUB full／位置 delta）只接 GACHA 服務快照，
// 之後 mirror 回來了頁面也不會更新。
// 修正：轉蛋頁的 onHub 由它自己的推送決定（full／delta／position 帶的 map），收到就即時更新；載入時只讀一次 /api/gacha；
// 推送說已在世界樹、手上的 entry 卻是在野外讀的（沒有 Native 報價）時，這次抵達只補讀一次（不計時、不重複、不輪詢）。
import assert from 'node:assert/strict';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import test from 'node:test';
import { connectServicePush } from '../ops/ro-stack/dashboard/service-push.mjs';

const hubModule = await import('../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs').catch(() => ({}));
const app = readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/live.html', import.meta.url), 'utf8');
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

function pushRig(onPosition) {
  const streams = [];
  class FakeEventSource {
    constructor(url) { this.url = url; this.listeners = {}; streams.push(this); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    close() { this.closed = true; }
    emit(type, data) { this.listeners[type]?.({ data: JSON.stringify(data) }); }
  }
  const events = { addEventListener() {}, removeEventListener() {} };
  const push = connectServicePush({ characterId: 7, onPosition, EventSourceImpl: FakeEventSource,
    documentImpl: { hidden: false, ...events }, windowImpl: events, newToken: () => 'tok-gacha-a',
    setTimer: () => 0, clearTimer() {}, readCommand: async () => null });
  return { push, stream: () => streams.at(-1) };
}

test('r2 §1：服務頁推送把 map 交給頁面：SUB full、map delta、position 都會呼叫 onPosition', () => {
  const seen = [];
  const h = pushRig((position) => seen.push(position.map));
  try {
    h.stream().emit('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 10, f: { map: 'pay_dun00', phase: 'AUTO_FARM' } });
    h.stream().emit('delta', { v: 1, t: 'delta', cid: 7, epoch: 'e1', seq: 11, f: { hp: [9, 10] } });
    h.stream().emit('delta', { v: 1, t: 'delta', cid: 7, epoch: 'e1', seq: 12, f: { map: 'g8l_hub', phase: 'IDLE' } });
    h.stream().emit('position', { characterId: 7, map: 'g8l_hub', x: 19, y: 16, sentAt: Date.now() });
    assert.deepEqual(seen, ['pay_dun00', 'g8l_hub', 'g8l_hub'], '沒有 map 的 delta 不呼叫');
  } finally { h.push.stop(); }
});

test('r2 §1 R1 時序：載入時讀到野外（伺服器還沒看到抵達）→ 自己的 SUB full 說 g8l_hub → onHub 立刻 true、只補讀一次 entry', async () => {
  assert.equal(typeof hubModule.createGachaHub, 'function', 'gacha-v1/gacha-client.mjs 要匯出 createGachaHub');
  let reads = 0, changes = 0;
  const hub = hubModule.createGachaHub({ read: async () => { reads += 1; hub.adopt({ onHub: true, map: 'g8l_hub', available: true }); }, changed: () => { changes += 1; } });
  hub.adopt({ onHub: false, map: 'pay_dun00', reason: 'GACHA_WORLD_TREE_REQUIRED' });   // +409 ms 的那一次讀
  assert.equal(hub.onHub(), false);
  hub.pushed('g8l_hub');                                                                   // +1.4 s：自己的 SUB full
  assert.equal(hub.onHub(), true, '推送一到就不再顯示「請先前往世界樹」');
  await flush();
  assert.equal(reads, 1, '在野外讀的 entry 沒有 Native 報價：這次抵達補讀一次');
  assert.equal(hub.entry().onHub, true);
  hub.pushed('g8l_hub'); hub.pushed('g8l_hub');                                            // 之後的 full／position 同一張圖
  await flush();
  assert.equal(reads, 1, '同一次抵達不重讀');
  assert.ok(changes >= 1, '畫面要重畫');
});

test('r2 §1：載入的讀取還沒回來推送就先到 → 讀取回來是野外時補讀一次；離開世界樹的推送立刻關閉、0 次讀取', async () => {
  let reads = 0;
  const hub = hubModule.createGachaHub({ read: async () => { reads += 1; hub.adopt({ onHub: true, map: 'g8l_hub' }); } });
  assert.equal(hub.onHub(), null, '什麼都還沒有：讀取中');
  hub.pushed('g8l_hub');
  await flush();
  assert.equal(reads, 0, '沒有 entry 時不另讀（載入那一次還在路上）');
  hub.adopt({ onHub: false, map: 'pay_dun00' });                                          // 載入那一次回來，比推送舊
  assert.equal(hub.onHub(), true, '推送比較新');
  await flush();
  assert.equal(reads, 1);
  hub.pushed('pay_dun00');
  assert.equal(hub.onHub(), false, '離開世界樹：馬上關閉');
  await flush();
  assert.equal(reads, 1, '離開不讀');
  hub.pushed('g8l_hub');
  await flush();
  assert.equal(reads, 1, 'entry 已是在世界樹讀的，再回來不必讀');
});

test('r2 §1：補讀失敗也不重試（沒有計時器、沒有迴圈）；下一次抵達才會再讀一次', async () => {
  let reads = 0;
  const hub = hubModule.createGachaHub({ read: async () => { reads += 1; throw new Error('GACHA_UNAVAILABLE'); } });
  hub.adopt({ onHub: false, map: 'pay_dun00' });
  hub.pushed('g8l_hub');
  await flush();
  hub.pushed('g8l_hub');
  await flush();
  assert.equal(reads, 1);
  hub.pushed('pay_dun00'); hub.pushed('g8l_hub');
  await flush();
  assert.equal(reads, 2, '新的一次抵達');
  const hubSource = readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs', import.meta.url), 'utf8').split('export function createGachaHub')[1] ?? '';
  assert.ok(hubSource.length > 0);
  assert.doesNotMatch(hubSource, /setTimeout|setInterval|requestAnimationFrame|fetch\(/);
});

test('r2 §1：轉蛋頁接線：onHub 用推送狀態、載入時只讀一次 /api/gacha、推送接 onPosition', () => {
  assert.match(app, /import \{ createGachaClient, createGachaHub, [^}]+\} from '\.\/gacha-client\.mjs\?v=g211-gacha-push';/);
  assert.match(app, /onPosition: \(\{map\}\) => gachaHub\.pushed\(map\)/);
  assert.match(app, /if \(gachaHub\.onHub\(\) === false\) return '請先前往世界樹';/);
  assert.doesNotMatch(app, /if \(liveEntry\.onHub === false\) return '請先前往世界樹';/);
  assert.match(app, /const canTransact = \(operation\) => LIVE && liveEntry\?\.available === true && gachaHub\.onHub\(\) === true/);
  assert.match(app, /const next = await readJson\(fetch, '\/api\/gacha', \{signal: scope\.signal\}\);\n    if \(!currentLiveScope\(scope\)\) return false;[\s\S]*liveEntry = next;\n    gachaHub\.adopt\(liveEntry\);/);
  assert.doesNotMatch(app, /LIVE \? '\/api\/gacha' : null/, '載入時不再另外讀一次 /api/gacha');
  assert.equal(app.split("readJson(fetch, '/api/gacha'").length - 1, 1, '/api/gacha 只有 refreshEntry 一處');
  assert.doesNotMatch(html, /app\.js\?v=g171-v3/, '快取版本要換');
});
