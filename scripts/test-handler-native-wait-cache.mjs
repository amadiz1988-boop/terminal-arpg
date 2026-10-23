// G8L-211: share stable analysis work, never receiver identities or answers across source edits.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ast from './handler-native-wait-ast.mjs';
import ts from 'typescript';
import { analyzeFiles } from './handler-native-wait-graph.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const seeds = [
  { path: 'ops/ro-stack/persistent-agent/stat-command-queue.mjs', text: 'export function waitForCommandResult() {}' },
  { path: 'ops/ro-stack/persistent-agent/await-live-revision.mjs', text: 'export function awaitLiveRevision() {}' },
  { path: 'ops/ro-stack/persistent-agent/command-wakeup.mjs', text: 'export function createCommandResultWakeReceiver() { function subscribe() { function wait() {} return { wait }; } return { subscribe }; }' },
];
const server = text => ({ path: 'ops/ro-stack/cache-server.mjs', text: `import { createServer } from 'node:http';\nimport { waitForCommandResult } from './persistent-agent/stat-command-queue.mjs';\n${text}` });

test('stable context edges resolve once per call and exact receiver, scoped to one analysis', () => {
  assert.equal(typeof ast.memoizeContextEdges, 'function');
  const call = {}, otherCall = {}, receiver = {}, otherReceiver = {};
  const calls = [];
  const resolve = (...args) => { calls.push(args); return [{ target: calls.length }]; };
  const edges = ast.memoizeContextEdges(resolve);
  const plain = edges(call);
  assert.strictEqual(edges(call, null), plain);
  assert.strictEqual(edges(call), plain);
  const concrete = edges(call, receiver);
  assert.strictEqual(edges(call, receiver), concrete);
  assert.notStrictEqual(edges(call, otherReceiver), concrete);
  assert.notStrictEqual(edges(otherCall, receiver), concrete);
  assert.equal(calls.length, 4);
  assert.notStrictEqual(ast.memoizeContextEdges(resolve)(call, receiver), concrete);
});

test('failed context resolution is not cached as a successful answer', () => {
  assert.equal(typeof ast.memoizeContextEdges, 'function');
  let calls = 0;
  const edges = ast.memoizeContextEdges(() => { if (++calls === 1) throw new Error('resolution failed'); return []; });
  const call = {};
  assert.throws(() => edges(call), /resolution failed/);
  assert.deepEqual(edges(call), []);
  assert.equal(calls, 2);
});

test('receiver classification is shared but a newly waiting target is never cached as false', () => {
  const fn = ts.createSourceFile('fixture.mjs', 'function work() {}', ts.ScriptTarget.Latest, true).statements[0];
  const edge = { target: fn, receivers: new Set([fn]), arguments_: [], bindings: [] };
  let classifications = 0, waiting = false;
  const { eventWaits } = ast.createReceiverWaitTools({
    contextEdges: () => [edge], instance: () => { classifications++; return false; },
    waits: () => waiting, terminalWait: () => false,
  });
  const event = {};
  assert.equal(eventWaits(event), false);
  waiting = true;
  assert.equal(eventWaits(event), true);
  assert.equal(classifications, 1);
});

test('analysis results are isolated and in-place source edits invalidate the answer', () => {
  const file = server('createServer(async function handle() { await waitForCommandResult(); });');
  const files = [...seeds, file];
  const first = analyzeFiles(root, files);
  assert.ok(first.sites.some(row => /handle::call:waitForCommandResult$/.test(row.site)));
  const expected = structuredClone(first);
  first.sites.length = 0;
  first.missingSeeds.push('caller mutation');
  assert.deepEqual(analyzeFiles(root, files), expected);
  file.text = file.text.replace('await waitForCommandResult();', '');
  assert.deepEqual(analyzeFiles(root, files).sites, []);
  file.text = file.text.replace('handle() {', 'handle() { await waitForCommandResult();');
  assert.deepEqual(analyzeFiles(root, files), expected);
});

test('a notify-scoped content cache shares isolated process results and misses after source changes', () => {
  const directory = mkdtempSync(join(root, '..', 'shared-cache-'));
  const module = new URL('./handler-native-wait-graph.mjs', import.meta.url).href;
  const invoke = text => {
    const script = `import {analyzeFiles} from ${JSON.stringify(module)}; console.log(JSON.stringify(analyzeFiles(${JSON.stringify(root)}, ${JSON.stringify([...seeds, server(text)])})));`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', script], {
      env: { ...process.env, HANDLER_NATIVE_WAIT_CACHE_DIR: directory }, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };
  try {
    const text = 'createServer(async function handleDisk() { await waitForCommandResult(); });';
    const first = invoke(text);
    assert.ok(first.sites.length);
    const files = readdirSync(directory);
    assert.ok(files.length > 0, 'first process must publish the immutable result');
    const before = files.map(file => [file, statSync(join(directory, file)).mtimeMs, readFileSync(join(directory, file), 'utf8')]);
    assert.deepEqual(invoke(text), first);
    assert.deepEqual(files.map(file => [file, statSync(join(directory, file)).mtimeMs, readFileSync(join(directory, file), 'utf8')]), before, 'cache hit must not rerun and rewrite analysis');
    assert.deepEqual(invoke(text.replace('await waitForCommandResult();', '')), { ...first, sites: [], waiting: first.waiting - 1 });
    for (const file of readdirSync(directory)) writeFileSync(join(directory, file), '{broken');
    assert.deepEqual(invoke(text), first, 'corrupt cache falls back to real analysis');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('disk-only imported dependency changes invalidate a repeated overlay snapshot', () => {
  const temporary = mkdtempSync(join(root, '..', 'cache-fixture-'));
  try {
    const path = 'ops/ro-stack/cache-server.mjs';
    const helperPath = join(temporary, 'ops/ro-stack/cache-helper.mjs');
    mkdirSync(join(temporary, 'ops/ro-stack/persistent-agent'), { recursive: true });
    const files = [...seeds, { path, text: "import { createServer } from 'node:http';\nimport { work } from './cache-helper.mjs';\ncreateServer(async function handle() { await work(); });" }];
    writeFileSync(helperPath, 'export function work() { return 1; }');
    assert.deepEqual(analyzeFiles(temporary, files).sites, []);
    writeFileSync(helperPath, "import { waitForCommandResult } from './persistent-agent/stat-command-queue.mjs';\nexport function work() { return waitForCommandResult(); }");
    const changed = analyzeFiles(temporary, files);
    assert.ok(changed.sites.some(row => /handle::call:work$/.test(row.site)));
    writeFileSync(helperPath, 'export function work() { return 1; }');
    assert.deepEqual(analyzeFiles(temporary, files).sites, []);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});
