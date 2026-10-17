// G8L-211 測試工具 P1 隔離證明：啟動真的 dashboard.mjs（隨機 port、isolated-test 模式），
// 資料庫模組換成記憶體假資料（module hooks，同 test-farm-map-availability-route.mjs），不碰 MariaDB、rAthena、正式機。
// 走真的 HTTP 路由驗：公開註冊（帶 cf-* 標頭＝經過 tunnel）擋保留字、is_test 一律 0、
// 本機開發註冊不受禁字限制但也不再依前綴標 is_test、開機不補標、建角擋保留字。
//   node scripts/test-g211-public-name-e2e.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dashboardPath = join(root, 'ops', 'ro-stack', 'dashboard.mjs');
const work = mkdtempSync(join(tmpdir(), 'g211-name-e2e-'));
const fakeDb = join(work, 'fake-dashboard-db.mjs');
const hooks = join(work, 'hooks.mjs');
const sqlLog = join(work, 'sql.log');
writeFileSync(fakeDb, `
import { appendFileSync } from 'node:fs';
const logins = new Map();
const sessions = new Map();
let nextId = 3100000;
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export function createDashboardDatabase() {
  const pool = new Proxy({}, { get: () => async () => [[], []] });
  return {
    pool, close: async () => {}, config: Object.freeze({ poolSize: 1 }),
    async queryText(statement) {
      appendFileSync(${JSON.stringify(sqlLog)}, statement.replace(/\\s+/g, ' ') + '\\n');
      let m;
      if ((m = statement.match(/^SELECT l\\.account_id,l\\.user_pass[\\s\\S]*WHERE l\\.userid='([^']*)'/))) {
        const id = logins.get(m[1]);
        return id ? [id, 'gamepass', 'M', 0, 'NULL', 'NULL'].join('\\t') : '';
      }
      if ((m = statement.match(/^INSERT INTO login \\(userid[^)]*\\) VALUES \\('([^']*)'/))) { logins.set(m[1], nextId++); return ''; }
      if (/SELECT touched_at INTO @registration_gate_lock/.test(statement)) return '1\\t1\\t1';
      if ((m = statement.match(/INSERT INTO web_sessions \\(token_hash,account_id,created_at,expires_at\\) VALUES \\('([0-9a-f]+)',(\\d+)/)))
        sessions.set(m[1], Number(m[2]));
      if ((m = statement.match(/FROM web_sessions s JOIN login l[\\s\\S]*s\\.token_hash='([0-9a-f]+)'/))) {
        const id = sessions.get(m[1]);
        if (!id) return '';
        const userid = [...logins].find(([, v]) => v === id)?.[0] ?? 'x';
        return [id, userid, 'M', 'NULL', 'NULL', 0, 0, 0, Date.now() + 3600000, 'NULL', 0, 1, 1,
          'NULL', 'NULL', 'NULL', 'NULL', 'NULL', 'NULL', 'NULL', 'NULL'].join('\\t');
      }
      return '';
    },
  };
}
`);
writeFileSync(hooks, `
import { registerHooks } from 'node:module';
const fake = ${JSON.stringify(pathToFileURL(fakeDb).href)};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
      return { url: fake, shortCircuit: true };
    return next(specifier, context);
  },
});
`);

// dashboard.mjs 開機會讀 .local/ro-stack 下幾個檔；乾淨 checkout 沒有，只在缺檔時放無害替身，結束後移除。
const createdLocal = !existsSync(join(root, '.local'));
const standIns = [
  [['secrets.json'], JSON.stringify({ databasePassword: 'fake' })],
  [['openkore', 'tables', 'portals.txt'], ''],
];
const createdFiles = [];
for (const [parts, content] of standIns) {
  const path = join(root, '.local', 'ro-stack', ...parts);
  if (existsSync(path)) continue;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  createdFiles.push(path);
}

