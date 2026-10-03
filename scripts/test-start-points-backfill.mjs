// Bounded test for the 48-point backfill classification (no database).
import assert from 'node:assert/strict';
import { classifyCharacter, parseStatpointTable, statCost, START_POINTS, GRANT_KEY, planBackfill, executeBackfill } from './backfill-start-status-points.mjs';

const table = parseStatpointTable('Level: 1\n    Points: 48\n  - Level: 2\n    Points: 51\n  - Level: 10\n    Points: 82\n', '');
const base = { class: 0, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, granted: 0 };
let checks = 0;
assert.equal(statCost(1), 0); assert.equal(statCost(2), 2); assert.equal(statCost(12), 23); checks += 3;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 0 }, table).status, 'MISSING_48'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 2, status_point: 3 }, table).status, 'MISSING_48'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 48 }, table).status, 'ALREADY_NATIVE'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 2, str: 5, status_point: 43 }, table).status, 'ALREADY_NATIVE'); checks += 1; // 8 spent + 43 = 51
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 20 }, table).status, 'PARTIAL'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 90 }, table).status, 'ABOVE_NATIVE'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 0, granted: 1 }, table).status, 'ALREADY_GRANTED'); checks += 1;
assert.equal(classifyCharacter({ ...base, class: 4008, base_level: 1, status_point: 0 }, table).status, 'SKIP_TRANSCENDENT'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 99, status_point: 0 }, table).status, 'UNKNOWN_LEVEL'); checks += 1;
assert.equal(START_POINTS, 48); assert.equal(GRANT_KEY, 'renewal_start_status_points_48'); checks += 2;
// Plan: deterministic candidate set with current and target status_point; online skipped.
const rows = [
  { ...base, char_id: 9, base_level: 1, status_point: 0, online: 0 },
  { ...base, char_id: 3, base_level: 2, status_point: 3, online: 0 },
  { ...base, char_id: 5, base_level: 1, status_point: 0, online: 1 },
  { ...base, char_id: 7, base_level: 1, status_point: 48, online: 0 },
  { ...base, char_id: 8, base_level: 1, status_point: 0, online: 0, granted: 1 }];
const plan = planBackfill(rows, table);
assert.deepEqual(plan.candidates.map(c => [c.charId, c.statusPoint, c.targetStatusPoint]), [[3, 3, 51], [9, 0, 48]]);
assert.deepEqual(plan.skippedOnline.map(c => c.charId), [5]);
assert.equal(planBackfill([...rows].reverse(), table).candidateSetSha256, plan.candidateSetSha256); checks += 3;
assert.notEqual(planBackfill([{ ...rows[0], status_point: 1 }, ...rows.slice(1)], table).candidateSetSha256, plan.candidateSetSha256); checks += 1;
// Fake DB: unique grant key, compare-and-set, readback.
function fakeDb(state) {
  const grants = new Set(state.grants ?? []); let tx = null;
  return { state, grants, async beginTransaction() { tx = { grants: new Set(grants), chars: structuredClone(state.chars) }; },
    async commit() { tx = null; }, async rollback() { grants.clear(); tx.grants.forEach(g => grants.add(g)); state.chars = tx.chars; tx = null; },
    async query(sql, args) {
      if (sql.startsWith('INSERT INTO web_character_grants')) { if (grants.has(args[0])) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); grants.add(args[0]); return [{}]; }
      if (sql.startsWith('UPDATE')) { const c = state.chars[args[1]]; if (!c || c.online || c.status_point !== args[2]) return [{ affectedRows: 0 }]; c.status_point = args[0]; return [{ affectedRows: 1 }]; }
      if (sql.startsWith('SELECT')) { const c = state.chars[args[1]]; return [[{ status_point: c.status_point, granted: grants.has(args[1]) ? 1 : 0 }]]; }
      throw new Error('unexpected ' + sql);
    } };
}
await assert.rejects(executeBackfill(fakeDb({ chars: {} }), plan, { confirmSet: plan.candidateSetSha256 }), /authorization/); checks += 1;
await assert.rejects(executeBackfill(fakeDb({ chars: {} }), plan, { confirmSet: 'x', authorization: 'G104-REL-0001' }), /confirm-set/); checks += 1;
const db = fakeDb({ chars: { 3: { status_point: 3, online: 0 }, 9: { status_point: 1, online: 0 } } }); // 9 changed after dry run
const run = await executeBackfill(db, plan, { confirmSet: plan.candidateSetSha256, authorization: 'G104-REL-0001' });
assert.deepEqual(run.written, [3]); assert.equal(run.failed[0].charId, 9); assert.equal(db.state.chars[9].status_point, 1);
assert.equal(db.grants.has(9), false, 'failed compare-and-set rolls back the grant');
assert.deepEqual(run.readback, [{ charId: 3, expected: 51, statusPoint: 51, granted: true, ok: true }]); assert.equal(run.readbackOk, false); checks += 5;
const again = await executeBackfill(db, plan, { confirmSet: plan.candidateSetSha256, authorization: 'G104-REL-0001' });
assert.deepEqual(again.written, []); assert.equal(db.state.chars[3].status_point, 51, 'never applied twice'); checks += 2;
assert.equal(planBackfill([{ ...rows[1], status_point: 51, granted: 1 }], table).candidates.length, 0); checks += 1;
console.log('START_POINTS_BACKFILL_PASS checks=' + checks);
