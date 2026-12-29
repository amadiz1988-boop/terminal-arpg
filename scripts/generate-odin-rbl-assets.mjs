// G8L-211 plan B (B2): the private raw client subset Legacy reads for the eye's maps, actors and effects.
// Usage: RO_CLIENT_FULL=<ro-client-full (MANIFEST.csv + extract/raw)> node scripts/generate-odin-rbl-assets.mjs --write [--stage <dir>] | --check
// Input: every map a player can go to, its spawns and the game's jobs (worldScope: the map-cell pack's projection rows, the spawn index, the skill
//   trees; their textures, models and sprites read from the RSW/GND/RSM and Legacy DB tables, scripts/lib/odin-rbl-closure.mjs) and the selection
//   (SELECTION_PATH, the names Legacy asked for, made by scripts/trace-odin-rbl-assets.mjs --write) and the client; the wavs the
//   selected ACTs and RSWs refer to are read from those files' own tables (scripts/lib/odin-rbl-sounds.mjs), never listed by hand.
// --write: the record (RECORD_PATH, tracked) and the payload under public/ro/client/rbl/ (.gitignore'd): obj/<sha256>.bin, the client file's
//   bytes as they are, and index.json (Legacy's name -> sha, the scope). Only what differs is written: a second run writes 0 files.
//   The .br transfer variants (plan B.5) are made after, by one tool for every client tree: scripts/precompress-static.mjs <runtime dir>.
//   --stage <dir>: the same payload also under <dir>/public/ro/client/rbl/ for the private asset release (deploy, see the record's runtimeDir).
// --check: the record is what the selection and client make now, and every local payload file has its recorded bytes. CI has no client; CI runs
//   scripts/test-g211-odin-rbl-assets.mjs (offline).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeStr } from './lib/odin-fx-codecs.mjs';
import AttackEffectTable from '../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/AttackEffectTable.js';
import { BOLT_KINDS } from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/BoltRainSim.js';
import { collectRequests, expandName, normalize, RECORD_PATH as FX_RECORD_PATH } from './lib/odin-fx-pack.mjs';
import { allEffectIds, buildEffectTables, loadEffectSource } from './lib/rbl-effect-tables.mjs';
import { collectSounds } from './lib/odin-rbl-sounds.mjs';
import { STRIKE_FILES } from '../ops/ro-stack/dashboard/odin-strike-sound.mjs';
import { SPLAT_SOUNDS } from '../ops/ro-stack/dashboard/odin-glass-splat-stage.mjs';
import { mapEffectIds, waterfallPaths } from './lib/odin-rbl-mapfx.mjs';
import { actorNames, bodyPath, borrowedAliases, mapAliases, mapNames, worldScope } from './lib/odin-rbl-closure.mjs';
import { rblKey } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { addKoreanRows } from './lib/odin-rbl-kr.mjs';
import { addTwRows, readTwMobs, readTwNpcs } from './lib/odin-rbl-tw.mjs';
import MonsterTable from '../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/MonsterTable.js';
import { paperdollNames, tables as legacyTables } from './lib/odin-rbl-paperdoll.mjs';
import { applyLookTables, clientNameTables, lookTables, mobShadows, mobTable, readUniverse, universeNames } from './lib/odin-rbl-universe.mjs';
import { musicNames } from './lib/odin-rbl-music.mjs';
import { hatEffectNames } from './lib/odin-rbl-hatfx.mjs';
import { ITEM_SPRITE, itemNames } from './lib/odin-rbl-items.mjs';
import EffectConst from '../ops/ro-stack/dashboard/vendor/rbl/DB/Effects/EffectConst.js';
import { generatedRow, guardianAssets } from './lib/odin-rbl-guardians.mjs';
import { loadOwners } from './lib/private-asset-owners.mjs';
import { keysFile, rblKeys, writeKeys } from './lib/asset-coverage-keys.mjs';
import { INDEX_FILE, RECORD_PATH, RUNTIME_DIR, SCOPE_FILE, SELECTION_PATH, buildRecord, clientFile, payloadOf, readClientManifest, sha256, verifyRecord } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');

