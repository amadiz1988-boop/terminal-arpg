// G8L-211 G2：素材完整性判定（Native 可推外觀值全集 × 各畫面素材庫的鍵快照 → 有／退回／缺／原廠無）。
// 由 E:/codex-task-data/g211-asset-render-audit/tools/coverage.mjs 收編：同樣呼叫 Web 的真函式（createLookAssets、resolveAppearance、odinRawParts）
// 和 vendored roBrowserLegacy DBManager 的路徑函式；差別只在輸入——全集讀 scripts/data/look-universe.json，素材庫讀 scripts/data/asset-keys/*.json，
// 不讀私有檔、不需要客戶端（CI 可跑）。客戶端有沒有某個檔（「原廠無」）讀 scripts/data/asset-coverage-original-absent.json。
// 原廠對照：原廠客戶端把 data.grf 整包出貨，路徑一定都在，沒有的檔回 null 該層就不畫（roBrowserLegacy FileManager.js:199-238、EntityRender.js:1066-1092）；
// 網頁只能預先打包子集，所以由這份檢查代替「GRF 一定有」的保證。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadOwners, ownerUrl } from './private-asset-owners.mjs';
import { resolveItemIcon } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { KEYS_DIR, listKeyFiles, readKeys, rblKeySet, unpackInts } from './asset-coverage-keys.mjs';

