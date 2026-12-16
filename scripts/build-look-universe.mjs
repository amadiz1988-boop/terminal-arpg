// Native look universe: every appearance value rAthena can push, derived from Native source and db, never hand-listed.
// scripts/data/ro-player-job-universe.json stays as the World Tree open subset (its generator is unchanged); this file is
// the completeness reference. Each value carries its source file:line.
//   jobs    rAthena src/common/mmo.hpp enum e_job (every id, sentinels *_START/*_END/JOB_MAX* excluded) x sex;
//           single-sex jobs from pc.cpp pc_mapid2jobid `sex?JOB_A:JOB_B`.
//   hair    conf/battle/client.conf min/max_hair_style, hair_color, cloth_color.
//   weapon  pc.cpp update_look LOOK_WEAPON/LOOK_SHIELD send view_id (AliasName nameid, itemdb.cpp) else nameid; the client
//   shield  turns that into a view with roBrowserLegacy getWeaponViewID / getShieldViewID (vendor/rbl/DB/DBManager.js
//           00018f7 :2677 / :2474, run verbatim) over ItemTable merged with client iteminfo ClassNum (lazyInit :640-645).
//   head    pc.cpp pc_set_costume_view: item_db View; mid only if the item has no top, low only if it has no mid/top.
//   robe    same function, Garment / Costume_Garment View. `client` = the view is named in accname / spriterobename
//           (Legacy lazyInit :647-666 merges those into HatTable / RobeTable).
//   monster npc/re/scripts_main.conf (map.cpp map_reloadnpc_sub) load chain: permanent spawns + literal script monster ids.
//   hatfx   src/map/script.hpp enum e_hat_effects ids used by item_db `hateffect HAT_EF_*,true`.
//   model3d (G8L-211 H2) the 3D monsters: every mob_db id (a script spawns any of them by a variable id, as the castles' guardians, Emperium and
//           treasure chests in npc/guild/) whose Legacy body is a Granny model (MonsterTable `<name>.gr2`, drawn by Renderer/Entity/EntityView.js:357-384).
//   npc     (G8L-211 H4) the same load chain: every NPC placed on a map (npc.cpp npc_parsesrcfile: a `map,x,y,dir` script / shop-type /
//           duplicate(...) line) with the sprite it shows, w4's first value: a number or an e_job_types name less JT_ (src/map/npc.hpp;
//           script_constants.hpp export_constant_npc). Floating (-) NPCs, warps and the classes Native's sight never sends (clif_sight.inc
//           npc_shown: JT_WARPNPC, JT_HIDDEN_WARP_NPC, JT_INVISIBLE, JT_FAKENPC) are left out.
//   item    (G8L-211 H3) the floor items a monster drops: mob_db Drops / MvpDrops `- Item: <AegisName>` (each id's first line), sent as
//           clif.cpp client_nameid = itemdb_viewid (AliasName's nameid, as weapon) else the nameid. Items players or scripts drop are not listed.
//   ride    (G8L-211 H6) what a player can ride or bring along: the e_option bits (src/map/status.hpp) Legacy turns into a mount body
//           (RIDING / DRAGON1-5 / WUGRIDER / MADOGEAR -> MountTable), a falcon (FALCON), a wolf (WUG) and a cart (CART1-5), sent as clif.cpp
//           ZC_STATE_CHANGE effectState; carts 0..MAX_CARTS (pc.cpp pc_setcart; src/common/mmo.hpp MAX_CARTS at the PACKETVER in force).
// Client tables (CI has no client): scripts/data/look-universe-client.json, refreshed with --client <ro-client-full root>.
// Usage: node scripts/build-look-universe.mjs [--native <rAthena root>] [--client <ro-client-full>] [--check]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parseJobEnum } from './build-ro-job-universe.mjs';
import { extractStaticMethod } from './lib/ro-rbl-source.mjs';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const LOOK_UNIVERSE_PATH = join(repo, 'scripts/data/look-universe.json');
export const LOOK_CLIENT_PATH = join(repo, 'scripts/data/look-universe-client.json');
const LEGACY_DB = 'ops/ro-stack/dashboard/vendor/rbl/DB/DBManager.js';
export const NATIVE_FILES = {
  enum: 'src/common/mmo.hpp', pc: 'src/map/pc.cpp', itemdb: 'src/map/itemdb.cpp', map: 'src/map/map.cpp',
  script: 'src/map/script.hpp', client: 'conf/battle/client.conf', items: 'db/re/item_db.yml', npc: 'src/map/npc.hpp',
  status: 'src/map/status.hpp', packets: 'src/config/packets.hpp', custom: 'src/custom/defines_pre.hpp', homun: 'src/map/homunculus.hpp',
};
// G8L-211 M1: the companion dbs, each read through its load chain (dbChain).
const COMPANION_DBS = { pet: 'db/pet_db.yml', hom: 'db/homunculus_db.yml', mer: 'db/mercenary_db.yml', elem: 'db/elemental_db.yml' };
const NPC_ROOT = 'npc/re/scripts_main.conf';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
let lastText = null, starts = [];
// 1-based line of an offset; line starts indexed once per text (item_db is ~60k lines, sliced per item it was O(n^2)).
const lineOf = (text, index) => {
  if (text !== lastText) { lastText = text; starts = [0]; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1); }
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= index) lo = mid; else hi = mid - 1; }
  return lo + 1;
};
const at = (file, text, needle) => {
  const i = typeof needle === 'string' ? text.indexOf(needle) : text.search(needle);
  if (i < 0) throw Error(`${file}: rule anchor not found: ${needle}`);
  return `${file}:${lineOf(text, i)}`;
};
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const norm = text => text.replace(/^﻿/, '').replaceAll('\r\n', '\n');

