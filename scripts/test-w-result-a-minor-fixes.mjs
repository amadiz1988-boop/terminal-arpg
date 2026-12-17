// G8L-211 W-RESULT-a review MINORs m1 / m5 / m7 (the m6 case lives in test-w-result-a-k3-reset-text.mjs).
//  m1: farmTargetBlockedMessage never returns a code nobody words (same body as PR #294, so the two merge cleanly).
//  m5: gen-reason-text --check compares the pinned reason-codes.json with Native's file at nativeSha when NATIVE_REPO is set.
//  m7: package.json test:g211-notify runs gen-reason-text --check, check-no-state-polling and check-flow-registry as three separate steps.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import * as gen from './gen-reason-text.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const dash = (name) => read('ops/ro-stack/dashboard/' + name);

test('m1: farmTargetBlockedMessage shows a sentence for a known code and the generic line for a code nobody words', () => {
  const app = playerPageSource();
  const slice = (name) => { const a = app.indexOf(`function ${name}(`); assert.ok(a >= 0, name); return app.slice(a, app.indexOf('\n}', a) + 2); };
  const context = { console, setTimeout, clearTimeout, AbortController };
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  vm.runInNewContext(`const farmTargetRouteBlockerMessages = {...globalThis.ReasonText.scope('farmRoute')};
    ${slice('farmTargetRouteMessage')}\n${slice('farmTargetBlockedMessage')}\nthis.f = farmTargetBlockedMessage;`, context);
  for (const code of ['SOME_NEW_NATIVE_CODE', 'x_y_z', 'ERR_42', '', undefined, null])
    assert.equal(context.f(code), '這次操作沒有完成，請稍後再試', String(code));
  assert.equal(context.f('已經是中文句子'), '已經是中文句子');
  assert.notEqual(context.f('LEVEL_TOO_LOW'), '這次操作沒有完成，請稍後再試');
});

function nativeRepo(content) {
  const dir = mkdtempSync(join(tmpdir(), 'native-pin-'));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  mkdirSync(join(dir, 'tools/pa-command-contract'), { recursive: true });
  writeFileSync(join(dir, 'tools/pa-command-contract/reason-codes.json'), content);
  git('add', '.'); git('commit', '-qm', 'x');
  return { dir, sha: git('rev-parse', 'HEAD') };
}

test('m5: the pin is compared with Native at nativeSha: equal passes, different text is NATIVE_DRIFT, unreachable is reported', () => {
  const pinned = read('docs/g211/native-contract/reason-codes.json');
  const same = nativeRepo(pinned), other = nativeRepo(pinned + ' ');
  try {
    assert.deepEqual(gen.checkNativePin({ nativeRepo: same.dir, nativeSha: same.sha, pinned }), []);
    assert.match(gen.checkNativePin({ nativeRepo: other.dir, nativeSha: other.sha, pinned }).join('\n'), /NATIVE_DRIFT/);
    assert.match(gen.checkNativePin({ nativeRepo: same.dir, nativeSha: '0'.repeat(40), pinned }).join('\n'), /NATIVE_PIN_UNREADABLE/);
    assert.deepEqual(gen.checkNativePin({ nativeRepo: undefined, nativeSha: same.sha, pinned }), [], 'no Native checkout: skipped, as P-GUARD does');
  } finally { rmSync(same.dir, { recursive: true, force: true }); rmSync(other.dir, { recursive: true, force: true }); }
});

test('m5: check() feeds NATIVE_REPO into the pin comparison', () => {
  const pinned = read('docs/g211/native-contract/reason-codes.json');
  const repo = nativeRepo(pinned + ' ');
  try {
    const sha = JSON.parse(read('docs/g211/native-contract/manifest.json')).nativeSha;
    const withEnv = gen.check({ env: { NATIVE_REPO: repo.dir } });
    assert.ok(withEnv.errors.some((e) => /NATIVE_(DRIFT|PIN_UNREADABLE)/.test(e)), `${sha}: ${withEnv.errors.join('|')}`);
    assert.deepEqual(gen.check({ env: {} }).errors, []);
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
});

test('m7: test:g211-notify keeps the three guards as separate && steps', () => {
  const notify = expandNotifyCommand(JSON.parse(read('package.json')).scripts['test:g211-notify']);
  const steps = notify.split(' && ').map((s) => s.trim());
  for (const step of ['node scripts/check-no-state-polling.mjs', 'node scripts/gen-reason-text.mjs --check', 'node scripts/check-flow-registry.mjs'])
    assert.ok(steps.includes(step), `missing step: ${step}`);
  assert.ok(!steps.some((s) => /\.mjs [^-]*\.mjs/.test(s) && !s.startsWith('node --test')), 'a guard step carries a stray second script path');
});