// Writes bytes only when the file is absent or differs; answers whether it wrote.
function put(file, bytes) {
  if (existsSync(file) && readFileSync(file).equals(bytes)) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return true;
}

// The one-shot effects Legacy's own handlers play that the approved FX pack has no row for (gap 15; Skill.js onSpecialEffect's table and Entity.js
// onEntitySpam / onEntityVanish): refine ok / fail 154 / 155, pharmacy ok / fail 305 / 306, super novice and taekwon level up 338 / 582, the character
// entry 344 and the teleport 304. Level up 371 / 158, MVP 68, the hero's 372, teleport 34 and entry 6 are already in the pack.
export const ONE_SHOT_EFFECTS = Object.freeze([154, 155, 305, 306, 338, 582, 344, 304]);
// G8L-211 H3: the pillar lights of a dropped item's drop effect (Renderer/Entity/EntityDropEffect.js:13-20 dropEffects, by dropeffectmode).
export const DROP_EFFECTS = Object.freeze(['PINK', 'BLUE', 'YELLOW', 'PURPLE', 'GREEN', 'RED'].map(color => EffectConst[`DROPEFFECT_${color}`]));

// The EffectTable rows of some ids with Legacy's sprite loader's own path for `../npc/` rows (skills, and the hat effects' numeric ids).
function effectTable(ids) {
  const table = buildEffectTables(loadEffectSource(), [], [], ids.map(String));
  for (const rows of Object.values(table.effects)) for (const row of rows) {
    // Legacy's sprite loader resolves this relative to data/sprite/이팩트/.
    const field = row.type === 'SPR' && row.file?.startsWith('../npc/') ? 'file' : 'spriteName';
    if (!row[field]?.startsWith('../npc/')) continue;
    row.absoluteSpriteName = `data/sprite/${row[field].slice(3)}`;
    delete row[field];
  }
  return table;
}

// G8L-211 A4: the files of one numeric hat effect (HatEffectInfo.hatEffectID -> EffectDB[id], EffectManager.js spamHatEffect :1585-1620): the
// EffectTable rows' sprites and STRs with the STRs' textures. A wav the client lacks stays a 404 as in the original client, so it never makes an id absent.
function hatEffectFiles(manifest, clientRoot) {
  const byPath = new Map([...manifest.rows].map(([key, row]) => [normalize(row.path), key]));
  return id => {
    const table = effectTable([id]);
    if (!Object.keys(table.effects).length) return { ok: false, keys: [], reason: `Legacy's EffectTable has no row ${id}` };
    const wanted = new Set();
    for (const [path, request] of collectRequests(table).requests) {
      if (path.endsWith('.wav')) continue;
      wanted.add(path);
      if (!path.endsWith('.str') || !byPath.has(path)) continue;
      const bytes = readFileSync(clientFile(clientRoot, manifest.rows.get(byPath.get(path))));
      for (const folder of request.texturePaths) for (const layer of decodeStr(bytes, folder).layers) for (const name of layer.texname) wanted.add(normalize(name));
    }
    const lacking = [...wanted].filter(path => !byPath.has(path)).sort();
    if (lacking.length) return { ok: false, keys: [], reason: `the client lacks ${lacking.join(', ')}` };
    return { ok: true, keys: [...wanted].map(path => byPath.get(path)).sort() };
  };
}

