// G8L-211 weapon-fill: every way the weapon/shield coverage can rot must turn scripts/lib/ro-showcase-weapon-coverage.mjs red.
// Each mutant edits a deep copy of the real manifest / coverage / private-asset record and must produce a problem that names the break
// (inputs: missing key, null/empty/0 values, and the prototype keys toString / __proto__ / constructor as body or view ids).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWeaponCoverage, loadShowcaseCoverage, WEAPON_VIEWS, SHIELD_IDS, SHIELD_NAMES } from './lib/ro-showcase-weapon-coverage.mjs';

const real = loadShowcaseCoverage();
const firstKey = (obj) => Object.keys(obj)[0];
const view = 2, body = firstKey(real.manifest.equipment.weaponByView[view]);
const noneKey = firstKey(real.coverage.weapon.none[view]);
const shieldName = SHIELD_NAMES[2], shieldNone = firstKey(real.coverage.shield.none[2]);
const ownShield = Object.keys(real.manifest.equipment.shield[shieldName]).find((key) => Object.values(real.manifest.equipment.shield[shieldName][key]).some((s) => s.src.includes('/shield-')));
const sheetOf = (m) => Object.values(m.manifest.equipment.weaponByView[view][body])[0];
const recordRow = (m) => m.record.files.find((row) => sheetOf(m).src.includes(row.path));

