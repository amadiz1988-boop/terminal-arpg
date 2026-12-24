import {expect, it} from 'vitest';
import assert from 'node:assert/strict';
import {readFileSync, existsSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {parse} from 'acorn';
import { playerPageSource } from '../../scripts/lib/player-page-source.mjs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

function closeStreamCase(mode: 'absent' | 'null' | 'native', transform = (source: string) => source) {
  const source = transform(playerPageSource());
  const ast = parse(source, {ecmaVersion: 'latest', sourceType: 'script'});
  const fn = ast.body.find(node => node.type === 'FunctionDeclaration' && node.id?.name === 'closeStateStream');
  assert.ok(fn, 'the real app exposes its stream close caller');
  const calls: string[] = [];
  const c = vm.createContext({setTimeout, clearTimeout, stateStream: {close: () => calls.push('stream')},
    commandReplayClient: Object.assign(() => {}, {value: {closed: () => calls.push('replay')}})});
  if (mode === 'null') c.stateDeltaClient = null;
  if (mode === 'native') {
    for (const file of ['skill-family.js', 'state-delta.js']) vm.runInContext(readFileSync(new URL(file, dashboard), 'utf8'), c);
    c.stateDeltaClient = c.StateDelta.createDeltaClient({apply() {}, fullState() {}, reconnect() {}});
    c.stateDeltaClient.handle('full', {cid: 7, epoch: 'a', seq: 1,
      f: {sk: {reset: true, rows: [[1, 0, true]], removed: [], more: false}}});
    assert.equal(c.stateDeltaClient.authoritative({}).derived.skillsReady, true);
  }
  vm.runInContext(source.slice(fn.start, fn.end), c);
  assert.doesNotThrow(() => c.closeStateStream(), 'an optional delta client must not interrupt permanent close');
  assert.deepEqual(calls, ['replay', 'stream']);
  assert.equal(c.stateStream, null);
  if (mode === 'native') assert.equal(c.stateDeltaClient.authoritative({}).derived.skillsReady, false);
}

it('permanent app close tolerates absent or null delta clients and still revokes a real Native skill scope', () => {
  for (const mode of ['absent', 'null', 'native'] as const) closeStreamCase(mode);
}, 10000);

it('skipping permanent close without a delta client is killed by its transport teardown assertion', () => {
  closeStreamCase('absent');
  const from = 'function closeStateStream() {';
  let failure: unknown;
  try {
    closeStreamCase('absent', source => {
      assert.equal(source.split(from).length, 2, 'unique mutation anchor');
      return source.replace(from, `${from}\n  if (typeof stateDeltaClient === 'undefined') return;`);
    });
  } catch (error) {failure = error;}
  expect(failure).toMatchObject({name: 'AssertionError', code: 'ERR_ASSERTION'});
  expect(String(failure)).toContain('replay');
  expect(String(failure)).not.toMatch(/ReferenceError|TypeError|SyntaxError|mutation anchor/);
}, 10000);

// R6 m1 explicitly guards the duplicated lazy-binding key declarations, not source layout.
it('core lazy authority keys equal the skill family keys', () => {
  const keys = (filename: string) => {
    const source = readFileSync(new URL(filename, dashboard), 'utf8');
    const declaration = source.match(/const skillKeys = (\[[^;]+\]);/);
    expect(declaration, `${filename} declares authority keys`).not.toBeNull();
    return Array.from(vm.runInNewContext(declaration![1]) as string[]);
  };
  expect(keys('state-delta.js')).toEqual(keys('skill-family.js'));
});

it('preview missing a module of the page is killed by the real standalone resolver assertion', () => {
  const preview = new URL('poc/gacha-v1/preview-server.mjs', dashboard);
  // The machine's page no longer loads skill-family.js (12/24, it stands in the service shell): the shell is the module it cannot do without.
  const source = readFileSync(preview, 'utf8'), from = "'/service-shell.mjs', ";
  expect(source.split(from)).toHaveLength(2);
  // Run the unchanged pure resolver cases, not unrelated C8/C9 resource-waiting cases.
  const standalone = readFileSync(new URL('../../scripts/test-g211-fix6-standalone.mjs', import.meta.url), 'utf8');
  const start = standalone.indexOf('function previewResolver() {');
  expect(start).toBeGreaterThan(0);
  const cases = (previewSource: string) => {
    const tests: {name: string; run: () => void}[] = [];
    vm.runInNewContext(standalone.slice(start), {
      test: (name: string, run: () => void) => tests.push({name, run}),
      readFileSync: (file: URL, encoding: BufferEncoding) => String(file) === preview.href ? previewSource : readFileSync(file, encoding),
      existsSync, statSync, path, fileURLToPath, URL, previewURL: preview, dashboard,
      runInNewContext: vm.runInNewContext, assert, console: {log() {}},
    }, {timeout: 1000});
    return tests;
  };
  const control = cases(source);
  expect(control).toHaveLength(5);
  for (const test of control) test.run();
  const mutant = cases(source.replace(from, ''));
  const graph = mutant.find(test => test.name === 'preview resolves complete real app ESM dependency graph to the matching physical modules');
  expect(graph).toBeDefined();
  let failure: unknown;
  try {graph!.run();} catch (error) {failure = error;}
  expect(failure).toMatchObject({name: 'AssertionError', code: 'ERR_ASSERTION'});
  expect(String(failure)).toContain('/service-shell.mjs must map to its real imported module');
  expect(String(failure)).not.toMatch(/TypeError|ReferenceError|SyntaxError|MUTATION_ANCHOR|ERR_TEST_TIMEOUT/);
}, 10000);
