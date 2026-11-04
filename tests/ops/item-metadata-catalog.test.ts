import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolveItemAsset, resolveEquipmentAsset, getRoAssetPublicSnapshot } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { readClientItems, readNativeItems, generateItemMetadata } from '../../scripts/generate-item-metadata-index.mjs';
import { loadDashboardCore } from '../../scripts/lib/load-dashboard-core.mjs';

it('resolves client names and Native classification independently of icon coverage', () => {
  // Official client iteminfo and rAthena item_db, not the asset-only catalog.
  const cases = [
    [1264, '多變拳刃', 'equipment', 4],
    [2477, '沙巴赫戰靴', 'equipment', 1],
    [2577, '沙巴赫披風', 'equipment', 0],
    [2886, '沙巴赫魔戒', 'equipment', 0],
    [15038, '沙巴赫風衣', 'equipment', 1],
    [4025, '邪骸戰士卡片', 'card', 0],
  ] as const;
  for (const [itemId, name, category, slots] of cases) {
    expect(resolveItemAsset({ itemId })).toMatchObject({ name, category, slots });
  }
  expect(resolveEquipmentAsset(1264)).toMatchObject({ itemId: 1264, category: 'equipment', name: '多變拳刃' });
  expect(resolveEquipmentAsset({ itemId: 99999999, viewId: 2107 }).itemId).toBeUndefined();
  expect(resolveEquipmentAsset(4025).itemId).toBeUndefined();
  const metadata = getRoAssetPublicSnapshot().indexes.itemMetadata;
  expect(metadata.find((entry: { itemId: number }) => entry.itemId === 60000)).toMatchObject({ category: 'etc' });
  expect(metadata.length).toBeGreaterThan(20000);
  expect(metadata.filter((entry: { canonicalZhHant?: string }) => /[a-z]/i.test(entry.canonicalZhHant ?? ''))).toEqual([]);
  expect(resolveItemAsset(1264).equipMask).toBe(34); // Native Both_Hand.
  expect(resolveItemAsset(2626).equipMask).toBe(136); // Native Both_Accessory.
  const wearable = new Set(['weapon', 'armor', 'ammo', 'shadowgear', 'petarmor']);
  for (const entry of metadata) {
    if (wearable.has(entry.type.toLowerCase())) expect(entry.category).toBe('equipment');
    if (entry.equipment && entry.equipLocations.length) expect(entry.equipMask).toBeGreaterThan(0);
  }
  expect(resolveItemAsset(695).name).toBe('聖靈召喚等級5'); // Client corrects the old catalog typo.
  expect(resolveItemAsset(13168).name).toBe('未知物品 #13168'); // Legacy zhHantName was the English THUNDER-P.
  const missing = metadata.find((entry: { translationStatus: string }) => entry.translationStatus === 'missing');
  expect(resolveItemAsset(missing.itemId).name).toBe(`未知物品 #${missing.itemId}`);
  expect(resolveItemAsset(4025).equipMask).toBeUndefined(); // Card insertion locations are NOT wearable targets.
  for (const [itemId] of cases) {
    expect(resolveItemAsset(itemId).icon).toMatchObject({ assetRole: 'item-icon', width: 24, height: 24 });
    expect(resolveItemAsset(itemId).asset.webPath).toBe(`/api/gacha/assets/gods/item-icons/${itemId}.png`);
  }
  // Keep the old card art separately; it must never replace the small official icon.
  expect(resolveItemAsset(4025).cardArt.assetRole).toBe('card-art');
});

