// RO_CLIENT_FULL=<GRF extraction with MANIFEST.csv> node scripts/generate-odin-fx-pack.mjs --write --stage <private-dir>
// --check verifies generated metadata and every staged asset. No production writes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildEffectTables, loadEffectSource, renderEffectModule } from './lib/rbl-effect-tables.mjs';
import { ownersBefore } from './lib/private-asset-owners.mjs';
import { buildPack, openClient, sha256, RUNTIME_DIR, RECORD_PATH, TABLE_PATH } from './lib/odin-fx-pack.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const json = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const scope = () => json('scripts/fixtures/odin-fx-scope.json');
export function loadSelectedTable() {
  return buildEffectTables(loadEffectSource(), json('docs/ro-asset-index/skills.json').entries.map(e => e.skillId),
    json('scripts/fixtures/odin-fx-mob-skills.json').ids, scope().effectIds);
}
// The approved wav names outside every EffectTable row (odin-fx-scope.json sounds).
export const loadScopeSounds = () => scope().sounds;

export async function generate({ mode, clientRoot, stage, repository = repo }) {
  if (!['--write', '--check'].includes(mode) || !clientRoot || !stage)
    throw new Error('Usage: RO_CLIENT_FULL=<dir> node scripts/generate-odin-fx-pack.mjs --write|--check --stage <private-dir>');
  const table = loadSelectedTable();
  const { outputs, record } = await buildPack(table, await openClient(clientRoot), loadScopeSounds(), ownersBefore(repository, 'odin-fx-v1'));
  const metadata = new Map([
    [RECORD_PATH, Buffer.from(`${JSON.stringify(record, null, 1)}\n`)],
    [TABLE_PATH, Buffer.from(renderEffectModule(table))],
  ]);
  const targets = [...outputs].map(([path, bytes]) => [join(stage, RUNTIME_DIR, path), bytes]);
  const tracked = [...metadata].map(([path, bytes]) => [join(repository, path), bytes]);
  if (mode === '--check') {
    const drift = [...targets, ...tracked].filter(([path, bytes]) => !existsSync(path) || !readFileSync(path).equals(bytes));
    if (drift.length) throw new Error(`FX DRIFT: ${drift.map(([path]) => path).join(', ')}`);
  } else {
    for (const [path, bytes] of targets) if (existsSync(path) && !readFileSync(path).equals(bytes)) throw new Error(`Private asset collision (append only): ${path}`);
    for (const [path, bytes] of targets) {
      mkdirSync(dirname(path), { recursive: true });
      try { writeFileSync(path, bytes, { flag: 'wx' }); }
      catch (error) {
        if (error.code !== 'EEXIST' || !readFileSync(path).equals(bytes)) throw error;
      }
    }
    for (const [path, bytes] of tracked) {
      mkdirSync(dirname(path), { recursive: true });
      if (!existsSync(path) || !readFileSync(path).equals(bytes)) writeFileSync(path, bytes);
    }
  }
  console.log(JSON.stringify({ mode, effects: record.effectCount, files: record.fileCount, bytes: record.totalBytes,
    missing: record.missingCount, recordSha256: sha256(metadata.get(RECORD_PATH)) }));
  return record;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), mode = args.shift();
  if (args.length !== 2 || args[0] !== '--stage') throw new Error('Expected --stage <private-dir>');
  await generate({ mode, clientRoot: process.env.RO_CLIENT_FULL, stage: resolve(args[1]) });
}
