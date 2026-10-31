// Bounded, in-memory mutations: no worktree source writes, no Native/runtime.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const mutations = [
  ['deadline-stops-following', 'command-tracking.js', 'const later = await waitOnce(null, active.signal);', 'const later = null;'],
  ['row-drops-abort', 'command-wait.mjs', 'waitForCommand(results, commandId, {...options, signal: active, timeoutMs: ms})', 'waitForCommand(results, commandId, {...options, timeoutMs: ms})'],
  ['auction-uncertain-is-terminal', 'auction-client.mjs', 'until: next => matches(next) && isTerminalCommand(next),', "until: next => matches(next) && commandOutcome(next) !== 'PENDING',"],
  ['auction-keeps-terminal-pending', 'auction-client.mjs', "if (['CONFIRMED', 'REJECTED', 'CLOSED'].includes(result.state)) storage.removeItem(pendingKey);", '/* mutation: retained terminal pending */'],
  ['auction-resurrects-after-scope-end', 'auction-client.mjs', 'const current = () => active === scope && !scope.signal.aborted && scope.owner();', 'const current = () => true;'],
  ['auction-downgrades-uncertain', 'auction-client.mjs', "if (result.state !== 'UNCERTAIN')", 'if (true)'],
  ['auction-waits-after-http-rejection', 'auction-client.mjs', 'if (commandAdmissionRefused(error)) { storage.removeItem(pendingKey)', 'if (commandAdmissionRefused(error) && error.status !== 429) { storage.removeItem(pendingKey)'],
  ['mail-cancelled-action-rerenders', 'mail-panel.mjs', 'if (result === null || !current()) return;', 'if (false) return;'],
  // r6: the stale-error guards are redundant on the cancelAll path; the r6 cases end the scope without aborting the transport.
  ['mail-stale-error-publishes', 'mail-panel.mjs', 'catch (error) { if (current()) { say(mailMessage(error.message));', 'catch (error) { if (true) { say(mailMessage(error.message));'],
  ['mail-stale-result-completes', 'mail-panel.mjs', 'if (result === null || !current()) return;\n      if (projectSnapshot())', 'if (result === null) return;\n      if (projectSnapshot())'],
  ['auction-stale-error-publishes', 'auction-client.mjs', 'if (!current()) return null;\n          if (transport.signal.aborted && following)', 'if (false) return null;\n          if (transport.signal.aborted && following)'],
  ['mail-refresh-invalidates-command', 'mail-panel.mjs', "if (changed) { if (identity !== null) generation += 1; identity = nextIdentity; view = {name:'list'}; }", "if (true) { if (identity !== null) generation += 1; identity = nextIdentity; view = {name:'list'}; }"],
  ['mail-refresh-erases-terminal', 'mail-panel.mjs', "if (changed || status === MAIL_MESSAGES.LOADING) say('');", "say('');"],
];
let killed = 0;
for (const [name, filename, from, to] of mutations) {
  ensureFreeMemory(6.4 * 2 ** 30);
  const url = new URL(filename, dashboard).href;
  assert.equal(readFileSync(new URL(url), 'utf8').split(from).length, 2, `unique anchor: ${name}`);
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(url,context,next){const result=next(url,context);if(url===${JSON.stringify(url)}){
      const text=String(result.source); const from=${JSON.stringify(from)};
      if(text.split(from).length!==2)throw Error('mutation anchor drift');
      return {...result,source:text.replace(from,${JSON.stringify(to)})};}return result;}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
    '--test', '--test-timeout=15000', fileURLToPath(new URL('./test-g211-fix6-tracking.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  assert.equal(child.error, undefined, `${name}: timeout is not a kill`);
  assert.ok(!/SyntaxError|ReferenceError|mutation anchor drift|test timed out|testTimeoutFailure|ERR_TEST_TIMEOUT/.test(output), `${name}: invalid mutation`);
  assert.ok(child.status !== 0 && /AssertionError/.test(output), `${name}: mutation survived`);
  if (process.env.G211_TRACKING_LOG_DIR) writeFileSync(`${process.env.G211_TRACKING_LOG_DIR}/tracking-mutation-${name}.log`, output);
  killed++;
  console.log(`KILLED ${name} exit=${child.status}`);
}
console.log(`mutations=${mutations.length} killed=${killed} survived=${mutations.length-killed}`);
