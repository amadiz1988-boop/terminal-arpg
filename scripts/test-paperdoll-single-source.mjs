// G8L-211 W-LOOK W4 (DESIGN g211-costume-paperdoll v5 §3.2.4, §6.2): the game paperdoll has one source, the pushed model
// lastState (no copy in characterShowcase, no optimistic value). Real app.js path under node:vm: Native frames through the
// real delta client -> applyPushed -> applyStateBody -> renderPaperdoll; the item double click and its confirm/rollback;
// the rAF loop; the garment layers in 8 directions. Fake static files hold the costume View json/PNG contract.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { costumeAction, costumeRoutes, headView, plain, read, robeView, settle, showcaseManifest } from './lib/look-fixtures.mjs';
import { bagRow, createPaperdollApp } from './lib/paperdoll-app-rig.mjs';

// 2234 normal head top (View 17), 5001 normal head mid (View 30), 20516 costume head top (View 900), 20700 costume robe (View 23).
const CATALOG = { 2234: 17, 5001: 30, 20516: 900, 20700: 23 };
const MANIFEST = showcaseManifest({ headTop: { 2234: true }, headMid: { 5001: true } });
const ROUTES = costumeRoutes({ head: { 900: null }, robe: { 23: { 'novice-male': null } } });
const BODY = { character: { charId: 7, name: 'T', classId: 0, sex: 'M', hair: 1, hairColor: 0 }, derived: {},
  inventory: [bagRow(0, 2234, { equipTarget: 256 }), bagRow(1, 5001, { equipTarget: 512 })], equipment: [] };
const slot = (i, id, eq = 0) => ({ i, id, n: 1, eq });

async function rig(options = {}) {
  const r = createPaperdollApp({ routes: ROUTES, manifest: MANIFEST, catalog: CATALOG, ...options });
  await r.ready();
  r.c.applyStateBody(structuredClone(BODY));
  r.full({ inv: { gen: 1, d: [slot(0, 2234), slot(1, 5001)] }, equip: [], lk: [0, 0, 0, 0] });
  r.click('equipment');
  await settle(12);
  return r;
}
const history = (r, id) => r.dom.writes.history.get(`#${id}`) ?? [];
const everPainted = (r, needle) => [...r.dom.writes.history.values()].flat().some((value) => value.includes(needle));
const itemNode = (r, inventoryIndex) => ({
  dataset: { action: 'equip', category: 'equipment', inventoryIndex: String(inventoryIndex), itemKey: '', binId: '', name: '' },
  classList: { add() {}, remove() {} }, textContent: '',
});
const dblclick = (r, node) => r.documentListeners.dblclick({ target: { closest: () => node } });
// POSTs answered by the test, in order.
function controlledApi(r) {
  const calls = [];
  r.c.__api = () => new Promise((resolve, reject) => calls.push({ resolve, reject }));
  return calls;
}

test('W4 a delta carrying only lk: the model look is new, the doll reloads once and paints the new View, .equip-slot untouched', async () => {
  const r = await rig();
  const loads = r.counters.rigLoads;
  r.delta({ lk: [900, 0, 0, 0], equip: [] });
  await settle(16);
  assert.deepEqual(plain(r.c.RoPaperdollFit.paperdollInput?.(r.c.lastState)?.character?.look), { top: 900, mid: 0, low: 0, robe: 0 });
  assert.equal(r.counters.rigLoads - loads, 1, 'one rig load for the new look');
  r.frame(100);
  assert.match(r.layer('paperdollHeadFrontLayer'), /head-900-male-stand/);
  const again = r.counters.rigLoads;
  r.delta({ hp: [9, 10] });
  r.delta({ lk: [900, 0, 0, 0] });
  await settle(10);
  assert.equal(r.counters.rigLoads, again, 'the same look again: 0 reloads');
});

test('W4 the same lk delta while the chat box has focus still repaints the doll', async () => {
  const r = await rig();
  r.c.document.activeElement = r.dom.$('#chatInput');
  r.delta({ lk: [900, 0, 0, 0] });
  await settle(16);
  r.frame(100);
  assert.match(r.layer('paperdollHeadFrontLayer'), /head-900-male-stand/);
});

test('W4 the rAF paints only the preloaded rig: a model change not preloaded yet keeps the last frame', async () => {
  const r = await rig();
  r.frame(50);
  // The model gains a worn head top without a preload (W6-B: the scheduler flushes the paperdoll cell a frame later).
  r.c.lastState = { ...r.c.lastState, equipment: [{ itemId: 2234, equipMask: 256, slot: 'headTop', inventoryIndex: 0 }] };
  r.frame(66);
  assert.ok(!everPainted(r, 'top-2234'), 'a frame painted sheets that were never preloaded');
  r.c.renderPaperdoll();
  await settle(12);
  r.frame(83);
  assert.match(r.layer('paperdollHeadFrontLayer'), /top-2234-male-stand/, 'painted once its preload landed');
});

