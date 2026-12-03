// G8L-211 U4d: 紙娃娃武器／刀光／盾圖層——檔名表對照 Legacy 原廠函式、pack 格式（root.shards.weapon/shield）、loader 解析、繪製順序、換根。
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DB } from '../../scripts/lib/odin-rbl-paperdoll.mjs';
import { cp949 } from '../../scripts/lib/ro-rbl-source.mjs';
import { buildSpriteTable, slug, spriteGroups, spriteRel, suffixId } from '../../scripts/lib/ro-weapon-sprite.mjs';
import { loadSpriteTable } from '../../scripts/lib/ro-appearance-weapon-build.mjs';
import { weaponSprites, shieldSprite } from '../../ops/ro-stack/dashboard/appearance-weapon-sprite.mjs';
import { WEAPON_SPRITE } from '../../ops/ro-stack/dashboard/appearance-weapon-sprite.generated.mjs';
import { browserTable } from '../../scripts/lib/ro-weapon-sprite.mjs';
import { serveAppearanceStatic, isAppearanceStaticPath } from '../../ops/ro-stack/dashboard/appearance-static.mjs';
import { storePath } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as packLib from '../../scripts/lib/ro-appearance-pack.mjs';
import { assembleShards } from '../../scripts/lib/ro-appearance-shards.mjs';
import * as consumerLib from '../../scripts/lib/ro-appearance-consumer.mjs';
import { validateAppearanceRoot, validateAppearanceShard } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { createAppearanceLoader, assetKey } from '../../ops/ro-stack/dashboard/appearance-loader.mjs';
import { resolveAppearance, buildAppearanceScene, measureAppearanceBounds, paintCommand } from '../../ops/ro-stack/dashboard/appearance-paperdoll.mjs';
import { composeSpriteRoot, readStoredJson, referencedPaths } from '../../scripts/lib/ro-appearance-sprite-compose.mjs';
import { store } from './fixtures/appearance-browser-store.mjs';
import { rawBrowserStore } from './fixtures/appearance-raw-browser-case.mjs';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
// oxlint-disable-next-line typescript/no-explicit-any
type Loose = any;
const { makeWriter, encodeStored, sha256 } = packLib;
const buildAppearance = packLib.buildAppearance as unknown as (...a: Loose[]) => Loose;
const writeAppearanceIndexes = packLib.writeAppearanceIndexes as unknown as (...a: Loose[]) => Loose;
const readAppearance = consumerLib.readAppearance as unknown as (...a: Loose[]) => Promise<Loose>;

const json = (path: string) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const action = json('docs/ro-asset-index/weapon-action.json');
const table = loadSpriteTable() as Loose;
const jobIds = Object.keys(action.paths.weaponClass).map(Number);
const SEX = { male: 1, female: 0 } as const;
// 客戶端 weapontable.lub 與 Legacy WeaponTable 字尾不同的類型（R2：以客戶端為準）。
const CLIENT_OVERRIDE: Record<number, string> = { 3: '_양손검', 5: '_양손창', 7: '_양손도끼', 18: '_라이플', 20: '_샷건', 21: '_샷건' };
const legacyParts = (path: string) => {
  const [, , dir, cls, file] = cp949(path).split('/');
  return { race: dir === '도람족' ? 'd' : 'h', cls, suffix: file.slice(cls.length + 2) }; // `<cls>_<남|여><suffix>`
};

