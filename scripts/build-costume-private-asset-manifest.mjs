#!/usr/bin/env node
// G8L-211 W-ASSET (W10): private release-asset record for the costume paperdoll
// sprites, and --stage, which prepares the deploy-211 items C-ASSET-1a/1b/…,
// C-ASSET-2 and C-ASSET-GC-n. Design: costume paperdoll v5 §3.3.3, §3.3.4;
// formats: docs/project-control/costume-paperdoll-asset-format.md §4.
// The sprites (scripts/build-ro-costume-paperdoll.mjs output) are never
// committed; Git holds only the record written here. Never touches PROD and
// never calls deploy-211: --stage only fills a local folder.
//
//   record: --root <costume out> --report <build-report.json> [--previous <record|NONE>] [--write <record.json>]
//   check : --check [--record <record.json>] [--allowlist <json>]   (CI; NATIVE_REPO=<rathena> adds pool coverage)
//   stage : --stage <Out> --root <costume out> [--record <record.json>] --deployed <record|NONE> [--older <record>]…
//           [--max-part-files 10000] [--gc-max-paths 200] [--gc-max-total 2000] [--max-command-line 24000]
//           [--deploy-script <deploy-211.ps1>] [--production-root <dir>] [--run-root <dir>]
// Exit: 0 ok, 1 gaps / mismatch, 2 usage, 6 stop (hand to the controller).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
export const CONTRACT = Object.freeze({ id: 'G8L211_COSTUME_PAPERDOLL_PRIVATE_ASSETS', version: 1,
  generator: 'scripts/build-ro-costume-paperdoll.mjs', format: 'docs/project-control/costume-paperdoll-asset-format.md',
  runtimeRoot: 'ro/client/costume', indexSchema: 'ro-costume-index-v1' });
export const DEFAULT_RECORD = join(repo, 'docs', 'project-control', 'costume-paperdoll-private-assets.json');
export const DEFAULT_ALLOWLIST = join(repo, 'scripts', 'data', 'costume-paperdoll-coverage-allowlist.json');
export const LIMITS = Object.freeze({ maxPartFiles: 10_000, gcMaxPaths: 200, gcMaxTotal: 2_000, maxCommandLine: 24_000, maxParts: 26 });
// deploy-211.ps1 defaults (param block) used only to size the worker command line.
export const PS_EXE = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const DEPLOY_DEFAULTS = Object.freeze({ productionRoot: 'C:\\Users\\Administrator\\ghost-island-production\\ro-stack',
  runRoot: 'E:\\codex-task-data\\g211-tools\\i3-runbooks\\runs', expectedActive: 41, verifyTimeoutSeconds: 120,
  origin: 'http://127.0.0.1:8788' });
const ROOT = `${CONTRACT.runtimeRoot}/`;
const PUBLIC = `public/${ROOT}`;
const URL_ROOT = `/${ROOT}`;
const NAME = /^(head|robe)\/(\d+)(?:-[a-z0-9-]+)?\.([0-9a-f]{16})\.(png|json)$/;
const HEX64 = /^[0-9a-f]{64}$/;
const SEXES = ['male', 'female'];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const setDigest = (pairs) => sha(Buffer.from(pairs.map(([rel, hash]) => `${rel} ${hash}`).join('\n')));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const stableJson = (value) => JSON.stringify(value, null, 2) + '\n';
const sortedObject = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => cmp(a, b)));

class ExitError extends Error {
  constructor(code, message) { super(message); this.exitCode = code; }
}

function walkFiles(root) {
  const out = [];
  const walk = (dir, prefix) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else out.push(rel);
    }
  };
  walk(root, '');
  return out.sort(cmp);
}

