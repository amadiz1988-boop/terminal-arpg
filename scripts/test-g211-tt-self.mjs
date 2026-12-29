// G8L-211 TT-W: the framework tests ITSELF. Every check of scripts/lib/g211-tt/*.mjs must (a) pass a good sample and (b) fail a
// bad sample with its own fixed prefix. A check that cannot fail is not a check. The good samples run the REAL functions
// (createItemActionAdmission, PaNotifyRelay, state-delta.js CommandBus, state-apply.js dirtyCells); the bad samples are the
// failures the PLAN §8.1 lists: an entry with 1 SQL too many, a relay that changes a frame, a code with no Chinese, a page that
// re-reads after the result, a table whose legacy count went up, a deadline moved later, a hand-edited pinned copy.
// Failure prefixes: ROW_* A1_* A2_* A2B_* A3_* A4_* B1_* B2_* B3_* C1_* C3_* C4_* RATCHET_* PIN_* STALE_LEGACY: LEGACY_EXPIRED:
// Anything else (ANCHOR:, TypeError, ReferenceError) is a fixture bug, not a framework verdict.
// G211_TT_MUTANT=<id> (scripts/lib/g211-tt/mutant.mjs) weakens ONE check in memory; mutants.mjs runs them and requires this
// file to go red for each.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { mutateText } from './lib/g211-tt/page.mjs';
import { createMemoryDb } from './lib/g211-tt/memory-db.mjs';
import {
  createRealEnv, checkA1, checkA2, checkA3, checkA4, checkB1, checkB2, checkB3, checkC1, checkC3, checkC4,
} from './lib/g211-tt/runner.mjs';
import { checkRatchet, snapshotOf } from './lib/g211-tt/ratchet.mjs';
import * as runnerNs from './lib/g211-tt/runner.mjs';
import { PACKAGE_DUE, REASON_OWNER } from '../ops/ro-stack/command-table.mjs';
import { verifyManifest, compareWithNative } from './lib/g211-tt/pins.mjs';
import { checkRowComplete, checkLegacyEvidence, checkRegistry, checkWiredNotInAllowlist } from './lib/g211-tt/table-model.mjs';
import { checkNotCommandRegister } from './lib/g211-tt/route-scan.mjs';
import { tableInBase } from './lib/g211-tt/base-ref.mjs';
import { execFileSync } from 'node:child_process';

// ---------- samples ----------
class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '', admission = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
    if (admission) this.admission = admission;
  }
}
const uuid = n => `0000000${n}-0000-4000-8000-00000000000${n}`;
const insertSql = (id, charId, action) =>
  `INSERT IGNORE INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ('${id}',${charId},'${action}','{}','h',0,'QUEUED',1); SELECT ROW_COUNT();`;
const ACCOUNT = { accountId: 3, characterId: 7 };
const ROW = Object.freeze({
  id: 'sample.use', method: 'POST', path: '/api/item-action', match: { action: 'use' }, kind: 'native', native: 'use_item',
  entry: { gate: true }, stopFarm: false, cells: ['inv', 'weight'], replaces: [],
  reasons: ['INSUFFICIENT_ZENY', 'SERVICE_NPC_NOT_FOUND', 'GACHA_RESULT_UNKNOWN'], flow: 'F030', owner: 'J1', status: 'wired',
  film: null, reasonOwner: {},
});
const KINDS = { INSUFFICIENT_ZENY: 'REJECT', SERVICE_NPC_NOT_FOUND: 'REJECT', GACHA_RESULT_UNKNOWN: 'UNCERTAIN' };
const EXAMPLES = Object.freeze({
  valid: [{ commandId: uuid(1), action: 'use', inventoryIndex: 0 }],
  invalid: [{ body: { action: 'use', inventoryIndex: 0 }, code: 'invalid_command_id' },
    { body: { commandId: 12345, action: 'use' }, code: 'invalid_command_id' }],
  push: { confirmed: { receipt: { used: 1 }, target: { inventoryIndex: 0 },
    f: { inv: { gen: 2, d: [{ i: 0, id: 501, n: 299, eq: 0 }] }, weight: [130, 2000] } } },
});
// An entry built on the REAL admission wrapper (UUID check, idempotency cache, refusal marks). `mode` makes it bad.
function entryFactory(mode = 'good') {
  return ({ db, native }) => {
    const admission = createItemActionAdmission({ HttpError, now: () => 0 });
    const operation = async (account, body) => {
      if (mode === 'world-read') await db.sql('SELECT revision FROM persistent_agent_state WHERE char_id=7');
      await db.sql(insertSql(body.commandId, account.characterId, mode === 'wrong-action' ? 'equip_item' : 'use_item'));
      if (mode === 'two-writes') await db.sql(insertSql(uuid(9), account.characterId, 'use_item'));
      if (mode === 'waits-native') await native.waitFor(body.commandId);
      if (mode === 'waits-native-detached') void native.waitFor(body.commandId); // starts a Native wait it does not await: still a wait in the handler
      return { status: mode === 'bad-status' ? 200 : 202, data: { commandId: body.commandId, status: 'QUEUED' } };
    };
    return {
      async submit({ account, path, body, resend = false }) {
        try {
          if (mode === 'sql-on-invalid') await db.sql('SELECT 1 FROM web_account_flags WHERE account_id=3');
          const reply = mode === 'resend-writes' ? await operation(account, body) : await admission(account, body, operation, path, { resend });
          return { status: reply.status, data: reply.data };
        } catch (error) {
          return { status: error.statusCode, data: { code: error.publicCode || error.message }, mark: error.admission };
        }
      },
    };
  };
}
class MutatingRelay extends PaNotifyRelay { // a relay that changes the frame (drops the receipt)
  handle(event) { super.handle(event?.t === 'command' && event.command?.receipt ? { ...event, command: { ...event.command, receipt: null } } : event); }
}
// Mutate the actual repeat branch: turning off its condition alone now falls through to K1's terminal guard and still
// suppresses the repeat. Instead make that branch notify/accept again, so A3_DUP must catch a real duplicate delivery.
const REPLACE_DEDUPE = 'if (!prior.receipt && command.receipt) {\n            seen.get(key).command = command;\n            evaluate((join) => join.id === id);\n          }\n          return false;';
const REPLACE_UNCERTAIN = "return status === 'ACCEPTED' && UNCERTAIN_REASONS.has(reason) ? 'UNCERTAIN' : 'PENDING';";
const real = createRealEnv({ kinds: KINDS });

const fails = async (promise, prefix) => {
  const failures = await promise;
  assert.ok(failures.length > 0, `expected ${prefix} but the check passed`);
  assert.ok(failures.some(line => line.startsWith(prefix)), `expected ${prefix}, got ${failures.join(' | ')}`);
};
const passes = async promise => assert.deepEqual(await promise, []);

