import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
// F156 follow-up: with the aux `position` event retired, the only position inputs are Native full (pt = position time) and delta.
// Rule: within one epoch a full whose pt is older than the position already shown never moves the character back;
// a full of another epoch (or a newer pt) always replaces it. Real service + delta client; only transport and timers are replaced.
const fixture = String.raw`
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [root, scenario] = process.argv.slice(1);
const base = pathToFileURL(root + '/');
const {connectServicePush} = await import(new URL('ops/ro-stack/dashboard/service-push.mjs', base));
class Source {
  static instances = [];
  listeners = new Map();
  constructor() { Source.instances.push(this); }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  emit(type, data) { this.listeners.get(type)?.({data: JSON.stringify(data)}); }
  close() {}
}
const states = [], timers = new Map();
let serial = 0;
const control = connectServicePush({characterId: 7, EventSourceImpl: Source, documentImpl: Object.assign(new EventTarget(), {hidden:false}),
  windowImpl: new EventTarget(), newToken: () => 'freshness-token',
  setTimer(fn) {const id = ++serial; timers.set(id, fn); return id;}, clearTimer: id => timers.delete(id),
  onState: (state, meta) => states.push({state, meta})});
const source = Source.instances[0];
const full = (seq, f, epoch, pt) => source.emit('full', {v:1,cid:7,seq,epoch,f,pt});
const shown = () => states.at(-1).state.derived;
try {
  full(1, {map:'prontera',x:19,y:16}, 'e1', 100);
  assert.equal(shown().playerX, 19);
  if (scenario === 'newer-then-older') {
    full(2, {map:'prontera',x:25,y:26}, 'e1', 200);
    assert.equal(shown().playerX, 25, 'a newer full moves the character');
    full(3, {map:'prontera',x:19,y:16}, 'e1', 100);
    assert.equal(shown().playerX, 25, 'same-epoch older full retains the fresher Native position');
    assert.equal(shown().playerY, 26);
  } else if (scenario === 'new-epoch') {
    full(2, {map:'prontera',x:25,y:26}, 'e1', 200);
    full(3, {map:'prontera',x:31,y:32}, 'e2', 50);
    assert.equal(shown().playerX, 31, 'a new epoch replaces the position even with an older pt');
    assert.equal(shown().playerY, 32);
  } else throw Error('unknown scenario');
} finally {control.stop();}
`;

async function execute(scenario: string, preload?: string) {
  return run(process.execPath, ['--max-old-space-size=1024', ...(preload ? ['--import=' + preload] : []),
    '--input-type=module', '-e', fixture, root, scenario], {
    cwd: root, timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
}

for (const scenario of ['newer-then-older', 'new-epoch'])
  it(`full freshness public behavior: ${scenario}`, async () => {
    const result = await execute(scenario);
    expect(result.stderr).toBe('');
  }, 30_000);

const mutations = [
  {name:'drop-pt-comparison', file:'/state-delta.js', scenario:'newer-then-older',
    from:'!(pt >= positionAt)', to:'false',
    assertion:'same-epoch older full retains the fresher Native position'},
  {name:'keep-regardless-of-pt', file:'/state-delta.js', scenario:'newer-then-older',
    from:'!(pt >= positionAt)', to:'true',
    assertion:'a newer full moves the character'},
  {name:'drop-position-memory', file:'/state-delta.js', scenario:'newer-then-older',
    from:'const keep = positionAt !== null &&', to:'const keep = false &&',
    assertion:'same-epoch older full retains the fresher Native position'},
  {name:'ignore-epoch-in-keep', file:'/state-delta.js', scenario:'new-epoch',
    from:'epoch === data.epoch && sameMap', to:'sameMap',
    assertion:'a new epoch replaces the position even with an older pt'},
  {name:'service-skips-full-reset', file:'/service-push.mjs', scenario:'newer-then-older',
    from:"meta.type === 'full' ? client.authoritative(partial) : partial", to:'partial',
    assertion:'same-epoch older full retains the fresher Native position'},
];
for (const mutation of mutations) it(`full freshness in-memory mutant killed: ${mutation.name}`, async () => {
  const preload = `import {registerHooks} from 'node:module';
    const mutation=${JSON.stringify(mutation)};
    registerHooks({load(url,context,next){const result=next(url,context);
      if(!url.endsWith(mutation.file))return result;
      const source=String(result.source);
      if(source.split(mutation.from).length!==2)throw Error('MUTATION_TARGET_NOT_UNIQUE');
      return {...result,source:source.replace(mutation.from,mutation.to)};
    }});`;
  const result = await execute(mutation.scenario, 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'))
    .then(value => ({code:0,stderr:value.stderr}), error => ({code:error.code,stderr:String(error.stderr)}));
  expect(result.code, 'mutant fails through public behavior').toBe(1);
  expect(result.stderr).toContain('AssertionError [ERR_ASSERTION]');
  expect(result.stderr).toContain(mutation.assertion);
  expect(result.stderr).not.toMatch(/TypeError|ReferenceError|SyntaxError|MUTATION_TARGET_NOT_UNIQUE/);
}, 30_000);
