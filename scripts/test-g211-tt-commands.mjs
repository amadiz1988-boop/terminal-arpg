// G8L-211 TT-W: A1-A4 over the command table. A WIRED row runs the whole suite through its real entry (runRow); a LEGACY row runs
// A4 (PK-G 12/16: no read after the result; listed failures only, scripts/no-polling-allowlist.mjs A4_LEGACY_ALLOWLIST), and every row whose route goes through the shared admission wrapper is probed there (A1 at the admission
// layer, with the real createItemActionAdmission): a body without a valid commandId is refused 422 `invalid_command_id`, marked
// 'invalid', with 0 SQL and without calling the operation. Prefixes: A1_* A2_* A2B_* A3_* A4_* ENTRY_MISSING:.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createItemActionAdmission, isPlayerCommandRoute } from '../ops/ro-stack/item-action-admission.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { COMMAND_EXAMPLES } from './g211-tt/command-examples.mjs';
import { entryFactoryFor } from './g211-tt/entries.mjs';
import { createRealEnv, checkA1, runRow, concretePath } from './lib/g211-tt/runner.mjs';
import { reasonTextSource } from './lib/g211-tt/reason-text.mjs';
import { A4_LEGACY_ALLOWLIST } from './no-polling-allowlist.mjs';

class HttpError extends Error {
  constructor(statusCode, message, retryAfter = 0, publicCode = '', admission = '') {
    super(message); this.statusCode = statusCode; this.retryAfter = retryAfter; this.publicCode = publicCode;
    if (admission) this.admission = admission;
  }
}
// The real admission wrapper in front of an operation that must never run for an invalid body.
const admissionOnly = ({ db }) => {
  const admission = createItemActionAdmission({ HttpError, now: () => 0 });
  const operation = async () => { await db.sql('SELECT 1'); throw new Error('the operation ran for an invalid body'); };
  return {
    async submit({ account, path, body }) {
      try { const reply = await admission(account, body, operation, path); return { status: reply.status, data: reply.data }; }
      catch (error) { return { status: error.statusCode, data: { code: error.publicCode || error.message }, mark: error.admission }; }
    },
  };
};

const kinds = (() => {
  const file = JSON.parse(readFileSync(new URL('../docs/g211/native-contract/reason-codes.json', import.meta.url), 'utf8'));
  return Object.fromEntries([...Object.entries(file.admission), ...Object.entries(file.codes), ...Object.entries(file.pushOnly)].map(([code, entry]) => [code, entry.kind]));
})();

test('A1 at the shared admission layer: every command route refuses an invalid body with 0 SQL (real createItemActionAdmission)', async () => {
  const probed = COMMAND_TABLE.filter(row => isPlayerCommandRoute(concretePath(row.path), row.method));
  // fix3 F6: no row-count floor (49) - a legal RETIRE of a probed row must not turn this red. The invariant is: every row is behind the wrapper except the explicit exceptions.
  assert.ok(probed.length > 0, 'ANCHOR: the admission wrapper covers no row at all');
  const failures = [];
  for (const row of probed) failures.push(...await checkA1(row, COMMAND_EXAMPLES[row.id], admissionOnly));
  assert.deepEqual(failures, [], failures.join('\n'));
  // the rows outside the wrapper are only the two that do not carry a commandId today (config save, character release); they may leave the table, nothing else may stay outside
  assert.deepEqual(COMMAND_TABLE.filter(row => !probed.includes(row)).map(row => row.id).filter(id => !['char.release', 'config.save'].includes(id)), []);
});

test('every wired row runs A1-A4 through its real entry; every legacy row runs A4 (its other reasons are measured by test-g211-tt-table)', { timeout: 900_000 }, async () => {
  assert.equal(reasonTextSource, 'ReasonText', 'C1_TEXT: command checks must use the single generated ReasonText, even before rows are wired');
  const env = createRealEnv({ kinds });
  const wired = COMMAND_TABLE.filter(row => row.status === 'wired');
  const failures = [];
  for (const row of COMMAND_TABLE) failures.push(...await runRow(row, COMMAND_EXAMPLES[row.id], env, entryFactoryFor(row)));
  assert.deepEqual(failures, [], failures.join('\n'));
  // an entry for a row that left the table or became wired is never stale-checked by runRow: it must be deleted
  const legacyIds = new Set(COMMAND_TABLE.filter(row => row.status !== 'wired').map(row => row.id));
  assert.deepEqual(A4_LEGACY_ALLOWLIST.map(entry => entry.key).filter(key => !legacyIds.has(key.slice(key.indexOf(':') + 1))), []);
  console.log(`A1-A4: ${wired.length} wired rows run, ${COMMAND_TABLE.length - wired.length} legacy rows run A4 (reason text source: ${reasonTextSource})`);
});

test('legacy A4: a failure outside the allow table is red with its own text, a listed one passes, a fixed or expired entry is red', async () => {
  const row = COMMAND_TABLE.find(r => r.status !== 'wired');
  const page = (over) => ({ commandPage: async () => ({ resultSeen: true, afterResult: [], violations: [], ...over }) });
  const env = { ...createRealEnv({ kinds }), ...page({ afterResult: [{ method: 'GET', path: '/api/state' }] }) };
  const ex = COMMAND_EXAMPLES[row.id], day = { today: '2026-12-16' };
  const entry = { key: `A4_REFRESH:${row.id}`, cls: '②', reason: 'r', pkg: 'PK-X', until: '2027-01-15' };
  assert.deepEqual(await runRow(row, ex, env, null, { a4Allow: [], ...day }), [`A4_REFRESH:${row.id} read after the result: GET /api/state`]);
  assert.deepEqual(await runRow(row, ex, env, null, { a4Allow: [entry], ...day }), []);
  assert.equal((await runRow(row, ex, env, null, { a4Allow: [{ ...entry, key: 'A4_REFRESH:other.row' }], ...day })).length, 1, 'an entry of another row does not cover this one');
  assert.match((await runRow(row, ex, { ...env, ...page({}) }, null, { a4Allow: [entry], ...day }))[0], /^A4_ALLOW:allow-stale::/);
  assert.ok((await runRow(row, ex, env, null, { a4Allow: [entry], today: '2027-01-16' })).some(line => line.startsWith('A4_ALLOW:allow-expired::')));
  assert.ok((await runRow(row, ex, env, null, { a4Allow: [{ ...entry, until: '2027-01-31' }], ...day })).some(line => line.startsWith('A4_ALLOW:allow-invalid::')));
  assert.deepEqual(await runRow({ ...row, status: 'wired' }, ex, env, null), [`ENTRY_MISSING:${row.id} no entry adapter for ${JSON.stringify(row.entry)}`], 'a wired row still needs its entry');
});