// ---------- A: commands ----------
test('A1: the good entry refuses invalid bodies with 0 SQL; an entry that reads first fails A1_SQL', async () => {
  await passes(checkA1(ROW, EXAMPLES, entryFactory('good')));
  await fails(checkA1(ROW, EXAMPLES, entryFactory('sql-on-invalid')), 'A1_SQL:');
});
test('A2: one write, 0 world reads, no Native wait, right action, 202 + commandId', async () => {
  await passes(checkA2(ROW, EXAMPLES, entryFactory('good')));
  await fails(checkA2(ROW, EXAMPLES, entryFactory('two-writes')), 'A2_WRITES:');
  await fails(checkA2(ROW, EXAMPLES, entryFactory('world-read')), 'A2_WORLD_READ:');
  await fails(checkA2(ROW, EXAMPLES, entryFactory('waits-native')), 'A2_NATIVE_WAIT:');
  await fails(checkA2(ROW, EXAMPLES, entryFactory('waits-native-detached')), 'A2_NATIVE_WAIT:');
  await fails(checkA2(ROW, EXAMPLES, entryFactory('wrong-action')), 'A2_ACTION:');
  await fails(checkA2(ROW, EXAMPLES, entryFactory('bad-status')), 'A2_STATUS:');
});
test('A2b: a resend of the same commandId writes nothing more; an entry without idempotency fails A2B_REWRITE', async () => {
  await fails(checkA2(ROW, EXAMPLES, entryFactory('resend-writes')), 'A2B_REWRITE:');
});
test('A3a-d: relay bytes, cells, Chinese text, UNCERTAIN, duplicates (real relay, bus, apply table)', async () => {
  await passes(checkA3(ROW, EXAMPLES, real));
  await fails(checkA3(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, relayClass: MutatingRelay })), 'A3_RELAY_BYTES:');
  await fails(checkA3(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, pageOptions: { extraDirty: ['zeny'] } })), 'A3_EXTRA_CELL:');
  await fails(checkA3(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, pageOptions: { text: command => command.reasonCode } })), 'A3_TEXT:');
  await fails(checkA3(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, pageOptions: { text: command => `操作失敗 ${command.reasonCode}` } })), 'A3_TEXT:'); // Chinese but the code leaks
  await fails(checkA3(ROW, EXAMPLES, createRealEnv({ kinds: KINDS,
    pageOptions: { mutateDelta: source => mutateText(source, REPLACE_UNCERTAIN, REPLACE_UNCERTAIN.replace("'UNCERTAIN' :", "'CONFIRMED' :")) } })), 'A3_UNCERTAIN:');
  await fails(checkA3(ROW, EXAMPLES, createRealEnv({ kinds: KINDS,
    pageOptions: { mutateDelta: source => mutateText(source, REPLACE_DEDUPE,
      REPLACE_DEDUPE.replace('return false;', 'for (const listener of [...(waiters.get(id) ?? [])]) listener(command); return true;')) } })), 'A3_DUP:');
});
test('A3 webReasons on a native row (push-sweep V3): a Web-only refusal is measured for its wording; a Native-unknown code in `reasons` is still A3_KIND', async () => {
  await passes(checkA3({ ...ROW, webReasons: ['MOVE_HUB_BUSY'] }, EXAMPLES, real)); // Chinese wording exists in reason-text.json
  await fails(checkA3({ ...ROW, webReasons: ['MOVE_HUB_BUSY'] }, EXAMPLES, createRealEnv({ kinds: KINDS, pageOptions: { text: command => command.reasonCode } })), 'A3_TEXT:'); // it is really measured: a page that shows the code fails
  await fails(checkA3({ ...ROW, reasons: [...ROW.reasons, 'MOVE_HUB_BUSY'] }, EXAMPLES, real), 'A3_KIND:'); // only webReasons may name a code Native does not know
});
// A4 runs the P-GUARD page fixture (scripts/g211-page-fixture.mjs, scenario `command`): the REAL dashboard page, one command press, the
// result pushed on the state stream, then 5 virtual seconds. Bad pages are the real app.js with one line changed in memory.
const APP = 'ops/ro-stack/dashboard/app.js';
const COMMAND_LISTENER = "globalThis.StateDelta?.commands?.deliver(data);\n      if (Number(data.lost) > 0)";
const badApp = replacement => ({ pageFiles: { [APP]: source => mutateText(source, COMMAND_LISTENER, replacement) } });
test('A4 (page fixture, scenario command): the real page asks the server for nothing after a result; a page that re-reads fails A4_REFRESH', async () => {
  await passes(checkA4(ROW, EXAMPLES, real));
  await fails(checkA4(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, ...badApp("globalThis.StateDelta?.commands?.deliver(data); fetch('/api/state');\n      if (Number(data.lost) > 0)") })), 'A4_REFRESH:');
  await fails(checkA4(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, ...badApp("globalThis.StateDelta?.commands?.deliver(data); setTimeout(() => fetch('/api/ro/agents/7/ownership/commands/x'), 1500);\n      if (Number(data.lost) > 0)") })), 'A4_REFRESH:');
  await fails(checkA4(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, ...badApp("globalThis.StateDelta?.commands?.deliver(data); fetch('/api/state'); fetch('/api/state');\n      if (Number(data.lost) > 0)") })), 'A4_REFRESH:');
});
test('A4_RESULT: a page that never takes the pushed result proves nothing; a page that does not even load is FIXTURE_ERROR (thrown, never a pass)', async () => {
  await fails(checkA4(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, ...badApp(String.raw`
      if (Number(data.lost) > 0)`) })), 'A4_RESULT:');
  await assert.rejects(checkA4(ROW, EXAMPLES, createRealEnv({ kinds: KINDS, pageFiles: { 'ops/ro-stack/dashboard/state-delta.js': source => `throw new Error('page did not load');\n${source}` } })), /FIXTURE_ERROR:the page did not load/);
});
test('A4: the fixture result is read from a child process of the real fixture (a throwing page is a framework error, not a pass)', async () => {
  const { runCommandPage } = await import('./lib/g211-tt/command-page.mjs');
  const ok = await runCommandPage({ path: '/api/item-action', body: EXAMPLES.valid[0], view: { commandId: uuid(3), action: 'use_item', status: 'CONFIRMED', reasonCode: null, receipt: null } });
  assert.equal(ok.resultSeen, true, 'the page received the pushed command frame');
  assert.deepEqual(ok.afterResult, []);
  assert.equal(ok.pressed.some(call => call.method === 'POST' && call.path === '/api/item-action'), true, 'the press reached the fake server as a POST');
});

