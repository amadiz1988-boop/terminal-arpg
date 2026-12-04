import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { extractStaticMethod } from './ro-rbl-source.mjs';

// Run Legacy's path methods without booting its browser database, renderer or loaders.
const dbUrl = new URL('../../ops/ro-stack/dashboard/vendor/rbl/DB/DBManager.js', import.meta.url);
const source = readFileSync(dbUrl, 'utf8');
export const tables = Object.fromEntries(await Promise.all([
  'JobId', 'ClassTable', 'PaletteTable', 'WeaponJobTable', 'HairIndexTable', 'ItemTable', 'HatTable', 'ShieldTable',
  'WeaponTable', 'WeaponType', 'WeaponTypeExpansion', 'RobeTable', 'WeaponTrailTable', 'MonsterTable', 'PACKETVER',
].map(async name => {
  const [, path] = source.match(new RegExp(`^import ${name} from '([^']+)';`, 'm'));
  return [name, (await import(new URL(path, dbUrl))).default];
})));
const constants = source.match(/^const (?:SexTable|PRIEST_KNUCKLE_INCOMPATIBLE_JOBS|SHIELD_(?:VIEW_\w+_JOBS|ITEM_UNSUPPORTED_JOBS)) = [\s\S]*?;/gm);
// isPlayer..getHeadPath: the body and head paths of every job (G8L-211 A1 rbl-full-closure, scripts/lib/odin-rbl-universe.mjs).
const methods = ['isPlayer', 'isNPC', 'isMercenary', 'isHomunculus', 'getBodyPath', 'getHeadPath', 'isDoram', 'isShieldItem', 'isShield', 'hasJobShieldSprite', 'getShieldViewID', 'getWeaponType', 'getWeaponViewID',
  'getHeadPalPath', 'getBodyPalPath', 'getHatPath', 'getRobePath', 'getRobePathNoSex', 'getWeaponPath', 'getShieldPath',
  'getWeaponTrail', 'getWeaponEffectPath', 'getCartPath', 'isHunter'];
// G8L-211 H6: the hunter set isHunter reads (Engine/MapEngine/Entity.js:154: a falcon only on a hunter), a static field of DB.
const hunters = source.match(/^\tstatic S_JOBS_HUNTER = new Set\(\[[\s\S]*?\]\);/m)[0];
export const DB = runInNewContext(`${constants.join('\n')}\n(class DB { ${hunters}\n${methods.map(name => extractStaticMethod(source, name)).join('\n')} })`, tables);

export function paperdollNames({ repo, jobs, sexes, hairs, manifest }) {
  const equipment = JSON.parse(readFileSync(join(repo, 'docs/ro-asset-index/equipment.json'), 'utf8')).entries;
  const pool = new Set(readFileSync(join(repo, 'docs/ro-asset-index/gacha-costume-pool.tsv'), 'utf8').split(/\r?\n/).slice(1).map(row => Number(row.split('\t')[0])));
  const hats = new Set(), robes = new Set(), weapons = new Set(), shields = new Set();
  for (const { itemId, viewId, type, equipSlot } of equipment) {
    if (type === 'Weapon') weapons.add(itemId);
    if (type === 'Armor' && equipSlot === 'leftHand') { shields.add(itemId); if (viewId > 0) shields.add(viewId); }
    if (/^(?:costume)?head/i.test(equipSlot) && viewId > 0 && (!/^costume/i.test(equipSlot) || pool.has(itemId))) hats.add(viewId);
    if (/^(?:costume)?garment$/i.test(equipSlot) && viewId > 0 && (!/^costume/i.test(equipSlot) || pool.has(itemId))) robes.add(viewId);
  }
  const found = new Set();
  function add(path) {
    if (!path) return;
    const key = rblKey(path);
    if (manifest.rows.has(key)) found.add(key);
  }
  function sprite(path) {
    if (!path) return;
    add(`${path}.act`);
    add(`${path}.spr`);
  }
  for (const sex of sexes) {
    for (const id of hats) sprite(DB.getHatPath(id, sex));
    for (const job of jobs) {
      // rAthena conf/battle/client.conf:19–22.
      for (const hair of hairs) for (let color = 1; color <= 8; color++) add(DB.getHeadPalPath(hair, color, job, sex));
      for (let color = 1; color <= 7; color++) add(DB.getBodyPalPath(job, color, sex));
      for (const id of robes) {
        sprite(DB.getRobePath(id, job, sex));
        sprite(DB.getRobePathNoSex(id, job, sex));
      }
      for (const id of shields) sprite(DB.getShieldPath(id, job, sex));
      for (const id of weapons) {
        for (const view of new Set([id, DB.getWeaponViewID(id), DB.getWeaponType(id, true)])) {
          sprite(DB.getWeaponPath(view, job, sex));
          sprite(DB.getWeaponTrail(view, job, sex));
          sprite(DB.getWeaponEffectPath(view, job, sex));
        }
      }
    }
  }
  return [...found].sort();
}