// A small real Lua 5.1 table-construction chunk; constants deliberately do not
// put the id beside its name. The bytecode SETTABLE edges are the only mapping.
function tableChunk(name: Buffer, resource = 'real_icon') {
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const str = (b: Buffer) => Buffer.concat([u32(b.length + 1), b, Buffer.from([0])]);
  const strings = [Buffer.from('tbl'), name, Buffer.from('identifiedResourceName'), Buffer.from(resource), Buffer.from('identifiedDisplayName')];
  const constants = strings.map(b => Buffer.concat([Buffer.from([4]), str(b)]));
  const number = Buffer.alloc(8); number.writeDoubleLE(12345);
  constants.push(Buffer.concat([Buffer.from([3]), number]));
  const abc = (op: number, a: number, b = 0, c = 0) => u32((op | a << 6 | c << 14 | b << 23) >>> 0);
  const abx = (op: number, a: number, bx: number) => u32((op | a << 6 | bx << 14) >>> 0);
  const code = [abc(10, 0), abc(10, 1), abx(1, 2, 5), abc(9, 1, 260, 257), abc(9, 1, 258, 259), abc(9, 0, 2, 1), abx(7, 0, 0), abc(30, 0, 1)];
  return Buffer.concat([Buffer.from([27, 76, 117, 97, 81, 0, 1, 4, 4, 4, 8, 0]), u32(0), u32(0), u32(0),
    Buffer.from([0, 0, 0, 4]), u32(code.length), ...code, u32(constants.length), ...constants,
    u32(0), u32(0), u32(0), u32(0)]);
}

it('parses Lua SETTABLE identity and both real client encodings, not adjacent constants', () => {
  expect(readClientItems(tableChunk(Buffer.from('多變拳刃')), 'utf-8').get(12345)).toEqual({ name: '多變拳刃', resource: 'real_icon' });
  // Big5 bytes independently observed in the official legacy client.
  expect(readClientItems(tableChunk(Buffer.from('a668c5dcaeb1a462', 'hex')), 'big5').get(12345)?.name).toBe('多變拳刃');
  expect(() => readClientItems(tableChunk(Buffer.from('多變拳刃')), 'big5')).toThrow();
  const rows = readNativeItems('Body:\n  - Id: 12345 # inline comment\n    Type: Weapon\n    Slots: 4\n    Script: |\n      bonus bStr,1;\n  - Id: 12346\n    Type: Card\n');
  expect(rows).toEqual([{ Id: 12345, Type: 'Weapon', Slots: 4 }, { Id: 12346, Type: 'Card' }]);
});

