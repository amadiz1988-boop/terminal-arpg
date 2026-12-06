// G8L-211 (all maps): the client files a map's RSW and GND refer to, read from those files' own tables (the way Legacy's MapLoader asks for
// them, Loaders/MapLoader.js:311-317 model + ground textures, :394-406 water + ground textures, :499-514 model textures), never listed by hand;
// and the sprites of the monsters those maps spawn and of the jobs a player can be, named by Legacy's own tables (DB/DBManager.js:1446-1550
// getBodyPath; DB/Monsters/MonsterTable.js, DB/Jobs/JobNameTable.js) with each job's hit sound (DB/DBManager.js:2666-2671 getJobHitSound).
// Legacy 00018f7's own loaders run: GND/RSW from the pinned fixture (rbl-ground-legacy.mjs), the RSM loader and the DB tables from vendor/rbl itself.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { legacyMap } from './rbl-ground-legacy.mjs';
import { clientFile } from './odin-rbl-assets.mjs';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { CODE_TYPES, LIMITS, TYPE, cellCode, readBlock, readPack } from '../../ops/ro-stack/dashboard/odin-map-cells.mjs';
import MonsterTable from '../../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js';
import ClassTable from '../../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/JobNameTable.js';
import JobHitSoundTable from '../../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/JobHitSoundTable.js';
import WeaponHitSoundTable from '../../ops/ro-stack/dashboard/vendor/rbl/DB/Items/WeaponHitSoundTable.js';
import PetAction from '../../ops/ro-stack/dashboard/vendor/rbl/DB/Pets/PetAction.js';
import { bankPathsFor } from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/GR2/gr2Banks.js';

// Where the scope comes from (11/29 work order: every map a player can go to, not a hand list). The maps are the world-map projection's rows
// (farm rows + towns, buildPlayerWorldMapProjection; the map-cell pack records them, scripts/gen-odin-map-cells.mjs selectMaps); the monsters
// are each map's rAthena spawn ids, all of them (spawnIds; the farm list `monsters` leaves out plants, bosses and level 0, which the eye still draws; scripts/build-world-map-teleport-source.mjs); the jobs are the ones the game has skill trees for
// (scripts/build-ro-skill-trees.mjs).
export const WORLD_MAPS_PATH = 'public/ro/data/odin-map-cells/index.json';
// G8L-211 A1 R3 (12/02 work order: every map Native can go to): the map server loads the maps its map confs name (rAthena map.cpp
// map_config_read: map / delmap / import lines); the committed world inventory records that per map as configuredForLoad
// (ops/ro-stack/persistent-agent/audit-world-map-inventory.mjs:160-172, 1,265 maps), joined with the world-map rows above (our own g8l_hub).
export const NATIVE_MAPS_PATH = 'docs/openkore-reference/world-map-inventory.json';
export const SPAWNS_PATH = 'ops/ro-stack/persistent-agent/world-map-teleport-source.json';
export const JOBS_PATH = 'public/ro/data/skill-trees.json';

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const numeric = (a, b) => a - b;

// { maps: [ids], spawns: Map<map, [monster ids]>, jobs: [job ids] } from the repo's own data.
export function worldScope(repo) {
  const read = path => JSON.parse(readFileSync(join(repo, path), 'utf8').replace(/^﻿/, ''));
  const loaded = read(NATIVE_MAPS_PATH).records.filter(row => row.configuredForLoad === true).map(row => row.id);
  const maps = [...new Set([...read(WORLD_MAPS_PATH).selection.maps, ...loaded])].sort(order);
  const spawns = new Map(read(SPAWNS_PATH).maps.map(row => [row.map, [...new Set((row.spawnIds ?? []).map(Number))].sort(numeric)]));
  const jobs = Object.keys(read(JOBS_PATH).jobs).map(Number).sort(numeric);
  return { maps, spawns, jobs };
}

