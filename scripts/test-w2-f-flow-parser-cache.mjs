import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {tokenize} from './check-flow-registry.mjs';
import {parseScript} from './flow-ast.mjs';

function fixture() {
  const source = readFileSync(new URL('./check-flow-registry.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('const PARSED = new Map();');
  const end = source.indexOf('\nexport function scanRepo(', start);
  assert.ok(start >= 0 && end > start, 'exercise the real parser cache, not a substitute');
  const context = vm.createContext({tokenize, parseScript});
  vm.runInContext(source.slice(start, end) + ';globalThis.cache = PARSED; globalThis.parse = parsed;', context);
  return context;
}

test('flow parser cache replaces old versions of the same file instead of retaining every mutation AST', () => {
  const f = fixture();
  for (let version = 0; version < 50; version++) {
    const text = `fetch('/version-${version}');`;
    assert.equal(f.parse('app.js', text).sf().text, tokenize(text).code);
  }
  assert.equal(f.cache.size, 1, 'a mutated file may retain only its current parsed version');
});

test('flow parser cache reuses identical input and never reuses a changed source or another file', () => {
  const f = fixture(), text = "fetch('/asset');";
  const first = f.parse('app.js', text);
  assert.equal(f.parse('app.js', text), first);
  assert.notEqual(f.parse('other.js', text), first);
  const next = f.parse('app.js', "fetch('/new');");
  assert.notEqual(next, first);
  assert.equal(f.parse('app.js', "fetch('/new');"), next);
  assert.equal(f.cache.size, 2);
});

test('flow parser cache never exceeds its existing 4000-file ceiling', () => {
  const f = fixture();
  for (let file = 0; file <= 4000; file++) f.parse(`file-${file}.js`, 'const a = 1;');
  assert.ok(f.cache.size <= 4000, `retained ${f.cache.size} files`);
});
