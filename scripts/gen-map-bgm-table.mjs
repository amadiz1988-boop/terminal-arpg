// G8L-211 Q4: the map -> BGM table of the Dashboard, generated from the client's data/mp3nametable.txt the way roBrowserLegacy
// (00018f7) reads it: DB/DBManager.js:560-566 loadTable('data/mp3nametable.txt', '#', 2, ...) -> MapTable[key].mp3, and
// Audio/BGM.js:95-98 play(), which keeps only the `NN.mp3` of the value.
//   node scripts/gen-map-bgm-table.mjs --check [--source <mp3nametable.txt>]   read-only; with the source every output byte is
//                                                                              rebuilt, without it the output's own digest,
//                                                                              file list and missing list are verified
//   node scripts/gen-map-bgm-table.mjs --write --source <mp3nametable.txt>     regenerate
// The source is the authorized client's file (data.grf, not in Git); its bytes are pinned below. Which BGM files exist comes
// from the private asset records in Git (the first release's and the town-music one); a track the record does not have is listed in `missing`, never looked for elsewhere.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repo = fileURLToPath(new URL('../', import.meta.url));
export const OUTPUT_PATH = 'ops/ro-stack/dashboard/map-bgm.generated.js';
export const RECORD_PATH = 'docs/project-control/web-runtime-assets-manifest-v1.2.0.json';
export const SOURCE = Object.freeze({
  path: 'data/mp3nametable.txt', // inside the client's data.grf
  sha256: 'b2e6ba793c1dc48627a8b47d80e0e33875375491c9e16800e93a8f2621b52f28',
});
const BGM_DIRECTORY = 'public/ro/client/bgm/';
const sha256 = value => createHash('sha256').update(value).digest('hex');

// DBManager.js:4725-4743 loadTable with separator '#' and size 2. The names are ASCII, so the client code page does not matter.
// A pair is handed over when the next one starts (:4735-4738): the text after the last '#' is what ends the last pair.
export function parseNameTable(bytes) {
  const content = ('\n' + Buffer.from(bytes).toString('latin1')).replace(/\n(\/\/[^\n]+)/g, '');
  const elements = content.split('#'), pairs = [], args = Array.from({ length: 3 });
  for (let i = 0; i < elements.length; i++) {
    if (i % 2 === 0) {
      if (i) pairs.push([args[1], args[2]]);
      args[0] = i;
    }
    args[(i % 2) + 1] = elements[i].replace(/^\s+|\s+$/g, '');
  }
  return pairs;
}

// BGM.js:94-98: what play() goes on with. null = play() returns and the track that is playing stays.
export function bgmFileOf(value) {
  if (!value) return null;
  if (value.match(/bgm/i)) return value.match(/\w+\.mp3/i)?.toString() ?? null;
  return value;
}

// MapTable (DBManager.js:564): a later row of the same map replaces the earlier one. An empty value is no entry here, because
// MapRenderer.js:607 `(mapInfo && mapInfo.mp3) || '01.mp3'` treats it as one.
// Ours, not RBL's: a key that is not `name.rsw` or a track that is not `name.mp3` stops the run. RBL would keep such a row (no map
// could match it, or the file would fail to load); the page's lookup relies on these two shapes.
export function mapTracks(pairs) {
  const tracks = {};
  for (const [key, value] of pairs) {
    if (!/^[\w@-]+\.rsw$/.test(key)) throw new Error(`mp3nametable: unexpected map key ${JSON.stringify(key)}`);
    const track = value ? bgmFileOf(value) : null;
    if (track !== null && !/^\w+\.mp3$/i.test(track)) throw new Error(`mp3nametable: unexpected track ${JSON.stringify(value)} for ${key}`);
    if (value) tracks[key] = track;
    else delete tracks[key];
  }
  return Object.fromEntries(Object.entries(tracks).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// The client BGM files of the private asset record: `NN.mp3` -> the name it has under /ro/client/bgm/.
export function recordedBgmFiles(record) {
  const files = {};
  for (const asset of record.assets) {
    if (!asset.relative_path?.startsWith(BGM_DIRECTORY) || asset.required_for_web_runtime !== true) continue;
    const name = asset.relative_path.slice(BGM_DIRECTORY.length), match = name.match(/^(\d+)(?:-[a-z]+)?\.mp3$/);
    if (!match) continue;
    const track = `${match[1]}.mp3`;
    if (Object.hasOwn(files, track)) throw new Error(`asset record: two files for BGM ${track}`);
    files[track] = name;
  }
  if (!files['01.mp3']) throw new Error('asset record: BGM 01.mp3 (the fallback) is missing');
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => parseInt(a, 10) - parseInt(b, 10)));
}

