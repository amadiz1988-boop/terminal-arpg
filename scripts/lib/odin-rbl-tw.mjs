// G8L-211 TW NPC looks (user 12/06): TalesWeaver characters converted to RO .spr/.act (E:/ghost-island-research/talesweaver-assets/tools/tw2ro.py)
// are one more client root beside the Korean one (scripts/lib/odin-rbl-kr.mjs): ro-client-full/tw-dec2026 holds data/sprite/npc/tw_*.spr/.act,
// its MANIFEST-TW.csv (path,size,sha256) and the license note. Its rows only fill names the other roots lack.
// Which class id names which sprite is the npcidentity row Legacy's DB.init merges into MonsterTable (DBManager.js:669-697); the eye does not
// run DB.init (odin-rbl-stage.mjs installLookTables), so the rows are TW_NPC_PATH, merged here for the generator's getBodyPath (closure npcBodyPath)
// and handed to the stage through scope.tables.npc for the page's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { sha256 } from './odin-rbl-assets.mjs';
import { cp949Latin1 } from './odin-rbl-kr.mjs';

export const TW_DIR = 'tw-dec2026';
export const TW_NPC_PATH = 'docs/project-control/odin-rbl-tw-npc.json';
// Native NPC_RANGE3 (src/map/npc.hpp:937, :1579-1580 JT_NEW_NPC_3RD_END 19999) and Legacy DB.isNPC (DBManager.js:1161-1170, `< 19999`): the
// official ids end at 13002; 19000-19998 is ours (player 19000-19099, npc 19100-19399, idle variants 19400-19998).
export const TW_ID_MIN = 19000, TW_ID_MAX = 19998;

// The id -> sprite name rows (lower-case ASCII, so the key is the name: rblKey). `4_…_w` = 原廠路人的走路版（原檔名加 _w，會生活的城鎮用）
export function readTwNpcs(repo) {
  const { npc } = JSON.parse(readFileSync(join(repo, TW_NPC_PATH), 'utf8'));
  for (const [id, name] of Object.entries(npc)) {
    if (!(Number(id) >= TW_ID_MIN && Number(id) <= TW_ID_MAX) || !/^(tw_[0-9a-z_]+|\d_[0-9a-z_]+_w)$/.test(name)) throw new Error(`bad TW NPC row ${id}: ${name}`);
  }
  return npc;
}

// G8L-211 TW monsters (12/16): mob id -> data/sprite/몬스터/<name>.spr/.act, the same MonsterTable merge as the npc rows (Native
// tools/tw-monsters/tw_monsters.json, db/import/mob_db_tw.yml). The ids sit where Legacy DB.isMonster (DBManager.js:1180) and Native
// mob.cpp:5126 (MIN/MAX_MOB_DB, MIN/MAX_MOB_DB2) both take a monster, so no head layer: batches 0-1 in 1001-3999, from batch 2 on (R5, 12/17)
// in 20021-20833 / 20852-22300 (Legacy's 20834-20851 is not a monster).
export const TW_MOB_RANGES = Object.freeze([[1001, 3999], [20021, 20833], [20852, 22300]]);
export const isTwMobId = (id) => TW_MOB_RANGES.some(([lo, hi]) => Number(id) >= lo && Number(id) <= hi);
export function readTwMobs(repo) {
  const { mob = {} } = JSON.parse(readFileSync(join(repo, TW_NPC_PATH), 'utf8'));
  for (const [id, name] of Object.entries(mob)) {
    if (!isTwMobId(id) || !/^tw_[0-9a-z_]+$/.test(name)) throw new Error(`bad TW mob row ${id}: ${name}`);
  }
  return mob;
}

// Adds the TW rows whose key the manifest lacks and folds MANIFEST-TW.csv into manifest.sha256 / count, as addKoreanRows does.
export function addTwRows(manifest, clientRoot) {
  const root = join(clientRoot, TW_DIR);
  const bytes = readFileSync(join(root, 'MANIFEST-TW.csv'));
  let added = 0;
  for (const line of bytes.toString('utf8').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const [path, size, sha] = line.split(',');
    manifest.count++;
    const key = rblKey(cp949Latin1(path) ?? path); // Legacy asks for 몬스터 as its cp949 bytes (addKoreanRows); ASCII paths are unchanged
    if (manifest.rows.has(key)) continue;
    manifest.rows.set(key, { path, safe: null, source: TW_DIR, size: Number(size), sha256: sha, winner: true, file: join(root, ...path.split('/')) });
    added++;
  }
  manifest.sha256 = sha256(Buffer.from([manifest.sha256, sha256(bytes)].join('\n')));
  return { added };
}
