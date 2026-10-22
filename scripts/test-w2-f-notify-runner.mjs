import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stages, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

test('notify migration preserves all nine original stages, exact arguments, order and 210 file arguments', () => {
  assert.equal(stages.length, 9);
  assert.equal(stages.flat().filter(arg => arg.endsWith('.mjs')).length, 210);
  assert.equal(createHash('sha256').update(JSON.stringify(stages)).digest('hex'),
    '5b53822c587c4aafeef4a4255500c1c7080519076a3cc8be6d221c28bce3f64e');
  const command = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts['test:g211-notify'];
  assert.ok(command.length < 8191);
  assert.match(command, /^node scripts\/run-notify-suite\.mjs/);
});

test('CI wiring fixture expands only the connected real runner, preserving all arguments and outer steps', () => {
  const expanded = stages.map(args => args.join(' ')).join(' && ');
  assert.equal(expandNotifyCommand('node scripts/run-notify-suite.mjs'), expanded);
  assert.equal(expandNotifyCommand('npm run before && node scripts/run-notify-suite.mjs && node after.mjs'),
    `npm run before && ${expanded} && node after.mjs`);
  for (const disconnected of ['node other.mjs', 'node scripts/run-notify-suite.mjs.bak', 'node scripts/run-notify-suite.mjs --disabled'])
    assert.equal(expandNotifyCommand(disconnected), disconnected, 'do not invent coverage when the runner is disconnected');
});

test('notify runner propagates child failure and does not continue later stages', () => {
  assert.equal(runNotifySuite([['node', '-e', 'process.exit(23)'], ['node', '-e', 'process.exit(24)']]), 23);
  assert.equal(runNotifySuite([['node', '-e', 'process.exit(0)']]), 0);
});

test('notify runner runs every exit-0 stage in order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-runner-'));
  const file = join(dir, 'marks.txt');
  const mark = label => ['node', '-e', `require('fs').appendFileSync(process.argv[1], process.argv[2])`, file, label];
  try {
    assert.equal(runNotifySuite([mark('A\n'), mark('B\n'), mark('C\n')]), 0);
    assert.equal(readFileSync(file, 'utf8'), 'A\nB\nC\n');
  } finally {rmSync(dir, {recursive: true, force: true});}
});
