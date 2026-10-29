// G8L-211 gacha pool audit, check W (wearable) + cheap asset resolution (no browser, no raw client).
// Usage: node scripts/audit-gacha-wearable.mjs --native <ghost-island-rathena root> [--web <repo root>]
//          [--label P0] [--out <dir>] [--asset-root <dir with showcase PNGs>]
// Rules mirrored from rAthena (Native copy: src/map/itemdb.cpp parseBodyNode:332-476, itemdb_jobid2mapid:3207,
// src/map/pc.cpp pc_isequip:1871, pc_job_can_use_item:1784, pc_isItemClass:1817):
//   - db/re/item_db*.yml first, then db/import/item_db.yml on top (Footer.Imports order, Mode Renewal);
//   - an imported `Jobs` node RESETS the job mask and then applies its keys; `Classes` and `Locations` merge key by key;
//   - equip order: EquipLevelMin/Max -> Gender -> class_base (job) -> class_upper.
// Players: every job in PLAYER_JOBS, both genders, base level 1 (Normal class, no upper/baby/third); Doram is not
// opened, so it is reported in `doram` but never fails W.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { createLookAssets } from '../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { getRoAssetPublicSnapshot } from '../ops/ro-stack/ro-asset-resolver.mjs';

export const MACHINES = ['head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'];
export const INVISIBLE_IDS = Object.freeze([19602, 19603, 19604, 20506, 20531, 31292]);
const COSTUME_HEAD = ['Costume_Head_Top', 'Costume_Head_Mid', 'Costume_Head_Low'];
const COSTUME_ALL = [...COSTUME_HEAD, 'Costume_Garment'];
const MACHINE_LOCATIONS = {
  head_top_a: { only: ['Costume_Head_Top'] }, head_top_b: { only: ['Costume_Head_Top'] },
  head_mid: { only: ['Costume_Head_Mid'] }, head_low: { only: ['Costume_Head_Low'] },
  garment: { only: ['Costume_Garment'] },
  multi: { subsetOf: COSTUME_HEAD, min: 2 },
  shared: { subsetOf: COSTUME_ALL, min: 1 },
};
// EAJ_* job name -> [first-job bit, class_base index] (rAthena mapid: base 0, JOBL_2_1 -> 1, JOBL_2_2 -> 2).
const JOB_SLOT = {
  Novice: [0, 0], Swordman: [1, 0], Mage: [2, 0], Archer: [3, 0], Acolyte: [4, 0], Merchant: [5, 0], Thief: [6, 0],
  Taekwon: [7, 0], Gunslinger: [9, 0], Ninja: [10, 0], Gangsi: [14, 0], Summoner: [16, 0],
  Spirit_Handler: [16, 1], SpiritHandler: [16, 1], Super_Novice: [0, 1], SuperNovice: [0, 1],
  Knight: [1, 1], Wizard: [2, 1], Hunter: [3, 1], Priest: [4, 1], Blacksmith: [5, 1], Assassin: [6, 1],
  Star_Gladiator: [7, 1], StarGladiator: [7, 1], Rebellion: [9, 1], Kagerou_Oboro: [10, 1], KagerouOboro: [10, 1],
  Death_Knight: [14, 1], DeathKnight: [14, 1],
  Crusader: [1, 2], Sage: [2, 2], BardDancer: [3, 2], Monk: [4, 2], Alchemist: [5, 2], Rogue: [6, 2],
  Soul_Linker: [7, 2], SoulLinker: [7, 2], Dark_Collector: [14, 2], DarkCollector: [14, 2],
};
// The 25 job identities of the web paper doll (ro-asset-resolver.js resolvePaperDoll `jobs`), class id -> EAJ name.
export const PLAYER_JOBS = Object.freeze({
  0: 'Novice', 1: 'Swordman', 2: 'Mage', 3: 'Archer', 4: 'Acolyte', 5: 'Merchant', 6: 'Thief', 7: 'Knight', 8: 'Priest',
  9: 'Wizard', 10: 'Blacksmith', 11: 'Hunter', 12: 'Assassin', 14: 'Crusader', 15: 'Monk', 16: 'Sage', 17: 'Rogue',
  18: 'Alchemist', 19: 'BardDancer', 20: 'BardDancer', 21: 'Taekwon', 4046: 'Taekwon', 23: 'Super_Novice',
  24: 'Gunslinger', 25: 'Ninja',
});
const DORAM = 'Summoner';
const UPPER_FLAGS = ['Normal', 'Upper', 'Baby', 'Third', 'Third_Upper', 'Third_Baby', 'Fourth'];

