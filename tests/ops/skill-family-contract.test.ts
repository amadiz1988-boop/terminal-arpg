import {expect, it} from 'vitest';
import assert from 'node:assert/strict';
import {readFileSync, existsSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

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

it('preview missing skill module is killed by the real standalone resolver assertion', () => {
  const preview = new URL('poc/gacha-v1/preview-server.mjs', dashboard);
  const source = readFileSync(preview, 'utf8'), from = "'/skill-family.js', ";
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
  expect(String(failure)).toContain('/skill-family.js must map to its real imported module');
  expect(String(failure)).not.toMatch(/TypeError|ReferenceError|SyntaxError|MUTATION_ANCHOR|ERR_TEST_TIMEOUT/);
}, 10000);
