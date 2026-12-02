// G8L-211 plan B (B2): the private raw client subset Legacy reads for the eye's maps, actors and effects.
// Usage: RO_CLIENT_FULL=<ro-client-full (MANIFEST.csv + extract/raw)> node scripts/generate-odin-rbl-assets.mjs --write [--stage <dir>] | --check
// Input: every map a player can go to, its spawns and the game's jobs (worldScope: the map-cell pack's projection rows, the spawn index, the skill
//   trees; their textures, models and sprites read from the RSW/GND/RSM and Legacy DB tables, scripts/lib/odin-rbl-closure.mjs) and the selection
//   (SELECTION_PATH, the names Legacy asked for, made by scripts/trace-odin-rbl-assets.mjs --write) and the client; the wavs the
//   selected ACTs and RSWs refer to are read from those files' own tables (scripts/lib/odin-rbl-sounds.mjs), never listed by hand.
// --write: the record (RECORD_PATH, tracked) and the payload under public/ro/client/rbl/ (.gitignore'd): obj/<sha256>.bin, the client file's
//   bytes as they are, and index.json (Legacy's name -> sha, the scope). Only what differs is written: a second run writes 0 files.
//   --stage <dir>: the same payload also under <dir>/public/ro/client/rbl/ for the private asset release (deploy, see the record's runtimeDir).
// --check: the record is what the selection and client make now, and every local payload file has its recorded bytes. CI has no client; CI runs
//   scripts/test-g211-odin-rbl-assets.mjs (offline).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeStr } from './lib/odin-fx-codecs.mjs';
import AttackEffectTable from '../ops/ro-stack/dashboard/vendor/rbl/DB/Monsters/AttackEffectTable.js';
import { BOLT_KINDS } from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/BoltRainSim.js';
import { collectRequests, expandName, normalize, RECORD_PATH as FX_RECORD_PATH } from './lib/odin-fx-pack.mjs';
import { allEffectIds, buildEffectTables, loadEffectSource } from './lib/rbl-effect-tables.mjs';
import { collectSounds } from './lib/odin-rbl-sounds.mjs';
import { actorNames, mapNames, worldScope } from './lib/odin-rbl-closure.mjs';
import { paperdollNames } from './lib/odin-rbl-paperdoll.mjs';
import { musicNames } from './lib/odin-rbl-music.mjs';
import { generatedRow, guardianAssets } from './lib/odin-rbl-guardians.mjs';
import { loadOwners } from './lib/private-asset-owners.mjs';
import { keysFile, rblKeys, writeKeys } from './lib/asset-coverage-keys.mjs';
import { INDEX_FILE, RECORD_PATH, RUNTIME_DIR, SELECTION_PATH, buildRecord, clientFile, payloadOf, readClientManifest, sha256, verifyRecord } from './lib/odin-rbl-assets.mjs';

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