// ---------- B: fields ----------
const MAPS = { NATIVE_FIELDS: { hp: ['character.hp'] }, KNOWN_NOT_DRAWN: { buffs: 'F058' } };
test('B1: every Native key is in exactly one of NATIVE_FIELDS / KNOWN_NOT_DRAWN', () => {
  assert.deepEqual(checkB1(['hp', 'buffs'], MAPS), []);
  assert.ok(checkB1(['hp', 'buffs', 'mystery'], MAPS).some(line => line.startsWith('B1_UNMAPPED:mystery')));
  assert.ok(checkB1(['hp'], { NATIVE_FIELDS: { hp: [] }, KNOWN_NOT_DRAWN: { hp: 'x' } }).some(line => line.startsWith('B1_BOTH:')));
});
test('B2: a pushed key marks only its own cells; a known-not-drawn key marks none', async () => {
  const fields = [{ key: 'hp', shape: 'pair<int,int>' }, { key: 'buffs', shape: 'object:buffs_json' }];
  await passes(checkB2(fields, real));
  await fails(checkB2(fields, createRealEnv({ kinds: KINDS, pageOptions: { extraDirty: ['zeny'] } })), 'B2_EXTRA_CELL:');
});
test('B3: a worst-case value over the frame cap, or the sum over the viewer cap, fails B3_BYTES', () => {
  const limits = { frame: 1200, full: 4000 };
  assert.deepEqual(checkB3([{ key: 'hp', worstBytes: 40 }, { key: 'inv', worstBytes: 1100 }], limits), []);
  assert.ok(checkB3([{ key: 'inv', worstBytes: 1300 }], limits).some(line => line.startsWith('B3_BYTES:inv')));
  assert.ok(checkB3([{ key: 'a', worstBytes: 1100 }, { key: 'b', worstBytes: 1100 }, { key: 'c', worstBytes: 1100 }, { key: 'd', worstBytes: 1100 }], limits)
    .some(line => line.startsWith('B3_BYTES:full')));
  assert.ok(checkB3([{ key: 'hp', worstBytes: null }], limits).some(line => line.startsWith('B3_BYTES:hp')));
});

// ---------- C: reason codes ----------
test('C1: a player code needs Chinese text without a code-looking word', () => {
  const text = { INSUFFICIENT_ZENY: 'Zeny 不足', RAW_CODE: 'RAW_CODE', EMPTY: '', MIXED: '操作失敗 MIXED_CODE' };
  const lookup = code => text[code];
  const codes = code => ({ code, kind: 'REJECT', audience: 'player' });
  assert.deepEqual(checkC1([codes('INSUFFICIENT_ZENY')], lookup), []);
  for (const bad of ['RAW_CODE', 'EMPTY', 'MISSING', 'MIXED'])
    assert.ok(checkC1([codes(bad)], lookup).some(line => line.startsWith(`C1_TEXT:${bad}`)), bad);
  assert.deepEqual(checkC1([{ code: 'test_only', kind: 'REJECT', audience: 'test' }], lookup), []);
});
test('C3: a U4 `replaces` entry must name a player code that exists', () => {
  const codes = [{ code: 'INSUFFICIENT_ZENY', audience: 'player' }, { code: 'fixture_x', audience: 'test' }];
  const row = nativeCode => ({ id: 'r', replaces: [{ webCheck: 'zeny>=cost', nativeCode }] });
  assert.deepEqual(checkC3([row('INSUFFICIENT_ZENY')], codes), []);
  for (const bad of ['NO_SUCH_CODE', 'fixture_x']) assert.ok(checkC3([row(bad)], codes).some(line => line.startsWith('C3_U4:')), bad);
});
test('C4: UNCERTAIN / PROGRESS sets agree across Native copy and the two Web copies (web-only codes must be declared)', () => {
  const sets = { native: { uncertain: ['A', 'B'], progress: ['P'] }, web: { outcome: { uncertain: ['A', 'B', 'W'], progress: ['P'] },
    delta: { uncertain: ['A', 'B', 'W'], progress: ['P'] } }, webOnly: ['W'] };
  assert.deepEqual(checkC4(sets), []);
  const missing = structuredClone(sets); missing.web.delta.uncertain = ['A', 'W'];
  assert.ok(checkC4(missing).some(line => line.startsWith('C4_KIND:')));
  const undeclared = structuredClone(sets); undeclared.webOnly = [];
  assert.ok(checkC4(undeclared).some(line => line.startsWith('C4_KIND:')));
  const progress = structuredClone(sets); progress.web.outcome.progress = [];
  assert.ok(checkC4(progress).some(line => line.startsWith('C4_KIND:')));
});

// ---------- table: completeness, legacy evidence, ratchet, pins ----------
const rules = { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER };
const ctx = { cells: new Set(['inv', 'weight', 'skills']), owners: new Set(['J1', 'RETIRE']), today: '2026-10-20', rules };
const LEGACY = { ...ROW, id: 'sample.legacy', status: 'legacy', until: '2027-01-31', legacy: ['not-gated', 'no-native-result'] };
const { status: _s, ...wiredRest } = ROW;
test('ROW_INCOMPLETE: a missing field, a missing example, an unknown owner or cell, a wired row with a legacy list', () => {
  assert.deepEqual(checkRowComplete(ROW, EXAMPLES, ctx), []);
  assert.deepEqual(checkRowComplete(LEGACY, EXAMPLES, ctx), []);
  const bad = (row, examples = EXAMPLES) => checkRowComplete(row, examples, ctx);
  assert.ok(bad({ ...ROW, flow: undefined }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad(ROW, { ...EXAMPLES, invalid: EXAMPLES.invalid.slice(0, 1) }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad(ROW, { ...EXAMPLES, valid: [] }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...ROW, owner: 'NOBODY' }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...ROW, cells: ['noSuchCell'] }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...wiredRest, status: 'wired', legacy: ['not-gated'] }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...LEGACY, legacy: [] }).some(line => line.startsWith('STALE_LEGACY:') || line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...LEGACY, until: undefined }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...LEGACY, legacy: ['made-up'] }).some(line => line.startsWith('ROW_INCOMPLETE:')));
  assert.ok(bad({ ...LEGACY, until: '2026-10-19' }).some(line => line.startsWith('LEGACY_EXPIRED:')));
});
test('STALE_LEGACY: a legacy reason whose evidence disappeared must be deleted; unmeasurable evidence is not a pass or a fail', () => {
  const base = { ...LEGACY, legacy: ['waits-native', 'not-gated'], entry: { gate: true } };
  // gate entry: "not-gated" is no longer true; allowlist measured and has no route[] line: "waits-native" is no longer true
  const stale = checkLegacyEvidence(base, { allowlist: [], routeBlock: () => '', commandRoutes: new Set(['/api/item-action']), isPlayerCommandRoute: () => true });
  assert.ok(stale.some(line => line === 'STALE_LEGACY:W sample.legacy'), stale.join('|'));
  assert.ok(stale.some(line => line === 'STALE_LEGACY:G sample.legacy'), stale.join('|'));
  const held = checkLegacyEvidence({ ...base, entry: { dashboardFn: 'x' } }, { allowlist: [{ site: 'a::route[/api/item-action]::call:q' }], routeBlock: () => '',
    commandRoutes: new Set(), isPlayerCommandRoute: () => true });
  assert.deepEqual(held, []);
  const unmeasured = checkLegacyEvidence({ ...base, entry: { dashboardFn: 'x' } }, { allowlist: null, routeBlock: () => '', commandRoutes: new Set(), isPlayerCommandRoute: () => true });
  assert.deepEqual(unmeasured, []);
});
test('F4: a family row (native is a list) is measured for EVERY action - no-native-result / stop-first-in-web stay true while one action lacks the Native evidence', () => {
  const family = { ...LEGACY, native: ['a1', 'a2'], stopFarm: true, legacy: ['no-native-result', 'stop-first-in-web'] };
  const world = actions => ({ allowlist: null, routeBlock: () => '', commandRoutes: new Set(), isPlayerCommandRoute: () => true, actions });
  const full = { a1: { resultFrame: true, stopPrefix: true }, a2: { resultFrame: true, stopPrefix: true } };
  assert.deepEqual(checkLegacyEvidence(family, world(full)).sort(), ['STALE_LEGACY:N sample.legacy', 'STALE_LEGACY:S sample.legacy'], 'every action of the family has its result frame and stop prefix: both reasons are stale');
  assert.deepEqual(checkLegacyEvidence(family, world({ ...full, a2: { resultFrame: false, stopPrefix: true } })), ['STALE_LEGACY:S sample.legacy'], 'one action without a result frame keeps no-native-result true');
  assert.deepEqual(checkLegacyEvidence(family, world({ ...full, a2: { resultFrame: true } })), ['STALE_LEGACY:N sample.legacy'], 'one action without the stop prefix keeps stop-first-in-web true');
  assert.deepEqual(checkLegacyEvidence(family, world({ a1: full.a1 })), [], 'an action the pinned file does not list is not "done"');
  assert.deepEqual(checkLegacyEvidence({ ...family, native: 'a1' }, world(full)).sort(), ['STALE_LEGACY:N sample.legacy', 'STALE_LEGACY:S sample.legacy'], 'a single-action row behaves as before');
});
test('RATCHET_WIRED_IN_ALLOWLIST: a wired row cannot still wait for Native', () => {
  const allowlist = [{ site: 'dashboard.mjs::dispatch>route[/api/item-action]::call:queueItemAction' }];
  assert.ok(checkWiredNotInAllowlist([ROW], allowlist).some(line => line.startsWith('RATCHET_WIRED_IN_ALLOWLIST:')));
  assert.deepEqual(checkWiredNotInAllowlist([ROW], []), []);
  assert.deepEqual(checkWiredNotInAllowlist([ROW], null), []);
});
const registers = (over = {}) => ({ fields: [{ scope: 'notify-fields', status: 'legacy', until: '2026-11-13', legacy: ['app-not-applying'] }],
  codes: [{ scope: 'c1-text', status: 'legacy', until: '2026-11-10', legacy: ['no-reason-text'] }], pending: [{ file: 'notify-fields.json', until: '2026-10-30' }],
  serverOnly: ['claim_agent'], queued: [], ...over });
