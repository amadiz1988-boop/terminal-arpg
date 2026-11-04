// Public CLI regression: a newly tracked hand load must make --check fail without rewriting the scratch repo.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const generator = fileURLToPath(new URL('./lsc/migrate-dashboard-loaders.mjs', import.meta.url));

for (const edited of [false, true]) test(`LSC --check refuses a new ${edited ? 'manual' : 'convertible'} hand load`, {timeout: 60000}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-check-'));
  const file = 'scripts/new-core-consumer.mjs';
  const allow = 'scripts/lsc/dashboard-core-load-allowlist.json', baseline = 'scripts/lsc/dashboard-core-load-baseline.json';
  const put = (rel, text) => {mkdirSync(dirname(join(dir, rel)), {recursive: true}); writeFileSync(join(dir, rel), text);};
  const run = flag => {
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', generator, flag, '--root', dir],
      {encoding: 'utf8', timeout: 30000, windowsHide: true});
    if (child.stderr) process.stderr.write(child.stderr);
    return child;
  };
  try {
    execFileSync('git', ['-C', dir, 'init', '-q']);
    put(allow, JSON.stringify({files: []}));
    put(baseline, JSON.stringify({maxFiles: 0}));
    const initial = run('--write');
    assert.equal(initial.status, 0, initial.stdout + initial.stderr);
    const clean = run('--check');
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    const corePath = '../ops/ro-stack/dashboard/state-delta.js';
    const coreUrl = `new URL(${JSON.stringify(corePath)}, import.meta.url)`;
    const input = [
      "import vm from 'node:vm';",
      "import {readFileSync} from 'node:fs';",
      `vm.runInContext(readFileSync(${coreUrl}, 'utf8')${edited ? ".replace('old', 'new')" : ''}, vm.createContext({}));`,
    ].join('\n') + '\n';
    put(file, input);
    execFileSync('git', ['-C', dir, 'add', '--', file]);
    const before = [allow, baseline, file].map(rel => readFileSync(join(dir, rel), 'utf8'));
    const dirty = run('--check');
    assert.equal(dirty.error, undefined);
    assert.equal(dirty.status, 1, `new hand load must fail --check\n${dirty.stdout}${dirty.stderr}`);
    assert.match(dirty.stderr, edited ? /RATCHET: new hand-written core load: scripts\/new-core-consumer\.mjs/ : /NOT IDEMPOTENT: scripts\/new-core-consumer\.mjs/);
    assert.deepEqual([allow, baseline, file].map(rel => readFileSync(join(dir, rel), 'utf8')), before, '--check is read-only');
    console.log(`CHECK_REJECTED ${edited ? 'manual' : 'convertible'} exit=${dirty.status}`);
  } finally {rmSync(dir, {recursive: true, force: true});}
});
