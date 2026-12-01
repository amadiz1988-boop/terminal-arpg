// G8L-211 TT-W fix1 (plan audit Top10 #1, control ruling 1): every legacy REASON has its own deadline = the due date of the pack
// that removes that reason; a row's `until` = the LATEST of its own pack and its reasons' packs. A deadline earlier than the pack
// that can clear the reason is a deadlock (the date arrives, the row is red, nobody can fix it), so the checker refuses it.
// Prefixes: ROW_UNTIL_BEFORE_OWNER: ROW_UNTIL_AFTER_OWNERS: ROW_OWNER_UNKNOWN: ROW_REASONOWNER_STRAY: ROW_WHY_MISSING: LEGACY_EXPIRED:
// The date simulation at the bottom runs the real table tests with the system date set to 10/31, 11/4 and 11/15 (G211_TT_TODAY).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMAND_TABLE, PACKAGE_DUE, REASON_OWNER, LEGACY_REASONS } from '../ops/ro-stack/command-table.mjs';
import { FIELD_GROUPS, CODE_GROUPS, PENDING, NOT_COMMAND_ROUTES } from './g211-tt/registers.mjs';
import { requiredUntil, checkRowDeadline, checkGroupDeadline, expiredOn } from './lib/g211-tt/deadlines.mjs';
import { checkNotCommandRegister } from './lib/g211-tt/route-scan.mjs';

const rules = { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER };
const legacyRows = COMMAND_TABLE.filter(row => row.status === 'legacy');
const root = fileURLToPath(new URL('../', import.meta.url));

test('rules: every legacy reason has a default owner pack (waits-native follows the row), every pack has one due date', () => {
  for (const reason of LEGACY_REASONS) assert.ok(reason === 'waits-native' || REASON_OWNER[reason], `reason ${reason} has no owner pack`);
  for (const [pack, entry] of Object.entries(PACKAGE_DUE)) assert.match(entry.due, /^20(26|27)-\d\d-\d\d$/, pack);
  for (const owner of Object.values(REASON_OWNER)) assert.ok(PACKAGE_DUE[owner], `${owner} has no PACKAGE_DUE`);
  // MASTER-PLAN 5.2 (B) dates the audit used
  assert.deepEqual(Object.fromEntries(['W-ADMIT', 'N-RESULT', 'W-GATE', 'W-RESULT-a', 'N-PREFIX'].map(pack => [pack, PACKAGE_DUE[pack]?.due])),
    { 'W-ADMIT': '2026-10-30', 'N-RESULT': '2026-11-02', 'W-GATE': '2027-01-31', 'W-RESULT-a': '2026-11-10', 'N-PREFIX': '2026-11-12' });
});

