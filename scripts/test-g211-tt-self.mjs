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
import { verifyManifest, compareWithNative } from './lib/g211-tt/pins.mjs';
import { checkRowComplete, checkLegacyEvidence, checkRegistry, checkWiredNotInAllowlist } from './lib/g211-tt/table-model.mjs';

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
const REPLACE_DEDUPE = "if (prior && prior.status === command.status && (prior.reasonCode ?? null) === (command.reasonCode ?? null)) {";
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
    pageOptions: { mutateDelta: source => mutateText(source, REPLACE_DEDUPE, 'if (false) {') } })), 'A3_DUP:');
});
test('A4: a page that re-reads after a result fails A4_REFRESH; the real page reads nothing in 5 virtual seconds', async () => {
  await passes(checkA4(ROW, EXAMPLES, real));
  await fails(checkA4(ROW, EXAMPLES, createRealEnv({ kinds: KINDS,
    pageOptions: { afterDeliver: ({ ctx }) => ctx.setTimeout(() => ctx.fetch('/api/state'), 100) } })), 'A4_REFRESH:');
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
const ctx = { cells: new Set(['inv', 'weight', 'skills']), owners: new Set(['J1', 'RETIRE']), today: '2026-10-20' };
const LEGACY = { ...ROW, id: 'sample.legacy', status: 'legacy', until: '2026-11-17', legacy: ['not-gated', 'no-native-result'] };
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
test('RATCHET_WIRED_IN_ALLOWLIST: a wired row cannot still wait for Native', () => {
  const allowlist = [{ site: 'dashboard.mjs::dispatch>route[/api/item-action]::call:queueItemAction' }];
  assert.ok(checkWiredNotInAllowlist([ROW], allowlist).some(line => line.startsWith('RATCHET_WIRED_IN_ALLOWLIST:')));
  assert.deepEqual(checkWiredNotInAllowlist([ROW], []), []);
  assert.deepEqual(checkWiredNotInAllowlist([ROW], null), []);
});
const registers = (over = {}) => ({ fields: [{ scope: 'notify-fields', status: 'legacy', until: '2026-11-13', legacy: ['app-not-applying'] }],
  codes: [{ scope: 'c1-text', status: 'legacy', until: '2026-11-10', legacy: ['no-reason-text'] }], pending: [{ file: 'notify-fields.json', until: '2026-10-30' }],
  serverOnly: ['claim_agent'], ...over });
const BASE = snapshotOf([LEGACY, { ...LEGACY, id: 'sample.two', until: '2026-11-17' }, ROW], registers());
const keepWith = (rows, regs = registers()) => snapshotOf(rows, regs);
test('RATCHET: legacy count only goes down, deadlines only earlier, reasons only fewer, never wired->legacy, new rows wired', () => {
  const today = '2026-10-20';
  assert.deepEqual(checkRatchet({ current: BASE, base: BASE, today }), []);
  const prefix = (current, text) => assert.ok(checkRatchet({ current, base: BASE, today }).some(line => line.startsWith(text)), text);
  prefix(keepWith([LEGACY, { ...LEGACY, id: 'sample.two' }, ROW, { ...LEGACY, id: 'sample.three' }]), 'RATCHET_NEW_LEGACY:');
  prefix(keepWith([{ ...ROW, status: 'legacy', until: '2026-11-17', legacy: ['not-gated'] }, LEGACY, { ...LEGACY, id: 'sample.two' }].filter(Boolean)), 'RATCHET_DOWNGRADE:');
  prefix(keepWith([{ ...LEGACY, until: '2026-11-18' }, { ...LEGACY, id: 'sample.two' }, ROW]), 'RATCHET_UNTIL_LATER:');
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
    { kind: 'route', key: String.raw`ANY re:^\/api\/ro\/agents\/(\d+)\/ownership\/commands$`, flow: 'UNTRIAGED' }] };
  const rows = [ROW, { ...ROW, id: 'svc.enter', path: '/api/ro/agents/:id/ownership/commands', flow: 'F105' }];
  const isPlayer = (path, method) => method === 'POST' && (path === '/api/item-action' || path === '/api/ro/agents/1/ownership/commands' || path === '/api/new-thing');
  assert.deepEqual(checkRegistry(rows, registry, { isPlayerCommandRoute: isPlayer }), [], 'a regex entry covers the generic route; an UNTRIAGED regex entry does not demand an F number');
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
