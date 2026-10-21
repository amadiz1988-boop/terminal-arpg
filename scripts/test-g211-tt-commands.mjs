// G8L-211 TT-W: A1-A4 over the command table. A WIRED row runs the whole suite through its real entry (runRow); a LEGACY row has
// nothing to run yet, but every row whose route goes through the shared admission wrapper is probed there (A1 at the admission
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
  return Object.fromEntries([...Object.entries(file.codes), ...Object.entries(file.pushOnly)].map(([code, entry]) => [code, entry.kind]));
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

test('every wired row runs A1-A4 through its real entry; legacy rows are measured by test-g211-tt-table', async () => {
  assert.equal(reasonTextSource, 'ReasonText', 'C1_TEXT: command checks must use the single generated ReasonText, even before rows are wired');
  const env = createRealEnv({ kinds });
  const wired = COMMAND_TABLE.filter(row => row.status === 'wired');
  const failures = [];
  for (const row of wired) failures.push(...await runRow(row, COMMAND_EXAMPLES[row.id], env, entryFactoryFor(row)));
  assert.deepEqual(failures, [], failures.join('\n'));
  console.log(`A1-A4: ${wired.length} wired rows run, ${COMMAND_TABLE.length - wired.length} legacy rows (reason text source: ${reasonTextSource})`);
});
