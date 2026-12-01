// G8L-211 weapon-fill gate: every Legacy WeaponTable view / ShieldTable id x every manifest.body key is "drawn" or "原廠無"; anything else is red.
// The expected ids are the keys of roBrowser src/DB/Items/WeaponTable.js (views 1-23, 25-30; 24 = WeaponType.LAST has no entry) and
// src/DB/Items/ShieldTable.js (1-4). With RO_ROBROWSER_ROOT set the lists are also read straight from that snapshot and must match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWeaponCoverage, loadShowcaseCoverage, WEAPON_VIEWS, SHIELD_IDS } from './lib/ro-showcase-weapon-coverage.mjs';
import { weaponTableViews, shieldTableIds } from './lib/ro-showcase-job-bodies.mjs';

const check = checkWeaponCoverage, load = loadShowcaseCoverage;

test('every WeaponTable view and ShieldTable id x every body key is drawn or listed 原廠無', () => {
  const data = load(), problems = check(data);
  assert.deepEqual(problems.slice(0, 20), []);
  const bodies = Object.keys(data.manifest.body).length;
  assert.equal(bodies, 98);
  const none = Object.values(data.coverage.weapon.none).reduce((sum, rows) => sum + Object.keys(rows).length, 0);
  assert.equal(Object.values(data.manifest.equipment.weaponByView).reduce((sum, rows) => sum + Object.keys(rows).length, 0) + none, WEAPON_VIEWS.length * bodies);
});

test('the expected ids are the ones Legacy tables name (needs RO_ROBROWSER_ROOT)', { skip: !process.env.RO_ROBROWSER_ROOT && 'RO_ROBROWSER_ROOT not set' }, async () => {
  assert.deepEqual(await weaponTableViews(process.env.RO_ROBROWSER_ROOT), WEAPON_VIEWS);
  assert.deepEqual(await shieldTableIds(process.env.RO_ROBROWSER_ROOT), SHIELD_IDS);
});
