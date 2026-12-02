// G8L-211 odin-tiles-weapon: each mutant of the hero's weapon must fail an assertion of test-g211-odin-hero-katar.mjs. Mutants live in memory
// (a registerHooks load hook, passed on to the build script's own node through NODE_OPTIONS); the control runs the same tests unmutated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SUITE = 'scripts/test-g211-odin-hero-katar.mjs';
const MUTANTS = [
  { id: 'eye.weapon.last', file: 'ops/ro-stack/dashboard/odin-eye.js', why: 'weapon in front after hair and headgear (EntityRender.js:457)', pattern: 'draws the weapon in front last',
    edits: [["'body', 'hair', 'headLow', 'headMid', 'headTop', 'weapon', 'weaponTrail']", "'body', 'weapon', 'hair', 'headLow', 'headMid', 'headTop', 'weaponTrail']"]] },
  { id: 'build.weapon.anchors', file: 'scripts/build-ro-character-showcase.mjs', why: 'a main layer has no anchor', pattern: 'built katar sheet',
    edits: [['sheets[actionName] = { ...sheet, anchors: sheet.anchors.map((frames) => frames.map(() => null)) };', 'sheets[actionName] = sheet;']] },
  { id: 'build.weapon.body', file: 'scripts/build-ro-character-showcase.mjs', why: 'only a job key with a body', pattern: 'built katar sheet',
    edits: [['for (const key of keys[sex]) if (current.body[`${key}-${sex}`]) {', 'for (const key of keys[sex]) {']] },
  // R2 (12/01): the hero's ACT groups, its katar's ATTACK3 and trail, and the swing it is armed with.
  { id: 'combat.showcase.attack3', file: 'ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs', why: 'ATTACK3 is group 88 (EntityAction.js:94-97)', pattern: 'READYFIGHT group 32',
    edits: [["action===ACTION.ATTACK3?'attack3':", '']] },
  { id: 'combat.showcase.readyfight', file: 'ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs', why: 'READYFIGHT is group 32 (Entity.js:868-883)', pattern: 'READYFIGHT group 32',
    edits: [["action===ACTION.ATTACK1 || action===ACTION.READYFIGHT?'attack'", "action===ACTION.ATTACK1?'attack'"]] },
  // R4: ATTACK2 (action 10, every non-katar swing) is group 80, not READYFIGHT's 32.
  { id: 'combat.showcase.attack2', file: 'ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs', why: 'ATTACK2 is group 80 (EntityAction.js:94-97, WeaponAction.js value 1)', pattern: 'READYFIGHT group 32',
    edits: [["action===ACTION.ATTACK2?'bowAttack':", '']] },
  { id: 'a0.lookSwing', file: 'ops/ro-stack/dashboard/archive/self-written/odin-a0-combat.mjs', why: 'a look A0 does not draw is armed too (EntityView weapon setter)', pattern: 'A0 does not draw',
    edits: [['const swing=ready?swingOf(ready):lookSwing();', 'const swing=ready?swingOf(ready):null;']] },
  { id: 'profile.assassinDual', file: 'ops/ro-stack/dashboard/combat-act-profile.mjs', why: "an assassin's katar is 3.0 dual or not (DBManager.js:1862-1865)", pattern: 'A0 does not draw',
    edits: [['rowOf(dual ? 1 : 0) ?? (dual && rowOf(0)?.[2] === 3 ? rowOf(0) : undefined)', 'rowOf(dual ? 1 : 0)']] },
  { id: 'eye.trail', file: 'ops/ro-stack/dashboard/odin-eye.js', why: 'the trail is drawn, after the katar (EntityRender.js:457-463)', pattern: 'draws the trail after',
    edits: [["'headTop', 'weapon', 'weaponTrail']", "'headTop', 'weapon', 'weapon']"]] },
  { id: 'eye.cellWidth', file: 'ops/ro-stack/dashboard/odin-eye.js', why: 'a wider sheet is cut at its own cell', pattern: 'draws the trail after',
    edits: [['lw = Number(asset?.frameWidth) || fw', 'lw = fw']] },
  { id: 'eye.originX', file: 'ops/ro-stack/dashboard/odin-eye.js', why: 'a wider sheet keeps the body origin', pattern: 'draws the trail after',
    edits: [['lox = Number(asset?.originX) || ox', 'lox = ox']] },
  { id: 'resolver.trail', file: 'ops/ro-stack/dashboard/ro-asset-resolver.js', why: "the trail is the look weapon view's (DBManager.js:2542-2560)", pattern: "katar's trail from look.weapon",
    edits: [["weaponTrail: manifest.equipment?.weaponTrailByView?.[query('weapon').spriteId]?.[bodyKey] ?? null,", 'weaponTrail: null,']] },
  { id: 'app.attack3.swing', file: 'ops/ro-stack/dashboard/app.js', why: 'attack3 only when body and hands have it', pattern: 'attack3 is shown only',
    edits: [["['body', 'weapon', 'shield'].every((name) => !layers[name] || layers[name].attack3)", 'true']] },
  { id: 'app.attack3.head', file: 'ops/ro-stack/dashboard/app.js', why: 'a head layer without attack3 rides attack', pattern: 'attack3 is shown only',
    edits: [["action === 'attack3' && !(swing && layer?.attack3) ? 'attack' : action", "action === 'attack3' && !swing ? 'attack' : action"]] },
  { id: 'build.attack3.group', file: 'scripts/build-ro-character-showcase.mjs', why: 'attack3 is ACT group 88', pattern: 'built katar sheet',
    edits: [['  attack3: 88,', '  attack3: 32,']] },
  { id: 'build.fit', file: 'scripts/build-ro-character-showcase.mjs', why: 'a blade past the cell keeps its tip', pattern: 'built katar sheet',
    edits: [['const cellWidth = Math.max(frameWidth, 2 * Math.ceil(half + 1));', 'const cellWidth = frameWidth;']] },
  { id: 'build.trail.empty', file: 'scripts/build-ro-character-showcase.mjs', why: 'the trail only where its ACT draws', pattern: 'built katar sheet',
    edits: [["if (part === 'trail' && (await sharp(bytes).stats()).channels[3].max === 0) { rmSync(join(outputRoot, 'equipment', file)); continue; }", '']] },
];
const hook = ({ id, file, edits: [[from, to]] }) => `import {registerHooks} from 'node:module';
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
  if (row) env.G211_HERO_KATAR_MUTANT = JSON.stringify({ id: row.id, file: row.file, from: row.edits[0][0], to: row.edits[0][1] }); // the suite's read() of a text file
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-name-pattern', pattern, SUITE], { env, windowsHide: true });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => resolve({ code, output }));
  });
}
test('hero weapon mutation table: every anchor once in its file, controls green, every mutant killed by an assertion', { timeout: 600000 }, async () => {
  for (const { id, file, edits: [[from, to]] } of MUTANTS) {
    assert.notEqual(from, to, id);
    assert.equal(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n').split(from).length, 2, `anchor ${id}`);
  }
  for (const pattern of new Set(MUTANTS.map((row) => row.pattern))) {
    const control = await run(null, pattern);
    assert.ok(control.code === 0 && /\n. pass [1-9]/.test(control.output), `control ${pattern}: ${control.output.slice(-1500)}`);
  }
  const verdicts = [];
  for (const row of MUTANTS) {
    const { code, output } = await run(row, row.pattern);
    const verdict = code === 0 ? 'SURVIVED' : /MUTANT_ANCHOR|SyntaxError|ReferenceError/.test(output) ? 'INVALID' : /ERR_ASSERTION|AssertionError/.test(output) ? 'KILLED' : 'INVALID';
    console.log(`${verdict} ${row.id} [${row.why}]`);
    verdicts.push(`${row.id}:${verdict}`);
  }
  assert.deepEqual(verdicts.filter((verdict) => !verdict.endsWith(':KILLED')), []);
});
