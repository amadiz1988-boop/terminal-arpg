// G8L-211 plan B (B2): the private raw client subset Legacy reads on the eye's first map. Shared by the trace (which files Legacy asks for),
// the generator (record + content-addressed payload) and their offline test.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { loadOwners, ownerUrl } from './private-asset-owners.mjs';

export const RECORD_PATH = 'docs/project-control/odin-rbl-v1-private-assets.json';
export const SELECTION_PATH = 'docs/project-control/odin-rbl-v1-selection.json';
export const RUNTIME_DIR = 'public/ro/client/rbl';
export const INDEX_FILE = 'index.json';

// The trace's scope (scripts/trace-odin-rbl-assets.mjs): one map played through, which gives the names only a run shows (the damage skin,
// the shadow, every hair of either sex, the weapon-less swing and hit sounds). The tree's own scope is wider: every map, its spawns and every
// job (scripts/lib/odin-rbl-closure.mjs, the record's scope). Monsters here are the map's spawns that rAthena loads
// (npc/re/scripts_monsters.conf:6,104 -> npc/re/mobs/fields/prontera.txt:94-114, npc/re/mobs/championmobs.txt:252-256); the hero's job is
// the Novice the eye's test character plays (LESSONS 11/11 #609), either sex, every hair style the server allows (conf/battle/client.conf:17-18
// min/max_hair_style 0..42). Hair colour palettes are the look item's (09). Anything else keeps the eye's current picture (odin-rbl-stage covers).
export const SCOPE = Object.freeze({
  maps: Object.freeze(['prt_fild08']),
  jobs: Object.freeze([0]),
  sexes: Object.freeze([0, 1]),
  hairs: Object.freeze(Array.from({ length: 43 }, (_, i) => i)),
  mobs: Object.freeze([1002, 1007, 1008, 1063, 2398, 2696, 2697, 2698, 2699, 2770]),
});

// 素材共用（11/29）：位元組已在 sfxpack／damage／fx 紀錄的檔，這裡只記 sharedFrom:{record,path}（沒有 sha256），sha 從擁有者那列取。
let ownerShas = null;
const sharedSha = ({ record, path }) => {
  ownerShas ??= new Map([...loadOwners(join(import.meta.dirname, '../..'))].map(([sha, o]) => [`${o.record}|${o.path}`, sha]));
  return ownerShas.get(`${record}|${path}`);
};
export const shaOf = file => file.sha256 ?? (file.sharedFrom ? sharedSha(file.sharedFrom) : undefined);

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// MANIFEST.csv of ro-client-full: cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner.
// Keyed by Legacy's name (cp949 bytes as latin1, rblKey); the assumed winner of a name that several GRFs hold wins.
export function readClientManifest(clientRoot) {
  const bytes = readFileSync(join(clientRoot, 'MANIFEST.csv'));
  const rows = new Map();
  let count = 0;
  for (const line of bytes.toString('utf8').split(/\r?\n/).slice(1)) {
    const c = line.split(',');
    if (c.length < 10) continue;
    count++;
    const key = rblKey(Buffer.from(c[0], 'base64').toString('latin1'));
    const row = { path: c[1], safe: c[2], source: c[3], size: Number(c[4]), sha256: c[5], winner: c[9].trim() === '1' };
    if (!rows.has(key) || row.winner) rows.set(key, row);
  }
  return { sha256: sha256(bytes), count, rows };
}

export const clientFile = (clientRoot, row) => join(clientRoot, 'extract', 'raw', row.source.replace(/\.grf$/i, ''), ...row.safe.split('\\'));

