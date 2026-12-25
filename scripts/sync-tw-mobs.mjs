// G8L-211 TW monsters: the Web side of Native tools/tw-monsters (one source: plan.csv + tw_monsters.json -> db/import/mob_db_tw.yml).
// Writes, from the Native tree, the two Web tables every later batch only re-runs:
//   docs/project-control/odin-rbl-tw-npc.json  mob: id -> look file (data/sprite/몬스터/<file>.spr/.act; many ids may share one look)
//   docs/ro-asset-index/monsters.json          one zh-Hant entry per TW id (TW name by character conversion; "TW" prefix only when
//                                              an RO monster already has the same name, as 3932 TW蠍子, owner 12/16 #880)
// Existing TW entries are kept as they are (names the owner already saw) while their plan row keeps the same TW monster; an id the
// plan re-skins (G8L-211 12/18: reuse ids, new TW monster on the same RO pair) gets the new look and name; ids Native retired go away.
// Usage: node scripts/sync-tw-mobs.mjs <native tree> [--check]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TW_NPC_PATH, TW_MOB_RANGES, isTwMobId } from './lib/odin-rbl-tw.mjs';

const MONSTERS_PATH = 'docs/ro-asset-index/monsters.json';
// Legacy's own monster table: an id it already names is a kRO monster Legacy draws, not a free TW id (Native may only have it commented out)
const LEGACY_MONSTERS = 'ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js';
export const legacyMobIds = (text) => new Set([...text.matchAll(/^\s*(\d+)\s*:/gm)].map((m) => Number(m[1])));

// plan.csv is plain CSV written by Python csv (no quoting in practice; a quoted cell is still read right)
export function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const cells = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur); rows.push(cells);
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// The 14 TalesWeaver heroes who come for a hunting character (Native db/import/mob_db_tw_heroes.yml, 22280-22293 in the order of their boxes
// 60101-60114; look tw_<TW character id>, made by Native tools/tw-monsters/twhero.py). No plan row and on no map.
export const HEROES = [[2000000, '路西安'], [2000001, '波里斯'], [2000002, '麥克斯明'], [2000003, '希培林'], [2000007, '美菈'], [2000008, '蒂琪愛兒'], [2000009, '伊絲萍'],
  [2000010, '娜雅特蕾依'], [2000004, '喬書亞'], [2000005, '蘭吉艾'], [2000006, '伊扎克'], [2000011, '雅娜逸絲'], [2000012, '克蘿愛'], [2000013, '貝雅']];

// the TW monster (enemyCharacter) a monsters.json entry was written for by this script; null for any other entry
export function planEntry(e) {
  const m = /^d_monster_inittab enemyCharacter (\d+) .*G8L-211/.exec(e.provenance?.[0]?.sourcePath ?? '');
  return m ? Number(m[1]) : null;
}

// mob_db_tw.yml: Id / AegisName / Name of each entry
export function readTwMobDb(text) {
  const out = new Map(); let cur = null;
  for (const line of text.split(/\r?\n/)) {
    let m;
    if ((m = /^  - Id: (\d+)\s*$/.exec(line))) out.set(Number(m[1]), (cur = { id: Number(m[1]) }));
    else if (cur && (m = /^    (AegisName|Name): (.+?)\s*$/.exec(line))) cur[m[1] === 'Name' ? 'name' : 'aegis'] = m[2];
  }
  return out;
}