const MUTANTS = [
  ['a drawn weapon view x body entry is deleted', /weapon 2 × .*沒圖也沒列原廠無/, (m) => { delete m.manifest.equipment.weaponByView[view][body]; }],
  ['a whole weapon view is gone from the manifest', /weapon 16 × .*沒圖也沒列原廠無/, (m) => { delete m.manifest.equipment.weaponByView[16]; }],
  ['weaponByView is gone', /沒圖也沒列原廠無/, (m) => { delete m.manifest.equipment.weaponByView; }],
  ['a 原廠無 row is deleted', /weapon 2 × .*沒圖也沒列原廠無/, (m) => { delete m.coverage.weapon.none[view][noneKey]; }],
  ['a 原廠無 view is gone', /沒圖也沒列原廠無/, (m) => { delete m.coverage.weapon.none[view]; }],
  ['a body key is both drawn and 原廠無', /有圖又列原廠無/, (m) => { m.coverage.weapon.none[view][body] = 'x'; }],
  ['a 原廠無 row has an empty reason', /原廠無沒寫缺的路徑／原因/, (m) => { m.coverage.weapon.none[view][noneKey] = ''; }],
  ['a 原廠無 row has a null reason', /原廠無沒寫缺的路徑／原因/, (m) => { m.coverage.weapon.none[view][noneKey] = null; }],
  ['a 原廠無 row has a 0 reason', /原廠無沒寫缺的路徑／原因/, (m) => { m.coverage.weapon.none[view][noneKey] = 0; }],
  ['a 原廠無 row is for a key that is no body', /非身體鍵/, (m) => { m.coverage.weapon.none[view].toString = 'x'; }],
  ['a 原廠無 row for a view Legacy has not', /多餘的 24/, (m) => { m.coverage.weapon.none[24] = {}; }],
  ['the coverage forgets a Legacy view', /coverage.weapon.views 與 Legacy 表不符/, (m) => { m.coverage.weapon.views = m.coverage.weapon.views.filter((id) => id !== 30); }],
  ['the coverage names a view Legacy has not', /coverage.weapon.views 與 Legacy 表不符/, (m) => { m.coverage.weapon.views.push(24); }],
  ['the coverage has no shield ids', /coverage.shield.ids 與 Legacy 表不符/, (m) => { delete m.coverage.shield.ids; }],
  ['a shield entry is deleted', /shield 2 × .*沒圖也沒列原廠無/, (m) => { delete m.manifest.equipment.shield[shieldName][ownShield]; }],
  ['a shield 原廠無 row is deleted', /shield 2 × .*沒圖也沒列原廠無/, (m) => { delete m.coverage.shield.none[2][shieldNone]; }],
  ['a whole shield kind is gone', /shield 4 × .*沒圖也沒列原廠無/, (m) => { delete m.manifest.equipment.shield.mirrorShield; }],
  ['a shield is both drawn and 原廠無', /有圖又列原廠無/, (m) => { m.coverage.shield.none[2][ownShield] = 'x'; }],
  ['a body key is gone from manifest.body (its 原廠無 row is then stray)', /非身體鍵/, (m) => { delete m.manifest.body[noneKey]; }],
  ['manifest.body is empty', /沒有任何身體鍵/, (m) => { m.manifest.body = {}; }],
  ['a sheet has no frameCounts', /frameCounts 不是八方向/, (m) => { delete sheetOf(m).frameCounts; }],
  ['a sheet has 7 directions', /frameCounts 不是八方向/, (m) => { sheetOf(m).frameCounts.pop(); }],
  ['a sheet has a 0 frame count', /frameCounts 不是八方向/, (m) => { sheetOf(m).frameCounts[0] = 0; }],
  ['a sheet has no anchors', /anchors 不是八方向/, (m) => { delete sheetOf(m).anchors; }],
  ['a weapon entry has no sheets', /沒有任何動作圖/, (m) => { m.manifest.equipment.weaponByView[view][body] = {}; }],
  ['a sheet has no src', /不在 private-assets 清單/, (m) => { delete sheetOf(m).src; }],
  ['a PNG is missing from the private-asset record', /不在 private-assets 清單/, (m) => { m.record.files = m.record.files.filter((row) => row !== recordRow(m)); m.record.fileCount -= 1; }],
  ['a record sha256 no longer matches the manifest ?v=', /\?v= 與清單 sha256 不符/, (m) => { recordRow(m).sha256 = `${'0'.repeat(16)}${recordRow(m).sha256.slice(16)}`; }],
  ['a record sha256 is not hex', /sha256 不是 64 位十六進位/, (m) => { recordRow(m).sha256 = 'nothex'; }],
  ['a record row has 0 bytes', /bytes 不是正整數/, (m) => { recordRow(m).bytes = 0; }],
  ['a record row has no bytes', /bytes 不是正整數/, (m) => { delete recordRow(m).bytes; }],
  ['the record fileCount is wrong', /fileCount/, (m) => { m.record.fileCount += 1; }],
  ['the record totalBytes is wrong', /totalBytes/, (m) => { m.record.totalBytes += 1; }],
  ['the record lists a path twice', /重複路徑/, (m) => { m.record.files.push({ ...m.record.files[0] }); m.record.fileCount += 1; m.record.totalBytes += m.record.files[0].bytes; }],
  ['the record lists a PNG no manifest sheet uses', /沒有任何 manifest 引用/, (m) => { m.record.files.push({ ...m.record.files[0], path: 'orphan.png' }); m.record.fileCount += 1; m.record.totalBytes += m.record.files[0].bytes; }],
  ['the record is empty', /不在 private-assets 清單/, (m) => { m.record.files = []; m.record.fileCount = 0; m.record.totalBytes = 0; }],
  // G8L-211 R2: the katar's swing trail (weaponTrailByView) is held to the same record
  ['a trail entry has no weapon drawn', /有刀光沒有武器圖/, (m) => { const trail = m.manifest.equipment.weaponTrailByView[16]; m.manifest.equipment.weaponTrailByView[16] = { ...trail, toString: Object.values(trail)[0] }; }],
  ['a trail sheet is not in the private-asset record', /刀光|weapon trail 16 .* 不在 private-assets 清單/, (m) => { const sheet = Object.values(Object.values(m.manifest.equipment.weaponTrailByView[16])[0])[0]; m.record.files = m.record.files.filter((row) => !sheet.src.includes(row.path)); m.record.fileCount = m.record.files.length; m.record.totalBytes = m.record.files.reduce((sum, row) => sum + row.bytes, 0); }],
  ['a trail sheet has a wrong ?v=', /weapon trail 16 .* 的 \?v= 與清單 sha256 不符/, (m) => { const sheet = Object.values(Object.values(m.manifest.equipment.weaponTrailByView[16])[0])[0]; sheet.src = sheet.src.replace(/v=[0-9a-f]{16}/, 'v=0000000000000000'); }],
];

test('control: the real data is green', () => {
  assert.deepEqual(checkWeaponCoverage(structuredClone(real)).slice(0, 10), []);
  assert.deepEqual(WEAPON_VIEWS.length + SHIELD_IDS.length, 33);
});

for (const [name, expected, edit] of MUTANTS) {
  test(`mutant: ${name}`, () => {
    const data = structuredClone(real);
    edit(data);
    const problems = checkWeaponCoverage(data);
    assert.ok(problems.length > 0, 'the mutant must turn the check red');
    assert.ok(problems.some((line) => expected.test(line)), `expected ${expected}, got ${problems.slice(0, 3).join(' | ')}`);
  });
}
