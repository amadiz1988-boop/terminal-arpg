import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const mutants = [
  ['heartbeat-file-write', 'dashboard.mjs',
    'async function applyWebPresenceUpdate(account, viewerId, interest, token) {',
    'async function applyWebPresenceUpdate(account, viewerId, interest, token) { await writeJsonAtomic("presence", {});',
    'heartbeat/unchanged interest must have zero I/O'],
  ['restore-independent-lease', 'dashboard.mjs',
    'new SseViewerRegistry(() => stateSseBroker)', 'new CharacterViewerRegistry()',
    'POST alone cannot create a watcher'],
  ['old-token-update', 'web-observation.mjs',
    '(token === undefined || entry.token === token)', 'true',
    'old or absent route token cannot change replacement'],
  ['route-drops-token', 'dashboard.mjs',
    "request.headers['x-state-token'] ?? '',", 'undefined,',
    'old or absent route token cannot change replacement'],
  ['empty-token-wildcard', 'web-observation.mjs',
    '(token === undefined || entry.token === token)', '(!token || entry.token === token)',
    'old or absent route token cannot change replacement'],
  ['no-web-changes-query', 'web-observation.mjs',
    'interest !== ObservationInterest.NO_WEB', 'true',
    'NO_WEB does not change the live query'],
  ['no-web-not-hidden', 'web-observation.mjs',
    'return interest === ObservationInterest.NO_WEB ? ObservationInterest.HIDDEN : interest;', 'return interest;',
    'connected NO_WEB interest is hidden, not absent'],
  ['drop-interest-transition', 'web-observation.mjs',
    'viewer.query = query.toString();', 'void query;',
    'one interest transition writes only the live viewer once'],
  ['rewrite-unchanged-interest', 'web-observation.mjs',
    'this.interest(viewer) !== interest', 'true',
    'heartbeat/unchanged interest must have zero I/O'],
];

test('F018 reverse mutations kill every regression through public presence behavior', {timeout: 60000}, () => {
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  for (const [name, file, from, to, failure] of mutants) {
    assert.ok(freemem() >= 4 * 1024 ** 3, 'STOP: available memory below 4 GiB');
    const target = fileURLToPath(new URL('../ops/ro-stack/' + file, import.meta.url));
    assert.equal(readFileSync(target, 'utf8').split(from).length, 2, name + ': unique mutation anchor');
    const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports, registerHooks} from 'node:module'; import {fileURLToPath} from 'node:url';
      const target=${JSON.stringify(target.replaceAll('\\', '/').toLowerCase())}, from=${JSON.stringify(from)}, to=${JSON.stringify(to)};
      const matches=p=>String(p instanceof URL?fileURLToPath(p):p).replaceAll('\\\\','/').toLowerCase()===target;
      const change=s=>{if(s.split(from).length!==2)throw Error('mutation anchor drift');return s.replace(from,to);};
      const read=fs.readFileSync;fs.readFileSync=function(p,...args){const s=read.call(this,p,...args);return matches(p)&&typeof s==='string'?change(s):s;};syncBuiltinESMExports();
      registerHooks({load(url,context,next){const r=next(url,context);return url.startsWith('file:')&&matches(new URL(url))?{...r,source:change(typeof r.source==='string'?r.source:Buffer.from(r.source).toString('utf8'))}:r;}});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024',
      '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', '--test-timeout=15000', fileURLToPath(new URL('./test-f018-presence.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, name + ': timeout/error is not a kill');
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError:|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, name + ': mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.ok(output.includes(failure), name + ': expected behavior assertion\n' + output);
    console.log('KILLED ' + name + ': ' + failure);
  }
  console.log(`F018 mutations=${mutants.length} killed=${mutants.length} survived=0`);
});
