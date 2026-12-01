// G8L-211 odin-tiles-weapon: each mutant of the hero's weapon must fail an assertion of test-g211-odin-hero-katar.mjs. Mutants live in memory
// (a registerHooks load hook, passed on to the build script's own node through NODE_OPTIONS); the control runs the same tests unmutated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SUITE = 'scripts/test-g211-odin-hero-katar.mjs';
const MUTANTS = [
  ['eye.weapon.last', 'ops/ro-stack/dashboard/odin-eye.js', 'weapon in front after hair and headgear (EntityRender.js:457)', 'draws the weapon in front last',
    "'body', 'hair', 'headLow', 'headMid', 'headTop', 'weapon']", "'body', 'weapon', 'hair', 'headLow', 'headMid', 'headTop']"],
  ['build.weapon.anchors', 'scripts/build-ro-character-showcase.mjs', 'a main layer has no anchor', 'built katar sheet',
    'sheets[actionName] = { ...sheet, anchors: sheet.anchors.map((frames) => frames.map(() => null)) };', 'sheets[actionName] = sheet;'],
  ['build.weapon.body', 'scripts/build-ro-character-showcase.mjs', 'only a job key with a body', 'built katar sheet',
    'for (const key of keys[sex]) if (current.body[`${key}-${sex}`]) fresh', 'for (const key of keys[sex]) fresh'],
];
const hook = ([id, file, , , from, to]) => `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/${file}')) return result;
  const source = String(result.source).replaceAll('\\r\\n', '\\n'), from = ${JSON.stringify(from)};
  if (source.split(from).length !== 2) throw Error('MUTANT_ANCHOR ${id}');
  return {...result, source: source.replace(from, () => ${JSON.stringify(to)})};
}});`;
function run(row, pattern) {
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT;
  if (row) env.NODE_OPTIONS += ` --import=data:text/javascript;base64,${Buffer.from(hook(row)).toString('base64')}`;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-name-pattern', pattern, SUITE], { env, windowsHide: true });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => resolve({ code, output }));
  });
}
test('hero weapon mutation table: every anchor once in its file, controls green, every mutant killed by an assertion', { timeout: 600000 }, async () => {
  for (const [id, file, , , from, to] of MUTANTS) {
    assert.notEqual(from, to, id);
    assert.equal(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n').split(from).length, 2, `anchor ${id}`);
  }
  for (const pattern of new Set(MUTANTS.map((row) => row[3]))) {
    const control = await run(null, pattern);
    assert.ok(control.code === 0 && /\n. pass [1-9]/.test(control.output), `control ${pattern}: ${control.output.slice(-1500)}`);
  }
  const verdicts = [];
  for (const row of MUTANTS) {
    const { code, output } = await run(row, row[3]);
    const verdict = code === 0 ? 'SURVIVED' : /MUTANT_ANCHOR|SyntaxError|ReferenceError/.test(output) ? 'INVALID' : /ERR_ASSERTION|AssertionError/.test(output) ? 'KILLED' : 'INVALID';
    console.log(`${verdict} ${row[0]} [${row[2]}]`);
    verdicts.push(`${row[0]}:${verdict}`);
  }
  assert.deepEqual(verdicts.filter((verdict) => !verdict.endsWith(':KILLED')), []);
});
