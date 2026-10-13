import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {beginWindow, collectWindow} from './hunt-r2-native-observer.mjs';
import {supplyCycleFlags, supplyCycleFlagsForLines} from './lib/player-scenario/supply-cycle-recognizer.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hunt-r2-observer-'));
let checks = 0;
const check = fn => { fn(); checks++; };
try {
const cid = 150075;
const line = text => '[Status]: PersistentAgent: ' + text;
const resumed = [line('AUTO_FARM_TARGET cid=150075 target=123'),
  line('AUTO_FARM_ATTACK cid=150075 target=123'),
  line('AUTO_FARM_HIT cid=150075 target=123 hp=100->90 damage=10'),
  line('AUTO_FARM_HIT cid=150075 target=123 hp=90->80 damage=10'),
  line('AUTO_FARM_HIT cid=150075 target=123 hp=80->70 damage=10')];
const m1 = [line('M1_FARM_SUPPLY_ACCEPTED cid=150075 map=pay_fild08'),
  line('SUPPLY_RETURN_TELEPORT_CONFIRMED cid=150075 map=pay_fild08'), ...resumed];
check(() => assert.deepEqual(supplyCycleFlagsForLines(m1, cid), {
  supplyStarted: true, supplyComplete: true, returned: true, blocked: false, hits: 3, targets: 1, attacks: 1}));
const legacy = [line('SUPPLY_STARTED cid=150075'), line('SUPPLY_COMPLETE cid=150075'), ...m1.slice(1)];
check(() => assert.equal(supplyCycleFlagsForLines(legacy, cid).hits, 3));
check(() => assert.equal(supplyCycleFlagsForLines(legacy, cid).supplyComplete, true));
check(() => assert.equal(supplyCycleFlagsForLines([legacy[0], ...legacy.slice(2)], cid).supplyComplete, false));
check(() => assert.equal(supplyCycleFlagsForLines(m1.slice(1), cid).returned, false));
check(() => assert.equal(supplyCycleFlagsForLines([m1[0], ...resumed], cid).hits, 0));
check(() => assert.equal(supplyCycleFlagsForLines([...resumed, ...m1.slice(0, 2)], cid).hits, 0));
check(() => assert.equal(supplyCycleFlagsForLines(m1.map(s => s.replace('150075', '1500750')), cid).supplyStarted, false));
check(() => assert.equal(supplyCycleFlagsForLines(m1.map(s => s.replace('150075', '150034')), cid).supplyStarted, false));
check(() => assert.equal(supplyCycleFlagsForLines(m1.map(s => s.replace('damage=10', 'damage=9')), cid).hits, 0));
check(() => assert.equal(supplyCycleFlagsForLines(m1.filter(s => !s.includes('AUTO_FARM_ATTACK')), cid).hits, 0));
check(() => assert.equal(supplyCycleFlagsForLines([...m1, line('M1_FARM_SUPPLY_ACCEPTED cid=150075')], cid).returned, false));
check(() => assert.equal(supplyCycleFlagsForLines([...m1.slice(0, 1), line('M1_SUPPLY_BLOCKED cid=150075'), ...m1.slice(1)], cid).returned, false));
check(() => assert.deepEqual(supplyCycleFlags(), {supplyStarted: false, supplyComplete: false,
  returned: false, blocked: false, hits: 0, targets: 0, attacks: 0}));
check(() => assert.throws(() => supplyCycleFlagsForLines(m1, 0), /INVALID_CHARACTER/));
  const file = path.join(dir, 'map.log');
  await fs.writeFile(file, 'SUPPLY_COMPLETE cid=150105 old=1\n');
  const capture = await beginWindow(file, 150105);
  const empty = await collectWindow(capture);
  check(() => assert.equal(empty.result, 'NOT_OBSERVED'));
  await fs.appendFile(file, 'SUPPLY_LOW cid=150105 item=501\nSUPPLY_LOW cid=1501050 item=501\nSUPPLY_LOW cid=150034 item=501\nSHOP_BUY_CONFIRMED cid=150105');
  const partial = await collectWindow(capture);
  check(() => assert.deepEqual(partial.lines, ['SUPPLY_LOW cid=150105 item=501']));
  check(() => assert.ok(partial.trailingBytesDeferred > 0));
  check(() => assert.equal(partial.gameplayPass, 'NOT_EVALUATED'));
  await assert.rejects(beginWindow(file, 150105), /LOG_PARTIAL_BASELINE/); checks++;
  await fs.appendFile(file, ' item=501 quantity=1\r\n');
  const complete = await collectWindow(capture);
  check(() => assert.equal(complete.lines.length, 2));
  check(() => assert.equal(complete.supplyCycle.supplyStarted, false));
  check(() => assert.equal(complete.trailingBytesDeferred, 0));
  check(() => assert.ok(complete.lines[1].endsWith('quantity=1')));
  await fs.writeFile(file, '');
  await assert.rejects(collectWindow(capture), /NATIVE_LOG_ROTATED/); checks++;
  const fresh = await beginWindow(file, 150105);
  await fs.appendFile(file, Buffer.alloc(1024 * 1024 + 1, 65));
  await assert.rejects(collectWindow(fresh), /NATIVE_LOG_WINDOW_OVERFLOW/); checks++;
  await assert.rejects(collectWindow({...fresh, identity: {...fresh.identity, ino: -1}}), /NATIVE_LOG_ROTATED/); checks++;
  await assert.rejects(beginWindow(file, 0), /INVALID_CHARACTER/); checks++;
  await assert.rejects(collectWindow({...fresh, offset: -1}), /INVALID_CAPTURE/); checks++;
  console.log('HUNT_R2_NATIVE_OBSERVER_PASS checks=' + checks);
} finally {
  assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith('hunt-r2-observer-'));
  await fs.rm(dir, {recursive: true, force: true});
}