// Use the approved FX pack's original GRF names (not its converted PNG/JSON), plus the native-only effects.
function skillNames(manifest, clientRoot, mapEffects = []) {
  const { files } = JSON.parse(readFileSync(join(repo, FX_RECORD_PATH), 'utf8'));
  // mapEffects: the effect ids the maps' RSWs place (odin-rbl-mapfx.mjs); Legacy spams each one when the camera comes near (Renderer/Map/Effects.js:66-71).
  const ids = [...new Set([200, 201, 202, ...ONE_SHOT_EFFECTS, ...DROP_EFFECTS, ...mapEffects, ...Object.values(AttackEffectTable.PROJECTILE), ...Object.values(AttackEffectTable.SPAWN)])];
  const table = effectTable(ids);
  const { requests } = collectRequests(table);
  // EffectManager plays a row's wav when the effect starts (ef_*.wav): every wav of the whole EffectTable, not only the approved ids' (no sprite or texture added).
  const source = loadEffectSource(), wavs = new Set();
  const wavsOf = node => {
    if (!node || typeof node !== 'object') return;
    if (node.wav) for (const name of expandName(node.wav, node.rand)) wavs.add(normalize(`data/wav/${name}.wav`)); // collectRequests' own rule
    for (const value of Object.values(node)) wavsOf(value);
  };
  wavsOf(buildEffectTables(source, [], [], allEffectIds(source)).effects);
  // 諸神黃昏斷界 plays these itself (odin-strike-sound.mjs STRIKE_FILES); _attack_mace.wav is in no client table. Its one Korean name (cp949 bytes) is an EffectTable row above.
  for (const file of [...STRIKE_FILES, ...Object.values(SPLAT_SOUNDS).flat().map(([name]) => name)]) if (/^[ -~]+$/.test(file)) wavs.add(normalize(`data/wav/${file}`));
  // A wav the client lacks stays a 404 as in the original client (installSoundGuard takes it); only what it holds is shipped.
  const held = new Set([...manifest.rows.values()].map(row => normalize(row.path)));
  for (const path of wavs) if (!held.has(path)) wavs.delete(path);
  const requested = new Set([...files.map(file => file.sourceGrfPath), ...requests.keys(),
    ...Object.values(BOLT_KINDS).flatMap(({ frames, ring }) => [...frames, ring]).map(name => normalize(`data/texture/effect/${name}`)),
    'data/texture/effect/ice.tga', 'data/texture/effect/lockon128.tga', 'data/texture/effect/magic_target.tga',
    'data/sprite/이팩트/particle4.act', 'data/sprite/이팩트/particle4.spr', ...headAttachmentPaths(), ...waterfallPaths(Object.values(table.effects).flat()), ...wavs]);
  for (const row of manifest.rows.values()) {
    const request = requests.get(normalize(row.path));
    if (!request?.texturePaths.size) continue;
    const bytes = readFileSync(clientFile(clientRoot, row));
    for (const folder of request.texturePaths) for (const layer of decodeStr(bytes, folder).layers) {
      for (const name of layer.texname) requested.add(normalize(name));
    }
  }
  const found = [];
  const monsterSprites = new Map();
  for (const [key, row] of manifest.rows) {
    const path = normalize(row.path);
    if (requested.delete(path)) found.push(key);
    if (path.startsWith('data/sprite/몬스터/')) monsterSprites.set(path.slice('data/sprite/몬스터/'.length), row);
  }
  // Legacy's table still asks for npc/; this client moved the original monster projectiles to 몬스터/.
  for (const path of requested) {
    if (!path.startsWith('data/sprite/npc/') || !requests.has(path)) continue;
    const row = monsterSprites.get(path.slice('data/sprite/npc/'.length));
    if (!row) continue;
    manifest.rows.set(path, row);
    found.push(path);
    requested.delete(path);
  }
  return { found, absent: [...requested].sort() };
}

// G8L-211 H1/H5: the head attachments Legacy adds on events the trace never plays (EntityAttachments.add 'data/sprite/이팩트/<file>.spr|.act'):
// emotion (Entity.js:535 onEntityEmotion; silence EntityState.js:354) and the status icons freeze 얼음땡 / sleep / stun / curse (EntityState.js:212-318).
export const HEAD_ATTACHMENTS = Object.freeze(['emotion', '얼음땡', 'status-sleep', 'status-stun', 'status-curse']);
export const headAttachmentPaths = () => HEAD_ATTACHMENTS.flatMap(name => ['spr', 'act'].map(ext => `data/sprite/이팩트/${name}.${ext}`));

