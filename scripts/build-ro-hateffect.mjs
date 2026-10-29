// W0: offline hat-effect (特效時裝) packaging. Client bytes stay outside Git; output must be outside the repository.
//
//   node scripts/build-ro-hateffect.mjs --raw <extracted TW root> --manifest <TW MANIFEST.csv> --ids <ids.json|1,2,3> --out <dir>
//        [--kr-raw <KR root> --kr-manifest <KR MANIFEST.csv>] [--kr-ids <hateffectids.lub> --kr-info <hateffectinfo.lub>]
//
// Reads HatEFID/hatEffectTable with the table-only Lua reader, packs STR -> RFX1, textures -> RTX1, numeric SPR effects -> RAP1 into
// the A0 content-addressed store (<out>/store-a), reads it back with the reference consumer, rebuilds it to prove written=0 and
// builds a second store (<out>/store-b) that must be byte-identical. TW first, KR only fills what TW lacks.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, sep, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib/ro-appearance-pack.mjs';
import { manifestSource, chainSources } from './lib/ro-hateffect-source.mjs';
import { readHatTables } from './lib/ro-hateffect-tables.mjs';
import { buildHatEffects } from './lib/ro-hateffect-pack.mjs';
import { readHatEffects } from './lib/ro-hateffect-consumer.mjs';

const args = Object.fromEntries(Array.from({ length: (process.argv.length - 2) / 2 }, (_, i) => [process.argv[2 + i * 2].replace(/^--/, ''), process.argv[3 + i * 2]]));
for (const key of ['raw', 'manifest', 'ids', 'out']) if (!args[key]) throw new Error(`--${key} required`);
if (!!args['kr-raw'] !== !!args['kr-manifest']) throw new Error('--kr-raw and --kr-manifest go together');
if (!!args['kr-ids'] !== !!args['kr-info']) throw new Error('--kr-ids and --kr-info go together');

function physicalPath(value) {
  let parent = resolve(value); const suffix = [];
  while (!existsSync(parent)) {
    const next = dirname(parent); if (next === parent) throw new Error('Cannot resolve filesystem root');
    suffix.unshift(basename(parent)); parent = next;
  }
  const path = resolve(realpathSync.native(parent), ...suffix);
  return process.platform === 'win32' ? path.toLowerCase() : path;
}
const repo = physicalPath(fileURLToPath(new URL('..', import.meta.url))), target = physicalPath(args.out);
if (target === repo || target.startsWith(repo + sep)) throw new Error('Build output must be outside the repository');

const idsText = existsSync(args.ids) ? readFileSync(args.ids, 'utf8') : args.ids;
const parsedIds = /^\s*[\[{]/.test(idsText) ? JSON.parse(idsText) : idsText.split(',').map(Number);
const ids = Array.isArray(parsedIds) ? parsedIds : parsedIds.ids;

const tw = manifestSource({ origin: 'tw', manifest: args.manifest, raw: args.raw });
const roots = [tw];
if (args['kr-raw']) roots.push(manifestSource({ origin: 'kr', manifest: args['kr-manifest'], raw: args['kr-raw'] }));
const sources = chainSources(roots);
const TABLES = ['data', 'luafiles514', 'lua files', 'hateffectinfo', ''].join('\\');
const twIds = tw.read(`${TABLES}hateffectids.lub`), twInfo = tw.read(`${TABLES}hateffectinfo.lub`);
if (!twIds || !twInfo) throw new Error('TW hateffectids/hateffectinfo.lub not found in MANIFEST');
const sets = [{ origin: 'tw', ids: twIds.bytes, info: twInfo.bytes }];
const tableFiles = [[`${TABLES}hateffectids.lub`, twIds.sha256], [`${TABLES}hateffectinfo.lub`, twInfo.sha256]];
if (args['kr-ids']) {
  const a = readFileSync(args['kr-ids']), b = readFileSync(args['kr-info']);
  sets.push({ origin: 'kr', ids: a, info: b }); tableFiles.push(['kr:hateffectids.lub', sha256(a)], ['kr:hateffectinfo.lub', sha256(b)]);
}
const tables = readHatTables(sets);

const out = resolve(args.out); mkdirSync(out, { recursive: true });
const client = used => sha256([...tableFiles, ...used].sort(([x], [y]) => x.localeCompare(y, 'en')).map(([p, h]) => p + String.fromCharCode(9) + h).join(String.fromCharCode(10)));
const options = { ids, tables, sources, client };
const a = buildHatEffects({ ...options, out: join(out, 'store-a') });
const loaded = await readHatEffects(join(out, 'store-a'), a.rootRel);
const repeat = buildHatEffects({ ...options, out: join(out, 'store-a') });
if (repeat.state.written !== 0 || repeat.rootRel !== a.rootRel) throw new Error('Rebuild into the same store wrote files');
const b = buildHatEffects({ ...options, out: join(out, 'store-b') });
function snapshot(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true }).filter(f => f.isFile()).map(f => {
    const file = join(f.parentPath, f.name);
    if (!file.endsWith('.br')) throw new Error(`Unexpected store file ${file}`);
    return [file.slice(dir.length).replaceAll('\\', '/'), sha256(readFileSync(file))];
  }).sort(([x], [y]) => x.localeCompare(y, 'en'));
}
const filesA = snapshot(join(out, 'store-a')), filesB = snapshot(join(out, 'store-b'));
if (JSON.stringify(filesA) !== JSON.stringify(filesB) || a.rootRel !== b.rootRel) throw new Error('Dual store comparison failed');

const origins = {};
for (const s of a.sources) origins[s.origin] = (origins[s.origin] ?? 0) + 1;
const result = { pass: true, rootRel: a.rootRel, client: a.fingerprint, selection: ids.length, built: a.entries.size,
  kinds: { str: a.details.filter(d => d.kind === 'str').length, spr: a.details.filter(d => d.kind === 'spr').length },
  files: a.state.files, bytes: a.state.bytes, written: repeat.state.written, deterministic: true, dualStore: true, readBack: { entries: loaded.entries.size, objects: loaded.objects.size, decodedBytes: loaded.decodedBytes },
  stats: a.stats, missing: a.missing, unsupported: a.unsupported, oversizeDeferred: a.oversizeDeferred, sourceOrigins: origins,
  maxRss: process.resourceUsage().maxRSS * 1024, details: a.details, tableOrigins: [...tables.entries.values()].reduce((m, e) => (m[e.tableOrigin] = (m[e.tableOrigin] ?? 0) + 1, m), {}) };
writeFileSync(join(out, 'build-report.json'), JSON.stringify({ ...result, fileHashes: filesA, sources: a.sources }, null, 2) + '\n');
console.log(JSON.stringify({ ...result, details: undefined }));
