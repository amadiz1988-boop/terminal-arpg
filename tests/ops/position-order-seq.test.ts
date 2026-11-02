import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
// Rule: within one epoch a frame with a larger seq never carries an older position than one with a smaller seq,
// and the browser decides old/new by seq alone (no wall-clock pt). Real relay, real full writer, real delta client;
// only the Native transport is replaced.
const fixture = String.raw`
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
const [root, scenario, mutationJson] = process.argv.slice(1);
const mutation = mutationJson ? JSON.parse(mutationJson) : null;
const base = pathToFileURL(root + '/');
const {PaNotifyRelay} = await import(new URL('ops/ro-stack/pa-notify-relay.mjs', base));
const {writeFull} = await import(new URL('ops/ro-stack/state-sse-helpers.mjs', base));
const {createLiveProjection} = await import(new URL('ops/ro-stack/pa-live-projection.mjs', base));
let deltaSource = readFileSync(root + '/ops/ro-stack/dashboard/state-delta.js', 'utf8');
if (mutation?.file.endsWith('.js')) {
  if (deltaSource.split(mutation.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
  deltaSource = deltaSource.replace(mutation.from, mutation.to);
}
const ctx = {console, setTimeout, clearTimeout};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(deltaSource, ctx);
const shownX = [];
const client = ctx.StateDelta.createDeltaClient({apply: p => { if (p.derived?.playerX !== undefined) shownX.push(p.derived.playerX); },
  fullState() {}, reconnect() {}, getState: () => null});
const transport = {onEvent() {}, onTaken() {}, onReject() {}, subscribe() {}, unsubscribe() {}, requestSnapshot: () => true, onState() {}, drop() {}};
let clock = 1_700_000_000_000;
const relay = new PaNotifyRelay({transport, clock: () => (clock += 10)});
const live = createLiveProjection({relay, clock: () => clock});
const forwarded = [];
relay.listeners.add(event => forwarded.push(event));
relay.subscribe(7, 'token');
const nativeFull = (seq, x, epoch = 'E1') => ({v: 1, t: 'full', cid: 7, epoch, seq, ts: clock, f: {map: 'prontera', x, y: 16}});
const nativeDelta = (seq, x) => ({v: 1, t: 'delta', cid: 7, epoch: 'E1', seq, ts: clock, f: {x}});
const toClient = event => client.handle(event.type, {v: 1, t: event.type, cid: event.cid, epoch: event.epoch, seq: event.seq, f: event.f, pt: event.pt});
const lastX = () => shownX.at(-1);
// The full that the state stream writes for a viewer from the relay mirror (connect / resume / refresh).
function mirrorFull() {
  const frames = [];
  const host = {relay, live, metrics: {frames: 0, fulls: 0, patches: 0, unchanged: 0}, clock: () => clock, write: (_viewer, frame) => frames.push(frame)};
  writeFull.call(host, {characterId: 7, wantFull: 'resume'}, null, 'h');
  return JSON.parse(/^data: (.*)$/m.exec(frames[0])[1]);
}
if (scenario === 'A' || scenario === 'B' || scenario === 'C') {
  relay.handle(nativeFull(1, 19)); relay.handle(nativeDelta(2, 40));
  for (const event of forwarded) toClient(event);
  assert.equal(lastX(), 40, 'delta moves the character');
  const before = forwarded.length;
  relay.handle(nativeFull(1, 19));
  if (scenario === 'A') {
    assert.equal(forwarded.length, before, 'relay drops a late full with an older seq');
    assert.deepEqual([live.mirror(7).seq, live.mirror(7).f.x], [2, 40], 'mirror keeps the newer position');
  } else if (scenario === 'B') {
    const full = mirrorFull();
    assert.equal(full.seq, 2, 'mirror-built full carries the mirror seq');
    assert.equal(full.f.x, 40, 'mirror-built full does not move the character back');
    assert.equal(client.handle('full', full), 'full');
    assert.equal(lastX(), 40, 'mirror-built full does not move the character back');
  } else {
    relay.handle(nativeFull(3, 41));
    assert.equal(forwarded.length, before + 1, 'a newer Native full is forwarded');
    toClient(forwarded.at(-1));
    assert.equal(lastX(), 41, 'a newer Native full replaces the position');
  }
} else if (scenario === 'D' || scenario === 'E' || scenario === 'F') {
  const full = (seq, x, epoch, pt) => client.handle('full', {v: 1, t: 'full', cid: 7, epoch, seq, pt, f: {map: 'prontera', x, y: 16}});
  assert.equal(full(1, 19, 'E1', 2000), 'full');
  if (scenario === 'F') {
    assert.equal(full(2, 25, 'E1', 1000), 'full', 'clock went backwards: larger seq with smaller pt');
    assert.equal(lastX(), 25, 'position follows seq, not pt');
    process.exit(0);
  }
  assert.equal(client.handle('delta', {v: 1, t: 'delta', cid: 7, epoch: 'E1', seq: 2, f: {x: 40}}), 'applied');
  assert.equal(lastX(), 40);
  if (scenario === 'D') {
    assert.equal(full(1, 19, 'E1', 2000), 'dup', 'browser drops a full with an older seq');
    assert.equal(lastX(), 40, 'older seq never moves the character back');
  } else if (scenario === 'E') {
    assert.equal(full(1, 31, 'E2', 1), 'full', 'a new epoch restarts the seq');
    assert.equal(lastX(), 31, 'a new epoch replaces the position');
  }
} else throw Error('unknown scenario');
process.exit(0);
`;

