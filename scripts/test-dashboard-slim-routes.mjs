// G8L-211 dashboard.mjs 第三輪瘦身：本體搬到別檔的路由，用真的 dashboard.mjs 開在隨機 loopback 埠，各打
// 「正常／沒登入／沒權限／參數錯」。資料庫換成記憶體假模組（做法同 test-farm-map-availability-route.mjs），不碰 MariaDB、rAthena、正式機。
// DASHBOARD_ROOT=<另一份 checkout>：同一張表打在搬之前的版本；SLIM_DUMP=<檔>：寫出每個回應與每句 SQL，供新舊逐位元組比對。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = process.env.DASHBOARD_ROOT ? resolve(process.env.DASHBOARD_ROOT) : join(dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN_TOKEN = 'slim-local-admin-token', ACCOUNT = 2999001, CHAR = 159001;
const sha = text => createHash('sha256').update(text).digest('hex');
const work = mkdtempSync(join(tmpdir(), 'dashboard-slim-')), sqlLog = join(work, 'sql.log'), created = [];
let child, port, output = '';

const fakeDb = `
import { appendFileSync } from 'node:fs';
const row = (...v) => v.join('\\t');
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export async function ensureDashboardSchema() {}
const connection = new Proxy({}, { get: (_t, k) => k === 'then' ? undefined : k === 'release' ? () => {} : async () => [[], []] });
export function createDashboardDatabase() {
  return { pool: { getConnection: async () => connection, query: async () => [[], []], execute: async () => [[], []] }, close: async () => {}, config: Object.freeze({ poolSize: 1 }),
    async queryText(q) {
      appendFileSync(${JSON.stringify(sqlLog)}, q.replace(/\\s+/g, ' ') + '\\n');
      if (/FROM web_sessions s JOIN login/.test(q)) {
        const id = q.includes('${sha('player')}') ? ${CHAR} : q.includes('${sha('nochar')}') ? 'NULL' : null;
        return id ? row(${ACCOUNT}, 'slimuser', 'M', id, 'SlimChar', 0, 1, 1, Date.now() + 3600000, 'NULL', 4001, 50, 10,
          'NULL', 'NULL', 'NULL', 'NULL', 'NULL', 'NULL', 'NULL', 'NULL') : '';
      }
      if (/^SELECT c\\.char_id,c\\.account_id,l\\.userid,c\\.name/.test(q)) return q.includes('c.char_id=${CHAR} ') ? row(${CHAR}, ${ACCOUNT}, 'slimuser', 'SlimChar') : '';
      if (/^SELECT c\\.char_id,c\\.account_id,COALESCE\\(l\\.userid/.test(q))
        return row(${CHAR}, ${ACCOUNT}, 'slimuser', 'SlimChar', 4001, 50, 10, 'prontera', 1, 'PLAYER', 'TEST', 1, 100, 200, 10, 20, 5000, 156, 191,
          'prontera', 150, 150, '', 'SERVER_AGENT', 'SERVER_AGENT', 'RUNNING', 'FARM', '', '', '', 'NULL', 'NULL', 'prt_fild08', '{"source":"PLAYER_OVERRIDE"}', 0, 0);
      if (/^SELECT char_id,event_id,ROUND/.test(q)) return row(${CHAR}, 9, 1700000000000, 'MONSTER_KILL', 'prt_fild08', Buffer.from('{"mobId":1002}').toString('hex'), 'NATIVE');
      if (/^SELECT FLOOR\\(UNIX_TIMESTAMP\\(\\)\\),COALESCE/.test(q)) return row(Math.floor(Date.now() / 1000), 0, 0);
      if (/^SELECT character_origin,character_role/.test(q)) return row('PLAYER', 'TEST');
      if (/^SELECT account_id,online,COALESCE\\(name/.test(q)) return q.includes('char_id=${CHAR} ') ? row(${ACCOUNT}, 1, 'SlimChar') : '';
      if (/^SELECT c\\.char_id,c\\.name,c\\.class,c\\.base_level/.test(q)) return row(${CHAR}, 'SlimChar', 7, 99, 50, 'M', 23, 8, 2, 0, 1201, 0, 1016, 1198, 1028, 154);
      return '';
    } };
}
`;
const hooks = fake => `
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && /\\/(?:dashboard|dashboard-read-routes)\\.mjs$/.test(context.parentURL ?? '')) return { url: ${JSON.stringify(fake)}, shortCircuit: true };
  return next(specifier, context);
} });
`;

