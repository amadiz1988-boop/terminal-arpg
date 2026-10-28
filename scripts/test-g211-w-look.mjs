// LOOK-CONTRACT §1.2, §4.3, §6.2: expectations are packet-order facts, not another converter.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const tuple = [4008,23,1201,1,0,5016,0,8,2,10,1,0];
const named = {job:4008,hair:23,weapon:1201,shield:1,headBottom:0,headTop:5016,headMid:0,hairColor:8,clothesColor:2,robe:10,sex:1,body:0};
function client() {
  const ctx = vm.createContext({console, setTimeout, clearTimeout, structuredClone});
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), ctx);
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta-view.js'), ctx);
  const app = read('ops/ro-stack/dashboard/app.js');
  vm.runInContext('const mapNames = {};\n' + app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta(')) + '\nglobalThis.merge = mergeDashboardState;', ctx);
  return ctx;
}
test('W-LOOK-01 full projects all twelve named fields and keeps gameplay job separate', () => {
  const ctx = client(), out = ctx.StateDelta.project({look:tuple,job:7},7,null,true);
  assert.deepEqual(plain(out.character.look), named);
  assert.equal(out.character.classId, 7);
});