export async function run(mode, { clientRoot, stage = null, log = console.log } = {}) {
  if (!['--write', '--check'].includes(mode)) throw new Error('usage: --write [--stage <dir>] | --check');
  if (!clientRoot) throw new Error('RO_CLIENT_FULL is required (the unpacked client with MANIFEST.csv)');
  const started = Date.now(), phase = label => log(`${label} ${Math.round((Date.now() - started) / 1000)}s`); // where a long run spends its time
  const selection = JSON.parse(readFileSync(join(repo, SELECTION_PATH), 'utf8'));
  const manifest = readClientManifest(clientRoot);
  const korean = addKoreanRows(manifest, clientRoot); // R3: Taiwan first, then the Korean client (scripts/lib/odin-rbl-kr.mjs)
  // G8L-211 TW NPC looks: then the TalesWeaver root, and its npcidentity rows into MonsterTable as DB.init merges them (scripts/lib/odin-rbl-tw.mjs).
  // G8L-211 TW monsters: their mob rows the same way (data/sprite/몬스터/tw_*), so the npc table handed to the stage carries both.
  const tw = addTwRows(manifest, clientRoot), twNpcs = readTwNpcs(repo), twMobs = readTwMobs(repo);
  Object.assign(MonsterTable, twNpcs, twMobs);
  const { maps, spawns, jobs } = worldScope(repo);
  const resnames = manifest.rows.get('data/resnametable.txt');
  // g8l_hub is a copy of splendide: its alias rows (odin-rbl-closure BORROWED_MAPS).
  const aliases = { ...(resnames ? mapAliases(readFileSync(clientFile(clientRoot, resnames)).toString('latin1'), maps) : {}), ...borrowedAliases(maps) };
  // G8L-211 map effects: every RSW effect object of the maps in scope (covered or not, so a map the client later completes needs no new run).
  const mapEffects = mapEffectIds({ maps, aliases, manifest, clientRoot });
  const world = { maps, aliases, effectIds: mapEffects.ids, ...mapNames({ maps, manifest, clientRoot, aliases }) };
  // R3: every monster Native can push (look-universe monster: spawns, summons, MVP slaves; scripts/data/look-universe.json) besides the covered
  // maps' spawns, so the stand-in for a sprite the tree lacks (odin-rbl-stage) is only for what the client itself lacks.
  // G8L-211 H2: and every 3D monster (look-universe model3d: mob_db ids with a .gr2 body; a script spawns them by variable ids), drawn from its model.
  const mobs = [...new Set([...world.covered.flatMap(map => spawns.get(map) ?? []), ...readUniverse(repo).universe.monster.map(row => row.id),
    ...readUniverse(repo).universe.model3d.map(row => row.id), ...Object.keys(twMobs).map(Number)])].sort((a, b) => a - b);
  // The client's own names for the monsters the vendored MonsterTable lacks, before any body path is asked. A table of its own for the page: tables.npc's
  // monster rows are the TW monsters (odin-tw-damage.mjs twMobIds: their damage digits and sounds).
  const { sources, ...names } = await clientNameTables({ manifest, clientRoot }), mobNames = mobTable({ ids: mobs, names, own: twMobs });
  applyLookTables(legacyTables, { mob: mobNames });
  // And every TW monster: the heroes (db/import/mob_db_tw_heroes.yml) are on no map's list.
  // G8L-211 H4: every NPC class Native's sight can send (look-universe npc: the NPCs the loaded scripts place), drawn by Legacy's getBodyPath.
  const npcs = [...new Set([...readUniverse(repo).universe.npc.map(row => row.id), ...Object.keys(twNpcs).map(Number)])].sort((a, b) => a - b);
  // G8L-211 H3: every item a monster drops (look-universe item): its iteminfo row, msgstringtable 183 and its sprites; an id iteminfo lacks is Legacy's
  // unknownItem (DBManager.js:451-457, the 사과 sprite), as in the original.
  const items = await itemNames({ universe: readUniverse(repo).universe, manifest, clientRoot });
  const itemPaths = items.noRow.length ? [...items.paths, `${ITEM_SPRITE}\xbb\xe7\xb0\xfa`] : items.paths;
  // G8L-211 M1: every pet / homunculus / mercenary / elemental class Native's sight can send and every accessory a pet can wear (look-universe companion).
  const { petEquip, ...companionRows } = readUniverse(repo).universe.companion;
  const companions = [...new Set(Object.values(companionRows).flat().map(row => row.id))].sort((a, b) => a - b), petEquips = petEquip.map(row => row.id);
  const actors = { mobs, jobs, npcs, companions, petEquips, itemsNoRow: items.noRow, ...actorNames({ mobs, jobs, npcs, items: itemPaths, companions, petEquips, manifest }) };
  const { sexes, hairs } = selection.scope;
  // The follower guardians (gap 20): their client files, and their own body palettes made here (generated rows carry their bytes).
  const guardians = guardianAssets({ repo, manifest, clientRoot });
  for (const file of guardians.generated) manifest.rows.set(file.key, generatedRow(file));
  // G8L-211 A1: every player look Native can push (scripts/data/look-universe.json) through Legacy's own path rules, after the client's
  // lazyInit rows (accname / spriterobename / iteminfo ClassNum) are put into Legacy's tables as lazyInit puts them (scripts/lib/odin-rbl-universe.mjs).
  const { universe, classNum } = readUniverse(repo);
  const looks = lookTables({ universe, names, classNum });
  applyLookTables(legacyTables, looks);
  const everyLook = universeNames({ universe, manifest });
  const paperdoll = { found: [...new Set([...paperdollNames({ repo, jobs, sexes, hairs, manifest }), ...everyLook.found, ...guardians.found, ...guardians.generated.map(file => file.key)])],
    absent: everyLook.absent, tables: { ...looks, sources: { ...sources, ...items.sources }, items: items.items, msg: items.msg, npc: { ...twNpcs, ...twMobs }, mob: mobNames, shadow: mobShadows(Object.keys(mobNames), names) } };
  const skills = skillNames(manifest, clientRoot, mapEffects.ids);
  // G8L-211 A4: the hat effects Native can send (look-universe hatfx): Legacy's lub tables, each STR with its textures, the sprite effects of the numeric ids.
  const hatEffects = hatEffectNames({ universe, manifest, clientRoot, effectFiles: hatEffectFiles(manifest, clientRoot) });
  const owners = loadOwners(repo);
  const music = musicNames({ maps: world.covered, manifest, clientRoot }); // the original BGM of the maps the eye draws (the eye's Legacy plays it, odin-rbl-stage)
  // R3: a track only the Korean client holds is not in the page's BGM library (/ro/client/bgm/, scripts/generate-odin-audio-bgm.mjs); the eye shares that
  // library, never a second copy (11/29), so such a track stays out and is listed (outsideLibrary): Legacy's BGM finds no file and that map is silent.
  music.outside = music.found.filter(key => !owners.has(manifest.rows.get(key).sha256));
  music.found = music.found.filter(key => !music.outside.includes(key));
  // Effect sprites don't play ACT sound indices; their sounds come from the effect rows.
  const sounds = collectSounds({ names: [...new Set([...selection.requested, ...world.found, ...actors.found, ...paperdoll.found])], manifest, clientRoot });
  // What the stage hands Legacy (odin-rbl-stage covers): the jobs, hairs and body styles whose sprites the tree holds for every value Native gives.
  const { jobs: lookJobs, hairs: lookHairs, hairsByJob, bodyStyles } = everyLook.scope;
  // mobsAbsent: the monsters whose sprite the client lacks; the stage draws Legacy's stand-in for them (odin-rbl-stage standInMobs).
  const lacks = new Set(actors.absent), mobsAbsent = mobs.filter(id => ['spr', 'act'].some(ext => lacks.has(rblKey(`${bodyPath(id, 0)}.${ext}`))));
  const scope = { ...selection.scope, maps: world.covered, jobs: lookJobs, hairs: lookHairs, hairsByJob, bodyStyles, mobs, mobsAbsent };
  const record = buildRecord({ selection, manifest, sounds, world, actors, skills, paperdoll, hatEffects, music, guardians: { versions: guardians.versions, looks: guardians.looks, names: guardians.names, generated: guardians.generated.map(file => file.key) }, scope, owners });
  phase('record');
  const problems = verifyRecord(record);
  if (problems.length) throw new Error(`record refused:\n${problems.join('\n')}`);
  const text = Buffer.from(`${JSON.stringify(record, null, 1)}\n`);
  const { index, scope: scopeText, objects } = payloadOf(record);
  const roots = [join(repo, RUNTIME_DIR), ...(stage ? [join(stage, RUNTIME_DIR)] : [])];
  let wrote = 0, bad = 0;
  if (mode === '--write') {
    if (put(join(repo, RECORD_PATH), text)) wrote++;
    if (writeKeys('rbl', rblKeys(JSON.parse(index), record))) wrote++; // G2 素材完整性：鍵快照（scripts/data/asset-keys/rbl.json）
    for (const root of roots) {
      if (put(join(root, INDEX_FILE), Buffer.from(index))) wrote++;
      if (put(join(root, SCOPE_FILE), Buffer.from(scopeText))) wrote++;
      for (const [i, file] of objects.entries()) {
        if (i % 10000 === 0) phase(`objects ${i}/${objects.length}`);
        const target = join(root, 'obj', `${file.sha256}.bin`);
        if (existsSync(target) && sha256(readFileSync(target)) === file.sha256) continue;
        const row = manifest.rows.get(file.key);
        const bytes = row.bytes ?? readFileSync(clientFile(clientRoot, row));
        if (sha256(bytes) !== file.sha256) throw new Error(`client file differs from its manifest row: ${file.path}`);
        if (put(target, bytes)) wrote++;
      }
    }
  } else {
    const committed = existsSync(join(repo, RECORD_PATH)) ? readFileSync(join(repo, RECORD_PATH)) : null;
    if (!committed?.equals(text)) { log(`DRIFT ${RECORD_PATH}`); bad++; }
    if (!existsSync(keysFile('rbl')) || readFileSync(keysFile('rbl'), 'utf8') !== `${JSON.stringify(rblKeys(JSON.parse(index), record))}\n`) { log('DRIFT scripts/data/asset-keys/rbl.json'); bad++; }
    for (const root of roots) {
      const indexFile = join(root, INDEX_FILE);
      if (existsSync(indexFile) && readFileSync(indexFile, 'utf8') !== index) { log(`DRIFT ${indexFile}`); bad++; }
      const scopeFile = join(root, SCOPE_FILE);
      if (existsSync(scopeFile) && readFileSync(scopeFile, 'utf8') !== scopeText) { log(`DRIFT ${scopeFile}`); bad++; }
      for (const [i, file] of objects.entries()) {
        if (i % 10000 === 0) phase(`objects ${i}/${objects.length}`);
        const target = join(root, 'obj', `${file.sha256}.bin`);
        if (existsSync(target) && sha256(readFileSync(target)) !== file.sha256) { log(`DRIFT ${target}`); bad++; }
        // The .br is the same bytes: it decodes to the object's sha.
        if (existsSync(`${target}.br`) && sha256(brotliDecompressSync(readFileSync(`${target}.br`))) !== file.sha256) { log(`DRIFT ${target}.br`); bad++; }
      }
    }
  }
  log(`korean rows added=${korean.added} tw rows added=${tw.added} unencodable=${korean.unencodable} maps=${maps.length} covered=${world.covered.length} aliases=${Object.keys(aliases).length}`);
  log(`${bad ? 'FAIL' : 'ok'} ${mode} files=${record.fileCount} objects=${record.objectCount} totalBytes=${record.totalBytes} tree=${record.treeSha256} wrote=${wrote}`);
  return { bad, wrote, record };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--stage');
  const { bad } = await run(process.argv[2], { clientRoot: process.env.RO_CLIENT_FULL, stage: at > 0 ? process.argv[at + 1] : null });
  process.exitCode = bad ? 1 : 0;
}