// Loaders/Model.js reads SEEK_CUR from self like Ground.js does (Utils/BinaryReader.js:24-27).
const hadSelf = 'self' in globalThis;
if (!hadSelf) globalThis.self = globalThis;
const { default: Model } = await import('../../ops/ro-stack/dashboard/vendor/rbl/Loaders/Model.js');
if (!hadSelf) delete globalThis.self;

const exact = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const WATER_DIR = 'data/texture/\xbf\xf6\xc5\xcd/water'; // data\texture\<워터 in cp949>/water<type><NN>.jpg (MapLoader.js:398)

// The client's resnametable.txt (Legacy DBManager.js:591-597 loadTable '#' pairs into DB.mapalias; GameEngine.js:98 hands it to the worker as
// CLIENT_FILES_ALIAS, which MapLoader.js:292-296,382 asks before each map file): a map that is a copy of another names the other's files.
// Parsed as Legacy's loadTable parses it (DBManager.js:4719-4749: '//' lines dropped, '#' split, pairs trimmed); only the maps' own rows are kept.
export function mapAliases(text, maps) {
  const files = new Set(maps.flatMap(map => ['rsw', 'gnd', 'gat'].map(ext => `${map}.${ext}`)));
  const elements = ('\n' + text).replace(/\n(\/\/[^\n]+)/g, '').split('#').map(value => value.replace(/^\s+|\s+$/g, ''));
  const aliases = {};
  for (let i = 0; i + 1 < elements.length; i += 2) if (files.has(elements[i])) aliases[elements[i]] = elements[i + 1];
  return aliases;
}
const fileOf = (aliases, name) => aliases[name] ?? name; // MapLoader.js:292-296 getFilePath

// G8L-211 hub-jawaii (user 12/02, R3: the world tree's own map): g8l_hub is our own 40x32 server map (Native
// tools/shared-service-hub/hub.json geometry, a 1-cell wall around walkable cells); the eye shows it on yggdrasil01 (the original world tree map). Legacy reads a copy map's
// files by the alias rows of resnametable.txt (above), the same rows are made here for g8l_hub. A resnametable copy has the original's size and
// coordinates, so the original has no offset; ours is a window of a 300x300 map, hub (x, y) = yggdrasil01 (x + dx, y + dy), and the stage applies it
// (odin-rbl-feed shiftEvent). (dx, dy) = (27, 193): the walkable cells 1..38 x 1..30 land on yggdrasil01 28..65 x 194..223, the grass clearing under the giant stalk;
// yggdrasil01 is a maze of branches, no window is open (best 345..369 unwalkable cells of 1140); of the windows whose arrival, three service cells and their approaches are walkable it has the stalk in view (REPORT).
export const BORROWED_MAPS = Object.freeze({ g8l_hub: Object.freeze({ as: 'yggdrasil01', dx: 27, dy: 193 }) });
export const BORROWED_PACK_DIR = 'public/ro/data/odin-map-cells'; // the hub's own cells (Native's map_cache, scripts/gen-odin-map-cells.mjs)

// The resnametable-shaped rows of the borrowed maps in scope: '<map>.<ext>' -> '<original>.<ext>'.
export function borrowedAliases(maps) {
  const aliases = {};
  for (const map of maps) {
    if (!Object.hasOwn(BORROWED_MAPS, map)) continue;
    for (const ext of ['rsw', 'gnd', 'gat']) aliases[`${map}.${ext}`] = `${BORROWED_MAPS[map].as}.${ext}`;
  }
  return aliases;
}