const BASE = snapshotOf([LEGACY, { ...LEGACY, id: 'sample.two', until: '2027-01-31' }, ROW], registers());
const keepWith = (rows, regs = registers()) => snapshotOf(rows, regs);
test('RATCHET: legacy count only goes down, deadlines only earlier, reasons only fewer, never wired->legacy, new rows wired', () => {
  const today = '2026-10-20';
  assert.deepEqual(checkRatchet({ current: BASE, base: BASE, today }), []);
  const prefix = (current, text) => assert.ok(checkRatchet({ current, base: BASE, today }).some(line => line.startsWith(text)), text);
  prefix(keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW, { ...LEGACY, id: 'sample.three' }]), 'RATCHET_NEW_LEGACY:');
  prefix(keepWith([{ ...ROW, status: 'legacy', until: '2027-01-31', legacy: ['not-gated'] }, LEGACY, { ...LEGACY, id: 'sample.two' }].filter(Boolean)), 'RATCHET_DOWNGRADE:');
  prefix(keepWith([{ ...LEGACY, until: '2027-02-01' }, { ...LEGACY, id: 'sample.two' }, ROW]), 'RATCHET_UNTIL_LATER:');
  prefix(keepWith([{ ...LEGACY, legacy: ['not-gated', 'no-native-result', 'reads-world'] }, { ...LEGACY, id: 'sample.two' }, ROW]), 'RATCHET_REASON_ADDED:');
  prefix(keepWith([LEGACY, ROW]), 'ROW_DELETED_LIVE:');
  prefix(keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW], registers({ fields: [{ scope: 'notify-fields', status: 'legacy', until: '2026-11-14', legacy: ['app-not-applying'] }] })), 'RATCHET_UNTIL_LATER:');
  prefix(keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW], registers({ codes: [...registers().codes, { scope: 'c2-push', status: 'legacy', until: '2026-11-02', legacy: ['x'] }] })), 'RATCHET_NEW_LEGACY:');
  prefix(keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW], registers({ serverOnly: ['claim_agent', 'start_farm'] })), 'RATCHET_SERVER_ONLY_UP:');
  prefix(keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW], registers({ pending: [{ file: 'notify-fields.json', until: '2026-11-05' }] })), 'RATCHET_UNTIL_LATER:');
  const brandNew = keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW, { ...LEGACY, id: 'sample.new' }]);
  assert.ok(checkRatchet({ current: brandNew, base: BASE, today }).some(line => line.startsWith('RATCHET_NEW_LEGACY:sample.new')));
  assert.ok(checkRatchet({ current: BASE, base: BASE, today: '2026-11-18' }).some(line => line.startsWith('LEGACY_EXPIRED:')));
  assert.deepEqual(checkRatchet({ current: keepWith([{ ...LEGACY, until: '2026-11-01' }, { ...LEGACY, id: 'sample.two', legacy: ['not-gated'] }, ROW]), base: BASE, today }), []);
  assert.deepEqual(checkRatchet({ current: keepWith([{ ...ROW, id: 'sample.wired-new' }, LEGACY, { ...LEGACY, id: 'sample.two' }, ROW]), base: BASE, today }), []);
});
// NOT_COMMAND_ROUTES entries with queues:true are debts (a command route nobody gave a row yet): they follow the ratchet like a legacy group.
const QUEUED = { key: 'POST /api/characters', owner: 'W-GATE', until: '2026-11-06', queues: true, why: 'creates the character and its first command' };
test('RATCHET: a new queues:true debt in NOT_COMMAND_ROUTES is RATCHET_NEW_LEGACY; its deadline only earlier; it expires like a legacy row', () => {
  const rows = [LEGACY, { ...LEGACY, id: 'sample.two' }, ROW], today = '2026-10-20';
  const withDebt = snapshotOf(rows, registers({ queued: [QUEUED] })), without = snapshotOf(rows, registers());
  const has = (list, text) => assert.ok(list.some(line => line.startsWith(text)), `${text} in ${list.join('|')}`);
  has(checkRatchet({ current: withDebt, base: without, today }), 'RATCHET_NEW_LEGACY:queues:/api/characters');
  assert.deepEqual(checkRatchet({ current: withDebt, base: withDebt, today }), []);
  assert.deepEqual(checkRatchet({ current: without, base: withDebt, today }), [], 'paying the debt (a row now) is always allowed');
  has(checkRatchet({ current: snapshotOf(rows, registers({ queued: [{ ...QUEUED, until: '2026-11-07' }] })), base: withDebt, today }), 'RATCHET_UNTIL_LATER:queues:/api/characters');
  has(checkRatchet({ current: withDebt, base: withDebt, today: '2026-11-07' }), 'LEGACY_EXPIRED:queues:/api/characters');
  has(checkRatchet({ current: withDebt, base: { ...without, queued: undefined }, today }), 'RATCHET_NEW_LEGACY:queues:/api/characters'); // a base from before this register existed
});
test('F7: a queues:true debt follows an approved one-time pack extension like a legacy row (its owner pack is in the snapshot) - never past the extended due date', () => {
  const rows = [LEGACY, { ...LEGACY, id: 'sample.two' }, ROW], today = '2026-10-20';
  const due = (day, extendedBy) => ({ ...PACKAGE_DUE, 'W-GATE': { due: day, ...(extendedBy ? { extendedBy } : {}) } });
  const snap = (until, packageDue) => snapshotOf(rows, registers({ queued: [{ ...QUEUED, until }] }), { packageDue, reasonOwner: REASON_OWNER });
  const base = snap('2026-11-06', due('2026-11-06'));
  assert.deepEqual(base.queued[0].packs, ['W-GATE'], 'the snapshot keeps the owner pack of the debt');
  assert.deepEqual(checkRatchet({ current: snap('2026-11-07', due('2026-11-07', 'DECISIONS card 11')), base, today }), [], 'W-GATE is legally extended to 11-07: the debt may follow it');
  const has = (list, text) => assert.ok(list.some(line => line.startsWith(text)), `${text} in ${list.join('|')}`);
  has(checkRatchet({ current: snap('2026-11-07', due('2026-11-06')), base, today }), 'RATCHET_UNTIL_LATER:queues:/api/characters');
  has(checkRatchet({ current: snap('2026-11-08', due('2026-11-07', 'DECISIONS card 11')), base, today }), 'RATCHET_UNTIL_LATER:queues:/api/characters');
  has(checkRatchet({ current: snap('2026-11-07', due('2026-11-07')), base, today }), 'RATCHET_DUE_LATER:W-GATE');
  // ... and the register check on the other side agrees: the deadline may not be before the (extended) due date
  const rules = { packageDue: due('2026-11-07', 'DECISIONS card 11'), today };
  assert.deepEqual(checkNotCommandRegister([{ ...QUEUED, until: '2026-11-07' }], rules), []);
  has(checkNotCommandRegister([QUEUED], rules), 'ROW_UNTIL_BEFORE_OWNER:POST /api/characters');
});
test('Q1 pins apply only while origin/main has no command table (after the first merge the ratchet is the comparison): tableInBase reads the base ref', () => {
  const keep = process.env.G211_TT_BASE_REF;
  try {
    process.env.G211_TT_BASE_REF = 'HEAD';
    assert.equal(tableInBase(), true);
    // A commit without the table: an empty tree. (The oldest reachable commit is no such ref in a shallow clone: its cut-off commits have the table.)
    const git = (args, input = '') => execFileSync('git', args, { encoding: 'utf8', input }).trim();
    process.env.G211_TT_BASE_REF = git(['-c', 'user.name=test', '-c', 'user.email=test@localhost', 'commit-tree', git(['mktree']), '-m', 'empty']);
    assert.equal(tableInBase(), false);
  } finally { if (keep === undefined) delete process.env.G211_TT_BASE_REF; else process.env.G211_TT_BASE_REF = keep; }
});
const sha = buffer => createHash('sha256').update(buffer).digest('hex');
test('PIN: a hand-edited or missing or extra pinned copy fails; a copy that differs from Native fails', () => {
  const files = new Map([['reason-codes.json', Buffer.from('{"codes":{}}')], ['reject-sites.json', Buffer.from('{}')]]);
  const manifest = { nativeSha: 'abc1234', files: Object.fromEntries([...files].map(([name, buffer]) => [name, sha(buffer)])), pending: [] };
  assert.deepEqual(verifyManifest({ files, manifest }), []);
  const edited = new Map(files); edited.set('reason-codes.json', Buffer.from('{"codes":{"X":1}}'));
  assert.ok(verifyManifest({ files: edited, manifest }).some(line => line.startsWith('PIN_HASH:reason-codes.json')));
  const missing = new Map(files); missing.delete('reject-sites.json');
  assert.ok(verifyManifest({ files: missing, manifest }).some(line => line.startsWith('PIN_MISSING:reject-sites.json')));
  const extra = new Map(files); extra.set('stray.json', Buffer.from('{}'));
  assert.ok(verifyManifest({ files: extra, manifest }).some(line => line.startsWith('PIN_EXTRA:stray.json')));
  assert.ok(verifyManifest({ files, manifest: { ...manifest, nativeSha: '' } }).some(line => line.startsWith('PIN_HASH:manifest')));
  assert.deepEqual(compareWithNative({ files, native: new Map(files) }), []);
  const drift = new Map(files); drift.set('reason-codes.json', Buffer.from('{"codes":{"NEW":1}}'));
  assert.ok(compareWithNative({ files, native: drift }).some(line => line.startsWith('PIN_DIFF:reason-codes.json')));
  const gone = new Map(files); gone.delete('reason-codes.json');
  assert.ok(compareWithNative({ files, native: gone }).some(line => line.startsWith('PIN_DIFF:reason-codes.json')));
});
test('ROW_MISSING / ROW_ORPHAN / ROW_FLOW: the route registry (#260) and the table must describe the same routes', () => {
  const registry = { entries: [{ kind: 'route', key: 'ANY /api/item-action', flow: 'F030', file: 'ops/ro-stack/dashboard.mjs' }, { kind: 'route', key: 'GET /api/state', flow: 'F001' },
    { kind: 'route', key: String.raw`ANY re:^\/api\/ro\/agents\/(\d+)\/ownership\/commands$`, flow: 'F105' }] };
  const rows = [ROW, { ...ROW, id: 'svc.enter', path: '/api/ro/agents/:id/ownership/commands', flow: 'F105' }];
  const isPlayer = (path, method) => method === 'POST' && (path === '/api/item-action' || path === '/api/ro/agents/1/ownership/commands' || path === '/api/new-thing');
  assert.deepEqual(checkRegistry(rows, registry, { isPlayerCommandRoute: isPlayer }), [], 'a regex entry covers the generic route and its F is compared like a literal entry');
  const withNew = { entries: [...registry.entries, { kind: 'route', key: 'POST /api/new-thing', flow: 'F999' }] };
  assert.ok(checkRegistry(rows, withNew, { isPlayerCommandRoute: isPlayer }).some(line => line.startsWith('ROW_MISSING:POST /api/new-thing')));
  assert.ok(checkRegistry([ROW], registry, { isPlayerCommandRoute: isPlayer }).length === 0, 'a regex-only route needs no literal row');
  assert.ok(checkRegistry([...rows, { ...ROW, id: 'ghost', path: '/api/ghost', flow: 'F777' }], registry, { isPlayerCommandRoute: isPlayer })
    .some(line => line.startsWith('ROW_ORPHAN:ghost')));
  assert.ok(checkRegistry([{ ...ROW, flow: 'F031' }, rows[1]], registry, { isPlayerCommandRoute: isPlayer }).some(line => line.startsWith('ROW_FLOW:sample.use')));
  const untriaged = { entries: [{ kind: 'route', key: 'ANY /api/item-action', flow: 'UNTRIAGED' }] };
  assert.ok(checkRegistry([ROW], untriaged, { isPlayerCommandRoute: isPlayer }).some(line => line.startsWith('ROW_FLOW:sample.use')), 'UNTRIAGED never matches a row F number');
  assert.equal(checkRegistry(rows, null, { isPlayerCommandRoute: isPlayer }), null, 'registry absent (#260 not in main): disabled, reported by the caller');
});
test('memory db: a duplicate command_id affects 0 rows (never looser than the database)', async () => {
  const db = createMemoryDb();
  assert.equal(await db.sql(insertSql(uuid(1), 7, 'use_item')), '1');
  assert.equal(await db.sql(insertSql(uuid(1), 7, 'use_item')), '0');
  assert.equal(db.writes().length, 2);
  await db.sql('SELECT * FROM persistent_agent_state WHERE char_id=7');
  assert.equal(db.worldReads().length, 1);
});

