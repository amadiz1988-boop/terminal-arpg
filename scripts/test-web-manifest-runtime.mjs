import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {webRuntimeSourceClass, webRuntimeReleaseClass, webRuntimeReleasePaths} from '../ops/ro-stack/web-runtime-source-policy.mjs';

// Inventory pin consumers do not grant KRM web-only replacement authority (N1).
test('auction launcher pins stay outside the KRM web-only release boundary', () => {
  const pins = ['ops/ro-stack/dashboard-service.ps1', 'ops/ro-stack/stack.config.psd1', 'ops/ro-stack/ro-stack.ps1'];
  for (const file of pins) {
    assert.equal(webRuntimeSourceClass(file), null, 'launcher pin admitted as KRM source: ' + file);
    assert.equal(webRuntimeReleaseClass(file), null, 'launcher pin admitted as KRM release: ' + file);
  }
  assert.deepEqual(webRuntimeReleasePaths(pins, () => Buffer.from('')), [], 'launcher pins shipped by KRM');
});

const root = fileURLToPath(new URL('../', import.meta.url));
const command = path.join(root, 'scripts/make-web-manifest.mjs');
const DOCS = [
  'docs/ro-asset-index/items.json', 'docs/ro-asset-index/equipment.json',
  'docs/ro-asset-index/skills.json', 'docs/ro-asset-index/monsters.json',
  'docs/ro-asset-index/npcs.json', 'docs/ro-asset-index/maps.json',
  'docs/ro-asset-index/paper-doll.json',
  'docs/project-control/world-tree-gacha-v1-private-assets.json',
  'docs/project-control/world-tree-auction-v1-private-assets.json',
  'docs/project-control/canonical-test-fixtures.json',
  // gacha-media.mjs RUNTIME_FS_READS.itemIcons / itemDescriptions (#721 and after); appended so DOCS[8] stays the auction record
  'docs/ro-asset-index/item-icons.json', 'docs/ro-asset-index/item-descriptions.json',
];
const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], {encoding:'utf8', windowsHide:true}).trim();
function run(repo, target, base, ...extra) {
  const child = spawnSync(process.execPath, [command, target, base, ...extra], {
    encoding:'utf8', windowsHide:true, timeout:60_000, maxBuffer:8 << 20,
    env:{...process.env, REPO:repo, NODE_TEST_CONTEXT:undefined},
  });
  assert.equal(child.error, undefined);
  if (child.stderr) process.stderr.write(child.stderr);
  return {...child, rows:child.stdout.trim().split('\n').slice(1).filter(Boolean).map(line => line.split('\t'))};
}

test('runtime docs all appear in a fixed Git fixture, including unchanged lazy fs reads', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', "import equipment from '../../docs/ro-asset-index/equipment.json' with {type:'json'};\nimport {readFile} from 'node:fs/promises';\nimport {runtimeDocUrl} from './gacha-media.mjs';\nexport const load = () => readFile(runtimeDocUrl('auctionRecord'), 'utf8');\n");
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  for (const doc of DOCS) assert.ok(result.rows.some(row => row[2] === doc), 'missing runtime doc: ' + doc);
});

function fixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'web-manifest-runtime-'));
  t.after(() => fs.rmSync(repo, {recursive:true, force:true}));
  const write = (name, source) => {
    const target = path.join(repo, name); fs.mkdirSync(path.dirname(target), {recursive:true}); fs.writeFileSync(target, source);
  };
  git(repo, 'init', '-q'); git(repo, 'config', 'user.name', 'Manifest fixture');
  git(repo, 'config', 'user.email', 'fixture@example.invalid'); git(repo, 'config', 'core.autocrlf', 'false');
  write('ops/ro-stack/dashboard.mjs', "import './gacha-media.mjs';\nimport './worker.mjs';\n");
  write('ops/ro-stack/gacha-media.mjs', fs.readFileSync(path.join(root, 'ops/ro-stack/gacha-media.mjs')));
  write('ops/ro-stack/worker.mjs', 'export const version = 1;\n');
  for (const doc of DOCS) write(doc, '{}\n');
  write('ops/ro-stack/dashboard/retired.js', 'old\n');
  write('scripts/dashboard-static-files.json', JSON.stringify({files:['retired.js', 'poc/gacha-v1/app.js', 'poc/auction-v1/live-bootstrap.mjs']}));
  for (const file of ['persistent-agent/standard-farm-map-release-registry.json', 'persistent-agent/world-map-teleport-source.json', 'web-experience/action-registry.json', 'world-tree-services/services/merchant.json', 'config/voice-limits.json']) write('ops/ro-stack/' + file, '{}\n');
  write('ops/ro-stack/persistent-agent/first-job.json', '{}\n');
  write('ops/ro-stack/persistent-agent/handler-native-wait-manifest.json', '{}\n');
  write('ops/ro-stack/ro-stack.ps1', '# launcher\n');
  auctionPins({write});
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'fixture base');
  return {repo, write, base:git(repo, 'rev-parse', 'HEAD'), commit() {
    git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'fixture target'); return git(repo, 'rev-parse', 'HEAD');
  }};
}

test('an unregistered fs-read docs dependency refuses the manifest rather than silently omitting it', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('docs/project-control/new-runtime.json', '{}\n');
  f.write('ops/ro-stack/worker.mjs', "import {readFile as load} from 'node:fs/promises';\nconst location = new URL('../../docs/project-control/new-runtime.json', import.meta.url);\nexport async function lazy() { return load(location, 'utf8'); }\n");
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'unregistered fs-read was admitted');
  assert.match(result.stderr, /UNREGISTERED_RUNTIME_DOC.*new-runtime\.json/);
  assert.equal(result.stdout, '', 'a rejected graph must not publish a partial manifest');
});

test('deleted paths are REMOVE, never a copy category, and target imports win over stale working files', {timeout:90_000}, t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.repo, 'ops/ro-stack/dashboard/retired.js'));
  f.write('ops/ro-stack/worker.mjs', "export {default} from '../../docs/project-control/imported.json' with {type:'json'};\n");
  f.write('docs/project-control/imported.json', '{"revision":2}\n');
  const target = f.commit();
  f.write('ops/ro-stack/worker.mjs', "import './not-in-target.mjs';\n");
  const result = run(f.repo, target, f.base);
  assert.equal(result.status, 0, result.stderr);
  const deleted = result.rows.find(row => row[2] === 'ops/ro-stack/dashboard/retired.js');
  assert.equal(deleted?.[0], 'REMOVE');
  assert.equal(deleted[1], 'D');
  assert.equal(deleted[6], 'DELETED');
  assert.ok(result.rows.some(row => row[2] === 'docs/project-control/imported.json' && row[0] === 'SERVER'));
  assert.ok(!result.rows.some(row => row[2].includes('not-in-target')));
});

for (const [name, source] of [
  ['split literal', "readFile(new URL('../../' + 'do' + 'cs/project-control/new-runtime.json', import.meta.url));"],
  ['path join', "readFile(path.join(import.meta.dirname, '..', '..', 'docs', 'project-control', 'new-runtime.json'));"],
  ['template', "readFile(`${process.cwd()}/docs/project-control/new-runtime.json`);"],
  ['unknown registry key', "import {runtimeDocUrl as asset} from './gacha-media.mjs'; readFile(asset('notRegistered'));"],
]) test('unregistered fs-read is rejected: ' + name, {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', "import {readFile} from 'node:fs/promises'; import path from 'node:path';\n" + source);
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, name);
  assert.match(result.stderr, /UNREGISTERED_RUNTIME_DOC/);
  assert.equal(result.stdout, '');
});

