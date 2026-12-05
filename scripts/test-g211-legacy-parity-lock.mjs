// G8L-211 G4: the Legacy oracle is in the repo and locked.
// (1) vendor lock: ops/ro-stack/dashboard/vendor/rbl equals docs/g211/legacy-parity.json vendorLock byte for byte, and each source blob is the
//     00018f7 blob the fixture pins (scripts/legacy-parity-lock.mjs); one changed byte, an extra / missing file, a wrong blob is red.
// (2) node oracle: scripts/lib/legacy-oracle.mjs verifies every oracle file against its 00018f7 blob and throws on a corrupt copy (never skips).
// (3) the Legacy differentials read that oracle: no test outside the listed exception still defaults to ODIN_LEGACY_ROOT.
// Expected values come from upstream: the blob ids are git object ids of roBrowserLegacy 00018f7 (re-read from the upstream repo by --write).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { COMMIT } from './gen-rbl-vendor.mjs';
import { PARITY, checkVendorLock, computeVendorLock, run, upstreamOf } from './legacy-parity-lock.mjs';
import { LEGACY_DIRS, LEGACY_EXTRA, LEGACY_SRC, legacyFile, legacyHas, legacyOracle } from './lib/legacy-oracle.mjs';

const repo = join(import.meta.dirname, '..');
const parity = JSON.parse(readFileSync(PARITY, 'utf8'));

// G8L-211 H3: +9 (Engine/MapEngine/Item.js and Renderer/ItemObject.js from 00018f7, 7 automatic UI shells): the floor item root (gen-rbl-vendor ROOTS).
void test('the vendor tree is the locked one: 360 files, every sha256 and every 00018f7 source blob as recorded', () => {
  assert.deepEqual(checkVendorLock(parity.vendorLock), []);
  assert.equal(parity.vendorLock.commit, COMMIT);
  assert.equal(Object.keys(parity.vendorLock.files).length, 360); // G8L-211 M1: +4 (Pet.js, 3 shells); H2: +1 (the granny-ro-js package)
  const lines = [];
  assert.equal(run(['--check'], line => lines.push(line)), 0, lines.join('\n'));
  assert.match(lines.at(-1), /^legacy-parity-lock check OK: 360 vendor files$/);
  // shells have no upstream source; every other file names one
  const files = Object.entries(parity.vendorLock.files);
  assert.equal(files.filter(([rel]) => rel.startsWith('__stubs__/')).every(([, [, blob]]) => blob === null), true);
  assert.equal(files.filter(([rel]) => !rel.startsWith('__stubs__/')).every(([, [, blob]]) => /^[0-9a-f]{40}$/.test(blob)), true);
});

void test('the lock bites: one changed byte, an extra file, a missing file, a source blob that is not 00018f7', () => {
  const real = computeVendorLock(), rels = Object.keys(real.files), target = 'Renderer/Entity/EntityRender.js';
  const readWith = change => rel => { const bytes = readFileSync(join(repo, 'ops/ro-stack/dashboard/vendor/rbl', rel)); return rel === target ? change(bytes) : bytes; };
  const oneByte = bytes => { const copy = Buffer.from(bytes); copy[100] ^= 1; return copy; };
  assert.deepEqual(checkVendorLock(parity.vendorLock, { read: readWith(oneByte) }).map(line => line.split(':')[0]), [`CHANGED ${target}`]);
  const extra = rel => (rel.endsWith('Extra.js') ? Buffer.from('x') : readWith(b => b)(rel));
  assert.deepEqual(checkVendorLock(parity.vendorLock, { list: () => [...rels, '__stubs__/Extra.js'], read: extra }), ['EXTRA __stubs__/Extra.js']);
  assert.throws(() => checkVendorLock(parity.vendorLock, { list: () => [...rels, 'Renderer/Extra.js'], read: extra }), /no pinned 00018f7 source Renderer\/Extra\.js/,
    'a vendor file with no upstream source is refused outright');
  assert.deepEqual(checkVendorLock(parity.vendorLock, { list: () => rels.filter(rel => rel !== target) }), [`MISSING ${target}`]);
  const wrongBlob = structuredClone(parity.vendorLock);
  wrongBlob.files[target][1] = '0'.repeat(40);
  assert.deepEqual(checkVendorLock(wrongBlob).map(line => line.split(':')[0]), [`SOURCE ${target}`]);
  const wrongCommit = { ...parity.vendorLock, commit: 'b6ee6af55cf95caaafca61d88ecc58093dd0a838' };
  assert.deepEqual(checkVendorLock(wrongCommit), [`lock commit ${wrongCommit.commit} is not ${COMMIT}`]);
  assert.deepEqual(checkVendorLock(undefined).length, rels.length + 1, 'no lock: the commit line and every file EXTRA');
});

void test('the one update path: --write without --upstream refuses and writes nothing; --check is read-only', () => {
  const before = readFileSync(PARITY);
  const lines = [];
  assert.equal(run(['--write'], line => lines.push(line)), 2);
  assert.match(lines[0], /--write needs --upstream/);
  assert.equal(run(['--write', '--upstream'], () => {}), 2);
  assert.equal(run([], () => {}), 0);
  assert.deepEqual(readFileSync(PARITY), before);
});

