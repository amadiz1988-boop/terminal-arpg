// Bounded contract test for Web character creation (CI-824, 2026-10-02).
// Runs the real createCharacter source from dashboard.mjs against a stubbed SQL
// layer; no database, Dashboard runtime or network is used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';

const source = readFileSync('ops/ro-stack/dashboard.mjs', 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('const renewalStartStatusPoints = 48;');
const end = source.indexOf('// Fresh-Web-character SERVER_AGENT bootstrap');
assert.ok(start > 0 && end > start, 'createCharacter source block not found');
const block = source.slice(start, end);
const pick = (pattern) => {
  const match = source.match(pattern);
  assert.ok(match, 'missing ' + pattern);
  return match[0];
};
const characterPatternSource = pick(/const characterPattern = .*;/);
const allowedJobsSource = pick(/const allowedFirstJobs = new Set\(\[[\s\S]*?\]\);/);
const startPointsSource = pick(/const renewalStartPoints = Object\.freeze\(\[[\s\S]*?\]\);/);
const allowList = source.slice(source.indexOf('function publicErrorMessage'), source.indexOf("    : '伺服器操作失敗';"));

class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
const escapeSql = (value) => String(value).replaceAll('\\', '\\\\').replaceAll("'", "''");
function harness({ accountChars = '', nameTaken = '', delayMs = 0 } = {}) {
  const writes = [];
  const sql = async (statement) => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (/WHERE account_id=\d+ LIMIT 1/.test(statement)) return accountChars;
    if (/WHERE name=/.test(statement)) return nameTaken;
    writes.push(statement);
    return '';
  };
  const factory = new Function(
    'sql', 'escapeSql', 'HttpError', 'randomInt', 'Buffer',
    [characterPatternSource, allowedJobsSource, startPointsSource, block, 'return createCharacter;'].join('\n'),
  );
  return { create: factory(sql, escapeSql, HttpError, randomInt, Buffer), writes };
}
const account = { accountId: 501, characterId: null };
const rejects = async (promise, prefix) => {
  await assert.rejects(promise, (error) => {
    assert.ok(error.message.startsWith(prefix), error.message + ' !startsWith ' + prefix);
    assert.ok(allowList.includes("'" + prefix), prefix + ' is not in the public error allow-list');
    return true;
  });
};

let checks = 0;
{
  const { create, writes } = harness();
  await create(account, '鬼島勇者', 3, 2, 'F', 'mage');
  const insert = writes.find((statement) => statement.includes('INSERT INTO \`char\`'));
  assert.ok(insert, 'character insert missing');
  const values = insert.slice(insert.indexOf('VALUES (') + 8).split(',');
  assert.equal(values[16], '48', 'status_point must follow rAthena start_status_points');
  assert.deepEqual(values.slice(6, 12), ['1', '1', '1', '1', '1', '1'], 'six stats start at 1');
  assert.ok(writes.some((s) => s.includes("'terminal_target_job$',0,'mage'")), 'aspiration stored');
  checks += 3;
}
await rejects(harness().create(account, '鬼島傳說鬼島傳說', 1, 0, 'M', 'mage'), '角色名稱過長'); checks += 1;
await harness().create(account, '鬼島傳說鬼島傳', 1, 0, 'M', 'mage'); checks += 1; // 7 CJK = 21 bytes
await rejects(harness().create(account, 'Server', 1, 0, 'M', 'mage'), '角色名稱為系統保留字'); checks += 1;
await rejects(harness().create(account, 'ab cd', 1, 0, 'M', 'mage'), '角色名稱需為'); checks += 1;
await rejects(harness().create(account, 'NoJob', 1, 0, 'M', ''), '請選擇一轉志願職業'); checks += 1;
await rejects(harness({ accountChars: '77' }).create(account, 'Second', 1, 0, 'M', 'mage'), '此帳號已有角色'); checks += 1;
await rejects(harness().create({ ...account, characterId: 9 }, 'Second', 1, 0, 'M', 'mage'), '此帳號已有角色'); checks += 1;
await rejects(harness({ nameTaken: '12' }).create(account, 'Taken', 1, 0, 'M', 'mage'), '角色名稱已被使用'); checks += 1;
{
  const { create, writes } = harness({ delayMs: 40 });
  const results = await Promise.allSettled([
    create(account, 'RaceOne', 1, 0, 'M', 'mage'),
    create(account, 'RaceTwo', 1, 0, 'M', 'mage'),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'only one concurrent create may run');
  const rejected = results.find((r) => r.status === 'rejected');
  assert.equal(rejected.reason.statusCode, 409);
  assert.ok(rejected.reason.message.startsWith('角色建立中'));
  assert.equal(writes.filter((s) => s.includes('INSERT INTO \`char\`')).length, 1);
  await create(account, 'AfterRace', 1, 0, 'M', 'mage'); // lock released
  checks += 4;
}
for (const prefix of ['一轉志願已鎖定', '無效的一轉職業', '角色已完成一轉']) {
  assert.ok(allowList.includes("'" + prefix), prefix + ' missing from allow-list');
  checks += 1;
}
console.log('CHARACTER_CREATE_CONTRACT_PASS checks=' + checks);
