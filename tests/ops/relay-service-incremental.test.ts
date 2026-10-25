import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
// Real service + delta client; replace only browser transport and timer boundaries.
// PLAN ①a/e: an unrelated Native fact must not rebuild the inventory presentation.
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
const states = [], positions = [], timers = new Map();
let serial = 0;
const options = {characterId: 7, EventSourceImpl: Source, documentImpl: Object.assign(new EventTarget(), {hidden:false}),
  windowImpl: new EventTarget(), newToken: () => 'incremental-token',
  setTimer(fn) {const id = ++serial; timers.set(id, fn); return id;}, clearTimer: id => timers.delete(id),
  onState: (state, meta) => states.push({state, meta}), onPosition: value => positions.push(value)};
const control = connectServicePush(options);
const source = Source.instances[0];
const full = (seq, f, epoch = 'e1', extra = {}) => source.emit('full', {v:1,cid:7,seq,epoch,f,...extra});
const delta = (seq, f) => source.emit('delta', {v:1,cid:7,seq,epoch:'e1',f});
const current = () => states.at(-1).state;
try {
  if (scenario === 'inventory') {
    full(1, {map:'prontera',x:19,y:16,inv:{gen:4,d:[{i:0,id:501,n:3,eq:0,category:'consumable',name:'Red Potion'}]}});
    const inventory = current().inventory, slot = inventory[0];
    delta(2, {hp:[80,100]});
    assert.strictEqual(current().inventory, inventory, 'unrelated delta retains inventory array reference');
    assert.strictEqual(current().inventory[0], slot, 'unrelated delta retains inventory slot reference');
    assert.strictEqual(current().derived.inventory, inventory, 'derived inventory shares unchanged array');
    assert.equal(current().derived.hp, 80);
    assert.equal(current().inventory[0].name, 'Red Potion');
    delta(3, {inv:{gen:5,d:[{i:0,id:501,n:2,eq:0}]}});
    assert.equal(current().inventory[0].amount, 2);
    assert.equal(current().inventory[0].name, 'Red Potion', 'compact slot retains catalog facts');
    assert.equal(current().inventory[0].usable, true);
    assert.equal(current().inventory[0].inventoryGeneration, 5);
    assert.strictEqual(current().inventory, current().derived.inventory);
    delta(4, {inv:{gen:6,d:[{i:0,id:501,n:0,eq:0}]}});
    assert.deepEqual(current().inventory, [], 'zero-amount slot is removed');
    delta(5, {inv:{gen:7,d:[{i:1,id:501,n:1,eq:0}]}});
    assert.equal(current().inventory[0].name, 'Red Potion', 'catalog survives an emptied bag');
    full(6, {inv:{gen:8,d:[]}});
    assert.deepEqual(current().inventory, [], 'Native full replaces the whole bag');
  } else if (scenario === 'removed') {
    full(1, {map:'prontera',x:19,y:16});
    const before = current();
    assert.equal(before.automationControllerEpoch, 'e1');
    source.emit('gone', {v:1,cid:7,epoch:'e1',seq:2,r:'NOT_RESIDENT'});
    assert.equal(Object.hasOwn(current(), 'automationControllerEpoch'), false, 'gone removes controller epoch path');
    assert.equal(before.automationControllerEpoch, 'e1', 'removed path does not mutate previous state');
    assert.equal(Object.hasOwn(current(), 'removed'), false, 'merge instructions are not presentation state');
  } else if (scenario === 'same-epoch-reset' || scenario === 'new-epoch-reset') {
    full(1, {map:'prontera',x:19,y:16});
    const before = current();
    full(2, {map:'payon',hp:[50,100]}, scenario === 'new-epoch-reset' ? 'e2' : 'e1',
      {state:{character:{charId:7,map:'cold-map',x:99,y:98},derived:{map:'cold-map',playerX:99,playerY:98}}});
    assert.equal(current().derived.map, 'payon');
    assert.equal(Object.hasOwn(current().derived, 'playerX'), false, 'full clears absent Native x');
    assert.equal(Object.hasOwn(current().derived, 'playerY'), false, 'full clears absent Native y');
    assert.equal(Object.hasOwn(current().character, 'x'), false);
    assert.equal(Object.hasOwn(current().character, 'y'), false);
    assert.equal(before.derived.playerX, 19, 'full reset leaves prior state immutable');
    assert.equal(positions.at(-1).x, undefined);
    full(3, {}, 'e3');
    assert.equal(Object.hasOwn(current().derived, 'map'), false, 'full clears absent Native map');
  } else if (scenario === 'fresh-position') {
    full(1, {map:'prontera',x:19,y:16}, 'e1', {pt:100});
    source.emit('position', {characterId:7,map:'prontera',x:25,y:26,sentAt:200});
    full(2, {map:'prontera',x:19,y:16}, 'e1', {pt:100});
    assert.equal(current().derived.playerX, 25, 'same-epoch older full retains fresher Native position');
    assert.equal(current().derived.playerY, 26);
    assert.equal(positions.at(-1).x, 25);
    full(3, {map:'prontera',x:31,y:32}, 'e2', {pt:50});
    assert.equal(current().derived.playerX, 31, 'new epoch may reset Native position');
  } else if (scenario === 'poc') {
    control.stop();
    await import(new URL('ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js', base));
    const adapter = globalThis.minimapLiveReadonlyAdapter.createLiveReadOnlyAdapter(options);
    try {
      await adapter.start(7);
      const live = Source.instances.at(-1);
      live.emit('full', {v:1,cid:7,epoch:'e1',seq:1,f:{map:'prontera',x:19,y:16}});
      assert.equal(adapter.getState().available, true);
      live.emit('full', {v:1,cid:7,epoch:'e2',seq:1,f:{map:'payon'}});
      assert.equal(adapter.getState().available, false, 'POC new epoch missing coordinates is not live');
      assert.equal(adapter.getState().status, 'LOADING');
      live.emit('delta', {v:1,cid:7,epoch:'e2',seq:2,f:{x:7,y:8}});
      assert.equal(adapter.getState().available, true);
      assert.equal(adapter.getState().player.x, 7);
    } finally {adapter.stop();}
  } else throw Error('unknown scenario');
} finally {control.stop();}
`;

async function execute(scenario: string, preload?: string) {
  return run(process.execPath, ['--max-old-space-size=1024', ...(preload ? ['--import=' + preload] : []),
    '--input-type=module', '-e', fixture, root, scenario], {
    cwd: root, timeout: 20_000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
}

for (const scenario of ['inventory', 'removed', 'same-epoch-reset', 'new-epoch-reset', 'fresh-position', 'poc'])
  it(`service incremental public behavior: ${scenario}`, async () => {
    const result = await execute(scenario);
    expect(result.stderr).toBe('');
  }, 30_000);

const mutations = [
  {name:'delta-reclones-inventory', scenario:'inventory',
    from:"meta.type === 'full' ? client.authoritative(partial) : partial", to:'client.authoritative(partial)',
    assertion:'unrelated delta retains inventory array reference'},
  {name:'ignore-removed-paths', scenario:'removed',
    from:'for (const path of removed ?? [])', to:'for (const path of [])',
    assertion:'gone removes controller epoch path'},
  {name:'keep-obsolete-coordinates', scenario:'poc',
    from:"if (meta.type === 'full') {", to:'if (false) {',
    assertion:'POC new epoch missing coordinates is not live'},
  {name:'discard-full-position-freshness', scenario:'fresh-position',
    from:"meta.type === 'full' ? client.authoritative(partial) : partial", to:'partial',
    assertion:'same-epoch older full retains fresher Native position'},
];
for (const mutation of mutations) it(`service incremental in-memory mutant killed: ${mutation.name}`, async () => {
  const preload = `import {registerHooks} from 'node:module';
    const mutation=${JSON.stringify(mutation)};
    registerHooks({load(url,context,next){const result=next(url,context);
      if(!url.endsWith('/service-push.mjs'))return result;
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
  console.log(`INCREMENTAL_MUTATION_KILLED ${mutation.name}`);
}, 30_000);