test('runRow: a wired row added to the table is run by the same loop (A1-A4); a wired row with no reachable entry is ENTRY_MISSING', async () => {
  const { runRow } = await import('./lib/g211-tt/runner.mjs');
  assert.deepEqual(await runRow(ROW, EXAMPLES, real, entryFactory('good')), []);
  assert.ok((await runRow(ROW, EXAMPLES, real, entryFactory('two-writes'))).some(line => line.startsWith('A2_WRITES:')));
  assert.ok((await runRow(ROW, EXAMPLES, real, null)).some(line => line.startsWith('ENTRY_MISSING:')));
  assert.deepEqual(await runRow({ ...ROW, status: 'legacy' }, EXAMPLES, real, null), [], 'legacy rows are measured by table-model, not run');
});

test('C4 known gaps: a registered gap is tolerated while it is still missing and goes STALE when every Web copy has it', () => {
  const sets = { native: { uncertain: ['A', 'G'], progress: [] }, web: { outcome: { uncertain: ['A'], progress: [] }, delta: { uncertain: ['A'], progress: [] } }, webOnly: [] };
  assert.deepEqual(checkC4(sets, { knownGaps: ['G'] }), []);
  assert.ok(checkC4(sets, { knownGaps: [] }).some(line => line.startsWith('C4_KIND:')));
  const fixed = structuredClone(sets); fixed.web.outcome.uncertain.push('G'); fixed.web.delta.uncertain.push('G');
  assert.ok(checkC4(fixed, { knownGaps: ['G'] }).some(line => line.startsWith('STALE_LEGACY:C4')));
});

