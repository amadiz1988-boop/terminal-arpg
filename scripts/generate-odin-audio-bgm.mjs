// G8L-211 (town music): the BGM the map music table names, from the authorized client (loose BGM/NN.mp3), placed as the sfx pack is placed:
// a tracked record (bytes + sha256 only) and the files under public/ro/client/bgm/ (.gitignore'd, deployed as private assets, only added).
// Usage: RO_CLIENT_FULL=<ro-client-full> node scripts/generate-odin-audio-bgm.mjs --write [--stage <dir>] | --check
// Which tracks: the values of the client's data/mp3nametable.txt (the table scripts/gen-map-bgm-table.mjs pins and reads like Legacy), plus 01.mp3 (the
// fallback). A track the first release (docs/project-control/web-runtime-assets-manifest-v1.2.0.json, public/ro/client/bgm/) already holds, with the
// client's bytes, is used as it is and not recorded again; a track that release holds with other bytes stops the run.
// --write puts only what is absent or differs (a second run writes 0 files); --stage <dir> puts the new files under <dir>/public/ro/client/bgm/ too.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SOURCE, bgmFileOf, mapTracks, parseNameTable, recordedBgmFiles } from './gen-map-bgm-table.mjs';
import { readClientManifest, sha256 } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');
export const RECORD_PATH = 'docs/project-control/odin-audio-bgm-v1-private-assets.json';
export const RUNTIME_DIR = 'public/ro/client/bgm';
const FIRST_RELEASE = 'docs/project-control/web-runtime-assets-manifest-v1.2.0.json';

const clientBgm = (clientRoot, row) => join(clientRoot, 'extract', 'raw', 'loose', ...row.safe.split('\\'));

export function buildRecord({ clientRoot, manifest }) {
  const table = readFileSync(join(clientRoot, 'extract', 'raw', 'data', 'data', 'mp3nametable.txt'));
  if (sha256(table) !== SOURCE.sha256) throw new Error(`mp3nametable.txt is not the pinned ${SOURCE.sha256}`);
  const wanted = new Set(['01.mp3', ...Object.values(mapTracks(parseNameTable(table))).filter(Boolean)]);
  const held = recordedBgmFiles(JSON.parse(readFileSync(join(repo, FIRST_RELEASE), 'utf8')));
  const heldSha = new Map(JSON.parse(readFileSync(join(repo, FIRST_RELEASE), 'utf8')).assets.map(a => [a.relative_path.split('/').at(-1), a.sha256]));
  const files = [], absent = [], reused = [];
  for (const track of [...wanted].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1))) {
    const row = manifest.rows.get(`bgm/${track.toLowerCase()}`);
    if (!row) { absent.push(track); continue; }
    if (held[track]) {
      if (heldSha.get(held[track]) !== row.sha256) throw new Error(`${held[track]} of the first release differs from the client's ${track}`);
      reused.push(track);
      continue;
    }
    files.push({ path: track, bytes: row.size, sha256: row.sha256, source: row.source });
  }
  return { schema: 'odin-audio-bgm-private-assets/1',
    source: '台版客戶端散檔 BGM/NN.mp3（授權素材，不進 Git，.gitignore 擋 public/ro/client/**/*.mp3）；本檔只記 bytes／sha256。',
    client: { manifestSha256: manifest.sha256, manifestRows: manifest.count }, table: { path: SOURCE.path, sha256: SOURCE.sha256 },
    runtimeDir: RUNTIME_DIR, firstRelease: FIRST_RELEASE, requestedCount: wanted.size, reusedFromFirstRelease: reused, absentInClient: absent,
    fileCount: files.length, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0), files };
}

function put(file, source) {
  if (existsSync(file) && sha256(readFileSync(file)) === sha256(readFileSync(source))) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, readFileSync(source));
  return true;
}

export function run(mode, { clientRoot, stage = null, log = console.log } = {}) {
  if (!['--write', '--check'].includes(mode)) throw new Error('usage: --write [--stage <dir>] | --check');
  if (!clientRoot) throw new Error('RO_CLIENT_FULL is required');
  const manifest = readClientManifest(clientRoot), record = buildRecord({ clientRoot, manifest });
  const text = `${JSON.stringify(record, null, 1)}\n`, recordFile = join(repo, RECORD_PATH);
  let wrote = 0, bad = 0;
  const roots = [join(repo, RUNTIME_DIR), ...(stage ? [join(stage, RUNTIME_DIR)] : [])];
  if (mode === '--write') {
    if (!existsSync(recordFile) || readFileSync(recordFile, 'utf8') !== text) { writeFileSync(recordFile, text); wrote++; }
    for (const root of roots) for (const file of record.files) {
      const source = clientBgm(clientRoot, manifest.rows.get(`bgm/${file.path}`));
      if (sha256(readFileSync(source)) !== file.sha256) throw new Error(`client file differs from its manifest row: ${file.path}`);
      if (put(join(root, file.path), source)) wrote++;
    }
  } else {
    if (!existsSync(recordFile) || readFileSync(recordFile, 'utf8') !== text) { log(`DRIFT ${RECORD_PATH}`); bad++; }
    for (const root of roots) for (const file of record.files) {
      const target = join(root, file.path);
      if (existsSync(target) && sha256(readFileSync(target)) !== file.sha256) { log(`DRIFT ${target}`); bad++; }
    }
  }
  log(`${bad ? 'FAIL' : 'ok'} ${mode} requested=${record.requestedCount} reused=${record.reusedFromFirstRelease.length} new=${record.fileCount} bytes=${record.totalBytes} absent=${record.absentInClient.length} wrote=${wrote}`);
  return { bad, wrote, record };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--stage');
  const { bad } = run(process.argv[2], { clientRoot: process.env.RO_CLIENT_FULL, stage: at > 0 ? process.argv[at + 1] : null });
  process.exitCode = bad ? 1 : 0;
}
