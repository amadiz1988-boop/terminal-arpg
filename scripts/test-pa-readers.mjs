import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { expandNativeSource, normalizePaSources, readNativePaSources, nativeFunctionSource } from './lib/pa-source.mjs';
import { readNativeSources } from './g211-tt/extract-standby-reasons.mjs';
import { shutdownContract } from '../ops/ro-stack/native-promotion-contract.mjs';

const pa = 'src/map/persistent_agent.cpp';
const part = 'src/map/persistent_agent_part_core.inc';
const fixture = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g211-pa-reader-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 30000 });
  return { root, write, git };
};

test('unsplit is identity; parts expand in place, not legacy includes', () => {
  const text = 'head\r\n#include "persistent_agent_part_core.inc"\r\n#include "persistent_agent_notify_glue.inc"\r\ntail\r\n';
  assert.equal(expandNativeSource('unchanged\r\n', 'unused'), 'unchanged\r\n');
  const files = new Map([[pa, text], [part, 'body\r\n']]);
  normalizePaSources(files);
  assert.equal(files.get(pa), 'head\r\nbody\r\n#include "persistent_agent_notify_glue.inc"\r\ntail\r\n');
  assert.equal(files.has(part), false);
});

test('worktree and each pinned ref read their own fragments, including old unsplit refs', t => {
  const { root, write, git } = fixture(t);
  git('init', '-q'); git('config', 'core.autocrlf', 'false');
  const commit = () => { git('add', 'src'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', 'commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD').trim(); };
  write(pa, 'old unsplit\n'); const old = commit();
  const text = '#include "persistent_agent_part_core.inc"\n';
  write(pa, text); write(part, 'ref one\n'); const one = commit();
  write(part, 'ref two\n'); const two = commit();
  write(part, 'worktree\n');
  assert.equal(expandNativeSource(text, root), 'worktree\n');
  assert.equal(expandNativeSource(text, root, pa, one), 'ref one\n');
  assert.equal(expandNativeSource(text, root, pa, two), 'ref two\n');
  assert.equal(expandNativeSource(git('show', `${old}:${pa}`), root, pa, old), 'old unsplit\n');
  assert.equal(expandNativeSource(text, root, 'src/map/other.cpp', one), text);
  assert.equal(readNativeSources({ root }).files.get(pa), 'worktree\n');
  const snapshot = readNativeSources({ repo: root, ref: one });
  assert.equal(snapshot.sha, one);
  assert.equal(snapshot.files.get(pa), 'ref one\n');
  assert.equal(snapshot.files.has(part), false);
  assert.equal(readNativeSources({ root }).files.has(part), false);
});

test('negative source assertions cannot turn green when forbidden code moves into a part', t => {
  const { root, write } = fixture(t);
  const text = '#include "persistent_agent_part_core.inc"\n';
  write(pa, text); write(part, 'void process_storage_test_fixture() {}\n');
  assert.throws(() => assert.doesNotMatch(expandNativeSource(text, root), /process_storage_test_fixture/), /process_storage_test_fixture/);
  fs.unlinkSync(path.join(root, part));
  assert.throws(() => expandNativeSource(text, root), /ENOENT/);
});

test('real shutdown consumer retains both positive and negative checks after splitting', t => {
  const { root, write } = fixture(t);
  write('src/map/map.cpp', 'void MapServer::handle_shutdown() { map_shutdown_handoff().request(); }\nvoid MapServer::finalize() { map_shutdown_handoff().begin(); persistent_agent_prepare_shutdown(); persistent_agent_confirm_shutdown(); map_shutdown_handoff().complete(); }\n');
  write('src/map/persistent_agent_state.cpp', "`runtime_state`='SHUTDOWN_PENDING' `runtime_state`='CLEAN_SHUTDOWN'\n");
  const body = 'bool pa_lifecycle_stopped() {} persistent_agent_state_mark_shutdown_pending(runtime.record, runtime_instance_id); persistent_agent_state_confirm_clean_shutdown(runtime.record, runtime_instance_id);\n';
  write(pa, body); assert.equal(shutdownContract(root), true);
  write(pa, '#include "persistent_agent_part_core.inc"\n'); write(part, body);
  assert.equal(shutdownContract(root), true);
  write(part, body.replace('pa_lifecycle_stopped', 'broken_lifecycle'));
  assert.equal(shutdownContract(root), false);
});

test('owner lookup reads the logical unit and all owner extensions without accepting prototypes', t => {
  const { root, write } = fixture(t);
  write(pa, '#include "persistent_agent_part_core.inc"\n');
  write(part, 'void from_part() {}\n');
  write('src/map/persistent_agent_a.hpp', 'bool request_load(int id);\n');
  write('src/map/persistent_agent_new_owner.cpp', 'bool request_load(int id) { return true; }\n');
  write('src/map/persistent_agent_other.inc', 'void from_inc() {}\n');
  write('src/map/persistent_agent_inline.hpp', 'inline void from_header() {}\n');
  const source = expandNativeSource('', root, pa, null, true);
  for (const signature of ['void from_part(', 'bool request_load(', 'void from_inc(', 'inline void from_header('])
    assert.ok(nativeFunctionSource(source, signature).includes('{'), signature);
  assert.equal(readNativePaSources(root).has(part), false);
  fs.unlinkSync(path.join(root, 'src/map/persistent_agent_new_owner.cpp'));
  assert.throws(() => nativeFunctionSource(expandNativeSource('', root, pa, null, true), 'bool request_load('), /FUNCTION_NOT_FOUND: bool request_load\(/);
});

test('owner lookup pins the owner files to the requested ref, not the current checkout', t => {
  const { root, write, git } = fixture(t);
  git('init', '-q'); git('config', 'core.autocrlf', 'false');
  write(pa, 'void main_unit() {}\n');
  write('src/map/persistent_agent_old.cpp', 'bool request_load() { return true; }\n');
  git('add', 'src'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', 'commit', '-qm', 'old owner');
  const old = git('rev-parse', 'HEAD').trim();
  fs.unlinkSync(path.join(root, 'src/map/persistent_agent_old.cpp'));
  write('src/map/persistent_agent_new.cpp', 'bool request_load() { return false; }\n');
  git('add', 'src'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', 'commit', '-qm', 'new owner');
  assert.match(nativeFunctionSource(expandNativeSource('', root, pa, old, true), 'bool request_load('), /return true/);
  assert.match(nativeFunctionSource(expandNativeSource('', root, pa, 'HEAD', true), 'bool request_load('), /return false/);
  fs.unlinkSync(path.join(root, 'src/map/persistent_agent_new.cpp'));
  assert.throws(() => nativeFunctionSource(expandNativeSource('', root, pa, null, true), 'bool request_load('), /FUNCTION_NOT_FOUND.*request_load/);
  write(pa, '#include "persistent_agent_part_missing.inc"\n');
  assert.throws(() => readNativePaSources(root), /PA_PART_MISSING.*persistent_agent_part_missing/);
});

test('Web expander is byte-identical to the pinned Native blob', () => {
  const provenance = JSON.parse(fs.readFileSync(new URL('./lib/pa-unit.provenance.json', import.meta.url)));
  const bytes = fs.readFileSync(new URL('./lib/pa-unit.mjs', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), provenance.sha256);
  const native = process.env.NATIVE_REPO ?? 'C:/Users/Administrator/source/ghost-island-rathena';
  const upstream = execFileSync('git', ['-C', native, 'cat-file', 'blob', provenance.blob], { timeout: 30000 });
  assert.deepEqual(bytes, upstream);
});
