import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../../scripts/lib/ro-appearance-contract-case.mjs';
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
    const sharedAct = Buffer.from(data.act);
    for (let a = 0; a < 40; a++) sharedAct.writeInt32LE(6, 16 + a * 92 + 48);
    for (const group of [undefined, ['stand']]) {
      const pack = producer.makePack(data.spr, sharedAct, group);
      assert(enc(pack.bytes) > 262144 && enc(pack.bytes) <= 524288);
      assert.throws(() => writer.put(`obj/${producer.sha256(pack.bytes).slice(0, 16)}.rap`, pack.bytes), /encoded/);
    }
    // Same high-entropy direction, enlarged beyond the absolute 512 KiB ceiling.
    const h = Buffer.from([83,80,1,2,0,0,9,0]), parts = [h]; let seed = 1931;
    for (let n = 0; n < 9; n++) {
      const size = n >= 6 ? 400 : 40, fh = Buffer.alloc(4); fh.writeUInt16LE(size); fh.writeUInt16LE(size,2);
      const pixels = Buffer.alloc(size * size * 4); for (let p = 0; p < pixels.length; p++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[p] = seed & 255; }
      parts.push(fh,pixels);
    }
    const hugeSpr = Buffer.concat(parts), huge = producer.makePack(hugeSpr, data.act, ['stand'], undefined, 6);
    assert(enc(huge.bytes) > 524288);
    assert.throws(() => writer.put(`obj/${producer.sha256(huge.bytes).slice(0,16)}.rap`, huge.bytes), /encoded/);
    const stopped=join(dir,'must-not-write');
    assert.throws(()=>producer.buildAppearance({out:stopped,client,assets:[{kind:'head',id:1,sex:'male',spr:hugeSpr,act:data.act}]}),/CAP_EXCEEDED encoded object.*stand\|6/);
    assert.equal(existsSync(stopped),false,'preflight every direction before writing any object');
  });
}
export async function coloredDirectionCase() {
  return temporary(async dir => {
    const data = input(true), assets = ['body', 'hair'].map(kind => ({kind,id:1,job:kind === 'body' ? 'ninja_cash_mount' : undefined,sex:'male',key:`${kind}:1:male:0`,...data}));
    const built = producer.buildAppearance({out:dir,client,assets,deferIndexes:true});
    assert.deepEqual(built.splits,{packs:0,groups:2,directions:16});
    assert.equal(built.exceptions.length,4);
    const assembled = assembleShards({out:dir,parts:[built],client});
    const loaded = await consumer.readAppearance(dir,assembled.rootRel);
    assert.equal(loaded.objects.size,11,'identical body/hair streams share content identity');
    assert.equal(loaded.decodedBytes,[...loaded.objects.values()].reduce((sum,p)=>sum+p.dec,0));
    for (const row of built.exceptions) assert.equal(consumer.parsePack(await consumer.readStoreBytes(dir,row.obj)).meta.v,2);
    const objectBytes = new Map();
    for (const rel of loaded.objects.keys()) objectBytes.set(rel,await consumer.readStoreBytes(dir,rel));
    const rewrite = shards => { const writer=producer.makeWriter({out:dir});for(const [rel,bytes] of objectBytes) writer.put(rel,bytes);return producer.writeAppearanceIndexes({writer,client,shards}).rootRel; };
    const malformed = structuredClone([...loaded.shards.values()]), hair = malformed.find(s=>s.kind==='hair');
    const directions = hair.entries['1-male'][0].stand.objects;
    [directions['stand|6'],directions['stand|7']]=[directions['stand|7'],directions['stand|6']];
    await assert.rejects(consumer.readAppearance(dir,rewrite(malformed)),/reference direction/);
    const disguised = structuredClone([...loaded.shards.values()]), entry = disguised.find(s=>s.kind==='hair').entries['1-male'][0];
    entry.stand = entry.stand.objects['stand|6'];
    await assert.rejects(consumer.readAppearance(dir,rewrite(disguised)),/object enc/);
    const sharedAct=Buffer.from(data.act);for(let a=0;a<40;a++) sharedAct.writeInt32LE(6,16+a*92+48);
    const whole=producer.makePack(data.spr,sharedAct), rel=`obj/${producer.sha256(whole.bytes).slice(0,16)}.rap`;
    writeFileSync(join(dir,rel+'.br'),brotliCompressSync(whole.bytes,{params:{[constants.BROTLI_PARAM_QUALITY]:5}}));
    await assert.rejects(consumer.readStoreBytes(dir,rel),/encoded object/);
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
export async function cliCase() {
  return temporary(async dir => {
    const raw=join(dir,'raw'),out=join(dir,'out'); mkdirSync(join(raw,'fixture'),{recursive:true});
    const data=fixture(),pal=Buffer.from(data.spr.subarray(-1024)); pal[4]^=37;
    const files={};
    for(const [path,bytes] of Object.entries({'hair.spr':data.spr,'hair.act':data.act,'두꺼비닌자_남.spr':data.spr,'두꺼비닌자_남.act':data.act,'color_1.pal':pal})){
      writeFileSync(join(raw,'fixture',path),bytes);files[path]={variants:[{source:'fixture.grf',safePath:path,sha256:producer.sha256(bytes)}]};
    }
    const inventory={files,hairMap:{male:[2,2,1],female:[2,2,4]},categories:{head:{records:[]},robe:{records:[]},hair:{records:[{style:1,sex:'male',complete:true,files:['hair.spr','hair.act']}]},body:{records:[{jobId:4114,jobKey:'ninja:cash-mount',sex:'male',complete:true,files:['노비스포링_남.spr','노비스포링_남.act']}]}},paletteCounts:{hair:[{style:1,sex:'male',colors:[0,1,2],externalPalFiles:['color_1.pal']}],body:[{jobKey:'ninja:cash-mount',sex:'male',colors:[0,1],externalPalFiles:['color_1.pal']}]}};
    const inv=join(dir,'inventory.json');writeFileSync(inv,JSON.stringify(inventory));
    const cli=fileURLToPath(new URL('../../../scripts/build-ro-appearance.mjs',import.meta.url));
    const run=(args)=>{const r=spawnSync(process.execPath,['--max-old-space-size=512',cli,'--inventory',inv,'--out',out,...args],{encoding:'utf8',timeout:60000});assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
    const hair=run(['--raw',raw,'--shard','hair:1-1']);assert.equal(hair.selectedAssets,3);assert.equal(hair.missing,1);
    const body=run(['--raw',raw,'--shard','js:ninja_cash_mount-male']);assert.equal(body.selectedAssets,2);assert.equal(body.missing,0);
    const result=run(['--assemble','true']);const loaded=await consumer.readAppearance(join(out,'store'),result.rootRel);
    assert.equal(loaded.root.schema,'ro-appearance-root-v2');assert.equal(loaded.root.jobMap[4114],'ninja_cash_mount');
    const hs=[...loaded.shards.values()].find(s=>s.kind==='hair');assert.equal(hs.entries['1-male'][2],undefined);
    const bs=[...loaded.shards.values()].find(s=>s.kind==='jobsex');assert.equal(Object.keys(bs.body).length,2);
    const repeat=run(['--raw',raw,'--shard','hair:1-1']);assert.equal(repeat.written,0);
    assert.equal(run(['--assemble','true']).rootRel,result.rootRel);
    const selection=join(dir,'selection.json');writeFileSync(selection,JSON.stringify({hair:{ids:[1],colors:[0,1]},body:{jobs:['ninja:cash-mount'],colors:[0,1]}}));
    const oracle=fileURLToPath(new URL('../../../scripts/lib/ro-client-image.mjs',import.meta.url));
    const acceptance=run(['--raw',raw,'--selection',selection,'--oracle',oracle,'--out',join(dir,'acceptance')]);
    assert.equal(acceptance.assets,4);assert.equal(acceptance.goldenDirections,128);assert.equal(acceptance.deterministic,true);assert.equal(acceptance.written,0);
    assert.equal((await consumer.readAppearance(join(dir,'acceptance','store-a'),acceptance.rootRel)).root.schema,'ro-appearance-root-v2');
    // G1b intentionally preserves only categories/files/palettes; G1 metadata owns the lookup tables.
    const patched=join(dir,'inventory-g1b.json'),patchedOut=join(dir,'patched');
    const {hairMap: _omitted,...withoutMaps}=inventory;writeFileSync(patched,JSON.stringify(withoutMaps));
    const patchedRun=args=>{const r=spawnSync(process.execPath,['--max-old-space-size=512',cli,'--inventory',patched,'--metadata',inv,'--out',patchedOut,...args],{encoding:'utf8',timeout:60000});assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
    patchedRun(['--raw',raw,'--shard','hair:1-1']);patchedRun(['--raw',raw,'--shard','js:ninja_cash_mount-male']);
    const patchedResult=patchedRun(['--assemble','true']),patchedLoaded=await consumer.readAppearance(join(patchedOut,'store'),patchedResult.rootRel);
    assert.equal(patchedLoaded.root.schema,'ro-appearance-root-v2');
    assert.equal(patchedLoaded.root.jobMap[4114],'ninja_cash_mount');
    assert.equal(consumer.lookupHairStyle(patchedLoaded.root,'male',2),1);
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){const mode=process.argv[2];await ({exception:exceptionCase,root:rootCase,g5:g5Case,cli:cliCase}[mode])();console.log('R4_PUBLIC_CASE_PASS '+mode);}