describe('檔名表＝Legacy 原廠 getWeaponPath／getWeaponTrail／getShieldPath（客戶端字尾覆蓋處逐一列出）', () => {
  it('每個職業×性別×武器類型 1–30：武器與刀光的 目錄／職業類別／字尾 與原廠函式一致', () => {
    let compared = 0;
    for (const job of jobIds) for (const sex of ['male', 'female'] as const) for (let type = 1; type <= 30; type++) {
      if (type === 24) continue; // WeaponType.LAST
      const mine = weaponSprites({ job, weapon: { spriteId: type } });
      const legacy = DB.getWeaponPath(type, job, SEX[sex]), trail = DB.getWeaponTrail(type, job, SEX[sex]);
      if (legacy === null) { expect(mine.weapon, `job ${job} type ${type}`).toBeNull(); continue; } // 神官系拳套：原廠不畫
      const p = legacyParts(legacy), suffix = CLIENT_OVERRIDE[type] ?? p.suffix;
      expect(mine.weapon, `job ${job} type ${type}`).toEqual({ kind: 'weapon', job: `${p.race}-${slug(p.cls)}`, id: suffixId(suffix) });
      if (trail === null) expect(mine.trail).toBeNull();
      else expect(mine.trail, `trail job ${job} type ${type}`).toEqual({ kind: 'weapon', job: `${p.race}-${slug(p.cls)}`, id: suffixId(`${suffix}_검광`) });
      compared++;
    }
    expect(compared).toBeGreaterThan(300 * 2 * 20);
  });
  it('左手武器：雙持組合型別與原廠 WeaponType[右_左] 一致；沒有該組合就只畫右手', () => {
    const nameOf = (id: number) => Object.keys(action.weaponType).find(k => action.weaponType[k] === id)!;
    let combos = 0;
    for (let right = 1; right <= 23; right++) for (let left = 1; left <= 23; left++) {
      const mine = weaponSprites({ job: 1, weapon: { spriteId: right }, left: { spriteId: left } }), legacy = legacyParts(DB.getWeaponPath(right, 1, 1, left));
      const combo = action.weaponType[`${nameOf(right)}_${nameOf(left)}`], type = combo ?? right;
      if (combo !== undefined) combos++;
      // 沒有 `右_左` 型別時原廠會組出 `_undefined`（不存在的檔，什麼都不畫）；本專案退回只畫右手——只有不可能裝備的組合會走到這裡。
      if (combo === undefined) expect(legacy.suffix).toBe('_undefined');
      expect(mine.weapon?.id, `${right}+${left}`).toBe(suffixId(CLIENT_OVERRIDE[type] ?? (combo === undefined ? action.paths.weaponSuffix[right] : legacy.suffix)));
    }
    expect(combos).toBeGreaterThanOrEqual(6); // 25–30 六種組合
  });
  it('盾 view 1–4：原廠有路徑的職業，目錄／職業類別／字尾一致', () => {
    let compared = 0;
    for (const job of jobIds) for (const sex of ['male', 'female'] as const) for (let view = 1; view <= 4; view++) {
      const legacy = DB.getShieldPath(view, job, SEX[sex]); if (legacy === null) continue;
      const [, , dir, cls, file] = cp949(legacy).split('/');
      expect(dir).toBe('방패');
      expect(shieldSprite({ job, view }), `job ${job} view ${view}`).toEqual({ kind: 'shield', job: slug(cls), id: suffixId(file.slice(cls.length + 2)) });
      compared++;
    }
    expect(compared).toBeGreaterThan(300);
  });
  it('客戶端字尾覆蓋：兩手劍／槍／斧、步槍、霰彈槍與 31–102 的 ClassNum 檔名來自 weapontable.lub，不是 Legacy 舊表', () => {
    const sprite = json('docs/ro-asset-index/weapon-sprite.json');
    expect(sprite.source.lub.sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const [type, suffix] of Object.entries(CLIENT_OVERRIDE)) expect(table.weapons[type]).toBe(suffix);
    expect(table.weapons[31]).toBe('_1207'); expect(table.weapons[102]).toBe('_강아지풀_메탈');
    for (const type of [3, 5, 7, 18, 20, 21]) expect(action.paths.weaponSuffix[type]).not.toBe(CLIENT_OVERRIDE[type]); // 確實與 Legacy 不同
    expect(weaponSprites({ job: 1, weapon: { spriteId: 3 } }).weapon?.id).toBe(suffixId('_양손검'));
    expect(weaponSprites({ job: 1, weapon: { spriteId: 3 } }).trail?.id).toBe(suffixId('_양손검_검광'));
  });
  it('邊界：武器 0／未知類型／負數／NaN 不畫；道具編號（≥103）改用查出的武器類型；未知職業用職業 0 的類別；朵拉姆職業走 도람족', () => {
    for (const weapon of [undefined, {}, { spriteId: 0 }, { spriteId: -1 }, { spriteId: NaN }, { spriteId: 24 }, { spriteId: 500 }, { spriteId: 500, weaponType: 0 }, { spriteId: 103, weaponType: 24 }]) {
      expect(weaponSprites({ job: 1, weapon: weapon as never }), JSON.stringify(weapon)).toEqual({ weapon: null, trail: null });
    }
    expect(weaponSprites({ job: 3, weapon: { spriteId: 1710, weaponType: 11 } }).weapon).toEqual({ kind: 'weapon', job: `h-${slug('궁수')}`, id: suffixId('_활') });
    expect(weaponSprites({ job: 999999, weapon: { spriteId: 2 } }).weapon?.job).toBe(`h-${slug('초보자')}`);
    expect(weaponSprites({ job: 4217, weapon: { spriteId: 2 } }).weapon?.job.startsWith('d-')).toBe(true);
    expect(weaponSprites({ job: 8, weapon: { spriteId: 12 } })).toEqual({ weapon: null, trail: null }); // 프리스트 + 너클
    expect(weaponSprites({ job: 1, weapon: { spriteId: 12 } }).weapon).not.toBeNull();
    expect(shieldSprite({ job: 1, view: 0 })).toBeNull(); expect(shieldSprite({ job: 1, view: 5 })).toBeNull();
  });
  it('檔案宇宙：slug 單射、key 唯一、只含 ASCII', () => {
    const groups = spriteGroups(table), keys = groups.map(g => `${g.kind}:${g.key}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const g of groups) expect(g.key).toMatch(/^[a-z0-9_-]+-(male|female)$/);
    expect(new Set(table.classes.map((c: Loose) => c.slug)).size).toBe(table.classes.length);
    expect(spriteRel(groups.find(g => g.kind === 'shield')!, '_가드')).toMatch(/^data\/sprite\/방패\/.+\/.+_(남|여)_가드$/);
  });
  it('展開型別（31–102）對神官系拳套的封鎖與原廠同為 null／非 null；103 以上走查出的武器類型、102 仍是型別本身', () => {
    const priests = jobIds.filter(job => DB.getWeaponPath(12, job, 1) === null), others = [1, 3, 12, 4059];
    expect(priests.length).toBeGreaterThanOrEqual(9);
    for (const job of [...priests, ...others]) for (let type = 31; type <= 102; type++) {
      expect(weaponSprites({ job, weapon: { spriteId: type } }).weapon === null, `job ${job} type ${type}`).toBe(DB.getWeaponPath(type, job, 1) === null);
    }
    expect(weaponSprites({ job: 3, weapon: { spriteId: 103, weaponType: 11 } }).weapon?.id).toBe(suffixId('_활'));
    expect(weaponSprites({ job: 3, weapon: { spriteId: 102 } }).weapon?.id).toBe(suffixId('_강아지풀_메탈'));
  });
  it('瀏覽器產生物＝由兩份文件重算的表（不只是 --check 的子行程）', () => {
    expect(browserTable(buildSpriteTable(action, json('docs/ro-asset-index/weapon-sprite.json')))).toEqual(JSON.parse(JSON.stringify(WEAPON_SPRITE)));
  });
  it('產生物未漂移（--check）', () => {
    expect(() => execFileSync(process.execPath, ['scripts/generate-appearance-weapon-sprite.mjs', '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});

// ---- pack：合成素材（不依賴客戶端檔案）-----------------------------------------------------------------------
function spriteStore() {
  const f = store(), data = f.data, job = 'h-abc';
  const assets = [
    { kind: 'body', id: 'novice', job: 'novice', sex: 'male', ...data },
    { kind: 'weapon', id: 'w1', job, sex: 'male', key: 'weapon:h-abc-male:w1', ...data },
    { kind: 'weapon', id: 'w1_u0020trail', job, sex: 'male', key: 'weapon:h-abc-male:t1', ...data },
    { kind: 'shield', id: 's1', job: 'abc', sex: 'male', key: 'shield:abc-male:s1', ...data },
  ];
  return { f, assets, job };
}
describe('pack 格式：root.shards.weapon／shield（字串 key，可為 null）', () => {
  it('建置→讀取：舊 root 的 null 仍合法；新 root 兩族各一個 shard，物件解得出來', async () => {
    const { f, assets } = spriteStore();
    try {
      const built = buildAppearance({ out: f.dir, assets, client: sha256('sprite fixture') });
      const { root, shards, objects } = await readAppearance(f.dir, built.rootRel);
      expect(Object.keys(root.shards.weapon)).toEqual(['h-abc-male']); expect(Object.keys(root.shards.shield)).toEqual(['abc-male']);
      const weaponShard = shards.get(root.shards.weapon['h-abc-male']);
      expect(Object.keys(weaponShard.entries).sort()).toEqual(['w1', 'w1_u0020trail']);
      expect(Object.keys(weaponShard.entries.w1)).toEqual(expect.arrayContaining(['stand', 'attack3']));
      expect(objects.size).toBeGreaterThan(0);
      const noSprites = buildAppearance({ out: f.dir, assets: assets.slice(0, 1), client: sha256('sprite fixture') });
      const old = await readAppearance(f.dir, noSprites.rootRel);
      expect(old.root.shards.weapon).toBeNull(); expect(old.root.shards.shield).toBeNull();
    } finally { f.cleanup(); }
  });
  it('assembleShards：同 key 的 checkpoint 合併成一個 shard；同 id 重複＝錯誤', async () => {
    const { f, assets } = spriteStore();
    try {
      const client = sha256('sprite fixture');
      const a = buildAppearance({ out: f.dir, assets: [assets[1]], client, deferIndexes: true });
      const b = buildAppearance({ out: f.dir, assets: [assets[2], assets[3]], client, deferIndexes: true });
      const out = assembleShards({ out: f.dir, parts: [{ client, shards: a.shards }, { client, shards: b.shards }], client });
      const { root, shards } = await readAppearance(f.dir, out.rootRel, { shardRels: [] });
      expect(Object.keys(shards.get(root.shards.weapon['h-abc-male']).entries).sort()).toEqual(['w1', 'w1_u0020trail']);
      expect(() => assembleShards({ out: f.dir, parts: [{ client, shards: a.shards }, { client, shards: a.shards }], client })).toThrow(/Duplicate shard entry/);
    } finally { f.cleanup(); }
  });
  it('建置器拒收壞 id／壞 job（weapon／shield 的 id 必須是 [a-z0-9_-] 字串）', () => {
    const { f, assets } = spriteStore();
    try {
      const client = sha256('x');
      for (const patch of [{ id: 1 }, { id: 'A' }, { id: '' }, { job: undefined }, { job: 'ABC' }]) {
        expect(() => buildAppearance({ out: f.dir, assets: [{ ...assets[1], ...patch }], client }), JSON.stringify(patch)).toThrow();
      }
    } finally { f.cleanup(); }
  });
  it('兩個驗證器（瀏覽器／參考讀取器）對壞 root 指標與壞 shard 一致拒收', async () => {
    const { f, assets } = spriteStore();
    try {
      const built = buildAppearance({ out: f.dir, assets, client: sha256('sprite fixture') });
      const { root, shards } = await readAppearance(f.dir, built.rootRel, { shardRels: [] });
      const clone = () => structuredClone(root);
      validateAppearanceRoot(clone());
      const wrongKey = clone(); wrongKey.shards.weapon = { 'BAD KEY': Object.values(root.shards.weapon)[0] };
      const wrongPath = clone(); wrongPath.shards.weapon = { 'h-abc-male': root.shards.shield['abc-male'] };
      const notRecord = clone(); notRecord.shards.shield = [];
      const dup = clone(); dup.shards.shield = { 'abc-male': root.shards.weapon['h-abc-male'] };
      for (const bad of [wrongKey, wrongPath, notRecord, dup]) expect(() => validateAppearanceRoot(bad)).toThrow();
      const rel = root.shards.weapon['h-abc-male'], descriptor = { kind: 'weapon', key: 'h-abc-male' }, shard = shards.get(rel);
      expect(validateAppearanceShard(shard, descriptor).length).toBeGreaterThan(0);
      const mutate = (fn: (s: Loose) => void) => { const s = structuredClone(shard); fn(s); return s; };
      for (const bad of [
        mutate(s => { s.key = 'other'; }), mutate(s => { s.range = [1, 2]; }), mutate(s => { delete s.entries; }),
        mutate(s => { s.entries['BAD ID'] = s.entries.w1; }), mutate(s => { s.entries.w1.bogus = s.entries.w1.stand; }),
        mutate(s => { s.entries.w1.stand.obj = 'obj/xyz.rap'; }), mutate(s => { s.entries.w1.stand.groups = 'S'; }),
      ]) expect(() => validateAppearanceShard(bad, descriptor)).toThrow();
    } finally { f.cleanup(); }
  });
});

describe('loader：武器／盾 need 經 root 指標找 shard，缺資料給正確診斷碼', () => {
  it('ready；同 id 缺 group＝ACTION_MISSING；沒有的 id＝MISSING_RO_ASSET；舊 root（null）＝MISSING_RO_ASSET', async () => {
    const { f, assets } = spriteStore();
    try {
      const built = buildAppearance({ out: f.dir, assets, client: sha256('sprite fixture') });
      const rootUrl = `https://assets.example/appearance/${built.rootRel}`;
      const loader = createAppearanceLoader({ rootUrl, fetch: f.fetch });
      const need = (kind: string, id: string, job: string, group = 'stand') => ({ kind, id, job, sex: 'male', group, dir: 0 });
      const wanted = [need('weapon', 'w1', 'h-abc'), need('weapon', 'w1_u0020trail', 'h-abc', 'attack3'), need('shield', 's1', 'abc'), need('weapon', 'nope', 'h-abc'), need('weapon', 'w1', 'h-zzz')];
      await loader.request('paperdoll', wanted, 1);
      expect(loader.peek(wanted[0]).status).toBe('ready'); expect(loader.peek(wanted[1]).status).toBe('ready'); expect(loader.peek(wanted[2]).status).toBe('ready');
      expect(loader.peek(wanted[3])).toMatchObject({ status: 'missing', diagnosticCode: 'MISSING_RO_ASSET' });
      expect(loader.peek(wanted[4])).toMatchObject({ status: 'missing', diagnosticCode: 'MISSING_RO_ASSET' });
      expect(f.calls.filter(c => c.startsWith('shard/')).length).toBe(2); // 一個武器 shard、一個盾 shard
      const oldRoot = buildAppearance({ out: f.dir, assets: assets.slice(0, 1), client: sha256('sprite fixture') });
      const oldLoader = createAppearanceLoader({ rootUrl: `https://assets.example/appearance/${oldRoot.rootRel}`, fetch: f.fetch });
      await oldLoader.request('paperdoll', [wanted[0]], 1);
      expect(oldLoader.peek(wanted[0])).toMatchObject({ status: 'missing', diagnosticCode: 'MISSING_RO_ASSET' });
    } finally { f.cleanup(); }
  });
  it('shard 有該 id 但缺這個 group＝ACTION_MISSING（不是 MISSING_RO_ASSET）', async () => {
    const { f, assets } = spriteStore();
    try {
      const built = buildAppearance({ out: f.dir, assets, client: sha256('sprite fixture') });
      const fetch = async (url: string, init?: RequestInit) => {
        const response = await f.fetch(url, init), rel = new URL(url).pathname.split('/appearance/')[1];
        if (!rel.startsWith('shard/weapon-')) return response;
        const shard = JSON.parse(await response.text()); delete shard.entries.w1.attack3;
        const body = Buffer.from(JSON.stringify(shard));
        return new Response(body, { headers: { 'content-length': String(encodeStored(body).length), 'content-encoding': 'br' } });
      };
      const loader = createAppearanceLoader({ rootUrl: `https://assets.example/appearance/${built.rootRel}`, fetch });
      const missing = { kind: 'weapon', id: 'w1', job: 'h-abc', sex: 'male', group: 'attack3', dir: 0 }, present = { ...missing, group: 'stand' }, absent = { ...missing, id: 'zz' };
      await loader.request('paperdoll', [missing, present, absent], 1);
      expect(loader.peek(missing)).toMatchObject({ status: 'missing', diagnosticCode: 'ACTION_MISSING' });
      expect(loader.peek(present).status).toBe('ready');
      expect(loader.peek(absent)).toMatchObject({ status: 'missing', diagnosticCode: 'MISSING_RO_ASSET' });
    } finally { f.cleanup(); }
  });
  it('need 的 key 含 job（不同職業類別是不同資產）；weapon／shield 沒有 job 或 id 不是字串＝拒收', () => {
    expect(assetKey({ kind: 'weapon', id: 'a', job: 'h-x', sex: 'male', group: 'stand' })).not.toBe(assetKey({ kind: 'weapon', id: 'a', job: 'h-y', sex: 'male', group: 'stand' }));
    for (const bad of [{ kind: 'weapon', id: 'a', sex: 'male', group: 'stand' }, { kind: 'weapon', id: 1, job: 'h-x', sex: 'male', group: 'stand' }, { kind: 'shield', id: 'A b', job: 'x', sex: 'male', group: 'stand' }, { kind: 'shield', id: 'a', job: 'X', sex: 'male', group: 'stand' }]) {
      expect(() => assetKey(bad as never), JSON.stringify(bad)).toThrow();
    }
  });
});