// ---- record ---------------------------------------------------------------
// Follows index.json -> view json -> PNG refs; every referenced file must exist,
// carry the first 16 lowercase hex of its own SHA-256, and PNGs must be PNGs.
// Files on disk that nothing references are gaps unless the previous record
// lists them (the generator keeps one generation).
export function buildRecord(root, report, previous = null) {
  const gaps = [];
  const assets = new Map();
  const heads = new Map();
  const robes = new Map();
  if (existsSync(join(root, '.build.lock'))) gaps.push('LOCKED .build.lock (generator still running?)');
  const indexFile = join(root, 'index.json');
  if (!existsSync(indexFile)) return { record: null, gaps: [...gaps, 'MISSING index.json'] };
  const indexBytes = readFileSync(indexFile);
  let index;
  try { index = JSON.parse(indexBytes.toString('utf8')); } catch { return { record: null, gaps: [...gaps, 'BAD_INDEX not json'] }; }
  if (index.schema !== CONTRACT.indexSchema) gaps.push(`BAD_INDEX schema ${index.schema}`);
  const take = (rel) => {
    if (assets.has(rel)) return undefined;
    const m = NAME.exec(rel);
    if (!m) { gaps.push(`BAD_NAME ${rel}`); return null; }
    const file = join(root, ...rel.split('/'));
    if (!existsSync(file)) { gaps.push(`MISSING ${rel}`); return null; }
    const bytes = readFileSync(file);
    const hash = sha(bytes);
    if (hash.slice(0, 16) !== m[3]) gaps.push(`HASH_MISMATCH ${rel}`);
    if (m[4] === 'png' && !(bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE))) gaps.push(`NOT_PNG ${rel}`);
    assets.set(rel, { kind: m[1], view: Number(m[2]), bytes: bytes.length, sha256: hash });
    return bytes;
  };
  const viewJson = (rel, schema, view) => {
    if (NAME.exec(rel)?.[2] !== String(view)) gaps.push(`BAD_INDEX ${view} -> ${rel}`);
    const bytes = take(rel);
    if (!bytes) return null;
    let doc;
    try { doc = JSON.parse(bytes.toString('utf8')); } catch { gaps.push(`BAD_JSON ${rel}`); return null; }
    if (doc.schema !== schema) gaps.push(`BAD_JSON ${rel} schema ${doc.schema}`);
    JSON.stringify(doc, (key, value) => {
      if ((key === 'src' || key.endsWith('Src')) && typeof value === 'string') {
        if (!value.startsWith(URL_ROOT) || !value.endsWith('.png')) gaps.push(`BAD_REF ${rel} ${value}`);
        else take(value.slice(URL_ROOT.length));
      }
      return value;
    });
    return doc;
  };
  for (const [view, rel] of Object.entries(index.head ?? {})) {
    const doc = viewJson(rel, 'ro-costume-head-view-v1', view);
    heads.set(Number(view), new Set(doc ? SEXES.filter((sex) => doc[sex]) : []));
  }
  for (const [view, jobs] of Object.entries(index.robe ?? {})) {
    const keys = new Set();
    for (const [jobSex, rel] of Object.entries(jobs)) if (viewJson(rel, 'ro-costume-robe-view-v1', view)) keys.add(jobSex);
    robes.set(Number(view), keys);
  }
  const keptFrom = new Set((previous?.assets ?? []).map((a) => a.path.slice(ROOT.length)));
  let kept = 0;
  for (const rel of walkFiles(root)) {
    if (rel === 'index.json' || rel === '.build.lock' || assets.has(rel)) continue;
    if (keptFrom.has(rel)) { kept += 1; continue; }
    gaps.push(`UNEXPECTED ${rel}`);
  }
  const pairs = [...assets].sort(([a], [b]) => cmp(a, b)).map(([rel, a]) => [rel, a.sha256]);
  const assetSetSha256 = setDigest(pairs);
  if (index.assetSetSha256 !== assetSetSha256) gaps.push(`SET_MISMATCH index=${index.assetSetSha256} files=${assetSetSha256}`);
  const indexSha = sha(indexBytes);
  if (!report) gaps.push('REPORT_MISSING');
  else if (report.index?.sha256 !== indexSha || report.index?.assetSetSha256 !== assetSetSha256)
    gaps.push('REPORT_MISMATCH the build report is not from this output');
  const archives = readJson(join(repo, 'public', 'ro', 'client', 'manifest.json')).archives;
  if (!Array.isArray(report?.client)) gaps.push('CLIENT_NOT_VERIFIED (run the generator with --verify-client)');
  else if (report.client.length !== archives.length || archives.some((a, i) => report.client[i]?.name !== a.name
    || report.client[i]?.sha256 !== a.sha256 || report.client[i]?.matchesManifest !== true))
    gaps.push('CLIENT_MISMATCH client GRFs differ from public/ro/client/manifest.json');
  const missing = report?.missing ?? [];
  const reasonOf = (kind, view, key) => (missing.find((m) => m.kind === kind && m.view === view && m.key === key)
    ?? missing.find((m) => m.kind === kind && m.view === view))?.reason ?? 'NOT_GENERATED';
  const unavailable = [];
  const jobs = report?.source?.jobs ?? [];
  const absent = (kind, view, have, want) => {
    if (!have) { unavailable.push({ kind, view, key: '-', reason: reasonOf(kind, view, '-') }); return; }
    for (const key of want) if (!have.has(key)) unavailable.push({ kind, view, key, reason: reasonOf(kind, view, key) });
  };
  for (const view of report?.source?.selection?.head ?? []) absent('head', view, heads.get(view), SEXES);
  for (const view of report?.source?.selection?.robe ?? [])
    absent('robe', view, robes.get(view), jobs.flatMap((job) => SEXES.map((sex) => `${job}-${sex}`)));
  unavailable.sort((a, b) => cmp(a.kind, b.kind) || a.view - b.view || cmp(a.key, b.key));
  const list = pairs.map(([rel]) => {
    const a = assets.get(rel);
    return { path: ROOT + rel, bytes: a.bytes, sha256: a.sha256, kind: a.kind, view: a.view };
  });
  const record = {
    schema: 'private-release-asset-manifest-v1', contract: CONTRACT,
    source: { generatorVersion: report?.generator ?? null,
      clientArchives: (report?.client ?? []).map(({ name, sha256 }) => ({ name, sha256 })),
      tables: report?.source?.tables ?? {}, viewListSha256: report?.source?.viewListSha256 ?? null,
      overridesSha256: report?.source?.overridesSha256 ?? null, jobs },
    count: list.length, totalBytes: list.reduce((n, a) => n + a.bytes, 0),
    index: { path: `${ROOT}index.json`, bytes: indexBytes.length, sha256: indexSha },
    previousAssetSetSha256: previous ? (previous.assetSetSha256 === assetSetSha256
      ? previous.previousAssetSetSha256 ?? null : previous.assetSetSha256) : null,
    unavailable, assetSetSha256, assets: list,
  };
  return { record, gaps, kept };
}