test('table: every legacy row `until` is exactly the latest due date of its own pack and of the pack of each of its reasons', () => {
  const failures = legacyRows.flatMap(row => checkRowDeadline(row, rules));
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('11/28 control lean: the three W-HUNT audit rows follow the extension to 2027-01-31', () => {
  assert.deepEqual(PACKAGE_DUE['W-HUNT'], { due: '2027-01-31', extendedBy: '11/28 中控 lean' });
  for (const id of ['hunt.target', 'travel.town', 'farm.start'])
    assert.equal(COMMAND_TABLE.find(row => row.id === id).until, '2027-01-31', id);
});

test('11/28 control lean: W-GATE is extended to 2027-01-31; the voice queues debt follows that day and expires on 2027-02-01, not 11/07', () => {
  assert.deepEqual(PACKAGE_DUE['W-GATE'], { due: '2027-01-31', extendedBy: '11/28 中控 lean' });
  const voice = NOT_COMMAND_ROUTES.find(entry => entry.key === 'POST /api/social/voice');
  assert.equal(voice.owner, 'W-GATE');
  assert.equal(voice.until, '2027-01-31');
  const voiceExpiry = day => checkNotCommandRegister(NOT_COMMAND_ROUTES, { packageDue: PACKAGE_DUE, today: day })
    .filter(line => line.startsWith('LEGACY_EXPIRED:queues:/api/social/voice'));
  assert.deepEqual(voiceExpiry('2026-11-07'), []);
  assert.deepEqual(voiceExpiry('2027-01-31'), []);
  assert.deepEqual(voiceExpiry('2027-02-01'), ['LEGACY_EXPIRED:queues:/api/social/voice until=2027-01-31 today=2027-02-01']);
});

test('11/28 control lean: W6-B is extended to 2027-01-31; notify-fields follows that day and is not due on 11/14', () => {
  assert.deepEqual(PACKAGE_DUE['W6-B'], { due: '2027-01-31', extendedBy: '11/28 中控 lean' });
  const fields = FIELD_GROUPS.find(group => group.scope === 'notify-fields');
  assert.equal(fields.owner, 'W6-B');
  assert.equal(fields.until, '2027-01-31');
  assert.equal(fields.extendedBy, '11/28 中控 lean');
  assert.deepEqual(fields.legacy, ['app-not-applying-state-apply']);
  assert.deepEqual(checkGroupDeadline(fields, rules), []);
  assert.equal(fields.until < '2026-11-14', false);
  assert.equal(fields.until < '2027-01-31', false);
  assert.equal(fields.until < '2027-02-01', true);
});

test('RETIRE rows carry reasonOwner RETIRE for every reason (the route is deleted, the reasons go with it) and say why', () => {
  const retire = COMMAND_TABLE.filter(row => row.owner === 'RETIRE');
  // fix3 F6: no floor on the number of RETIRE rows - each one that is retired for real leaves the table, and the rest are still checked
  for (const row of retire) {
    assert.equal(requiredUntil(row, rules).until, PACKAGE_DUE.RETIRE.due, row.id);
    assert.ok(String(row.why ?? '').length > 10, `${row.id} overrides reason owners but gives no why`);
  }
});

const ROW = { id: 'sample.use', owner: 'J1', status: 'legacy', legacy: ['not-gated', 'no-native-result'], until: '2027-01-31', reasonOwner: {} };
test('ROW_UNTIL_BEFORE_OWNER: a deadline earlier than the pack that removes a reason is refused (names the pack and the reason)', () => {
  assert.deepEqual(checkRowDeadline(ROW, rules), []);
  const early = checkRowDeadline({ ...ROW, owner: 'W2-F', until: '2026-10-30' }, rules);
  assert.ok(early.some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:sample.use') && line.includes('W-GATE') && line.includes('not-gated')), early.join('|'));
  const one = checkRowDeadline({ ...ROW, until: '2026-11-05', legacy: ['not-gated'] }, rules);
  assert.ok(one.some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:')) || one.some(line => line.startsWith('ROW_UNTIL_AFTER_OWNERS:')));
  const stop = checkRowDeadline({ ...ROW, legacy: ['stop-first-in-web'], until: '2026-11-10' }, rules);
  assert.ok(stop.some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:') && line.includes('N-PREFIX')), stop.join('|'));
});
test('ROW_UNTIL_AFTER_OWNERS: a deadline later than the last owner pack is slack the ratchet could never take back', () => {
  const late = checkRowDeadline({ ...ROW, until: '2027-02-28' }, rules);
  assert.ok(late.some(line => line.startsWith('ROW_UNTIL_AFTER_OWNERS:sample.use')), late.join('|'));
});
test('reasonOwner override: needs a why, only for reasons the row carries, only to a pack with a due date', () => {
  const retire = { ...ROW, owner: 'RETIRE', until: '2026-11-03', reasonOwner: { 'not-gated': 'RETIRE', 'no-native-result': 'RETIRE' }, why: 'route deleted (Q6)' };
  assert.deepEqual(checkRowDeadline(retire, rules), []);
  assert.ok(checkRowDeadline({ ...retire, why: undefined }, rules).some(line => line.startsWith('ROW_WHY_MISSING:sample.use')));
  assert.ok(checkRowDeadline({ ...retire, reasonOwner: { ...retire.reasonOwner, 'reads-world': 'RETIRE' } }, rules).some(line => line.startsWith('ROW_REASONOWNER_STRAY:sample.use')));
  assert.ok(checkRowDeadline({ ...retire, reasonOwner: { 'not-gated': 'NOBODY', 'no-native-result': 'RETIRE' } }, rules).some(line => line.startsWith('ROW_OWNER_UNKNOWN:sample.use')));
  assert.ok(checkRowDeadline({ ...ROW, owner: 'NOBODY' }, rules).some(line => line.startsWith('ROW_OWNER_UNKNOWN:sample.use')));
});
test('wired rows have no deadline to check', () => {
  assert.deepEqual(checkRowDeadline({ ...ROW, status: 'wired', legacy: undefined, until: undefined }, rules), []);
});

test('registers: a field/code group or pending file may not end before the pack that owns it', () => {
  // fix3 F5: no "at least one debt" assertion - paying the last debt (a row now) is the intended end state; the route comparison (test-g211-tt-routes) finds a debt nobody registered
  const queued = NOT_COMMAND_ROUTES.filter(entry => entry.queues === true);
  for (const group of [...FIELD_GROUPS, ...CODE_GROUPS, ...PENDING, ...queued]) assert.deepEqual(checkGroupDeadline(group, rules), [], group.scope ?? group.file ?? group.key);
  assert.ok(checkGroupDeadline({ key: 'POST /api/x', owner: 'W-GATE', until: '2026-11-05' }, rules).some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:POST /api/x')));
  assert.ok(checkGroupDeadline({ scope: 'x', owner: 'W-GATE', until: '2026-11-05' }, rules).some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:')));
  assert.ok(checkGroupDeadline({ scope: 'x', owner: 'NOBODY', until: '2026-11-05' }, rules).some(line => line.startsWith('ROW_OWNER_UNKNOWN:')));
});

// ---- simulation ----
const DAYS = [];
for (let day = new Date('2026-10-20T00:00:00Z'); day <= new Date('2027-02-05T00:00:00Z'); day = new Date(day.getTime() + 86400000)) DAYS.push(day.toISOString().slice(0, 10));
test('simulation: on every day from 10/20 to 2027-02-05 a row is expired only AFTER every pack that can remove its reasons is due (never by the rule itself)', () => {
  for (const day of DAYS) {
    for (const row of expiredOn(day, COMMAND_TABLE, rules)) {
      for (const [pack, reason] of row.packs) assert.ok(PACKAGE_DUE[pack].due < day, `${day}: ${row.id} expired but ${pack} (${reason}) is not due until ${PACKAGE_DUE[pack].due}`);
    }
  }
});
const ids = (day) => expiredOn(day, COMMAND_TABLE, rules).map(row => row.id);
const RETIRE_IDS = COMMAND_TABLE.filter(row => row.owner === 'RETIRE').map(row => row.id);
const SIX = ['hunt.target', 'travel.town', 'farm.start'];
test('simulation: 10/31 expires no command row; through 11/07 only RETIRE rows expire; hunt rows expire on 2027-02-01, not 2027-01-31', () => {
  assert.deepEqual(ids('2026-10-31'), []);
  assert.deepEqual(ids('2026-11-04').sort(), [...RETIRE_IDS].sort());
  assert.deepEqual(ids('2026-11-06').sort(), [...RETIRE_IDS].sort());
  assert.deepEqual(ids('2026-11-07').sort(), [...RETIRE_IDS].sort());
  assert.deepEqual(ids('2027-01-31').filter(id => SIX.includes(id)), []);
  assert.deepEqual(ids('2027-02-01').filter(id => SIX.includes(id)).sort(), [...SIX].sort());
});

// ---- the real table tests with the system date set (G211_TT_TODAY) ----
// a nested `node --test` must not inherit NODE_TEST_CONTEXT (it would print machine output and report nothing)
const childEnv = today => Object.fromEntries([...Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'), ['G211_TT_TODAY', today]]);
const runTables = today => spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000',
  'scripts/test-g211-tt-table.mjs', 'scripts/test-g211-tt-routes.mjs', 'scripts/test-g211-tt-ratchet.mjs'], { cwd: root, env: childEnv(today), encoding: 'utf8', timeout: 240000, maxBuffer: 64 * 1024 * 1024 });
// "LEGACY_EXPIRED:<label> until=<date>": a command row (label = id), or a register group (fields:/codes:/pending:)
const expiriesOf = out => [...new Map([...out.matchAll(/LEGACY_EXPIRED:(\S+) until=(\d{4}-\d\d-\d\d)/g)].map(match => [match[1].replaceAll('\\', ''), match[2]])).entries()]; // the TAP reporter doubles a backslash in a regex route key: compare without them
const otherRed = out => [...new Set([...out.matchAll(/\b(ROW_[A-Z_]+|RATCHET_[A-Z_]+|STALE_LEGACY|A\d[A-Z]?_[A-Z_]+|PIN_[A-Z_]+|C\d_[A-Z_]+|B\d_[A-Z_]+):/g)].map(match => match[1]))];
const groupOwner = new Map([...FIELD_GROUPS.map(group => [`fields:${group.scope}`, group.owner]), ...CODE_GROUPS.map(group => [`codes:${group.scope}`, group.owner]),
  ...PENDING.map(entry => [`pending:${entry.file}`, entry.owner]), ...NOT_COMMAND_ROUTES.filter(entry => entry.queues === true).map(entry => [`queues:${entry.key.split(' ')[1]}`.replaceAll('\\', ''), entry.owner])]);
test('simulation with the real table tests: system date 10/31, 11/04 and 11/15 - only expiries, only of things whose packs are all past due', () => {
  const report = [];
  for (const today of ['2026-10-31', '2026-11-04', '2026-11-15']) {
    const run = runTables(today);
    const out = `${run.stdout}\n${run.stderr}`;
    assert.deepEqual(otherRed(out), [], `${today}: something other than an expiry is red`);
    const expiries = expiriesOf(out);
    const rows = expiries.filter(([label]) => COMMAND_TABLE.some(row => row.id === label)).map(([label]) => label);
    assert.deepEqual(rows.sort(), ids(today).sort(), `${today}: the red command rows are exactly the rows past their deadline`);
    const groups = expiries.filter(([label]) => !COMMAND_TABLE.some(row => row.id === label));
    for (const [label] of groups) {
      assert.ok(groupOwner.has(label), `${today}: unknown expiry ${label}`);
      assert.ok(PACKAGE_DUE[groupOwner.get(label)].due < today, `${today}: ${label} is red while ${groupOwner.get(label)} is not due until ${PACKAGE_DUE[groupOwner.get(label)].due}`);
    }
    report.push(`${today} exit=${run.status} red command rows ${rows.length}${rows.length ? ` (${rows.join(', ')})` : ''}; register groups ${groups.length}${groups.length ? ` (${groups.map(([label]) => label).join(', ')})` : ''}`);
  }
  console.log(`DATE SIMULATION\n${report.join('\n')}`);
  assert.equal(report[0].includes('red command rows 0'), true, '10/31: no command row is red');
});