test('W4 a job delta alone reloads the doll once (the body changes)', async () => {
  const r = await rig();
  const loads = r.counters.rigLoads;
  r.delta({ job: 1 });
  await settle(10);
  assert.equal(r.counters.rigLoads - loads, 1);
});

test('W4 optimistic equip: 0 doll reloads when sent, 1 when the push arrives; REJECTED: 0 from start to end', async () => {
  const r = await rig();
  const calls = controlledApi(r);
  const loads = r.counters.rigLoads;
  const action = dblclick(r, itemNode(r, 0));
  await settle(4);
  assert.equal(r.counters.rigLoads, loads, 'sent: the doll waits for the push');
  assert.ok(!everPainted(r, 'top-2234'), 'nothing painted from the optimistic row');
  calls[0].resolve({ ok: true });
  await settle(4);
  r.delta({ inv: { gen: 2, d: [slot(0, 2234, 256)] }, equip: [[256, 2234, 0]], lk: [17, 0, 0, 0] });
  await action;
  await settle(10);
  assert.equal(r.counters.rigLoads - loads, 1, 'the push reloads once');
  r.frame(200);
  assert.match(r.layer('paperdollHeadFrontLayer'), /top-2234-male-stand/);

  const rejected = await rig();
  const rejectCalls = controlledApi(rejected);
  const rejectLoads = rejected.counters.rigLoads;
  const rejectedAction = dblclick(rejected, itemNode(rejected, 1));
  await settle(4);
  rejectCalls[0].reject(Object.assign(new Error('rejected'), { status: 409 }));
  await rejectedAction;
  await settle(10);
  rejected.frame(300);
  assert.equal(rejected.counters.rigLoads, rejectLoads, 'REJECTED: the doll never moved');
  assert.ok(!everPainted(rejected, 'mid-5001'), 'the rejected item was never painted');
});

test('W4 two in flight (A head top, B head mid): A\'s delta, A\'s receipt, an HP delta -> no B anywhere; B rejected -> doll unchanged', async () => {
  const r = await rig();
  const calls = controlledApi(r);
  const a = dblclick(r, itemNode(r, 0));
  await settle(2);
  const b = dblclick(r, itemNode(r, 1));
  await settle(2);
  const noB = (label) => {
    assert.ok(!(r.c.lastState.equipment ?? []).some((item) => Number(item.itemId) === 5001), `${label}: B in lastState.equipment`);
    assert.ok(!everPainted(r, 'mid-5001'), `${label}: B painted`);
  };
  noB('both sent');
  r.delta({ inv: { gen: 2, d: [slot(0, 2234, 256)] }, equip: [[256, 2234, 0]], lk: [17, 0, 0, 0] });
  await settle(8);
  noB("A's equip delta");
  calls[0].resolve({ ok: true });
  await a;
  await settle(8);
  noB("A's receipt");
  r.delta({ hp: [8, 10] });
  await settle(8);
  r.frame(400);
  noB('HP delta');
  assert.match(r.layer('paperdollHeadFrontLayer'), /top-2234-male-stand/);
  const loads = r.counters.rigLoads;
  calls[1].reject(Object.assign(new Error('rejected'), { status: 409 }));
  await b;
  await settle(8);
  r.delta({ hp: [7, 10] });
  await settle(8);
  r.frame(500);
  noB('B rejected');
  assert.equal(r.counters.rigLoads, loads, 'B rejected: no reload');
  assert.ok((r.c.lastState.equipment ?? []).some((item) => Number(item.itemId) === 2234), 'A is still worn in the model');
  assert.match(r.layer('paperdollHeadFrontLayer'), /top-2234-male-stand/);
});

test('W4 confirmEquipment: only the confirmed item changes; a worn item at an overlapping mask is removed; others untouched', () => {
  const c = vm.createContext({});
  vm.runInContext(read('ops/ro-stack/dashboard/item-optimistic.js'), c);
  const confirm = c.GhostIslandItemOptimistic.confirmEquipment;
  assert.equal(typeof confirm, 'function', 'GhostIslandItemOptimistic.confirmEquipment');
  const top = { itemId: 2234, equipMask: 256, inventoryIndex: 0 }, mid = { itemId: 5001, equipMask: 512, inventoryIndex: 1 };
  const oldTop = { itemId: 2220, equipMask: 256, inventoryIndex: 5 }, armor = { itemId: 2301, equipMask: 16, inventoryIndex: 3 };
  const byIndex = (index) => (item) => item.inventoryIndex === index;
  assert.deepEqual(plain(confirm([oldTop, armor], byIndex(0), top)), [armor, top], 'the old head top is taken off');
  assert.deepEqual(plain(confirm([armor], byIndex(0), { itemId: 2240, equipMask: 256 | 512, inventoryIndex: 0 }).length), 2);
  assert.deepEqual(plain(confirm([top, mid, armor], byIndex(1), null)), [top, armor], 'unequip removes only it');
  assert.deepEqual(plain(confirm([armor], byIndex(1), mid)), [armor, mid], 'no other in-flight row is added');
  const frozen = Object.freeze([armor]);
  assert.deepEqual(plain(confirm(frozen, byIndex(0), top)), [armor, top], 'input not mutated');
});

