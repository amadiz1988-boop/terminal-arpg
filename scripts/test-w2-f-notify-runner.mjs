import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stages, runNotifySuite} from './run-notify-suite.mjs';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/notify-suite-migration-baseline.json', import.meta.url)));

test('notify migration preserves all nine original stages, exact arguments, order and 210 file arguments', () => {
  assert.equal(baseline.length, 9);
  assert.equal(baseline.flat().filter(arg => arg.endsWith('.mjs')).length, 210);
  assert.equal(createHash('sha256').update(JSON.stringify(baseline)).digest('hex'),
    '5b53822c587c4aafeef4a4255500c1c7080519076a3cc8be6d221c28bce3f64e');
  const command = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).scripts['test:g211-notify'];
  assert.ok(command.length < 8191);
  assert.match(command, /^node scripts\/run-notify-suite\.mjs/);
});

test('scheduled notify retains every frozen file and names every added file exactly once', () => {
  const files = stages.flat().filter(arg => arg.endsWith('.mjs'));
  const frozen = new Set(baseline.flat().filter(arg => arg.endsWith('.mjs')));
  assert.equal(files.length, new Set(files).size, 'no repeated files across stages');
  for (const file of frozen) assert.ok(files.includes(file), `missing frozen file: ${file}`);
  assert.deepEqual(files.filter(file => !frozen.has(file)), [
    'scripts/test-dashboard-activity-writer.mjs',
    'scripts/test-pa-readers.mjs',
    'scripts/test-pa-readers-integration.mjs',
    'scripts/test-pa-reader-origins.mjs',
    'scripts/test-g211-gone-preserves-behavior.mjs',
    'scripts/test-g211-cold-gone.mjs',
    'scripts/test-w2-f-reload-bootstrap.mjs',
    'scripts/test-w2-f-arrival-status.mjs',
    'scripts/test-dashboard-asset-versions.mjs',
    'scripts/test-dashboard-asset-build.mjs',
    'scripts/test-dashboard-module-versions.mjs',
    'scripts/test-dashboard-module-csp.mjs',
    'scripts/test-web-readonly-performance.mjs',
    'scripts/test-g211-g6-terminal-guard.mjs',
    'scripts/test-w2-f-admin-result-identity.mjs',
    'scripts/test-w2-f-social-lifecycle.mjs',
    'scripts/test-w2-f-notify-runner.mjs',
    'scripts/test-g211-standby-reason-text.mjs',
    'scripts/test-w-hunt-a-capability-cache.mjs',
    'scripts/test-w-hunt-a-admission.mjs',
    'scripts/test-w-hunt-a-receipt.mjs',
    'scripts/test-w-hunt-a-closure.mjs',
    'scripts/test-w-hunt-a-film.mjs',
    'scripts/test-w-hunt-a-mutation-reporter.mjs',
    'scripts/test-w2-f-fix32-recovery-events.mjs',
    'scripts/test-w2-f-fix32-overlap-cap.mjs',
    'scripts/test-ci-notify-scheduling.mjs',
    'scripts/test-g211-game-cli.mjs',
    'scripts/test-g211-game-cli-mutations.mjs',
    'scripts/test-character-backup.mjs',
    'scripts/test-character-backup-adapter.mjs',
    'scripts/test-character-backup-cli.mjs',
    'scripts/test-character-backup-mutations.mjs',
    'scripts/test-character-backup-audit7172.mjs',
    'scripts/test-character-backup-audit7172-mutations.mjs',
    'scripts/test-local-admin-player-session.mjs',
    'scripts/test-admin-game-cli.mjs',
    'scripts/test-admin-game-cli-mutations.mjs',
    'scripts/test-g211-cli-shutdown.mjs',
    'scripts/test-service-entry-snapshot-race.mjs',
    'scripts/test-g211-i22-level-maxed.mjs',
    'scripts/test-g211-f052-refusal.mjs',
    'scripts/test-g211-f052-browser.mjs',
    'scripts/test-g211-f052-mutations.mjs',
    'scripts/test-g211-f098-retirement.mjs',
    'scripts/test-g211-f091-f097-retirement.mjs',
    'scripts/test-f018-presence.mjs',
    'scripts/test-f018-presence-mutations.mjs',
    'scripts/test-g211-hub-loss-no-vouch.mjs',
    'scripts/test-g211-hub-loss-no-vouch-mutations.mjs',
    'scripts/test-g211-f028-wc-combat-page.mjs',
    'scripts/test-auto-farm-browser-state-reconciliation.mjs',
    'scripts/test-service-media-cache-mutations.mjs',
    'scripts/test-south-gate-spawn-source.mjs',
    'scripts/test-world-tree-merchant-chain.mjs',
    'scripts/test-world-tree-teleport-intent.mjs',
    'scripts/test-world-tree-hub-navigation.mjs',
    'scripts/test-w-result-a-abandon-reconnect.mjs',
    'scripts/test-dashboard-static-files.mjs',
    'scripts/test-dashboard-served-channels.mjs',
    'scripts/test-account-admission.mjs',
    'scripts/test-attack-sfx.mjs',
    'scripts/test-auction-command-wake.mjs',
    'scripts/test-auction-entry-phase.mjs',
    'scripts/test-auction-read-model-flags.mjs',
    'scripts/test-auto-farm-monitor-settings-ia.mjs',
    'scripts/test-card-synthesis-reveal.mjs',
    'scripts/test-character-create-contract.mjs',
    'scripts/test-check-debug-tool-evidence.mjs',
    'scripts/test-check-structure-budget.mjs',
    'scripts/test-ci-change-classifier.mjs',
    'scripts/test-command-bridge-readiness.mjs',
    'scripts/test-cr-supply-config-test.mjs',
    'scripts/test-dashboard-db-callers.mjs',
    'scripts/test-dashboard-db-pool.mjs',
    'scripts/test-demo-watchdog.mjs',
    'scripts/test-developer-console-routing.mjs',
    'scripts/test-discord-identity-store.mjs',
    'scripts/test-discord-oauth-account-linking.mjs',
    'scripts/test-economy-test-player.mjs',
    'scripts/test-expanded-first-job.mjs',
    'scripts/test-farm-execution-profile.mjs',
    'scripts/test-farm-map-supply-preflight.mjs',
    'scripts/test-farm-start-idle-contract.mjs',
    'scripts/test-farm-supply-preflight-settle.mjs',
    'scripts/test-first-load.mjs',
    'scripts/test-g211-c8-heartbeat.mjs',
    'scripts/test-g211-orphan-voice-scope.mjs',
    'scripts/test-g211-rca-i14.mjs',
    'scripts/test-g219-log-chinese.mjs',
    'scripts/test-g211-f028-log-follow.mjs',
    'scripts/test-g232-test-characters.mjs',
    'scripts/test-g285-combat-frame.mjs',
    'scripts/test-g95-acceptance-harness.mjs',
    'scripts/test-g95-functional-acceptance.mjs',
    'scripts/test-game-glass-contract.mjs',
    'scripts/test-google-oauth-account.mjs',
    'scripts/test-handler-native-wait-cache.mjs',
    'scripts/test-heimdall-media.mjs',
    'scripts/test-http-error-status.mjs',
    'scripts/test-hunt-r2-native-observer.mjs',
    'scripts/test-hunt-settings-model.mjs',
    'scripts/test-j3-voice-lifecycle.mjs',
    'scripts/test-job-change-service.mjs',
    'scripts/test-kafra-resize.mjs',
    'scripts/test-kafra-web.mjs',
    'scripts/test-legacy-item-rule-migration.mjs',
    'scripts/test-login-register-backend.mjs',
    'scripts/test-login-register.mjs',
    'scripts/test-m1-acceptance-fixture-transport.mjs',
    'scripts/test-m1-attack-skill-profile.mjs',
    'scripts/test-m1-hp-potion-profile.mjs',
    'scripts/test-m1-nonconsumable-canonical.mjs',
    'scripts/test-m1-self-recovery-skill-profile.mjs',
    'scripts/test-m1-test-player-level-fixture.mjs',
    'scripts/test-m1-v15-combat-fixture.mjs',
    'scripts/test-m1-world-travel-canonical.mjs',
    'scripts/test-materialize-post-debt-eol.mjs',
    'scripts/test-merchant-category-projection.mjs',
    'scripts/test-merchant-web.mjs',
    'scripts/test-native-supply-config-execution.mjs',
    'scripts/test-native-supply-policy.mjs',
    'scripts/test-novice-onboarding-integration.mjs',
    'scripts/test-novice-onboarding-spawn-coverage.mjs',
    'scripts/test-onboard-autoenter.mjs',
    'scripts/test-openkore-config-schema.mjs',
    'scripts/test-ops-agent-contract.mjs',
    'scripts/test-persistent-life-diary-surface-removed.mjs',
    'scripts/test-player-action-trace-foundation.mjs',
    'scripts/test-player-combat-log-signal-filter.mjs',
    'scripts/test-player-gameplay-log.mjs',
    'scripts/test-player-scenario-runner.mjs',
    'scripts/test-production-item-drop-files.mjs',
    'scripts/test-prt-fild08-supply-route.mjs',
    'scripts/test-rainbow-item-search.mjs',
    'scripts/test-rainbow-world-map.mjs',
    'scripts/test-refine-risk-web.mjs',
    'scripts/test-refine-web.mjs',
    'scripts/test-ro-yaml-records.mjs',
    'scripts/test-server-ops-admin-control.mjs',
    'scripts/test-service-entry-context.mjs',
    'scripts/test-service-entry-messages.mjs',
    'scripts/test-service-entry-web.mjs',
    'scripts/test-session-entry-lean.mjs',
    'scripts/test-start-points-backfill.mjs',
    'scripts/test-storage-budget-guard.mjs',
    'scripts/test-supply-service-route-controller.mjs',
    'scripts/test-supply-weight-alloc.mjs',
    'scripts/test-support-session.mjs',
    'scripts/test-system-message-contract.mjs',
    'scripts/test-teleport-reason-messages.mjs',
    'scripts/test-test-fixture-command.mjs',
    'scripts/test-ui-theme-private-asset-release.mjs',
    'scripts/test-service-media-cache.mjs',
    'scripts/test-ui-theme.mjs',
    'scripts/test-voice-message-contract.mjs',
    'scripts/test-web-auth-session.mjs',
    'scripts/test-web-auth-throttle.mjs',
    'scripts/test-web-candidate-completeness.mjs',
    'scripts/test-web-runtime-asset-materialization.mjs',
    'scripts/test-world-map-script-evidence.mjs',
    'scripts/test-world-map-teleport-presentation.mjs',
    'scripts/test-world-map-teleport.mjs',
    'scripts/test-world-tree-minimap.mjs',
    'scripts/test-world-tree-return-single-module.mjs',
    'scripts/test-world-tree-service-gen.mjs',
    'scripts/run-orphan-mutations.mjs',
    'scripts/test-card-synthesis-free-mutations.mjs',
    'scripts/test-card-synthesis-refresh-mutations.mjs',
    'scripts/test-command-seq-response-mutations.mjs',
    'scripts/test-g211-fix6-standalone-mutations.mjs',
    'scripts/test-g211-orphan-gates.mjs',
    'scripts/test-g211-test-dispositions.mjs',
    'scripts/test-g211-wgate-g1a.mjs',
    'scripts/test-world-tree-entry.mjs',
    'scripts/test-merchant-category-integration.mjs',
    'scripts/test-g211-w2b-mutations.mjs',
    'scripts/test-world-tree-hub-destination.mjs',
    'scripts/test-world-tree-entry-points.mjs',
    'scripts/test-w-result-a-mutations.mjs',
    'scripts/test-w-result-a-closed-through-mutations.mjs',
  ]);
  const serial = stages.filter(args => args.includes('--test-concurrency=1'));
  const parallel = stages.filter(args => args.includes('--test-concurrency=2'));
  assert.equal(serial.length, 1);
  assert.equal(parallel.length, 1);
  assert.deepEqual(serial[0].slice(4), [
    'scripts/test-check-no-handler-native-wait.mjs',
    'scripts/test-check-no-handler-native-wait-dated.mjs',
    'scripts/test-handler-native-wait-review.mjs',
    'scripts/test-handler-native-wait-runtime.mjs',
    'scripts/test-handler-native-wait-release.mjs',
    'scripts/test-handler-native-wait-wiring.mjs',
  ]);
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
