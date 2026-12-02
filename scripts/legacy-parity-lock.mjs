#!/usr/bin/env node
// G8L-211 G4: the vendor lock. docs/g211/legacy-parity.json vendorLock records, for every file of ops/ro-stack/dashboard/vendor/rbl, its
// sha256 and the roBrowserLegacy 00018f7 git blob it was generated from (null for a shell under __stubs__/). One changed vendor byte, a file
// added or removed, or a source blob that is not the pinned upstream one turns the check red.
//   node scripts/legacy-parity-lock.mjs [--check]                       compare the vendor tree with the lock (default, read-only)
//   node scripts/legacy-parity-lock.mjs --write --upstream <legacy git>  the one legal update: after `node scripts/gen-rbl-vendor.mjs --write`,
//                                                                        re-record the lock; every source blob is first re-read from the
//                                                                        upstream git repo at 00018f7 (`git ls-tree`), so a lock cannot be
//                                                                        written from a fixture that drifted from upstream
// Borrowed from: scripts/gen-rbl-vendor.mjs:57-66 (fixture blob check), :161-180 (--check / --write split), :140-158 syncFixture (blobs re-read
// from the upstream git repo at the pinned commit). roBrowserLegacy has no vendor lock of its own (it is the upstream); see REPORT 原廠對照.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMMIT, FIXTURE, OUT } from './gen-rbl-vendor.mjs';

const repo = resolve(import.meta.dirname, '..');
export const PARITY = join(repo, 'docs/g211/legacy-parity.json');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(join(dir, e.name), base) : [relative(base, join(dir, e.name)).replaceAll('\\', '/')]));

// The upstream source of one vendor file: itself, or the shader text of a `X.raw.js` module (gen-rbl-vendor.mjs V1b); a shell has none.
export function upstreamOf(rel, blobs) {
  if (rel.startsWith('__stubs__/')) return null;
  const source = rel.endsWith('.raw.js') && !(rel in blobs) ? rel.slice(0, -'.raw.js'.length) : rel;
  if (!(source in blobs)) throw new Error(`vendor ${rel}: no pinned 00018f7 source ${source} in the fixture SOURCE.json`);
  return blobs[source];
}

export function computeVendorLock({ read = rel => readFileSync(join(OUT, rel)), list = () => walk(OUT), fixture = FIXTURE } = {}) {
  const { sha, blobs } = JSON.parse(readFileSync(join(fixture, 'SOURCE.json'), 'utf8'));
  return { commit: sha, files: Object.fromEntries(list().sort().map(rel => [rel, [sha256(read(rel)), upstreamOf(rel, blobs)]])) };
}

// Every difference between the vendor tree and the lock, one line each; [] means the tree is the locked one.
export function checkVendorLock(lock, options = {}) {
  const now = computeVendorLock(options), problems = [];
  if (lock?.commit !== COMMIT) problems.push(`lock commit ${lock?.commit} is not ${COMMIT}`);
  if (now.commit !== COMMIT) problems.push(`fixture commit ${now.commit} is not ${COMMIT}`);
  for (const [rel, [hash, blob]] of Object.entries(now.files)) {
    const want = lock?.files?.[rel];
    if (!want) problems.push(`EXTRA ${rel}`);
    else if (want[0] !== hash) problems.push(`CHANGED ${rel}: sha256 ${hash.slice(0, 12)} is not the locked ${want[0].slice(0, 12)}`);
    else if (want[1] !== blob) problems.push(`SOURCE ${rel}: upstream blob ${blob} is not the locked ${want[1]}`);
  }
  for (const rel of Object.keys(lock?.files ?? {})) if (!(rel in now.files)) problems.push(`MISSING ${rel}`);
  return problems;
}

// Each source blob the lock names is the 00018f7 tree blob of src/<rel> in the upstream git repo.
function verifyUpstream(upstream) {
  const listing = execFileSync('git', ['-C', upstream, 'ls-tree', '-r', COMMIT, 'src/'], { encoding: 'utf8', maxBuffer: 64 * 1048576 });
  const tree = new Map(listing.trim().split('\n').map(line => { const [meta, path] = line.split('\t'); return [path.slice(4), meta.split(' ')[2]]; }));
  // The oracle-only files (scripts/fixtures/rbl-oracle-00018f7, scripts/lib/legacy-oracle.mjs) are checked the same way.
  const blobs = Object.assign({}, ...[FIXTURE, join(repo, 'scripts/fixtures/rbl-oracle-00018f7')].map(dir => JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8')).blobs));
  const wrong = Object.entries(blobs).filter(([rel, blob]) => tree.get(rel) !== blob).map(([rel]) => rel);
  if (wrong.length) throw new Error(`fixture blobs differ from upstream ${COMMIT}: ${wrong.join(', ')}`);
  return Object.keys(blobs).length;
}

export function run(argv = process.argv.slice(2), log = console.log) {
  const parity = JSON.parse(readFileSync(PARITY, 'utf8'));
  if (argv.includes('--write')) {
    const at = argv.indexOf('--upstream');
    if (at < 0 || !argv[at + 1]) { log('legacy-parity-lock: --write needs --upstream <roBrowserLegacy git repo> (blobs are re-read at 00018f7)'); return 2; }
    const verified = verifyUpstream(resolve(argv[at + 1]));
    const vendorLock = computeVendorLock();
    writeFileSync(PARITY, `${JSON.stringify({ ...parity, vendorLock }, null, 1)}\n`);
    log(`legacy-parity-lock wrote ${Object.keys(vendorLock.files).length} vendor files (${verified} fixture blobs equal upstream ${COMMIT})`);
    return 0;
  }
  const problems = checkVendorLock(parity.vendorLock);
  for (const line of problems) log(line);
  log(problems.length ? `legacy-parity-lock check FAILED: ${problems.length}; a legal vendor change is gen-rbl-vendor.mjs --write, then this --write --upstream`
    : `legacy-parity-lock check OK: ${Object.keys(parity.vendorLock.files).length} vendor files`);
  return problems.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = run();
