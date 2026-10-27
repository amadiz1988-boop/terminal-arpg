// G8L-211 W1: the standby set is Native's standby-reasons.json (authority table + generator), pinned and synced like the other contract files.
// This file proves the Web side of that path: artifact missing / broken / wrong version / wrong hash / missing Chinese are red, and a change of
// namespace, forwarder parameter position, code or site (including a repeated or counted site) is a difference. No case reads C++.
// Boundary (PLAN 5.1 / DECISION C): C++ parameter types and the .inc namespace / default-type cases are proven by Native's own
// tools/pa-command-contract/test-standby-reasons.py, because the artifact identity is code + qualified function + via + count, not parameter types.
// With NATIVE_REPO the real Native file at the manifest SHA goes through the real sync CLI and must reproduce the committed directory.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { compareWithNative, verifyManifest } from './lib/g211-tt/pins.mjs';
import { STANDBY_FILE, diffStandby, liveCodes, readStandbyArtifact, semanticHashOf } from './lib/g211-tt/standby-contract.mjs';

const root = new URL('../', import.meta.url);
const pinnedDir = new URL('docs/g211/native-contract/', root);
const real = readFileSync(new URL(STANDBY_FILE, pinnedDir));
const manifest = JSON.parse(readFileSync(new URL('manifest.json', pinnedDir), 'utf8'));
const base = readStandbyArtifact(real).artifact;
const clone = () => structuredClone(base);
const rehash = artifact => ({ ...artifact, semanticHash: semanticHashOf(artifact) }); // an edit that stays self-consistent: only the difference check can see it
const bytes = artifact => Buffer.from(JSON.stringify(artifact, null, 1) + '\n');
const prefixes = lines => lines.map(line => line.split(/[: ]/)[0]);

test('the pinned artifact is valid: schema 1, channel PHASE.standbyReason, hash recomputed, 167 codes / 216 sites at the reconciled Native table', () => {
  const { errors } = readStandbyArtifact(real);
  assert.deepEqual(errors, [], errors.join('\n'));
  assert.equal(base.semanticHash, semanticHashOf(base));
  assert.ok(Object.keys(base.codes).length >= 167, 'ANCHOR: codes');
  assert.ok(base.sites.length >= 216, 'ANCHOR: sites');
  assert.ok(liveCodes(base).length >= 165, 'ANCHOR: live codes');
});

const broken = [
  ['empty file', () => Buffer.alloc(0), 'STANDBY_ARTIFACT_BAD'],
  ['not JSON', () => Buffer.from('<<<<<<< merge conflict'), 'STANDBY_ARTIFACT_BAD'],
  ['not an object', () => Buffer.from('[]'), 'STANDBY_ARTIFACT_BAD'],
  ['schemaVersion changed', () => bytes(rehash({ ...clone(), schemaVersion: 2 })), 'STANDBY_VERSION'],
  ['schemaVersion missing', () => { const a = clone(); delete a.schemaVersion; return bytes(rehash(a)); }, 'STANDBY_VERSION'],
  ['channel is the arrival channel', () => bytes(rehash({ ...clone(), channel: 'arv.rc' })), 'STANDBY_CHANNEL'],
  ['codes empty', () => bytes(rehash({ ...clone(), codes: {} })), 'STANDBY_ARTIFACT_BAD'],
  ['sites not an array', () => bytes(rehash({ ...clone(), sites: {} })), 'STANDBY_ARTIFACT_BAD'],
  ['forwarders missing', () => { const a = clone(); delete a.forwarders; return bytes(rehash(a)); }, 'STANDBY_ARTIFACT_BAD'],
  ['code is not UPPER_SNAKE', () => { const a = clone(); a.codes.lower_case = { live: true, origin: 'site', sinks: [] }; return bytes(rehash(a)); }, 'STANDBY_ARTIFACT_BAD'],
  ['code without live flag', () => { const a = clone(); delete a.codes[Object.keys(a.codes)[0]].live; return bytes(rehash(a)); }, 'STANDBY_ARTIFACT_BAD'],
  ['site names a code the table does not have', () => { const a = clone(); a.sites[0].code = 'NOT_IN_TABLE'; return bytes(rehash(a)); }, 'STANDBY_SITE_ORPHAN'],
  ['site count is zero', () => { const a = clone(); a.sites[0].count = 0; return bytes(rehash(a)); }, 'STANDBY_ARTIFACT_BAD'],
  ['site has no qualified function', () => { const a = clone(); delete a.sites[0].function; return bytes(rehash(a)); }, 'STANDBY_ARTIFACT_BAD'],
  ['a site-origin code loses all its sites', () => { const a = clone(); const code = a.sites[0].code; a.sites = a.sites.filter(site => site.code !== code); return bytes(rehash(a)); }, 'STANDBY_SITE_MISSING'],
  ['content edited, semanticHash not recomputed (hand edit)', () => { const a = clone(); a.sites[0].count += 1; return bytes(a); }, 'STANDBY_HASH'],
  ['semanticHash edited', () => bytes({ ...clone(), semanticHash: '0'.repeat(64) }), 'STANDBY_HASH'],
  ['a code removed without recomputing the hash', () => { const a = clone(); delete a.codes[Object.keys(a.codes)[0]]; return bytes(a); }, 'STANDBY_HASH'],
];
for (const [name, make, expected] of broken) test(`reader fails closed: ${name}`, () => {
  const { errors } = readStandbyArtifact(make());
  assert.ok(prefixes(errors).includes(expected), `${expected} expected, got ${errors.join(' | ') || 'no error'}`);
});

