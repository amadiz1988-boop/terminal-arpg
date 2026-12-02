// G8L-211 G4: our 2D paperdoll (ops/ro-stack/dashboard/appearance-paperdoll.mjs, the select / equipment / ranking actor) against Legacy's own
// EntityRender on one page, pixel by pixel. Legacy draws its own paperdoll the same way: SpriteRenderer.bind2DContext + entity.renderEntity()
// on a 2D canvas (vendor/rbl/UI/Components/Equipment/EquipmentCommon.js:766, CharSelect/CharSelectCommon.js:1161). The oracle is the vendored
// 00018f7 tree (locked by test-g211-legacy-parity-lock.mjs); the sprites are synthetic, one per role, written as SPR/ACT for Legacy and as an
// A0 pack for us (scripts/lib/legacy-parity-paperdoll.mjs). A pixel differs when any RGBA channel differs by more than `tolerance` (2).
// A cell that differs today is registered in docs/g211/legacy-parity.json knownDiffs with its exact count, for U4 to fix: it is not given a
// wider tolerance, and a cell may neither start differing nor change its count without a reviewed edit of that list
// (scripts/legacy-parity-record.mjs --write re-measures it). The same page runs the iOS flush model (legacy-parity-page.mjs) and the static
// scan (legacy-parity-flush-scan.mjs) lists the code shapes that model catches; neither fixes anything here.
// Borrowed from: scripts/test-g211-rbl-vendor.mjs (vendored tree served to a browser), scripts/lib/charselect-paperdoll-case.mjs (paperdoll case).
import assert from 'node:assert/strict';
import test from 'node:test';
import parity from '../docs/g211/legacy-parity.json' with { type: 'json' };
import { scanDashboard } from './lib/legacy-parity-flush-scan.mjs';
import { FLUSH_TINT, cases, flushCases, loadParity, measureCases, measureFlush, openParityPage, synthetic } from './lib/legacy-parity-paperdoll.mjs';

const LIST = cases(), KNOWN = new Map(parity.knownDiffs.map(d => [d.cell, d]));
// The list may only shrink (U4 fixes); these are the counts recorded by G4 (REPORT: known differences).
const CEILING = { cells: 90, pixels: 90390 };

async function onPage(sets, work) {
  const page = await openParityPage();
  try {
    await loadParity(page.page, sets);
    const rows = await work(page.page);
    assert.deepEqual(page.errors, [], 'no page error, console error or missing file');
    return rows;
  } finally { await page.close(); }
}

void test('G4 coverage: body, hair, the three headgear slots, robe, weapon and shield stand in all 8 directions; walk and attack too', () => {
  const stand = role => [0, 1, 2, 3, 4, 5, 6, 7].every(dir => LIST.some(c => c.action === 'stand' && c.dir === dir && c.layers.includes(role) && c.layers.length <= 2));
  for (const role of ['body', 'hair', 'headTop', 'headMid', 'headBottom', 'robe', 'weapon', 'shield']) assert.ok(stand(role), role);
  assert.ok(LIST.some(c => c.action === 'walk') && LIST.some(c => c.action === 'attack'));
  assert.equal(new Set(LIST.map(c => c.id)).size, LIST.length);
});

void test('G4 parity: every cell equals Legacy within the tolerance, or differs exactly as legacy-parity.json knownDiffs records', { timeout: 180000 }, async () => {
  const rows = await onPage(synthetic(), page => measureCases(page, LIST, { tolerance: parity.tolerance }));
  assert.equal(rows.length, LIST.length);
  const wrong = [];
  for (const row of rows) {
    if (!(row.legacyPixels > 0 && row.oursPixels > 0)) wrong.push(`${row.id}: drew nothing (Legacy ${row.legacyPixels}, ours ${row.oursPixels})`);
    const known = KNOWN.get(row.id);
    const got = row.diff ? `${row.diff} px, max ${row.maxDelta}` : 'equal';
    const want = known ? `${known.diffPixels} px, max ${known.maxDelta}` : 'equal';
    if (got !== want) wrong.push(`${row.id}: ${got}, registered ${want}`);
  }
  assert.deepEqual(wrong, [], `${wrong.length} cells off the record (a fixed cell is removed from knownDiffs; a new difference is a reviewed edit)`);
  assert.deepEqual([...KNOWN.keys()].filter(cell => !rows.some(row => row.id === cell)), [], 'every registered cell is measured');
});

void test('G4 record: the tolerance is 2 and the known list only shrinks; every entry names a listed cause', () => {
  assert.equal(parity.tolerance, 2);
  assert.ok(parity.knownDiffs.length <= CEILING.cells, `${parity.knownDiffs.length} cells`);
  assert.ok(parity.knownDiffs.reduce((n, d) => n + d.diffPixels, 0) <= CEILING.pixels);
  for (const d of parity.knownDiffs) {
    assert.ok(d.diffPixels > 0 && d.causes.length > 0 && d.causes.every(cause => cause in parity.causes), d.cell);
    assert.match(d.cell, /^[a-zA-Z+]+\|(stand|walk|attack)\|[0-7]$/);
  }
});

void test('G4 iOS flush model: Legacy loses nothing; our tinted layers lose exactly what legacy-parity.json iosFlush records', { timeout: 120000 }, async () => {
  const rows = await onPage(synthetic({ tint: FLUSH_TINT }), page => measureFlush(page, flushCases(), { tolerance: parity.tolerance }));
  assert.deepEqual(parity.iosFlush.tint, FLUSH_TINT);
  for (const row of rows) assert.ok(row.legacy.pixels > 0, `${row.id}: Legacy drew`);
  assert.deepEqual(rows.map(row => ({ cell: row.id, legacyLost: row.legacy.diff, oursLost: row.ours.diff })), parity.iosFlush.cells);
  assert.ok(parity.iosFlush.cells.every(c => c.legacyLost === 0), 'the model never drops a pixel of Legacy (it caches per frame, SpriteRenderer.js:323-350)');
  assert.ok(parity.iosFlush.cells.find(c => c.cell === 'body|stand|0').oursLost === 0, 'control: an untinted layer has no scratch canvas');
});

void test('G4 iOS flush scan: the dashboard code shapes that rewrite a canvas after drawing from it are the listed ones, none more', () => {
  assert.deepEqual(scanDashboard().map(v => `${v.file}|${v.fn}|${v.canvas}`), parity.iosFlush.staticViolations.map(v => `${v.file}|${v.fn}|${v.canvas}`));
  for (const v of parity.iosFlush.staticViolations) assert.match(v.assessment, /^(confirmed|candidate)/, v.fn);
});