// ---- 解析與繪製 ----------------------------------------------------------------------------------------------
const profile = { id: 'rbl-compat-1', msPerTick: 25, order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield'] };
const archerLook = { job: 3, hair: 2, weapon: 11, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: 1, body: 0 };
const rootFor = (weapon: unknown, shield: unknown) => ({ schema: 'ro-appearance-root-v2', jobMap: { 3: 'archer' }, hairMap: { M: { 2: 1 }, F: { 2: 4 } }, profile, shards: { jobsex: { 'archer-male': 'js' }, hair: [['hair', 1, 6]], head: [], weapon, shield } });
const api = (over: Record<string, unknown> = {}) => ({ lookAsset: (kind: string, value: number) => ({ found: true, valid: true, spriteId: value, weaponType: value, assetKind: kind === 'shield' ? 'shield' : kind, ...(over[kind] as object) }) });
describe('resolveAppearance：武器／刀光／盾', () => {
  const root = rootFor({ [`h-${slug('궁수')}-male`]: 'shard/weapon-x' }, { [`${slug('궁수')}-male`]: 'shard/shield-x' });
  it('弓手持弓：weapon 與 weaponTrail 兩個 need，shard 指向 root 指標；舊 root（null）仍解得出 need 但沒有 shard', () => {
    const result = resolveAppearance(archerLook, root, api(), { action: 'attack', dir: 2 });
    const kinds = result.plan.map((p: { role: string }) => p.role);
    expect(kinds.filter((r: string) => r.startsWith('weapon'))).toEqual(['weapon', 'weaponTrail']);
    expect(result.needs.find((n: { id: string }) => n.id === suffixId('_활'))).toMatchObject({ kind: 'weapon', job: `h-${slug('궁수')}`, sex: 'male', group: 'attack', dir: 2 });
    expect(result.shards).toContain('shard/weapon-x');
    const old = resolveAppearance(archerLook, rootFor(null, null), api(), { action: 'stand' });
    expect(old.needs.some((n: { kind: string }) => n.kind === 'weapon')).toBe(true); expect(old.shards).not.toContain('shard/weapon-x');
  });
  it('盾（view）→ shield need；左手是武器（assetKind weapon）→ 不畫盾、改走雙持型別', () => {
    const shielded = resolveAppearance({ ...archerLook, job: 1, weapon: 2, shield: 1 }, root, api(), { action: 'stand' });
    expect(shielded.needs.find((n: { kind: string }) => n.kind === 'shield')).toMatchObject({ id: suffixId('_가드'), job: slug('검사') });
    const dual = resolveAppearance({ ...archerLook, job: 12, weapon: 1, shield: 1 }, root, api({ shield: { assetKind: 'weapon', weaponType: 1 } }), { action: 'stand' });
    expect(dual.needs.some((n: { kind: string }) => n.kind === 'shield')).toBe(false);
    expect(dual.needs.find((n: { kind: string }) => n.kind === 'weapon')).toMatchObject({ id: suffixId('_단검_단검') });
  });
  it('weapon 0／shield 0／隱形職業／未知性別：不產生任何武器 need', () => {
    for (const look of [{ ...archerLook, weapon: 0 }]) expect(resolveAppearance(look, root, api(), {}).needs.some((n: { kind: string }) => n.kind === 'weapon')).toBe(false);
    expect(resolveAppearance({ ...archerLook, shield: 0 }, root, api(), {}).needs.some((n: { kind: string }) => n.kind === 'shield')).toBe(false);
    expect(resolveAppearance({ ...archerLook, job: 32767 }, root, { lookAsset: (k: string, v: number) => ({ found: true, valid: true, spriteId: v, invisible: k === 'job' && v === 32767 }) }, {}).needs).toEqual([]);
    expect(resolveAppearance({ ...archerLook, weapon: 8, job: 8 }, root, api({ weapon: { weaponType: 12, spriteId: 12 } }), {}).missing.some((m: { role: string }) => m.role === 'weapon')).toBe(true);
  });
});
describe('buildAppearanceScene：Legacy EntityRender.js:366-460 的順序（盾在後面時先畫；weapon、刀光緊接 weapon，最後畫盾）', () => {
  const dirFrame = (layerCount = 1) => ({ iv: 4, f: [{ l: Array.from({ length: layerCount }, () => [0, 0, 0, 0, 0, 1, 1, 0]), a: [0, 0] }] });
  const part = (role: string, kind: string) => {
    const meta = { v: 1, groups: { stand: { d: Array.from({ length: 8 }, () => dirFrame()) } } };
    return { role, need: { kind }, value: { status: 'ready', profile, entry: {}, objects: [{ meta, sprite: { indexedCount: 1, frames: [{ width: 2, height: 2 }] }, images: [{}] }] } };
  };
  const plan = [part('body', 'body'), part('weapon', 'weapon'), part('weaponTrail', 'weapon'), part('shield', 'shield')];
  const roles = (dir: number, extra = {}) => buildAppearanceScene({ plan, profile, action: 'stand', dir, tick: 0, ...extra }).commands.map((c: { role: string }) => c.role);
  it('正面：body → weapon → weaponTrail → shield；dir 2–5：shield 先畫', () => {
    expect(roles(0)).toEqual(['body', 'weapon', 'weaponTrail', 'shield']);
    for (const dir of [2, 3, 4, 5]) expect(roles(dir)).toEqual(['shield', 'body', 'weapon', 'weaponTrail']);
    for (const dir of [1, 6, 7]) expect(roles(dir)).toEqual(['body', 'weapon', 'weaponTrail', 'shield']);
  });
  it('showEquipment=false：武器、刀光、盾都不畫，身體照畫', () => {
    expect(roles(0, { showEquipment: false })).toEqual(['body']);
  });
});

// ---- 換根 ----------------------------------------------------------------------------------------------------
describe('composeSpriteRoot：已發佈 v3 根 + 武器／盾 shard → 新根', () => {
  const published = () => { const r = structuredClone(rawBrowserStore().root); r.client = sha256('sprite fixture'); return r; };
  function spriteRoot() {
    const { f, assets } = spriteStore();
    const built = buildAppearance({ out: f.dir, assets: assets.slice(1), client: sha256('sprite fixture') });
    const root = readStoredJson(readFileSync(join(f.dir, `${built.rootRel}.br`)));
    return { f, root, paths: referencedPaths(root, (rel: string) => readStoredJson(readFileSync(join(f.dir, `${rel}.br`)))) };
  }
  it('只換 weapon／shield／assetSet；其餘欄位（含 raw、jobsex、hair、head）逐位元不變；檔名＝內容雜湊；可重現', () => {
    const { f, root, paths } = spriteRoot();
    try {
      const pub = published(), out = composeSpriteRoot({ published: pub, sprite: root, publishedPaths: [], spritePaths: paths });
      const { assetSet, shards, ...rest } = out.root, { assetSet: _a, shards: pubShards, ...pubRest } = pub;
      expect(rest).toEqual(pubRest); expect(shards.jobsex).toEqual(pubShards.jobsex); expect(shards.hair).toEqual(pubShards.hair); expect(shards.head).toEqual(pubShards.head);
      expect(shards.weapon).toEqual(root.shards.weapon); expect(shards.shield).toEqual(root.shards.shield);
      expect(assetSet).toBe(sha256([...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join('\n')));
      expect(out.rootRel).toBe(`root.${sha256(out.bytes).slice(0, 16)}.json`);
      expect(readStoredJson(out.encoded)).toEqual(out.root);
      expect(composeSpriteRoot({ published: pub, sprite: root, publishedPaths: [], spritePaths: [...paths].reverse() }).rootRel).toBe(out.rootRel);
      // 已發佈的路徑也進 assetSet（舊物件仍被新根引用）
      expect(composeSpriteRoot({ published: pub, sprite: root, publishedPaths: ['obj/0000000000000000.rap'], spritePaths: paths }).root.assetSet).not.toBe(assetSet);
    } finally { f.cleanup(); }
  });
  it('拒絕：已有武器指標、client 不同、sprite root 缺家族或夾帶別的 shard、v2 當已發佈根、預算超過', () => {
    const { f, root, paths } = spriteRoot();
    try {
      const pub = published(), ok = { published: pub, sprite: root, publishedPaths: [], spritePaths: paths };
      expect(() => composeSpriteRoot({ ...ok, published: { ...pub, shards: { ...pub.shards, weapon: {} } } })).toThrow(/already carries/);
      expect(() => composeSpriteRoot({ ...ok, published: { ...pub, client: 'f'.repeat(64) } })).toThrow(/different client/);
      expect(() => composeSpriteRoot({ ...ok, sprite: { ...root, shards: { ...root.shards, weapon: {} } } })).toThrow(/needs weapon and shield/);
      expect(() => composeSpriteRoot({ ...ok, sprite: { ...root, shards: { ...root.shards, shield: null } } })).toThrow(/needs weapon and shield/);
      expect(() => composeSpriteRoot({ ...ok, sprite: { ...root, shards: { ...root.shards, hair: [['shard/hair-1-1.' + '0'.repeat(16) + '.json', 1, 1]] } } })).toThrow(/only weapon\/shield/);
      expect(() => composeSpriteRoot({ ...ok, published: { ...pub, schema: 'ro-appearance-root-v2' } })).toThrow(/must be v3/);
      expect(() => composeSpriteRoot({ ...ok, published: undefined as never })).toThrow();
      const big = { ...pub, hairMap: { ...pub.hairMap, M: Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [String(i), 1 + ((i * 2654435761) >>> 7)])) } };
      expect(() => composeSpriteRoot({ ...ok, published: big })).toThrow(/budget root/);
    } finally { f.cleanup(); }
  });
});