before(async () => {
  const db = join(work, 'fake-db.mjs'), hook = join(work, 'hooks.mjs');
  writeFileSync(db, fakeDb); writeFileSync(hook, hooks(pathToFileURL(db).href)); writeFileSync(sqlLog, '');
  // dashboard.mjs reads private runtime files at startup: inert stand-ins only where missing, removed afterwards.
  for (const [parts, content] of [[['secrets.json'], JSON.stringify({ databasePassword: 'fake' })], [['openkore', 'tables', 'portals.txt'], '']]) {
    const path = join(root, '.local', 'ro-stack', ...parts);
    if (existsSync(path)) continue;
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); created.push(path);
  }
  port = await new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
  child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, join(root, 'ops', 'ro-stack', 'dashboard.mjs')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RO_DASHBOARD_PORT: String(port), RO_DASHBOARD_HOST: '127.0.0.1',
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'), RO_DB_NAME: 'test_dashboard_slim', RO_DB_PASSWORD: 'fake',
      RO_LOCAL_ADMIN_TOKEN: ADMIN_TOKEN, RO_LOCAL_ADMIN_ACTOR_ID: 'slim-operator' } });
  await new Promise((done, fail) => {
    const seen = chunk => { output += chunk; if (/listening on/.test(output)) done(); };
    child.stdout.on('data', seen); child.stderr.on('data', seen);
    child.once('exit', code => fail(new Error(`dashboard exited ${code}:\n${output.slice(-2500)}`)));
  });
  // A session enters the cache only on connect (web-auth-session.mjs): the page's own first read.
  for (const who of [player, nochar]) { const r = await call('GET', '/api/session?view=entry', who); assert.equal(r.status, 200, output.slice(-1500)); }
}, { timeout: 60_000 });

const dump = [];
after(() => {
  if (process.env.SLIM_DUMP) writeFileSync(process.env.SLIM_DUMP, JSON.stringify(dump, null, 1));
  child?.kill();
  for (const path of created) rmSync(path, { force: true });
  rmSync(work, { recursive: true, force: true });
});

const call = (method, path, headers, body) => new Promise((done, fail) => {
  const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...headers, 'content-type': 'application/json' } }, res => {
    let text = ''; res.setEncoding('utf8'); res.on('data', c => { text += c; });
    res.on('end', () => { let parsed = null; try { parsed = JSON.parse(text); } catch { /* 304 has no body */ } done({ status: res.statusCode, headers: res.headers, body: parsed }); });
  });
  req.setTimeout(8000, () => req.destroy(new Error(`${method} ${path}: no answer in 8 s`)));
  req.on('error', fail); req.end(body === undefined ? undefined : JSON.stringify(body));
});
const admin = { 'x-ro-local-admin-token': ADMIN_TOKEN }, player = { cookie: 'ro_session=player' }, nochar = { cookie: 'ro_session=nochar' };
const tunnel = { 'x-forwarded-for': '203.0.113.9' }, anon = {};
const denied = { error: 'admin_auth_required' }, login = { error: '請先登入' }, missing = { error: 'not_found' };
const A = `/api/admin/characters/${CHAR}`, W = '/api/admin/web-experience', F = '/api/admin/test-fixture', id36 = '11111111-2222-4333-8444-555555555555';
const support = { effectiveCharId: CHAR, reason: 'slim route test', mode: 'OBSERVE_ONLY' };

