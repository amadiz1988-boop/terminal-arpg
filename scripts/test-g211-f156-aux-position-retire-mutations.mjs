// In-memory mutations (module.registerHooks, no mutant file on disk) that put the retired aux `position` path back: each must turn
// scripts/test-g211-f156-aux-position-retire.mjs red. (The state-sse.mjs list entry has no mutant: the relay already drops the frame and a
// direct publish of an unknown type is written the same way with or without the entry, so that removal is behaviour-neutral cleanup.)
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const MUTANTS = [
  ['relay forwards position again', 'pa-notify-relay.mjs', [["['social', 'voice',", "['position', 'social', 'voice',"]]],
  ['browser client applies position again', 'state-delta.js', [["        if (type !== 'delta') return 'ignored';\n        if (epoch === null) return 'wait';", "        if (type === 'position') return 'position';\n        if (type !== 'delta') return 'ignored';\n        if (epoch === null) return 'wait';"]]],
  ['service page listens to position again', 'service-push.mjs', [["'resync', 'combat'", "'resync', 'position', 'combat'"]]],
  ['read model overlays position again', 'dashboard-push-read-model.mjs', [
    ["    if (previous || event.type === 'full') cold.set(id, entry);", "    if (event.type === 'position') entry.position = {map: event.map, playerX: event.x, playerY: event.y, updatedAt: event.sentAt};\n    if (previous || event.type === 'full') cold.set(id, entry);"],
    ["    const supply = extra(id)?.supply;", "    const position = extra(id)?.position;\n    if (position) Object.assign(result, position);\n    const supply = extra(id)?.supply;"]]],
];
const hook = (file, pairs) => `import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/${file}')) return result;
  let source = String(result.source).split(String.fromCharCode(13)).join('');
  for (const [from, to] of ${JSON.stringify(pairs)}) {
    if (source.split(from).length !== 2) throw new Error('mutation anchor not unique: ' + from.slice(0, 40));
    source = source.replace(from, () => to);
  }
  return { ...result, source };
} });`;
const target = new URL('./test-g211-f156-aux-position-retire.mjs', import.meta.url);
const path = target.pathname.replace(/^\/([A-Za-z]:)/, '$1');

for (const [name, file, pairs] of MUTANTS) {
  test(`mutant killed: ${name}`, () => {
    const preload = 'data:text/javascript;base64,' + Buffer.from(hook(file, pairs)).toString('base64');
    const run = spawnSync(process.execPath, ['--import', preload, path], {encoding: 'utf8', timeout: 60_000});
    assert.ifError(run.error);
    const text = run.stdout + run.stderr;
    assert.doesNotMatch(text, /mutation anchor not unique|SyntaxError/, 'broken instrumentation is not a kill: ' + text.slice(0, 600));
    assert.notEqual(run.status, 0, `mutant survived: ${name}`);
  });
}
test('the unmutated suite is green (the kills above are not instrumentation noise)', () => {
  const run = spawnSync(process.execPath, [path], {encoding: 'utf8', timeout: 60_000});
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
