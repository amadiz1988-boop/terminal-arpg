import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import * as producer from '../../../scripts/lib/ro-appearance-pack.mjs';
import * as consumer from '../../../scripts/lib/ro-appearance-consumer.mjs';
import * as inventoryApi from '../../../scripts/lib/ro-appearance-inventory.mjs';
import { assembleShards } from '../../../scripts/lib/ro-appearance-shards.mjs';
import { input } from './ro-appearance-r3-dir-case.mjs';
const client = producer.sha256('r4 public contract');
const enc = b => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
async function temporary(run) { const dir = mkdtempSync(join(tmpdir(), 'r4-case-')); try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); } }
export async function exceptionCase() {
  return temporary(async dir => {
    const data = input(true), built = producer.buildAppearance({ out: dir, client, assets: [{ kind: 'head', id: 1, sex: 'male', key: 'head:1:male', ...data }], deferIndexes: true });
    assert.equal(producer.LIMITS.objEncMax, 262144);
    assert.equal(built.exceptions.length, 2);
    assert.deepEqual(built.exceptions.map(e => e.key), ['head:1:male:stand|6', 'head:1:male:stand|7']);
    for (const row of built.exceptions) { assert(row.enc > 262144 && row.enc <= 524288); assert.equal(readFileSync(join(dir, row.obj + '.br')).length, row.enc); }
    assert.deepEqual(built.splits, { packs: 1, groups: 1, directions: 8 });
    const assembled = assembleShards({ out: dir, parts: [built], client });
    const loaded = await consumer.readAppearance(dir, assembled.rootRel);
    assert.equal(loaded.objects.size, 11);
    assert.equal(loaded.decodedBytes, [...loaded.objects.values()].reduce((s, o) => s + o.dec, 0));
    const writer = producer.makeWriter({ out: dir });
    for (const group of [undefined, ['stand']]) {
      const pack = producer.makePack(data.spr, data.act, group);
      assert(enc(pack.bytes) > 262144);
      assert.throws(() => writer.put(`obj/${producer.sha256(pack.bytes).slice(0, 16)}.rap`, pack.bytes), /encoded/);
    }
    // Same high-entropy direction, enlarged beyond the absolute 512 KiB ceiling.
    const h = Buffer.from([83,80,1,2,0,0,9,0]), parts = [h]; let seed = 1931;
    for (let n = 0; n < 9; n++) {
      const fh = Buffer.alloc(4); fh.writeUInt16LE(400); fh.writeUInt16LE(400,2);
      const pixels = Buffer.alloc(640000); for (let p = 0; p < pixels.length; p++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[p] = seed & 255; }
      parts.push(fh,pixels);
    }
    const huge = producer.makePack(Buffer.concat(parts), data.act, ['stand'], undefined, 0);
    assert(enc(huge.bytes) > 524288);
    assert.throws(() => writer.put(`obj/${producer.sha256(huge.bytes).slice(0,16)}.rap`, huge.bytes), /encoded/);
  });
}
export async function rootCase() {
  return temporary(async dir => {
    const hairMap = { M: { 0: 2, 2: 1, 42: 42 }, F: { 0: 2, 2: 4, 42: 42 } };
    const built = producer.buildAppearance({ out: dir, client, assets: [], hairMap });
    const loaded = await consumer.readAppearance(dir, built.rootRel);
    assert.equal(loaded.root.schema, 'ro-appearance-root-v2');
    assert.equal(consumer.lookupHairStyle(loaded.root, 'male', 2), 1);
    assert.equal(consumer.lookupHairStyle(loaded.root, 'female', 2), 4);
    assert.equal(consumer.lookupHairStyle(loaded.root, 'male', 0), 2);
    assert.equal(consumer.lookupHairStyle(loaded.root, 'female', 42), 42);
    assert.equal(consumer.lookupHairStyle(loaded.root, 'female', 99), undefined);
    const write = root => { const bytes=Buffer.from(JSON.stringify(root)), rel=`root.${producer.sha256(bytes).slice(0,16)}.json`; producer.makeWriter({out:dir}).put(rel,bytes); return rel; };
    const invalid = [ { M: {} }, { M: {}, F: {}, X: {} }, { M: [], F: {} }, { M: { '-1': 2 }, F: {} }, { M: {}, F: { '01': 1 } }, { M: { 1: 0 }, F: {} }, { M: {}, F: { 1: '2' } }, { 1: 1 } ];
    for (const map of invalid) await assert.rejects(consumer.readAppearance(dir, write({...loaded.root,hairMap:map})), /hairMap/);
    const v1={...loaded.root,schema:'ro-appearance-root-v1',hairMap:{0:2,2:1}};
    assert.equal((await consumer.readAppearance(dir,write(v1))).root.schema,'ro-appearance-root-v1');
    await assert.rejects(consumer.readAppearance(dir,write({...v1,hairMap})),/hairMap/);
    await assert.rejects(consumer.readAppearance(dir,write({...v1,schema:'ro-appearance-root-v2'})),/hairMap/);
  });
}
export async function g5Case() {
  // Shapes and values are copied from G1, HairIndexTable.js:13,16; the higher IDs are literal Client style IDs.
  const inventory = { hairMap: { male:[2,2,1,7,5,4,3,6,8,9,10,12,11], female:[2,2,4,7,1,5,3,6,12,10,9,11,8] }, categories:{body:{records:[]},hair:{records:[]}},paletteCounts:{body:[],hair:[]} };
  for (const sex of ['male','female']) for (let style=1;style<=42;style++) {
    inventory.categories.hair.records.push({style,sex,complete:true,files:[`${style}-${sex}.act`,`${style}-${sex}.spr`]});
    inventory.paletteCounts.hair.push({style,sex,colors:[0,1,2,3,4,5,6,7,8],externalPalFiles:Array.from({length:9},(_,c)=>`${style}-${sex}_${c}.pal`)});
  }
  inventory.categories.body.records.push({jobId:4114,jobKey:'ninja:cash-mount',sex:'male',complete:true,files:['두꺼비닌자_남.act','두꺼비닌자_남.spr']});
  inventory.paletteCounts.body.push({jobKey:'ninja:cash-mount',sex:'male',colors:[0,1],externalPalFiles:['두꺼비닌자_남_0.pal','두꺼비닌자_남_1.pal']});
  const maps = inventoryApi.inventoryMaps(inventory);
  assert.equal(maps.jobMap[4114],'ninja_cash_mount'); assert.equal(maps.hairMap.M[2],1); assert.equal(maps.hairMap.F[2],4); assert.equal(maps.hairMap.M[0],2); assert.equal(maps.hairMap.F[42],42);
  const calls=[], data=input(), pal=Buffer.alloc(1024); pal[4]=11; pal[7]=255;
  const source=path=>{calls.push(path);return path.endsWith('.act')?data.act:path.endsWith('.spr')?data.spr:pal;};
  const hairs=inventoryApi.selectColorAssets('hair',inventory.categories.hair.records,inventory,source);
  assert.equal(hairs.length,756); assert.equal(calls.length,0,'source loading stays lazy');
  for (const asset of hairs) { const loaded=asset.load(); assert.equal(loaded.palette,asset.color===0?undefined:pal); }
  assert.equal(calls.filter(p=>p.endsWith('.pal')).length,672,'zero is embedded; 84×8 external PAL inputs');
  const bodies=inventoryApi.selectColorAssets('body',inventory.categories.body.records,inventory,source);
  assert.equal(bodies.length,2); bodies[1].load(); assert(calls.includes('두꺼비닌자_남.spr')); assert(calls.includes('두꺼비닌자_남_1.pal'));
  // An indexed one-pixel source makes the palette's RGBA identity independently observable.
  const spr=Buffer.concat([Buffer.from([83,80,1,2,1,0,0,0,1,0,1,0,1,0,1]),Buffer.alloc(1024)]); spr[spr.length-1020]=3;
  const act=Buffer.from(data.act); for(let a=0;a<40;a++){act.writeInt32LE(0,16+a*92+48);act.writeInt32LE(0,16+a*92+72);}
  await temporary(async dir=>{
    const assets=[0,1].map(color=>({kind:'hair',id:1,sex:'male',color,spr,act,palette:color?pal:undefined}));
    const built=producer.buildAppearance({out:dir,client,assets,hairMap:maps.hairMap}),loaded=await consumer.readAppearance(dir,built.rootRel);
    const colors=[...loaded.shards.values()][0].entries['1-male'];
    assert.notEqual(colors[0].stand.obj,colors[1].stand.obj);
    assert.equal(loaded.objects.get(colors[0].stand.obj).sprite.frames[0].rgba[0],3);
    assert.equal(loaded.objects.get(colors[1].stand.obj).sprite.frames[0].rgba[0],11);
    assert.equal(loaded.decodedBytes,32,'two colours × four groups × four pixel bytes');
    assert.equal((await consumer.readAppearance(dir,built.rootRel)).decodedBytes,loaded.decodedBytes);
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){const mode=process.argv[2];await ({exception:exceptionCase,root:rootCase,g5:g5Case}[mode])();console.log('R4_PUBLIC_CASE_PASS '+mode);}
