// G8L-211 P-STAT-0 (P-STAT ADDENDUM v4.2 A18): N-STAT admits a stat point by the stat domain key and leaves
// revision unchanged, so the dashboard reader trusts the CONFIRMED receipt in result_json instead of the revision.
// New Native (receipt) and old Native (no receipt, revision+1) are both simulated by the fake DB below.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import * as statQueue from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const { createServerAgentStatQueue, parseStatPointReceipt } = statQueue;

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const keys = ['str', 'agi', 'vit', 'int', 'dex', 'luk'];
function between(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

// G8L-211 P-STAT-0: fake DB behind the real dashboard reader. native 'domain' mirrors N-STAT (#81): the admission
// leaves revision as it was and CONFIRMED writes result_json {stat,value,points,applied}. native 'revision' mirrors the
// old Native: revision+1 and no result_json. Both write confirmed_at, and the live export writes updated_at, from the
// same CURRENT_TIMESTAMP(3) clock (db.now, ms). The export lags the command until exportLive() runs. The WHERE
// conditions are applied only when the query has them, like the real tables.
function statDb(native) {
  const char = { str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, status_point: 100 };
  const db = { native, revision: 1, char, now: 1700000000000, commands: new Map(), queries: [] };
  db.live = { ...char, revision: 1, updated_at: db.now };
  db.allocate = (stat, commandId = randomUUID(), { sameMs = false } = {}) => {
    char[stat]++; char.status_point -= 2;
    if (native === 'revision') db.revision++;
    db.commands.set(commandId, { charId: 7, accountId: 1, action: 'allocate_stat_point', status: 'CONFIRMED',
      confirmedAt: sameMs ? db.now : ++db.now,
      resultJson: native === 'domain' ? JSON.stringify({ stat, value: char[stat], points: char.status_point, applied: 1 }) : null });
    return { commandId, status: 'CONFIRMED', resultingRevision: db.revision, reasonCode: null };
  };
  db.resetStats = () => { // reset_character_stat CONFIRMED; Native exports it later
    for (const key of keys) { char.status_point += 2 * (char[key] - 1); char[key] = 1; }
    db.commands.set(randomUUID(), { charId: 7, accountId: 1, action: 'reset_character_stat', status: 'CONFIRMED',
      confirmedAt: ++db.now, resultJson: null });
  };
  db.exportLive = ({ sameMs = false } = {}) => {
    db.live = { ...char, revision: db.revision, updated_at: sameMs ? db.now : ++db.now };
  };
  db.sql = async query => {
    db.queries.push(query);
    const where = query.slice(query.indexOf(' WHERE '));
    const number = name => Number(where.match(new RegExp(`\\b${name}=(\\d+)`))?.[1]);
    if (number('char_id') !== 7 || number('account_id') !== 1) return '';
    const id = where.match(/c\.command_id='([^']*)'/)?.[1];
    const command = id === undefined ? null : db.commands.get(id);
    if (id !== undefined && !command) return '';
    const action = where.match(/c\.action='([a-z_]+)'/)?.[1], status = where.match(/c\.command_status='([A-Z]+)'/)?.[1];
    if (command && ((action && command.action !== action) || (status && command.status !== status))) return '';
    if (/l\.updated_at>c\.confirmed_at/.test(where) && !(db.live.updated_at > command?.confirmedAt)) return '';
    if (/l\.updated_at>=c\.confirmed_at/.test(where) && !(db.live.updated_at >= command?.confirmedAt)) return '';
    const cap = Number(query.match(/OCTET_LENGTH\(c\.result_json\)<=(\d+)/)?.[1] ?? Infinity);
    const select = query.slice(7, query.indexOf(' FROM '));
    return [...select.matchAll(/l\.revision|l\.(?:str|agi|vit|dex|luk|status_point)\b|l\.`int`|l\.updated_at|HEX\(/g)].map(([token]) => {
      if (token === 'HEX(') {
        const raw = command?.resultJson ?? null;
        return raw === null || Buffer.byteLength(raw) > cap ? '' : Buffer.from(raw).toString('hex').toUpperCase();
      }
      return String(db.live[token.slice(2).replaceAll('`', '')]);
    }).join('\t');
  };
  return db;
}
function dashboardReader(db) {
  // P-ASYNC-1: the factory call sits behind the exact legacy-edge permit (transparent outside an HTTP scope), so cut from the statement start.
  const config = between(dashboard, 'const queueServerAgentStatPoint = ', '\n// SERVER_AGENT skill');
  return runInNewContext(`${between(dashboard, 'function escapeSql(', '\nasync function executeSql(')}
${between(dashboard, 'function decodeHexText(', '\nfunction splitNativeDialogMenu(')}
${config}\nqueueServerAgentStatPoint`, {
    createServerAgentStatQueue: deps => deps.readConfirmedStatState, parseStatPointReceipt, Buffer, withLegacyHandlerNativeWaitPermit,
    HttpError, baseStats: new Set(keys), commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    withStatCommandLock() {}, getOwnershipCommand() {}, readOwnershipCommand() {}, readAgentStateRow() {}, // W2-A renames the reader
    queueOwnershipCommand() {}, waitForResetCommand() {},
    sql: db.sql, statDomainState: (_id, value) => value,
  });
}
const owner = { accountId: 1 };

test('P-STAT-0 new Native: the receipt, not the unchanged revision, decides whether the export covers the command', async () => {
  const db = statDb('domain'), reader = dashboardReader(db);
  const command = db.allocate('str');
  assert.equal(command.resultingRevision, 1, 'N-STAT leaves revision unchanged');
  assert.equal(await reader(owner, 7, command, 'str'), null, 'export still has STR 1 < receipt value 2: no pre-allocation value');
  db.exportLive();
  const state = await reader(owner, 7, command, 'str');
  assert.equal(state.str, 2);
  assert.equal(state.statusPoint, 98);
  const later = db.allocate('str');
  db.exportLive();
  assert.equal((await reader(owner, 7, command, 'str')).str, 3, 'a newer export at or above the receipt value is current');
  assert.equal((await reader(owner, 7, later, 'str')).str, 3);
});

test('P-STAT-0 a stat reset not yet exported: the older, higher export never passes as this point', async () => {
  const db = statDb('domain'), reader = dashboardReader(db);
  for (let i = 0; i < 4; i++) db.allocate('str');
  db.exportLive();
  assert.equal(db.live.str, 5);
  db.resetStats();
  const command = db.allocate('str');
  assert.equal(JSON.parse(db.commands.get(command.commandId).resultJson).value, 2);
  assert.equal(await reader(owner, 7, command, 'str'), null, 'export STR 5 predates the reset and this point');
  db.exportLive();
  const state = await reader(owner, 7, command, 'str');
  assert.equal(state.str, 2);
  assert.equal(state.statusPoint, 98);
});

test('P-STAT-0 an export in the same millisecond as the confirm is not proof that it follows it', async () => {
  const db = statDb('domain'), reader = dashboardReader(db);
  const command = db.allocate('str');
  db.exportLive({ sameMs: true });
  assert.equal(await reader(owner, 7, command, 'str'), null);
  db.exportLive();
  assert.equal((await reader(owner, 7, command, 'str')).str, 2);
});

test('P-STAT-0 only a CONFIRMED allocate_stat_point row is read as this receipt', async () => {
  const db = statDb('domain'), reader = dashboardReader(db);
  const command = db.allocate('str');
  db.exportLive();
  const row = db.commands.get(command.commandId);
  for (const change of [{ status: 'ACCEPTED' }, { status: 'REJECTED' }, { action: 'allocate_skill_point' }, { action: 'reset_character_stat' }]) {
    Object.assign(row, { status: 'CONFIRMED', action: 'allocate_stat_point' }, change);
    assert.equal(await reader(owner, 7, command, 'str'), null, JSON.stringify(change));
  }
  Object.assign(row, { status: 'CONFIRMED', action: 'allocate_stat_point' });
  assert.equal((await reader(owner, 7, command, 'str')).str, 2);
});

test('P-STAT-0 old Native: no receipt means no snapshot, even when the export already covers the revision', async () => {
  const db = statDb('revision'), reader = dashboardReader(db);
  const command = db.allocate('str');
  assert.equal(command.resultingRevision, 2);
  assert.equal(await reader(owner, 7, command, 'str'), null);
  db.exportLive();
  assert.equal(await reader(owner, 7, command, 'str'), null, 'old Native: the SSE push updates the cell');
});

test('P-STAT-0 a receipt for another stat, a malformed or an oversized receipt is no receipt', async () => {
  const db = statDb('domain'), reader = dashboardReader(db);
  const command = db.allocate('str');
  db.exportLive();
  const good = { stat: 'str', value: 2, points: 98, applied: 1 };
  for (const receipt of [{ ...good, stat: 'agi' }, { ...good, stat: 'STR' }, { ...good, value: '2' }, { ...good, value: -1 },
    { ...good, value: 1.5 }, { ...good, points: -2 }, { ...good, applied: null }, { stat: 'str', value: 2, applied: 1 },
    [good], 'str', null, { ...good, pad: 'x'.repeat(300) }]) {
    db.commands.get(command.commandId).resultJson = JSON.stringify(receipt);
    assert.equal(await reader(owner, 7, command, 'str'), null, JSON.stringify(receipt).slice(0, 60));
  }
  for (const raw of ['{not json', '']) {
    db.commands.get(command.commandId).resultJson = raw;
    assert.equal(await reader(owner, 7, command, 'str'), null, raw);
  }
  db.commands.get(command.commandId).resultJson = JSON.stringify(good);
  assert.equal((await reader(owner, 7, command, 'str')).str, 2);
  assert.equal(await reader(owner, 7, command, 'agi'), null, 'the receipt names the stat of this command');
});

test('P-STAT-0 one PK read per CONFIRMED command, scoped by command, character and account', async () => {
  const db = statDb('domain'), reader = dashboardReader(db);
  const command = db.allocate('str');
  db.exportLive();
  db.queries.length = 0;
  assert.equal((await reader(owner, 7, command, 'str')).str, 2);
  assert.equal(db.queries.length, 1, 'receipt and live export in the same statement');
  const [query] = db.queries;
  assert.match(query, new RegExp(`c\\.command_id='${command.commandId}'`));
  assert.match(query, /c\.char_id=7\b/);
  assert.match(query, /s\.account_id=1\b/);
  assert.match(query, /OCTET_LENGTH\(c\.result_json\)<=256/);
  assert.match(query, /l\.updated_at>c\.confirmed_at/, 'the export must be written after this confirm');
  assert.equal(await reader({ accountId: 2 }, 7, command, 'str'), null, 'another account never sees the receipt');
  db.queries.length = 0;
  for (const commandId of ["x' OR '1'='1", '', undefined])
    assert.equal(await reader(owner, 7, { ...command, commandId }, 'str'), null);
  assert.equal(db.queries.length, 0, 'an invalid command id reads nothing');
});

test('P-STAT-0 ten clicks against a lagging export never return a pre-allocation value (new and old Native)', async () => {
  for (const native of ['domain', 'revision']) {
    const db = statDb(native);
    let clicks = 0, stale = 0, enriched = 0;
    const queue = createServerAgentStatQueue({
      HttpError, baseStats: new Set(keys), commandIdPattern: /^[a-f0-9-]{36}$/,
      withStatCommandLock: (_id, fn) => fn(),
      getOwnershipCommand: async () => { throw new HttpError(404, 'not found'); },
      sql: async () => '', readAgentStateRow: async () => ({ revision: db.revision }),
      queueOwnershipCommand: async (_account, _charId, body) => ({ commandId: body.commandId }),
      waitForResetCommand: async (_account, _charId, commandId) => {
        const command = db.allocate('str', commandId);
        if (++clicks % 2 === 0) db.exportLive(); // the export catches up every other click
        return command;
      },
      readConfirmedStatState: dashboardReader(db),
    });
    for (let i = 0; i < 10; i++) {
      const result = await queue({ characterId: 7, accountId: 1 }, 'str');
      assert.equal(result.accepted, true);
      if (result.statState) { enriched++; if (result.newValue < db.char.str) stale++; }
    }
    assert.equal(db.char.str, 11);
    assert.equal(stale, 0, `${native}: no response carries a value below its own receipt`);
    assert.equal(enriched, native === 'domain' ? 5 : 0, native);
    assert.equal(db.revision, native === 'domain' ? 1 : 11);
  }
});

test('P-STAT-0 receipt parser is strict and bounded', () => {
  const good = { stat: 'dex', value: 13, points: 0, applied: 3 };
  assert.deepEqual(parseStatPointReceipt(JSON.stringify(good), 'dex', new Set(keys)), good);
  assert.equal(parseStatPointReceipt(JSON.stringify(good), 'luk', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(JSON.stringify({ ...good, stat: 'hp' }), 'hp', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(JSON.stringify({ ...good, value: Number.MAX_SAFE_INTEGER + 1 }), 'dex', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(JSON.stringify({ ...good, pad: 'x'.repeat(300) }), 'dex', new Set(keys)), null);
  assert.equal(parseStatPointReceipt(undefined, 'dex', new Set(keys)), null);
});