test('W4 garment in 8 directions: the robe sheet goes to garmentBack or garmentFront per direction; hidden with equipment display off', async () => {
  const r = await rig();
  r.delta({ lk: [0, 0, 0, 23], equip: [[8192, 20700, 0]] });
  await settle(16);
  const front = new Set([2, 3, 4, 5, 6]); // the fixture View json's frontDirections
  for (let direction = 0; direction < 8; direction += 1) {
    r.c.characterShowcase.direction = direction;
    r.c.renderCharacterShowcase(1000 + direction);
    const back = r.layer('paperdollGarmentBackLayer'), fore = r.layer('paperdollGarmentFrontLayer');
    if (front.has(direction)) { assert.match(fore, /robe-23-novice-male-stand/, `dir ${direction} front`); assert.equal(back, '', `dir ${direction} back empty`); }
    else { assert.match(back, /robe-23-novice-male-stand/, `dir ${direction} back`); assert.equal(fore, '', `dir ${direction} front empty`); }
  }
  const html = read('ops/ro-stack/dashboard/index.html');
  for (const id of ['paperdollGarmentBackLayer', 'paperdollGarmentFrontLayer'])
    assert.match(html, new RegExp(`id="${id}" class="paperdoll-layer paperdoll-equipment-layer"`), id);
  const order = ['paperdollHairBackLayer', 'paperdollShieldBackLayer', 'paperdollGarmentBackLayer', 'paperdollBodyLayer', 'paperdollGarmentFrontLayer',
    'paperdollShieldFrontLayer'].map((id) => html.indexOf(`id="${id}"`));
  assert.deepEqual([...order].sort((x, y) => x - y), order, 'garmentBack after hair/shield back, before body; garmentFront after body');
  assert.match(read('ops/ro-stack/dashboard/styles.css'), /\.hide-showcase-equipment \.paperdoll-equipment-layer/);
});

test('W4 rv1 MAJOR-1: a bow wielder\'s attack shows the costume (the doll also loads bowAttack)', async () => {
  const head = headView(900, 3);
  for (const sex of ['male', 'female']) head.layers[sex].bowAttack = costumeAction(`head-900-${sex}-bowAttack`, 77);
  const r = await rig({ routes: costumeRoutes({ head: { 900: head } }) });
  r.delta({ lk: [900, 0, 0, 0] });
  await settle(16);
  assert.equal(r.c.CostumeSprites.peek('head', 900, 'male', 'bowAttack').state, 'ready', 'bowAttack requested and loaded');
  const input = r.c.RoPaperdollFit.paperdollInput(r.c.lastState);
  const layers = r.c.currentShowcaseLayers(input);
  const bow = [{ slot: 'rightHand', weaponType: 'bow' }];
  assert.match(r.c.showcaseAsset(layers.headTop, 'attack', bow)?.src ?? '', /head-900-male-bowAttack/);
});

test('W4 rv1 MINOR-4: a split garment entry (backSrc/frontSrc, no src) is drawn in both garment layers', async () => {
  const split = robeView(23, 'novice-male', 5);
  for (const entry of Object.values(split.layers['novice-male'])) {
    entry.backSrc = entry.src.replace(/\.([0-9a-f]{16})\.png$/, '-back.$1.png');
    entry.frontSrc = entry.src.replace(/\.([0-9a-f]{16})\.png$/, '-front.$1.png');
    delete entry.src; delete entry.frontDirections;
  }
  const r = await rig({ routes: costumeRoutes({ robe: { 23: { 'novice-male': split } } }) });
  r.delta({ lk: [0, 0, 0, 23], equip: [[8192, 20700, 0]] });
  await settle(16);
  r.frame(900);
  assert.match(r.layer('paperdollGarmentBackLayer'), /robe-23-novice-male-stand-back/);
  assert.match(r.layer('paperdollGarmentFrontLayer'), /robe-23-novice-male-stand-front/);
});

test('W4 static: no copy of the character or the equipment in characterShowcase; the doll reads lastState only', () => {
  const app = read('ops/ro-stack/dashboard/app.js');
  assert.equal((app.match(/characterShowcase\.(character|equipment)\b/g) ?? []).length, 0, 'characterShowcase.character/.equipment');
  const block = app.slice(app.indexOf('const characterShowcase = {'), app.indexOf('};', app.indexOf('const characterShowcase = {')));
  assert.ok(!/\b(character|equipment):/.test(block), 'characterShowcase holds no character/equipment field');
  for (const name of ['renderPaperdoll', 'preloadCharacterShowcase', 'renderCharacterShowcase']) {
    const body = app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))?.[0] ?? assert.fail(`ANCHOR:${name}`);
    for (const word of ['selectionShowcase', 'savedLook', 'equippedItemEntries', 'inventoryItems']) assert.ok(!body.includes(word), `${name}: ${word}`);
  }
  assert.ok(!/RoPaperdollFit\?\.jobChanged|jobChanged\(/.test(app), 'jobChanged is gone with the copy');
});