// ---- 預算：武器／盾 shard 上限 32 KiB（其他 shard 仍是 8 KiB），寫入器／參考讀取器／loader 必須一致 --------------------------
describe('sprite shard 預算 32 KiB（寫入器、參考讀取器、loader 同一個界線）', () => {
  const GROUPS = ['stand', 'walk', 'sit', 'attack', 'attack2', 'attack3'];
  function bigStore(minEnc: number) {
    const dir = mkdtempSync(join(tmpdir(), 'sprite-big-')), writer = makeWriter({ out: dir });
    const shard: Loose = { schema: 'ro-appearance-shard-v1', kind: 'weapon', key: 'h-big-male', entries: {} };
    for (let i = 0; encodeStored(Buffer.from(JSON.stringify(shard))).length < minEnc; i++) {
      shard.entries[`w${i}`] = Object.fromEntries(GROUPS.map(g => {
        const rel = `obj/${sha256(`${i}${g}`).slice(0, 16)}.rap`;
        writer.state.referenced.set(rel, { rel, enc: 600, sha256: sha256(rel) });
        return [g, { obj: rel, enc: 600, dec: 4000 }];
      }));
    }
    return { dir, shard, writer, enc: encodeStored(Buffer.from(JSON.stringify(shard))).length };
  }
  it('8 KiB 以上、32 KiB 以內：寫得進、參考讀取器讀得進、loader 取得到 shard（物件缺檔只影響該 need）', async () => {
    const big = bigStore(9000);
    try {
      expect(big.enc).toBeGreaterThan(8192); expect(big.enc).toBeLessThanOrEqual(32768);
      const { rootRel } = writeAppearanceIndexes({ writer: big.writer, shards: [big.shard], client: sha256('big') });
      const { root } = await readAppearance(big.dir, rootRel, { shardRels: [] });
      expect(Object.keys(root.shards.weapon)).toEqual(['h-big-male']);
      const fetch = async (url: string) => {
        const rel = new URL(url).pathname.split('/appearance/')[1], file = join(big.dir, `${rel}.br`);
        const encoded = readFileSync(file); // 物件沒寫進 store：讀檔失敗＝fetch 失敗
        return new Response(brotliDecompressSync(encoded), { headers: { 'content-length': String(encoded.length), 'content-encoding': 'br' } });
      };
      const loader = createAppearanceLoader({ rootUrl: `https://assets.example/appearance/${rootRel}`, fetch });
      const need = { kind: 'weapon', id: 'w0', job: 'h-big', sex: 'male', group: 'stand', dir: 0 };
      await loader.request('paperdoll', [need], 1);
      expect(loader.peek(need)).toMatchObject({ status: 'missing', diagnosticCode: 'INVALID_RO_ASSET' }); // shard 已載入；APPEARANCE_ABSENT 會代表 shard 被預算拒收
    } finally { rmSync(big.dir, { recursive: true, force: true }); }
  });
  it('超過 32 KiB：寫入器拒收（CAP_EXCEEDED shard）', () => {
    const big = bigStore(33000);
    try {
      expect(() => writeAppearanceIndexes({ writer: big.writer, shards: [big.shard], client: sha256('big') })).toThrow(/CAP_EXCEEDED shard/);
    } finally { rmSync(big.dir, { recursive: true, force: true }); }
  });
});