// [路由, 情況, 方法, 路徑, 標頭, 送出, 狀態碼, 期望（物件＝整包相同，函式＝檢查）]
const cases = [
  ['fixture-navigation', '正常走到名單檢查', 'POST', `${A}/agent/fixture-navigation`, admin, { targetMap: 'prontera', targetX: 156, targetY: 191 }, 403, b => assert.equal(b.phase, 'failed')],
  ['fixture-navigation', '方法錯', 'GET', `${A}/agent/fixture-navigation`, admin, undefined, 405, { error: 'method_not_allowed' }],
  ['fixture-navigation', '沒登入', 'POST', `${A}/agent/fixture-navigation`, anon, {}, 403, denied],
  ['fixture-navigation', '玩家沒權限', 'POST', `${A}/agent/fixture-navigation`, player, {}, 403, denied],
  ['fixture-navigation', '參數錯', 'POST', `${A}/agent/fixture-navigation`, admin, { targetMap: 'Pay Arche', targetX: 1, targetY: 2 }, 422, b => assert.equal(b.error, 'invalid_transition')],
  ['fixture-navigation', '角色不存在', 'POST', '/api/admin/characters/1/agent/fixture-navigation', admin, { targetMap: 'prontera', targetX: 1, targetY: 2 }, 404, b => assert.equal(b.error, 'character_not_found')],
  ['test-fixture', '預設關閉', 'POST', `${F}/command`, admin, {}, 503, { error: 'fixture_transport_disabled' }],
  ['test-fixture', '方法錯', 'GET', `${F}/command`, admin, undefined, 405, { error: 'method_not_allowed' }],
  ['test-fixture', '沒登入', 'POST', `${F}/command`, anon, {}, 403, denied],
  ['test-fixture', '玩家沒權限', 'GET', `${F}/m1-acceptance/${id36}`, player, undefined, 403, denied],
  ['test-fixture', '查結果', 'GET', `${F}/command/${id36}`, admin, undefined, 503, { error: 'fixture_transport_disabled' }],
  ['support-sessions', '正常', 'POST', '/api/admin/support-sessions', admin, support, 201, b => { assert.equal(b.supportSession.effectiveUsername, 'slimuser'); assert.equal(b.supportSession.mode, 'OBSERVE_ONLY'); assert.equal(b.token, undefined); }],
  ['support-sessions', '沒登入', 'POST', '/api/admin/support-sessions', anon, support, 403, denied],
  ['support-sessions', '玩家沒權限', 'POST', '/api/admin/support-sessions', player, support, 403, denied],
  ['support-sessions', '參數錯', 'POST', '/api/admin/support-sessions', admin, {}, 422, { error: '伺服器操作失敗' }],
  ['support-sessions', '帳號對不上', 'POST', '/api/admin/support-sessions', admin, { ...support, effectiveAccountId: 1 }, 403, { error: '伺服器操作失敗' }],
  ['local-player-sessions', '正常', 'POST', '/api/admin/local-player-sessions', admin, support, 201, b => assert.equal(b.supportSession.mode, 'PLAYER_ACTIONS')],
  ['local-player-sessions', '沒登入', 'POST', '/api/admin/local-player-sessions', anon, support, 403, denied],
  ['admin characters', '正常', 'GET', '/api/admin/characters', admin, undefined, 200, b => { const [c] = b.characters; assert.equal(c.charId, CHAR); assert.equal(c.farmTargetSource, 'PLAYER_OVERRIDE'); assert.equal(c.activitySourceStatus, 'AVAILABLE'); assert.equal(c.lastKill.at ?? c.lastKill.occurredAt, 1700000000000); }],
  ['admin characters', '沒登入', 'GET', '/api/admin/characters', anon, undefined, 403, denied],
  ['admin characters', '玩家沒權限', 'GET', '/api/admin/characters', player, undefined, 403, denied],
  ['character meta', '正常', 'POST', `${A}/meta`, admin, { characterRole: 'CANARY' }, 200, b => assert.deepEqual([b.characterOrigin, b.characterRole], ['PLAYER', 'CANARY'])],
  ['character meta', '沒登入', 'POST', `${A}/meta`, anon, {}, 403, denied],
  ['character meta', '玩家沒權限', 'POST', `${A}/meta`, player, {}, 403, denied],
  ['character meta', '參數錯', 'POST', `${A}/meta`, admin, { characterRole: 'BOSS' }, 400, { error: '伺服器操作失敗' }],
  ['character meta', '沒欄位', 'POST', `${A}/meta`, admin, {}, 400, { error: '伺服器操作失敗' }],
  ['preferences', '正常讀', 'GET', '/api/preferences', player, undefined, 200, b => assert.equal(b.preferences.masterVolume, 100)],
  ['preferences', '正常寫', 'POST', '/api/preferences', player, { masterVolume: 40 }, 200, b => assert.equal(b.preferences.masterVolume, 40)],
  ['preferences', '超出範圍', 'POST', '/api/preferences', player, { masterVolume: 'abc' }, 200, b => assert.ok(Number.isFinite(b.preferences.masterVolume))],
  ['preferences', '音量夾在 100', 'POST', '/api/preferences', player, { masterVolume: 999 }, 200, b => assert.equal(b.preferences.masterVolume, 100)],
  ['preferences', '沒登入讀', 'GET', '/api/preferences', anon, undefined, 401, login],
  ['preferences', '沒登入寫', 'POST', '/api/preferences', anon, {}, 401, login],
  ['rankings', '正常', 'GET', '/api/rankings?classId=7', player, undefined, 200, b => { assert.equal(b.ranking.entries[0].name, 'SlimChar'); assert.equal(b.ranking.entries[0].rank, 1); }],
  ['rankings', '沒登入', 'GET', '/api/rankings?classId=7', anon, undefined, 401, login],
  ['rankings', '參數錯', 'GET', '/api/rankings?classId=999999', player, undefined, 400, { error: '伺服器操作失敗' }],
  ['internal health', '正常', 'GET', '/api/internal/health', anon, undefined, 200, b => { assert.equal(b.runtime.pid, child.pid); assert.ok(b.serviceSnapshots && b.monitoring.webExperienceRum); }],
  ['internal health', '經通道＝沒權限', 'GET', '/api/internal/health', tunnel, undefined, 404, missing],
  ['ro-assets', '正常', 'GET', '/api/ro-assets', anon, undefined, 200, b => assert.ok(b.version)],
  ['web-experience', 'summary 正常', 'GET', `${W}/summary?window=24h`, admin, undefined, 200, b => assert.ok(b.telemetryStatus)],
  ['web-experience', 'summary 參數錯用預設', 'GET', `${W}/summary?window=9y`, admin, undefined, 200, b => assert.ok(b.telemetryStatus)],
  ['web-experience', 'observatory 正常', 'GET', `${W}/observatory`, admin, undefined, 200, b => assert.ok(b.report)],
  ['web-experience', 'action 正常', 'GET', `${W}/action/inventory_open`, admin, undefined, 200, b => assert.ok(b.telemetryStatus)],
  ['web-experience', 'health 正常', 'GET', `${W}/health?window=1m`, admin, undefined, 200, b => assert.ok(b.status)],
  ['web-experience', 'health 單項正常', 'GET', `${W}/health/inventory_open`, admin, undefined, 200, b => assert.ok(b.status)],
  ['web-experience', 'action 參數錯', 'GET', `${W}/action/not.an.action`, admin, undefined, 400, { error: '伺服器操作失敗' }],
  ['web-experience', 'health 單項參數錯', 'GET', `${W}/health/not.an.action`, admin, undefined, 400, { error: '伺服器操作失敗' }],
  ...['summary', 'observatory', 'action/inventory_open', 'health', 'health/inventory_open'].flatMap(p => [
    ['web-experience', `${p} 沒登入`, 'GET', `${W}/${p}`, anon, undefined, 403, denied], ['web-experience', `${p} 玩家沒權限`, 'GET', `${W}/${p}`, player, undefined, 403, denied]]),
  ['social', '正常', 'GET', '/api/social', player, undefined, 200, b => { assert.deepEqual(b.events, []); assert.ok(b.capabilities.publicText && b.capabilities.voiceRecorder); }],
  ['social', '沒登入', 'GET', '/api/social', anon, undefined, 401, login],
  ['social', '沒角色', 'GET', '/api/social', nochar, undefined, 409, { error: '請先建立角色' }],
  ['social', '壞的 cursor', 'GET', '/api/social?cursor=%00bad', player, undefined, 200, b => assert.ok(Array.isArray(b.events))],
];
// 隨機值、時間與執行期量測換成占位，其餘逐位元組比。
const VOLATILE = new Set(['uptimeSeconds', 'memory', 'cpuUsage', 'eventLoopLag', 'gc', 'requests', 'database', 'metricsStartedAt', 'pid', 'webPresence', 'updatedAt', 'createdAt', 'expiresAt', 'generatedAt', 'supportSessionId',
  'remainingMs', 'deploymentId', 'provenanceValue', 'rollingFilePath', 'observedAt', 'startedAt', 'computedAt', 'windowStart', 'windowEnd', 'asOf', 'at', 'from', 'to', 'services']);