// A map-cells pack (odin-map-cells readPack) as walkable(x, y) over its own width and height.
export function packWalkable(bytes) {
  const pack = readPack(bytes), cells = new Uint8Array(pack.width * pack.height);
  for (let by = 0; by < pack.blocksY; by++) for (let bx = 0; bx < pack.blocksX; bx++) {
    const block = readBlock(pack, bx, by);
    for (let i = 0; i < block.types.length; i++) {
      cells[(by * LIMITS.block + Math.floor(i / block.width)) * pack.width + bx * LIMITS.block + (i % block.width)] = block.types[i] & TYPE.WALKABLE ? 1 : 0;
    }
  }
  return { width: pack.width, height: pack.height, walkable: (x, y) => cells[y * pack.width + x] === 1 };
}
// A client .gat (Legacy Loaders/Altitude.js: 'GRAT', u8 major, u8 minor, i32 width, i32 height, then 20 bytes a cell: 4 heights, u32 type) as the
// same walkable(x, y): rAthena's own cell codes (map_gat2cell, odin-map-cells cellCode) decide.
export function gatWalkable(bytes) {
  if (bytes.length < 14 || bytes.toString('latin1', 0, 4) !== 'GRAT') throw new Error('not a GAT file');
  const width = bytes.readInt32LE(6), height = bytes.readInt32LE(10);
  if (!(width > 0 && height > 0) || bytes.length !== 14 + width * height * 20) throw new Error('GAT size does not match its header');
  return { width, height, walkable: (x, y) => (CODE_TYPES[cellCode(bytes.readUInt32LE(14 + (y * width + x) * 20 + 16))] & TYPE.WALKABLE) !== 0 };
}

// { map: { as, dx, dy, blocked } } of the borrowed maps in scope: blocked is every hub cell Native lets a player stand on whose jawaii cell is not
// walkable (Legacy walks around or onto it itself, EntityWalk.js walkToNonWalkableGround); the window must lie inside the original. The record keeps
// the list, so the cells the eye shows on a rock are known, never hidden.
export function borrowedShifts({ maps, readCells, readGat, table = BORROWED_MAPS }) {
  const shifts = {};
  for (const map of maps) {
    if (!Object.hasOwn(table, map)) continue;
    const { as, dx, dy } = table[map], hub = packWalkable(readCells(map)), gat = gatWalkable(readGat(as));
    if (dx < 0 || dy < 0 || hub.width + dx > gat.width || hub.height + dy > gat.height) throw new Error(`${map} does not fit inside ${as} at (${dx}, ${dy})`);
    const blocked = [];
    for (let y = 0; y < hub.height; y++) for (let x = 0; x < hub.width; x++) if (hub.walkable(x, y) && !gat.walkable(x + dx, y + dy)) blocked.push([x, y]);
    shifts[map] = { as, dx, dy, blocked };
  }
  return shifts;
}

// { names: keys Legacy asks for (sorted), models: [keys] } of one map; read(key) answers the client bytes or null when the client has none.
// name: how a file name is kept (the index key by default; generate-odin-rbl-prefetch.mjs keeps Legacy's own spelling, which is what it requests).
export function mapReferences(map, read, aliases = {}, name = rblKey) {
  const [rsw, gnd, gat] = ['rsw', 'gnd', 'gat'].map(ext => name(`data/${fileOf(aliases, `${map}.${ext}`)}`));
  const names = new Set([rsw, gnd, gat]);
  const { models: placed, gnd: ground, water, compiled } = legacyMap(read(rsw), read(gnd));
  for (const texture of ground.textures) names.add(name(`data/texture/${texture}`));
  if (compiled.waterVertCount) {
    for (let i = 0; i < 32; i++) names.add(name(`${WATER_DIR}${water.type}${i < 10 ? '0' + i : i}.jpg`));
  }
  const models = [...new Set(placed.map(model => name(`data/model/${model.filename}`)))];
  for (const key of models) {
    names.add(key);
    const bytes = read(key);
    if (!bytes) continue; // not in the client: Legacy skips a model it cannot fetch
    for (const texture of new Model(exact(bytes)).textures) names.add(name(`data/texture/${texture}`));
  }
  return { names: [...names].sort(), models };
}

