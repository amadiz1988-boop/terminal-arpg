import {describe, expect, it} from 'vitest';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dashboard = 'ops/ro-stack/dashboard/';
const cases = [
  {name: 'healthy-proof-no-wait', file: 'app.js',
    from: '        stateStreamSession.degrade?.(); stateStreamWaiting.start(stream);', to: '',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'default broker heartbeat', expected: 'healthy baseline wait must cancel only the disconnect deadline'},
  {name: 'watchdog-no-open-grace', file: 'app.js',
    from: 'Date.now() - stateStream.openedAt >= 2 * stateStreamHeartbeatMs && ', to: '',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'watchdog open grace', expected: 'fresh open must survive the 5s watchdog'},
  {name: 'healthy-lock-masks-silence', file: 'app.js',
    from: '(connectionLock?.isLocked() && !stateStreamWaiting.waiting())', to: 'connectionLock?.isLocked()',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'healthy-wait lock still', expected: 'a healthy-wait lock cannot disable silence detection'},
  {name: 'unbounded-capacity', file: 'command-tracking.js',
    from: 'if (++state.refusals > 2)', to: 'if (++state.refusals > Infinity)',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'shared capacity allowance', expected: 'third refusal exhausts two automatic retries'},

  {name: 'body-position-authority', file: 'state-delta.js',
    from: '        // Read-model timestamps never compete with Native position freshness, even while disconnected.',
    to: '        if (Number(body.derived?.updatedAt) > positionAt) return body;',
    suite: 'test-g211-snapback.mjs', pattern: 'newer body timestamps', expected: '120'},
  {name: 'healthy-wait-deadline', file: 'app.js',
    from: '  onWaiting: () => { connectionLock?.waiting(); },',
    to: '  onWaiting: () => { connectionLock?.waiting(); setTimeout(() => location.assign("/?disconnected=1"), 30000); },',
    suite: 'test-g211-snapback-r13b.mjs', pattern: 'waiting: degraded', expected: '1 !== 0'},
  {name: 'capacity-as-disconnect', file: 'state-delta.js',
    from: "capacity: () => admit('capacity')",
    to: 'capacity() { capacity = false; this.lost(); return true; }',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'capacity 429/503', expected: 'one connect after Retry-After'},
  {name: 'hub-loss-as-healthy', file: 'app.js',
    from: '    if (data.hubHealthy !== true) {', to: '    if (data.hubHealthy === false) {',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'actual unavailable-hub degraded', expected: 'unmarked server no_mirror is a real unavailable hub'},
  {name: 'combat-base-request', file: 'combat-log-push.mjs',
    from: '      // Loss stays visible; the next live fact continues on cs. Only a real transport reconnect obtains a new base.',
    to: '', // Filled below with the former public requestBase option.
    suite: 'test-g285-combat-push.mjs', pattern: 'explained gaps and unexplained jumps', expected: 'missing base'},
  {name: 'poc-snapshot-read', file: 'poc/minimap-live-combat/readonly-live-adapter.js',
    from: '      const characterId = Number(id), current = generation;',
    to: "      const characterId = Number(id), current = generation; await options.fetchImpl('/api/combat-snapshot?characterId=' + characterId);",
    suite: 'test-g211-snapback-r14e2.mjs', pattern: 'standalone minimap', expected: 'Native baseline must use zero snapshot GETs'},
];

describe('G211 client reverse mutations (in memory only)', () => {
  for (const mutation of cases) it(mutation.name, () => {
    expect(freemem()).toBeGreaterThanOrEqual(4 * 2 ** 30);
    const target = new URL(dashboard + mutation.file, new URL('../../', import.meta.url)).href;
    const filename = fileURLToPath(target);
    const original = readFileSync(filename, 'utf8');
    expect(original.split(mutation.from)).toHaveLength(2);
    const replacements: [string, string][] = [[mutation.from, mutation.to]];
    if (mutation.name === 'combat-base-request') {
      replacements[0][1] = "      if (result.error === 'awaiting-base' || result.entries.some(entry => entry.unexplained)) requestBase();";
      replacements.push(['export function createCombatLog({ renderEvent,', 'export function createCombatLog({ requestBase = () => {}, renderEvent,']);
    }
    const hook = `import fs from 'node:fs'; import {registerHooks,syncBuiltinESMExports} from 'node:module';
      const target=${JSON.stringify(target)}, filename=${JSON.stringify(filename)}, changes=${JSON.stringify(replacements)};
      const mutate=text=>{for(const [from,to] of changes) text=text.replace(from,to);return text;};
      const read=fs.readFileSync;
      fs.readFileSync=function(file,...args){const value=read.call(this,file,...args);
        return String(file)===target||String(file)===filename ? mutate(String(value)) : value;};
      syncBuiltinESMExports();
      registerHooks({load(url,context,next){const result=next(url,context);return url===target?{...result,source:mutate(String(result.source))}:result;}});`;
    const temp = path.join(path.dirname(root), 'tmp-client-mutations', mutation.name);
    mkdirSync(temp, {recursive: true});
    const env: NodeJS.ProcessEnv = {...process.env, TEMP: temp, TMP: temp, TMPDIR: temp};
    delete env.NODE_TEST_CONTEXT;
    const started = Date.now();
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024',
      '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
      '--test', '--test-concurrency=1', '--test-timeout=15000', '--test-name-pattern=' + mutation.pattern,
      path.join(root, 'scripts', mutation.suite)], {cwd: root, env, encoding: 'utf8', timeout: 20000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    writeFileSync(path.join(path.dirname(root), 'client-mutant-' + mutation.name + '.log'), output);
    expect(child.error).toBeUndefined();
    expect(child.status, output).toBe(1);
    expect(output).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_TEST_TIMEOUT/);
    expect(output).toMatch(/AssertionError/);
    expect(output).toContain(mutation.expected);
    console.log(`KILLED ${mutation.name} assertionFAIL=1 elapsedMs=${Date.now() - started}`);
  }, 25000);
});
