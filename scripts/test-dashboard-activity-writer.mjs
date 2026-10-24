import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Run the real activity entry without booting Dashboard or opening a database.
// TypeScript selects top-level declarations; assertions concern SQL effects only.
const dashboardUrl = new URL('../ops/ro-stack/dashboard.mjs', import.meta.url);
const source = readFileSync(dashboardUrl, 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const names = new Set(['webActivityWriteAt', 'webActivityWriter', 'noteWebActivity']);
const declarations = ast.statements.filter(node =>
  ts.isFunctionDeclaration(node) ? names.has(node.name?.text) :
    ts.isVariableStatement(node) && node.declarationList.declarations.some(row => names.has(row.name.getText(ast))));
const imports = {};
for (const node of ast.statements) {
  if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === './dashboard-write-scheduler.mjs') {
    Object.assign(imports, await import(new URL(node.moduleSpecifier.text, dashboardUrl)));
  }
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const settled = () => new Promise(resolve => setImmediate(resolve));
function harness() {
  const calls = [];
  let now = 100_000;
  const sql = statement => {
    const done = deferred();
    calls.push({ statement, ...done });
    return done.promise;
  };
  const entry = runInNewContext(declarations.map(node => node.getText(ast)).join('\n') +
    '\n({ note: noteWebActivity, size: () => webActivityWriteAt.size })',
  { ...imports, sql, Date: { now: () => now } }, { timeout: 1000 });
  return { ...entry, calls, time: value => { now = value; } };
}
function accountIds(statement) {
  const value = /WHERE account_id(?: IN \(([^)]+)\)|=(\d+));/.exec(statement);
  assert.ok(value, `activity UPDATE predicate: ${statement}`);
  return (value[1] ?? value[2]).split(',').map(Number);
}

test('F024: 1000 activity notes coalesce behind one in-flight UPDATE, each batch <=500', async () => {
  const h = harness();
  for (let id = 1; id <= 1000; id++) h.note(id);
  assert.equal(h.calls.length, 1, 'only the first account may write before completion');
  assert.deepEqual(accountIds(h.calls[0].statement), [1]);
  h.calls[0].resolve();
  await settled();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(accountIds(h.calls[1].statement), Array.from({ length: 500 }, (_, i) => i + 2));
  h.calls[1].resolve();
  await settled();
  assert.equal(h.calls.length, 3);
  assert.deepEqual(accountIds(h.calls[2].statement), Array.from({ length: 499 }, (_, i) => i + 502));
  h.calls[2].resolve();
  await settled();
  console.log('ACTIVITY burst accounts=1000 statements=3 (same synchronous burst only), lost=0');
});