// The record: every selected name with its client row, and the tree's own digest (sorted key<TAB>sha lines), so a deploy can check the tree.
// sounds (scripts/lib/odin-rbl-sounds.mjs): the wavs the selected ACTs and RSWs refer to; the ones the client holds join the tree, the rest are listed.
// world (scripts/lib/odin-rbl-closure.mjs mapNames): the maps' ground, models and textures their own RSW/GND/RSM name; the covered maps' join the tree.
// actors (actorNames): the spawns' and jobs' sprites and the jobs' hit sounds. scope: what the stage draws (index.scope, odin-rbl-stage covers).
export function buildRecord({ selection, manifest, sounds = { found: [], absent: [] }, world = { maps: [], found: [], absent: [], covered: [], uncovered: {} },
  actors = { mobs: [], jobs: [], found: [], absent: [] }, skills = { found: [], absent: [] }, scope = selection.scope, owners = new Map() }) {
  const files = [], missing = [];
  const requested = new Set(selection.requested);
  const fromWorld = world.found.filter(key => !requested.has(key));
  const fromActors = actors.found.filter(key => !requested.has(key) && !world.found.includes(key));
  const base = new Set([...requested, ...world.found, ...actors.found]);
  const fromSounds = sounds.found.filter(key => !base.has(key));
  for (const key of fromSounds) base.add(key);
  const fromSkills = skills.found.filter(key => !base.has(key)).sort();
  for (const key of [...base, ...fromSkills].sort()) {
    const row = manifest.rows.get(key);
    if (!row) { missing.push(key); continue; }
    const shared = owners.get(row.sha256);
    files.push({ key, path: row.path, source: row.source, bytes: row.size, ...(shared ? { sharedFrom: { record: shared.record, path: shared.path } } : { sha256: row.sha256 }) });
  }
  const objects = new Map(files.filter(file => file.sha256).map(file => [file.sha256, file.bytes]));
  return {
    schema: 'odin-rbl-private-assets/1',
    source: 'Licensed client files Legacy (roBrowserLegacy 00018f7) reads for the scope below, byte for byte; payloads excluded from Git.',
    scope,
    client: { manifestSha256: manifest.sha256, manifestRows: manifest.count },
    selectionSha256: sha256(Buffer.from(JSON.stringify(selection))),
    world: { maps: world.maps, covered: world.covered, uncovered: world.uncovered, fromClosure: fromWorld, absent: world.absent },
    actors: { mobs: actors.mobs, jobs: actors.jobs, fromTables: fromActors, absent: actors.absent },
    skills: { fromTables: fromSkills, absent: skills.absent },
    sounds: { fromTables: fromSounds, absent: sounds.absent },
    runtimeDir: RUNTIME_DIR,
    treeSha256: treeDigest(files),
    fileCount: files.length,
    objectCount: objects.size,
    totalBytes: [...objects.values()].reduce((a, b) => a + b, 0),
    missing,
    files,
  };
}
export const treeDigest = files => sha256(Buffer.from(files.map(file => `${file.key}\t${shaOf(file)}\n`).join(''), 'latin1'));

// The payload: one object per content (obj/<sha256>.bin) and the index the dashboard and the stage read.
export function payloadOf(record) {
  const index = { schema: 'odin-rbl-index/1', scope: record.scope, treeSha256: record.treeSha256, files: {} };
  for (const file of record.files) index.files[file.key] = shaOf(file);
  // 共用的檔不放 obj：index.shared 記 sha -> 擁有者的網址，伺服器從那裡讀。
  const shared = Object.fromEntries(record.files.filter(file => file.sharedFrom).map(file => [shaOf(file), ownerUrl(file.sharedFrom)]));
  if (Object.keys(shared).length) index.shared = shared;
  const objects = [...new Map(record.files.filter(file => file.sha256).map(file => [file.sha256, file])).values()];
  return { index: `${JSON.stringify(index)}\n`, objects };
}

// Problems a record must not have (the generator refuses to write one, the offline test reads the committed one).
export function verifyRecord(record) {
  const problems = [];
  if (record.missing.length) problems.push(`not in the client: ${record.missing.join(', ')}`);
  if (record.skills?.absent.length) problems.push(`skill assets not in the client: ${record.skills.absent.join(', ')}`);
  const keys = record.files.map(file => file.key);
  if (keys.some((key, i) => i && keys[i - 1] >= key)) problems.push('files are not sorted and unique');
  const worldKeys = new Set(record.world?.fromClosure ?? []);
  for (const file of record.files) {
    if (file.key !== rblKey(file.key)) problems.push(`not a Legacy key: ${file.key}`);
    if (!/^[0-9a-f]{64}$/.test(shaOf(file) ?? '')) problems.push(`bad sha: ${file.key}`);
    if (file.sharedFrom && file.sha256) problems.push(`both sha256 and sharedFrom: ${file.key}`);
    // 11/04 had no models (the eye drew none); a map's buildings are models, so a model is allowed only as a covered map's own reference.
    if (/^data\/model\//.test(file.key) && !worldKeys.has(file.key)) problems.push(`a model that no covered map refers to is in the tree: ${file.key}`);
  }
  if (record.treeSha256 !== treeDigest(record.files)) problems.push('treeSha256 does not match the files');
  const have = new Set(keys);
  for (const map of [...record.scope.maps, ...(record.world?.covered ?? [])]) for (const ext of ['rsw', 'gnd', 'gat']) if (!have.has(`data/${map}.${ext}`)) problems.push(`${map}.${ext} missing`);
  // The stage draws exactly the maps the tree holds whole: an uncovered map keeps the eye's own picture.
  if (record.world && JSON.stringify(record.scope.maps) !== JSON.stringify(record.world.covered)) problems.push('scope.maps is not the covered maps');
  for (const map of Object.keys(record.world?.uncovered ?? {})) if (record.world.covered.includes(map)) problems.push(`${map} is both covered and uncovered`);
  return problems;
}