// The maps' closure against the client: { found: keys the client holds, absent: keys it does not, covered: maps whose every name the client
// holds, uncovered: { map: why } }. A map the client cannot give whole is left out (its files do not join the tree): Legacy cannot draw it,
// so the eye keeps its own picture there (odin-rbl-stage covers).
export function mapNames({ maps, manifest, clientRoot, refs = mapReferences, aliases = {} }) {
  const read = key => { const row = manifest.rows.get(key); return row ? readFileSync(clientFile(clientRoot, row)) : null; };
  const found = new Set(), absent = new Set(), covered = [], uncovered = {};
  for (const map of maps) {
    const base = ['rsw', 'gnd', 'gat'].map(ext => fileOf(aliases, `${map}.${ext}`)).filter(file => !manifest.rows.has(rblKey(`data/${file}`)));
    if (base.length) { uncovered[map] = `not in the client: ${base.join(', ')}`; continue; }
    const { names } = refs(map, read, aliases);
    const lacking = names.filter(key => !manifest.rows.has(key));
    if (lacking.length) { uncovered[map] = `not in the client: ${lacking.join(', ')}`; lacking.forEach(key => absent.add(key)); continue; }
    names.forEach(key => found.add(key));
    covered.push(map);
  }
  return { found: [...found].sort(order), absent: [...absent].sort(order), covered, uncovered };
}

// DB.getBodyPath (DB/DBManager.js:1446-1550) for the two kinds the scope has: a player job (human body, no costume: Legacy's alternative is
// -1 for the eye's entities) and a monster. SexTable is DBManager.js:303 (0 = female, 1 = male).
const SEX = ['\xbf\xa9', '\xb3\xb2'];
const isPlayer = id => (id >= 0 && id < 45) || (id >= 4001 && id <= 4361); // DBManager.js:1189-1191
const isDoram = id => (id >= 4217 && id <= 4220) || id === 4308 || id === 4315; // DBManager.js:1193-1195
export function bodyPath(id, sex) {
  if (isPlayer(id)) {
    if (isDoram(id)) throw new Error(`job ${id} is a Doram: its heads are not the human ones the tree holds`);
    return `data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xf6\xc5\xeb/${SEX[sex]}/${ClassTable[id] || ClassTable[0]}_${SEX[sex]}`;
  }
  if (id >= 1001) return `data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/${(MonsterTable[id] || MonsterTable[1001]).toLowerCase()}`;
  throw new Error(`id ${id} is neither a player job nor a monster`);
}

// G8L-211 H4: DB.getBodyPath for an NPC class Native's sight sends (DBManager.js:1446-1492, checked in the order Legacy checks): the warp and the
// hidden classes have no body (:1448-1456), a player class wears a player body (the jobs' sprites, actors.jobs), an NPC class (DB.isNPC :1161-1170)
// names data/sprite/npc/ (MonsterTable, 46 when it has no row), any other id is a monster body. G8L-211 M1: the same function draws the companions,
// so its mercenary (:1494-1499, DB.isMercenary :1172-1174: the human body folder, MonsterTable's name as it is) and homunculus (:1501-1504,
// DB.isHomunculus :1176-1178: data/sprite/homun/, 1002 when it has no row) arms come in Legacy's order too.
const NO_BODY = new Set([45, 111, 139, 2337]);
const isNPC = id => (id > 45 && id < 130) || (id >= 401 && id < 1000) || (id >= 10001 && id < 19999) || (id > 22300 && id < 22313) || id === 32767 || id === -1;
const isMercenary = id => id >= 6017 && id <= 6046;
const isHomunculus = id => (id >= 6001 && id <= 6016) || (id >= 6048 && id <= 6052);
export function npcBodyPath(id) {
  if (NO_BODY.has(id) || isPlayer(id)) return null;
  if (isNPC(id)) return `data/sprite/npc/${(MonsterTable[id] || MonsterTable[46]).toLowerCase()}`;
  if (isMercenary(id)) return `data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xf6\xc5\xeb/${MonsterTable[id]}`;
  if (isHomunculus(id)) return `data/sprite/homun/${(MonsterTable[id] || MonsterTable[1002]).toLowerCase()}`;
  return bodyPath(id, 0);
}
// G8L-211 M1: DB.getPetEquipPath (DBManager.js:1739-1745): a pet's worn accessory (ZC_CHANGESTATE_PET type 3, Pet.js onPetInformationUpdate) is an
// .act PetAction names, drawn over the body's .spr; an id PetAction lacks keeps the body's own .act.
export const petEquipPath = id => (id !== 0 && Object.hasOwn(PetAction, id) ? `data/sprite/${PetAction[id]}` : null);

