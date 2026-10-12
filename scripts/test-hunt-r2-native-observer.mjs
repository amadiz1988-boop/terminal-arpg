import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {beginWindow, collectWindow} from './hunt-r2-native-observer.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hunt-r2-observer-'));
let checks = 0;
const check = fn => { fn(); checks++; };
try {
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