const normal = (v, k) => VOLATILE.has(k) && (typeof v !== 'object' || ['memory', 'cpuUsage', 'eventLoopLag', 'gc', 'requests', 'database', 'services', 'webPresence'].includes(k)) ? '<v>' :
  Array.isArray(v) ? v.map(x => normal(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, normal(x, n)])) :
  typeof v === 'string' ? v.replace(/REPORT_TIME = \S+/, 'REPORT_TIME = <v>') : v;

for (const [route, name, method, path, headers, body, status, expected] of cases)
  test(`${route}：${name} → ${status}`, async () => {
    const from = readFileSync(sqlLog, 'utf8').length, got = await call(method, path, headers, body);
    const queries = readFileSync(sqlLog, 'utf8').slice(from).split('\n').filter(Boolean).map(q => q.replace(/'[0-9a-f-]{36}'|'[0-9a-f]{64}'|\b1[6-9]\d{11}\b/g, '<v>')).filter(q => !/web_account_activity|web_support_events|web_sessions s JOIN/.test(q)).sort();
    dump.push({ route, name, status: got.status, cache: got.headers['cache-control'], cookie: String(got.headers['set-cookie'] ?? '').replace(/=[0-9a-f]{64}/, '=<v>').replace(/Max-Age=\d+/, 'Max-Age=<v>'), body: normal(route === 'ro-assets' ? { ...got.body, version: '<mtime>' } : got.body), queries });
    assert.equal(got.status, status, JSON.stringify(got.body)?.slice(0, 400));
    if (typeof expected === 'function') expected(got.body); else assert.deepEqual(got.body, expected);
    if ([401, 403].includes(status) && [denied, login].includes(expected)) assert.deepEqual(queries, [], '被擋的請求不得查到路由自己的資料');
  });

