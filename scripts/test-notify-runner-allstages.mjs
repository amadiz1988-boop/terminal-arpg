// G8L-211: the notify runner runs every stage, then summarises failures (a red stage must not hide later stages).
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const runner = new URL('./run-notify-suite.mjs', import.meta.url).href;

function run(commands) {
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {runNotifySuite} from ${JSON.stringify(runner)};
    process.exitCode = runNotifySuite(${JSON.stringify(commands)});
  `], {env, encoding: 'utf8', timeout: 30000, windowsHide: true});
  assert.equal(child.error, undefined, child.stderr);
  const out = child.stdout.split(/\r?\n/);
  const summary = out.findIndex(line => line.startsWith('NOTIFY-SUMMARY '));
  const stages = out.slice(0, summary < 0 ? out.length : summary).filter(line => line.startsWith('NOTIFY-STAGE '));
  return {status: child.status, out, text: child.stdout, stages};
}

const exit = code => ['node', '-e', `process.exit(${code})`];
const echo = word => ['node', '-e', `console.log(${JSON.stringify(word)})`];

test('stages after a red stage still run, exit is the first failing rc', {timeout: 60000}, () => {
  const r = run([echo('ran-A'), exit(3), echo('ran-C'), exit(5), echo('ran-E')]);
  assert.equal(r.status, 3);
  for (const word of ['ran-A', 'ran-C', 'ran-E']) assert.ok(r.out.includes(word), r.text);
  assert.equal(r.stages.length, 5, r.text);
});

test('each stage prints NOTIFY-STAGE <PASS|FAIL> <rc> <label>', {timeout: 60000}, () => {
  const r = run([echo('x'), exit(3), exit(5)]);
  assert.match(r.stages[0], /^NOTIFY-STAGE PASS 0 node /);
  assert.match(r.stages[1], /^NOTIFY-STAGE FAIL 3 node /);
  assert.match(r.stages[2], /^NOTIFY-STAGE FAIL 5 node /);
});

test('NOTIFY-SUMMARY counts failures and failed stages are listed after it', {timeout: 60000}, () => {
  const r = run([exit(3), echo('ok'), exit(5)]);
  const at = r.out.indexOf('NOTIFY-SUMMARY failed=2 stages=3');
  assert.ok(at >= 0, r.text);
  assert.deepEqual(r.out.slice(at + 1, at + 3), [r.stages[0], r.stages[2]]);
  assert.match(r.out[at + 1], /^NOTIFY-STAGE FAIL 3 /);
  assert.match(r.out[at + 2], /^NOTIFY-STAGE FAIL 5 /);
});

test('all-green run exits 0 with failed=0', {timeout: 60000}, () => {
  const r = run([echo('a'), exit(0)]);
  assert.equal(r.status, 0);
  assert.ok(r.out.includes('NOTIFY-SUMMARY failed=0 stages=2'), r.text);
  assert.ok(r.stages.every(line => line.startsWith('NOTIFY-STAGE PASS 0 ')), r.text);
});
