import test from 'node:test';
import assert from 'node:assert/strict';
import {sealSeaRiser} from '../ops/ro-stack/dashboard/odin-ship-draw.mjs';
const geo = {file:'sea.707a1f9335e4c4c9.bin.gz', stride:28, at:140};
function fixture() {
  const data = new ArrayBuffer(168), v = new DataView(data);
  for (let p=0; p<data.byteLength; p+=28) {
    v.setInt16(p, p===56 ? -2534 : -2535, true);
    v.setInt16(p+4, p===84 ? 2056 : 2055, true);
    v.setUint16(p+20, p===112 ? 25865 : p===28 ? 25875 : 25864, true);
  }
  return data;
}
test('only the two affected bottom UVs change, not positions, other surfaces or indices', () => {
  const data=fixture(), expected=data.slice(0), v=new DataView(expected);
  for (const offset of [20,48]) v.setUint16(offset,818*32,true);
  sealSeaRiser(data,geo);
  assert.deepEqual(data,expected);
});
test('other models and layouts are untouched', () => {
  for (const other of [{file:'air.bin.gz'},{stride:32}]) {
    const data=fixture();
    sealSeaRiser(data,{...geo,...other});
    assert.deepEqual(data,fixture());
  }
});
test('context recovery is idempotent', () => {
  const data=fixture();
  sealSeaRiser(data,geo);
  const once=data.slice(0);
  sealSeaRiser(data,geo);
  assert.deepEqual(data,once);
});
