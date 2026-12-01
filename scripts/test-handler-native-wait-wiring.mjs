// G8L-211 P-ASYNC-1: both guard layers must be exercised by local and CI entrypoints.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
test('local handler gate and notify regression include both layers with bounded Node heaps', () => {
  const scripts = JSON.parse(read('../package.json')).scripts;
  scripts['test:g211-notify'] = expandNotifyCommand(scripts['test:g211-notify']);
  const dedicated = scripts['test:handler-native-wait'] ?? '';
  assert.match(dedicated, /--max-old-space-size=2048/);
  assert.match(dedicated, /--test-concurrency=1/);
  for (const name of ['test-check-no-handler-native-wait.mjs', 'test-handler-native-wait-review.mjs', 'test-handler-native-wait-runtime.mjs', 'test-handler-native-wait-release.mjs', 'test-handler-native-wait-wiring.mjs']) {
    assert.ok(dedicated.includes(`scripts/${name}`), `dedicated entry includes ${name}`);
    assert.ok(scripts['test:g211-notify'].includes(`scripts/${name}`), `notify entry includes ${name}`);
  }
  assert.match(scripts['test:g211-notify'], /--max-old-space-size=2048 --test --test-concurrency=1/);
});
test('the dedicated handler gate has exactly one package script key before JSON parsing', () => {
  const source = read('../package.json');
  assert.equal([...source.matchAll(/^\s*"test:handler-native-wait"\s*:/gm)].length, 1,
    'JSON.parse silently hides duplicate script keys');
});
test('CI runs the runtime guard as well as the base-pinned static guard', () => {
  const ci = read('../.github/workflows/ci.yml');
  const start = ci.indexOf('- name: Handler Native-wait guard');
  assert.ok(start >= 0);
  const step = ci.slice(start, ci.indexOf('- name:', start + 10));
  assert.match(step, /--base "\$BASE_SHA"/);
  assert.match(step, /node --max-old-space-size=2048 --test --test-timeout=120000 --import \.\/scripts\/lib\/resource-deadline\.mjs --test-concurrency=1 scripts\/test-handler-native-wait-runtime\.mjs scripts\/test-handler-native-wait-release\.mjs/);
});