// ---------------------------------------------------------------- Native readers (pure: text in, rows out)
export function jobRows(enumText, pcText) {
  const ids = parseJobEnum(enumText);
  const single = new Map();
  for (const m of pcText.matchAll(/return sex\s*\?\s*(JOB_\w+)\s*:\s*(JOB_\w+);/g)) {
    const where = `${NATIVE_FILES.pc}:${lineOf(pcText, m.index)}`;
    single.set(m[1], { sexes: ['male'], where }); single.set(m[2], { sexes: ['female'], where });
  }
  if (!single.size) throw Error('pc_mapid2jobid sex branch not found');
  const rows = [];
  for (const [name, id] of ids) {
    if (name.startsWith('JOB_MAX') || /_(START|END)$/.test(name)) continue;
    const decl = new RegExp(`^\\s*${name}\\b`, 'm').exec(enumText);
    const s = single.get(name);
    rows.push({ id, const: name, sexes: s?.sexes ?? ['male', 'female'], at: [`${NATIVE_FILES.enum}:${lineOf(enumText, decl.index)}`, ...(s ? [s.where] : [])] });
  }
  return rows.sort((a, b) => a.id - b.id);
}

export function hairRanges(confText) {
  const range = key => {
    const lo = new RegExp(`^min_${key}:\\s*(\\d+)`, 'm').exec(confText), hi = new RegExp(`^max_${key}:\\s*(\\d+)`, 'm').exec(confText);
    if (!lo || !hi) throw Error(`client.conf ${key} range not found`);
    return { min: Number(lo[1]), max: Number(hi[1]), at: [`${NATIVE_FILES.client}:${lineOf(confText, lo.index)}`, `${NATIVE_FILES.client}:${lineOf(confText, hi.index)}`] };
  };
  return { style: range('hair_style'), color: range('hair_color'), cloth: range('cloth_color') };
}

// item_db YAML (rAthena layout: "  - Id:" blocks, 4-space fields, 6-space map entries).
export function parseItems(files) {
  const items = [];
  for (const [file, text] of files) {
    let offset = 0;
    for (const block of text.split(/\n(?=  - Id: )/)) {
      const start = offset; offset += block.length + 1;
      const id = /^\s*- Id: (\d+)/.exec(block)?.[1];
      if (!id) continue;
      const field = k => new RegExp(`\\n    ${k}: ([^\\n]+)`).exec(block)?.[1].trim();
      const locs = /\n    Locations:\n((?: {6}[^\n]*(?:\n|$))+)/.exec(block);
      items.push({ id: Number(id), aegis: field('AegisName'), type: field('Type') ?? 'Etc', view: Number(field('View') ?? 0), alias: field('AliasName'),
        locs: new Set(locs ? [...locs[1].matchAll(/^ {6}(\w+): true/gm)].map(m => m[1]) : []),
        hat: [...block.matchAll(/hateffect\s*\(?\s*(HAT_EF_\w+)\s*,\s*(?:true|1)\b/gi)].map(m => m[1]),
        at: `${file}:${lineOf(text, start + block.indexOf('- Id:'))}` });
    }
  }
  return items; // later files override earlier ids (rAthena import order)
}

export function hatEffectIds(scriptText) {
  const start = scriptText.indexOf('enum e_hat_effects');
  if (start < 0) throw Error('enum e_hat_effects not found');
  const open = scriptText.indexOf('{', start), body = scriptText.slice(open + 1, scriptText.indexOf('};', start));
  const ids = new Map(); let n = -1;
  for (const m of body.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, s => s.replace(/[^\n]/g, ' ')).matchAll(/(HAT_EF_\w+)\s*(?:=\s*(\d+))?/g)) {
    n = m[2] !== undefined ? Number(m[2]) : n + 1;
    ids.set(m[1].toUpperCase(), { id: n, const: m[1], at: `${NATIVE_FILES.script}:${lineOf(scriptText, open + 1 + m.index)}` });
  }
  return ids;
}