// The tracks the town-music record adds (scripts/generate-odin-audio-bgm.mjs): `NN.mp3` under the same /ro/client/bgm/. A track both records hold stops the run.
export const ADDED_RECORD_PATH = 'docs/project-control/odin-audio-bgm-v1-private-assets.json';
export function withAddedBgm(files, added) {
  const merged = { ...files };
  for (const file of added.files) {
    if (!/^\d+\.mp3$/.test(file.path) || Object.hasOwn(merged, file.path)) throw new Error(`BGM record: bad or doubled track ${file.path}`);
    merged[file.path] = file.path;
  }
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => parseInt(a, 10) - parseInt(b, 10)));
}

export function missingTracks(tracks, files) {
  const named = new Set(Object.values(tracks).filter(Boolean));
  return [...named].filter(track => !Object.hasOwn(files, track)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1));
}

export const tableDigest = ({ files, missing, tracks }) => sha256(JSON.stringify({ files, missing, tracks }));

export function renderMapBgm({ sourceSha256, pairs, files, tracks }) {
  const missing = missingTracks(tracks, files);
  const data = {
    schema: 1,
    source: { path: SOURCE.path, sha256: sourceSha256, pairs: pairs.length, maps: Object.keys(tracks).length },
    record: RECORD_PATH,
    digest: tableDigest({ files, missing, tracks }),
    root: '/ro/client/bgm/',
    files,
    missing,
    tracks,
  };
  const serialized = JSON.stringify(data, null, 1).replaceAll('<', '\\u003c');
  return `// GENERATED by scripts/gen-map-bgm-table.mjs --write. Do not edit.
// tracks: the client's data/mp3nametable.txt as roBrowserLegacy reads it (DBManager.js:560-566, BGM.js:95-98); null = play() returns.
// files: the client BGM the private asset record has; missing: tracks the table names that it does not have (they play 01.mp3).
(() => {
  'use strict';
  const freeze = value => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  };
  globalThis.roMapBgm = freeze(${serialized});
})();
`;
}

export function readOutput(content) {
  const sandbox = vm.createContext({});
  vm.runInContext(content, sandbox);
  return JSON.parse(JSON.stringify(sandbox.roMapBgm ?? null));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// pin: the sha256 the source must have. The command line always uses SOURCE.sha256; a test hands in its own file and that file's.
export function generate({ mode = '--check', repository = repo, source = null, pin = SOURCE.sha256 } = {}) {
  if (!['--write', '--check'].includes(mode)) throw new Error('Expected --write or --check');
  const record = JSON.parse(readFileSync(join(repository, RECORD_PATH), 'utf8'));
  const files = withAddedBgm(recordedBgmFiles(record), JSON.parse(readFileSync(join(repository, ADDED_RECORD_PATH), 'utf8'))), output = join(repository, OUTPUT_PATH);
  const stale = why => new Error(`map-bgm.generated.js ${why}; run node scripts/gen-map-bgm-table.mjs --write --source <mp3nametable.txt>`);
  if (!source) {
    if (mode === '--write') throw new Error('--write needs --source <the client data/mp3nametable.txt>');
    if (!existsSync(output)) throw stale('is missing');
    const data = readOutput(readFileSync(output, 'utf8'));
    if (!data || data.schema !== 1) throw stale('has no table');
    if (data.source?.sha256 !== pin) throw stale('was not made from the pinned source');
    if (data.digest !== tableDigest(data)) throw stale('was edited by hand (digest)');
    if (!same(data.files, files)) throw stale('does not match the BGM files of the asset record');
    if (!same(data.missing, missingTracks(data.tracks, files))) throw stale('has a wrong missing list');
    return { mode, verified: 'digest', maps: Object.keys(data.tracks).length, files: Object.keys(files).length, missing: data.missing.length };
  }
  const bytes = readFileSync(source), sourceSha256 = sha256(bytes);
  if (sourceSha256 !== pin) throw new Error(`source sha256 ${sourceSha256} is not the pinned ${pin}`);
  const pairs = parseNameTable(bytes), tracks = mapTracks(pairs);
  const content = renderMapBgm({ sourceSha256, pairs, files, tracks });
  if (mode === '--check') {
    if (!existsSync(output) || readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== content) throw stale('is out of date');
  } else writeFileSync(output, content);
  return { mode, verified: 'source', maps: Object.keys(tracks).length, files: Object.keys(files).length, missing: missingTracks(tracks, files).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let mode, repository = repo, source = process.env.RO_MP3NAMETABLE || null;
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
      if (['--check', '--write'].includes(args[i]) && !mode) mode = args[i];
      else if (args[i] === '--root' && args[i + 1]) repository = resolve(args[++i]);
      else if (args[i] === '--source' && args[i + 1]) source = resolve(args[++i]);
      else throw new Error('Usage: gen-map-bgm-table.mjs [--check|--write] [--source <mp3nametable.txt>] [--root <repository>]');
    }
    console.log(JSON.stringify(generate({ mode, repository, source })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