test('provenance (file / line / notes) is outside semanticHash: moving a function keeps the artifact valid and equal, but the copy is no longer Native\'s bytes', () => {
  const moved = clone();
  moved.provenance = { ...moved.provenance, note: 'moved to another owner file' };
  const { errors } = readStandbyArtifact(bytes(moved));
  assert.deepEqual(errors, []);
  assert.deepEqual(diffStandby(base, moved), []);
  const files = new Map([[STANDBY_FILE, bytes(moved)]]);
  assert.deepEqual(prefixes(compareWithNative({ files, native: new Map([[STANDBY_FILE, real]]) })), ['PIN_DIFF'], 'a semantic no-op still needs a normal re-sync; the byte pin is not weakened');
});

const first = predicate => base.sites.findIndex(predicate);
const withVia = first(site => site.via);
const differences = [
  ['same artifact', () => {}, []],
  ['sites reordered', a => a.sites.reverse(), []],
  ['forwarders reordered', a => a.forwarders.reverse(), []],
  ['namespace of a site function changes', a => { a.sites[0].function = a.sites[0].function.replace(/^[^:]+::/, 'other_detail::'); }, ['STANDBY_SITE_DIFF']],
  ['namespace removed from a site function', a => { a.sites[0].function = a.sites[0].function.replace(/^[^:]+::/, ''); }, ['STANDBY_SITE_DIFF']],
  ['function of a site renamed', a => { a.sites[0].function += '_renamed'; }, ['STANDBY_SITE_DIFF']],
  ['consumer (via) of a site changes', a => { a.sites[withVia].via += '_other'; }, ['STANDBY_SITE_DIFF']],
  ['occurrence count of a site rises', a => { a.sites[0].count += 1; }, ['STANDBY_SITE_DIFF']],
  ['a site is duplicated (multiset, not set)', a => { a.sites.push(structuredClone(a.sites[0])); }, ['STANDBY_SITE_DIFF']],
  ['a site is deleted', a => { a.sites.splice(first(site => base.sites.filter(other => other.code === site.code).length > 1), 1); }, ['STANDBY_SITE_DIFF']],
  ['a site is added to an existing code', a => { a.sites.push({ ...structuredClone(a.sites[0]), function: 'pa_detail::brand_new_site' }); }, ['STANDBY_SITE_DIFF']],
  ['a site changes its live flag', a => { a.sites[0].live = !a.sites[0].live; }, ['STANDBY_SITE_DIFF']],
  ['a site moves to another code', a => { const other = Object.keys(a.codes).find(code => code !== a.sites[0].code); a.sites[0].code = other; }, ['STANDBY_SITE_DIFF', 'STANDBY_SITE_DIFF']],
  ['a code is added', a => { a.codes.BRAND_NEW_CODE = { live: true, origin: 'site', sinks: ['goal'] }; a.sites.push({ code: 'BRAND_NEW_CODE', function: 'pa_detail::park', count: 1, live: true }); }, ['STANDBY_CODE_NEW']],
  ['a code is removed', a => { const code = a.sites[0].code; delete a.codes[code]; a.sites = a.sites.filter(site => site.code !== code); }, ['STANDBY_CODE_GONE']],
  ['a code is renamed', a => { const code = a.sites[0].code; a.codes.RENAMED_CODE = a.codes[code]; delete a.codes[code]; a.sites.forEach(site => { if (site.code === code) site.code = 'RENAMED_CODE'; }); }, ['STANDBY_CODE_NEW', 'STANDBY_CODE_GONE']],
  ['a code goes live', a => { const code = Object.keys(a.codes).find(name => !a.codes[name].live); a.codes[code].live = true; }, ['STANDBY_LIVE_DIFF']],
  ['forwarder parameter position changes', a => { a.forwarders[0].param += 1; }, ['STANDBY_FORWARDER_DIFF']],
  ['forwarder namespace changes', a => { a.forwarders[0].function = a.forwarders[0].function.replace(/^[^:]+::/, 'other_detail::'); }, ['STANDBY_FORWARDER_DIFF']],
  ['forwarder loses a consumer', a => { a.forwarders[0].via = a.forwarders[0].via.slice(1); }, ['STANDBY_FORWARDER_DIFF']],
  ['a forwarder is added', a => { a.forwarders.push({ function: 'pa_detail::new_forwarder', param: 0, via: ['pa_detail::park'] }); }, ['STANDBY_FORWARDER_DIFF']],
  ['a forwarder is duplicated', a => { a.forwarders.push(structuredClone(a.forwarders[0])); }, ['STANDBY_FORWARDER_DIFF']],
];
for (const [name, change, expected] of differences) test(`difference: ${name}`, () => {
  const fresh = clone();
  change(fresh);
  const before = structuredClone({ base, fresh });
  assert.deepEqual(prefixes(diffStandby(base, rehash(fresh))), expected);
  assert.deepEqual({ base, fresh }, before, 'comparison must not rewrite or sort its inputs');
});