// The npc files rAthena loads (map.cpp map_reloadnpc_sub): npc: lines of the import chain, less delnpc:, in name order.
function npcFiles(read) {
  const files = new Set(), dropped = new Set();
  (function walk(conf) {
    const text = read(conf); if (text === null) throw Error(`npc load chain file missing: ${conf}`);
    for (const m of text.matchAll(/^(npc|import|delnpc):\s*(\S+)/gm)) {
      if (m[1] === 'import') walk(m[2]); else (m[1] === 'npc' ? files : dropped).add(m[2]);
    }
  })(NPC_ROOT);
  return [...files].filter(f => !dropped.has(f)).sort(byText);
}

export function monsterRows(read, mobIds) {
  const rows = new Map();
  for (const f of npcFiles(read)) {
    const text = read(f); if (text === null) continue; // rAthena skips a missing npc file with a warning
    text.split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      const t = line.split('\t'), where = `${f}:${i + 1}`;
      if (t.length >= 4 && /^(boss_|miniboss_)?monster$/.test(t[1].trim())) {
        const id = Number(/^\s*(\d+)/.exec(t[3])?.[1]);
        if (id && !rows.has(id)) rows.set(id, { id, kind: 'spawn', at: where });
        else if (id && rows.get(id).kind === 'script') rows.set(id, { id, kind: 'spawn', at: where });
        return;
      }
      for (const m of line.matchAll(/\b(?:monster|areamonster)\b\s*\(?\s*"[^"\n]*"[^;\n]*?"[^"\n]*"\s*,\s*(\d{4,})\s*,/g)) {
        const id = Number(m[1]);
        if (mobIds.has(id) && !rows.has(id)) rows.set(id, { id, kind: 'script', at: where });
      }
    });
  }
  return [...rows.values()].sort((a, b) => a.id - b.id);
}

// G8L-211 H2: mob_db's ids (db/re then db/import, as readNative) whose Legacy body is a .gr2 model; `model` is the lower-case file name EntityView asks for.
export function model3dRows(mobFiles, MonsterTable) {
  const rows = new Map();
  for (const [file, text] of mobFiles) for (const m of text.matchAll(/^ {2}- Id: (\d+)/gm)) {
    const id = Number(m[1]), body = MonsterTable[id];
    if (!rows.has(id) && /\.gr2$/i.test(body ?? '')) rows.set(id, { id, model: body.toLowerCase().slice(0, -4), at: `${file}:${lineOf(text, m.index)}` });
  }
  return [...rows.values()].sort((a, b) => a.id - b.id);
}

// npc.hpp enum e_job_types as a C enum counts: an entry is the previous one + 1 unless it says `= <number>`. JT_ name -> class id.
export function dropRows(mobFiles, byAegis, sent) {
  const rows = new Map();
  for (const [file, text] of mobFiles) for (const m of text.matchAll(/^ {6}- Item: (\S+)/gm)) {
    const it = byAegis.get(m[1]); if (!it) continue; // rAthena skips an unknown drop with a warning (mob.cpp)
    const id = sent(it); if (!rows.has(id)) rows.set(id, { id, at: `${file}:${lineOf(text, m.index)}` });
  }
  return [...rows.values()].sort((a, b) => a.id - b.id);
}

