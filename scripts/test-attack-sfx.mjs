import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sandbox = { globalThis: null };
sandbox.globalThis = sandbox;
vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/attack-sfx.js', import.meta.url), 'utf8'), sandbox);
const { createWeaponSfxResolver } = sandbox.GhostIslandAttackSfx;
const index = JSON.parse(readFileSync(new URL('../docs/ro-asset-index/equipment.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const byId = new Map(index.entries.map((entry) => [entry.itemId, entry]));
const asset = (item) => byId.get(item.itemId);
const hand = (itemId, aegisName, name) => [{ slot: 'rightHand', itemId, aegisName, name }];
const ASSASSIN = 12;

// G8L-226: 沙漠風暴 (Sandstorm, id 13035) has no dagger/knife/短劍 name hint, so only weaponType identifies it.
assert.equal(byId.get(13035).weaponType, 'Dagger');
assert.equal(createWeaponSfxResolver(asset)(hand(13035, 'Sandstorm', '沙漠風暴'), ASSASSIN), 'dagger');
assert.equal(createWeaponSfxResolver(null)(hand(13035, 'Sandstorm', '沙漠風暴'), ASSASSIN), 'fist');
// Weapon type wins over a misleading name.
assert.equal(createWeaponSfxResolver(null)([{ slot: 'rightHand', weaponType: 'Dagger', name: '大劍' }], ASSASSIN), 'dagger');
// Short sword by name still works without an index.
assert.equal(createWeaponSfxResolver(null)(hand(1201, 'Knife_', '短劍 [3]'), ASSASSIN), 'dagger');
// Transient empty equipment keeps the last weapon instead of falling back to fists.
const resolve = createWeaponSfxResolver(null);
assert.equal(resolve(hand(1201, 'Knife_', '短劍 [3]'), ASSASSIN), 'dagger');
assert.equal(resolve([], ASSASSIN), 'dagger');
assert.equal(resolve(undefined, ASSASSIN), 'dagger');
// An unmatched weapon after a known one keeps the remembered profile.
assert.equal(resolve(hand(9999, 'Unknown_X', '未知武器'), ASSASSIN), 'dagger');
// Armor only (no right hand) is genuinely bare-handed and clears the memory.
assert.equal(resolve([{ slot: 'armor', itemId: 2301 }], ASSASSIN), 'fist');
assert.equal(resolve([], ASSASSIN), 'fist');
// No information at all: novice-line job fallback, otherwise fist.
assert.equal(createWeaponSfxResolver(null)([], 6), 'dagger');
assert.equal(createWeaponSfxResolver(null)([], ASSASSIN), 'fist');
// G8L-226 follow-up: Katar/Spear/Whip/Book/Knuckle/Revolver/Musical/Huuma have no weapon sound table or wav in
// the repo, rAthena, openkore or terminal-arpg-ro, so they stay on the fallback order (remembered -> job -> fist).
for (const weaponType of ['Katar', '1hSpear', '2hSpear', 'Whip', 'Book', 'Knuckle', 'Revolver', 'Musical', 'Huuma']) {
  const item = [{ slot: 'rightHand', weaponType, name: 'x' }];
  assert.equal(createWeaponSfxResolver(null)(item, ASSASSIN), 'fist', weaponType);
  assert.equal(createWeaponSfxResolver(null)(item, 6), 'dagger', weaponType);
  const keep = createWeaponSfxResolver(null);
  keep(hand(1201, 'Knife_', 'k'), ASSASSIN);
  assert.equal(keep(item, ASSASSIN), 'dagger', weaponType);
}
console.log('attack-sfx tests passed');