it('compiler writes only on --write and includes import-only ids without requiring icons', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'g211-item-metadata-'));
  const put = (file: string, bytes: string | Buffer) => { const target = path.join(temp, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes); };
  try {
    for (const file of ['usable', 'equip', 'etc']) put(`db/re/item_db_${file}.yml`, file === 'equip' ? 'Body:\n  - Id: 12345\n    AegisName: Real\n    Type: Weapon\n    Slots: 1\n    Locations:\n      Right_Hand: true\n' : 'Body: []\n');
    put('db/import/item_db.yml', 'Body:\n  - Id: 12345\n    Slots: 4\n  - Id: 60000\n    AegisName: Custom\n    Type: Etc\n');
    put('System/iteminfo.lub', tableChunk(Buffer.from('a668c5dcaeb1a462', 'hex')));
    put('System/iteminfo_f.lub', tableChunk(Buffer.from('a668c5dcaeb1a462', 'hex')));
    put('System/iteminfo_new.lub', tableChunk(Buffer.from('客戶端名稱')));
    put('items.txt', '12345#較舊譯名#\n60000#轉蛋貨幣#\n');
    for (const kind of ['items', 'equipment']) put(`indexes/${kind}.json`, '{"entries":[]}');
    const options = { nativeRoot: temp, clientSystem: path.join(temp, 'System'), twroFile: path.join(temp, 'items.txt'), indexDir: path.join(temp, 'indexes') };
    expect(() => generateItemMetadata(options)).toThrow('ITEM_METADATA_STALE');
    expect(fs.existsSync(path.join(temp, 'indexes/item-metadata.json'))).toBe(false);
    expect(generateItemMetadata(options, { write: true })).toMatchObject({ entries: 2, missingNames: 0, missingIcons: 2 });
    const output = JSON.parse(fs.readFileSync(path.join(temp, 'indexes/item-metadata.json'), 'utf8'));
    expect(output.entries).toMatchObject([{ itemId: 12345, canonicalZhHant: '客戶端名稱', category: 'equipment', slots: 4, equipMask: 2 }, { itemId: 60000, canonicalZhHant: '轉蛋貨幣', category: 'etc' }]);
    const before = fs.readFileSync(path.join(temp, 'indexes/item-metadata.json'));
    generateItemMetadata(options);
    expect(fs.readFileSync(path.join(temp, 'indexes/item-metadata.json'))).toEqual(before);
    const pin = { path: 'gods/item-icons/12345.png', bytes: 123, sha256: 'a'.repeat(64) };
    const source = { itemId: 12345, resourceName: 'real_icon', ...pin, sourcePath: 'data/item/real_icon.bmp', sourceSha256: 'b'.repeat(64), width: 24, height: 24 };
    put('indexes/item-icon-sources.json', JSON.stringify({ files: [source] }));
    put('project-control/world-tree-gacha-v1-private-assets.json', JSON.stringify({ files: [pin] }));
    expect(generateItemMetadata(options, { write: true })).toMatchObject({ missingIcons: 1 });
    const linked = JSON.parse(fs.readFileSync(path.join(temp, 'indexes/item-metadata.json'), 'utf8')).entries[0];
    expect(linked.icon).toMatchObject({ webPath: '/api/gacha/assets/gods/item-icons/12345.png', sha256: pin.sha256, assetRole: 'item-icon' });
    put('indexes/item-icon-sources.json', JSON.stringify({ files: [{ ...source, resourceName: 'unrelated_icon' }] }));
    expect(() => generateItemMetadata(options, { write: true })).toThrow('PRIVATE_ITEM_ICON_PROVENANCE_DRIFT');
    put('indexes/item-icon-sources.json', JSON.stringify({ files: [{ ...source, sha256: 'c'.repeat(64) }] }));
    expect(() => generateItemMetadata(options, { write: true })).toThrow('PRIVATE_ITEM_ICON_PROVENANCE_DRIFT');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

it('browser resolves the independent metadata kind from the public payload', async () => {
  const context = vm.createContext({ window: {}, console: { debug() {} }, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => getRoAssetPublicSnapshot() }) });
  loadDashboardCore({ files: ['command-tracking'], context });
  vm.runInContext(fs.readFileSync(new URL('../../ops/ro-stack/dashboard/ro-asset-resolver.js', import.meta.url), 'utf8'), context);
  const resolver = vm.runInContext('window.roAssetResolver', context);
  await resolver.load(true);
  expect(resolver.resolveItemAsset(1264)).toMatchObject({ name: '多變拳刃', category: 'equipment', slots: 4 });
  expect(resolver.resolveEquipmentAsset(1264)).toMatchObject({ itemId: 1264, name: '多變拳刃', assetStatus: 'ready' });
  expect(resolver.resolveEquipmentAsset({ itemId: 99999999, viewId: 2107 }).itemId).toBeUndefined();
  expect(resolver.resolveEquipmentAsset(4025).itemId).toBeUndefined();
  expect(resolver.resolveItemAsset(4025)).toMatchObject({ name: '邪骸戰士卡片', category: 'card' });
  expect(resolver.resolveItemAsset(695).name).toBe('聖靈召喚等級5');
});

it('kills missing metadata lookup and client-priority mutations in memory', () => {
  const moduleUrl = pathToFileURL(path.resolve('ops/ro-stack/ro-asset-resolver.mjs')).href;
  const assertions = `const {resolveItemAsset:r}=await import(${JSON.stringify(moduleUrl)}); assert.equal(r(1264).name,'多變拳刃'); assert.equal(r(695).name,'聖靈召喚等級5');`;
  const mutants = [
    ["['items', 'equipment', 'itemMetadata']", "['items', 'equipment']"],
    ['const metadata = itemKinds.has(kind) ?', 'const metadata = false ?'],
  ];
  const run = (mutation: string[] | null) => spawnSync(process.execPath, ['--max-old-space-size=2048', '--input-type=module', '--eval',
    `import assert from 'node:assert/strict'; import {registerHooks} from 'node:module';
     const mutation=${JSON.stringify(mutation)};
     if(mutation) registerHooks({load(url,context,next){const result=next(url,context); if(url===${JSON.stringify(moduleUrl)}){const source=String(result.source);assert.ok(source.includes(mutation[0]),'mutation anchor');return {...result,source:source.replaceAll(mutation[0],mutation[1])};}return result;}});
     ${assertions}`], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  const baseline = run(null);
  expect(baseline.error).toBeUndefined();
  expect(baseline.status, baseline.stderr).toBe(0);
  for (const mutant of mutants) {
    const result = run(mutant);
    expect(result.error).toBeUndefined();
    expect(result.stderr).not.toContain('mutation anchor');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('AssertionError');
  }
}, 120000);