// ---- 兩個驗證器各自擋下手工偽造的 root／shard（同一組錯誤，兩邊都要拒收）-------------------------------------------------
describe('參考讀取器與瀏覽器驗證器對偽造 root／shard 一致拒收', () => {
  const GROUPS = ['stand', 'walk'];
  const entry = (n: number) => Object.fromEntries(GROUPS.map(g => [g, { obj: `obj/${sha256(`${n}${g}`).slice(0, 16)}.rap`, enc: 600, dec: 4000 }]));
  // 把任意 shard 內容放在指定檔名下、手工組一份 root：只有被測的那個欄位是壞的，其餘（assetSet、內容雜湊）都對。
  function craft(opts: { kind?: string; pointerKey?: string; stemKey?: string; shard?: (s: Loose) => void; root?: (r: Loose) => void } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'sprite-craft-')), writer = makeWriter({ out: dir });
    const kind = opts.kind ?? 'weapon', key = 'h-abc-male', shard: Loose = { schema: 'ro-appearance-shard-v1', kind, key, entries: { w1: entry(1), w2: entry(2) } };
    opts.shard?.(shard);
    const bytes = Buffer.from(JSON.stringify(shard)), stem = opts.stemKey ?? opts.pointerKey ?? key;
    const rel = `shard/${kind}-${stem}.${sha256(bytes).slice(0, 16)}.json`; writer.put(rel, bytes);
    const objs = Object.values(shard.entries ?? {}).flatMap((a: Loose) => Object.values(a ?? {}).map((e: Loose) => e?.obj)).filter(Boolean);
    const root: Loose = { ...rootFor(null, null), schema: 'ro-appearance-root-v2', assetSet: '', client: sha256('craft'), generator: 'ro-appearance-gen-v1', jobs: [], jobMap: {}, hairMap: { M: {}, F: {} }, limits: { objEncMax: 262144, objDecMax: 8388608, framesMax: 2048, layersPerFrameMax: 64, dimMax: 1024 } };
    root.profile = { id: 'rbl-compat-1', groups: { stand: 0, walk: 8, sit: 16, attack: 40, attack2: 80, attack3: 88 }, directions: 8, msPerTick: 25, robePass: 'dir3-5-front', order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield'] };
    root.shards = { jobsex: {}, hair: [], head: [], weapon: kind === 'weapon' ? { [opts.pointerKey ?? key]: rel } : null, shield: kind === 'shield' ? { [opts.pointerKey ?? key]: rel } : null };
    opts.root?.(root);
    root.assetSet = sha256([rel, ...objs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join('\n'));
    const rootBytes = Buffer.from(JSON.stringify(root)), rootRel = `root.${sha256(rootBytes).slice(0, 16)}.json`; writer.put(rootRel, rootBytes);
    return { dir, rootRel, root, rel, shard, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  }
  const reads = async (c: ReturnType<typeof craft>) => { try { await readAppearance(c.dir, c.rootRel, { shardRels: [], raw: false }); return 'ok'; } catch (e) { return String((e as Error).message); } };
  const browser = (c: ReturnType<typeof craft>) => {
    const descriptors = validateAppearanceRoot(c.root); return validateAppearanceShard(c.shard, descriptors.get(c.rel)!, c.root.limits);
  };
  it('對照：合法的手工 root／shard 兩邊都收', async () => {
    const c = craft(); try { expect(await reads(c)).toBe('ok'); expect(browser(c).length).toBe(4); } finally { c.cleanup(); }
  });
  it.each([
    ['shard.key 與 root 指標 key 不同', { shard: (s: Loose) => { s.key = 'h-other-male'; } }],
    ['entries 的 id 含大寫／空白', { shard: (s: Loose) => { s.entries['BAD ID'] = entry(9); } }],
    ['entries 的 group 不是已知 group', { shard: (s: Loose) => { s.entries.w1.run = s.entries.w1.stand; } }],
    ['entries 的物件路徑不合規', { shard: (s: Loose) => { s.entries.w1.stand.obj = 'obj/xyz.rap'; } }],
    ['多出 range 欄位（那是 hair／head 的格式）', { shard: (s: Loose) => { s.range = [1, 2]; } }],
    ['root 指標 key 沒有性別尾巴', { pointerKey: 'h-abc', shard: (s: Loose) => { s.key = 'h-abc'; } }],
    ['root 指標路徑與 key 不符', { stemKey: 'h-zzz-male' }],
  ] as const)('壞：%s', async (_name, opts) => {
    const c = craft(opts as never);
    try {
      expect(await reads(c)).not.toBe('ok');
      expect(() => browser(c)).toThrow();
    } finally { c.cleanup(); }
  });
  it('shield 家族同一組規則；weapon／shield 指標在 root 的位置互換＝拒收', async () => {
    const c = craft({ kind: 'shield' });
    try { expect(await reads(c)).toBe('ok'); expect(browser(c).length).toBe(4); } finally { c.cleanup(); }
    const swapped = craft({ kind: 'shield', root: (r: Loose) => { r.shards.weapon = r.shards.shield; r.shards.shield = null; } });
    try { expect(await reads(swapped)).not.toBe('ok'); expect(() => browser(swapped)).toThrow(); } finally { swapped.cleanup(); }
  });
  it('storePath：sprite shard 檔名必須有小寫 key 與性別', () => {
    const h = 'a'.repeat(16);
    for (const ok of [`shard/weapon-h-abc-male.${h}.json`, `shard/shield-abc-female.${h}.json`]) expect(storePath(ok, 'shard')).toBe(ok);
    for (const bad of [`shard/weapon-h-abc.${h}.json`, `shard/weapon-H-abc-male.${h}.json`, `shard/shield-abc-other.${h}.json`, `shard/trail-abc-male.${h}.json`, `shard/weapon--${h}.json`, `shard/weapon-h-abc-male.${h}.json.br`])
      expect(() => storePath(bad, 'shard'), bad).toThrow();
  });
});

describe('靜態路由（行程內）：sprite shard 的名稱規則與 32 KiB／8 KiB 上限', () => {
  const h = 'b'.repeat(16);
  const fakeResponse = () => { const r: Loose = { status: 0, headers: {}, writeHead(code: number, headers: Loose) { r.status = code; r.headers = headers ?? {}; }, end(body?: Buffer) { r.body = body; }, setHeader() {}, write() {}, on() {}, once() {}, emit() {}, headersSent: false }; return r; };
  async function serve(root: string, name: string) {
    const res = fakeResponse(), req: Loose = { url: `/ro/client/appearance/${name}`, method: 'GET', headers: { 'accept-encoding': 'br' } };
    const handled = await serveAppearanceStatic(`/ro/client/appearance/${name}`, root, res, req, {});
    return handled === true ? res.status : 404;
  }
  it('名稱規則與大小界線', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sprite-static-'));
    try {
      const put = (name: string, bytes: Buffer) => { const target = join(root, 'ro/client/appearance', `${name}.br`); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes); };
      const small = brotliCompressSync(Buffer.from('{}')), twenty = brotliCompressSync(Buffer.concat(Array.from({ length: 600 }, (_, i) => Buffer.from(sha256(String(i)), 'hex'))));
      expect(twenty.length).toBeGreaterThan(8192);
      for (const name of [`shard/weapon-h-abc-male.${h}.json`, `shard/shield-abc-female.${h}.json`, `shard/weapon-h-abc.${h}.json`, `shard/weapon-H-abc-male.${h}.json`, `shard/shield-abc-other.${h}.json`]) put(name, small);
      put(`shard/weapon-h-big-male.${h}.json`, twenty); put(`shard/head-1-9.${h}.json`, twenty);
      put(`shard/shield-big-male.${h}.json`, Buffer.alloc(32769)); put(`shard/js-novice-male.${h}.json`, Buffer.alloc(8193));
      expect(await serve(root, `shard/weapon-h-abc-male.${h}.json`)).toBe(200);
      expect(await serve(root, `shard/shield-abc-female.${h}.json`)).toBe(200);
      expect(await serve(root, `shard/weapon-h-big-male.${h}.json`)).toBe(200);
      for (const name of [`shard/weapon-h-abc.${h}.json`, `shard/weapon-H-abc-male.${h}.json`, `shard/shield-abc-other.${h}.json`, `shard/shield-big-male.${h}.json`, `shard/head-1-9.${h}.json`, `shard/js-novice-male.${h}.json`]) expect(await serve(root, name), name).toBe(404);
      for (const [name, valid] of [[`shard/weapon-h-abc.${h}.json`, false], [`shard/weapon-h-abc-male.${h}.json`, true], [`shard/trail-abc-male.${h}.json`, false]] as const)
        expect(isAppearanceStaticPath(`/ro/client/appearance/${name}`), name).toBe(valid);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

// R3：取景只看身體（Legacy EntityRender renderLayer 只在 type==='body' 累計 boundingRect）；刀光用加亮混色；有武器的攻擊幀身體不可為空。
describe('武器層取景與刀光混色', () => {
  const profile = { id: 'rbl-compat-1', msPerTick: 25, order: ['body', 'hair', 'weapon', 'shield'] };
  const part = (role: string, width: number, height: number, frames: number, layer: unknown[]) => ({ role, value: { status: 'ready', profile, entry: {},
    objects: [{ meta: { v: 1, groups: { attack: { d: Array.from({ length: 8 }, () => ({ iv: 4, f: Array.from({ length: frames }, () => ({ l: [layer], a: [0, 0] })) })) } } },
      sprite: { indexedCount: 1, frames: [{ width, height }] }, images: [{ id: role }] }] } });
  const body = () => part('body', 10, 20, 8, [0, 0, 0, 0, 0, 1, 1, 0]);
  const big = (role: string) => part(role, 400, 400, 8, [0, 0, 50, -300, 0, 1, 1, 0]);
  const options = (plan: unknown[], tick = 0) => ({ plan, profile, action: 'attack', dir: 2, tick });

  it('武器、刀光、盾再大也不改變取景：與只有身體時完全相同', () => {
    const only = measureAppearanceBounds(options([body()]));
    expect(only).toEqual({ left: -5, right: 5, top: -10, bottom: 10 });
    for (const roles of [['weapon'], ['weaponTrail'], ['shield'], ['weapon', 'weaponTrail', 'shield']])
      expect(measureAppearanceBounds(options([body(), ...roles.map(big)])), roles.join()).toEqual(only);
  });

  it('沒有身體時武器不會自己撐出取景（bounds 為 null，狀態走 unavailable 而非縮人）', () => {
    expect(measureAppearanceBounds(options([big('weapon')]))).toBeNull();
  });

  it('有武器的攻擊每一幀都畫出身體（身體命令存在且帶圖），武器／刀光不取代身體', () => {
    for (let tick = 0; tick < 8 * 4 * 25; tick += 25) {
      const commands = buildAppearanceScene(options([body(), big('weapon'), big('weaponTrail')], tick)).commands;
      expect(commands.filter(c => c.role === 'body' && c.image), `tick ${tick}`).toHaveLength(1);
      expect(commands.findIndex(c => c.role === 'body')).toBeLessThan(commands.findIndex(c => c.role === 'weapon'));
      expect(commands.findIndex(c => c.role === 'weapon')).toBeLessThan(commands.findIndex(c => c.role === 'weaponTrail'));
    }
  });

  it('刀光以加亮混色半透明繪製，其他層維持一般混色', () => {
    const drawn: Array<{ op: string; alpha: number }> = [];
    const ctx: Loose = { globalCompositeOperation: 'source-over', globalAlpha: 1, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      drawImage() { drawn.push({ op: ctx.globalCompositeOperation, alpha: ctx.globalAlpha }); } };
    // save/restore 不還原狀態的假 ctx：每次畫前重設，確認 paintCommand 自己決定混色
    for (const role of ['body', 'weapon', 'weaponTrail', 'shield']) {
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      paintCommand(ctx, { role, image: {}, sprite: { width: 4, height: 4 }, x: 0, y: 0, mirror: false, scaleX: 1, scaleY: 1, rotation: 0, color: [255, 255, 255, 255] }, () => ({}));
    }
    expect(drawn).toEqual([{ op: 'source-over', alpha: 1 }, { op: 'source-over', alpha: 1 }, { op: 'lighter', alpha: 0.5 }, { op: 'source-over', alpha: 1 }]);
  });
});
