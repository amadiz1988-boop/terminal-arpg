// Bounded contract test for Web character creation (CI-824, 2026-10-02).
// Runs the real createCharacter source from dashboard.mjs against a stubbed SQL
// layer; no database, Dashboard runtime or network is used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { newCharacterSql } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
import { reservedNameHit, RESERVED_NAME_MESSAGE } from '../ops/ro-stack/reserved-name-guard.mjs';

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
    if (/WHERE account_id=\d+ AND char_num=0 LIMIT 1/.test(statement)) return accountChars;
    if (/WHERE name=/.test(statement)) return nameTaken;
    writes.push(statement);
    return '';
  };
  const factory = new Function(
    'sql', 'escapeSql', 'HttpError', 'randomInt', 'Buffer', 'newCharacterSql', 'reservedNameHit', 'RESERVED_NAME_MESSAGE',
    [characterPatternSource, allowedJobsSource, startPointsSource, block, 'return createCharacter;'].join('\n'),
  );
  return { create: factory(sql, escapeSql, HttpError, randomInt, Buffer, newCharacterSql, reservedNameHit, RESERVED_NAME_MESSAGE), writes };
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
  const values = insert.match(/VALUES \(([^)]+)\);/)[1].split(',');
  const columns = insert.match(/INSERT INTO `char` \(([^)]+)\)/)[1].split(',');
  assert.equal(values[columns.indexOf('zeny')], '8888', 'new Novice starts with 8,888 Zeny');
  assert.equal(values[columns.indexOf('class')], '0', 'new character is a Novice');
  const items = [...writes.join('\n').matchAll(/INSERT INTO inventory \(char_id,nameid,amount,equip,identify\) SELECT char_id,(\d+),(\d+),(\d+),1 FROM `char` WHERE account_id=501 AND char_num=0;/g)]
    .map((row) => row.slice(1).map(Number));
  assert.deepEqual(items, [[1201, 1, 2], [2301, 1, 16], [501, 88, 0], [601, 8, 0], [602, 8, 0]],
    'exact starter kit: equipped Knife and Cotton Shirt, three unequipped consumable stacks');
  assert.equal(writes.join('\n').match(/'renewal_novice_kafra_tickets'/g)?.length, 1,
    'retain the existing marker so startup does not add legacy Kafra tickets');
  assert.equal(values[16], '48', 'status_point must follow rAthena start_status_points');
  assert.deepEqual(values.slice(6, 12), ['1', '1', '1', '1', '1', '1'], 'six stats start at 1');
  // G8L-108: no first-job aspiration is stored; the character starts outside the South Gate.
  assert.ok(!writes.some((s) => s.includes('terminal_target_job')), 'no aspiration stored');
  assert.deepEqual(['last_map', 'last_x', 'last_y', 'save_map', 'save_x', 'save_y']
    .map((column) => values[columns.indexOf(column)]), ["'prt_fild08'", '0', '0', "'g8l_hub'", '19', '16'],
    'Native random South Gate spawn and original Hub save point');
  checks += 8;
}
await rejects(harness().create(account, '鬼島傳說鬼島傳說', 1, 0, 'M', 'mage'), '角色名稱過長'); checks += 1;
await harness().create(account, '鬼島傳說鬼島傳', 1, 0, 'M', 'mage'); checks += 1; // 7 CJK = 21 bytes
await rejects(harness().create(account, 'Server', 1, 0, 'M', 'mage'), '角色名稱為系統保留字'); checks += 1;
// G8L-211 P1: reserved words (GM, test, 測試...) are rejected before any SQL.
for (const name of ['GM', '測試員', 'TestBot']) {
  const { create, writes } = harness();
  await rejects(create(account, name, 1, 0, 'M', 'mage'), '名稱不能使用保留字');
  assert.equal(writes.length, 0, name + ' reaches no SQL write');
  checks += 2;
}
await harness().create(account, 'Sigma', 1, 0, 'M', 'mage'); checks += 1;
await rejects(harness().create(account, 'ab cd', 1, 0, 'M', 'mage'), '角色名稱需為'); checks += 1;
await harness().create(account, 'NoJob', 1, 0, 'M'); checks += 1; // no aspiration required (G8L-108)
for (const [h, existingAccount] of [
  [harness({ accountChars: '77' }), account],
  [harness(), { ...account, characterId: 9 }],
]) {
  await rejects(h.create(existingAccount, 'Second', 1, 0, 'M', 'mage'), '此帳號已有角色');
  assert.equal(h.writes.length, 0, 'existing characters receive no Zeny, items or grant writes');
  checks += 2;
}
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


