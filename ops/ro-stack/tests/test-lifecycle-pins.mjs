// G8L-211 I-41 (control ruling 2026-10-19, item 1): the files ro-stack.ps1 / runtime-guard.ps1 load since PR A are tracked by KRM like ro-stack.ps1 itself.
// The tracked list lives in itemdb-guard-deploy-files.json; the Native candidate builders pin it, the promotion contract requires it, and these
// tests derive the dot-source closure from the scripts themselves so a future dependency cannot be forgotten.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIFECYCLE_FILE_NAMES, LIFECYCLE_BASE_FILES, ITEMDB_GUARD_LIFECYCLE_LIBS, DEPLOY_FILES } from '../lifecycle-pins.mjs';

const OPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(OPS, '..', '..');
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const stripComments = (text) => text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');

// `. (Join-Path $PSScriptRoot 'x.ps1')` / `. (Join-Path $scriptRoot 'x.ps1')` -> transitive closure of ops/ro-stack files an entry loads.
export function dotSourceClosure(entry) {
  const seen = new Set();
  const walk = (name) => {
    const text = stripComments(fs.readFileSync(path.join(OPS, name), 'utf8'));
    for (const m of text.matchAll(/(?:^|[\s;{])\.\s+\(Join-Path\s+\$(?:PSScriptRoot|scriptRoot)\s+'([A-Za-z0-9_.-]+\.ps1)'\)/g)) {
      if (!seen.has(m[1])) { seen.add(m[1]); walk(m[1]); }
    }
  };
  walk(entry);
  return seen;
}

test('every file ro-stack.ps1 and runtime-guard.ps1 load (transitively) is a KRM lifecycle pin', () => {
  const closure = new Set([...dotSourceClosure('ro-stack.ps1'), ...dotSourceClosure('runtime-guard.ps1')]);
  assert.ok(closure.has('itemdb-guard.lib.ps1') && closure.has('io-failure.lib.ps1') && closure.has('itemdb-health.lib.ps1'), `closure scan found: ${[...closure].join(',')}`);
  const missing = [...closure].filter((n) => !LIFECYCLE_FILE_NAMES.includes(n));
  assert.deepEqual(missing, [], `loaded by ro-stack.ps1/runtime-guard.ps1 but not pinned: ${missing.join(', ')}`);
});

test('every pinned file exists, is listed once, and is either a base lifecycle file or part of the load closure (no stale pin)', () => {
  assert.equal(new Set(LIFECYCLE_FILE_NAMES).size, LIFECYCLE_FILE_NAMES.length, 'duplicate pin');
  const closure = new Set([...dotSourceClosure('ro-stack.ps1'), ...dotSourceClosure('runtime-guard.ps1')]);
  for (const n of LIFECYCLE_FILE_NAMES) assert.ok(fs.existsSync(path.join(OPS, n)), `${n} does not exist`);
  for (const n of ITEMDB_GUARD_LIFECYCLE_LIBS) assert.ok(closure.has(n), `${n} is pinned but no lifecycle script loads it`);
  assert.deepEqual([...LIFECYCLE_BASE_FILES], ['ro-stack.ps1', 'stack.config.psd1', 'runtime-guard.ps1', 'runtime-guard.lib.ps1', 'graceful-console-signal.ps1'], 'the original five pins changed');
});

test('the Native candidate builders pin the shared list, not their own copy', () => {
  for (const rel of ['ops/ro-stack/native-candidate-amendment.mjs', 'ops/ro-stack/native-candidate-amendment-v2.mjs', 'scripts/prepare-native-candidate.mjs']) {
    const text = read(rel);
    assert.match(text, /LIFECYCLE_FILE_NAMES/, `${rel} does not use LIFECYCLE_FILE_NAMES`);
    assert.doesNotMatch(text, /\['ro-stack\.ps1',\s*'stack\.config\.psd1'(?:,|\])/, `${rel} still carries its own lifecycle list`);
  }
  const contract = read('ops/ro-stack/native-promotion-contract.mjs');
  assert.match(contract, /LIFECYCLE_FILE_PATHS/);
  assert.doesNotMatch(contract, /lifecycle_files\?\.length >= 5/);
});

// Loaded by the entry points but not changed by PR A (identical to origin/main), so no install step ships them.
const UNCHANGED_BY_PR_A = ['runtime-guard.lib.ps1', 'map-console.lib.ps1'];

test('deploy file groups: every PR A file exists; the install backup set, the RUNBOOK and the entry-point closures are covered', () => {
  const all = new Set();
  for (const [group, names] of Object.entries(DEPLOY_FILES)) {
    assert.ok(Array.isArray(names) && names.length > 0, `${group} is empty`);
    for (const n of names) { assert.ok(fs.existsSync(path.join(REPO, 'ops/ro-stack', n)), `${group}: ${n} does not exist`); all.add(n); }
  }
  // Every file an install entry point loads is a deployed file (a missing one fails at load time, not silently).
  for (const entry of ['restart-map.ps1', 'restart-group.ps1', 'map-launcher.ps1', 'ro-stack.ps1', 'runtime-guard.ps1', 'demo-watchdog.ps1']) {
    for (const dep of dotSourceClosure(entry)) assert.ok(all.has(dep) || UNCHANGED_BY_PR_A.includes(dep), `${entry} loads ${dep}, which no deploy group lists`);
  }
  // IN-0 backup set (itemdb-guard-install.ps1) is exactly the V2-era files PR A replaces.
  const install = read('ops/ro-stack/itemdb-guard-install.ps1');
  const backup = /\$FileNames=@\(([^)]*)\)/.exec(install)[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).sort();
  assert.deepEqual(backup, [...DEPLOY_FILES.backup_rollback].sort(), 'itemdb-guard-install.ps1 $FileNames differs from deploy group backup_rollback');
  // The RUNBOOK names every file of the install steps.
  const runbook = read('ops/ro-stack/ITEMDB-GUARD-RUNBOOK.md').replace(/\\/g, '/');
  for (const group of ['in_1a', 'in_2', 'in_3']) for (const n of DEPLOY_FILES[group]) assert.ok(runbook.includes(path.posix.basename(n)), `RUNBOOK does not name ${n} (${group})`);
});

test('install order: every file a step installs finds its dot-sourced dependencies in the same or an earlier step (IN-1a -> IN-2 -> IN-3)', () => {
  const order = ['in_1a', 'in_2', 'in_3'];
  const available = new Set(UNCHANGED_BY_PR_A);
  for (const group of order) {
    for (const n of DEPLOY_FILES[group]) available.add(n);
    for (const n of DEPLOY_FILES[group]) {
      if (!n.endsWith('.ps1') || n.includes('/')) continue;
      for (const dep of dotSourceClosure(n)) assert.ok(available.has(dep), `${group}: ${n} loads ${dep}, which is not installed by this or an earlier step`);
    }
  }
});

test('the same list drives the KRM lifecycle pins and the deploy groups (one source file)', () => {
  const doc = JSON.parse(read('ops/ro-stack/itemdb-guard-deploy-files.json'));
  assert.equal(doc.schema, 'itemdb-guard-deploy-files-v1');
  assert.deepEqual(doc.lifecycle_pins.base.concat(doc.lifecycle_pins.itemdb_guard_libs), LIFECYCLE_FILE_NAMES);
});
