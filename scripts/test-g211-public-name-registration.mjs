// G8L-211 測試工具 P1（DESIGN v3 §3.2、§6 P1 驗收）：dashboard 的公開註冊與建角套用保留字規則，
// 公開註冊一律 is_test=0，開機不再依前綴補標 is_test。直接執行 dashboard.mjs 裡真的
// loginOrRegister／createCharacterOnce 原始碼（SQL 換成記錄用的假函式），並對關鍵行做變異。
//   node --test scripts/test-g211-public-name-registration.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { passwordAccountRejection } from '../ops/ro-stack/password-account-gate.mjs';

const source = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8').replace(/\r\n/g, '\n');
const guard = await import('../ops/ro-stack/reserved-name-guard.mjs').catch(() => ({}));
const RESERVED_MESSAGE = '名稱不能使用保留字（例如 GM、測試、test）';

class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '') {
    super(message);
    Object.assign(this, { statusCode, retryAfter, publicCode });
  }
}

function slice(from, to, text = source) {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `找不到 ${from}`);
  return text.slice(start, end);
}
// 409-412 的格式常數照原始碼取，避免測試自己另抄一份。
const patterns = slice('const accountPattern =', 'const jobQuestAdapters =');

function loadRegister(text = source) {
  const body = slice('async function loginOrRegister(', 'async function serializedLoginOrRegister(', text);
  return (existing) => {
    const statements = [];
    let created = false;
    const sql = async (statement) => {
      statements.push(statement);
      if (/^SELECT l\.account_id/.test(statement)) {
        if (existing) return '1001\tgamepass\tM\t0\tNULL\tNULL';
        return created ? '1002\tgamepass\tM\t0\tNULL\tNULL' : '';
      }
      if (/^INSERT INTO login/.test(statement)) created = true;
      return '';
    };
    const context = {
      sql, HttpError, Buffer, passwordAccountRejection, passwordLoginEnabled: true,
      escapeSql: (value) => String(value).replace(/'/g, "''"),
      assertRegistrationAllowed: async () => { statements.push('RATE_GATE'); },
      internalGamePassword: () => 'gamepass', createWebPassword: async () => {},
      webPasswordDigest: async () => Buffer.alloc(0), timingSafeEqual: (a, b) => a.equals(b),
      randomBytes: () => Buffer.alloc(32, 7), tokenHash: () => 'hash', console,
      ...guard,
    };
    const run = runInNewContext(`${patterns}\n${body}\nloginOrRegister`, context);
    return { statements, run: (...args) => run(...args) };
  };
}

function loadCreate(text = source) {
  const body = slice('async function createCharacterOnce(', '// Fresh-Web-character SERVER_AGENT bootstrap', text);
  return () => {
    const statements = [];
    const context = {
      HttpError, Buffer, renewalStartStatusPoints: 48, characterNameMaxBytes: 23,
      reservedCharacterNames: new Set(['server']),
      sql: async (statement) => { statements.push(statement); return ''; },
      escapeSql: (value) => String(value).replace(/'/g, "''"),
      newCharacterSql: () => ['INSERT char', 'INSERT a', 'INSERT b'],
      ...guard,
    };
    const run = runInNewContext(`${patterns}\n${body}\ncreateCharacterOnce`, context);
    return { statements, run: (name) => run({ accountId: 1002, characterId: null }, name, 1, 1, 'M') };
  };
}

const flagsInsert = (statements) => statements.find((s) => /INSERT IGNORE INTO web_account_flags/.test(s));
const isTestValue = (statement) => statement.match(/VALUES \(\d+,(\d+),/)?.[1];

async function publicRegister(register, username) {
  const harness = register(false);
  const outcome = await harness.run(username, 'Password1!', 'M', '198.51.100.7', false, 'Password1!')
    .then((value) => ({ value }), (error) => ({ error }));
  return { ...outcome, statements: harness.statements };
}

test('公開註冊：jobtest_x、admin_x、gate2_x、帳號名含 gm／test 被拒，且一句寫入都沒有', async () => {
  const register = loadRegister();
  for (const username of ['jobtest_x', 'admin_x', 'gate2_x', 'gm_abc', 'my_test', 'TestBot', 'SigmaGM']) {
    const { error, statements } = await publicRegister(register, username);
    assert.ok(error, `${username} 應被拒`);
    assert.equal(error.message, RESERVED_MESSAGE, username);
    assert.equal(error.statusCode, 400, username);
    assert.deepEqual(statements.filter((s) => !/^SELECT/.test(s)), [], `${username} 不得寫入或耗用註冊額度`);
  }
});

test('公開註冊：一般名稱照常建立，且 is_test 一定是 0', async () => {
  const register = loadRegister();
  for (const username of ['Sigma', 'Contest', 'Gmail_01', 'Protester']) {
    const { error, value, statements } = await publicRegister(register, username);
    assert.equal(error, undefined, `${username}: ${error?.message}`);
    assert.equal(value.registered, true);
    assert.ok(statements.some((s) => /^INSERT INTO login/.test(s)));
    assert.equal(isTestValue(flagsInsert(statements)), '0', username);
  }
});

test('前綴不再自動標 is_test：本機開發註冊 jobtest_／gate2_ 帳號也寫 0', async () => {
  const register = loadRegister();
  for (const username of ['jobtest_t1_ab', 'gate2_02', 'GATE2_x']) {
    const harness = register(false);
    const value = await harness.run(username, 'Password1!', 'M', '127.0.0.1', true, 'Password1!');
    assert.equal(value.registered, true, username);
    assert.equal(isTestValue(flagsInsert(harness.statements)), '0', username);
  }
});

test('既有帳號登入不受影響（只影響新註冊）', async () => {
  const register = loadRegister();
  const harness = register(true);
  const value = await harness.run('jobtest_old', 'gamepass', 'M', '198.51.100.7', false);
  assert.equal(value.registered, false);
  assert.equal(value.account.username, 'jobtest_old');
  assert.equal(isTestValue(flagsInsert(harness.statements)), '0', 'INSERT IGNORE 對既有 flags 不動；缺列時也不再依前綴標 1');
});

test('開機不再依前綴補標 is_test；dashboard 任何地方都不寫 is_test=1', () => {
  assert.doesNotMatch(source, /automatedTestAccountPattern/);
  assert.doesNotMatch(source, /REGEXP '\^\(jobtest_\|gate2_\)'/);
  assert.doesNotMatch(source, /INSERT[^;`]*web_account_flags[^;`]*(?:VALUES \([^)]*?,1,|SELECT account_id,1)/);
});

test('建角：保留字角色名被拒，0 句 SQL；一般名稱照常往下', async () => {
  const create = loadCreate();
  for (const name of ['GM', 'Ｇｍ', 'ｔｅｓｔ', '測試員', '小測試', 'TestBot', '官方客服', 'jobtest_x']) {
    const harness = create();
    await assert.rejects(harness.run(name), (error) => error.message === RESERVED_MESSAGE && error.statusCode === 400, name);
    assert.deepEqual(harness.statements, [], name);
  }
  for (const name of ['Sigma', 'Contest', 'Enigma', '小明']) {
    const harness = create();
    assert.equal(await harness.run(name), true, name);
    assert.ok(harness.statements.length >= 2, name);
  }
});

// 變異：拿掉 dashboard 的關鍵行，上面的驗收要抓得到。
test('變異：拿掉公開註冊的保留字檢查 → jobtest_x 被建立（抓得到）', async () => {
  const mutated = source.replace(/\n\s*if \(!developerRegistration && reservedNameHit\(username\)\)[^\n]*/, '');
  assert.notEqual(mutated, source, '變異點不存在');
  const { error } = await publicRegister(loadRegister(mutated), 'jobtest_x');
  assert.equal(error, undefined, '變異後應建立成功，代表原測試量得到這一行');
});

test('變異：保留字檢查不分公開／開發 → 開發註冊也被拒（抓得到）', async () => {
  const mutated = source.replace('if (!developerRegistration && reservedNameHit(username))', 'if (reservedNameHit(username))');
  assert.notEqual(mutated, source, '變異點不存在');
  const harness = loadRegister(mutated)(false);
  await assert.rejects(harness.run('jobtest_t1_ab', 'Password1!', 'M', '127.0.0.1', true, 'Password1!'));
});

test('變異：恢復前綴標記 → 公開註冊的 is_test 變 1（抓得到）', async () => {
  const mutated = source.replace(/(INSERT IGNORE INTO web_account_flags \(account_id,is_test,updated_at\) VALUES \(\$\{Number\(row\[0\]\)\}),0,/,
    "$1,${/^(?:jobtest_|gate2_)/i.test(username) ? 1 : 0},");
  assert.notEqual(mutated, source, '變異點不存在');
  const harness = loadRegister(mutated)(false);
  await harness.run('jobtest_t1_ab', 'Password1!', 'M', '127.0.0.1', true, 'Password1!');
  assert.equal(isTestValue(flagsInsert(harness.statements)), '1');
});

test('變異：拿掉建角的保留字檢查 → GM 角色名往下寫 DB（抓得到）', async () => {
  const mutated = source.replace(/\n\s*if \(reservedNameHit\(name\)\)[^\n]*/, '');
  assert.notEqual(mutated, source, '變異點不存在');
  const harness = loadCreate(mutated)();
  assert.equal(await harness.run('GM'), true);
});