// ---- VOLUNTARY_RELEASE (刪除角色) ----
const releaseStart = source.indexOf('const releasedCharNumBase = 64;');
const releaseEnd = source.indexOf('// rAthena Renewal creation semantics');
assert.ok(releaseStart > 0 && releaseEnd > releaseStart, 'releaseCharacter source block not found');
const releaseBlock = source.slice(releaseStart, releaseEnd);
const { scryptSync, randomBytes, timingSafeEqual } = await import('node:crypto');
const salt = randomBytes(16).toString('hex');
const goodHash = scryptSync('Correct#1', Buffer.from(salt, 'hex'), 64).toString('hex');
function releaseHarness({
  passwordRow = 'internal\t' + salt + '\t' + goodHash,
  charRow = '700\tFreeSoul\t6\t42\t0',
  nextSlot = '64',
  verifyRow = null,
  controller = { available: true, controller: 'SERVER_AGENT' },
  agentMode = 'PERSISTENT_IDLE',
  stopStatus = 'CONFIRMED',
  idleAfterStop = true,
  delayMs = 0,
  releaseUsed = false,
  reauth = '',
  linkedProviders = '2',
} = {}) {
  const writes = [], commands = [];
  let mode = agentMode, lastSlot = null;
  const sql = async (statement) => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (statement.startsWith('SELECT provider FROM web_account_reauth')) return reauth;
    if (statement.startsWith('SELECT COUNT(DISTINCT provider) FROM account_external_identity')) return linkedProviders;
    if (statement.startsWith('SELECT 1 FROM web_character_releases')) return (typeof releaseUsed === 'function' ? releaseUsed() : releaseUsed) ? '1' : '';
    if (statement.includes('FROM login l LEFT JOIN web_accounts')) return passwordRow;
    if (statement.startsWith('SELECT char_id,name,class,base_level,char_num')) return charRow;
    if (statement.includes('COALESCE(MAX(char_num)')) return nextSlot;
    if (statement.includes('LEFT JOIN web_character_releases')) return verifyRow ?? (lastSlot + '\t700');
    writes.push(statement);
    const moved = statement.match(/SET char_num=(\d+)/);
    if (moved) lastSlot = moved[1];
    return '';
  };
  const factory = new Function(
    'sql', 'escapeSql', 'HttpError', 'Buffer', 'timingSafeEqual', 'webPasswordDigest',
    'readCharacterControllerStatus', 'SERVER_AGENT_OWNER', 'readAgentStateRow',
    'queueOwnershipCommand', 'waitForResetCommand', 'hasPasswordCredential',
    releaseBlock + '\nreturn releaseCharacter;',
  );
  const release = factory(
    sql, escapeSql, HttpError, Buffer, timingSafeEqual,
    async (password, saltHex) => scryptSync(password, Buffer.from(saltHex, 'hex'), 64),
    async () => controller, 'SERVER_AGENT',
    async () => ({ agentMode: mode, revision: 9 }),
    async (_account, _charId, command) => { commands.push(command); return { commandId: 'stop-1' }; },
    async () => { if (stopStatus === 'CONFIRMED' && idleAfterStop) mode = 'PERSISTENT_IDLE'; return { status: stopStatus }; },
    () => false,
  );
  return { release, writes, commands };
}
const owner = { accountId: 501, characterId: 700 };
const releaseRejects = async (promise, prefix, statusCode) => {
  await assert.rejects(promise, (error) => {
    assert.ok(error.message.startsWith(prefix), error.message + ' !startsWith ' + prefix);
    if (statusCode) assert.equal(error.statusCode, statusCode);
    assert.ok(allowList.includes("'" + prefix), prefix + ' is not in the public error allow-list');
    return true;
  });
};
{
  const { release, writes, commands } = releaseHarness();
  const result = await release(owner, 'Correct#1');
  assert.deepEqual(result, { characterName: 'FreeSoul', ownership: 'FREE_AGENT', releaseKind: 'VOLUNTARY_RELEASE' });
  const tx = writes.find((statement) => statement.startsWith('START TRANSACTION;'));
  assert.ok(tx && tx.trim().endsWith('COMMIT;'), 'release must be one transaction');
  assert.match(tx, /'VOLUNTARY_RELEASE','FREE_AGENT','FreeSoul',6,42,0,64,/);
  assert.match(tx, /SET char_num=64 WHERE char_id=700 AND account_id=501 AND char_num=0/);
  assert.match(tx, /UPDATE web_automation SET desired_running=0/);
  const deletes = tx.split('\n').filter((line) => /DELETE/i.test(line));
  assert.deepEqual(deletes, ['DELETE FROM web_account_reauth WHERE account_id=501;'], 'release may only consume the one-time reauth, never character data');
  assert.match(tx, /WHERE NOT EXISTS \(SELECT 1 FROM web_character_releases WHERE account_id=501 OR char_id=700\)/);
  assert.match(tx, /AND EXISTS \(SELECT 1 FROM web_character_releases WHERE char_id=700 AND account_id=501 AND released_char_num=64\)/);
  checks += 2;
  assert.equal(commands.length, 0, 'idle character needs no stop');
  checks += 5;
}
await releaseRejects(releaseHarness().release({ ...owner, supportSessionId: 's1' }, 'Correct#1'), '支援模式不可刪除角色', 403); checks += 1;
await releaseRejects(releaseHarness().release({ accountId: 501, characterId: null }, 'Correct#1'), '尚未建立角色', 409); checks += 1;
{
  const h = releaseHarness();
  for (let i = 0; i < 5; i += 1) await releaseRejects(h.release(owner, 'wrong'), '密碼錯誤', 403);
  await releaseRejects(h.release(owner, 'Correct#1'), '刪除嘗試過多', 429);
  assert.equal(h.writes.length, 0, 'failed passwords must not write');
  checks += 3;
}
{
  const { release } = releaseHarness({ passwordRow: 'Legacy#2\tNULL\tNULL' });
  assert.equal((await release(owner, 'Legacy#2')).ownership, 'FREE_AGENT');
  checks += 1;
}
{
  const { release, writes, commands } = releaseHarness({ agentMode: 'AUTO_FARM' });
  await release(owner, 'Correct#1');
  assert.deepEqual(commands, [{ action: 'stop_farm', expectedRevision: 9 }]);
  assert.ok(writes.some((statement) => statement.startsWith('START TRANSACTION;')));
  checks += 2;
}
{
  const { release, writes } = releaseHarness({ agentMode: 'AUTO_FARM', stopStatus: 'REJECTED' });
  await releaseRejects(release(owner, 'Correct#1'), '角色目前無法停止', 409);
  assert.equal(writes.length, 0, 'failed stop must not release');
  checks += 2;
}
{
  const { release, writes, commands } = releaseHarness({ controller: { available: false } , agentMode: 'AUTO_FARM' });
  await release(owner, 'Correct#1');
  assert.equal(commands.length, 0, 'inactive agent is not stopped');
  assert.equal(writes.length, 1);
  checks += 2;
}
await releaseRejects(releaseHarness({ charRow: '700\tFreeSoul\t6\t42\t64' }).release(owner, 'Correct#1'), '找不到角色', 409); checks += 1;
await releaseRejects(releaseHarness({ charRow: '' }).release(owner, 'Correct#1'), '找不到角色', 409); checks += 1;
{
  const { release, writes } = releaseHarness({ nextSlot: '128' });
  await releaseRejects(release(owner, 'Correct#1'), '角色欄位已滿', 409);
  assert.equal(writes.length, 0);
  checks += 2;
}
await releaseRejects(releaseHarness({ verifyRow: '0\t0' }).release(owner, 'Correct#1'), '角色刪除未完成', 500); checks += 1;
{
  const { release, writes } = releaseHarness({ delayMs: 30 });
  const results = await Promise.allSettled([release(owner, 'Correct#1'), release(owner, 'Correct#1')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.find((r) => r.status === 'rejected').reason.message.startsWith('角色刪除處理中'));
  assert.equal(writes.filter((statement) => statement.startsWith('START TRANSACTION;')).length, 1);
  checks += 3;
}
{
  let passwordChecked = false;
  const h = releaseHarness({ releaseUsed: true, passwordRow: 'x\tNULL\tNULL' });
  await releaseRejects(h.release(owner, 'wrong'), '每個帳號只能刪除角色一次', 409);
  assert.equal(h.writes.length, 0);
  await releaseRejects(h.release(owner, 'wrong'), '每個帳號只能刪除角色一次', 409); // never reaches the password limiter
  void passwordChecked;
  checks += 2;
}
{
  let calls = 0;
  const h = releaseHarness({ verifyRow: '0\t0', releaseUsed: () => (calls += 1) > 1 });
  await releaseRejects(h.release(owner, 'Correct#1'), '每個帳號只能刪除角色一次', 409);
  checks += 1;
}
{
  const { release, writes } = releaseHarness({ reauth: 'google' });
  assert.equal((await release(owner, '')).ownership, 'FREE_AGENT');
  assert.ok(writes.some((statement) => statement.includes('DELETE FROM web_account_reauth WHERE account_id=501;')));
  checks += 2;
}
{
  const { release, writes } = releaseHarness({ reauth: '' });
  await releaseRejects(release(owner, ''), '請重新驗證身分', 403);
  assert.equal(writes.length, 0);
  checks += 2;
}
for (const linkedProviders of ['0', '1']) {
  const { release, writes } = releaseHarness({ linkedProviders });
  await releaseRejects(release(owner, 'Correct#1'), '刪除角色需要同時綁定', 403);
  assert.equal(writes.length, 0, 'unlinked accounts must not release');
  checks += 2;
}
assert.match(source, /UNIQUE KEY account_once \(account_id\)/);
assert.match(source, /characterRelease: \{ used: await accountCharacterReleaseUsed\(account\.accountId\) \}/);
checks += 2;
assert.ok(source.includes("url.pathname === '/api/characters/release' && request.method === 'POST'"), 'release route missing');
assert.match(source, /CREATE TABLE IF NOT EXISTS web_character_releases/);
checks += 2;
console.log('CHARACTER_CREATE_CONTRACT_PASS checks=' + checks);
