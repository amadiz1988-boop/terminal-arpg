// G8L-211 W-NEXTDEST (PLAN §1.3 "CONFIRMED 帶值", §4.5; Native PR #90 receipt): a CONFIRMED world_map_teleport carries
// result_json {"nextMap","prevMap"} = the value this command set. The t:"command" frame / GET view carries exactly those two keys and
// nothing else of that column (the column also holds the teleport fence marker of every other teleport row, which never leaves the DB).
import test from 'node:test';
import assert from 'node:assert/strict';
import { STATIC_RECEIPT_ACTIONS, commandViewSql, buildCommandView, buildCommandFrame, parseCommandViewRows } from '../ops/ro-stack/command-result-push.mjs';

const ID = '11111111-2222-4333-8444-555555555555';
const row = (extra = {}) => ({ commandId: ID, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: 'NEXT_DESTINATION_SET',
  expectedRevision: 41, resultingRevision: 42, confirmedAt: 1792000000000, ...extra });

test('world_map_teleport is a receipt action', () => {
  assert.ok(STATIC_RECEIPT_ACTIONS.includes('world_map_teleport'));
});

test('SQL: the column is projected to the two keys inside the database; the raw result_json of a teleport row is never selected', () => {
  const sql = commandViewSql({ ids: [ID], charId: 7, accountId: 3 });
  const receipt = sql.slice(sql.indexOf('HEX(COALESCE(') , sql.indexOf(' FROM persistent_agent_command'));
  assert.match(receipt, /WHEN c\.action='world_map_teleport' THEN/, 'its own branch');
  assert.match(receipt, /JSON_EXTRACT\(c\.result_json,'\$\.nextMap'\)/);
  assert.match(receipt, /JSON_EXTRACT\(c\.result_json,'\$\.prevMap'\)/);
  assert.match(receipt, /THEN CASE WHEN JSON_VALID\(c\.result_json\) THEN CASE WHEN JSON_EXTRACT\(/, 'JSON_EXTRACT only runs for a valid document (nested CASE, not AND): a non-JSON column cannot fail the SELECT');
  assert.ok(!/JSON_VALID\(c\.result_json\) AND/.test(receipt), 'no AND (evaluation order is not promised)');
  const plain = receipt.match(/WHEN c\.action IN \(([^)]*)\) THEN c\.result_json/);
  assert.ok(plain, 'the plain whitelist branch is still there');
  assert.ok(!plain[1].includes('world_map_teleport'), 'world_map_teleport is not in the raw-column whitelist');
});

test('view: only nextMap / prevMap strings reach the frame, whatever else the column holds', () => {
  const raw = JSON.stringify({ nextMap: 'pay_fild04', prevMap: 'prt_fild08', tpMarker: { x: 1, y: 2 }, resultingRevision: 9 });
  const view = buildCommandView(row(), raw);
  assert.deepEqual(view.receipt, { nextMap: 'pay_fild04', prevMap: 'prt_fild08' });
  const { frame } = buildCommandFrame(view, { epoch: 'e', ts: 1, mt: 1 });
  assert.deepEqual(frame.command.receipt, { nextMap: 'pay_fild04', prevMap: 'prt_fild08' });
});

test('view: a marker-only column, a non-object, or wrong types give no receipt (the command row alone says the result)', () => {
  assert.equal(buildCommandView(row(), JSON.stringify({ tpMarker: { x: 1 } })).receipt, null);
  assert.equal(buildCommandView(row(), '"text"').receipt, null);
  assert.equal(buildCommandView(row(), '').receipt, null);
  assert.equal(buildCommandView(row(), JSON.stringify({ nextMap: 5, prevMap: { a: 1 } })).receipt, null);
  assert.deepEqual(buildCommandView(row(), JSON.stringify({ nextMap: 'pay_fild04', prevMap: 7 })).receipt, { nextMap: 'pay_fild04' });
});

test('view: other actions are unchanged (a full receipt where the GET always had one, none elsewhere)', () => {
  const shop = buildCommandView(row({ action: 'service_shop_buy' }), JSON.stringify({ a: 1, b: { c: 2 } }));
  assert.deepEqual(shop.receipt, { a: 1, b: { c: 2 } });
  assert.equal(buildCommandView(row({ action: 'stop_farm' }), JSON.stringify({ nextMap: 'x' })).receipt, null);
});

test('rows: the SQL output of the projection parses back (HEX of the projected object)', () => {
  const projected = JSON.stringify({ nextMap: 'pay_fild04', prevMap: null });
  const line = [ID, 7, 'world_map_teleport', 41, 'CONFIRMED', 'NEXT_DESTINATION_SET', 42, 1792000000000, Buffer.from(projected).toString('hex')].join('\t');
  const [hit] = parseCommandViewRows(line);
  assert.deepEqual(buildCommandView(hit.row, hit.raw).receipt, { nextMap: 'pay_fild04' });
});