// One asset per line keeps the ~41,000-entry record diffable.
export function formatRecord(record) {
  const { assets, ...rest } = record;
  const body = assets.length ? `[\n${assets.map((a) => `    ${JSON.stringify(a)}`).join(',\n')}\n  ]` : '[]';
  return JSON.stringify(rest, null, 2).replace(/\n}$/, `,\n  "assets": ${body}\n}`) + '\n';
}

export function checkRecord(record) {
  const problems = [];
  const fail = (ok, what) => { if (!ok) problems.push(what); };
  fail(record?.schema === 'private-release-asset-manifest-v1', 'SCHEMA');
  fail(record?.contract?.id === CONTRACT.id && record?.contract?.runtimeRoot === CONTRACT.runtimeRoot, 'CONTRACT');
  const assets = Array.isArray(record?.assets) ? record.assets : [];
  fail(Array.isArray(record?.assets), 'ASSETS');
  fail(record?.count === assets.length, `COUNT ${record?.count} != ${assets.length}`);
  fail(record?.totalBytes === assets.reduce((n, a) => n + (a?.bytes ?? 0), 0), 'TOTAL_BYTES');
  let last = '';
  for (const a of assets) {
    const path = String(a?.path ?? '');
    const m = path.startsWith(ROOT) ? NAME.exec(path.slice(ROOT.length)) : null;
    if (!m) { problems.push(`BAD_PATH ${path}`); continue; }
    fail(HEX64.test(a.sha256) && a.sha256.slice(0, 16) === m[3], `BAD_HASH ${path}`);
    fail(Number.isSafeInteger(a.bytes) && a.bytes > 0, `BAD_BYTES ${path}`);
    fail(a.kind === m[1] && a.view === Number(m[2]), `BAD_VIEW ${path}`);
    fail(path > last, `NOT_SORTED ${path}`);
    last = path;
  }
  fail(record?.index?.path === `${ROOT}index.json` && HEX64.test(record?.index?.sha256 ?? '')
    && Number.isSafeInteger(record?.index?.bytes), 'INDEX');
  fail(record?.assetSetSha256 === setDigest(assets.map((a) => [String(a?.path).slice(ROOT.length), a?.sha256])), 'SET_DIGEST');
  fail(record?.previousAssetSetSha256 === null || HEX64.test(record?.previousAssetSetSha256 ?? ''), 'PREVIOUS');
  const archives = record?.source?.clientArchives;
  fail(Array.isArray(archives) && archives.length === 3 && archives.every((a) => a?.name && HEX64.test(a?.sha256 ?? '')), 'CLIENT_ARCHIVES');
  fail(Array.isArray(record?.unavailable), 'UNAVAILABLE');
  return problems;
}