test('ro-assets：帶同一個 ETag → 304，沒有內容', async () => {
  const first = await call('GET', '/api/ro-assets', anon), next = await call('GET', '/api/ro-assets', { 'if-none-match': first.headers.etag });
  assert.equal(next.status, 304); assert.equal(next.body, null); assert.equal(next.headers.etag, first.headers.etag);
});

// 路由表走不到的兩條（要真的 rollout 名單與 Native 狀態）：直接用工廠，相依由測試給。
const factories = !process.env.DASHBOARD_ROOT;
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
test('fixture-navigation：成功排入一筆指令、鎖由外面傳入且用完釋放、鎖住時 409', { skip: !factories }, async () => {
  const { createAdminFixtureRoutes } = await import('../ops/ro-stack/admin-fixture-routes.mjs');
  const locks = new Map(), queued = [], replies = [];
  const { handleAdminFixtureNavigationRequest: handle } = createAdminFixtureRoutes({ HttpError, adminAgentOperationLocks: locks,
    json: (_r, status, body) => replies.push({ status, body }), mapRoutingIndex: { maps: { prontera: {} } }, sql: async q => /persistent_agent_rollout/.test(q) ? (/COUNT/.test(q) ? '1' : '1\t1\t0\t3\t') : '',
    readAdminCharacterIdentity: async id => ({ charId: id, accountId: ACCOUNT }), requestBody: async () => ({ targetMap: 'prontera', targetX: 156, targetY: 191 }),
    readAdminAgentSnapshot: async () => { assert.equal(locks.get(CHAR), 'fixture_navigation'); return { stateRow: { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 7 }, live: { resident: true, fresh: true, map: 'prontera' } }; },
    readLatestNoviceCommand: async () => null, serverAgentWarpGraph: async () => { throw new Error('same map needs no graph'); }, escapeSql: String,
    queueOwnershipCommand: async (...args) => { queued.push(args); return { commandId: id36 }; } });
  const url = new URL(`http://x${A}/agent/fixture-navigation`);
  assert.equal(await handle(new URL('http://x/api/admin/other'), {}, {}), false, '別的路由原樣放行');
  await handle(url, { method: 'POST' }, {});
  assert.equal(replies[0].status, 202, JSON.stringify(replies[0])); assert.equal(replies[0].body.command.commandId, id36);
  assert.equal(queued.length, 1); assert.deepEqual(queued[0][2], { action: 'start_navigation', expectedRevision: 7 });
  assert.equal(locks.size, 0, '用完釋放');
  locks.set(CHAR, 'start_farm'); // 別的管理操作拿著同一把鎖（dashboard.mjs 裡共用的那個 Map）
  await handle(url, { method: 'POST' }, {});
  assert.equal(replies[1].status, 409); assert.equal(replies[1].body.error, 'operation_in_progress');
  assert.equal(queued.length, 1); assert.equal(locks.get(CHAR), 'start_farm', '不得放掉別人的鎖');
});

