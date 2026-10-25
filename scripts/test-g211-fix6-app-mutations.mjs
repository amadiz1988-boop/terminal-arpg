// G8L-211 fix6: in-memory app mutations; one bounded child at a time, no source writes/copies.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
const app = fileURLToPath(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url));
const test = fileURLToPath(new URL('./test-g211-fix6-app.mjs', import.meta.url));
const source = readFileSync(app, 'utf8');
const mutations = [
  ['no-stat-observer', '  trackStatIntent(intent);', '', 'M3 register original stat command'],
  ['scope-only-guard-no-abort', '  appCommandController?.abort(); appCommandController = null; appCommandCharId = null;\n  globalThis.CommandTracking?.cancelAll();', '  appCommandController = null; appCommandCharId = null;', 'scope character before deadline'],
  ['taken-does-not-cancel', 'function stateStreamTakenOver() {\n  resetAppCommandScope();', 'function stateStreamTakenOver() {', 'scope taken before deadline'],
  ['logout-does-not-cancel', "$('#logout').onclick = async () => {\n  resetAppCommandScope();", "$('#logout').onclick = async () => {"],
  ['switch-does-not-cancel', '    appCommandScope(charId);\n    statCharacterId = charId;', '    statCharacterId = charId;', 'scope character before deadline'],
  // Retired http-downgrades-confirmed: processStatCommandQueue's earlier bus.isTerminal(latest(id)) guard makes its assignment unreachable after a terminal push; stat-http-terminal-downgrade mutates that guard.
  ['skill-full-refresh', '  } finally { if (scope.isCurrent()) { if (!projection.closed) skillCommandProjections.delete(commandId); button.disabled = false; } }', '  } finally { refresh(); if (scope.isCurrent()) { if (!projection.closed) skillCommandProjections.delete(commandId); button.disabled = false; } }'],
  ['skill-raw-code', "    } else $('#skillNotice').textContent = skillRefusalText(settled);", "    } else $('#skillNotice').textContent = settled.reasonCode;"],
  // D7: retired value projections migrate to the equivalent forbidden refusal writes, not inert cleanup edits.
  ['skill-refusal-no-withdraw', "    } else $('#skillNotice').textContent = skillRefusalText(settled);", "    } else { lastState.derived.skills = lastState.derived.skills.map(row => row.id === skillId ? { ...row, level: row.level + 1 } : row); lastState.derived.skillPoint -= 1; $('#skillNotice').textContent = skillRefusalText(settled); }"],
  ['skill-authoritative-fields-refunded', "    } else $('#skillNotice').textContent = skillRefusalText(settled);", "    } else { lastState.derived.skillPoint += 1; $('#skillNotice').textContent = skillRefusalText(settled); }"],
  ['http-after-terminal-downgrades', '    if (bus.isTerminal(bus.latest(commandId))) return;\n    if (!rejectAppCommand(error, commandId, skillCharId))', "    if (bus.isTerminal(bus.latest(commandId))) { $('#skillNotice').textContent = error.message; return; }\n    if (!rejectAppCommand(error, commandId, skillCharId))"],
  ['unknown-closure-rolls-back', '      intent.closed = true; intent.resolve({ accepted: false, reason: command.reasonCode });', '      settleStatIntent(intent, { accepted: false, reason: command.reasonCode });'],
  ['worldmap-leaks-outer-waiter', "      else settle(reject, new Error('畫面已切換，停止等待傳送結果'));", ''],
  ['http-terminal-leaks-observer', "    if (allocationReceipt(result?.command ?? result, 'stat', intent.stat))\n      deliverAppCommand(result, intent.commandId, intent.characterId);", "    if (allocationReceipt(result?.command ?? result, 'stat', intent.stat))\n      settleStatIntent(intent, { accepted: true, commandId: intent.commandId });"],
  ['first-scope-cancels-unrelated', 'if (appCommandCharId !== null) resetAppCommandScope();', 'resetAppCommandScope();'],
  ['stat-exceeds-c8-budget', 'const statCommandQueueLimit = 8;', 'const statCommandQueueLimit = 20;', '^C8 stat admission preserves all eight original ids'],
  // D7 stale slots now share admission capacity: bypassing either terminal class loses the old bounded-slot guarantee.
  ['stat-closed-consumes-budget', 'return statCommandQueue.length + skillCommandProjections.size + pendingItemCommands.size >= statCommandQueueLimit;', 'return statCommandQueue.filter(intent => !intent.closed).length + skillCommandProjections.size + pendingItemCommands.size >= statCommandQueueLimit;', '^D7 stale terminal projections share the bounded eight-entry memory budget$'],
  ['stat-confirmed-consumes-budget', "  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || !count(receipt.points)) return null;", "  if (!receipt && kind === 'stat') return {};\n  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || !count(receipt.points)) return null;"],
  ['stat-unbounded-terminal-projections', 'const statCommandQueueLimit = 8;', 'const statCommandQueueLimit = 200;', '^D7 stale terminal projections share the bounded eight-entry memory budget$'],
  ['item-cancel-becomes-refusal', 'if (settled.cancelled || !scope.isCurrent()) return null;', 'if (!scope.isCurrent()) return null;'],
  ['item-early-full-refresh', '  return confirmed;\n}', '  void refresh();\n  return confirmed;\n}'],
  // Retired stat-http-native-outcome-erased: the earlier terminal-envelope branch now forwards native outcomes before the synthetic-4xx fallback; test both terminal branches directly.
  ['stat-http-resolve-terminal-ignored', "if (result?.command && result.command.status !== 'CONFIRMED' && globalThis.StateDelta.commands.isTerminal(result.command)) { globalThis.StateDelta.commands.deliver({ command: result.command }); return; }", "if (result?.command && result.command.status !== 'CONFIRMED' && globalThis.StateDelta.commands.isTerminal(result.command)) { return; }", 'HTTP resolve nested-only FAILED'],
  ['stat-http-reject-terminal-ignored', 'if (terminal && bus.isTerminal(terminal))', 'if (false && terminal && bus.isTerminal(terminal))', 'HTTP reject nested-only FAILED'],
  ['stat-http-5xx-refuses', '    if (globalThis.CommandTracking.commandAdmissionRefused(error)) {', '    if (isStatCommandRejection(error.payload)) {', 'HTTP 503 error-only'],
  ['stat-http-double-reflection', '      bus.deliver({ command }); return;', '      bus.deliver({ command }); lastState.derived[intent.stat] -= 1; return;'],
  ['stat-http-terminal-downgrade', '    if (!statCommandQueue.includes(intent) || bus.isTerminal(bus.latest(intent.commandId))) return;', '    if (!statCommandQueue.includes(intent) || bus.isTerminal(bus.latest(intent.commandId))) { lastState.derived[intent.stat] -= 1; return; }'],
  ['stat-http-admission-ignored', '    if (globalThis.CommandTracking.commandAdmissionRefused(error)) {', '    if (error.status !== 429 && globalThis.CommandTracking.commandAdmissionRefused(error)) {'],
  ['skill-http-error-only-ignored', '    if (!rejectAppCommand(error, commandId, skillCharId))', '    if (!error.payload?.code || !rejectAppCommand(error, commandId, skillCharId))', '^review skill HTTP 409 error-only admission refusal'],
  ['skill-rebuilt-key-unlocked', ' || [...skillCommandProjections.values()].some(p => p.skillId === skillId)', ''],
  ['stat-bfcache-no-resume', 'for (const intent of statCommandQueue) if (intent.characterId === charId) trackStatIntent(intent, null);', ''],
  ['stat-bfcache-restarts-deadline', 'trackStatIntent(intent, null);', 'trackStatIntent(intent);'],
  ['bfcache-ordinary-pageshow-rearms', 'if (!event.persisted || !appCommandController ||', 'if (!appCommandController ||'],
  ['skill-bfcache-no-resume', 'for (const projection of skillCommandProjections.values()) if (projection.charId === charId) projection.resume?.();', ''],
  ['skill-bfcache-restarts-deadline', "settled = await waitAllocationResult(commandId, skillCharId, 'skill', skillId, scope, null,", "settled = await waitAllocationResult(commandId, skillCharId, 'skill', skillId, scope, 15000,"],
];
assert.ok(freemem() >= 6.4 * 2 ** 30, 'STOP: available system memory below 6.4 GiB');
const baseline = spawnSync(process.execPath, ['--max-old-space-size=2048', test],
  { encoding: 'utf8', timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
if (process.env.G211_APP_MUTATION_LOG_DIR) writeFileSync(`${process.env.G211_APP_MUTATION_LOG_DIR}/app-mutation-baseline.log`, (baseline.stdout ?? '') + (baseline.stderr ?? ''));
assert.equal(baseline.error, undefined, 'baseline must not time out');
assert.equal(baseline.status, 0, 'baseline must pass before any mutation can count as killed');
let killed = 0;
for (const [name, from, to, pattern] of mutations) {
  assert.ok(freemem() >= 6.4 * 2 ** 30, 'STOP: available system memory below 6.4 GiB');
  assert.equal(source.split(from).length, 2, `unique mutation anchor: ${name}`);
  const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const original=fs.readFileSync; const app=${JSON.stringify(app)};
    fs.readFileSync=function(path,...args){const text=original.call(this,path,...args);
      if(String(path?.pathname??path).replaceAll('\\\\','/').toLowerCase().endsWith('/ops/ro-stack/dashboard/app.js')){
        if(typeof text!=='string') throw Error('expected utf8 app source');
        const from=${JSON.stringify(from)};if(text.split(from).length!==2)throw Error('mutation anchor drift');
        return text.replace(from,${JSON.stringify(to)});
      }return text;};syncBuiltinESMExports();`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=2048', ...(pattern ? ['--test-name-pattern=' + pattern] : []), '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'), test],
    { encoding: 'utf8', timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  if (process.env.G211_APP_MUTATION_LOG_DIR) writeFileSync(`${process.env.G211_APP_MUTATION_LOG_DIR}/app-mutation-${name}.log`, output);
  assert.equal(child.error, undefined, `${name}: child timeout/error is not a killed mutation`);
  assert.ok(!/SyntaxError|ReferenceError|mutation anchor drift|expected utf8 app source/.test(output), `${name}: invalid mutation/fixture`);
  assert.ok(child.status !== 0 && /AssertionError/.test(output), `${name}: survived or did not fail an assertion`);
  killed++;
  const counts = output.split('\n').filter(line => /ℹ (tests|pass|fail|cancelled)/.test(line)).join('; ');
  console.log(`KILLED ${name} exit=${child.status} ${counts}`);
}
console.log(`mutations=${mutations.length} killed=${killed} survived=${mutations.length-killed}`);