// ---- pool coverage (§3.3.4-3) ---------------------------------------------
function nativeItems(nativeRepo) {
  const items = new Map();
  for (const rel of ['db/re/item_db_equip.yml', 'db/import/item_db_equip.yml', 'db/import/item_db.yml']) {
    const file = join(nativeRepo, ...rel.split('/'));
    if (!existsSync(file)) {
      if (rel.startsWith('db/re/')) throw new Error(`NATIVE_FILE_MISSING ${rel}`);
      continue;
    }
    for (const block of readFileSync(file, 'utf8').split(/^\s*- Id:\s*/m).slice(1)) {
      const id = Number(/^(\d+)/.exec(block)?.[1]);
      if (!id) continue;
      const previous = items.get(id) ?? { view: 0, kind: 'head' };
      const view = /^\s+View:\s*(\d+)/m.exec(block);
      const garment = /^\s+Costume_Garment:\s*(true|false)/m.exec(block);
      items.set(id, { view: view ? Number(view[1]) : previous.view,
        kind: garment ? (garment[1] === 'true' ? 'robe' : 'head') : previous.kind });
    }
  }
  return items;
}
function poolIds(nativeRepo) {
  const pools = readJson(join(nativeRepo, 'conf', 'gacha_costume_pools.json'));
  const shared = readJson(join(nativeRepo, 'conf', 'gacha_shared_rewards.json'));
  const ids = new Set();
  for (const machine of Object.values(pools.machines ?? {}))
    for (const value of Object.values(machine)) if (Array.isArray(value)) for (const id of value) if (Number.isInteger(id)) ids.add(id);
  for (const reward of shared.rewards ?? []) if (Number.isInteger(reward.itemId)) ids.add(reward.itemId);
  return [...ids].sort((a, b) => a - b);
}
export function coverage({ record, allowlist, nativeRepo }) {
  if (!nativeRepo) return { status: 'NOT_CHECKED' };
  const items = nativeItems(nativeRepo);
  const recorded = new Set(record.assets.map((a) => `${a.kind}:${a.view}`));
  for (const u of record.unavailable ?? []) recorded.delete(`${u.kind}:${u.view}`);
  const allowed = new Set((allowlist?.entries ?? []).map((e) => `${e.kind}:${e.view}`));
  const uncovered = new Map();
  const missingItems = [];
  let checked = 0;
  let noView = 0;
  for (const id of poolIds(nativeRepo)) {
    const item = items.get(id);
    if (!item) { missingItems.push(id); continue; }
    if (!item.view) { noView += 1; continue; }
    const key = `${item.kind}:${item.view}`;
    if (recorded.has(key)) { checked += 1; continue; }
    if (allowed.has(key)) continue;
    if (!uncovered.has(key)) uncovered.set(key, { kind: item.kind, view: item.view, items: [] });
    uncovered.get(key).items.push(id);
  }
  const list = [...uncovered.values()].sort((a, b) => cmp(a.kind, b.kind) || a.view - b.view);
  return { status: list.length || missingItems.length ? 'FAIL' : 'PASS', checked, noView, allowlisted: allowed.size, uncovered: list, missingItems };
}

