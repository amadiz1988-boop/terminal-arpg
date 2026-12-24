// G8L-211 sync-tw-mobs.mjs on a tiny fixture: kept id keeps its name, re-skinned id (same mob id, new TW monster) gets the new look
// and name in place (TW prefix only on an RO name clash), retired id goes from both tables, new id is appended.
// Usage: node scripts/test-tw-mob-sync.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HEROES, build } from './sync-tw-mobs.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'sync-tw-mobs-'));
const put = (rel, text) => { mkdirSync(join(tmp, rel, '..'), { recursive: true }); writeFileSync(join(tmp, rel), text); };
const prov = (tw) => [{ tier: 1, sourcePath: `d_monster_inittab enemyCharacter ${tw} (zh-Hant by character conversion, G8L-211 tools/tw-monsters/plan.csv)` }];
const entry = (mobId, tw, zh) => ({ mobId, aegisName: `TW_A_${mobId}`, internalName: `TW_A_${mobId}`, zhHantName: zh, canonicalZhHant: zh, aliases: [], provenance: prov(tw) });
put('n/db/import/mob_db_tw.yml', ['3001', '3002', '3004'].map((i) => `  - Id: ${i}\n    AegisName: TW_A_${i}\n    Name: TW A ${i}\n`).join(''));
put('n/tools/tw-monsters/plan.csv', 'map,ro_id,ro_count,tw_id,mob_id,add,merged,skills,look,tw_zh,kind\n'
  + 'm1,1002,5,2100001,3001,5,,,tw_a,甲,field\nm1,1007,5,2100009,3002,5,,,tw_new,波利,field\nm2,1007,5,2100010,3004,5,,,tw_c,丙,field\n');
put('r/ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js', '  1002: 1,\n');
put('r/docs/project-control/odin-rbl-tw-npc.json', JSON.stringify({ npc: {}, mob: { 3001: 'tw_a', 3002: 'tw_b', 3003: 'tw_gone' } }));
put('r/docs/ro-asset-index/monsters.json', JSON.stringify({ entries: [entry(1002, 0, '波利'), entry(3001, 2100001, '甲'), entry(3002, 2100002, '乙'), entry(3003, 2100003, '丁')] }));
put('r/x', '');
const out = build(join(tmp, 'n'), join(tmp, 'r'));
// the heroes: the 14 of their own file, in the order of their boxes; a second run changes nothing
put('n/db/import/mob_db_tw_heroes.yml', HEROES.map((_, i) => `  - Id: ${22280 + i}\n    AegisName: TW_HERO_${i}\n    Name: TW H${i}\n`).join(''));
const withHeroes = build(join(tmp, 'n'), join(tmp, 'r'));
for (const [rel, text] of Object.entries(withHeroes)) put(`r/${rel}`, text.replaceAll(/"verifiedAt": "[^"]+"/g, '"verifiedAt": "2000-01-01"'));
const again = build(join(tmp, 'n'), join(tmp, 'r'));
rmSync(tmp, { recursive: true, force: true });
const mob = JSON.parse(out['docs/project-control/odin-rbl-tw-npc.json']).mob;
const ent = JSON.parse(out['docs/ro-asset-index/monsters.json']).entries;
const fails = [];
const eq = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
eq('looks', mob, { 3001: 'tw_a', 3002: 'tw_new', 3004: 'tw_c' });
eq('ids in order', ent.map((e) => e.mobId), [1002, 3001, 3002, 3004]);
eq('kept name', ent[1].zhHantName, '甲');
eq('re-skinned name (RO clash -> TW prefix)', [ent[2].zhHantName, ent[2].canonicalZhHant], ['TW波利', 'TW波利']);
eq('re-skinned source', /enemyCharacter 2100009 /.test(ent[2].provenance[0].sourcePath), true);
eq('new name', ent[3].zhHantName, '丙');
const heroMob = JSON.parse(withHeroes['docs/project-control/odin-rbl-tw-npc.json']).mob, heroEnt = JSON.parse(withHeroes['docs/ro-asset-index/monsters.json']).entries.slice(4);
eq('heroes: looks', [heroMob[22280], heroMob[22284], heroMob[22293], heroMob[3001], Object.keys(heroMob).length], ['tw_2000000', 'tw_2000007', 'tw_2000013', 'tw_a', 17]);
eq('heroes: names', heroEnt.map((e) => [e.mobId, e.zhHantName]), HEROES.map(([, zh], i) => [22280 + i, zh]));
eq('heroes: kept as they are', JSON.parse(again['docs/ro-asset-index/monsters.json']).entries.at(-1).provenance[0].verifiedAt, '2000-01-01');
for (const f of fails) console.log('FAIL', f);
console.log('test-tw-mob-sync:', fails.length ? 'FAIL' : 'PASS');
process.exit(fails.length ? 1 : 0);
