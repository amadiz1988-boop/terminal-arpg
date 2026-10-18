// In-memory, assertion-only mutations; never rewrite shared product files.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const helper = fileURLToPath(new URL('http-read.mjs', root));
const app = fileURLToPath(new URL('poc/gacha-v1/app.js', root));
const client = fileURLToPath(new URL('poc/gacha-v1/gacha-client.mjs', root));
const suite = fileURLToPath(new URL('./test-g211-fix7-gacha-get.mjs', import.meta.url));
const recoverySuite = fileURLToPath(new URL('./test-g211-fix7-gacha-recovery.mjs', import.meta.url));
const mutants = [
  ['deadline-does-not-settle', helper, "finish(Object.assign(new Error('READ_TIMEOUT'), {name: 'TimeoutError', code: 'READ_TIMEOUT'}));", 'void 0;', 'shared readResponseJson'],
  ['deadline-does-not-abort', helper, "      controller.abort();\n    }, timeoutMs);", '    }, timeoutMs);', 'shared readResponseJson'],
  ['headers-end-deadline', helper, '      const data = await response.json();', '      clearTimer(timer); const data = await response.json();', 'shared readResponseJson json'],
  ['cancel-does-not-settle', helper, "finish(Object.assign(new Error('READ_CANCELLED'), {name: 'AbortError', code: 'READ_CANCELLED'}));", 'void 0;', 'hide cancels'],
  ['cancel-detached-network', helper, "method: 'GET', signal: controller.signal", "method: 'GET', signal: new AbortControllerImpl().signal", 'shared readResponseJson'],
  ['timer-not-cleaned', helper, 'if (timer !== undefined) clearTimer(timer);', 'void 0;', 'shared helper cancels'],
  ['parent-listener-not-cleaned', helper, "signal?.removeEventListener('abort', cancel);", 'void 0;', 'shared helper cancels'],
  ['accept-write-method', helper, "if (String(options.method ?? 'GET').toUpperCase() !== 'GET')", 'if (false)', 'shared helper keeps HTTP'],
  ['discard-error-envelope', helper, "code: data?.code ?? data?.error ?? 'READ_UNAVAILABLE', data,", "code: data?.code ?? data?.error ?? 'READ_UNAVAILABLE', data: null,", 'shared helper keeps HTTP'],
  ['entry-get-unbounded', app, "readJson(fetch, '/api/gacha', {signal: scope.signal})", "fetch('/api/gacha', {signal: scope.signal}).then(r => r.json())", 'entry arrival'],
  ['kafra-get-unbounded', app, "readJson(fetch, '/api/kafra', {signal: scope.signal})", "fetch('/api/kafra', {signal: scope.signal}).then(r => r.json())", 'kafra'],
  ['entry-error-without-exit', app, 'if (currentLiveScope(scope)) { readbackFailed = readingReadback; gachaHub.readFailed(); }', 'void 0;', 'kafra'],
  ['entry-refresh-not-coalesced', app, 'if (entryRead?.signal === scope.signal) return entryRead.promise;', 'void 0;', 'initial GET error'],
  ['lookup-get-unbounded', client, "readJson(request, '/api/gacha/commands/' + intent.body.commandId, options)", "json('/api/gacha/commands/' + intent.body.commandId)", 'client original command GET'],
  ['lookup-without-scope', app, 'client.readback(liveEntry.charId, {signal: scope.signal})', 'client.readback(liveEntry.charId)', 'queryPending passes'],
  ['lookup-clears-uncertain', client, "error.message === 'command_not_found' && !intent.uncertain", "error.message === 'command_not_found'", 'authoritative 404'],
  ['arrival-read-not-coalesced', client, 'if (inflight) return inflight;', 'void 0;', 'arrival generations'],
  ['manual-click-disabled', client, "retryEntry: () => recovery === 'error' && onHub() !== false ? readEntry() : inflight ?? Promise.resolve()", 'retryEntry: () => Promise.resolve()', 'entry arrival'],
  ['bootstrap-coalesces-canceled', app, 'if (bootstrapRead?.signal === scope.signal) return bootstrapRead.promise;', 'if (bootstrapRead) return bootstrapRead.promise;', 'bootstrap canceled generation'],
  ['catalog-get-unbounded', app, "readJson(fetch, '/card-synthesis-pools.json', {signal: scope.signal})", "fetch('/card-synthesis-pools.json', {signal: scope.signal}).then(r => r.json())", 'bootstrap catalog'],
];
mutants.push(
  ['render-before-manifests', app, 'if (!pools || !gods || !exchange) { unavailablePage(); return; }', 'if (false) { unavailablePage(); return; }', 'initial manifest pending', recoverySuite],
  ['bfcache-no-manual-exit', app, "if (!pools || !gods || !exchange || (LIVE && (!liveEntry || !cardCatalog || (page === 'exchange' && liveEntry.onHub && !redeemSnapshot)))) unavailablePage();", 'void 0;', 'BFCache during initial bootstrap', recoverySuite],
  ['readback-error-not-retained', app, 'readbackFailed = readingReadback;', 'readbackFailed = false;', 'Kafra timeout', recoverySuite],
  ['valid-push-cannot-clear-error', app, 'redeemSnapshot = data.readback; readbackFailed = false;', 'redeemSnapshot = data.readback;', 'Kafra timeout', recoverySuite],
  ['catalog-failure-blocks-draw', app, "readJson(fetch, '/card-synthesis-pools.json', {signal: scope.signal}).catch(() => null)", "readJson(fetch, '/card-synthesis-pools.json', {signal: scope.signal})", 'optional catalog', recoverySuite],
  ['catalog-gates-pending-query', app, 'if (client.pending) void queryPending();', 'if (catalog && client.pending) void queryPending();', 'optional catalog', recoverySuite],
  ['inflight-read-is-failure', app, 'readingReadback = true;', 'readingReadback = true; readbackFailed = true;', 'push during successful Kafra', recoverySuite],
  ['bfcache-loses-exchange-read', app, "(page === 'exchange' && liveEntry.onHub && !redeemSnapshot)", 'false', 'BFCache after initialized catalog', recoverySuite],
  ['preview-needs-live-entry', app, '(LIVE && (!liveEntry', '(true && (!liveEntry', 'preview BFCache', recoverySuite],
  ['invalid-push-keeps-old-snapshot', app, 'redeemSnapshot = null; readbackFailed = true;', 'readbackFailed = true;', 'unusable pushed readback', recoverySuite],
  ['invalid-push-no-manual-exit', app, 'redeemSnapshot = null; readbackFailed = true;', 'redeemSnapshot = null;', 'unusable pushed readback', recoverySuite],
  ['new-entry-keeps-old-failure', app, '    readbackFailed = false;\n    liveEntry = next;', '    liveEntry = next;', 'failed Kafra read then successful draw', recoverySuite],
  ['canceled-read-poisons-departed-generation', app, 'if (currentLiveScope(scope)) { readbackFailed = readingReadback; gachaHub.readFailed(); }', 'if (true) { readbackFailed = readingReadback; gachaHub.readFailed(); }', 'canceled exchange read must not', recoverySuite],
);
const baseline = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=10000', suite, recoverySuite], {encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true});
assert.equal(baseline.error, undefined); assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
console.log('BASELINE PASS');
let killed = 0;
for (const [name, target, from, to, pattern, targetSuite = suite] of mutants) {
  assert.ok(freemem() >= 6.4 * 1024 ** 3, 'STOP: available system memory below 6.4 GiB');
  const source = readFileSync(target, 'utf8'); assert.equal(source.split(from).length, 2, `unique mutation anchor ${name}`);
  const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports,registerHooks} from 'node:module'; import {fileURLToPath} from 'node:url';
    const target=${JSON.stringify(target.replaceAll('\\','/'))}.toLowerCase(),from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    const matches=p=>String(p instanceof URL?fileURLToPath(p):p).replaceAll('\\\\','/').toLowerCase()===target;
    const change=s=>{if(s.split(from).length!==2)throw Error('mutation anchor drift');return s.replace(from,to);};
    const read=fs.readFileSync;fs.readFileSync=function(p,...args){const s=read.call(this,p,...args);return matches(p)&&typeof s==='string'?change(s):s;};syncBuiltinESMExports();
    registerHooks({load(url,context,next){const r=next(url,context);if(url.startsWith('file:')&&matches(new URL(url)))return {...r,source:change(typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8'))};return r;}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'), '--test', '--test-concurrency=1', '--test-timeout=10000', '--test-name-pattern=' + pattern, targetSuite], {encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  if (process.env.G211_FIX7_GACHA_MUTATION_LOG_DIR) writeFileSync(`${process.env.G211_FIX7_GACHA_MUTATION_LOG_DIR}/gacha-get-mutation-${name}.log`, output);
  assert.equal(child.error, undefined, `${name}: timeout/error does not count as killed`);
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|^\s*TypeError:|mutation anchor drift|testTimeoutFailure|cancelledByParent/m, `${name}: invalid mutant/fixture/timeout`);
  assert.ok(child.status !== 0 && /AssertionError/.test(output), `${name}: survived or no assertion failure\n${output}`);
  killed++; console.log(`KILLED ${name} exit=${child.status}`);
}
console.log(`mutations=${mutants.length} killed=${killed} survived=${mutants.length-killed}`);