// ---- stage ----------------------------------------------------------------
// Same composition as deploy-211.ps1 (-Execute relaunch, $args2 + CommandLine).
export function workerCommandLine({ ps = PS_EXE, script, deployId, candidateDir, sourceCommit, productionRoot, runRoot,
  baseManifest, expectedActive = DEPLOY_DEFAULTS.expectedActive, verifyTimeoutSeconds = DEPLOY_DEFAULTS.verifyTimeoutSeconds,
  origin = DEPLOY_DEFAULTS.origin, removePaths = [] }) {
  const q = (text) => `"${text}"`;
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', q(script), '-DeployId', deployId,
    '-CandidateDir', q(candidateDir), '-SourceCommit', sourceCommit, '-Execute', '-Worker', '-ExpectedActive', String(expectedActive),
    '-VerifyTimeoutSeconds', String(verifyTimeoutSeconds), '-Origin', origin, '-ProductionRoot', q(productionRoot),
    '-RunRoot', q(runRoot), '-BaseManifest', q(baseManifest)];
  if (removePaths.length) args.push('-RemovePaths', q(removePaths.join(',')));
  return `${q(ps)} ${args.join(' ')}`;
}

function loadRecord(file, label) {
  let record;
  try { record = readJson(file); } catch (error) { throw new ExitError(1, `BAD_RECORD ${label} ${file}: ${error.message}`); }
  const problems = checkRecord(record);
  if (problems.length) throw new ExitError(1, `BAD_RECORD ${label} ${file}: ${problems.slice(0, 5).join('; ')}`);
  return record;
}