test('the AST follows side-effect, multiline, re-export and dynamic imports, not comments or strings', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', `// import './missing.mjs';
const text = "import './also-missing.mjs'";
import {
  value
} from './multiline.mjs';
export {other} from './reexport.mjs';
export const load = () => import('./lazy.mjs');
`);
  f.write('ops/ro-stack/multiline.mjs', "import './side-effect.mjs'; export const value = 1;");
  f.write('ops/ro-stack/side-effect.mjs', 'export {};');
  f.write('ops/ro-stack/reexport.mjs', 'export const other = 2;');
  f.write('ops/ro-stack/lazy.mjs', "export {default} from '../../docs/project-control/lazy.json' with {type:'json'};");
  f.write('docs/project-control/lazy.json', '{}');
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  for (const rel of ['multiline.mjs', 'reexport.mjs', 'lazy.mjs', 'side-effect.mjs']) {
    assert.equal(result.rows.find(row => row[2] === 'ops/ro-stack/' + rel)?.[0], 'SERVER');
  }
  assert.equal(result.rows.find(row => row[2] === 'docs/project-control/lazy.json')?.[0], 'SERVER');
});

test('a missing registered read or import refuses the whole manifest', {timeout:90_000}, t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.repo, DOCS[0]));
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RUNTIME_FS_READ_MISSING/);
  assert.equal(result.stdout, '');
});

test('historical base without policy assets or a registry still inventories new runtime assets', {timeout:90_000}, t => {
  const f = fixture(t);
  const registry = 'ops/ro-stack/gacha-media.mjs';
  const source = fs.readFileSync(path.join(f.repo, registry), 'utf8');
  const assets = ['ops/ro-stack/persistent-agent/first-job.json', 'ops/ro-stack/persistent-agent/handler-native-wait-manifest.json', 'ops/ro-stack/ro-stack.ps1'];
  for (const file of assets) fs.unlinkSync(path.join(f.repo, file));
  f.write(registry, 'export {};\n');
  const base = f.commit();
  f.write(registry, source);
  for (const file of assets) f.write(file, '{}\n');
  const result = run(f.repo, f.commit(), base);
  assert.equal(result.status, 0, 'historical base rejected: ' + result.stderr);
  for (const file of assets) assert.equal(result.rows.find(row => row[2] === file)?.[0], 'SERVER');
});

test('missing target policy asset refuses the whole manifest', {timeout:90_000}, t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.repo, 'ops/ro-stack/persistent-agent/first-job.json'));
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'missing target policy asset was admitted');
  assert.match(result.stderr, /RUNTIME_FS_READ_MISSING.*first-job\.json/);
  assert.equal(result.stdout, '');
});

test('non-import runtime assets use the existing policy, including first-job data and launcher', {timeout:90_000}, t => {
  const f = fixture(t);
  const assets = ['ops/ro-stack/persistent-agent/first-job.json', 'ops/ro-stack/ro-stack.ps1'];
  for (const file of assets) f.write(file, '# changed asset\n');
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  for (const file of assets) assert.equal(result.rows.find(row => row[2] === file)?.[0], 'SERVER', 'missing policy asset: ' + file);
});

for (const suffix of ['', '?revision=1#data']) test('missing literal URL fails closed: ' + (suffix || 'plain'), {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', `export const data = new URL('./missing-runtime.json${suffix}', import.meta.url);\n`);
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'missing literal URL was admitted');
  assert.match(result.stderr, /RUNTIME_DEPENDENCY_MISSING.*missing-runtime\.json/);
  assert.equal(result.stdout, '');
});

test('literal URL query and hash are normalized like imports', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', "export const data = new URL('./data.json?revision=1#data', import.meta.url);\n");
  f.write('ops/ro-stack/data.json', '{}\n');
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.rows.find(row => row[2] === 'ops/ro-stack/data.json')?.[0], 'SERVER');
});

test('retired registry docs are REMOVE and unrelated deleted docs stay outside the payload', {timeout:90_000}, t => {
  const f = fixture(t);
  const unrelated = 'docs/project-control/unrelated.json';
  f.write(unrelated, '{}\n');
  const base = f.commit();
  const registry = 'ops/ro-stack/gacha-media.mjs';
  f.write(registry, fs.readFileSync(path.join(f.repo, registry), 'utf8').replace("  testFixtures: '../../docs/project-control/canonical-test-fixtures.json',\n", ''));
  fs.unlinkSync(path.join(f.repo, DOCS[9]));
  fs.unlinkSync(path.join(f.repo, unrelated));
  const result = run(f.repo, f.commit(), base);
  assert.equal(result.status, 0, result.stderr);
  const row = result.rows.find(row => row[2] === DOCS[9]);
  assert.equal(row?.[0], 'REMOVE', 'retired registry doc not removed');
  assert.equal(row[1], 'D');
  assert.equal(row[6], 'DELETED');
  assert.ok(!result.rows.some(row => row[2] === unrelated));
});

test('historical target adopts an explicit Git registry and still rejects unregistered docs', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/gacha-media.mjs', "export const record = new URL('../../docs/project-control/world-tree-gacha-v1-private-assets.json', import.meta.url);\n");
  const target = f.commit();
  const noContract = run(f.repo, target, f.base);
  assert.notEqual(noContract.status, 0, 'historical target silently adopted an unpinned contract');
  const result = run(f.repo, target, f.base, '--registry-ref', f.base);
  assert.equal(result.status, 0, 'historical target rejected explicit registry: ' + result.stderr);
  for (const doc of DOCS) assert.ok(result.rows.some(row => row[2] === doc), 'historical missing runtime doc: ' + doc);
  f.write('docs/project-control/unregistered-legacy.json', '{}');
  f.write('ops/ro-stack/worker.mjs', "import {readFile} from 'node:fs/promises'; readFile(new URL('../../docs/project-control/unregistered-legacy.json', import.meta.url));");
  const rejected = run(f.repo, f.commit(), f.base, '--registry-ref', f.base);
  assert.notEqual(rejected.status, 0, 'historical unknown docs admitted');
  assert.match(rejected.stderr, /UNREGISTERED_RUNTIME_DOC/);
  assert.equal(rejected.stdout, '');
});

function auctionPins(f, {configSha = 'a'.repeat(64), serviceSha = 'a'.repeat(64)} = {}) {
  f.write(DOCS[8], JSON.stringify({record:'WORLD_TREE_AUCTION_V1_PRIVATE_ASSETS', assetTreeSha256:'a'.repeat(64), fileCount:1, files:[{path:'one.png'}]}));
  f.write('ops/ro-stack/dashboard-service.ps1', `$admitted='.local/ro-stack/private-assets/auction/${serviceSha}'\n$recordPath=Join-Path $base 'docs/project-control/world-tree-auction-v1-private-assets.json'\n$record=Get-Content -LiteralPath $recordPath -Raw -Encoding utf8|ConvertFrom-Json\nif($record.record -cne 'WORLD_TREE_AUCTION_V1_PRIVATE_ASSETS' -or $record.assetTreeSha256 -cne '${serviceSha}' -or $record.fileCount -ne 1 -or @($record.files).Count -ne 1){throw 'identity failed'}\n`);
  f.write('ops/ro-stack/stack.config.psd1', `@{AuctionAssetRootRelative = '.local/ro-stack/private-assets/auction/${configSha}'}\n`);
}

test('auction record and both launcher pins are inventoried together', {timeout:90_000}, t => {
  const f = fixture(t); auctionPins(f);
  const record = JSON.parse(fs.readFileSync(path.join(f.repo, DOCS[8])));
  f.write(DOCS[8], JSON.stringify({...record, revision:2}));
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  for (const file of [DOCS[8], 'ops/ro-stack/dashboard-service.ps1', 'ops/ro-stack/stack.config.psd1']) {
    assert.equal(result.rows.find(row => row[2] === file)?.[0], file === DOCS[8] ? 'SERVER' : 'SKIP-已上', 'auction pin missing: ' + file);
  }
});

for (const field of ['configSha', 'serviceSha']) test('auction stale pin fails closed: ' + field, {timeout:90_000}, t => {
  const f = fixture(t); auctionPins(f, {[field]:'b'.repeat(64)});
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'auction stale pin admitted');
  assert.match(result.stderr, /RUNTIME_DOC_PIN_MISMATCH/);
  assert.equal(result.stdout, '');
});

test('auction missing launcher pin fails closed', {timeout:90_000}, t => {
  const f = fixture(t); auctionPins(f);
  fs.unlinkSync(path.join(f.repo, 'ops/ro-stack/stack.config.psd1'));
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'auction missing pin admitted');
  assert.match(result.stderr, /RUNTIME_DOC_PIN_MISSING/);
  assert.equal(result.stdout, '');
});

test('missing target static catalog refuses instead of omitting served pages', {timeout:90_000}, t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.repo, 'scripts/dashboard-static-files.json'));
  f.write('ops/ro-stack/dashboard/poc/gacha-v1/app.js', 'export {};');
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'missing static catalog admitted');
  assert.match(result.stderr, /STATIC_CATALOG_REQUIRED/);
  assert.equal(result.stdout, '');
});

test('retiring the auction registry key cannot silently disable pin validation', {timeout:90_000}, t => {
  const f = fixture(t), file = 'ops/ro-stack/gacha-media.mjs';
  f.write(file, fs.readFileSync(path.join(f.repo, file), 'utf8').replace('auctionRecord:', 'renamedAuctionRecord:'));
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'auction pin key bypass admitted');
  assert.match(result.stderr, /RUNTIME_DOC_PIN_MISSING/);
  assert.equal(result.stdout, '');
});

test('reviewed player pages remain STATIC even under poc directories', {timeout:90_000}, t => {
  const f = fixture(t);
  for (const rel of ['poc/gacha-v1/app.js', 'poc/auction-v1/live-bootstrap.mjs']) f.write('ops/ro-stack/dashboard/' + rel, 'export {};\n');
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  for (const rel of ['poc/gacha-v1/app.js', 'poc/auction-v1/live-bootstrap.mjs']) {
    assert.equal(result.rows.find(row => row[2] === 'ops/ro-stack/dashboard/' + rel)?.[0], 'STATIC', 'served player page excluded: ' + rel);
  }
});

for (const source of [
  "const target = join(dirname(fileURLToPath(import.meta.url)), 'persistent-agent', 'new-runtime-data.json'); readFile(target);",
  "readFile(new URL('./persistent-agent/new-runtime-data.json', import.meta.url));",
  "readFile((join(import.meta.dirname, 'persistent-agent/new-runtime-data.json')));",
  "import {join as assetPath} from 'node:path'; readFile(assetPath(import.meta.dirname, 'persistent-agent/new-runtime-data.json'));",
  "const target = join(import.meta.dirname, 'persistent-agent/new-runtime-data.json'); readFile(target); function unrelated(){const target='/tmp/unrelated'; return target;}",
  "readFile(join(import.meta.dirname, '../../config/new-runtime-data.json'));",
]) test('unregistered non-doc repo read fails closed: ' + source.slice(0, 20), {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/persistent-agent/new-runtime-data.json', '{}\n');
  f.write('config/new-runtime-data.json', '{}\n');
  f.write('ops/ro-stack/worker.mjs', "import {readFile} from 'node:fs/promises'; import {join,dirname} from 'node:path'; import {fileURLToPath} from 'node:url';\n" + source);
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'unregistered non-doc read admitted');
  assert.match(result.stderr, /UNREGISTERED_RUNTIME_ASSET.*new-runtime-data/);
  assert.equal(result.stdout, '');
});

test('all inherited startup data appears using the existing source policy', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', 'export const version = 2;');
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  for (const file of ['persistent-agent/standard-farm-map-release-registry.json', 'persistent-agent/world-map-teleport-source.json', 'web-experience/action-registry.json']) {
    assert.ok(result.rows.some(row => row[2] === 'ops/ro-stack/' + file), 'missing inherited asset: ' + file);
  }
});

for (const [name, source, diagnostic] of [
  ['missing import', "import './missing-module.mjs';", 'RUNTIME_DEPENDENCY_MISSING'],
  ['computed import', "const name = './worker.mjs'; export const load = () => import(name);", 'RUNTIME_COMPUTED_IMPORT'],
]) test(name + ' fails closed independently of registry data', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', source);
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, name + ' admitted');
  assert.ok(result.stderr.includes(diagnostic), result.stderr);
  assert.equal(result.stdout, '');
});

test('registry traversal outside docs fails closed', {timeout:90_000}, t => {
  const f = fixture(t), file = 'ops/ro-stack/gacha-media.mjs';
  f.write('ops/secret.json', '{}');
  f.write(file, fs.readFileSync(path.join(f.repo, file), 'utf8').replace('../../docs/ro-asset-index/items.json', '../../docs/../ops/secret.json'));
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'registry escape admitted');
  assert.match(result.stderr, /RUNTIME_FS_REGISTRY_INVALID/);
  assert.equal(result.stdout, '');
});

test('unchanged runtime blobs stay SKIP rather than copy', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', 'export const version = 2;');
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.rows.find(row => row[2] === DOCS[0])?.[0], 'SKIP-已上', 'same blob copied');
});

test('retired server modules are REMOVE but deleted maintenance tools are not deployment actions', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/retired-tool.mjs', 'export {};');
  const base = f.commit();
  fs.unlinkSync(path.join(f.repo, 'ops/ro-stack/retired-tool.mjs'));
  fs.unlinkSync(path.join(f.repo, 'ops/ro-stack/worker.mjs'));
  f.write('ops/ro-stack/dashboard.mjs', "import './gacha-media.mjs';\n");
  const result = run(f.repo, f.commit(), base);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.rows.find(row => row[2] === 'ops/ro-stack/worker.mjs')?.[0], 'REMOVE');
  assert.equal(result.rows.find(row => row[2] === 'ops/ro-stack/retired-tool.mjs')?.[0], 'TOOL');
});

test('provenance property keys naming docs paths are not reads, including the real generated act data', {timeout:90_000}, t => {
  const f = fixture(t);
  const generated = 'ops/ro-stack/dashboard/combat-act-data.generated.mjs';
  f.write(generated, fs.readFileSync(path.join(root, generated)));
  f.write('ops/ro-stack/worker.mjs', "import {COMBAT_ACT_DATA} from './dashboard/combat-act-data.generated.mjs';\nexport const SOURCE = Object.freeze({source:{'docs/ro-asset-index/layer-act-sounds.json':'abc', \"docs\\\\ro-asset-index\\\\weapon-action.json\":'def'}});\nexport const data = COMBAT_ACT_DATA;\n");
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, 'provenance key refused as a read: ' + result.stderr);
  assert.equal(result.rows.find(row => row[2] === generated)?.[0], 'SERVER');
  assert.equal(result.rows.some(row => row[2].startsWith('docs/ro-asset-index/layer-act')), false, 'a provenance key was inventoried as a runtime doc');
});

test('strings that merely resemble a docs path are not docs reads', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', "export const names = ['mydocs/a.json', 'docs-extra/b.json', 'ops/docsx', 'my-docs'];\n");
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, 'docs lookalike refused: ' + result.stderr);
});

test('docs json loaded by import() or require() is a graph edge, not an unregistered read', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/worker.mjs', "export const lazy = () => import('../../docs/ro-asset-index/equipment.json', {with:{type:'json'}});\nexport const legacy = () => require('../../docs/ro-asset-index/items.json');\n");
  const result = run(f.repo, f.commit(), f.base);
  assert.equal(result.status, 0, 'docs import()/require() refused: ' + result.stderr);
});

test('the registry module is scanned for raw docs reads outside its declaration', {timeout:90_000}, t => {
  const f = fixture(t);
  f.write('ops/ro-stack/gacha-media.mjs', fs.readFileSync(path.join(root, 'ops/ro-stack/gacha-media.mjs'), 'utf8') + "\nexport const stray = () => fetch('docs/ro-asset-index/stray.json');\n");
  const result = run(f.repo, f.commit(), f.base);
  assert.notEqual(result.status, 0, 'raw docs read inside the registry module was admitted');
  assert.ok(result.stderr.includes('UNREGISTERED_RUNTIME_DOC: ops/ro-stack/gacha-media.mjs -> docs/ro-asset-index/stray.json'), result.stderr);
});

test('docs paths as fetch or fs arguments, values or elements still refuse the manifest', {timeout:90_000}, t => {
  const rows = [
    ['fetch argument', "export const load = () => fetch('docs/ro-asset-index/layer-act-sounds.json');\n", 'docs/ro-asset-index/layer-act-sounds.json'],
    ['readFile argument', "import {readFile} from 'node:fs/promises';\nexport const load = () => readFile('../../docs/ro-asset-index/layer-act-sounds.json', 'utf8');\n", '../../docs/ro-asset-index/layer-act-sounds.json'],
    ['property value beside a key', "export const x = {'docs/ro-asset-index/key.json':'docs/ro-asset-index/weapon-action.json'};\n", 'docs/ro-asset-index/weapon-action.json'],
    ['key does not launder a read of the same path', "const x = {'docs/ro-asset-index/same.json':'hash'};\nexport const load = () => fetch('docs/ro-asset-index/same.json', x);\n", 'docs/ro-asset-index/same.json'],
    ['array element', "export const list = ['docs/ro-asset-index/mob-act-sounds.json'];\n", 'docs/ro-asset-index/mob-act-sounds.json'],
    ['backslash path', "export const load = () => fetch('docs\\\\ro-asset-index\\\\back.json');\n", 'docs\\ro-asset-index\\back.json'],
    ['computed concatenation', "export const load = () => fetch('docs/' + 'ro-asset-index/joined.json');\n", 'docs/ro-asset-index/joined.json'],
    ['registered doc by raw literal still bypasses the registry', "import {readFile} from 'node:fs/promises';\nexport const load = () => readFile('../../docs/project-control/canonical-test-fixtures.json', 'utf8');\n", '../../docs/project-control/canonical-test-fixtures.json'],
    ['second argument of import()', "export const load = () => import('node:fs', 'docs/ro-asset-index/second.json');\n", 'docs/ro-asset-index/second.json'],
    ['second argument of require()', "export const load = () => require('node:fs', 'docs/ro-asset-index/second.json');\n", 'docs/ro-asset-index/second.json'],
    ['bare docs segment',"export const dir = 'docs';\n", 'docs'],
    ['nested docs segment', "export const p = 'ops/docs/nested.json';\n", 'ops/docs/nested.json'],
    ['class field named by a docs path is not an object key', "export class A { 'docs/ro-asset-index/field.json' = 1; }\n", 'docs/ro-asset-index/field.json'],
  ];
  for (const [name, source, shown] of rows) {
    const f = fixture(t);
    f.write('ops/ro-stack/worker.mjs', source);
    const result = run(f.repo, f.commit(), f.base);
    assert.notEqual(result.status, 0, name + ': docs read admitted');
    assert.ok(result.stderr.includes('UNREGISTERED_RUNTIME_DOC: ops/ro-stack/worker.mjs -> ' + shown), name + ': ' + result.stderr);
    assert.equal(result.stdout, '', name + ': a rejected graph must not publish a partial manifest');
  }
});
