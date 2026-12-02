// G8L-211 G4 item 5: the G4 tests bite. Each mutant changes one thing in memory (registerHooks + fs.readFileSync, never on disk), runs the
// suite that must catch it in its own process, and that suite must go red at the named test; the same suite with no mutant is green.
//   M1 attack base 32:      our pack builder reads attack from the old ACT slot (ro-appearance-pack.mjs GROUPS.attack 40 -> 32; U4c moved it to ATTACK1 = action 5).
//   M2 attack = stand:      our pack builder plays the stand group for attack (GROUPS.attack 40 -> 0). Both break OUR output by one cell group, so they bite now that
//                           knownDiffs is empty (the old oracle/tolerance mutants only hid differences and survive once nothing differs).
//   M3 vendor, one char:    vendor/rbl/Renderer/Entity/EntityRender.js `direction < 6` -> `< 5` as the lock reads it.
//   M4 node oracle, one char: the same character in scripts/fixtures/rbl-entity-00018f7 as legacy-oracle.mjs reads it; a Legacy differential
//                           (test-g211-odin-skill-legacy-diff.mjs) fails on the blob check instead of skipping.
// Borrowed from: scripts/test-g211-odin-state-draw-mutations.mjs:284-302 (hookFor), :329-344 (runSuite: own process, own PID killed on timeout).
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const REPO = resolve(import.meta.dirname, '..');
const PAPERDOLL = 'scripts/test-g211-legacy-parity-paperdoll.mjs', LOCK = 'scripts/test-g211-legacy-parity-lock.mjs', DIFF = 'scripts/test-g211-odin-skill-legacy-diff.mjs';
const BEHIND = ['const behind = direction > 1 && direction < 6;', 'const behind = direction > 1 && direction < 5;'];
const MUTANTS = [
  { name: 'M1 pack attack base back to 32', file: 'scripts/lib/ro-appearance-pack.mjs', from: 'sit: 16, attack: 40,', to: 'sit: 16, attack: 32,', suite: PAPERDOLL,
    pattern: 'G4 parity', red: /✖ G4 parity[\s\S]*cells off the record/ },
  { name: 'M2 attack group swapped for stand', file: 'scripts/lib/ro-appearance-pack.mjs', from: 'sit: 16, attack: 40,', to: 'sit: 16, attack: 0,', suite: PAPERDOLL,
    pattern: 'G4 parity', red: /✖ G4 parity[\s\S]*cells off the record/ },
  { name: 'M3 vendor one char', file: 'ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityRender.js', from: BEHIND[0], to: BEHIND[1], suite: LOCK,
    pattern: 'the vendor tree is the locked one', red: /✖ the vendor tree is the locked one[\s\S]*CHANGED Renderer\/Entity\/EntityRender\.js/ },
  { name: 'M4 node oracle one char', file: 'scripts/fixtures/rbl-entity-00018f7/Renderer/Entity/EntityRender.js', from: BEHIND[0], to: BEHIND[1], suite: DIFF,
    red: /Renderer\/Entity\/EntityRender\.js is blob [0-9a-f]{40}, not the 00018f7 blob/ },
];

function hookFor({ file, from, to }) {
  const path = join(REPO, file), target = pathToFileURL(path).href;
  return `import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    import { resolve } from 'node:path';
    const text = value => (typeof value === 'string' ? value : Buffer.from(value).toString('utf8'));
    const swap = value => { const source = text(value), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      console.log('MUTANT_APPLIED');
      return source.replace(from, () => ${JSON.stringify(to)}); };
    const ours = name => name instanceof URL ? name.href === ${JSON.stringify(target)} : typeof name === 'string' && resolve(name).toLowerCase() === ${JSON.stringify(path.toLowerCase())};
    registerHooks({ load(url, context, next) { const result = next(url, context);
      return url === ${JSON.stringify(target)} ? { ...result, source: swap(result.source) } : result; } });
    const read = fs.readFileSync;
    fs.readFileSync = function (name, ...rest) { const value = read.call(this, name, ...rest);
      if (!ours(name)) return value;
      return typeof value === 'string' ? swap(value) : Buffer.from(swap(value), 'utf8'); };
    syncBuiltinESMExports();`;
}

// One suite in its own process; on timeout only that process tree (its own PID) is stopped.
function runSuite(suite, { hook, pattern } = {}) {
  return new Promise(done => {
    const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [...(hook ? ['--import', pathToFileURL(hook).href] : []), '--test', '--test-reporter=spec',
      ...(pattern ? ['--test-name-pattern', pattern] : []), suite], { cwd: REPO, windowsHide: true, env });
    let output = '', timedOut = false;
    const take = chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {}); else child.kill('SIGKILL');
    }, 240000);
    child.on('close', status => { clearTimeout(timer); done({ status, output, timedOut }); });
  });
}

const scratch = mkdtempSync(join(tmpdir(), 'g4-mutants-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

for (const suite of [PAPERDOLL, LOCK, DIFF]) {
  void test(`G4 control: ${suite} is green with no mutant`, { timeout: 300000 }, async () => {
    const run = await runSuite(suite);
    assert.equal(run.timedOut, false);
    assert.equal(run.status, 0, run.output.slice(-3000));
    assert.match(run.output, /ℹ fail 0/);
  });
}

for (const mutant of MUTANTS) {
  void test(`G4 mutant ${mutant.name}: ${mutant.suite} goes red`, { timeout: 300000 }, async () => {
    const hook = join(scratch, `${mutant.name.split(' ')[0]}.mjs`);
    writeFileSync(hook, hookFor(mutant));
    const run = await runSuite(mutant.suite, { hook, pattern: mutant.pattern });
    assert.equal(run.timedOut, false);
    assert.doesNotMatch(run.output, /mutation anchor drift/, 'the anchor is still in the file');
    assert.match(run.output, /MUTANT_APPLIED/);
    assert.notEqual(run.status, 0, `${mutant.name} survived:\n${run.output.slice(-3000)}`);
    assert.match(run.output, mutant.red, run.output.slice(-3000));
  });
}