async function execute(scenario: string, mutation?: {file: string; from: string; to: string}) {
  const preload = mutation?.file.endsWith('.mjs') ? `import {registerHooks} from 'node:module';
    const mutation=${JSON.stringify(mutation)};
    registerHooks({load(url,context,next){const result=next(url,context);
      if(!url.endsWith(mutation.file))return result;
      const source=String(result.source);
      if(source.split(mutation.from).length!==2)throw Error('MUTATION_TARGET_NOT_UNIQUE');
      return {...result,source:source.replace(mutation.from,mutation.to)};
    }});` : null;
  return run(process.execPath, ['--max-old-space-size=1024', ...(preload ? ['--import=data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--input-type=module', '-e', fixture, root, scenario, ...(mutation ? [JSON.stringify(mutation)] : [])], {
    cwd: root, timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
}

for (const row of ['A', 'B', 'C', 'D', 'E', 'F'])
  it(`position order follows seq: row ${row}`, async () => {
    const result = await execute(row);
    expect(result.stderr).toBe('');
  }, 30_000);

const mutations = [
  {name:'relay-keeps-late-old-full', file:'/pa-notify-relay.mjs', scenario:'A',
    from:'event.seq < channel.seq ||', to:'false ||', assertion:'relay drops a late full with an older seq'},
  {name:'relay-delta-skips-merge', file:'/pa-live-projection.mjs', scenario:'B',
    from:'entry.f = mergeFields(entry.f, event.f);', to:'', assertion:'mirror-built full does not move the character back'},
  {name:'browser-no-old-seq-drop', file:'/state-delta.js', scenario:'D',
    from:'epoch === data.epoch && cid === data.cid && data.seq <= last', to:'epoch === data.epoch && cid === data.cid && false', assertion:'browser drops a full with an older seq'},
  {name:'browser-seq-ignores-epoch', file:'/state-delta.js', scenario:'E',
    from:'epoch === data.epoch && cid === data.cid && data.seq <= last', to:'cid === data.cid && data.seq <= last', assertion:'a new epoch restarts the seq'},
  {name:'mirror-full-uses-old-seq', file:'/state-sse-helpers.mjs', scenario:'B',
    from:'epoch: mirror.epoch, seq: mirror.seq, ts:', to:'epoch: mirror.epoch, seq: mirror.seq - 1, ts:', assertion:'mirror-built full carries the mirror seq'},
  {name:'browser-keeps-position-by-pt', file:'/state-delta.js', scenario:'F',
    from:"if (epoch === data.epoch && cid === data.cid && data.seq <= last) return data.seq === last ? 'full' : 'dup';",
    to:"if (epoch === data.epoch && cid === data.cid && data.seq <= last) return data.seq === last ? 'full' : 'dup'; if (cid === data.cid && epoch === data.epoch && Number(data.pt) < 2000) return 'dup';",
    assertion:'clock went backwards: larger seq with smaller pt'},
];
for (const mutation of mutations) it(`position order mutant killed: ${mutation.name}`, async () => {
  const result = await execute(mutation.scenario, mutation)
    .then(value => ({code:0,stderr:value.stderr}), (error: {code: number; stderr: unknown}) => ({code:error.code,stderr:String(error.stderr)}));
  expect(result.code, 'mutant fails through public behavior').toBe(1);
  expect(result.stderr).toContain('AssertionError [ERR_ASSERTION]');
  expect(result.stderr).toContain(mutation.assertion);
  expect(result.stderr).not.toMatch(/TypeError|ReferenceError|SyntaxError|MUTATION_TARGET_NOT_UNIQUE/);
}, 30_000);