// ---------- A3e: the travel film starts on ONE signal (control ruling 2) ----------
// A pushed result frame of THIS command whose `command.stage === 'travel'` (ACCEPTED or CONFIRMED, the page does not care which).
// Not the 202, not `route`, not the status, not the phase. The adapter is the page's real "start the film" decision; wired film rows
// bring theirs in scripts/g211-tt/entries.mjs. Here the samples are small adapters: one good, several that start on the wrong signal.
const FILM_ROW = Object.freeze({ ...ROW, id: 'sample.travel', path: '/api/world-map-teleport', match: null, native: 'world_map_teleport', film: 'travel' });
const WRONG_SIGNAL = ['on-route', 'on-confirmed', 'on-reject', 'any-stage', 'only-accepted'];
const filmEnv = mode => createRealEnv({ kinds: KINDS, film: page => {
  let started = 0; const seen = new Set();
  const start = command => { if (mode === 'replay' || !seen.has(command.commandId)) { seen.add(command.commandId); started += 1; } };
  // The follow-up carrier (ruling 1): a pushed PHASE/arv delta { cmd, phase, stage, dest:{by,map} } of a command that is already terminal.
  const phase = delta => {
    const marked = delta.stage === 'travel', player = delta.dest?.by === 'player';
    const fresh = () => { if (mode === 'phase-replay' || !seen.has(delta.cmd)) { seen.add(delta.cmd); started += 1; } };
    // phase-name-gate (fix3 F3): the marker AND the name RETURN_TO_FARM are both required - the name is still a (hidden) condition of the film
    if (mode === 'phase-by-phase' ? delta.phase === 'RETURN_TO_FARM' && player : mode === 'phase-system' ? marked : mode === 'phase-never' ? false
      : mode === 'phase-name-gate' ? marked && player && delta.phase === 'RETURN_TO_FARM' : marked && player) fresh();
  };
  return {
    ...(mode === 'no-phase-method' ? {} : { phase }),
    accepted: () => { if (mode === 'on-202') started += 1; },
    result: command => {
      page.deliver(command);
      const staged = command.stage === 'travel';
      if (mode === 'on-route' && command.receipt?.route === 'TRAVEL') start(command);
      else if (mode === 'on-confirmed' && command.status === 'CONFIRMED') start(command);
      else if (mode === 'on-reject' && command.status === 'REJECTED') start(command);
      else if (mode === 'any-stage' && command.stage) start(command);
      else if (mode === 'only-accepted' && staged && command.status === 'ACCEPTED') start(command);
      else if (mode !== 'never' && !WRONG_SIGNAL.includes(mode) && staged) start(command);
    },
    started: () => started,
  };
} });
test('A3e: a film starts only when Native pushes a result frame with stage travel (202, route, status and other stages never start it)', async () => {
  assert.equal(typeof runnerNs.checkA3e, 'function', 'checkA3e exists');
  await passes(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('good')));
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('on-202')), 'A3E_202:');
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('on-route')), 'A3E_NO_STAGE:');
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('on-confirmed')), 'A3E_NO_STAGE:');
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('on-reject')), 'A3E_NO_STAGE:');
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('any-stage')), 'A3E_NO_STAGE:'); // stage:'enter' is not a film signal
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('never')), 'A3E_STAGE_MISSED:');
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('only-accepted')), 'A3E_STAGE_MISSED:'); // CONFIRMED + stage must start it too
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('replay')), 'A3E_REPLAY:');
});
// The follow-up journey (control ruling 1, DECISIONS "g211-plan-fix 待裁 11 件" no. 1): a player-started "supply first, then go to the hunting map"
// ends its supply leg with the command already terminal; the way back is announced by Native in a PHASE/arv delta that carries the SAME marker
// (stage travel) and dest.by 'player'. The page reads only that marker - not the phase name RETURN_TO_FARM - and an automatic supply trip
// (dest.by not player) never plays the film. The table says which rows have such a follow-up: filmFollow 'phase'.
const FOLLOW_ROW = Object.freeze({ ...FILM_ROW, id: 'sample.follow', filmFollow: 'phase' });
test('A3e follow-up: a PHASE delta with the travel marker and dest.by player starts the film once; the phase name alone, a system trip, a replay do not (or must not)', async () => {
  await passes(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('good')));
  await fails(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('phase-by-phase')), 'A3E_PHASE_NOSIGNAL:'); // the old rule: RETURN_TO_FARM opens the film
  await fails(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('phase-system')), 'A3E_PHASE_AUTO:'); // dest.by 'system' (automatic supply) must not play
  await fails(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('phase-never')), 'A3E_PHASE_MISSED:');
  await fails(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('phase-replay')), 'A3E_REPLAY:');
  await fails(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('phase-name-gate')), 'A3E_PHASE_NAMEGATE:'); // fix3 F3: the marker with another phase name (or none) must still play
  await fails(runnerNs.checkA3e(FOLLOW_ROW, EXAMPLES, filmEnv('no-phase-method')), 'A3E_NO_ADAPTER:'); // a follow-up row needs the adapter to take PHASE deltas
});
test('A3e follow-up: a row without filmFollow is not asked for the phase carrier (its adapter may not have one)', async () => {
  await passes(runnerNs.checkA3e(FILM_ROW, EXAMPLES, filmEnv('no-phase-method')));
});
test('A3e: a wired film row with no film adapter is A3E_NO_ADAPTER (not skipped); a row without a film needs none but must never start one', async () => {
  await fails(runnerNs.checkA3e(FILM_ROW, EXAMPLES, createRealEnv({ kinds: KINDS })), 'A3E_NO_ADAPTER:');
  await passes(runnerNs.checkA3e(ROW, EXAMPLES, createRealEnv({ kinds: KINDS })));
  await fails(runnerNs.checkA3e(ROW, EXAMPLES, filmEnv('on-route')), 'A3E_NO_STAGE:');
});
test('A3e is part of the per-row loop: runRow runs it for a wired film row', async () => {
  const lines = await runnerNs.runRow(FILM_ROW, EXAMPLES, filmEnv('on-202'), entryFactory('good'));
  assert.ok(lines.some(line => line.startsWith('A3E_202:')), lines.join('|'));
});

