// G8L-211 plan B (B2): the private raw client subset Legacy reads on the eye's first map.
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
import { collectSounds } from './lib/odin-rbl-sounds.mjs';
import { actorNames, mapNames, worldScope } from './lib/odin-rbl-closure.mjs';
import { loadOwners } from './lib/private-asset-owners.mjs';
import { INDEX_FILE, RECORD_PATH, RUNTIME_DIR, SELECTION_PATH, buildRecord, clientFile, payloadOf, readClientManifest, sha256, verifyRecord } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');

// Writes bytes only when the file is absent or differs; answers whether it wrote.
function put(file, bytes) {
  if (existsSync(file) && readFileSync(file).equals(bytes)) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return true;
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
  const sounds = collectSounds({ names: [...new Set([...selection.requested, ...world.found, ...actors.found])], manifest, clientRoot });
  const scope = { ...selection.scope, maps: world.covered, jobs, mobs };
  const record = buildRecord({ selection, manifest, sounds, world, actors, scope, owners: loadOwners(repo) });
  const problems = verifyRecord(record);
  if (problems.length) throw new Error(`record refused:\n${problems.join('\n')}`);
  const text = Buffer.from(`${JSON.stringify(record, null, 1)}\n`);
  const { index, objects } = payloadOf(record);
  const roots = [join(repo, RUNTIME_DIR), ...(stage ? [join(stage, RUNTIME_DIR)] : [])];
  let wrote = 0, bad = 0;
  if (mode === '--write') {
    if (put(join(repo, RECORD_PATH), text)) wrote++;
    for (const root of roots) {
      if (put(join(root, INDEX_FILE), Buffer.from(index))) wrote++;
      for (const file of objects) {
        const target = join(root, 'obj', `${file.sha256}.bin`);
        if (existsSync(target) && sha256(readFileSync(target)) === file.sha256) continue;
        const bytes = readFileSync(clientFile(clientRoot, manifest.rows.get(file.key)));
        if (sha256(bytes) !== file.sha256) throw new Error(`client file differs from its manifest row: ${file.path}`);
        if (put(target, bytes)) wrote++;
      }
    }
  } else {
    const committed = existsSync(join(repo, RECORD_PATH)) ? readFileSync(join(repo, RECORD_PATH)) : null;
    if (!committed?.equals(text)) { log(`DRIFT ${RECORD_PATH}`); bad++; }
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