test('pins: a missing, hand-edited, extra or wrong-sha standby copy is red (same rules as every other Native copy)', () => {
  const files = new Map([[STANDBY_FILE, real]]);
  const listed = { nativeSha: manifest.nativeSha, files: { [STANDBY_FILE]: manifest.files[STANDBY_FILE] }, pending: [] };
  assert.deepEqual(verifyManifest({ files, manifest: listed }), []);
  assert.ok(verifyManifest({ files: new Map(), manifest: listed }).some(line => line.startsWith(`PIN_MISSING:${STANDBY_FILE}`)));
  assert.ok(verifyManifest({ files: new Map([[STANDBY_FILE, bytes(rehash({ ...clone(), codes: { ...base.codes, X_CODE: { live: true, origin: 'site', sinks: [] } } }))]]), manifest: listed }).some(line => line.startsWith(`PIN_HASH:${STANDBY_FILE}`)));
  assert.ok(verifyManifest({ files, manifest: { ...listed, files: {} } }).some(line => line.startsWith(`PIN_EXTRA:${STANDBY_FILE}`)));
  assert.ok(verifyManifest({ files, manifest: { ...listed, nativeSha: 'origin/main' } }).some(line => line.startsWith('PIN_HASH:manifest')));
  assert.ok(compareWithNative({ files, native: new Map() }).some(line => line.startsWith(`PIN_DIFF:${STANDBY_FILE}`)));
  assert.ok(compareWithNative({ files, native: new Map([[STANDBY_FILE, bytes(rehash({ ...clone(), schemaVersion: 2 }))]]) }).some(line => line.startsWith(`PIN_DIFF:${STANDBY_FILE}`)));
  assert.deepEqual(manifest.derived, undefined, 'the standby file is a plain copy now: no manifest.derived');
});