// ---------- film column ----------
test('ROW_FILM: `film` is travel or null (one value only); a web row cannot have a film', () => {
  const bad = row => checkRowComplete(row, EXAMPLES, ctx);
  assert.deepEqual(bad({ ...LEGACY, film: 'travel', native: 'world_map_teleport' }), []);
  assert.ok(bad({ ...LEGACY, film: undefined }).some(line => line.startsWith('ROW_INCOMPLETE:') && line.includes('film')));
  assert.ok(bad({ ...LEGACY, film: 'enter' }).some(line => line.startsWith('ROW_FILM:')));
  assert.ok(bad({ ...LEGACY, film: 'stage' }).some(line => line.startsWith('ROW_FILM:')));
  assert.ok(bad({ ...LEGACY, kind: 'web', native: undefined, film: 'travel' }).some(line => line.startsWith('ROW_FILM:')));
});

test('ROW_FILMFOLLOW: filmFollow is phase or null; only a native travel-film row can have one', () => {
  const bad = row => checkRowComplete(row, EXAMPLES, ctx);
  const film = { ...LEGACY, film: 'travel', native: 'world_map_teleport' };
  assert.deepEqual(bad({ ...film, filmFollow: 'phase' }), []);
  assert.deepEqual(bad({ ...film, filmFollow: null }), []);
  assert.deepEqual(bad(film), [], 'filmFollow may be absent (= null)');
  assert.ok(bad({ ...film, filmFollow: 'result' }).some(line => line.startsWith('ROW_FILMFOLLOW:')));
  assert.ok(bad({ ...LEGACY, filmFollow: 'phase' }).some(line => line.startsWith('ROW_FILMFOLLOW:')), 'no film, no follow-up');
  assert.ok(bad({ ...film, kind: 'web', native: undefined, filmFollow: 'phase' }).some(line => line.startsWith('ROW_FILMFOLLOW:') || line.startsWith('ROW_FILM:')));
});

// ---------- ratchet: package due dates ----------
const DUE = date => ({ due: date });
const PACKS = { J1: DUE('2027-01-31'), 'W-GATE': DUE('2026-11-06'), 'N-RESULT': DUE('2026-11-02'), RETIRE: DUE('2026-11-03') };
const withPacks = (rows, packs = PACKS) => snapshotOf(rows, registers(), { packageDue: packs, reasonOwner: REASON_OWNER });
const PROW = { ...LEGACY, id: 'sample.p1', owner: 'J1', legacy: ['not-gated'], until: '2027-01-31' };
const WROW = { ...LEGACY, id: 'sample.p2', owner: 'W-GATE', legacy: ['not-gated'], until: '2026-11-06' };
test('RATCHET_DUE_LATER: a package date only moves earlier; one extension per package, with a decision card; rows follow only a legal extension', () => {
  const today = '2026-10-20';
  const base = withPacks([PROW, WROW]);
  assert.deepEqual(checkRatchet({ current: base, base, today }), []);
  assert.deepEqual(checkRatchet({ current: withPacks([PROW, WROW], { ...PACKS, J1: DUE('2026-11-10') }), base, today }), [], 'earlier is always fine');
  const later = checkRatchet({ current: withPacks([PROW, WROW], { ...PACKS, 'W-GATE': DUE('2026-11-09') }), base, today });
  assert.ok(later.some(line => line.startsWith('RATCHET_DUE_LATER:W-GATE')), later.join('|'));
  const emptyCard = checkRatchet({ current: withPacks([PROW, WROW], { ...PACKS, 'W-GATE': { due: '2026-11-09', extendedBy: '' } }), base, today });
  assert.ok(emptyCard.some(line => line.startsWith('RATCHET_DUE_LATER:W-GATE')), 'an extension without a decision card is not one');
  // one legal extension: the pack moves, the row that waits for it moves to the same day (not later)
  const extended = { ...PACKS, 'W-GATE': { due: '2026-11-09', extendedBy: 'D-17' } };
  assert.deepEqual(checkRatchet({ current: withPacks([PROW, { ...WROW, until: '2026-11-09' }], extended), base, today }), []);
  const tooFar = checkRatchet({ current: withPacks([PROW, { ...WROW, until: '2026-11-12' }], extended), base, today });
  assert.ok(tooFar.some(line => line.startsWith('RATCHET_UNTIL_LATER:sample.p2')), tooFar.join('|'));
  const stranger = checkRatchet({ current: withPacks([{ ...PROW, until: '2027-02-01' }, { ...WROW, until: '2026-11-09' }], extended), base, today });
  assert.ok(stranger.some(line => line.startsWith('RATCHET_UNTIL_LATER:sample.p1')), 'a row whose packs did not move cannot move');
  // the second extension of the same pack
  const base2 = withPacks([PROW, { ...WROW, until: '2026-11-09' }], extended);
  const twice = checkRatchet({ current: withPacks([PROW, { ...WROW, until: '2026-11-12' }], { ...PACKS, 'W-GATE': { due: '2026-11-12', extendedBy: 'D-18' } }), base: base2, today });
  assert.ok(twice.some(line => line.startsWith('RATCHET_DUE_EXTENDED_TWICE:W-GATE')), twice.join('|'));
  assert.deepEqual(checkRatchet({ current: base2, base: base2, today }), [], 'the extended state itself is stable');
  // 11/28 control lean: the one card that may move an already extended pack, to 2027-01-31 at most; the rows that wait for it follow
  const CARD = '11/28 中控 lean';
  const ctlPacks = { ...PACKS, 'W-GATE': { due: '2027-01-31', extendedBy: CARD } };
  assert.deepEqual(checkRatchet({ current: withPacks([PROW, { ...WROW, until: '2027-01-31' }], ctlPacks), base: base2, today }), [], 'control extension of an already extended pack is legal');
  const ctlLate = checkRatchet({ current: withPacks([PROW, { ...WROW, until: '2027-02-01' }], { ...PACKS, 'W-GATE': { due: '2027-02-01', extendedBy: CARD } }), base: base2, today });
  assert.ok(ctlLate.some(line => line.startsWith('RATCHET_DUE_EXTENDED_TWICE:W-GATE')), 'past 2027-01-31 the control card does not apply');
  const ctlTwice = checkRatchet({ current: withPacks([PROW, { ...WROW, until: '2027-01-31' }], ctlPacks), base: withPacks([PROW, { ...WROW, until: '2027-01-31' }], ctlPacks), today });
  assert.deepEqual(ctlTwice, [], 'the extended state itself is stable');
  // a base without package data (the initial pin) is not a comparison
  assert.deepEqual(checkRatchet({ current: base, base: { ...base, packages: undefined }, today }), []);
});

