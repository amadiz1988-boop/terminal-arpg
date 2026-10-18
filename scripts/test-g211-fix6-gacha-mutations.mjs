// In-memory mutations only: bounded sequential children, no source copies or writes.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
const app = fileURLToPath(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url));
const hub = fileURLToPath(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs', import.meta.url));
const test = fileURLToPath(new URL('./test-g211-fix6-gacha.mjs', import.meta.url));
const mutations = [
  ['raw-refusal', app, 'globalThis.StateDelta.automationReasonText(command.reasonCode || command.receipt.reason)', '(command.reasonCode || command.receipt.reason)'],
  ['swallow-arrival-error', hub, "recovery = 'error'; }).finally", "recovery = null; }).finally"],
  ['stale-entry-success', hub, "recovery = entry?.onHub === true ? null : 'error'", 'recovery = null'],
  ['disable-manual-exit', hub, "retryEntry: () => recovery === 'error' && onHub() !== false ? readEntry() : inflight ?? Promise.resolve()", 'retryEntry: () => Promise.resolve()'],
  ['uncertain-is-terminal', app, 'until: row => isTerminalOutcome(commandOutcome(row)), charId: result.command.charId', "until: row => commandOutcome(row) !== 'PENDING', charId: result.command.charId"],
  ['no-scope-abort', app, 'function abortLiveScope(renew = false) { liveScope.abort();', 'function abortLiveScope(renew = false) {'],
  ['revive-disposed-scope', app, 'if (renew) liveScope = new AbortController();', 'liveScope = new AbortController();'],
  ['revive-disposed-query', app, 'if (!currentLiveScope(captureLiveScope()) || busy || !client.pending', 'if (busy || !client.pending'],
  ['bfcache-scope-stays-dead', app, "addEventListener('pageshow', event => { if (event.persisted && liveScope.signal.aborted) liveScope = new AbortController(); });", ''],
  ['post-after-disposal', app, '  if (!currentLiveScope(scope)) return outcome;\n  busy = true;', '  busy = true;'],
  ['lost-arrival-recovery', hub, "if (generation !== arrival && onHub() === true && entry?.onHub !== true) recovery = 'error';", ''],
  ['late-exact-projection', app, '{terminalOnly: late}', '{terminalOnly: false}'],
  ['reject-uncertain-terminal', hub, '// UNCERTAIN ranks below either terminal outcome, including a valid refusal.', "if (pending.uncertain && command.status === 'REJECTED') return false;"],
  ['deadline-busy-lock', app, 'onDeadline: () => { late = true; busy = false; client.expirePending?.(); transactionMessage = COMMAND_OUTCOME_TEXT.CHECKING; renderPages(); }});\n      if (!currentLiveScope(scope)) return outcome;', 'onDeadline: () => { late = true; client.expirePending?.(); transactionMessage = COMMAND_OUTCOME_TEXT.CHECKING; renderPages(); }});\n      if (!currentLiveScope(scope)) return outcome;'],
  ['drop-expiration-storage', hub, 'expirePending() { if (pending) keep({ ...pending, expired: true }); }', 'expirePending() {}'],
  ['reload-revives-intent', app, 'let late = client.pending.expired === true || client.pending.uncertain === true;', 'let late = false;'],
  ['skip-redeem-invariants', hub, ': terminalOnly ? redeemReceipt :', ': terminalOnly ? true :'],
  ['guess-generation-plus-one', hub, 'r.inventoryGenerationAfter !== body.inventoryGeneration', 'r.inventoryGenerationAfter === body.inventoryGeneration + 1'],
  ['use-another-tier-rate', hub, 'redeemRate(body.itemId) * body.amount === r.currencyDelta', 'Object.values(GACHA_POLICY.rates).some(rate => rate * body.amount === r.currencyDelta)'],
  ['late-readback', app, "if (!late && commandOutcome(command) === 'CONFIRMED'", "if (commandOutcome(command) === 'CONFIRMED'"],
  ['late-reveal', app, "  if (late) return '抽卡完成，請以目前背包與餘額為準';", ''],
  ['adopt-departed-read', app, '    const next = await readJson(fetch, \'/api/gacha\', {signal: scope.signal});\n    if (!currentLiveScope(scope)) return false;', '    const next = await readJson(fetch, \'/api/gacha\', {signal: scope.signal});'],
];
let killed = 0;
for (const [name, target, from, to] of mutations) {
  assert.ok(freemem() >= 6.4 * 1024 ** 3, 'STOP: available system memory below 6.4 GiB');
  const source = readFileSync(target, 'utf8'); assert.equal(source.split(from).length, 2, `unique mutation anchor ${name}`);
  const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports,registerHooks} from 'node:module';
    import {fileURLToPath} from 'node:url';
    const target=${JSON.stringify(target.replaceAll('\\','/'))}.toLowerCase(),from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    const matches=p=>String(p instanceof URL?fileURLToPath(p):p).replaceAll('\\\\','/').toLowerCase()===target;
    const change=s=>{if(s.split(from).length!==2)throw Error('mutation anchor drift');return s.replace(from,to);};
    const read=fs.readFileSync;fs.readFileSync=function(p,...args){const s=read.call(this,p,...args);return matches(p)&&typeof s==='string'?change(s):s;};syncBuiltinESMExports();
    registerHooks({load(url,context,next){const r=next(url,context);if(url.startsWith('file:')&&matches(new URL(url))){return {...r,source:change(typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8'))};}return r;}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'), test],
    {encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  if (process.env.G211_GACHA_MUTATION_LOG_DIR) writeFileSync(`${process.env.G211_GACHA_MUTATION_LOG_DIR}/gacha-mutation-${name}.log`, output);
  assert.equal(child.error, undefined, `${name}: timeout/error does not count as killed`);
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|mutation anchor drift/, `${name}: invalid mutant or fixture`);
  assert.ok(child.status !== 0 && /AssertionError/.test(output), `${name}: mutation survived or had no assertion failure`);
  killed++;
  console.log(`KILLED ${name} exit=${child.status} ${output.split('\n').filter(s => /ℹ (tests|pass|fail|cancelled)/.test(s)).join('; ')}`);
}
console.log(`mutations=${mutations.length} killed=${killed} survived=${mutations.length-killed}`);