export function npcClassIds(npcHpp, name = 'e_job_types') { // G8L-211 M1: also homunculus.hpp e_homun_classid
  const body = new RegExp(`enum ${name}\\b[^{]*\\{([\\s\\S]*?)\\};`).exec(npcHpp)?.[1];
  if (!body) throw Error(`enum ${name} not found`);
  const ids = new Map();
  let next = 0;
  for (const entry of body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').split(',')) {
    if (!entry.trim()) continue;
    const m = /^\s*(\w+)\s*(?:=\s*(-?\d+))?\s*$/.exec(entry);
    if (!m) throw Error(`npc.hpp e_job_types: unreadable entry ${entry.trim()}`);
    const value = m[2] === undefined ? next : Number(m[2]);
    ids.set(m[1], value);
    next = value + 1;
  }
  return ids;
}
// The classes clif_sight.inc npc_shown never sends (G8L-211 H4), by their e_job_types names.
export const NPC_UNSENT = Object.freeze(['JT_WARPNPC', 'JT_HIDDEN_WARP_NPC', 'JT_INVISIBLE', 'JT_FAKENPC']);
// npc_parsesrcfile (npc.cpp): w1 `map,x,y,dir` (a placed NPC; `-` floats), w2 script / shop-type (case blind) / duplicate(<label>), w4 from the 4th
// tab on. npc_parseview: the sprite is w4 up to a space, '/' or ','; a number (strtol base 0), else a script constant (the NPC ones are
// e_job_types less JT_), else a monster AegisName, else JT_INVISIBLE (a warning; never sent).
const NPC_LINE = /^[^,\t\s]+,\d+,\d+,\d+\t(?:script|shop|cashshop|itemshop|pointshop|marketshop|duplicate\([^)\t]*\))\t[^\t]*\t([^\s/,]*)/i;
export function npcView(view, classIds, mobAegis = new Map()) {
  const sign = view.startsWith('-') ? -1 : 1, digits = view.replace(/^[-+]/, '');
  if (/^0x[0-9a-f]+$/i.test(digits)) return sign * Number.parseInt(digits.slice(2), 16); // strtol base 0
  if (/^0[0-7]+$/.test(digits)) return sign * Number.parseInt(digits, 8);
  if (/^\d+$/.test(digits)) return sign * Number(digits);
  return classIds.get(`JT_${view}`) ?? mobAegis.get(view) ?? classIds.get('JT_INVISIBLE');
}
export function npcRows(read, classIds, mobAegis = new Map()) {
  const unsent = new Set(NPC_UNSENT.map(name => { if (!classIds.has(name)) throw Error(`npc.hpp lacks ${name}`); return classIds.get(name); }));
  const rows = new Map();
  for (const f of npcFiles(read)) {
    const text = read(f); if (text === null) continue; // rAthena skips a missing npc file with a warning
    // A /* */ block is no NPC (rAthena's parser skips comments); its lines stay, so file:line keeps pointing at the source.
    text.replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, '')).split('\n').forEach((line, i) => {
      const m = NPC_LINE.exec(line);
      if (!m) return;
      const id = npcView(m[1], classIds, mobAegis);
      if (!Number.isInteger(id) || id < 0 || unsent.has(id) || rows.has(id)) return;
      rows.set(id, { id, at: `${f}:${i + 1}` });
    });
  }
  return [...rows.values()].sort((a, b) => a.id - b.id);
}

// G8L-211 M1: the companions clif_sight.inc sends (body_kind pet / hom / mer / elem), from each db's load chain. A pet is its mob's class (pet_db
// Mob; status.cpp BL_PET view = mob_get_viewdata) wearing its accessory (EquipItem; status.cpp:9541-9543 itemdb_viewid, else the item: `sent`); a
// homunculus is MER_<Class> / MER_<EvolutionClass> (homunculus.cpp:1515,1555; homunculus.hpp e_homun_classid); a mercenary and an elemental their Id.
export function companionRows(native, byAegis, sent) {
  const homun = npcClassIds(native.homun, 'e_homun_classid');
  const rows = { pet: new Map(), petEquip: new Map(), hom: new Map(), mer: new Map(), elem: new Map() };
  const add = (kind, id, file, text, index) => { if (Number.isInteger(id) && !rows[kind].has(id)) rows[kind].set(id, { id, at: `${file}:${lineOf(text, index)}` }); };
  for (const [file, text] of native.companionFiles.pet) for (const m of text.matchAll(/^ {2}- Mob: (\S+)\n((?: {4,}\S.*\n?)*)/gm)) {
    add('pet', native.mobAegis.get(m[1]), file, text, m.index); // pet.cpp skips a pet whose mob is unknown
    const equip = /^ {4}EquipItem: (\S+)/m.exec(m[2])?.[1], it = equip && byAegis.get(equip);
    if (it) add('petEquip', sent(it), file, text, m.index);
  }
  for (const [file, text] of native.companionFiles.hom) for (const m of text.matchAll(/^(?: {2}- | {4}Evolution)Class: (\S+)/gm)) add('hom', homun.get(`MER_${m[1].toUpperCase()}`), file, text, m.index);
  for (const kind of ['mer', 'elem']) for (const [file, text] of native.companionFiles[kind]) for (const m of text.matchAll(/^ {2}- Id: (\d+)/gm)) add(kind, Number(m[1]), file, text, m.index);
  return Object.fromEntries(Object.entries(rows).map(([kind, map]) => [kind, [...map.values()].sort((a, b) => a.id - b.id)]));
}
// A db and its Footer Imports a renewal server reads (Mode absent or Renewal; a missing import, e.g. db/import, is skipped as the loader does).
export function dbChain(read, base) {
  const files = [], text = read(base);
  if (text === null) throw Error(`Native file missing: ${base}`);
  files.push([base, text]);
  for (const m of text.matchAll(/^ {2}- Path: (\S+)(?:\n {4}Mode: (\S+))?/gm)) if (!m[2] || m[2] === 'Renewal') { const t = read(m[1]); if (t !== null) files.push([m[1], t]); }
  return files;
}