// ---- Chinese coverage through the real consumer (state-delta.js syncAutomationControls), as test-g211-standby-reason-text.mjs does
function standbyNotice(StateDelta, code) {
  const nodes = new Map();
  const query = selector => { if (!nodes.has(selector)) nodes.set(selector, { disabled: false, title: '', textContent: '' }); return nodes.get(selector); };
  StateDelta.syncAutomationControls({ running: false, derived: { runtimePhase: 'IDLE', standbyReason: { code } } }, { query, taskInProgress: () => false, message: value => String(value), rejected: false });
  return query('#automationNotice').textContent;
}
function codesWithoutChinese(artifact) {
  const context = { setTimeout, clearTimeout, AbortController, console };
  context.globalThis = context;
  vm.runInNewContext(readFileSync(new URL('ops/ro-stack/dashboard/state-delta.js', root), 'utf8'), context);
  return liveCodes(artifact).filter(code => !/[一-鿿]/.test(standbyNotice(context.StateDelta, code)));
}
test('Chinese coverage: every live code of the artifact has a sentence; a new live code without one is red', () => {
  assert.deepEqual(codesWithoutChinese(base), []);
  const added = clone();
  added.codes.BRAND_NEW_CODE = { live: true, origin: 'site', sinks: ['goal'] };
  added.sites.push({ code: 'BRAND_NEW_CODE', function: 'pa_detail::park', count: 1, live: true });
  assert.deepEqual(codesWithoutChinese(rehash(added)), ['BRAND_NEW_CODE']);
  const quiet = clone();
  quiet.codes.QUIET_CODE = { live: false, origin: 'site', sinks: [] };
  quiet.sites.push({ code: 'QUIET_CODE', function: 'pa_detail::park', count: 1, live: false });
  assert.deepEqual(codesWithoutChinese(rehash(quiet)), [], 'a non-live code never reaches the channel and needs no standby sentence');
});