const repo = join(import.meta.dirname, '..', '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const VDB = join(DASH, 'vendor/rbl/DB');
export const PATHS = {
  universe: join(repo, 'scripts/data/look-universe.json'),
  universeClient: join(repo, 'scripts/data/look-universe-client.json'),
  openJobs: join(repo, 'scripts/data/ro-player-job-universe.json'),
  absent: join(repo, 'scripts/data/asset-coverage-original-absent.json'),
  baseline: join(repo, 'scripts/data/asset-coverage-baseline.json'),
  resolver: join(DASH, 'ro-asset-resolver.js'),
  showcaseManifest: join(repo, 'public/ro/client/showcase/manifest.json'),
  rblRecord: join(repo, 'docs/project-control/odin-rbl-v1-private-assets.json'),
  index: (n) => join(repo, `docs/ro-asset-index/${n}.json`),
  gachaPool: join(repo, 'docs/ro-asset-index/gacha-costume-pool.tsv'), // 轉蛋池（itemId<TAB>name）；轉蛋道具的外觀 view／部位在 equipment.json
  gachaPulled: join(repo, 'docs/project-control/gacha-pulled-for-assets.json'), // 因畫不出來而從池拿掉的道具（找到素材才放回）
};

/** 畫面（選角＝裝備頁判定相同，合為一欄）。R4：奧丁之眼（主角、他人、怪）只走 rbl＋Legacy（A1 #708，自寫路徑已封存），合為 odin_eye。
 *  ranking_fallback＝排行榜 RAP1 整頁載入失敗時改用 showcase 的那一頁（app.js:2911-2951），只算一般全集，不算轉蛋池。 */
export const SCREENS = ['charselect_equip', 'ranking', 'ranking_fallback', 'odin_eye'];
/** 會畫角色的畫面（轉蛋池每件都要在這些畫面有圖；退回頁不算）。 */
export const GACHA_SCREENS = ['charselect_equip', 'ranking', 'odin_eye'];
/** 素材庫登記表：快照檔 → 哪些畫面讀它。新增快照檔卻沒登記在這裡＝紅（沒登記到場景表）。 */
export const LIBRARIES = {
  rap1: { screens: ['charselect_equip', 'ranking'], what: 'RAP1 root＋shard（legacy refs；raw v3 只有已封存的自寫眼讀，不再算）' },
  showcase: { screens: ['ranking_fallback'], what: 'showcase manifest（預合成 PNG，排行榜整頁退回用）' },
  rbl: { screens: ['odin_eye'], what: 'rbl 原檔樹 index＋scope（奧丁之眼 Legacy）' },
};
export const CATEGORIES = ['job_sex', 'job_sex_ext', 'hair_style', 'hair_color', 'cloth_color', 'head_top', 'head_mid', 'head_low', 'robe_view_job', 'weapon_view_job', 'shield_view', 'monster', 'map', 'gacha_pool', 'gacha_item_icon'];

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const imp = (p) => import(pathToFileURL(p).href);
const range = (a, b) => Array.from({ length: Number(b) - Number(a) + 1 }, (_, i) => Number(a) + i);
const SEXN = (s) => (s === 1 ? 'male' : 'female');
export const rblKey = (name) => String(name).replaceAll('\\', '/').replace(/[A-Z]/g, (c) => c.toLowerCase()); // = rbl-client-static.mjs rblKey

/** 轉蛋池缺一件就紅（不吃基準、「原廠無」也不豁免）：畫不出的就從池拿掉。 */
export const ZERO_TOLERANCE = new Set(['gacha_pool', 'gacha_item_icon']);
const BASE = { job: 0, hair: 1, weapon: 0, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: 1, body: 0 };
const lookOf = (o) => ({ ...BASE, ...o });
const RANK = { have: 3, fallback: 2, missing: 1 };

/** ro-asset-resolver.js 的 job id → showcase 身體鍵（job-table 區塊）。 */
export function jobBodyKeysOf(resolverSource) {
  const block = resolverSource.slice(resolverSource.indexOf('job-table:begin keys'), resolverSource.indexOf('job-table:end keys'));
  return Object.fromEntries([...block.matchAll(/(\d+): '([a-z_]+)'/g)].map((m) => [m[1], m[2]]));
}

/** vendored Legacy 表＋DBManager 路徑函式原文（classNum：nameid→客戶端 ClassNum，只有算「客戶端有沒有」時才給）。 */
async function legacyDb(classNum = null, names = {}) {
  const T = {};
  for (const [k, f] of Object.entries({ JobId: 'Jobs/JobConst.js', ClassTable: 'Jobs/JobNameTable.js', PaletteTable: 'Jobs/PalNameTable.js',
    WeaponJobTable: 'Jobs/WeaponJobTable.js', HairIndexTable: 'Jobs/HairIndexTable.js', AllMountTable: 'Jobs/AllMountTable.js',
    MonsterTable: 'Monsters/MonsterTable.js', ItemTable: 'Items/ItemTable.js', HatTable: 'Items/HatTable.js', ShieldTable: 'Items/ShieldTable.js',
    WeaponTable: 'Items/WeaponTable.js', WeaponType: 'Items/WeaponType.js', WeaponTypeExpansion: 'Items/WeaponTypeExpansion.js', RobeTable: 'Items/RobeTable.js' }))
    T[k] = (await imp(`${VDB}/${f}`)).default;
  const src = readFileSync(`${VDB}/DBManager.js`, 'utf8').replace(/\r\n/g, '\n');
  const method = (name) => {
    const at = src.search(new RegExp(`\\n\\tstatic ${name}\\(`));
    if (at < 0) throw Error(`DBManager method missing: ${name}`);
    return src.slice(at + 1, src.indexOf('\n\t}\n', at) + 3);
  };
  const METHODS = ['isPlayer', 'isDoram', 'isNPC', 'isMercenary', 'isHomunculus', 'getBodyPath', 'getBodyPalPath', 'getHeadPath', 'getHeadPalPath',
    'getHatPath', 'getRobePath', 'getRobePathNoSex', 'isShieldItem', 'isShield', 'hasJobShieldSprite', 'getShieldPath', 'getShieldViewID', 'getWeaponType', 'getWeaponPath', 'getWeaponViewID'];
  const constBlock = src.slice(src.indexOf('const ASSASSIN_DUAL_WEAPON_TYPES'), src.indexOf('\nlet lua;'));
  const sexTable = /const SexTable = [^\n]+/.exec(src)[0];
  const tables = { ...T };
  if (classNum) { // 原廠客戶端 iteminfo 的 ClassNum（lazyInit，DBManager.js:640-645）；null＝iteminfo 沒填，沿用靜態表
    tables.ItemTable = { ...T.ItemTable };
    for (const [id, c] of Object.entries(classNum)) if (Number.isInteger(c) && c > 0) tables.ItemTable[id] = { ...T.ItemTable[id], ClassNum: c };
  }
  // 頭飾／披風檔名：客戶端 accname／spriterobename 優先，客戶端沒有的 view 才用 vendored 表（只有重產「原廠無」清單時才給）
  if (names.hat) tables.HatTable = { ...T.HatTable, ...names.hat };
  if (names.robe) tables.RobeTable = { ...T.RobeTable, ...names.robe };
  const tableNames = Object.keys(T);
  const DB = new Function(...tableNames, 'PACKETVER', `${constBlock}\n${sexTable}\nclass DB {\n${METHODS.map(method).join('\n')}\n}\nreturn DB;`)(...tableNames.map((k) => tables[k]), { value: 20211103 });
  return { DB, T };
}

/** Legacy（plan B）會為這個 role 讀的檔；[[basePath, 'spr'|'pal'|'robe', alt?]] */
function legacyFiles(db, l, role) {
  const S = l.sex;
  switch (role) {
    case 'body': { const out = [[db.getBodyPath(l.job, S), 'spr']]; if (l.clothesColor > 0) out.push([db.getBodyPalPath(l.job, l.clothesColor, S), 'pal']); return out; }
    case 'hair': { const out = [[db.getHeadPath(l.hair, l.job, S), 'spr']]; if (l.hairColor > 0) out.push([db.getHeadPalPath(l.hair, l.hairColor, l.job, S), 'pal']); return out; }
    case 'headTop': case 'headMid': case 'headBottom': return [[db.getHatPath(l[role], S), 'spr']];
    case 'robe': return [[db.getRobePath(l.robe, l.job, S), 'robe', db.getRobePathNoSex(l.robe, l.job, S)]]; // EntityView.js:913-923
    case 'weapon': return [[db.getWeaponPath(l.weapon, l.job, S), 'spr']];
    case 'shield': { // EntityView.js LoadView：item 專屬圖失敗 → getShieldPath(getShieldViewID) 再試一次
      const first = db.getShieldPath(l.shield, l.job, S), alt = db.getShieldPath(db.getShieldViewID(l.shield), l.job, S);
      return [[first, 'spr', alt && alt !== first ? alt : null]];
    }
  }
  return [];
}
/** has(完整檔名) → truthy。spr＝.spr+.act；pal＝單檔；robe＝.act 在 p、.spr 在 p 或 alt。 */
function oneFile([p, kind, alt], has) {
  if (!p) return null;
  if (kind === 'pal') return has(p);
  if (kind === 'robe') return has(`${p}.act`) && (has(`${p}.spr`) || (alt && has(`${alt}.spr`)));
  const both = (a) => has(`${a}.spr`) && has(`${a}.act`);
  return both(p) || (alt ? both(alt) : false);
}
const filesPresent = (files, has) => files.length > 0 && files.every((f) => oneFile(f, has));

export async function loadContext({ keysDir = KEYS_DIR, universe = null, absent = undefined, clientNames = {} } = {}) {
  const uni = universe ?? readJson(PATHS.universe);
  const open = readJson(PATHS.openJobs);
  const JS = open.jobs.flatMap((j) => j.sexes.map((s) => ({ job: j.id, sex: s === 'male' ? 1 : 0, label: `${j.id}-${s}` })));
  const openIds = new Set(open.jobs.map((j) => j.id));
  const client = readJson(PATHS.universeClient);
  const { DB, T } = await legacyDb();
  const { DB: DBclient } = await legacyDb(client.classNum, clientNames);
  const files0 = new Set(listKeyFiles(keysDir));
  const rblSnap = files0.has('rbl') ? readKeys('rbl', keysDir) : null;
  // 奧丁之眼讀的 DB：vendored 表＋眼睛進場前套進去的表（record.paperdoll.tables，同 odin-rbl-stage installLookTables）
  const { DB: DBeye } = await legacyDb(rblSnap?.tables.classNum ?? null, rblSnap ? { hat: rblSnap.tables.hat, robe: rblSnap.tables.robe } : {});
  const { createLookAssets } = await imp(`${DASH}/ro-look-assets.mjs`);
  const { resolveAppearance, resolveJobKey } = await imp(`${DASH}/appearance-paperdoll.mjs`);
  const entries = (n) => readJson(PATHS.index(n)).entries;
  const equipmentIndex = readJson(PATHS.index('equipment')), equipment = equipmentIndex.entries;
  // A3（#713）：頭飾／披風 view 索引＝equipment.json 的 clientViewIndex（頁面由 ro-asset-resolver.mjs:77 交給 createLookAssets 的 lookViews）
  const lookApi = createLookAssets({ equipment, items: entries('items'), paperDoll: entries('paper-doll'), lookViews: equipmentIndex.clientViewIndex ? [equipmentIndex.clientViewIndex] : [] });
  const files = new Set(listKeyFiles(keysDir));
  const snap = Object.fromEntries(Object.keys(LIBRARIES).filter((n) => files.has(n)).map((n) => [n, readKeys(n, keysDir)]));
  for (const n of Object.keys(LIBRARIES)) if (!snap[n]) throw Error(`缺鍵快照 ${keysDir}/${n}.json（${LIBRARIES[n].what}）`);
  const ctx = { uni, open, JS, openIds, client, DB, DBeye, DBclient, T, lookApi, resolveAppearance, resolveJobKey, snap, keysDir,
    jobBodyKeys: jobBodyKeysOf(readFileSync(PATHS.resolver, 'utf8')), eqByItem: new Map(equipment.map((e) => [e.itemId, e])) };
  ctx.absent = absent === undefined ? (existsSync(PATHS.absent) ? readJson(PATHS.absent) : null) : absent;
  decodeLibraries(ctx);
  return ctx;
}

function decodeLibraries(ctx) {
  const { rap1, showcase, rbl } = ctx.snap;
  const ints = (t) => new Set(unpackInts(t));
  const L = rap1.legacy;
  ctx.root = { schema: rap1.rootSchema, jobMap: rap1.jobMap, hairMap: rap1.hairMap, shards: { jobsex: Object.fromEntries(rap1.jobsexKeys.map((k) => [k, 1])), head: [], hair: [] } };
  ctx.L = {
    jobsex: Object.fromEntries(Object.entries(L.jobsex).map(([k, v]) => [k, { bodyColors: ints(v.bodyColors), robe: ints(v.robe) }])),
    head: { male: ints(L.head.male), female: ints(L.head.female) },
    hairColors: Object.fromEntries(['male', 'female'].map((s) => [s, Object.fromEntries(Object.entries(L.hairColorsByStyle[s]).map(([id, c]) => [id, ints(c)]))])),
    weapon: L.weapon, shield: L.shield,
  };
  ctx.SC = {
    body: new Set(showcase.body), hair: new Set(showcase.hair), headgearByView: showcase.headgearByView, headByItem: showcase.headByItem,
    weapon: showcase.weapon, weaponByView: showcase.weaponByView, shield: showcase.shield,
  };
  const rblSet = rblKeySet(rbl);
  ctx.rblHas = (latin) => rblSet.has(rblKey(latin));
  ctx.scope = { mobs: new Set(unpackInts(rbl.scope.mobs)), mobsAbsent: new Set(unpackInts(rbl.scope.mobsAbsent)) };
  ctx.maps = { covered: new Set(rbl.maps.covered), uncovered: rbl.maps.uncovered };
}

// ---------------------------------------------------------------- 各庫判定（同 coverage.mjs）
function legacyRole(ctx, look, role) {
  const r = ctx.resolveAppearance(look, ctx.root, ctx.lookApi, { action: 'stand' });
  if (r.missing.some((m) => m.role === role)) return false;
  const p = r.plan.find((x) => x.role === role);
  if (!p) return false;
  const n = p.need, sex = n.sex, L = ctx.L;
  switch (n.kind) {
    case 'body': return !!L.jobsex[`${n.id}-${sex}`]?.bodyColors.has(n.color);
    case 'hair': return !!L.hairColors[sex][n.id]?.has(n.color);
    case 'head': return L.head[sex].has(n.id);
    case 'robe': return !!L.jobsex[`${n.job}-${sex}`]?.robe.has(n.id);
    default: // refs 的 weapon／shield 為 null（無 shard，appearance-loader.mjs:100-102）；快照一旦有了分片，這裡要接上判定，不能默默當缺
      if (L.weapon || L.shield) throw Error('RAP1 快照已有 weapon／shield 分片：asset-coverage.mjs legacyRole 要先接上判定');
      return false;
  }
}
const WEAPON_KEYS = { 1: 'dagger', 2: 'sword', 3: 'twoHandSword', 4: 'spear', 5: 'twoHandSpear', 6: 'axe', 7: 'twoHandAxe', 8: 'club', 10: 'rod', 11: 'bow', 17: 'revolver' };
const SHIELD_KEYS = { 1: 'guard', 2: 'buckler', 3: 'shield', 4: 'mirrorShield' };
/** ro-asset-resolver.js resolveLookPaperDoll 同規則。 */
function showcaseRole(ctx, look, role) {
  const { SC, lookApi } = ctx;
  const q = (k, o) => lookApi.lookAsset(k, look[k], o), sex = SEXN(look.sex), bodyKey = `${ctx.jobBodyKeys[look.job]}-${sex}`;
  const head = (kind, slot) => {
    const r = q(kind);
    if (!r.spriteId) return false;
    const v = SC.headgearByView[r.spriteId];
    return v?.slot === slot ? v.sexes.includes(sex) : !!SC.headByItem[slot]?.[r.itemId]?.split(',').includes(sex);
  };
  const weapon = (r) => {
    if (!r.spriteId) return false;
    const a = ctx.eqByItem.get(r.itemId)?.paperDollAsset;
    return !!(SC.weaponByView[r.spriteId]?.includes(bodyKey) || SC.weapon[a?.key ?? WEAPON_KEYS[r.spriteId]]?.includes(bodyKey) || SC.weapon[a?.fallbackKey]?.includes(bodyKey));
  };
  const layer = {
    body: () => SC.body.has(bodyKey), hair: () => look.hair !== 0 && SC.hair.has(`${sex}-${q('hair').spriteId}`),
    headTop: () => head('headTop', 'headTop'), headMid: () => head('headMid', 'headMid'), headBottom: () => head('headBottom', 'headLow'),
    weapon: () => weapon(q('weapon')),
    shield: () => { const s = q('shield'); return s.assetKind === 'weapon' ? weapon(s) : !!(s.spriteId && SC.shield[SHIELD_KEYS[s.spriteId]]?.includes(bodyKey)); },
    robe: () => false,
  };
  return { body: layer.body(), hair: layer.hair(), role: layer[role]() };
}
const rblRole = (ctx, look, role) => (filesPresent(legacyFiles(ctx.DBeye, look, role), ctx.rblHas) ? 'have' : 'missing');

/** 一個 look 的一個 role → 各畫面的 have／fallback／missing。 */
export function evalLook(ctx, look, role) {
  const leg = legacyRole(ctx, look, role) ? 'have' : 'missing';
  const sc = showcaseRole(ctx, look, role); // 排行榜整頁退回 showcase：身體和頭髮都在，該層才算（pre-composed 疊層，披風沒有）
  const fb = role === 'body' ? sc.body : role === 'hair' ? sc.body && sc.hair : sc.body && sc.hair && sc.role;
  // A1：奧丁之眼不再看外觀閘門（covers 只看地圖），圖層缺就由 Legacy 自己跳過——所以 rbl 樹裡沒有那個檔就是缺（rblRole）
  return { charselect_equip: leg, ranking: leg, ranking_fallback: fb ? 'have' : 'missing', odin_eye: rblRole(ctx, look, role) };
}
const best = (a, b) => (!a ? b : Object.fromEntries(SCREENS.map((s) => [s, RANK[b[s]] > RANK[a[s]] ? b[s] : a[s]])));

// ---------------------------------------------------------------- 列舉：全集 → [{category, value, detail, role, looks[], clientFlag}]
/** 每一列＝一個 (類別, 值, 細項)；looks 是同一列的代表 look（武器盾牌是同 view 的各 item，取最好的）。 */
export function* enumerateRows(ctx) {
  const { uni, JS, openIds } = ctx;
  for (const j of uni.jobs) for (const s of j.sexes) {
    const sex = s === 'male' ? 1 : 0;
    yield { category: openIds.has(j.id) ? 'job_sex' : 'job_sex_ext', value: j.id, detail: s, role: 'body', looks: [lookOf({ job: j.id, sex })] };
  }
  const { style, color, cloth } = uni.hair;
  const HAIRS = range(style.min, style.max), COLORS = range(color.min, color.max), CLOTHS = range(cloth.min, cloth.max);
  for (const sex of [1, 0]) for (const h of HAIRS) yield { category: 'hair_style', value: h, detail: SEXN(sex), role: 'hair', looks: [lookOf({ hair: h, sex })] };
  for (const sex of [1, 0]) for (const c of COLORS) yield { category: 'hair_color', value: c, detail: SEXN(sex), role: 'hair', aggregate: HAIRS.map((h) => lookOf({ hair: h, hairColor: c, sex })) };
  for (const x of JS) for (const c of CLOTHS) yield { category: 'cloth_color', value: c, detail: x.label, role: 'body', looks: [lookOf({ job: x.job, sex: x.sex, clothesColor: c })] };
  for (const [category, role, list] of [['head_top', 'headTop', uni.head.top], ['head_mid', 'headMid', uni.head.mid], ['head_low', 'headBottom', uni.head.low]])
    for (const h of list) for (const sex of [1, 0]) yield { category, value: h.view, detail: SEXN(sex), role, looks: [lookOf({ [role]: h.view, sex })] };
  for (const r of uni.robe) for (const x of JS) yield { category: 'robe_view_job', value: r.view, detail: x.label, role: 'robe', looks: [lookOf({ job: x.job, sex: x.sex, robe: r.view })] };
  // 武器／盾：Native 送 nameid，universe 的 view＝客戶端 ClassNum；view 0＝iteminfo 無 ClassNum（Legacy 不畫），不在判定範圍
  for (const [category, role, list] of [['weapon_view_job', 'weapon', uni.weapon], ['shield_view', 'shield', uni.shield]])
    for (const g of list) if (g.view > 0) for (const x of JS)
      yield { category, value: g.view, detail: x.label, role, looks: g.items.map((id) => lookOf({ job: x.job, sex: x.sex, [role]: id })) };
  for (const m of uni.monster) yield { category: 'monster', value: m.id, detail: '', role: 'monster' };
  // 地圖（A1）：樹涵蓋的＋涵蓋不了的（world.uncovered，客戶端沒檔，原廠無）。鍵＝地圖名。
  for (const map of [...ctx.maps.covered, ...ctx.maps.uncovered].sort()) yield { category: 'map', value: map, detail: '', role: 'map' };
  yield* gachaRows(ctx);
}

/** 轉蛋池：池內每件有外觀的道具 × 它佔的每個部位 × 可穿職業性別。PLAN／R3。
 *  池＝docs/ro-asset-index/gacha-costume-pool.tsv（拿掉的道具已不在池內，gacha-pulled-for-assets.json）；部位、view、可穿職業、性別＝equipment.json 該道具列
 *  （itemId、equipLocations、viewId、jobs、gender；Native item_db 的 Locations／View／Job／Gender）。可穿職業：jobs 含 All＝世界樹開放的 26 職業，性別 Both＝男女。
 *  頭飾與職業無關（getHatPath(view, sex)，DBManager.js），整列算 weight＝該性別的職業數；披風逐職業算。 */
const GACHA_ROLE = { Costume_Head_Top: 'headTop', Costume_Head_Mid: 'headMid', Costume_Head_Low: 'headBottom', Costume_Garment: 'robe' };
export function gachaPool() {
  const equipment = new Map(readJson(PATHS.index('equipment')).entries.map((e) => [e.itemId, e]));
  const ids = readFileSync(PATHS.gachaPool, 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => Number(l.split('\t')[0]));
  const pulled = existsSync(PATHS.gachaPulled) ? readJson(PATHS.gachaPulled).items.map((i) => i.itemId) : [];
  const rows = [], noLook = [], unknown = [];
  for (const id of ids) {
    const e = equipment.get(id);
    if (!e) { unknown.push(id); continue; }
    const roles = (e.equipLocations ?? []).map((l) => GACHA_ROLE[l]).filter(Boolean);
    if (e.viewId == null || !roles.length) { noLook.push(id); continue; } // 隱形類（沒有外觀 view）：畫面上本來就沒有圖層
    rows.push({ id, view: e.viewId, roles, jobs: e.jobs ?? {}, gender: e.gender });
  }
  return { ids, pulled, rows, noLook, unknown };
}
function* gachaRows(ctx) {
  const { rows } = gachaPool();
  const open = ctx.JS, sexes = (g) => (g === 'Male' ? [1] : g === 'Female' ? [0] : [1, 0]);
  for (const r of rows) {
    if (!r.jobs.All) throw Error(`轉蛋道具 ${r.id} 的 jobs 不是 All（${Object.keys(r.jobs)}）：gachaRows 要先接上職業限制`);
    for (const role of r.roles) for (const sex of sexes(r.gender)) {
      if (role === 'robe') for (const x of open.filter((j) => j.sex === sex)) yield { category: 'gacha_pool', value: r.id, detail: `${role}|${x.label}`, role, looks: [lookOf({ job: x.job, sex, robe: r.view })] };
      else yield { category: 'gacha_pool', value: r.id, detail: `${role}|${SEXN(sex)}`, role, weight: open.filter((j) => j.sex === sex).length, looks: [lookOf({ [role]: r.view, sex })] };
    }
  }
}

function evalRow(ctx, row) {
  if (row.role === 'map') return { odin_eye: ctx.maps.covered.has(row.value) ? 'have' : 'missing' };
  if (row.role === 'monster') {
    const p = ctx.DBeye.getBodyPath(row.value, 0);
    const file = row.value in ctx.T.MonsterTable && filesPresent([[p, 'spr']], ctx.rblHas);
    return { odin_eye: ctx.scope.mobs.has(row.value) && file ? 'have' : 'missing' };
  }
  if (row.aggregate) { // hair_color：全部髮型都有才算有
    const all = row.aggregate.map((l) => ({ leg: legacyRole(ctx, l, 'hair'), rbl: filesPresent(legacyFiles(ctx.DBeye, l, 'hair'), ctx.rblHas) }));
    const leg = all.every((a) => a.leg) ? 'have' : 'missing', rbl = all.every((a) => a.rbl) ? 'have' : 'missing';
    const sc = row.aggregate.every((l) => showcaseRole(ctx, l, 'hair').hair) ? 'have' : 'missing';
    return { charselect_equip: leg, ranking: leg, ranking_fallback: sc, odin_eye: rbl };
  }
  let acc = null;
  for (const l of row.looks) {
    acc = best(acc, evalLook(ctx, l, row.role));
    if (SCREENS.every((s) => acc[s] === 'have')) break;
  }
  return acc;
}
/** 客戶端（原廠）有沒有這一列的檔（沒給客戶端清單時回 null）。clientHas：Legacy 路徑（latin1）→ 布林。 */
export function clientHasRow(ctx, row, clientHas) {
  if (row.role === 'monster') return row.value in ctx.T.MonsterTable && filesPresent([[ctx.DB.getBodyPath(row.value, 0), 'spr']], clientHas);
  const looks = row.aggregate ?? row.looks;
  const present = (l) => filesPresent(legacyFiles(ctx.DBclient, l, row.role), clientHas);
  return row.aggregate ? looks.every(present) : looks.some(present);
}
const absentKey = (row) => `${row.value}|${row.detail}`;
const SCREENS_OF = (row) => (row.role === 'monster' || row.role === 'map' ? ['odin_eye'] : row.category === 'gacha_pool' ? GACHA_SCREENS : SCREENS);

/** 全部畫面×類別的有／缺統計。cell＝{total, have, fallback, missing, absent, byValue:{值:缺幾筆}}。 */
export function computeCoverage(ctx, itemIcon = resolveItemIcon) {
  const cells = {};
  const absentSet = Object.fromEntries(Object.entries(ctx.absent?.absent ?? {}).map(([c, list]) => [c, new Set(list)]));
  for (const row of enumerateRows(ctx)) {
    const res = evalRow(ctx, row);
    // 地圖的「原廠無」＝A1 world.uncovered（客戶端沒有 .gnd／貼圖，逐張記了理由）；數量不准比基準多（compareBaseline）
    const isAbsent = row.role === 'map' ? ctx.maps.uncovered.includes(row.value) : !ZERO_TOLERANCE.has(row.category) && !!absentSet[row.category]?.has(absentKey(row));
    const w = row.weight ?? 1;
    for (const screen of SCREENS_OF(row)) {
      const cell = (cells[`${screen}/${row.category}`] ??= { total: 0, have: 0, fallback: 0, missing: 0, absent: 0, byValue: {} });
      cell.total += w;
      if (res[screen] === 'have') cell.have += w;
      else if (res[screen] === 'fallback') cell.fallback += w;
      else if (isAbsent) cell.absent += w;
      else { cell.missing += w; cell.byValue[row.value] = (cell.byValue[row.value] ?? 0) + w; }
    }
  }
  // An icon is keyed once per item ID (Legacy DBManager.js:2895-2900).
  const ids = new Set(gachaPool().ids);
  const icons = cells['gacha/gacha_item_icon'] = { total: ids.size, have: 0, fallback: 0, missing: 0, absent: 0, byValue: {} };
  const admitted = new Set(readJson(join(repo, 'docs/project-control/world-tree-gacha-v1-private-assets.json')).files.map(f => `/api/gacha/assets/${f.path}`));
  const shared = new Set([...loadOwners(repo).values()].map(ownerUrl).filter(url => url.endsWith('.png')));
  for (const id of ids) {
    const url = itemIcon(id);
    if (admitted.has(url)) icons.fallback++;
    else if (shared.has(url) || /^\/ro\/client\/rbl\/item\/[0-9a-f]{64}\.png$/u.test(url)) icons.have++;
    else { icons.missing++; icons.byValue[id] = 1; }
  }
  return Object.fromEntries(Object.keys(cells).sort().map((k) => [k, cells[k]]));
}
/** 客戶端（原廠）沒有檔的列；寫進 scripts/data/asset-coverage-original-absent.json。 */
export function computeAbsent(ctx, clientHas) {
  const absent = {};
  for (const row of enumerateRows(ctx)) {
    if (row.role === 'map' || ZERO_TOLERANCE.has(row.category)) continue; // 地圖、轉蛋池不靠客戶端清單判「原廠無」
    if (!clientHasRow(ctx, row, clientHas)) (absent[row.category] ??= []).push(absentKey(row));
  }
  return { schema: 'asset-coverage-original-absent-v1', universeSources: ctx.uni.sources, clientSources: ctx.client.sources, absent };
}

// ---------------------------------------------------------------- 基準：只准減
/** 回傳 {problems:[紅], improved:[可下修], notes:[]}。 */
export function compareBaseline(cells, baseline) {
  const problems = [], improved = [];
  const base = baseline.cells ?? {};
  for (const [name, cell] of Object.entries(cells)) {
    if (ZERO_TOLERANCE.has(name.split('/')[1])) { // 轉蛋池：0 容忍，不看基準
      if (cell.missing > 0) problems.push(`${name}：缺 ${cell.missing} 格（0 容忍；道具 ${Object.keys(cell.byValue).slice(0, 12).join('、')}${Object.keys(cell.byValue).length > 12 ? '…' : ''}）。補素材，或把這些道具從轉蛋池拿掉並記入 docs/project-control/gacha-pulled-for-assets.json`);
      continue;
    }
    const b = base[name];
    if (!b) { if (cell.missing > 0) problems.push(`${name}：基準沒有這格，卻缺 ${cell.missing} 個（新畫面×類別要先登記；缺件不准直接進基準）`); continue; }
    if (name.endsWith('/map') && cell.total < b.total) problems.push(`${name}：地圖全集 ${cell.total} < 基準 ${b.total}（涵蓋與未涵蓋的地圖都不准憑空變少）`);
    if (name.endsWith('/map') && cell.absent > b.absent) problems.push(`${name}：涵蓋不了的地圖 ${cell.absent} > 基準 ${b.absent}（原廠無清單不准變長）`);
    if (cell.missing > b.missing) problems.push(`${name}：缺 ${cell.missing} > 基準 ${b.missing}`);
    for (const [v, n] of Object.entries(cell.byValue)) if (n > (b.byValue[v] ?? 0)) problems.push(`${name}：值 ${v} 缺 ${n} 個，基準 ${b.byValue[v] ?? 0}（新缺件）`);
    if (cell.missing < b.missing) improved.push(`${name}：缺 ${b.missing} → ${cell.missing}`);
  }
  for (const name of Object.keys(base)) if (!cells[name]) problems.push(`${name}：基準有這格，現在算不出來（畫面或類別被拿掉？）`);
  return { problems, improved };
}
export const baselineOf = (cells, universeSources) => ({
  schema: 'asset-coverage-baseline-v1',
  rule: '缺件數只准減：任一 畫面/類別 的缺件變多、或某個值出現基準沒有的缺件就紅；變少用 node scripts/check-asset-coverage.mjs --write-baseline 下修。「原廠無」（absent）另列，不算缺。',
  universeSources,
  cells: Object.fromEntries(Object.entries(cells).map(([k, c]) => [k, { total: c.total, have: c.have, fallback: c.fallback, missing: c.missing, absent: c.absent, byValue: c.byValue }])),
});
