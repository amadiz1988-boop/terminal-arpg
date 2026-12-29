import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {waitForFreeMemorySync} from '../../scripts/lib/resource-wait.mjs';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const target = new URL('../../ops/ro-stack/state-sse.mjs', import.meta.url).href;
const from = '    viewer.wantFull = reason;';
// PLAN 包2:208–214: exercise the production relay/broker through encoded SSE, with virtual time only.
const exercise = `
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {EventEmitter} from 'node:events';
import {StateSseBroker} from './ops/ro-stack/state-sse.mjs';
import {PaNotifyRelay} from './ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport,full} from './scripts/g211-notify-fixtures.mjs';
mock.timers.enable({apis:['Date','setInterval','setTimeout'],now:1000000});
try {
  for (const healthy of [true,false]) {
    let reads=0; const frames=[];
    const transport=new FakeTransport(), relay=new PaNotifyRelay({transport,clock:Date.now});
    transport.up(healthy);
    const broker=new StateSseBroker({relay,clock:Date.now,loadState:async()=>{reads++;return{};},log(){}});
    broker.loadState=async()=>{reads++;return{};}; // PK-W4 (5b494838f) retired the broker's own reader; one that comes back is still counted
    broker.applySettings({delta:true});
    const response=Object.assign(new EventEmitter(),{writeHead(){},write(frame){
      frames.push(frame.match(/^event: (.+)$/m)?.[1]);return true;},end(){}});
    try {
      assert.equal(broker.subscribe({response,accountId:8,characterId:7,optIn:true,token:'f008-mutant'}),true);
      mock.timers.tick(120000);await broker.tick();
      assert.equal(frames.filter(type=>type==='degraded').length,0,'synthetic degraded forbidden');
      assert.equal(frames.filter(type=>type==='full').length,0,'full must come from Native');
      assert.equal(reads,0,'world read forbidden');
      transport.up(true);transport.emit(full(1,{hp:[4,10]}));
      assert.equal(frames.filter(type=>type==='full').length,1,'late Native full still forwarded');
    } finally {response.emit('close');relay.stop();}
  }
} finally {mock.timers.reset();}
`;

const cases = [
  {name: 'control', extra: '', expected: ''},
  {name: 'healthy-degraded', extra: "this.write(viewer, encodeSseEvent({event:'degraded',data:{reason:'no_mirror'}}));", expected: 'synthetic degraded forbidden'},
  {name: 'down-degraded', extra: "if (!this.relay.healthy) this.write(viewer, encodeSseEvent({event:'degraded',data:{reason:'no_mirror'}}));", expected: 'synthetic degraded forbidden'},
  {name: 'synthetic-full', extra: "this.write(viewer, encodeSseEvent({event:'full',data:{f:{}}}));", expected: 'full must come from Native'},
  {name: 'world-read', extra: 'void this.loadState(viewer);', expected: 'world read forbidden'},
];
for (const mutation of cases) it('F008 broker reverse mutation: ' + mutation.name, () => {
  waitForFreeMemorySync(4 * 2 ** 30);
  expect(readFileSync(fileURLToPath(target), 'utf8').split(from)).toHaveLength(2);
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){
    const result=next(url,context);return url===${JSON.stringify(target)}?{...result,
    source:String(result.source).replace(${JSON.stringify(from)},${JSON.stringify(from + mutation.extra)})}:result;}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512',
    '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
    '--input-type=module', '-e', exercise], {cwd: root, encoding: 'utf8', timeout: 15_000, windowsHide: true});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  writeFileSync(new URL('../../../f008-mutant-' + mutation.name + '.log', import.meta.url), output);
  expect(child.error).toBeUndefined();
  expect(output).not.toMatch(/SyntaxError|ReferenceError|TypeError/);
  expect(child.status, output).toBe(mutation.extra ? 1 : 0);
  if (mutation.extra) {expect(output).toContain('AssertionError'); expect(output).toContain(mutation.expected);}
}, 20_000);
