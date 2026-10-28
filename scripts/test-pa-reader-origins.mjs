import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { expandNativeSource } from './lib/pa-source.mjs';

const pa = 'src/map/persistent_agent.cpp';
const part = 'src/map/persistent_agent_part_fixture.inc';

test('FarmRestore production source expressions read current, tested and parent from their own roots/refs', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-origin-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const roots = { native: path.join(temp, 'native'), test_source: path.join(temp, 'tested') };
  const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 30000 });
  for (const root of Object.values(roots)) {
    fs.mkdirSync(path.join(root, 'src/map'), { recursive: true });
    git(root, 'init', '-q'); git(root, 'config', 'core.autocrlf', 'false');
  }
  const commit = (root, ref, body) => {
    fs.writeFileSync(path.join(root, pa), '#include "persistent_agent_part_fixture.inc"\n');
    fs.writeFileSync(path.join(root, part), body);
    git(root, 'add', 'src');
    git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', 'commit', '-qm', 'fixture');
    git(root, 'update-ref', `refs/heads/${ref}`, 'HEAD');
  };
  commit(roots.native, 'current', 'current body\n');
  commit(roots.native, 'parent', 'parent body\n');
  commit(roots.native, 'tested', 'WRONG native tested body\n');
  commit(roots.test_source, 'tested', 'tested body\n');
  const source = fs.readFileSync(new URL('../ops/ro-stack/krm-scoped-native-build.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('  const current=normal(');
  const end = source.indexOf('  const testInputs=', start);
  assert.ok(start >= 0 && end > start);
  let actual;
  vm.runInNewContext(source.slice(start, end), {
    roots, requested: 'current', p: { test_source_sha: 'tested', parent_sha: 'parent' },
    FARM_RESTORE_RUNTIME: [pa], expandNativeSource,
    normal: b => b.toString('utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n'),
    blob: (root, ref, file) => git(root, 'show', `${ref}:${file}`),
    // Capture reader outputs only; this is not a substitute for the historical artifact verifier.
    verifyFarmRestoreTestSources: (...values) => { actual = values; },
  }, { timeout: 60000 }); // covers the synchronous git subprocesses (30s each cap); 1s flaked under CI load
  assert.deepEqual(actual, ['current body\n', 'tested body\n', 'parent body\n']);
});
