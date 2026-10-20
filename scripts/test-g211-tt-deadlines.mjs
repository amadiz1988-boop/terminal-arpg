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
import { FIELD_GROUPS, CODE_GROUPS, PENDING } from './g211-tt/registers.mjs';
import { requiredUntil, checkRowDeadline, checkGroupDeadline, expiredOn } from './lib/g211-tt/deadlines.mjs';

const rules = { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER };
const legacyRows = COMMAND_TABLE.filter(row => row.status === 'legacy');
const root = fileURLToPath(new URL('../', import.meta.url));

test('rules: every legacy reason has a default owner pack (waits-native follows the row), every pack has one due date', () => {
  for (const reason of LEGACY_REASONS) assert.ok(reason === 'waits-native' || REASON_OWNER[reason], `reason ${reason} has no owner pack`);
  for (const [pack, entry] of Object.entries(PACKAGE_DUE)) assert.match(entry.due, /^2026-\d\d-\d\d$/, pack);
  for (const owner of Object.values(REASON_OWNER)) assert.ok(PACKAGE_DUE[owner], `${owner} has no PACKAGE_DUE`);
  // MASTER-PLAN 5.2 (B) dates the audit used
  assert.deepEqual(Object.fromEntries(['W-ADMIT', 'N-RESULT', 'W-GATE', 'W-RESULT-a', 'N-PREFIX'].map(pack => [pack, PACKAGE_DUE[pack]?.due])),
    { 'W-ADMIT': '2026-10-30', 'N-RESULT': '2026-11-02', 'W-GATE': '2026-11-06', 'W-RESULT-a': '2026-11-10', 'N-PREFIX': '2026-11-12' });
});

test('table: every legacy row `until` is exactly the latest due date of its own pack and of the pack of each of its reasons', () => {
  const failures = legacyRows.flatMap(row => checkRowDeadline(row, rules));
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('audit Top10 #1: the 6 rows that would have turned red on 10/31 and 11/4 now end on 11/06 (the day W-GATE is due)', () => {
  for (const id of ['skill.automation', 'eden.enroll', 'eden.task', 'hunt.target', 'travel.town', 'farm.start'])
    assert.equal(COMMAND_TABLE.find(row => row.id === id).until, '2026-11-06', id);
});

test('RETIRE rows carry reasonOwner RETIRE for every reason (the route is deleted, the reasons go with it) and say why', () => {
  const retire = COMMAND_TABLE.filter(row => row.owner === 'RETIRE');
  assert.ok(retire.length >= 10);
  for (const row of retire) {
    assert.equal(requiredUntil(row, rules).until, PACKAGE_DUE.RETIRE.due, row.id);
    assert.ok(String(row.why ?? '').length > 10, `${row.id} overrides reason owners but gives no why`);
  }
});

const ROW = { id: 'sample.use', owner: 'J1', status: 'legacy', legacy: ['not-gated', 'no-native-result'], until: '2026-11-17', reasonOwner: {} };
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
  const late = checkRowDeadline({ ...ROW, until: '2026-11-30' }, rules);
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
  for (const group of [...FIELD_GROUPS, ...CODE_GROUPS, ...PENDING]) assert.deepEqual(checkGroupDeadline(group, rules), [], group.scope ?? group.file);
  assert.ok(checkGroupDeadline({ scope: 'x', owner: 'W-GATE', until: '2026-11-05' }, rules).some(line => line.startsWith('ROW_UNTIL_BEFORE_OWNER:')));
  assert.ok(checkGroupDeadline({ scope: 'x', owner: 'NOBODY', until: '2026-11-05' }, rules).some(line => line.startsWith('ROW_OWNER_UNKNOWN:')));
});

// ---- simulation ----
const DAYS = [];
for (let day = new Date('2026-10-20T00:00:00Z'); day <= new Date('2026-11-30T00:00:00Z'); day = new Date(day.getTime() + 86400000)) DAYS.push(day.toISOString().slice(0, 10));
test('simulation: on every day from 10/20 to 11/30 a row is expired only AFTER every pack that can remove its reasons is due (never by the rule itself)', () => {
  for (const day of DAYS) {
    for (const row of expiredOn(day, COMMAND_TABLE, rules)) {
      for (const [pack, reason] of row.packs) assert.ok(PACKAGE_DUE[pack].due < day, `${day}: ${row.id} expired but ${pack} (${reason}) is not due until ${PACKAGE_DUE[pack].due}`);
    }
  }
});
test('simulation: 10/31 and 11/04 (the two dates the audit found red) expire no command row', () => {
  assert.deepEqual(expiredOn('2026-10-31', COMMAND_TABLE, rules).map(row => row.id), []);
  assert.deepEqual(expiredOn('2026-11-04', COMMAND_TABLE, rules).map(row => row.id), []);
  assert.deepEqual(expiredOn('2026-11-06', COMMAND_TABLE, rules).map(row => row.id), [], '11/06 itself: W-GATE is due that day');
});

const runTables = today => spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000',
  'scripts/test-g211-tt-table.mjs', 'scripts/test-g211-tt-ratchet.mjs'], { cwd: root, env: { ...process.env, G211_TT_TODAY: today }, encoding: 'utf8', timeout: 240000, maxBuffer: 64 * 1024 * 1024 });
const redLines = out => [...out.matchAll(/^\s*(LEGACY_EXPIRED|ROW_UNTIL_[A-Z_]+|STALE_LEGACY|RATCHET_[A-Z_]+|ROW_[A-Z_]+):([^\n]*)/gm)].map(match => `${match[1]}:${match[2]}`);
test('simulation with the real table tests: system date 10/31 and 11/04 -> no command row is red; 11/15 -> red lines are only expiries of rows whose packs are all past due', () => {
  for (const today of ['2026-10-31', '2026-11-04']) {
    const run = runTables(today);
    const rows = redLines(`${run.stdout}\n${run.stderr}`).filter(line => /^LEGACY_EXPIRED:(?!pending:|fields:|codes:)/.test(line));
    assert.deepEqual(rows, [], `${today}: ${rows.join(' | ')}`);
  }
  const run = runTables('2026-11-15');
  const lines = redLines(`${run.stdout}\n${run.stderr}`);
  assert.ok(lines.length > 0, '11/15 passes: the deadlines are not being enforced at all');
  assert.ok(lines.every(line => line.startsWith('LEGACY_EXPIRED:')), `11/15 shows something other than an expiry: ${lines.filter(line => !line.startsWith('LEGACY_EXPIRED:')).join(' | ')}`);
  const expired = new Set(lines.map(line => /^LEGACY_EXPIRED:(\S+)/.exec(line)[1]).filter(id => COMMAND_TABLE.some(row => row.id === id)));
  assert.deepEqual([...expired].sort(), expiredOn('2026-11-15', COMMAND_TABLE, rules).map(row => row.id).sort());
});
