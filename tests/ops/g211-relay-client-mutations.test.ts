import {describe, expect, it} from 'vitest';
import {readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {progressChild} from '../../scripts/lib/progress-child.mjs';
import {waitForFreeMemorySync} from '../../scripts/lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dashboard = 'ops/ro-stack/dashboard/';
const cases = [
  {name: 'healthy-proof-no-wait', file: 'app.js',
    from: '        stateStreamSession.degrade?.(); stateStreamWaiting.start(stream);', to: '',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'default broker heartbeat', expected: 'healthy baseline wait must cancel only the disconnect deadline'},
  {name: 'watchdog-no-open-grace', file: 'app.js',
    from: '(stateStream.heard || Date.now() - stateStream.openedAt >= globalThis.StateDelta.connectionHealth.silenceMs) && ', to: '',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'watchdog open grace', expected: 'fresh open must survive the 5s watchdog'},
  {name: 'healthy-lock-masks-silence', file: 'app.js',
    from: '(connectionLock?.isLocked() && !stateStreamWaiting.waiting())', to: 'connectionLock?.isLocked()',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'healthy-wait lock still', expected: 'a healthy-wait lock cannot disable silence detection'},
  {name: 'unbounded-capacity', file: 'command-tracking.js',
    from: 'if (++state.refusals > 2)', to: 'if (++state.refusals > Infinity)',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'shared capacity allowance', expected: 'third refusal exhausts two automatic retries'},

  {name: 'body-position-authority', file: 'state-delta.js',
    from: '        // Read-model timestamps never compete with Native position freshness, even while disconnected.',
    to: '        if (Number(body.derived?.updatedAt) > 0) return body;',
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
    from: '&& !stateStreamHealthy()) {', to: '&& false) {',
    suite: 'test-g211-stream-waiting.mjs', pattern: 'actual unavailable-hub degraded', expected: 'unavailable hub must reach the existing silence lock'},
  {name: 'combat-base-request', file: 'combat-log-push.mjs',
    from: '      // Loss stays visible; the next live fact continues on cs. Only a real transport reconnect obtains a new base.',
    to: '', // Filled below with the former public requestBase option.
    suite: 'test-g285-combat-push.mjs', pattern: 'explained gaps and unexplained jumps', expected: 'missing base'},
  {name: 'service-expired-open', file: 'service-push.mjs',
    from: 'onTimeout: () => {close(); retry.reset(); onTimeout();}',
    to: 'onTimeout: () => {close(); onTimeout();}',
    suite: 'test-g211-reconnect-converge.mjs', pattern: 'T-F012-4', expected: 'no reconnect at the recovery deadline'},
  {name: 'watchdog-ignore-heard', file: 'app.js',
    from: '(stateStream.heard || Date.now() - stateStream.openedAt >= globalThis.StateDelta.connectionHealth.silenceMs)',
    to: 'Date.now() - stateStream.openedAt >= globalThis.StateDelta.connectionHealth.silenceMs',
    suite: 'test-g211-snapback-r14d.mjs', pattern: '2000 ticks', expected: 'the silent stream is the lock overlay'},
  {name: 'watchdog-never-heard', file: 'app.js',
    from: '    stream.heard = true;', to: '',
    suite: 'test-g211-snapback-r14d.mjs', pattern: '2000 ticks', expected: 'the silent stream is the lock overlay'},
  {name: 'auction-native-event-source', file: 'service-push.mjs',
    from: 'EventSourceImpl = globalThis.StateDelta.StateEventSource', to: 'EventSourceImpl = globalThis.EventSource',
    suite: 'test-g211-fix7-auction-bootstrap.mjs', pattern: 'opening timeout offers', expected: 'successful manual entry opens SSE once'},
  {name: 'server-no-mirror-degraded', file: '../state-sse.mjs',
    from: '    viewer.wantFull = reason;',
    to: "    viewer.wantFull = reason; this.write(viewer, encodeSseEvent({event: 'degraded', data: {cid: viewer.characterId, reason: 'no_mirror'}}));",
    suite: 'test-g211-snapback-r14b.mjs', pattern: 'no Native mirror', expected: '1 !== 0'},
  {name: 'hidden-healthy-wait-deadline', file: 'app.js',
    from: '  onWaiting: () => { connectionLock?.waiting(); },',
    to: '  onWaiting: () => { connectionLock?.waiting(); setTimeout(() => location.assign("/?disconnected=1"), 30000); },',
    suite: 'test-g211-snapback-r14b.mjs', pattern: 'a degraded / gone event while hidden', expected: 'healthy waiting has no deadline'},
  {name: 'poc-snapshot-read', file: 'poc/minimap-live-combat/readonly-live-adapter.js',
    from: '      const characterId = Number(id), current = generation;',
    to: "      const characterId = Number(id), current = generation; await options.fetchImpl('/api/combat-snapshot?characterId=' + characterId);",
    suite: 'test-g211-snapback-r14e2.mjs', pattern: 'standalone minimap', expected: 'Native baseline must use zero snapshot GETs'},
];

it('service third refusal stays closed across visibility and BFCache restoration', async () => {
  const {connectServicePush} = await import('../../ops/ro-stack/dashboard/service-push.mjs');
  let now = 0, serial = 0, timeouts = 0;
  const timers = new Map<number, {fn: () => void; at: number}>(), streams: {handlers: Map<string, (event: {data: string}) => void>}[] = [];
  const documentHandlers = new Map<string, () => void>(), windowHandlers = new Map<string, (event: {persisted: boolean}) => void>();
  const documentImpl = {hidden: false, addEventListener: (key: string, fn: () => void) => documentHandlers.set(key, fn), removeEventListener: (key: string) => documentHandlers.delete(key)};
  const windowImpl = {addEventListener: (key: string, fn: (event: {persisted: boolean}) => void) => windowHandlers.set(key, fn), removeEventListener: (key: string) => windowHandlers.delete(key)};
  const advance = (ms: number) => {
    const until = now + ms;
    for (let count = 0; ; count++) {
      expect(count).toBeLessThan(20);
      const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn();
    }
    now = until;
  };
  const setTimer = ((fn: () => void, ms: number) => {timers.set(++serial, {fn, at: now + ms}); return serial;}) as unknown as typeof setTimeout;
  const clearTimer = ((id: number) => timers.delete(id)) as unknown as typeof clearTimeout;
  const options = {characterId: 7, documentImpl: documentImpl as unknown as Document, windowImpl: windowImpl as unknown as Window & typeof globalThis, now: () => now,
    setTimer, clearTimer,
    onTimeout: () => timeouts++, newToken: () => 'service-refusal',
    EventSourceImpl: class {
      handlers = new Map<string, (event: {data: string}) => void>();
      constructor() {streams.push(this);}
      addEventListener(key: string, fn: (event: {data: string}) => void) {this.handlers.set(key, fn);}
      close() {}
    }};
  const control = connectServicePush(options);
  try {
    for (let refusal = 1; refusal <= 3; refusal++) {
      expect(streams).toHaveLength(refusal);
      streams.at(-1)!.handlers.get('reject')!({data: JSON.stringify({cid: 7, retryMs: 1000})});
      if (refusal < 3) advance(10_000);
    }
    expect(timeouts).toBe(1);
    documentImpl.hidden = true; documentHandlers.get('visibilitychange')!();
    documentImpl.hidden = false; documentHandlers.get('visibilitychange')!();
    windowHandlers.get('pagehide')!({persisted: true}); windowHandlers.get('pageshow')!({persisted: true});
    advance(120_000);
    expect(streams).toHaveLength(3);
    expect(timeouts).toBe(1);
    expect(timers.size).toBe(0);
  } finally {control.stop();}
}, 10_000);

describe('G211 client reverse mutations (in memory only)', () => {
  for (const mutation of cases) it(mutation.name, async () => {
    waitForFreeMemorySync(4 * 2 ** 30);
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
    const tempRoot = process.env.G211_TEST_TMP_ROOT || tmpdir();
    mkdirSync(tempRoot, {recursive: true});
    const temp = mkdtempSync(path.join(tempRoot, 'g211-client-' + mutation.name + '-'));
    try {
      const env: NodeJS.ProcessEnv = {...process.env, TEMP: temp, TMP: temp, TMPDIR: temp};
      delete env.NODE_TEST_CONTEXT;
      const started = Date.now();
      const child = await progressChild(process.execPath, ['--max-old-space-size=1024',
        '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
        '--test', '--test-concurrency=1', '--test-timeout=120000', '--test-name-pattern=' + mutation.pattern,
        path.join(root, 'scripts', mutation.suite)], {cwd: root, env, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, windowsHide: true});
      const output = (child.stdout ?? '') + (child.stderr ?? '');
      writeFileSync(path.join(temp, 'client-mutant-' + mutation.name + '.log'), output);
      expect(child.error).toBeUndefined();
      expect(child.status, output).toBe(1);
      expect(output).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_TEST_TIMEOUT/);
      expect(output).toMatch(/AssertionError/);
      expect(output).toContain(mutation.expected);
      console.log(`KILLED ${mutation.name} assertionFAIL=1 elapsedMs=${Date.now() - started}`);
    } finally {rmSync(temp, {recursive: true, force: true});}
  }, 0);
});
