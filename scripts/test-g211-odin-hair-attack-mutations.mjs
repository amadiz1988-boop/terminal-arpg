// G8L-211 R4: each mutant of the hair-colour / attack-table code must fail an assertion of test-g211-odin-hair-attack.mjs (or the katar suite for the
// sheet mapping). Mutants live in memory (a registerHooks load hook through NODE_OPTIONS, and G211_HAIR_ATTACK_MUTANT for the files the suite reads
// as text); the control runs the same tests unmutated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SUITE = 'scripts/test-g211-odin-hair-attack.mjs';
const MUTANTS = [
  { id: 'resolver.hair.ignoresColor', file: 'ops/ro-stack/dashboard/ro-asset-resolver.js', why: 'look.hairColor picks the palette (EntityView.js:696)', pattern: 'picks the palette n',
    edits: [["hairSheets(manifest, sex, query('hair').spriteId, query('hairColor').spriteId)", "hairSheets(manifest, sex, query('hair').spriteId, 0)"]] },
  { id: 'resolver.hair.colorIsStyle', file: 'ops/ro-stack/dashboard/ro-asset-resolver.js', why: 'the palette is the colour, not the style', pattern: 'picks the palette n',
    edits: [["hairSheets(manifest, sex, query('hair').spriteId, query('hairColor').spriteId)", "hairSheets(manifest, sex, query('hair').spriteId, query('hair').spriteId)"]] },
  { id: 'resolver.hair.colorZero', file: 'ops/ro-stack/dashboard/ro-asset-resolver.js', why: 'colour 0 loads no .pal (EntityView.js:696 pal <= 0)', pattern: 'colour 0 and a colour with no palette',
    edits: [['const baked = color > 0 ?', 'const baked = color >= 0 ?']] },
  { id: 'resolver.hair.mergeAction', file: 'ops/ro-stack/dashboard/ro-asset-resolver.js', why: 'each action takes its own baked sheet', pattern: 'picks the palette n',
    edits: [['baked[action] ? { ...sheet, ...baked[action] } : sheet', 'sheet']] },
  { id: 'resolver.hair.sex', file: 'ops/ro-stack/dashboard/ro-asset-resolver.js', why: 'the palette of the look sex', pattern: 'colour 0 and a colour with no palette',
    edits: [['manifest.hairColor?.[`${sex}-${style}`]?.[color]', "manifest.hairColor?.[`male-${style}`]?.[color]"]] },
  { id: 'profile.assassinRow', file: 'ops/ro-stack/dashboard/combat-act-profile.mjs', why: 'an assassin-line job swings katar / two blades at 3.0 (DBManager.js:1862-1865)', pattern: '4334',
    edits: [['row ? row[2] : assassinRow ?? data.pcAttackMotion.default', 'row ? row[2] : data.pcAttackMotion.default']] },
  { id: 'profile.assassinJobs', file: 'ops/ro-stack/dashboard/combat-act-profile.mjs', why: 'GUILLOTINE_CROSS_2ND is in S_JOBS_ASSASSIN (DBManager.js:1218)', pattern: '4334',
    edits: [['new Set([4334, 4267])', 'new Set([4267])']] },
  { id: 'profile.assassinTypes', file: 'ops/ro-stack/dashboard/combat-act-profile.mjs', why: 'only the katar / two-blade types (DBManager.js:62-70)', pattern: '4334',
    edits: [['?.[0]?.[3]?.includes(type) ? 3 : undefined', '?.[0]?.[3] ? 3 : undefined']] },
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
  if (row) env.G211_HAIR_ATTACK_MUTANT = JSON.stringify({ id: row.id, file: row.file, from: row.edits[0][0], to: row.edits[0][1] });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-name-pattern', pattern, SUITE], { env, windowsHide: true });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => resolve({ code, output }));
  });
}
test('hair colour / attack table mutation table: every anchor once in its file, controls green, every mutant killed by an assertion', { timeout: 900000 }, async () => {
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