const bit = (n) => 1n << BigInt(n);
function emptyJobs() { return [0n, 0n, 0n]; }
function setJob(mask, name, active) {
  const slot = JOB_SLOT[name];
  if (!slot) throw new Error(`unknown Jobs key ${name}`);
  mask[slot[1]] = active ? mask[slot[1]] | bit(slot[0]) : mask[slot[1]] & ~bit(slot[0]);
}
function setAllJobs(mask, active) {
  for (let i = 0; i < 3; i += 1) mask[i] = active ? (1n << 32n) - 1n : 0n;
}
function applyJobs(node) {
  const mask = emptyJobs();
  if ('All' in node) setAllJobs(mask, !!node.All);
  for (const [name, value] of Object.entries(node)) if (name !== 'All') setJob(mask, name, !!value);
  return mask;
}
function applyClasses(prev, node) {
  const set = new Set(prev);
  const apply = (name, active) => {
    const names = name === 'All' ? UPPER_FLAGS : [name];
    for (const n of names) { if (active) set.add(n); else set.delete(n); }
  };
  if ('All' in node) apply('All', !!node.All);
  for (const [name, value] of Object.entries(node)) if (name !== 'All') apply(name, !!value);
  return set;
}

function loadYamlItems(path) {
  const doc = yaml.load(readFileSync(path, 'utf8'), { json: true }) // json:true = duplicate keys allowed (db has repeated Trade blocks);
  return doc?.Body ?? [];
}
function merge(db, node) {
  const id = node.Id;
  const exists = db.get(id);
  const item = exists ?? {
    id, aegis: node.AegisName ?? null, name: node.Name ?? null, type: 'Etc', locations: new Set(),
    jobs: (() => { const m = emptyJobs(); setAllJobs(m, true); return m; })(), classes: new Set(UPPER_FLAGS),
    gender: 'Both', elvMin: 0, elvMax: 0, view: 0, subType: null, sources: [],
  };
  if (node.AegisName) item.aegis = node.AegisName;
  if (node.Name) item.name = node.Name;
  if (node.Type) item.type = node.Type;
  if ('Jobs' in node) item.jobs = applyJobs(node.Jobs ?? {});
  if ('Classes' in node) item.classes = applyClasses(item.classes, node.Classes ?? {});
  if ('Gender' in node) item.gender = node.Gender;
  if (node.Locations) for (const [loc, v] of Object.entries(node.Locations)) { if (v) item.locations.add(loc); else item.locations.delete(loc); }
  if ('EquipLevelMin' in node) item.elvMin = Number(node.EquipLevelMin);
  if ('EquipLevelMax' in node) item.elvMax = Number(node.EquipLevelMax);
  if ('View' in node) item.view = Number(node.View);
  if ('SubType' in node) item.subType = node.SubType;
  item.sources.push(node.__src);
  db.set(id, item);
}

/** Effective item_db, same file order as db/re/item_db.yml Footer + db/import/item_db.yml. */
export function loadItemDb(nativeRoot) {
  const db = new Map();
  const files = [
    'db/re/item_db_usable.yml', 'db/re/item_db_equip.yml', 'db/re/item_db_etc.yml', 'db/import/item_db.yml',
  ];
  for (const rel of files) {
    const path = join(nativeRoot, rel);
    if (!existsSync(path)) continue;
    for (const node of loadYamlItems(path)) { node.__src = rel; merge(db, node); }
  }
  return db;
}

export function loadPool(nativeRoot) {
  const pools = JSON.parse(readFileSync(join(nativeRoot, 'conf/gacha_costume_pools.json'), 'utf8'));
  const shared = JSON.parse(readFileSync(join(nativeRoot, 'conf/gacha_shared_rewards.json'), 'utf8'));
  const entries = new Map();
  const add = (id, machine, tier) => {
    const e = entries.get(id) ?? { id, memberships: [] };
    e.memberships.push({ machine, tier });
    entries.set(id, e);
  };
  for (const machine of MACHINES) {
    const m = pools.machines[machine];
    for (const tier of ['D', 'E']) for (const id of m[tier] ?? []) add(id, machine, tier);
  }
  for (const r of shared.rewards) add(r.itemId, 'shared', r.tier);
  return { poolVersion: pools.poolVersion, sharedPoolVersion: shared.poolVersion, entries: [...entries.values()].sort((a, b) => a.id - b.id) };
}