// Use the approved FX pack's original GRF names (not its converted PNG/JSON), plus the native-only effects.
function skillNames(manifest, clientRoot) {
  const { files } = JSON.parse(readFileSync(join(repo, FX_RECORD_PATH), 'utf8'));
  const ids = [...new Set([200, 201, 202, ...ONE_SHOT_EFFECTS, ...Object.values(AttackEffectTable.PROJECTILE), ...Object.values(AttackEffectTable.SPAWN)])].map(String);
  const table = buildEffectTables(loadEffectSource(), [], [], ids);
  for (const rows of Object.values(table.effects)) for (const row of rows) {
    // Legacy's sprite loader resolves this relative to data/sprite/이팩트/.
    const field = row.type === 'SPR' && row.file?.startsWith('../npc/') ? 'file' : 'spriteName';
    if (!row[field]?.startsWith('../npc/')) continue;
    row.absoluteSpriteName = `data/sprite/${row[field].slice(3)}`;
    delete row[field];
  }
  const { requests } = collectRequests(table);
  // EffectManager plays a row's wav when the effect starts (ef_*.wav): every wav of the whole EffectTable, not only the approved ids' (no sprite or texture added).
  const source = loadEffectSource(), wavs = new Set();
  const wavsOf = node => {
    if (!node || typeof node !== 'object') return;
    if (node.wav) for (const name of expandName(node.wav, node.rand)) wavs.add(normalize(`data/wav/${name}.wav`)); // collectRequests' own rule
    for (const value of Object.values(node)) wavsOf(value);
  };
  wavsOf(buildEffectTables(source, [], [], allEffectIds(source)).effects);
  // A wav the client lacks stays a 404 as in the original client (installSoundGuard takes it); only what it holds is shipped.
  const held = new Set([...manifest.rows.values()].map(row => normalize(row.path)));
  for (const path of wavs) if (!held.has(path)) wavs.delete(path);
  const requested = new Set([...files.map(file => file.sourceGrfPath), ...requests.keys(),
    ...Object.values(BOLT_KINDS).flatMap(({ frames, ring }) => [...frames, ring]).map(name => normalize(`data/texture/effect/${name}`)),
    'data/texture/effect/ice.tga', 'data/texture/effect/lockon128.tga', 'data/texture/effect/magic_target.tga',
    'data/sprite/이팩트/particle4.act', 'data/sprite/이팩트/particle4.spr', ...wavs]);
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

export function run(mode, { clientRoot, stage = null, log = console.log } = {}) {
  if (!['--write', '--check'].includes(mode)) throw new Error('usage: --write [--stage <dir>] | --check');
  if (!clientRoot) throw new Error('RO_CLIENT_FULL is required (the unpacked client with MANIFEST.csv)');
  const selection = JSON.parse(readFileSync(join(repo, SELECTION_PATH), 'utf8'));
  const manifest = readClientManifest(clientRoot);
  const { maps, spawns, jobs } = worldScope(repo);
  const world = { maps, ...mapNames({ maps, manifest, clientRoot }) };
  const mobs = [...new Set(world.covered.flatMap(map => spawns.get(map) ?? []))].sort((a, b) => a - b);
  const actors = { mobs, jobs, ...actorNames({ mobs, jobs, manifest }) };
  const { sexes, hairs } = selection.scope;
  // The follower guardians (gap 20): their client files, and their own body palettes made here (generated rows carry their bytes).
  const guardians = guardianAssets({ repo, manifest, clientRoot });
  for (const file of guardians.generated) manifest.rows.set(file.key, generatedRow(file));
  const paperdoll = { found: [...new Set([...paperdollNames({ repo, jobs, sexes, hairs, manifest }), ...guardians.found, ...guardians.generated.map(file => file.key)])] };
  const skills = skillNames(manifest, clientRoot);
  const music = musicNames({ maps: world.covered, manifest, clientRoot }); // the original BGM of the maps the eye draws (the eye's Legacy plays it, odin-rbl-stage)
  // Effect sprites don't play ACT sound indices; their sounds come from the effect rows.
  const sounds = collectSounds({ names: [...new Set([...selection.requested, ...world.found, ...actors.found, ...paperdoll.found])], manifest, clientRoot });
  const scope = { ...selection.scope, maps: world.covered, jobs, mobs };
  const record = buildRecord({ selection, manifest, sounds, world, actors, skills, paperdoll, music, guardians: { versions: guardians.versions, looks: guardians.looks, names: guardians.names, generated: guardians.generated.map(file => file.key) }, scope, owners: loadOwners(repo) });
  const problems = verifyRecord(record);
  if (problems.length) throw new Error(`record refused:\n${problems.join('\n')}`);
  const text = Buffer.from(`${JSON.stringify(record, null, 1)}\n`);
  const { index, objects } = payloadOf(record);
  const roots = [join(repo, RUNTIME_DIR), ...(stage ? [join(stage, RUNTIME_DIR)] : [])];
  let wrote = 0, bad = 0;
  if (mode === '--write') {
    if (put(join(repo, RECORD_PATH), text)) wrote++;
    if (writeKeys('rbl', rblKeys(JSON.parse(index)))) wrote++; // G2 素材完整性：鍵快照（scripts/data/asset-keys/rbl.json）
    for (const root of roots) {
      if (put(join(root, INDEX_FILE), Buffer.from(index))) wrote++;
      for (const file of objects) {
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
    if (!existsSync(keysFile('rbl')) || readFileSync(keysFile('rbl'), 'utf8') !== `${JSON.stringify(rblKeys(JSON.parse(index)))}\n`) { log('DRIFT scripts/data/asset-keys/rbl.json'); bad++; }
    for (const root of roots) {
      const indexFile = join(root, INDEX_FILE);
      if (existsSync(indexFile) && readFileSync(indexFile, 'utf8') !== index) { log(`DRIFT ${indexFile}`); bad++; }
      for (const file of objects) {
        const target = join(root, 'obj', `${file.sha256}.bin`);
        if (existsSync(target) && sha256(readFileSync(target)) !== file.sha256) { log(`DRIFT ${target}`); bad++; }
      }
    }
  }
  log(`${bad ? 'FAIL' : 'ok'} ${mode} files=${record.fileCount} objects=${record.objectCount} totalBytes=${record.totalBytes} tree=${record.treeSha256} wrote=${wrote}`);
  return { bad, wrote, record };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--stage');
  const { bad } = run(process.argv[2], { clientRoot: process.env.RO_CLIENT_FULL, stage: at > 0 ? process.argv[at + 1] : null });
  process.exitCode = bad ? 1 : 0;
}
