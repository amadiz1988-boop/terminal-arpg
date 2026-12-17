// G8L-211 TT-W: B1-B3 over the generated Native notify fields, synchronized from the Native branch HEAD.
// What runs on real code:
//   - B1 on the page's own maps: NATIVE_FIELDS and KNOWN_NOT_DRAWN do not overlap, every model path is in MODEL_CELLS;
//   - B2 on every pinned or drawn key the page knows: one value pushed through the REAL relay -> project -> merge -> dirty cells;
//   - the legacy group `notify-fields` is true only while app.js does not apply pushed fields through StateApply.
// Prefixes: B1_UNMAPPED: B1_BOTH: B2_EXTRA_CELL: B2_FETCH: B3_BYTES: STALE_LEGACY:
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRealPage } from './lib/g211-tt/page.mjs';
import { createRealEnv, checkB1, checkB2, checkB3 } from './lib/g211-tt/runner.mjs';
import { readRepo } from './lib/g211-tt/dashboard-slice.mjs';
import { MAX_FRAME_BYTES } from './g211-notify-fixtures.mjs';
import { FIELD_GROUPS } from './g211-tt/registers.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const { StateApply } = createRealPage();
const { NATIVE_FIELDS, KNOWN_NOT_DRAWN, MODEL_CELLS } = StateApply;
const copy = new URL('../docs/g211/native-contract/notify-fields.json', import.meta.url);

test('B1 on the page maps: no key is both drawn and known-not-drawn; every model path has a cell rule', () => {
  const failures = checkB1([...Object.keys(NATIVE_FIELDS), ...Object.keys(KNOWN_NOT_DRAWN)], { NATIVE_FIELDS, KNOWN_NOT_DRAWN });
  for (const [key, paths] of Object.entries(NATIVE_FIELDS)) for (const path of paths)
    if (!Object.hasOwn(MODEL_CELLS, path)) failures.push(`B1_UNMAPPED:${key} -> ${path} has no entry in MODEL_CELLS`);
  assert.deepEqual(failures, []);
});

test('B2 on every key the page knows: only that key\'s cells turn dirty; a known-not-drawn key marks nothing; 0 fetches', async () => {
  // near / notice remain designed. sk is replayed from pinned Native SkillFeed/Notifier through both consumers and browser UI.
  const designed = new Set(['near', 'notice']);
  const keys = [...Object.keys(NATIVE_FIELDS), ...Object.keys(KNOWN_NOT_DRAWN)].filter(key => !designed.has(key));
  // DECISIONS.md:1875: the closed table follows the pinned Native keys plus drawn extensions (LOOK-CONTRACT §4.2).
  const { fields } = JSON.parse(readFileSync(copy, 'utf8'));
  const expected = [...new Set([...fields.map(field => field.key), ...Object.keys(NATIVE_FIELDS)])].filter(key => !designed.has(key));
  assert.equal(keys.length, expected.length, 'the page covers the pinned Native keys and its drawn extensions exactly');
  assert.deepEqual([...keys].sort(), expected.sort());
  const failures = await checkB2(keys.map(key => ({ key, shape: null })), createRealEnv());
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('B1: command watermark and destination metadata are explicitly known-not-drawn, with no invented cell', () => {
  assert.match(KNOWN_NOT_DRAWN.closedThrough ?? '', /command|指令/i, 'B1_UNMAPPED:closedThrough is a command-bus watermark, not a visible value');
  assert.match(KNOWN_NOT_DRAWN.dest ?? '', /destination|目的地|目標/i, 'B1_UNMAPPED:dest is destination metadata with no current cell');
  for (const key of ['closedThrough', 'dest']) assert.equal(Object.hasOwn(NATIVE_FIELDS, key), false, `B1_BOTH:${key} metadata must not invent a drawn cell`);
});

test('B1 / B3 on the pinned notify-fields.json - pending until TT-N pins it (ratchet deadline in registers.mjs)', () => {
  if (!existsSync(copy)) { console.log('NOTE: docs/g211/native-contract/notify-fields.json is pending (TT-N): B1 key list and B3 worst-case sizes are not measured'); return; }
  const { fields } = JSON.parse(readFileSync(copy, 'utf8'));
  const b1 = checkB1(fields.map(field => field.key), { NATIVE_FIELDS, KNOWN_NOT_DRAWN });
  const b3 = checkB3(fields.map(({ key, worstBytes }) => ({ key, worstBytes })), { frame: MAX_FRAME_BYTES });
  assert.deepEqual(b1, [], b1.join(' | '));
  // the group is legacy: sizes TT-N has not measured yet are tolerated, a measured size over the cap is not
  const hard = b3.filter(line => !line.endsWith('worst case not measured'));
  assert.deepEqual(hard, [], hard.join(' | '));
});

test('legacy group notify-fields: true while app.js does not apply pushed fields through StateApply', () => {
  const app = playerPageSource().replaceAll('\r\n', '\n');
  const applies = /StateApply\./.test(app);
  assert.equal(applies, false, 'STALE_LEGACY:notify-fields app.js now uses StateApply: delete the group from FIELD_GROUPS (the keys must pass B1-B3)');
  assert.deepEqual(FIELD_GROUPS.map(group => group.scope), ['notify-fields']);
});