// G8L-211 H6: the e_option bits Legacy draws something for (Engine/MapEngine/Entity.js:154-209, Renderer/Entity/EntityState.js:390-405).
export const RIDE_OPTIONS = Object.freeze(['OPTION_CART1', 'OPTION_CART2', 'OPTION_CART3', 'OPTION_CART4', 'OPTION_CART5', 'OPTION_FALCON', 'OPTION_RIDING',
  'OPTION_DRAGON1', 'OPTION_WUG', 'OPTION_WUGRIDER', 'OPTION_MADOGEAR', 'OPTION_DRAGON2', 'OPTION_DRAGON3', 'OPTION_DRAGON4', 'OPTION_DRAGON5']);
// The PACKETVER the build uses: src/custom/defines_pre.hpp's own #define, else packets.hpp's default (its #ifndef PACKETVER).
export function packetVersion(customText, packetsText) {
  const own = /^[ \t]*#define[ \t]+PACKETVER[ \t]+(\d+)/m.exec(customText) ?? /^[ \t]*#define[ \t]+PACKETVER[ \t]+(\d+)/m.exec(packetsText);
  if (!own) throw Error('PACKETVER not found');
  return Number(own[1]);
}
// MAX_CARTS as the preprocessor picks it: #if / #elif PACKETVER >= N are evaluated, any other #if keeps its first branch live and its #else dead.
export function maxCarts(mmoText, packetver) {
  const stack = []; let live = true, found = null;
  mmoText.split('\n').forEach((line, i) => {
    const t = line.trim(), cond = /^#(el)?if\s+PACKETVER\s*>=\s*(\d+)\s*$/.exec(t);
    if (cond && !cond[1]) { const ok = packetver >= Number(cond[2]); stack.push({ outer: live, taken: ok }); live = live && ok; }
    else if (/^#if/.test(t)) { stack.push({ outer: live, taken: true }); }
    else if (cond || /^#else\b/.test(t)) {
      const top = stack.at(-1); if (!top) throw Error(`mmo.hpp:${i + 1} unbalanced`);
      const ok = !top.taken && (!cond || packetver >= Number(cond[2])); live = top.outer && ok; top.taken ||= ok;
    } else if (/^#endif\b/.test(t)) live = stack.pop()?.outer ?? true;
    else if (live) { const max = /^#define\s+MAX_CARTS\s+(\d+)/.exec(t); if (max) found = { max: Number(max[1]), at: `${NATIVE_FILES.enum}:${i + 1}` }; }
  });
  if (!found) throw Error('mmo.hpp: MAX_CARTS not defined at this PACKETVER');
  return found;
}
export function rideRows(native) {
  const option = RIDE_OPTIONS.map(name => {
    const m = new RegExp(`^\\s*${name}\\s*=\\s*(0x[0-9a-f]+)`, 'mi').exec(native.status);
    if (!m) throw Error(`status.hpp lacks ${name}`);
    return { id: Number(m[1]), const: name, at: `${NATIVE_FILES.status}:${lineOf(native.status, m.index)}` };
  });
  const carts = maxCarts(native.enum, packetVersion(native.custom, native.packets));
  return { option, carts: { min: 0, max: carts.max, at: [carts.at, at(NATIVE_FILES.pc, native.pc, 'bool pc_setcart(')] } };
}

// ---------------------------------------------------------------- Legacy conversion (vendored roBrowserLegacy 00018f7, verbatim methods)
const legacySource = () => readFileSync(join(repo, LEGACY_DB), 'utf8');
export async function legacyDb(classNum) {
  const source = legacySource(), dbUrl = new URL(`../${LEGACY_DB}`, import.meta.url);
  const table = async name => (await import(new URL(source.match(new RegExp(`^import ${name} from '([^']+)';`, 'm'))[1], dbUrl))).default;
  const ItemTable = { ...(await table('ItemTable')) };
  // lazyInit loadItemInfo: AddItem keeps the static entry and sets ClassNum from the client's iteminfo.
  for (const [id, c] of Object.entries(classNum)) if (c !== null) ItemTable[id] = { ...ItemTable[id], ClassNum: c };
  const methods = ['getWeaponType', 'getWeaponViewID', 'getShieldViewID'];
  const DB = runInNewContext(`(class DB { ${methods.map(n => extractStaticMethod(source, n)).join('\n')} })`,
    { ItemTable, WeaponType: await table('WeaponType'), WeaponTypeExpansion: await table('WeaponTypeExpansion') });
  const line = n => `${LEGACY_DB}:${lineOf(source, source.indexOf(`\tstatic ${n}(`))}`;
  return { DB, MonsterTable: await table('MonsterTable'), where: { weapon: line('getWeaponViewID'), shield: line('getShieldViewID') } };
}

// ---------------------------------------------------------------- derive
const isShield = it => it.type === 'Armor' && it.locs.has('Left_Hand');
function group(items, viewOf, extra = () => ({})) {
  const rows = new Map();
  for (const it of items) {
    const view = viewOf(it);
    const row = rows.get(view) ?? rows.set(view, { view, at: it.at, ...extra(view), items: [] }).get(view);
    row.items.push(it.id);
  }
  return [...rows.values()].sort((a, b) => a.view - b.view).map(r => ({ ...r, items: r.items.sort((a, b) => a - b) }));
}

/** native: { [key of NATIVE_FILES]: text, itemFiles: [[path, text]], mobIds: Set, readNpc(path)->text|null }; client: look-universe-client.json */
export async function deriveLookUniverse(native, client) {
  const byId = new Map(parseItems(native.itemFiles).map(it => [it.id, it]));
  const items = [...byId.values()], byAegis = new Map(items.map(it => [it.aegis, it]));
  const sent = it => (it.alias && byAegis.get(it.alias)?.id) || it.id; // itemdb.cpp view_id = AliasName's nameid
  const missing = items.filter(it => (it.type === 'Weapon' || isShield(it)) && !(String(sent(it)) in client.classNum)).map(sent);
  if (missing.length) throw Error(`look-universe-client.json lacks iteminfo rows for ${missing.length} Native items (e.g. ${missing.slice(0, 5).join(", ")}); rerun with --client`);
  const { DB, MonsterTable, where } = await legacyDb(client.classNum);
  const hats = new Set(client.hat), robes = new Set(client.robe);
  const pc = native.pc, P = NATIVE_FILES.pc;
  const has = (it, ...locs) => locs.some(l => it.locs.has(l) || it.locs.has(`Costume_${l}`));
  const viewed = items.filter(it => it.view > 0);
  const hatfx = hatEffectIds(native.script), hatUse = new Map();
  for (const it of items) for (const name of it.hat) {
    const e = hatfx.get(name.toUpperCase()); if (!e) throw Error(`item ${it.id} uses unknown ${name}`);
    (hatUse.get(e.id) ?? hatUse.set(e.id, { id: e.id, const: e.const, at: e.at, items: new Set() }).get(e.id)).items.add(it.id);
  }
  const universe = {
    jobs: jobRows(native.enum, pc),
    hair: hairRanges(native.client),
    weapon: group(items.filter(it => it.type === 'Weapon'), it => DB.getWeaponViewID(sent(it))),
    shield: group(items.filter(isShield), it => DB.getShieldViewID(sent(it))),
    head: {
      top: group(viewed.filter(it => has(it, 'Head_Top')), it => it.view, v => ({ client: hats.has(v) })),
      mid: group(viewed.filter(it => has(it, 'Head_Mid') && !has(it, 'Head_Top')), it => it.view, v => ({ client: hats.has(v) })),
      low: group(viewed.filter(it => has(it, 'Head_Low') && !has(it, 'Head_Mid', 'Head_Top')), it => it.view, v => ({ client: hats.has(v) })),
    },
    robe: group(viewed.filter(it => has(it, 'Garment')), it => it.view, v => ({ client: robes.has(v) })),
    monster: monsterRows(native.readNpc, native.mobIds),
    model3d: model3dRows(native.mobFiles, MonsterTable),
    hatfx: [...hatUse.values()].sort((a, b) => a.id - b.id).map(r => ({ ...r, items: [...r.items].sort((a, b) => a - b) })),
    npc: npcRows(native.readNpc, npcClassIds(native.npc), native.mobAegis),
    item: dropRows(native.mobFiles, byAegis, sent),
    ride: rideRows(native),
    companion: companionRows(native, byAegis, sent),
  };
  const rule = {
    jobs: [at(NATIVE_FILES.enum, native.enum, 'enum e_job'), at(P, pc, 'int32 pc_mapid2jobid(')],
    weapon: [at(P, pc, 'case LOOK_WEAPON:'), at(NATIVE_FILES.itemdb, native.itemdb, 'item->view_id = view_data->nameid'), where.weapon],
    shield: [at(P, pc, 'case LOOK_SHIELD:'), where.shield],
    head: [at(P, pc, 'void pc_set_costume_view(')], robe: [at(P, pc, 'sd->status.robe = id->look')],
    monster: [at(NATIVE_FILES.map, native.map, `map_reloadnpc_sub("${NPC_ROOT}")`)],
    model3d: [native.mobFiles[0][0], 'ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityView.js:357-384'],
    hatfx: [at(NATIVE_FILES.script, native.script, 'enum e_hat_effects')],
    npc: [at(NATIVE_FILES.map, native.map, `map_reloadnpc_sub("${NPC_ROOT}")`), at(NATIVE_FILES.npc, native.npc, 'enum e_job_types')],
    item: [at(NATIVE_FILES.itemdb, native.itemdb, 'item->view_id = view_data->nameid')],
    ride: [at(NATIVE_FILES.status, native.status, 'enum e_option'), at(P, pc, 'void pc_setoption(')],
    companion: [at(NATIVE_FILES.homun, native.homun, 'enum e_homun_classid')],
  };
  return { universe, rule };
}

// ---------------------------------------------------------------- client extract (local only)
const CLIENT = { iteminfo: 'extract/raw/loose/System/iteminfo_new.lub', manifest: 'MANIFEST.csv', raw: 'extract/raw' };
const DATAINFO = 'data\\luafiles514\\lua files\\datainfo\\';
export async function extractClient(clientRoot, itemIds) {
  const { runLuaTables } = await import('./lib/ro-lua51.mjs');
  const { manifestSource } = await import('./lib/ro-hateffect-source.mjs');
  const iteminfo = readFileSync(join(clientRoot, CLIENT.iteminfo));
  const tbl = runLuaTables([iteminfo]).get('tbl');
  const classNum = {};
  for (const id of [...itemIds].sort((a, b) => a - b)) { const c = tbl.get(id)?.get('ClassNum'); classNum[id] = Number.isInteger(c) ? c : null; }
  const src = manifestSource({ origin: 'tw', manifest: join(clientRoot, CLIENT.manifest), raw: join(clientRoot, CLIENT.raw) });
  const sources = { [CLIENT.iteminfo.replace('extract/raw/loose/', '')]: sha256(iteminfo) };
  const keys = (files, name) => {
    const hits = files.map(f => { const hit = src.read(DATAINFO + f); if (!hit) throw Error(`client file missing: ${f}`); sources[`datainfo/${f}`] = hit.sha256; return hit.bytes; });
    return [...runLuaTables(hits).get(name)].filter(([k, v]) => Number.isInteger(k) && typeof v === 'string').map(([k]) => k).sort((a, b) => a - b);
  };
  const hat = keys(['accessoryid.lub', 'accname.lub'], 'AccNameTable'), robe = keys(['spriterobeid.lub', 'spriterobename.lub'], 'RobeNameTable');
  return { schema: 'look-universe-client-v1', rule: 'classNum = client iteminfo ClassNum for every Native weapon/shield id Native sends (null = iteminfo has no ClassNum); hat/robe = view ids named in accname / spriterobename', sources, classNum, hat, robe };
}

// ---------------------------------------------------------------- files
export function readNative(root) {
  const read = p => { const f = join(root, p); return existsSync(f) ? norm(readFileSync(f, 'utf8')) : null; };
  const native = Object.fromEntries(Object.entries(NATIVE_FILES).map(([k, p]) => { const t = read(p); if (t === null) throw Error(`Native file missing: ${p}`); return [k, t]; }));
  const itemPaths = [...native.items.matchAll(/^\s*- Path: (\S+)/gm)].map(m => m[1]).concat('db/import/item_db.yml');
  native.itemFiles = itemPaths.map(p => [p, read(p)]).filter(([, t]) => t !== null);
  // G8L-211 TW monsters: db/import/mob_db.yml's own Footer Imports (db/import/mob_db_tw.yml) load after it (YamlDatabase::parseImports).
  const mobPaths = ['db/re/mob_db.yml', ...(read('db/import/mob_db.yml') === null ? [] : dbChain(read, 'db/import/mob_db.yml').map(([p]) => p))];
  native.mobFiles = mobPaths.map(p => [p, read(p)]).filter(([, t]) => t !== null);
  native.mobIds = new Set(mobPaths.flatMap(p => [...(read(p) ?? '').matchAll(/^ {2}- Id: (\d+)/gm)].map(m => Number(m[1]))));
  native.mobAegis = new Map(mobPaths.flatMap(p => [...(read(p) ?? '').matchAll(/^ {2}- Id: (\d+)\r?\n {4}AegisName: (\S+)/gm)].map(m => [m[2], Number(m[1])])));
  native.companionFiles = Object.fromEntries(Object.entries(COMPANION_DBS).map(([kind, base]) => [kind, dbChain(read, base)]));
  const npcSeen = new Map();
  native.readNpc = p => { if (!npcSeen.has(p)) npcSeen.set(p, read(p)); return npcSeen.get(p); };
  const companionPaths = Object.values(native.companionFiles).flatMap(files => files.map(([p]) => p));
  native.digest = () => sha256([...Object.values(NATIVE_FILES), ...itemPaths, ...mobPaths, ...companionPaths, ...npcSeen.keys()]
    .sort(byText).map(p => `${p}\0${sha256(read(p) ?? '')}\n`).join(''));
  return native;
}

// One row per line: diffs stay readable and a changed value touches one line.
const isRow = v => v && typeof v === 'object' && !Array.isArray(v) && ('id' in v || 'view' in v);
function fmt(v, ind) {
  if (isRow(v) || v === null || typeof v !== 'object' || (Array.isArray(v) && v.every(x => x === null || typeof x !== 'object'))) return JSON.stringify(v);
  const next = `${ind}  `;
  if (Array.isArray(v)) return `[\n${v.map(x => next + fmt(x, next)).join(',\n')}\n${ind}]`;
  return `{\n${Object.entries(v).map(([k, x]) => `${next}${JSON.stringify(k)}: ${fmt(x, next)}`).join(',\n')}\n${ind}}`;
}
export const formatJson = value => `${fmt(value, '')}\n`;

export async function buildLookUniverse(nativeRoot, client) {
  const native = readNative(nativeRoot);
  const { universe, rule } = await deriveLookUniverse(native, client);
  const count = rows => rows.length;
  return { schema: 'look-universe-v1',
    sources: { native: native.digest(), client: sha256(JSON.stringify(client.sources)), legacy: sha256(legacySource()) },
    subsets: { worldTreeOpen: 'scripts/data/ro-player-job-universe.json' },
    rule, counts: { jobs: count(universe.jobs), jobSex: universe.jobs.reduce((n, j) => n + j.sexes.length, 0),
      hairStyle: universe.hair.style.max - universe.hair.style.min + 1, hairColor: universe.hair.color.max - universe.hair.color.min + 1,
      clothColor: universe.hair.cloth.max - universe.hair.cloth.min + 1, weapon: count(universe.weapon), shield: count(universe.shield),
      headTop: count(universe.head.top), headMid: count(universe.head.mid), headLow: count(universe.head.low), robe: count(universe.robe),
      monster: count(universe.monster), model3d: count(universe.model3d), hatfx: count(universe.hatfx), npc: count(universe.npc), item: count(universe.item),
      rideOption: count(universe.ride.option), cart: universe.ride.carts.max - universe.ride.carts.min + 1,
      ...Object.fromEntries(Object.entries(universe.companion).map(([kind, rows]) => [kind, count(rows)])) },
    ...universe };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), opt = name => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
  const nativeRoot = opt('native') ?? process.env.G108_NATIVE_ROOT;
  if (!nativeRoot) throw Error('--native <rAthena root> (or G108_NATIVE_ROOT) required');
  const check = argv.includes('--check'), stale = [];
  let client;
  if (!opt('client')) client = JSON.parse(readFileSync(LOOK_CLIENT_PATH, 'utf8'));
  else {
    const native = readNative(resolve(nativeRoot)), all = parseItems(native.itemFiles), byAegis = new Map(all.map(it => [it.aegis, it]));
    const ids = new Set(all.filter(it => it.type === 'Weapon' || isShield(it)).map(it => (it.alias && byAegis.get(it.alias)?.id) || it.id));
    const fresh = await extractClient(resolve(opt('client')), ids), text = formatJson(fresh);
    if (check) { if (norm(readFileSync(LOOK_CLIENT_PATH, 'utf8')) !== text) stale.push('look-universe-client.json'); }
    else writeFileSync(LOOK_CLIENT_PATH, text);
    client = fresh;
  }
  const text = formatJson(await buildLookUniverse(resolve(nativeRoot), client));
  if (check) {
    if (norm(readFileSync(LOOK_UNIVERSE_PATH, 'utf8')) !== text) stale.push('look-universe.json');
    if (stale.length) { console.error(`stale: ${stale.join(', ')} (rerun node scripts/build-look-universe.mjs --native <root>)`); process.exit(1); }
    console.log('look-universe.json up to date');
  } else { writeFileSync(LOOK_UNIVERSE_PATH, text); console.log(`wrote ${LOOK_UNIVERSE_PATH}`); }
}