export function build(native, repo) {
  const db = readTwMobDb(readFileSync(join(native, 'db/import/mob_db_tw.yml'), 'utf8'));
  const plan = parseCsv(readFileSync(join(native, 'tools/tw-monsters/plan.csv'), 'utf8'));
  const look = new Map();
  for (const r of plan) {
    const id = Number(r.mob_id);
    if (db.has(id) && !look.has(id)) look.set(id, { file: r.look, zh: r.tw_zh, tw: r.tw_id });
  }
  const heroFile = 'db/import/mob_db_tw_heroes.yml', heroes = existsSync(join(native, heroFile)) ? readTwMobDb(readFileSync(join(native, heroFile), 'utf8')) : new Map();
  if (heroes.size && heroes.size !== HEROES.length) throw new Error(`${heroFile}: ${heroes.size} heroes, ${HEROES.length} looks`);
  [...heroes].sort(([a], [b]) => a - b).forEach(([id, row], i) => { db.set(id, row); look.set(id, { file: `tw_${HEROES[i][0]}`, zh: HEROES[i][1], tw: HEROES[i][0], hero: true }); });
  const legacy = legacyMobIds(readFileSync(join(repo, LEGACY_MONSTERS), 'utf8'));
  for (const id of db.keys()) {
    if (!look.has(id)) throw new Error(`mob ${id} has no plan row`);
    if (legacy.has(id)) throw new Error(`mob ${id} is already a Legacy monster (${LEGACY_MONSTERS}): renumber it in Native tools/tw-monsters/tw_monsters.json idRemap`);
    if (!isTwMobId(id)) throw new Error(`mob ${id} outside ${JSON.stringify(TW_MOB_RANGES)}`);
  }
  const twnpc = JSON.parse(readFileSync(join(repo, TW_NPC_PATH), 'utf8'));
  const mob = { ...(twnpc.mob ?? {}) };
  for (const [id, l] of look) mob[id] = l.file;
  const monsters = JSON.parse(readFileSync(join(repo, MONSTERS_PATH), 'utf8'));
  // retired: a TW plan entry whose id Native no longer defines (its look row in odin-rbl-tw-npc.json goes with it)
  const retired = new Set(monsters.entries.filter((e) => !db.has(e.mobId) && planEntry(e)).map((e) => e.mobId));
  monsters.entries = monsters.entries.filter((e) => !retired.has(e.mobId));
  for (const id of retired) delete mob[id];
  twnpc.mob = Object.fromEntries(Object.entries(mob).sort(([a], [b]) => Number(a) - Number(b)));
  const have = new Set(monsters.entries.map((e) => e.mobId));
  // RO names: every entry that is not a TW id (TW ids may share a name with each other: one look, several RO pairs)
  const roNames = new Set(monsters.entries.filter((e) => !db.has(e.mobId)).flatMap((e) => [e.canonicalZhHant, e.zhHantName]));
  const today = new Date().toISOString().slice(0, 10);
  for (const [id, l] of [...look].sort(([a], [b]) => a - b)) {
    const d = db.get(id);
    if (have.has(id)) { // kept as it is, except an AegisName Native cut to 23 characters (R5: mob.cpp:5149 warns on longer ones)
      const e = monsters.entries.find((x) => x.mobId === id);
      if (l.hero || planEntry(e) === Number(l.tw)) {
        if (e.aegisName !== d.aegis) { e.aliases = e.aliases.map((a) => (a === e.aegisName ? d.aegis : a)); e.aegisName = e.internalName = d.aegis; }
        continue;
      }
    }
    const zh = roNames.has(l.zh) ? `TW${l.zh}` : l.zh;
    const at = monsters.entries.findIndex((x) => x.mobId === id); // re-skinned id: the new entry takes the old one's place
    monsters.entries.splice(at < 0 ? monsters.entries.length : at, at < 0 ? 0 : 1, {
      mobId: id, aegisName: d.aegis, internalName: d.aegis, zhHantName: zh, canonicalZhHant: zh, enName: d.name,
      aliases: [d.name, d.aegis, zh], translationStatus: 'verified-zh-hant', assetStatus: 'missing', verificationGrade: 'B',
      provenance: [
        { tier: 1, sourceType: 'talesweaver-client', sourcePath: l.hero ? `character ${l.tw} (Native tools/tw-monsters/twhero.py)` : `d_monster_inittab enemyCharacter ${l.tw} (zh-Hant by character conversion, G8L-211 tools/tw-monsters/plan.csv${zh === l.zh ? '' : '; TW prefix: an RO monster has the same name'})`, verifiedAt: today },
        { tier: 2, sourceType: 'rathena', sourcePath: l.hero ? heroFile : 'db/import/mob_db_tw.yml', verifiedAt: today },
      ],
    });
  }
  return { [TW_NPC_PATH]: JSON.stringify(twnpc, null, 1) + '\n', [MONSTERS_PATH]: JSON.stringify(monsters, null, 2) + '\n' };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('sync-tw-mobs.mjs')) {
  const [native, flag] = process.argv.slice(2);
  const repo = process.cwd();
  let stale = 0;
  for (const [rel, text] of Object.entries(build(native, repo))) {
    const cur = readFileSync(join(repo, rel), 'utf8');
    if (cur === text) continue;
    if (flag === '--check') { console.log('STALE', rel); stale = 1; } else { writeFileSync(join(repo, rel), text); console.log('WROTE', rel); }
  }
  process.exit(stale);
}
