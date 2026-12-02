// G8L-211 G2：素材完整性判定（Native 可推外觀值全集 × 各畫面素材庫的鍵快照 → 有／退回／缺／原廠無）。
// 由 E:/codex-task-data/g211-asset-render-audit/tools/coverage.mjs 收編：同樣呼叫 Web 的真函式（createLookAssets、resolveAppearance、odinRawParts）
// 和 vendored roBrowserLegacy DBManager 的路徑函式；差別只在輸入——全集讀 scripts/data/look-universe.json，素材庫讀 scripts/data/asset-keys/*.json，
// 不讀私有檔、不需要客戶端（CI 可跑）。客戶端有沒有某個檔（「原廠無」）讀 scripts/data/asset-coverage-original-absent.json。
// 原廠對照：原廠客戶端把 data.grf 整包出貨，路徑一定都在，沒有的檔回 null 該層就不畫（roBrowserLegacy FileManager.js:199-238、EntityRender.js:1066-1092）；
// 網頁只能預先打包子集，所以由這份檢查代替「GRF 一定有」的保證。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
};

/** 畫面（選角＝裝備頁判定相同，合為一欄）。 */
export const SCREENS = ['charselect_equip', 'ranking', 'odin_hero', 'odin_others'];
/** 素材庫登記表：快照檔 → 哪些畫面讀它。新增快照檔卻沒登記在這裡＝紅（沒登記到場景表）。 */
export const LIBRARIES = {
  rap1: { screens: ['charselect_equip', 'ranking', 'odin_hero'], what: 'RAP1 root＋shard（legacy refs 與 raw v3）' },
  showcase: { screens: ['ranking', 'odin_hero'], what: 'showcase manifest（預合成 PNG，退回用）' },
  rbl: { screens: ['odin_hero', 'odin_others'], what: 'rbl 原檔樹 index（plan B）' },
};
export const CATEGORIES = ['job_sex', 'job_sex_ext', 'hair_style', 'hair_color', 'cloth_color', 'head_top', 'head_mid', 'head_low', 'robe_view_job', 'weapon_view_job', 'shield_view', 'monster'];

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const imp = (p) => import(pathToFileURL(p).href);
const range = (a, b) => Array.from({ length: Number(b) - Number(a) + 1 }, (_, i) => Number(a) + i);
const SEXN = (s) => (s === 1 ? 'male' : 'female');
export const rblKey = (name) => String(name).replaceAll('\\', '/').replace(/[A-Z]/g, (c) => c.toLowerCase()); // = rbl-client-static.mjs rblKey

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
  const { createLookAssets } = await imp(`${DASH}/ro-look-assets.mjs`);
  const { resolveAppearance, resolveJobKey } = await imp(`${DASH}/appearance-paperdoll.mjs`);
  const { odinRawParts } = await imp(`${DASH}/odin-a0-appearance.mjs`);
  const entries = (n) => readJson(PATHS.index(n)).entries;
  const equipment = entries('equipment');
  const lookApi = createLookAssets({ equipment, items: entries('items'), paperDoll: entries('paper-doll') });
  const files = new Set(listKeyFiles(keysDir));
  const snap = Object.fromEntries(Object.keys(LIBRARIES).filter((n) => files.has(n)).map((n) => [n, readKeys(n, keysDir)]));
  for (const n of Object.keys(LIBRARIES)) if (!snap[n]) throw Error(`缺鍵快照 ${keysDir}/${n}.json（${LIBRARIES[n].what}）`);
  const ctx = { uni, open, JS, openIds, client, DB, DBclient, T, lookApi, resolveAppearance, resolveJobKey, odinRawParts, snap, keysDir,
    jobBodyKeys: jobBodyKeysOf(readFileSync(PATHS.resolver, 'utf8')), eqByItem: new Map(equipment.map((e) => [e.itemId, e])) };
  ctx.absent = absent === undefined ? (existsSync(PATHS.absent) ? readJson(PATHS.absent) : null) : absent;
  decodeLibraries(ctx);
  return ctx;
}