// Whole Views stay together; head Views ascending, then robe Views ascending.
export function planParts(assets, maxFiles) {
  const groups = new Map();
  for (const a of [...assets].sort((x, y) => cmp(x.kind, y.kind) || x.view - y.view || cmp(x.path, y.path))) {
    const key = `${a.kind}:${a.view}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  const parts = [];
  let current = null;
  for (const files of groups.values()) {
    if (files.length > maxFiles) throw new ExitError(6, `STOP VIEW_OVER_PART_LIMIT ${files[0].kind}:${files[0].view} ${files.length} > ${maxFiles}`);
    if (!current || current.length + files.length > maxFiles) parts.push(current = []);
    current.push(...files);
  }
  return parts;
}

export function stage(o) {
  const normalized = (p) => resolve(p).replaceAll('\\', '/').toLowerCase().replace(/\/$/, '');
  const root = normalized(o.root);
  const out = normalized(o.out);
  if (root === out || out.startsWith(root + '/') || root.startsWith(out + '/'))
    throw new ExitError(2, 'USAGE STAGE_OUT_OVERLAPS_ROOT');
  const record = loadRecord(o.record, 'record');
  // Even unchanged files must match: a no-op plan is not proof of a good local tree.
  for (const a of [...record.assets, record.index]) {
    const file = join(o.root, ...a.path.slice(ROOT.length).split('/'));
    if (!existsSync(file)) throw new ExitError(1, `STAGE_ROOT_MISMATCH missing ${a.path}`);
    const bytes = readFileSync(file);
    if (bytes.length !== a.bytes || sha(bytes) !== a.sha256)
      throw new ExitError(1, `STAGE_ROOT_MISMATCH ${a.path} differs from the record`);
  }
  const deployed = o.deployed === 'NONE' ? null : loadRecord(o.deployed, 'deployed');
  const older = o.older.map((file) => loadRecord(file, 'older'));
  if (!deployed && older.length) throw new ExitError(2, 'USAGE --older needs --deployed <record> (nothing is on PROD yet)');
  if (deployed?.previousAssetSetSha256 && !older.some((r) => r.assetSetSha256 === deployed.previousAssetSetSha256))
    throw new ExitError(6, `STOP OLDER_REQUIRED ${deployed.previousAssetSetSha256}: the deployed generation replaced it and its files may still be on PROD; pass --older <that record> (git show <commit>:docs/project-control/costume-paperdoll-private-assets.json)`);
  const current = new Set(record.assets.map((a) => a.path));
  const kept = new Set((deployed?.assets ?? []).map((a) => a.path));
  const predecessor = older.find((r) => r.assetSetSha256 === deployed?.previousAssetSetSha256);
  const installed = new Set([...kept, ...(predecessor?.assets ?? []).map((a) => a.path)]);
  // A repeated stage is not a generation change: keep its predecessor too.
  if (record.assetSetSha256 === deployed?.assetSetSha256)
    for (const path of installed) kept.add(path);
  const doomed = new Map();
  for (const rec of older) for (const a of rec.assets) {
    if (current.has(a.path) || kept.has(a.path)) continue;
    if (doomed.has(a.path) && doomed.get(a.path) !== a.sha256) throw new ExitError(1, `OLDER_CONFLICT ${a.path}`);
    doomed.set(a.path, a.sha256);
  }
  if (doomed.size > o.gcMaxTotal)
    throw new ExitError(6, `STOP GC_OVER_LIMIT ${doomed.size} > ${o.gcMaxTotal}: hand to the controller (keep the old files for now, or a deploy-211 -RemovePathsFile item)`);
  const parts = planParts(record.assets.filter((a) => !installed.has(a.path)), o.maxPartFiles);
  if (parts.length > LIMITS.maxParts) throw new ExitError(6, `STOP TOO_MANY_PARTS ${parts.length} > ${LIMITS.maxParts}`);
  if (existsSync(o.out) && readdirSync(o.out).length) throw new ExitError(2, `USAGE STAGE_OUT_NOT_EMPTY ${o.out}`);

  const gcPlan = [];
  const gcCommand = (n, list) => {
    const commandLine = { ps: PS_EXE, script: o.deployScript, deployId: `C-ASSET-GC-${n}`.padEnd(64, '_'),
      candidateDir: join(o.out, `gc-${n}`, 'cand'), sourceCommit: '0'.repeat(40), productionRoot: o.productionRoot,
      runRoot: o.runRoot, baseManifest: join(o.out, `gc-${n}`, 'base.json') };
    return { commandLine, length: workerCommandLine({ ...commandLine, removePaths: list }).length };
  };
  for (const path of [...doomed.keys()].sort(cmp)) {
    const win = `public\\${path.replaceAll('/', '\\')}`;
    const last = gcPlan.at(-1);
    if (last && last.length < o.gcMaxPaths && gcCommand(gcPlan.length, [...last, win]).length <= o.maxCommandLine) { last.push(win); continue; }
    if (gcCommand(gcPlan.length + 1, [win]).length > o.maxCommandLine) throw new ExitError(1, `COMMAND_LINE_TOO_LONG ${win}`);
    gcPlan.push([win]);
  }

  mkdirSync(o.out, { recursive: true });
  const items = [];
  const writeItem = (dir, item, kind, files, base, extra = {}) => {
    mkdirSync(join(o.out, dir, 'cand'), { recursive: true });
    const baseText = stableJson(sortedObject(Object.entries(base)));
    const manifest = { schema: 'costume-stage-item-v1', item, kind, ...extra, count: files.length,
      totalBytes: files.reduce((n, f) => n + f.bytes, 0), setSha256: setDigest(files.map((f) => [f.path, f.sha256])), files };
    const manifestText = stableJson(manifest);
    writeFileSync(join(o.out, dir, 'base.json'), baseText);
    writeFileSync(join(o.out, dir, 'manifest.json'), manifestText);
    items.push({ item, dir, kind, count: manifest.count, totalBytes: manifest.totalBytes, ...(extra.range ? { range: extra.range } : {}),
      setSha256: manifest.setSha256, baseSha256: sha(Buffer.from(baseText)), manifestSha256: sha(Buffer.from(manifestText)) });
  };
  const ship = (dir, rel, want) => {
    const from = join(o.root, ...rel.slice(ROOT.length).split('/'));
    const to = join(o.out, dir, 'cand', ...`public/${rel}`.split('/'));
    if (!existsSync(from)) throw new ExitError(1, `STAGE_ROOT_MISMATCH missing ${rel}`);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    const bytes = readFileSync(to);
    if (sha(bytes) !== want) throw new ExitError(1, `STAGE_ROOT_MISMATCH ${rel} differs from the record`);
    return { path: `public/${rel}`, bytes: bytes.length, sha256: want };
  };
  try {
    for (const [n, part] of parts.entries()) {
      const suffix = String.fromCharCode(97 + n);
      const dir = `c1${suffix}`;
      const range = { from: `${part[0].kind}:${part[0].view}`, to: `${part.at(-1).kind}:${part.at(-1).view}` };
      const files = part.map((a) => ship(dir, a.path, a.sha256)).sort((a, b) => cmp(a.path, b.path));
      writeItem(dir, `C-ASSET-1${suffix}`, 'add', files, Object.fromEntries(files.map((f) => [f.path, 'ABSENT'])), { range });
    }
    if (!deployed || record.index.sha256 !== deployed.index.sha256) {
      const files = [ship('c2', record.index.path, record.index.sha256)];
      writeItem('c2', 'C-ASSET-2', 'index', files, { [files[0].path]: deployed?.index.sha256 ?? 'ABSENT' });
    }
    for (const [n, list] of gcPlan.entries()) {
      const dir = `gc-${n + 1}`;
      const base = Object.fromEntries(list.map((p) => [p.replaceAll('\\', '/'), doomed.get(p.replaceAll('\\', '/').slice(7))]));
      const command = gcCommand(n + 1, list);
      writeItem(dir, `C-ASSET-GC-${n + 1}`, 'remove', [], base,
        { removePaths: list, commandLine: command.commandLine, commandLineLength: command.length });
      writeFileSync(join(o.out, dir, 'remove.txt'), list.join('\n') + '\n');
    }
    const plan = { schema: 'costume-stage-plan-v1', assetSetSha256: record.assetSetSha256,
      deployedAssetSetSha256: deployed?.assetSetSha256 ?? null, items };
    writeFileSync(join(o.out, 'stage.json'), stableJson(plan));
    return plan;
  } catch (error) {
    // Output was empty at admission; never leave a partially valid candidate.
    for (const name of readdirSync(o.out)) rmSync(join(o.out, name), { recursive: true, force: true });
    throw error;
  }
}

function options(argv) {
  const o = { record: DEFAULT_RECORD, allowlist: DEFAULT_ALLOWLIST, older: [],
    maxPartFiles: LIMITS.maxPartFiles, gcMaxPaths: LIMITS.gcMaxPaths, gcMaxTotal: LIMITS.gcMaxTotal,
    maxCommandLine: LIMITS.maxCommandLine, deployScript: join(repo, 'ops', 'ro-stack', 'deploy-211', 'deploy-211.ps1'),
    productionRoot: DEPLOY_DEFAULTS.productionRoot, runRoot: DEPLOY_DEFAULTS.runRoot };
  const paths = { '--root': 'root', '--report': 'report', '--write': 'write', '--record': 'record',
    '--allowlist': 'allowlist', '--stage': 'out', '--deploy-script': 'deployScript',
    '--production-root': 'productionRoot', '--run-root': 'runRoot' };
  const limits = { '--max-part-files': 'maxPartFiles', '--gc-max-paths': 'gcMaxPaths',
    '--gc-max-total': 'gcMaxTotal', '--max-command-line': 'maxCommandLine' };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--check') { o.check = true; continue; }
    if (!(flag in paths) && !(flag in limits) && !['--previous', '--deployed', '--older'].includes(flag))
      throw new ExitError(2, `USAGE unknown option ${flag}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new ExitError(2, `USAGE missing value ${flag}`);
    if (paths[flag]) o[paths[flag]] = resolve(value);
    else if (limits[flag]) {
      const key = limits[flag];
      o[key] = Number(value);
      if (!Number.isSafeInteger(o[key]) || o[key] < 1 || o[key] > LIMITS[key])
        throw new ExitError(2, `USAGE ${flag} must be 1..${LIMITS[key]}`);
    } else if (flag === '--older') o.older.push(resolve(value));
    else o[flag.slice(2)] = value === 'NONE' ? value : resolve(value);
  }
  if (o.older.length > 26) throw new ExitError(2, 'USAGE too many --older records');
  if (o.check && (o.out || o.write)) throw new ExitError(2, 'USAGE --check cannot write');
  if (o.out && (!o.root || !o.deployed)) throw new ExitError(2, 'USAGE --stage requires --root and --deployed');
  if (!o.check && !o.out && (!o.root || !o.report)) throw new ExitError(2, 'USAGE record requires --root and --report');
  return o;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const o = options(argv);
    if (o.check) {
      if (!process.env.NATIVE_REPO) console.log('COSTUME_POOL_COVERAGE=NOT_CHECKED');
      const record = loadRecord(o.record, 'record');
      const archives = readJson(join(repo, 'public', 'ro', 'client', 'manifest.json')).archives.map(({ name, sha256 }) => ({ name, sha256 }));
      if (JSON.stringify(record.source.clientArchives) !== JSON.stringify(archives)) throw new ExitError(1, 'CLIENT_MISMATCH');
      if (process.env.NATIVE_REPO) {
        const result = coverage({ record, nativeRepo: process.env.NATIVE_REPO,
          allowlist: existsSync(o.allowlist) ? readJson(o.allowlist) : { entries: [] } });
        console.log(`COSTUME_POOL_COVERAGE=${result.status} ${JSON.stringify(result)}`);
        if (result.status !== 'PASS') return 1;
      }
      console.log(`COSTUME_RECORD=PASS files=${record.count} set=${record.assetSetSha256}`);
      return 0;
    }
    if (o.out) {
      const plan = stage(o);
      console.log(`COSTUME_STAGE=PASS items=${plan.items.length} set=${plan.assetSetSha256}`);
      return 0;
    }
    const previous = o.previous && o.previous !== 'NONE' ? loadRecord(o.previous, 'previous') : null;
    const { record, gaps } = buildRecord(o.root, readJson(o.report), previous);
    if (gaps.length) { for (const gap of gaps) console.log(`GAP ${gap}`); return 1; }
    const problems = checkRecord(record);
    if (problems.length) throw new ExitError(1, `BAD_RECORD ${problems.join('; ')}`);
    if (o.write) { mkdirSync(dirname(o.write), { recursive: true }); writeFileSync(o.write, formatRecord(record)); }
    console.log(`COSTUME_RECORD=PASS files=${record.count} bytes=${record.totalBytes} set=${record.assetSetSha256}`);
    return 0;
  } catch (error) {
    console.error(error.message);
    return error.exitCode ?? 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