const port = await new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = server.address();
    server.close(() => resolve(free));
  });
});
const child = spawn(process.execPath, ['--import', pathToFileURL(hooks).href, dashboardPath], {
  cwd: root,
  env: {
    ...process.env,
    RO_DASHBOARD_PORT: String(port), RO_DASHBOARD_HOST: '127.0.0.1', RO_RUNTIME_MODE: 'isolated-test',
    RO_INSTANCE_ROOT: join(work, 'instances'), RO_DB_NAME: 'test_g211_name_e2e', RO_DB_PASSWORD: 'fake',
    RO_PASSWORD_LOGIN_ENABLED: 'true',
    RO_RATHENA_ROOT: process.env.RO_RATHENA_ROOT ?? 'C:/Users/Administrator/source/ghost-island-rathena',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', (chunk) => { output += chunk; });
child.stderr.on('data', (chunk) => { output += chunk; });
const origin = `http://127.0.0.1:${port}`;
const log = () => (existsSync(sqlLog) ? readFileSync(sqlLog, 'utf8') : '');
const tunnelled = { 'cf-connecting-ip': '203.0.113.9', 'cf-ray': 'e2e' };
async function post(path, body, headers = {}) {
  const response = await fetch(origin + path, {
    method: 'POST', headers: { 'content-type': 'application/json', origin, ...headers }, body: JSON.stringify(body),
  });
  return { status: response.status, cookie: response.headers.get('set-cookie'), body: await response.json().catch(() => null) };
}
const register = (username, headers) =>
  post('/api/account', { username, password: 'Password1!', passwordConfirm: 'Password1!', sex: 'M' }, headers);
const flagsFor = (text, accountMarker) => text.split('\n').filter((l) => l.includes('INSERT IGNORE INTO web_account_flags') && l.includes(accountMarker));
const results = [];
const record = (label, value) => { results.push(`${label}: ${value}`); };

try {
  for (let attempt = 0; ; attempt += 1) {
    if (/listening on/.test(output)) break;
    if (child.exitCode !== null || attempt > 600) throw new Error(`dashboard did not start:\n${output.slice(-2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const boot = log();
  assert.doesNotMatch(boot, /REGEXP '\^\(jobtest_\|gate2_\)'/, '開機不得依前綴補標');
  assert.doesNotMatch(boot, /web_account_flags[^\n]*SELECT account_id,1/, '開機不得寫 is_test=1');
  record('開機 SQL 依前綴補標 is_test', '0 句');

  for (const username of ['jobtest_x', 'admin_x', 'gate2_x', 'gm_abc', 'TestBot']) {
    const before = log().length;
    const reply = await register(username, tunnelled);
    assert.equal(reply.status, 400, `${username} ${JSON.stringify(reply.body)}`);
    assert.equal(reply.body?.error, '名稱不能使用保留字（例如 GM、測試、test）');
    const after = log().slice(before);
    assert.doesNotMatch(after, /INSERT INTO login|registration_gate_lock|web_account_flags/, `${username} 不得寫入或耗用註冊額度`);
    record(`公開註冊 ${username}`, `${reply.status} ${reply.body.error}`);
  }

  const publicOk = await register('Sigma1', tunnelled);
  assert.equal(publicOk.status, 200, JSON.stringify(publicOk.body));
  assert.equal(publicOk.body.registered, true);
  const sigmaId = publicOk.body.account.accountId;
  assert.deepEqual(flagsFor(log(), `VALUES (${sigmaId},`).map((l) => l.match(/VALUES \(\d+,(\d+),/)[1]), ['0']);
  record('公開註冊 Sigma1', `200 registered，is_test=0`);

  const dev = await register('jobtest_dev1');
  assert.equal(dev.status, 200, JSON.stringify(dev.body));
  assert.deepEqual(flagsFor(log(), `VALUES (${dev.body.account.accountId},`).map((l) => l.match(/VALUES \(\d+,(\d+),/)[1]), ['0']);
  record('本機開發註冊 jobtest_dev1（工具路徑不受禁字限制）', '200 registered，is_test=0（前綴不再標記）');

  const cookie = publicOk.cookie.split(';')[0];
  // 跟網頁一樣：登入後讀一次 entry（唯一會查 web_sessions 的入口），之後的玩家路由只看記憶體 session。
  const entry = await fetch(origin + '/api/session?view=entry', { headers: { ...tunnelled, cookie } });
  await entry.arrayBuffer();
  for (const name of ['GM', 'Ｇｍ', '測試員', 'TestBot', '官方客服']) {
    const before = log().length;
    const reply = await post('/api/characters', { name, hair: 1, hairColor: 1, sex: 'M' }, { ...tunnelled, cookie });
    assert.equal(reply.status, 400, `${name} ${JSON.stringify(reply.body)}`);
    assert.equal(reply.body?.error, '名稱不能使用保留字（例如 GM、測試、test）');
    assert.doesNotMatch(log().slice(before), /`char`/, `${name} 不得查或寫角色表`);
    record(`建角 ${name}`, `${reply.status} ${reply.body.error}`);
  }
  const before = log().length;
  await post('/api/characters', { name: 'Contest', hair: 1, hairColor: 1, sex: 'M' }, { ...tunnelled, cookie });
  assert.match(log().slice(before), /INSERT INTO `char`[^\n]*'Contest'/, 'Contest 應走到建角寫入');
  record('建角 Contest', '通過保留字檢查，走到 INSERT INTO `char`');
  console.log(results.join('\n'));
  console.log('G211_PUBLIC_NAME_E2E_PASS');
} finally {
  child.kill();
  await new Promise((resolve) => (child.exitCode !== null ? resolve() : child.once('exit', resolve)));
  for (const path of createdFiles) rmSync(path, { force: true });
  if (createdLocal) rmSync(join(root, '.local'), { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
}
