import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Each PowerShell mutation is loaded only by a disposable fixture copy.
const output = process.argv[2];
if (!output) throw Error('usage: node scripts/mutate-deploy-211-outfile-guard.mjs <evidence-directory>');
if (os.freemem() < 4 * 1024 ** 3) throw Error('INSUFFICIENT_FREE_MEMORY');
fs.mkdirSync(output, { recursive: true });
const outfile = 'tests/ops/deploy-211-outfile-guard.test.ts';
const minors = 'tests/ops/deploy-211-review-minors.test.ts';
const guard = 'if(Test-DeployPathWithin $ProductionRoot $OutFile -AllowSame)';
const mutants = [{
  name: 'reparse-removed', file: 'paths.ps1',
  from: 'if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "LINK_REFUSED: $cursor"}', to: '',
  test: outfile, filter: 'refuses reparse outside PROD',
}];
for (const file of ['verify.ps1', 'record-version.ps1']) {
  const prefix = file.replace('.ps1', '');
  mutants.push(
    { name: `${prefix}-startswith`, file, from: guard, to: 'if($OutFile.StartsWith($ProductionRoot,[StringComparison]::OrdinalIgnoreCase))', test: outfile, filter: 'allows regular PROD2 sibling / absolute' },
    { name: `${prefix}-raw-outfile`, file, from: '$OutFile=Normalize-DeployPath $OutFile', to: '$OutFile=[IO.Path]::GetFullPath($OutFile)', test: outfile, filter: 'refuses a junction into PROD before writing' },
    { name: `${prefix}-no-containment`, file, from: guard, to: 'if($false)', test: outfile, filter: 'refuses PROD descendant / absolute' },
    { name: `${prefix}-no-equality`, file, from: guard, to: 'if(Test-DeployPathWithin $ProductionRoot $OutFile)', test: outfile, filter: 'refuses PROD equality' },
    { name: `${prefix}-raw-production`, file, from: '$ProductionRoot=Normalize-DeployPath $ProductionRoot', to: '$ProductionRoot=[IO.Path]::GetFullPath($ProductionRoot)', test: outfile, filter: 'refuses reparse outside PROD' },
  );
}
mutants.push(
  { name: 'forbidden-no-local', file: 'deploy-211.ps1', from: '(\\.local|deploy-backups|node_modules)', to: '(deploy-backups|node_modules)', test: minors, filter: 'forbids normalized .local' },
  { name: 'disk-root-length-plus-one', file: 'paths.ps1', from: 'return $Path.Substring($prefix.Length)', to: 'return $Path.Substring($Root.Length+1)', test: minors, filter: 'disk-root planner' },
);
const results = [];
for (const m of mutants) {
  if (os.freemem() < 3 * 1024 ** 3) throw Error('FREE_MEMORY_BELOW_3GB');
  const applied = path.resolve(output, `${m.name}.applied`);
  if (fs.existsSync(applied)) throw Error(`EVIDENCE_ALREADY_EXISTS: ${applied}`);
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024', G211_OUTFILE_MUTATION_APPLIED: applied };
  env[m.test === minors ? 'G211_MINOR_MUTATION' : 'G211_OUTFILE_MUTATION'] = JSON.stringify(m);
  const start = performance.now();
  const r = spawnSync(process.execPath, ['--max-old-space-size=1024', 'node_modules/vitest/vitest.mjs', 'run', m.test, '--maxWorkers=1', '-t', m.filter], { env, encoding: 'utf8', timeout: 60000, windowsHide: true });
  const log = (r.stdout || '') + (r.stderr || '');
  fs.writeFileSync(path.join(output, `${m.name}.log`), log);
  const loaded = fs.existsSync(applied) && fs.readFileSync(applied, 'utf8').includes('applied');
  const killed = !r.error && loaded && r.status === 1 && log.includes('AssertionError') && !/Test timed out|SyntaxError|MUTATION_TARGET_NOT_UNIQUE/.test(log);
  results.push({ name: m.name, loaded, killed, status: r.status, ms: Math.round(performance.now() - start) });
  console.log(`${m.name}: ${killed ? 'KILLED' : 'NOT_KILLED'}`);
}
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ total: results.length, killed: results.filter(r => r.killed).length, results }, null, 2) + '\n');
if (results.some(r => !r.killed)) process.exitCode = 1;