function decodeLibraries(ctx) {
  const { rap1, showcase, rbl } = ctx.snap;
  const ints = (t) => new Set(unpackInts(t));
  const L = rap1.legacy, R = rap1.raw;
  ctx.root = { schema: rap1.rootSchema, jobMap: rap1.jobMap, hairMap: rap1.hairMap, shards: { jobsex: Object.fromEntries(rap1.jobsexKeys.map((k) => [k, 1])), head: [], hair: [] } };
  ctx.L = {
    jobsex: Object.fromEntries(Object.entries(L.jobsex).map(([k, v]) => [k, { bodyColors: ints(v.bodyColors), robe: ints(v.robe) }])),
    head: { male: ints(L.head.male), female: ints(L.head.female) },
    hairColors: Object.fromEntries(['male', 'female'].map((s) => [s, Object.fromEntries(Object.entries(L.hairColorsByStyle[s]).map(([id, c]) => [id, ints(c)]))])),
    weapon: L.weapon, shield: L.shield,
  };
  ctx.R = {
    head: { male: ints(R.head.male), female: ints(R.head.female) },
    hair: Object.fromEntries(['male', 'female'].map((s) => [s, Object.fromEntries(Object.entries(R.hair[s]).map(([id, c]) => [id, ints(c)]))])),
    jobsex: Object.fromEntries(Object.entries(R.jobsex).map(([k, v]) => [k, { body: v.body, palettes: ints(v.palettes), robe: ints(v.robe) }])),
    weapon: R.weapon, shield: R.shield, trail: R.trail,
  };
  ctx.SC = {
    body: new Set(showcase.body), hair: new Set(showcase.hair), headgearByView: showcase.headgearByView, headByItem: showcase.headByItem,
    weapon: showcase.weapon, weaponByView: showcase.weaponByView, shield: showcase.shield,
  };
  const rblSet = rblKeySet(rbl);
  ctx.rblHas = (latin) => rblSet.has(rblKey(latin));
  ctx.scope = { jobs: new Set(unpackInts(rbl.scope.jobs)), sexes: new Set(rbl.scope.sexes), hairs: new Set(unpackInts(rbl.scope.hairs)), mobs: new Set(unpackInts(rbl.scope.mobs)) };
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
function rawWhole(ctx, look) {
  let parts;
  try { parts = ctx.odinRawParts(look, ctx.root, ctx.lookApi); } catch { return false; }
  const R = ctx.R;
  for (const { need: n } of parts) {
    const js = R.jobsex[`${n.job}-${n.sex}`];
    const ok = n.kind === 'body' ? js?.body && (n.color === 0 || js.palettes.has(n.color))
      : n.kind === 'hair' ? !!R.hair[n.sex][n.id] && (n.color === 0 || R.hair[n.sex][n.id].has(n.color))
      : n.kind === 'head' ? R.head[n.sex].has(n.id)
      : n.kind === 'robe' ? js?.robe.has(n.id)
      : n.kind === 'weapon' ? R.weapon[`${n.job}-${n.sex}`]?.includes(n.name)
      : n.kind === 'weapon_trail' ? R.trail[`${n.job}-${n.sex}`]?.includes(n.name)
      : n.kind === 'shield' ? R.shield[`${n.job}-${n.sex}`]?.includes(n.name) : false;
    if (!ok) return false;
  }
  return true;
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
/** odin-rbl-stage.mjs coversLook 原文規則。 */
function coversLook(ctx, l) {
  const { scope, DB, T } = ctx;
  return scope.jobs.has(l.job) && scope.sexes.has(l.sex) && scope.hairs.has(l.hair) && !l.body
    && !(l.shield > 0 && !DB.isShield(l.shield, l.job)) && !(l.weapon >= T.WeaponType.SHORTSWORD_SHORTSWORD && l.weapon <= T.WeaponType.SWORD_AXE)
    && ![l.headBottom, l.headTop, l.headMid].some((id) => id === 2308 || id === 2309);
}
const rblRole = (ctx, look, role) => (filesPresent(legacyFiles(ctx.DB, look, role), ctx.rblHas) ? 'have' : 'missing');

/** 一個 look 的一個 role → 四個畫面各自的 have／fallback／missing。 */
export function evalLook(ctx, look, role) {
  const leg = legacyRole(ctx, look, role);
  const out = { charselect_equip: leg ? 'have' : 'missing' };
  if (leg) out.ranking = 'have';
  else if (role === 'body') out.ranking = showcaseRole(ctx, look, role).body ? 'fallback' : 'missing'; // 排行榜：身體缺整張退 showcase
  else out.ranking = 'missing'; // 身體在時不退 showcase
  const r = rblRole(ctx, look, role);
  if (coversLook(ctx, look)) out.odin_hero = r;
  else if (rawWhole(ctx, look)) out.odin_hero = 'have';
  else {
    const sc = showcaseRole(ctx, look, role);
    out.odin_hero = !(sc.body && sc.hair) ? 'missing' : role === 'robe' ? 'missing' : sc.role || role === 'body' || role === 'hair' ? 'fallback' : 'missing';
  }
  out.odin_others = r; // 以主角被 plan B 涵蓋計；主角不涵蓋時他人只畫圓點
  return out;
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
}

function evalRow(ctx, row) {
  if (row.role === 'monster') {
    const p = ctx.DB.getBodyPath(row.value, 0);
    const file = row.value in ctx.T.MonsterTable && filesPresent([[p, 'spr']], ctx.rblHas);
    return { odin_others: ctx.scope.mobs.has(row.value) && file ? 'have' : 'missing' };
  }
  if (row.aggregate) { // hair_color：全部髮型都有才算有
    const all = row.aggregate.map((l) => ({ leg: legacyRole(ctx, l, 'hair'), rbl: filesPresent(legacyFiles(ctx.DB, l, 'hair'), ctx.rblHas) }));
    const leg = all.every((a) => a.leg) ? 'have' : 'missing', rbl = all.every((a) => a.rbl) ? 'have' : 'missing';
    return { charselect_equip: leg, ranking: leg, odin_hero: rbl, odin_others: rbl };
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
const SCREENS_OF = (row) => (row.role === 'monster' ? ['odin_others'] : SCREENS);

/** 全部畫面×類別的有／缺統計。cell＝{total, have, fallback, missing, absent, byValue:{值:缺幾筆}}。 */
export function computeCoverage(ctx) {
  const cells = {};
  const absentSet = Object.fromEntries(Object.entries(ctx.absent?.absent ?? {}).map(([c, list]) => [c, new Set(list)]));
  for (const row of enumerateRows(ctx)) {
    const res = evalRow(ctx, row);
    const isAbsent = !!absentSet[row.category]?.has(absentKey(row));
    for (const screen of SCREENS_OF(row)) {
      const cell = (cells[`${screen}/${row.category}`] ??= { total: 0, have: 0, fallback: 0, missing: 0, absent: 0, byValue: {} });
      cell.total++;
      if (res[screen] === 'have') cell.have++;
      else if (res[screen] === 'fallback') cell.fallback++;
      else if (isAbsent) cell.absent++;
      else { cell.missing++; cell.byValue[row.value] = (cell.byValue[row.value] ?? 0) + 1; }
    }
  }
  return Object.fromEntries(Object.keys(cells).sort().map((k) => [k, cells[k]]));
}
/** 客戶端（原廠）沒有檔的列；寫進 scripts/data/asset-coverage-original-absent.json。 */
export function computeAbsent(ctx, clientHas) {
  const absent = {};
  for (const row of enumerateRows(ctx)) {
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
    const b = base[name];
    if (!b) { if (cell.missing > 0) problems.push(`${name}：基準沒有這格，卻缺 ${cell.missing} 個（新畫面×類別要先登記；缺件不准直接進基準）`); continue; }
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