// ---- the real sync CLI against a temporary Native git repository and a temporary Web tree (the repo's own docs are never written)
const gitIn = (dir, args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const NATIVE_PATH = name => (name === 'persistent_agent_commands.json' ? `conf/${name}` : `tools/pa-command-contract/${name}`);
function rig(artifact, { withSource = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'g211-w1-'));
  const native = join(dir, 'native'), web = join(dir, 'web');
  mkdirSync(native);
  gitIn(native, ['init', '-q']);
  for (const name of readdirSync(pinnedDir)) {
    if (name === 'manifest.json' || (name === STANDBY_FILE)) continue;
    mkdirSync(join(native, NATIVE_PATH(name), '..'), { recursive: true });
    cpSync(new URL(name, pinnedDir), join(native, NATIVE_PATH(name)));
  }
  if (artifact) { mkdirSync(join(native, 'tools/pa-command-contract'), { recursive: true }); writeFileSync(join(native, NATIVE_PATH(STANDBY_FILE)), artifact); }
  // A C++ source with live_standby_reason is present on purpose: the reader must not look at it.
  if (withSource) { mkdirSync(join(native, 'src/map'), { recursive: true }); writeFileSync(join(native, 'src/map/persistent_agent.cpp'), 'std::string live_standby_reason() { return "ONLY_IN_CPP"; }\n'); }
  gitIn(native, ['add', '-A']);
  gitIn(native, ['commit', '-q', '-m', 'native']);
  for (const file of ['scripts/g211-tt/sync-native-contract.mjs', 'scripts/lib/g211-tt/pins.mjs', 'scripts/lib/g211-tt/standby-contract.mjs', 'scripts/lib/g211-tt/mutant.mjs']) {
    mkdirSync(join(web, file, '..'), { recursive: true });
    cpSync(new URL(file, root), join(web, file));
  }
  const copies = join(web, 'docs/g211/native-contract');
  mkdirSync(copies, { recursive: true });
  writeFileSync(join(copies, 'manifest.json'), '{"sentinel":true}\n');
  writeFileSync(join(copies, 'old.json'), '{}\n');
  const run = (...args) => spawnSync(process.execPath, [join(web, 'scripts/g211-tt/sync-native-contract.mjs'), '--native', native, ...args], { encoding: 'utf8', timeout: 60000 });
  return { dir, native, copies, run, sha: gitIn(native, ['rev-parse', 'HEAD']), dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
const listing = dir => readdirSync(dir).sort().map(name => `${name}:${readFileSync(join(dir, name)).length}`);

test('sync CLI: a good Native artifact is copied byte for byte, listed in manifest.files (no derived), --check passes and a hand edit makes it red', { timeout: 120000 }, () => {
  const f = rig(real, { withSource: true });
  try {
    const done = f.run('--ref', 'HEAD');
    assert.equal(done.status, 0, done.stderr);
    const written = JSON.parse(readFileSync(join(f.copies, 'manifest.json'), 'utf8'));
    assert.equal(written.nativeSha, f.sha, 'the ref is resolved once to a full SHA and that SHA is recorded');
    assert.deepEqual(written.derived, undefined);
    assert.ok(readFileSync(join(f.copies, STANDBY_FILE)).equals(real));
    assert.equal(existsSync(join(f.copies, 'old.json')), false, 'a file that is not a Native contract file is removed, nothing is kept as derived');
    const files = new Map(readdirSync(f.copies).filter(name => name !== 'manifest.json').map(name => [name, readFileSync(join(f.copies, name))]));
    assert.deepEqual(verifyManifest({ files, manifest: written }), []);
    assert.equal(f.run('--check').status, 0);
    writeFileSync(join(f.copies, STANDBY_FILE), bytes(rehash({ ...clone(), codes: { ...base.codes, X_CODE: { live: true, origin: 'site', sinks: [] } } })));
    const drift = f.run('--check');
    assert.equal(drift.status, 1);
    assert.match(drift.stderr, new RegExp(`SYNC_DRIFT:${STANDBY_FILE}`));
  } finally { f.dispose(); }
});

const refused = [
  ['Native has no standby-reasons.json (the C++ source is there and must not be read)', null, /STANDBY_ARTIFACT_MISSING/],
  ['artifact is not JSON', Buffer.from('not json'), /STANDBY_ARTIFACT_BAD/],
  ['artifact schemaVersion is wrong', bytes(rehash({ ...base, schemaVersion: 2 })), /STANDBY_VERSION/],
  ['artifact semanticHash does not match', bytes({ ...base, semanticHash: 'f'.repeat(64) }), /STANDBY_HASH/],
  ['artifact has an orphan site', (() => { const a = structuredClone(base); a.sites[0].code = 'NOT_IN_TABLE'; return bytes(rehash(a)); })(), /STANDBY_SITE_ORPHAN/],
];
for (const [name, artifact, pattern] of refused) test(`sync CLI refuses and leaves the pins untouched: ${name}`, { timeout: 120000 }, () => {
  const f = rig(artifact, { withSource: true });
  try {
    const before = listing(f.copies);
    const result = f.run('--ref', 'HEAD');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, pattern);
    assert.deepEqual(listing(f.copies), before, 'nothing is written or removed, the lock does not advance');
    assert.equal(f.run('--check').status === 0, false);
  } finally { f.dispose(); }
});

test('sync CLI with the REAL Native file: Native at the manifest SHA -> sync -> the committed directory is reproduced byte for byte', { timeout: 300000, skip: process.env.NATIVE_REPO ? false : 'NATIVE_REPO not set: the real Native artifact was not synced' }, () => {
  const f = rig(real);
  try {
    const result = spawnSync(process.execPath, [join(f.dir, 'web/scripts/g211-tt/sync-native-contract.mjs'), '--native', process.env.NATIVE_REPO, '--ref', manifest.nativeSha], { encoding: 'utf8', timeout: 120000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readdirSync(f.copies).sort(), readdirSync(pinnedDir).sort());
    for (const name of readdirSync(pinnedDir)) assert.ok(readFileSync(join(f.copies, name)).equals(readFileSync(new URL(name, pinnedDir))), `${name} differs after a sync of ${manifest.nativeSha}`);
    const consumer = readStandbyArtifact(readFileSync(join(f.copies, STANDBY_FILE)));
    assert.deepEqual(consumer.errors, []);
    assert.deepEqual(codesWithoutChinese(consumer.artifact), []);
  } finally { f.dispose(); }
});