// ---------- the F number of a multi-action route ----------
test('multi-action routes: the registry holds ONE F per route; a row keeps its own F and names the registry one in registryFlow (checked both ways)', () => {
  const registry = {
    flows: ['F030', 'F031', 'F061', 'F063', 'F081', 'F105'].map(id => ({ id })),
    entries: [{ kind: 'route', key: 'ANY /api/item-action', flow: 'F030', file: 'a.mjs' }, { kind: 'route', key: 'ANY /api/social', flow: 'F061', file: 'b.mjs' },
      { kind: 'route', key: String.raw`ANY re:^\/api\/ro\/agents\/(\d+)\/ownership\/commands$`, flow: 'F105', file: 'c.mjs' }],
  };
  const equip = { ...ROW, id: 'sample.equip', match: { action: 'equip' }, flow: 'F031', registryFlow: 'F030' };
  const shop = { ...ROW, id: 'shop.buy', path: '/api/ro/agents/:id/ownership/commands', match: { action: 'service_shop_buy' }, flow: 'F081', registryFlow: 'F105' };
  const enter = { ...ROW, id: 'svc.enter', path: '/api/ro/agents/:id/ownership/commands', match: { action: 'service_enter' }, flow: 'F105' };
  const chat = { ...ROW, id: 'social.chat', path: '/api/social', match: { action: 'chat' }, flow: 'F061' };
  const emotion = { ...ROW, id: 'social.emotion', path: '/api/social', match: { action: 'emotion' }, flow: 'F063', registryFlow: 'F061' };
  const isPlayer = (path, method) => method === 'POST' && ['/api/item-action', '/api/social', '/api/ro/agents/1/ownership/commands'].includes(path);
  const check = rows => checkRegistry(rows, registry, { isPlayerCommandRoute: isPlayer });
  assert.deepEqual(check([ROW, equip, chat, emotion, enter, shop]), []);
  assert.ok(check([ROW, { ...equip, registryFlow: undefined }]).some(line => line.startsWith('ROW_FLOW:sample.equip')), 'F031 is on no route entry and the row does not say which F the registry holds');
  assert.ok(check([ROW, { ...equip, registryFlow: 'F061' }]).some(line => line.startsWith('ROW_FLOW:sample.equip')), 'registryFlow must be the F the registry route carries');
  assert.ok(check([enter, { ...shop, registryFlow: undefined }]).some(line => line.startsWith('ROW_FLOW:shop.buy')), 'a regex route entry is compared too');
  assert.ok(check([ROW, { ...equip, flow: 'F777' }]).some(line => line.startsWith('ROW_FLOW_UNKNOWN:sample.equip')), 'a row F that is not a flow of the registry');
  assert.ok(check([{ ...ROW, registryFlow: 'F031' }]).some(line => line.startsWith('ROW_REGISTRYFLOW_STRAY:sample.use')), 'registryFlow on a row that is alone on its route');
  assert.ok(check([ROW, { ...equip, registryFlow: 'F031' }]).some(line => line.startsWith('ROW_REGISTRYFLOW_STRAY:sample.equip')), 'registryFlow equal to the row F says nothing');
  const noFlows = { entries: registry.entries };
  assert.deepEqual(checkRegistry([ROW, equip, chat, emotion, enter, shop], noFlows, { isPlayerCommandRoute: isPlayer }), [], 'a registry without the flows list (old copy) skips only the existence check');
  const untriaged = { ...registry, entries: [{ kind: 'route', key: String.raw`ANY re:^\/api\/ro\/agents\/(\d+)\/ownership\/commands$`, flow: 'UNTRIAGED' }] };
  assert.ok(checkRegistry([enter], untriaged, { isPlayerCommandRoute: isPlayer }).some(line => line.startsWith('ROW_FLOW:svc.enter')), 'UNTRIAGED never matches (GUARD+ cleared it)');
});
test('A4 verdict logic: each of the two detectors (a read after the result, the fixture IDLE_REPEAT_READ verdict) fails on its own', async () => {
  const stub = result => createRealEnv({ kinds: KINDS, commandPage: async () => ({ pressed: [], streams: 1, resultSeen: true, afterResult: [], violations: [], errors: [], ...result }) });
  await passes(checkA4(ROW, EXAMPLES, stub({})));
  await fails(checkA4(ROW, EXAMPLES, stub({ afterResult: [{ t: 11500, method: 'GET', path: '/api/state', origin: 'idle', event: 'sse:command' }] })), 'A4_REFRESH:');
  await fails(checkA4(ROW, EXAMPLES, stub({ violations: [{ code: 'IDLE_REPEAT_READ', endpoint: 'GET /api/state', count: 2 }] })), 'A4_REFRESH:');
  await fails(checkA4(ROW, EXAMPLES, stub({ resultSeen: false })), 'A4_RESULT:');
});
test('A4 on a hunt row: its CONFIRMED row is the route receipt and the arrival ends it; a page that settles on the receipt, or never on the arrival, fails A4_RESULT', async () => {
  const HUNT = { ...ROW, id: 'sample.hunt', native: 'hunt' }, SPLIT = 'ops/ro-stack/dashboard/state-delta-commands.js';
  const bad = (from, to) => createRealEnv({ kinds: KINDS, pageFiles: { [SPLIT]: source => mutateText(source, from, to) } });
  await passes(checkA4(HUNT, EXAMPLES, real));
  await fails(checkA4(HUNT, EXAMPLES, bad("const routeReceipt = row => row?.status === 'CONFIRMED'", "const routeReceipt = row => false && row?.status === 'CONFIRMED'")), 'A4_RESULT:');
  await fails(checkA4(HUNT, EXAMPLES, bad('row.seq > state.closedThrough) return;', 'row.seq > 0) return;')), 'A4_RESULT:');
  const stub = receipts => createRealEnv({ kinds: KINDS, commandPage: async () => ({ resultSeen: true, receipts, afterResult: [], violations: [] }) });
  await passes(checkA4(HUNT, EXAMPLES, stub(['ACCEPTED', 'ACCEPTED'])));
  await fails(checkA4(HUNT, EXAMPLES, stub(['ACCEPTED', 'CONFIRMED'])), 'A4_RESULT:');
});