void test('a vendor file maps to its upstream source: itself, the shader of a .raw.js module, none for a shell', () => {
  const { blobs } = JSON.parse(readFileSync(join(LEGACY_SRC, 'SOURCE.json'), 'utf8'));
  assert.equal(upstreamOf('Renderer/Entity/EntityRender.js', blobs), blobs['Renderer/Entity/EntityRender.js']);
  assert.equal(upstreamOf('Renderer/SpriteRenderer.vs.raw.js', blobs), blobs['Renderer/SpriteRenderer.vs']);
  assert.equal(upstreamOf('__stubs__/UI/Background.js', blobs), null);
  assert.throws(() => upstreamOf('Renderer/NotUpstream.js', blobs), /no pinned 00018f7 source Renderer\/NotUpstream\.js/);
});

void test('the node oracle is the pinned 00018f7 copy: verified file by file, a changed byte throws instead of skipping', () => {
  assert.equal(legacyOracle(), false);
  assert.deepEqual(LEGACY_DIRS, [LEGACY_SRC, LEGACY_EXTRA]);
  assert.match(legacyFile('Network/PacketStructure.js'), /rbl-oracle-00018f7\/Network\/PacketStructure\.js$/);
  assert.match(legacyFile('Renderer/Effects/Damage.js'), /rbl-entity-00018f7\/Renderer\/Effects\/Damage\.js$/);
  assert.equal(legacyHas('UI/Components/ChatBox/ChatBox.js'), true);
  assert.equal(legacyHas('UI/Components/Nothing.js'), false);
  assert.throws(() => legacyFile('UI/Components/Nothing.js'), /Legacy oracle has no UI\/Components\/Nothing\.js/);
  const copy = mkdtempSync(join(tmpdir(), 'g4-oracle-'));
  try {
    cpSync(LEGACY_EXTRA, copy, { recursive: true });
    assert.equal(legacyOracle([copy]), false, 'an exact copy passes');
    const file = join(copy, 'Network/PacketStructure.js'), bytes = readFileSync(file);
    bytes[200] ^= 1; writeFileSync(file, bytes);
    assert.throws(() => legacyOracle([copy]), /Network\/PacketStructure\.js is blob [0-9a-f]{40}, not the 00018f7 blob d395280b/);
    const meta = JSON.parse(readFileSync(join(copy, 'SOURCE.json'), 'utf8'));
    writeFileSync(join(copy, 'SOURCE.json'), JSON.stringify({ ...meta, sha: 'b6ee6af55cf95caaafca61d88ecc58093dd0a838' }));
    assert.throws(() => legacyOracle([copy]), /is b6ee6af5.*, not 00018f7/);
  } finally { rmSync(copy, { recursive: true, force: true }); }
});

// The migrated differentials (G4 item 1) and the one listed exception (legacy-parity.json knownOracleRed: S15-m5 and the two generators).
const MIGRATED = ['scripts/lib/damage-legacy-oracle.mjs', 'scripts/lib/q4-audio-legacy.mjs', 'scripts/lib/odin-fx-k6a-legacy.mjs', 'scripts/test-g211-odin-fx-g3.mjs',
  'scripts/test-g211-odin-k1-legacy-ticks.mjs', 'scripts/test-g211-odin-skill-legacy-diff.mjs',
  'scripts/test-g211-odin-state-cues-legacy.mjs', 'scripts/test-g211-odin-skill-cues.mjs'];
// k6a, k6a-edges, state-draw and state-draw-mutations were migrated too, then archived by A1 (#708, scripts/archive/self-written, untouched here).
void test('the Legacy differentials read the in-repo oracle; ODIN_LEGACY_ROOT is left only where legacy-parity.json lists it', () => {
  const self = 'scripts/test-g211-legacy-parity-lock.mjs';
  const hits = execFileSync('git', ['grep', '--untracked', '-l', '-F', 'process.env.ODIN_LEGACY_ROOT', '--', 'scripts', 'tests', ':!scripts/archive'], { cwd: repo, encoding: 'utf8' })
    .trim().split('\n').filter(file => file !== self).sort();
  assert.deepEqual(hits, ['scripts/generate-odin-skill-tables.mjs', 'scripts/generate-odin-state-tables.mjs', 'scripts/test-g211-odin-skill-cues.mjs']);
  assert.equal(readFileSync(join(repo, 'scripts/test-g211-odin-skill-cues.mjs'), 'utf8').match(/process\.env\.ODIN_LEGACY_ROOT/g).length, 1, 'S15-m5 only');
  for (const file of MIGRATED) assert.match(readFileSync(join(repo, file), 'utf8'), /from '\.\.?\/(lib\/)?(legacy-oracle|odin-fx-k6a-legacy)\.mjs'/, file);
  assert.equal(parity.knownOracleRed.length, 2);
});