export function loadNames(webRoot) {
  const names = new Map();
  const tsv = join(webRoot, 'docs/ro-asset-index/gacha-costume-pool.tsv');
  if (existsSync(tsv)) {
    for (const line of readFileSync(tsv, 'utf8').split(/\r?\n/).slice(1)) {
      const [id, ...rest] = line.split('\t');
      if (id) names.set(Number(id), rest.join('\t'));
    }
  }
  return names;
}

/** Locations must match the machine's part; returns [] when consistent. */
export function locationProblems(item, machine) {
  const rule = MACHINE_LOCATIONS[machine];
  const locs = [...item.locations].sort((a, b) => a.localeCompare(b, 'en'));
  if (!locs.length) return ['no-location'];
  if (rule.only) return locs.join() === rule.only.join() ? [] : [`location ${locs.join('+')} != ${rule.only.join('+')}`];
  const bad = locs.filter((l) => !rule.subsetOf.includes(l));
  const out = [];
  if (bad.length) out.push(`location outside machine: ${bad.join('+')}`);
  if (locs.length < rule.min) out.push(`${machine} needs >= ${rule.min} costume locations, has ${locs.join('+')}`);
  return out;
}

export function auditWear(item, memberships) {
  const reasons = [];
  const add = (category, detail) => reasons.push({ category, detail });
  if (!item) return { exists: false, reasons: [{ category: '不能穿-不存在', detail: 'item_db 沒有此 Id' }], doram: [] };
  if (item.type !== 'Armor') add('不能穿-類型', `Type=${item.type}`);
  for (const m of memberships) for (const p of locationProblems(item, m.machine)) add('不能穿-部位', `${m.machine}: ${p}`);
  if (item.elvMin > 1) add('等級限制', `EquipLevelMin=${item.elvMin}`);
  if (item.elvMax > 0) add('等級限制', `EquipLevelMax=${item.elvMax}`);
  if (item.gender !== 'Both') add('性別限制', `Gender=${item.gender}`);
  const blockedJobs = [];
  for (const name of Object.values(PLAYER_JOBS)) {
    const [firstBit, index] = JOB_SLOT[name];
    if ((item.jobs[index] & bit(firstBit)) === 0n && !blockedJobs.includes(name)) blockedJobs.push(name);
  }
  if (blockedJobs.length) add('職業限制', `不能穿: ${blockedJobs.join('/')}`);
  if (!item.classes.has('Normal')) add('職業限制', 'Classes 不含 Normal(一般職)');
  const doram = [];
  const [db, di] = JOB_SLOT[DORAM];
  if ((item.jobs[di] & bit(db)) === 0n) doram.push('Doram 職業不可穿');
  return { exists: true, reasons, doram };
}