test('test-fixture：自己也擋身分（不靠外層閘門），m1-acceptance 只收本機 token', { skip: !factories }, async () => {
  const { createAdminFixtureRoutes } = await import('../ops/ro-stack/admin-fixture-routes.mjs');
  for (const [context, path, status] of [[null, `${F}/command`, 403], [{ authMethod: 'CLOUDFLARE_ACCESS' }, `${F}/m1-acceptance`, 403],
    [{ authMethod: 'CLOUDFLARE_ACCESS' }, `${F}/command`, 503], [{ authMethod: 'LOCAL_ADMIN_TOKEN' }, `${F}/m1-acceptance`, 503]]) {
    const replies = [];
    const { handleAdminTestFixtureCommand: handle } = createAdminFixtureRoutes({ HttpError, json: (_r, code) => replies.push(code), adminTestFixtureTransportContext: () => context, sql: async () => assert.fail('不得查') });
    assert.equal(await handle(new URL('http://x' + path), { method: 'POST' }, {}), true); assert.deepEqual(replies, [status], path);
  }
});

test('readNativeFarmStats：正常、沒有場次、壞 ID、表不存在、其他錯誤照拋', { skip: !factories }, async () => {
  const { createPlayerStatsRead } = await import('../ops/ro-stack/player-stats-read.mjs');
  const stats = sql => createPlayerStatsRead({ HttpError, charLookFromColumns: x => x, localizedItemName: id => id === 909 ? '傑勒比結晶' : '',
    persistentLifeEventSchemaUnavailable: e => e.code === 'ER_NO_SUCH_TABLE', rankingClassIds: new Set(), sql }).readNativeFarmStats;
  const ok = await stats(async q => /FARM_SESSION_STARTED/.test(q) ? '5\t1700000000000\t{"baseExp":10,"jobExp":4}\tACTIVE\tNULL\ts1' : /MONSTER_KILL/.test(q) ? '12' : /PLAYER_DEATH/.test(q) ? '1' : /LOOT_ACQUIRED/.test(q) ? '909\t3\n512\t9' : '')(CHAR);
  assert.deepEqual([ok.available, ok.active, ok.kills, ok.deaths, ok.baseExp, ok.items], [true, true, 12, 1, 10, [{ name: 'Item #512', amount: 9 }, { name: '傑勒比結晶', amount: 3 }]]);
  assert.deepEqual(await stats(async () => '')(CHAR), { available: false });
  assert.deepEqual(await stats(async () => assert.fail('不得查'))(0), { available: false });
  assert.deepEqual(await stats(async () => { throw Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE' }); })(CHAR), { available: false });
  await assert.rejects(stats(async () => { throw new Error('boom'); })(CHAR), /boom/);
});
