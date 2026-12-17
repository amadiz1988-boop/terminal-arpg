// G8L-211 leak-guard（伺服器端）：重複的動作做 N 輪，記憶體裡的表不能逐輪變大。
// 戰鬥 SSE：連線在 subscribe 之前就斷了（dashboard 先 await presence／rollout）不得留在 hub（佔名額、心跳計時器停不掉）；
// sessionCache：沒登出的登入過期後要被清；web 體驗觀測：頁面送來的 route 每個都不同時，鍵、已結束的異常、單一異常的證據都有上限。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { CombatSseBroker } from '../ops/ro-stack/combat-sse.mjs';
import { createWebAuthSession } from '../ops/ro-stack/web-auth-session.mjs';
import { createPlayerWebObservatory } from '../ops/ro-stack/web-experience/player-web-observatory.mjs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
// 第 3 輪後仍逐輪增加＝漏（與 scripts/lib/leak-probe.mjs growing 同一判定；PR-2 不依賴 PR-1 的檔）
const growing = (series, from = 3) => series.length > from && series.slice(from).every((v, i) => v > series[from + i - 1]);

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc');
const heapMB = () => { gc(); gc(); return process.memoryUsage().heapUsed / 1048576; };

const response = ({ destroyed = false } = {}) => Object.assign(new EventEmitter(), {
  destroyed, writableEnded: false, writes: [], writeHead() {}, write(frame) { this.writes.push(String(frame)); return true; }, end() { this.writableEnded = true; this.emit('close'); } });

test('戰鬥 SSE：等待途中就斷的連線不進 hub；每輪 10 條這種連線之後，正常連線照樣接得上、不留心跳計時器', async () => {
  const broker = new CombatSseBroker({ heartbeatMs: 600_000 });
  const series = [];
  try {
    for (let round = 0; round < 6; round += 1) {
      for (let i = 0; i < 10; i += 1) {
        const accepted = await broker.subscribe({ request: { aborted: false }, response: response({ destroyed: true }), accountId: 1, characterId: 7, instanceId: 'i', viewerId: `v${round}-${i}`, cursor: 0, combatRevision: 0 });
        assert.equal(accepted, false, 'a closed connection is not subscribed');
      }
      series.push([...broker.hubs.values()].reduce((n, hub) => n + hub.viewers.size, 0));
    }
    assert.equal(growing(series), false, `viewers ${series.join('→')}`);
    assert.deepEqual(series, [0, 0, 0, 0, 0, 0]);
    assert.equal([...broker.hubs.values()].some(hub => hub.timer), false, 'no heartbeat timer for a hub with nobody in it');
    const live = response();
    assert.equal(await broker.subscribe({ request: {}, response: live, accountId: 1, characterId: 7, instanceId: 'i', viewerId: 'live', cursor: 0, combatRevision: 0 }), true, 'a real viewer is not refused (429) because of dead ones');
    live.end();
  } finally { for (const hub of broker.hubs.values()) { clearInterval(hub.timer); clearTimeout(hub.cleanupTimer); } }
});

test('sessionCache：沒登出的登入，過期後下一次 connect 時清掉（每分鐘最多掃一次、不查 DB）', async () => {
  let now = 1_000_000;
  const sessionCache = new Map(), closed = [];
  const row = expiresAt => [7, 'player', 'M', 11, 'Hero', 0, 1, 2, expiresAt, 'Knight', 7, 40, 20, null, null, null, null, null, null, null, null].map(v => v == null ? 'NULL' : String(v)).join('\t');
  const session = createWebAuthSession({
    cookie: (request, name) => request.cookies[name] ?? '', tokenHash: token => 'hash:' + token, sessionCache, sql: async () => row(now + 30 * 60_000),
    recordSupportUsed: async () => {}, recordSupportSessionEvent: async () => {}, noteWebActivity: () => {}, supportContextFromAccount: () => null,
    clientAddress: () => 'c', consumeRateLimit: () => true, loginClientAttempts: new Map(), loginFailures: { isBlocked: () => false, recordFailure() {} },
    closeSession: hash => closed.push(hash), clock: () => now,
  });
  const series = [];
  for (let round = 0; round < 6; round += 1) {
    for (let i = 0; i < 20; i += 1) await session.connectAccount({ cookies: { ro_session: `t${round}-${i}` } }); // 每輪 20 個新登入，都沒登出
    series.push(sessionCache.size);
    now += 31 * 60_000; // 每輪過了有效期
  }
  assert.equal(growing(series), false, `sessionCache ${series.join('→')}`);
  assert.ok(Math.max(...series) <= 40, `at most this round and the last: ${series.join('→')}`);
  assert.ok(closed.length >= 80, 'expired entries go through invalidate (closeSession too)');
});

test('web 體驗觀測：每個事件 route 都不同時，鍵、已結束的異常、單一異常的證據都有上限', () => {
  let now = 0;
  const observatory = createPlayerWebObservatory({ now: () => now, windowMs: 1_000, cooldownMs: 0 });
  const internals = [];
  for (let round = 0; round < 6; round += 1) {
    for (let i = 0; i < 600; i += 1) {
      now += 1;
      const route = `/r${round}-${i}`;
      for (let k = 0; k < 8; k += 1) observatory.ingest({ kind: 'WEB_OBSERVABILITY', timestamp: now, route, domain: 'HTTP_API', metric: 'request_duration_ms', value: 50, sessionId: 's', correlationId: 'c' });
      observatory.ingest({ kind: 'WEB_OBSERVABILITY', timestamp: now, route, domain: 'HTTP_API', metric: 'request_duration_ms', value: 60_000, sessionId: 's', correlationId: 'c' });
      observatory.ingest({ kind: 'WEB_OBSERVABILITY', timestamp: now, route, domain: 'HTTP_API', metric: 'request_duration_ms', value: 50, sessionId: 's', correlationId: 'c' });
    }
    internals.push(+heapMB().toFixed(2)); // 內部表沒有對外介面，量 GC 後的 heap（每輪 600 個新 route、各 10 筆）
  }
  const s = observatory.snapshot({ nowMs: now });
  assert.ok(s.counters.dropped > 0, 'dropping leaves a count');
  assert.ok(internals[5] - internals[1] < 2, `heap MB after each round ${internals.join('→')}（沒上限時每輪多約數 MB）`);
});