function loadManifest(webRoot) {
  const path = join(webRoot, 'public/ro/client/showcase/manifest.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}
function slotOf(location) {
  return { Costume_Head_Top: 'headTop', Costume_Head_Mid: 'headMid', Costume_Head_Low: 'headLow', Costume_Garment: 'garment' }[location];
}
function srcFiles(layer) {
  const out = [];
  for (const act of Object.values(layer ?? {})) {
    if (!act || typeof act !== 'object') continue;
    for (const k of ['src', 'backSrc', 'frontSrc']) if (act[k]) out.push(act[k]);
  }
  return out;
}

/**
 * Formal web path = ro-asset-resolver.js resolveLookPaperDoll: the look value (view id) goes through createLookAssets
 * (view -> equipment index entry, plain slot first, costume slot second), then headgear = manifest.equipment.headgearByView[view]
 * when its slot matches, else manifest.equipment[slot][<index entry itemId>]. garment/costume layers are hard-coded null there.
 * The index entry's itemId is not necessarily the pool item (costume and plain headgear share the accname view space).
 */
const LOOK_KIND = { headTop: 'headTop', headMid: 'headMid', headLow: 'headBottom' };
let lookApi = null;
function defaultLookApi() {
  lookApi ??= createLookAssets(getRoAssetPublicSnapshot().indexes);
  return lookApi;
}
export function resolveFormalAsset(item, manifest, assetRoot, api = defaultLookApi()) {
  const slots = [...item.locations].map(slotOf).filter(Boolean);
  const problems = [];
  const files = [];
  if (!manifest) return { ok: false, slots, problems: ['沒有 showcase manifest'], files };
  if (!item.view) return { ok: false, slots, problems: ['View=0(無外觀編號)'], files };
  // A multi-location costume (Top+Mid, ...) is drawn once by the slot its index entry matches; it has an appearance when at least one
  // worn slot resolves BOTH sexes. Slots that do not resolve stay in `problems` (and `partial` is set) for the report.
  let resolvedSlots = 0;
  for (const slot of slots) {
    if (slot === 'garment') { problems.push('garment: 正式解析器 resolvePaperDoll 的 garment 層固定為 null'); continue; }
    const before = problems.length, filesBefore = files.length;
    const result = api.lookAsset(LOOK_KIND[slot], item.view);
    const byView = manifest.equipment?.headgearByView?.[result.spriteId];
    for (const sex of ['male', 'female']) {
      const layer = byView?.slot === slot ? byView[sex] : manifest.equipment?.[slot]?.[result.itemId]?.[sex];
      if (!layer) { problems.push(`${slot}: manifest 缺 view ${item.view}${result.itemId ? ` (索引 item ${result.itemId})` : ' (equipment 索引無此 view)'} 的 ${sex}`); continue; }
      const list = srcFiles(layer);
      if (!list.length) problems.push(`${slot}/${sex}: 沒有 src`);
      files.push(...list);
    }
    if (problems.length === before && files.length > filesBefore) resolvedSlots++;
  }
  if (assetRoot) {
    for (const f of new Set(files)) {
      const rel = f.split('?')[0].replace(new RegExp('^/ro/client/'), '');
      if (!existsSync(join(assetRoot, rel))) problems.push(`素材檔不存在: ${rel}`);
    }
  }
  const fileProblem = problems.some((p) => p.startsWith('素材檔不存在'));
  return { ok: resolvedSlots > 0 && !fileProblem, partial: resolvedSlots > 0 && resolvedSlots < slots.length, slots, problems, files: [...new Set(files)] };
}

export function auditPool({ nativeRoot, webRoot, assetRoot = null }) {
  const db = loadItemDb(nativeRoot);
  const pool = loadPool(nativeRoot);
  const names = loadNames(webRoot);
  const manifest = loadManifest(webRoot);
  const rows = pool.entries.map((e) => {
    const item = db.get(e.id) ?? null;
    const w = auditWear(item, e.memberships);
    const invisible = INVISIBLE_IDS.includes(e.id);
    const asset = item && !invisible ? resolveFormalAsset(item, manifest, assetRoot) : null;
    return {
      id: e.id, name: names.get(e.id) ?? item?.name ?? '', memberships: e.memberships,
      machines: [...new Set(e.memberships.map((m) => m.machine))], tiers: [...new Set(e.memberships.map((m) => m.tier))],
      invisible, view: item?.view ?? null, type: item?.type ?? null, locations: item ? [...item.locations] : [],
      elvMin: item?.elvMin ?? null, elvMax: item?.elvMax ?? null, gender: item?.gender ?? null,
      wearOk: w.reasons.length === 0, wearReasons: w.reasons, doram: w.doram,
      formalAsset: asset,
    };
  });
  return { poolVersion: pool.poolVersion, sharedPoolVersion: pool.sharedPoolVersion, rows };
}

export function summarize(result) {
  const byCat = {};
  for (const r of result.rows) for (const c of new Set(r.wearReasons.map((x) => x.category))) (byCat[c] ??= []).push(r.id);
  return {
    poolVersion: result.poolVersion, total: result.rows.length,
    wFail: result.rows.filter((r) => !r.wearOk).length,
    assetFail: result.rows.filter((r) => !r.invisible && !r.formalAsset?.ok).length,
    wByCategory: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v.length])),
    doramRestricted: result.rows.filter((r) => r.doram.length).length,
  };
}

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const nativeRoot = resolve(arg('native') ?? (() => { throw new Error('--native <root> required'); })());
  const webRoot = resolve(arg('web', process.cwd()));
  const assetRoot = arg('asset-root');
  const result = auditPool({ nativeRoot, webRoot, assetRoot: assetRoot ? resolve(assetRoot) : null });
  const summary = summarize(result);
  const out = arg('out');
  if (out) {
    mkdirSync(resolve(out), { recursive: true });
    writeFileSync(join(resolve(out), `wear-${arg('label', 'run')}.json`), JSON.stringify({ summary, rows: result.rows }, null, 1));
  }
  console.log(JSON.stringify(summary, null, 1));
}