// DB.getJobHitSound (DBManager.js:2666-2671): the wavs a job's body sounds when hit.
export const jobHitSounds = job => JobHitSoundTable[job] || JobHitSoundTable[0];

// DB.getWeaponHitSound (DBManager.js:2648-2658): the wav a weapon type sounds when it lands; every type's, any job can hold any weapon.
export const weaponHitSounds = () => [...new Set(Object.values(WeaponHitSoundTable).flat())];

// G8L-211 H2: a body DB.getBodyPath names as a .gr2 is no sprite: EntityView.UpdateBody (Renderer/Entity/EntityView.js:357-384) draws the model
// data/model/3dmob/<file> with GR2ModelRenderer when its roster has it (GR2_ROSTER, GR2ModelRenderer.js:92-99, read from the vendored file so the two
// never differ), plus the action banks that model declares (Renderer/GR2/gr2Banks.js bankPathsFor); any other .gr2 is drawn as the Poring (job 1002,
// in the tree anyway). The vendored renderer has import-time side effects, so its roster is read as text.
const GR2_RENDERER = new URL('../../ops/ro-stack/dashboard/vendor/rbl/Renderer/GR2/GR2ModelRenderer.js', import.meta.url);
export const GR2_ROSTER = Object.freeze([...readFileSync(GR2_RENDERER, 'utf8').match(/const GR2_ROSTER = \{([^}]*)\}/)[1].matchAll(/^\s*(\w+):/gm)].map(m => m[1]));
export function modelNames(bodyPath) {
  const file = bodyPath.replace(/^.*\//, ''), model = `data/model/3dmob/${file}`;
  if (!GR2_ROSTER.includes(file.slice(0, -'.gr2'.length))) return [];
  return [model, ...bankPathsFor(model).map(bank => bank.path)].map(rblKey);
}

// The monsters', NPCs' and jobs' sprites (.spr + .act, Legacy's Entity.set loads both), each job's hit sounds and the weapons' hit sounds: { found, absent } against the client.
export function actorNames({ mobs, jobs, npcs = [], items = [], companions = [], petEquips = [], manifest }) {
  const names = new Set();
  const sprite = path => {
    if (/\.gr2$/.test(path)) for (const key of modelNames(path)) names.add(key); // G8L-211 H2: a 3D body
    else { names.add(rblKey(`${path}.spr`)); names.add(rblKey(`${path}.act`)); }
  };
  for (const mob of mobs) sprite(bodyPath(mob, 0));
  for (const npc of npcs) { const path = npcBodyPath(npc); if (path) sprite(path); }
  for (const path of items) sprite(path); // G8L-211 H3: floor item sprites (scripts/lib/odin-rbl-items.mjs)
  for (const id of companions) { const path = npcBodyPath(id); if (path) sprite(path); } // G8L-211 M1: pet / homunculus / mercenary / elemental bodies
  for (const id of petEquips) { const path = petEquipPath(id); if (path) names.add(rblKey(path)); } // and a pet's worn accessory .act
  for (const job of jobs) {
    for (const sex of [0, 1]) sprite(bodyPath(job, sex));
    for (const wav of jobHitSounds(job)) names.add(rblKey(`data/wav/${wav}`));
  }
  for (const wav of weaponHitSounds()) names.add(rblKey(`data/wav/${wav}`));
  const found = [...names].filter(key => manifest.rows.has(key)).sort(order);
  return { found, absent: [...names].filter(key => !manifest.rows.has(key)).sort(order) };
}
