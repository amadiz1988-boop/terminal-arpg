import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, unlinkSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { buildAppearance, sha256 } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { fixture } from '../../../scripts/lib/ro-appearance-contract-case.mjs';
import { readAppearance, lookupHairStyle } from '../../../scripts/lib/ro-appearance-consumer.mjs';
import { buildRawAppearance } from '../../../scripts/lib/ro-appearance-raw-build.mjs';
import { readRawAppearance, resolveRawAsset } from '../../../scripts/lib/ro-appearance-raw-consumer.mjs';
import { validateRawDescriptors, validateRawShard, resolveRawReference, rawShardRelsFor, rawPath, RAW_SPR_EXCEPTIONS } from '../../../ops/ro-stack/dashboard/appearance-raw-schema.mjs';
import { equipmentMatches, prepareRawAssets } from '../../../scripts/lib/ro-appearance-raw-source.mjs';
const encode = b => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
function save(store, value, family) {
  const bytes = Buffer.from(JSON.stringify(value));
  const rel = family ? `shard/r-${family}.${sha256(bytes).slice(0, 16)}.json` : `root.${sha256(bytes).slice(0, 16)}.json`;
  writeFileSync(join(store, `${rel}.br`), encode(bytes)); return rel;
}
export async function rawCase(mode = 'roundtrip') {
  const dir = mkdtempSync('E:/codex-task-data/g211-odin-a0v3/pipeline-fixture-');
  try {
    const data = fixture(), palette = Buffer.from(data.spr.subarray(-1024)); palette[4] = 199;
    const oldDir = join(dir, 'old'), out = join(dir, 'new');
    const old = buildAppearance({ out: oldDir, assets: [{ kind: 'body', job: 'novice', sex: 'male', ...data }], client: sha256('raw fixture'), hairMap: { M: { 0: 1 }, F: {} } });
    const assets = [
      { family: 'js-novice-male', key: 'body', ...data },
      { family: 'js-novice-male', key: 'body', ...data, palette, color: 2 },
      { family: 'js-novice-male', key: 'r1', sprKind: 'shared', topLayer: 1, ...data },
      { family: 'hair', key: '1-male', ...data, palette, color: 2 },
      { family: 'head', key: '1-male', ...data },
      ...['weapon', 'shield', 'trail'].map(kind => ({ family: `${kind}-novice-male`, key: '검', ...data })),
    ];
    if (mode === 'defer') {
      const huge = Buffer.alloc(600000); let seed = 211;
      for (let i = 0; i < huge.length; i++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; huge[i] = seed & 255; }
      huge.write('SP'); assert.ok(encode(huge).length > 524288);
      const built = await buildRawAppearance({ store: oldDir, baseRoot: old.rootRel, out, assets: [...assets, { family: 'head', key: '2308-male', spr: huge, act: data.act }] });
      assert.equal(built.deferred.length, 1); assert.ok(built.deferred[0].enc > 524288);
      const loaded = await readRawAppearance(out, built.rootRel);
      assert.throws(() => resolveRawAsset(loaded, { kind: 'head', sex: 'male', id: 2308 }), /missing\/ambiguous entry/); return;
    }
    const built = await buildRawAppearance({ store: oldDir, baseRoot: old.rootRel, out, assets });
    let rootRel = built.rootRel;
    const root = JSON.parse(brotliDecompressSync(readFileSync(join(out, `${rootRel}.br`))));
    const bodyRel = root.raw.find(([rel]) => rel.includes('js-novice-male'))[0];
    const body = JSON.parse(brotliDecompressSync(readFileSync(join(out, `${bodyRel}.br`))));
    const need = { kind: 'body', job: 'novice', sex: 'male' };
    const resign = () => { root.raw = root.raw.map(([rel, lo, hi]) => [rel === bodyRel ? save(out, body, body.family) : rel, lo, hi]); rootRel = save(out, root); };
    if (mode === 'missing') { unlinkSync(join(out, `${rawPath(body.entries.body.s, 'spr')}.br`)); await assert.rejects(readAppearance(out, rootRel, { shardRels: [] }), /missing\/corrupt.*raw\//); return; }
    if (mode === 'hash') {
      const bytes = Buffer.from(data.spr); bytes[bytes.length - 1] ^= 1;
      const encoded = encode(bytes); writeFileSync(join(out, `${rawPath(body.entries.body.s, 'spr')}.br`), encoded);
      root.raw = root.raw.map(([rel, lo, hi]) => {
        const shard = JSON.parse(brotliDecompressSync(readFileSync(join(out, `${rel}.br`))));
        for (const value of Object.values(shard.entries)) if (value.s === body.entries.body.s) value.se = encoded.length;
        return [save(out, shard, shard.family), lo, hi];
      });
      rootRel = save(out, root); await assert.rejects(readRawAppearance(out, rootRel), /hash mismatch/); return;
    }
    if (mode === 'size') {
      root.raw = root.raw.map(([rel, lo, hi]) => {
        const shard = JSON.parse(brotliDecompressSync(readFileSync(join(out, `${rel}.br`))));
        for (const value of Object.values(shard.entries)) if (value.s) value.se++;
        return [save(out, shard, shard.family), lo, hi];
      });
      rootRel = save(out, root); await assert.rejects(readRawAppearance(out, rootRel), /encoded size mismatch/); return;
    }
    if (mode === 'extra') { body.entries.body.unapproved = true; resign(); await assert.rejects(readRawAppearance(out, rootRel), /entry fields/); return; }
    if (mode === 'endpoint') { root.raw.find(([rel]) => rel === bodyRel)[1] = 'missing'; rootRel = save(out, root); await assert.rejects(readRawAppearance(out, rootRel), /endpoint/); return; }
    if (mode === 'path') { root.raw[0][0] = 'shard/../outside.json'; rootRel = save(out, root); await assert.rejects(readRawAppearance(out, rootRel), /invalid raw shard path/); return; }
    if (mode === 'duplicate') { root.raw.push(root.raw[0]); rootRel = save(out, root); await assert.rejects(readRawAppearance(out, rootRel), /duplicate raw descriptor/); return; }
    if (mode === 'shard-missing') { unlinkSync(join(out, `${bodyRel}.br`)); await assert.rejects(readRawAppearance(out, rootRel), /missing\/corrupt.*shard\//); return; }
    const loaded = await readRawAppearance(out, rootRel);
    const routed = rawShardRelsFor(loaded.root, need); assert.deepEqual(routed, [bodyRel]);
    const selected = await readRawAppearance(out, rootRel, { rawShardRels: routed });
    assert.deepEqual(resolveRawAsset(selected, need).spr, data.spr);
    assert.equal(rawShardRelsFor(loaded.root, { kind: 'head', id: 99, sex: 'male' }).length, 0);
    const resolved = resolveRawAsset(loaded, need); assert.deepEqual(resolved.spr, data.spr); assert.deepEqual(resolved.act, data.act);
    for (const kind of ['hair', 'head', 'robe', 'weapon', 'shield', 'weapon_trail']) assert.deepEqual(resolveRawAsset(loaded, { kind, job: 'novice', sex: 'male', id: 1, name: '검' }).spr, data.spr);
    assert.deepEqual(resolveRawAsset(loaded, { ...need, color: 2 }).palette, palette);
    assert.deepEqual(resolveRawAsset(loaded, { kind: 'hair', sex: 'male', id: 1, color: 2 }).palette, palette);
    assert.throws(() => resolveRawAsset(loaded, { ...need, color: 1 }), /missing\/ambiguous entry/);
    assert.throws(() => resolveRawAsset(loaded, { ...need, job: 'missing' }), /missing\/ambiguous entry/);
    assert.throws(() => resolveRawAsset(loaded, { kind: 'weapon', job: 'novice', sex: 'male', name: 'wrong' }), /missing\/ambiguous entry/);
    const missing = new Map(loaded.rawObjects); missing.delete(rawPath(resolved.entry.s, 'spr'));
    assert.throws(() => resolveRawAsset({ ...loaded, rawObjects: missing }, need), /missing raw object/);
    assert.equal(lookupHairStyle(loaded.root, 'male', 0), 1);
    assert.equal(lookupHairStyle(loaded.root, 'female', 0), undefined);
    const repeat = await buildRawAppearance({ store: oldDir, baseRoot: old.rootRel, out, assets }); assert.equal(repeat.state.written, 0);
    const reverse = await buildRawAppearance({ store: oldDir, baseRoot: old.rootRel, out: join(dir, 'reverse'), assets: [...assets].reverse() }); assert.equal(reverse.rootRel, rootRel);
    assert.deepEqual(root.shards, (await readAppearance(oldDir, old.rootRel)).root.shards);
    for (const entry of readdirSync(oldDir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())) {
      const rel = join(entry.parentPath, entry.name).slice(oldDir.length + 1); assert.deepEqual(readFileSync(join(out, rel)), readFileSync(join(oldDir, rel)));
    }
    await assert.rejects(buildRawAppearance({ store: oldDir, baseRoot: old.rootRel, out: oldDir, assets }), /separate/);
    await assert.rejects(buildRawAppearance({ store: oldDir, baseRoot: old.rootRel, out: join(dir, 'conflict'), assets: [...assets, { ...assets[0], act: Buffer.concat([data.act, Buffer.from([1])]) }] }), /conflicting identity/);
    assert.throws(() => resolveRawReference(new Map([...loaded.rawShards, ['other', [...loaded.rawShards.values()].find(s => s.family === 'js-novice-male')]]), need), /ambiguous/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export async function r6PipelineCaps() {
  const dir=mkdtempSync('E:/codex-task-data/g211-odin-a0v3/r6-caps-');
  try {
    const data=fixture(),store=join(dir,'old'),out=join(dir,'new');
    const old=buildAppearance({out:store,assets:[{kind:'body',job:'novice',sex:'male',...data}],client:sha256('R6 caps'),hairMap:{M:{0:1},F:{}}});
    const normal={family:'js-novice-male',key:'body',...data};
    const built=await buildRawAppearance({store,baseRoot:old.rootRel,out,assets:[normal]});
    for(const [type,limit] of [['spr',8*1048576],['act',8*1048576],['pal',1024]]) {
      const over=Buffer.alloc(limit+1);over.write(type==='spr'?'SP':'AC');
      const asset={...normal,...(type==='pal'?{palette:over,color:1}:{[type]:over})};
      await assert.rejects(buildRawAppearance({store,baseRoot:old.rootRel,out:join(dir,'over-'+type),assets:[asset]}),/decoded budget|invalid pal source/,'producer rejects oversized '+type+' before encoding');
      const root=JSON.parse(brotliDecompressSync(readFileSync(join(out,built.rootRel+'.br'))));
      const shardRel=root.raw[0][0],shard=JSON.parse(brotliDecompressSync(readFileSync(join(out,shardRel+'.br'))));
      const h=sha256(over).slice(0,16),encoded=encode(over);writeFileSync(join(out,rawPath(h,type)+'.br'),encoded);
      if(type==='pal')shard.entries.p1={p:h,e:encoded.length};else{const key=type==='spr'?'s':'a';shard.entries.body[key]=h;shard.entries.body[key==='s'?'se':'ae']=encoded.length;}
      const keys=Object.keys(shard.entries);root.raw=[[save(out,shard,shard.family),keys[0],keys.at(-1)]];
      await assert.rejects(readRawAppearance(out,save(out,root)),/missing\/corrupt|PAL must be 1024/,'reference reader rejects oversized '+type);
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
}

export function budgetsCase() {
  const h = '0123456789abcdef', rel = `shard/r-head.${h}.json`;
  const descriptor = validateRawDescriptors({ schema: 'ro-appearance-root-v3', raw: [[rel, '1-male', '1-male']] }).get(rel);
  const shard = (hash, se) => ({ schema: 'ro-appearance-raw-shard-v1', family: 'head', entries: { '1-male': { s: hash, se, a: h, ae: 100 } } });
  // Accepted capacity manifest / DESIGN §6-2, independent of the implementation's allowlist.
  const approved = { '2e95872daa2cece1': 483980, '923c41ff57070c04': 413129, 'b867a039ce150e6f': 303797, '578d0a27d4c0fc72': 304042 };
  assert.deepEqual(RAW_SPR_EXCEPTIONS, approved);
  for (const [hash, size] of Object.entries(approved)) { validateRawShard(shard(hash, size), descriptor); assert.throws(() => validateRawShard(shard(hash, size + 1), descriptor), /exception accounting/); }
  assert.throws(() => validateRawShard(shard(h, 262145), descriptor), /encoded budget/);
  assert.throws(() => validateRawShard(shard(Object.keys(RAW_SPR_EXCEPTIONS)[0], 524289), descriptor), /encoded budget/);
  assert.throws(() => rawPath('../escape', 'spr'), /invalid raw identity/);
}
export function equipmentCase() {
  const a = { job: 'priest', kind: 'weapon', sex: 'male', name: '1531' }, classes = { priest: '프리스트' };
  const task = dir => Object.fromEntries(['spr', 'act'].map(t => [t, { file: `E:/raw/data0/data/sprite/인간족/${dir}/프리스트_남_1531.${t}` }]));
  assert.equal(equipmentMatches(a, task('성직자'), classes), false);
  assert.equal(equipmentMatches(a, task('프리스트'), classes), true);
  assert.equal(equipmentMatches({ ...a, sex: 'female' }, task('프리스트'), classes), false);
}
export function sourceCase() {
  const dir = mkdtempSync('E:/codex-task-data/g211-odin-a0v3/pipeline-fixture-');
  try {
    const data = fixture(), files = {}, rawManifest = [], refs = {};
    for (const type of ['spr', 'act']) {
      const path = `data/sprite/인간족/프리스트/프리스트_남_1531.${type}`, safe = `data/sprite/인간족/프리스트/프리스트_남_1531.${type}`;
      const file = join(dir, 'event', safe); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data[type]);
      const sha = sha256(data[type]); files[path] = { variants: [{ source: 'data0.grf', safePath: safe, sha256: '0'.repeat(64), origin: 'kr' }, { source: 'event.grf', safePath: safe, sha256: sha }] };
      refs[type] = { file, sha }; rawManifest.push({ sha256: sha, paths: [file] });
    }
    const task = { key: 'pair', ...refs }, asset = { kind: 'weapon', job: 'priest', sex: 'male', name: '1531', key: 'pair' };
    const prepared = prepareRawAssets({ plan: { tasks: [task], assets: [asset] }, capacity: { rawManifest, deferredOver512KiB: [] }, inventory: { files }, raw: dir, weaponClass: { priest: '프리스트' }, manifestBytes: Buffer.from('header') });
    assert.deepEqual(prepared.assets[0].load().act, data.act);
    assert.equal([...prepared.provenance.values()][0].source, 'event.grf');
    const corrected = prepareRawAssets({ plan: { tasks: [task], assets: [asset] }, capacity: { rawManifest: [], deferredOver512KiB: [] }, inventory: { files }, raw: dir, weaponClass: { priest: '프리스트', priest_h: '프리스트' }, manifestBytes: Buffer.from('header') });
    assert.equal(corrected.corrections.length, 2);
    assert.equal(corrected.assets.length, 2); assert.deepEqual(corrected.assets[1].load().act, data.act);
    writeFileSync(refs.act.file, Buffer.from('ACcorrupt')); assert.throws(() => prepared.assets[0].load(), /source SHA256/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'budgets') budgetsCase();
  else if (process.argv[2] === 'equipment') equipmentCase();
  else if (process.argv[2] === 'source') sourceCase();
  else await rawCase(process.argv[2]);
}
