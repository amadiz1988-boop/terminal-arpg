// G8L-211 gacha pool audit, check W (wearable) + cheap asset resolution (no browser, no raw client).
// Usage: node scripts/audit-gacha-wearable.mjs --native <ghost-island-rathena root> [--web <repo root>]
//          [--label P0] [--out <dir>] [--store <RAP1 store dir that holds root.<h16>.json.br>]   (no --store = W only, A not checked)
//          [--require-store]  pre-deploy mode: refuse to run without --store. Exit 1 when W has an unexcused failure / stale exception or any visible item fails A.
// Rules mirrored from rAthena (Native copy: src/map/itemdb.cpp parseBodyNode:332-476, itemdb_jobid2mapid:3207,
// src/map/pc.cpp pc_isequip:1871, pc_job_can_use_item:1784, pc_isItemClass:1817):
//   - db/re/item_db*.yml first, then db/import/item_db.yml on top (Footer.Imports order, Mode Renewal);
//   - an imported `Jobs` node RESETS the job mask and then applies its keys; `Classes` and `Locations` merge key by key;
//   - equip order: EquipLevelMin/Max -> Gender -> class_base (job) -> class_upper.
// W exceptions: W_EXCEPTIONS (explicit, sourced, must equal the real failure set). Check A: RAP1 store, see resolveRap1Asset.
// Players: every job in PLAYER_JOBS, both genders, base level 1 (Normal class, no upper/baby/third); Doram is not
// opened, so it is reported in `doram` but never fails W.
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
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

/**
 * Explicit W exceptions (user ruling, DECISIONS 10/31 "轉蛋稽核工具 #499 裁定" (b)). Not an allow-all: the table must equal the actual
 * failure set exactly (checkWearExceptions), each row names the categories it excuses, and a changed reason is a new failure.
 * Source: Novice cannot wear these six; the user kept them in the pool ("那七件就維持原設定", quote at DECISIONS.md:1352, ruling :1388;
 * the dispatch cited :1369, the file's current line for the ruling is :1388).
 */
export const W_EXCEPTIONS = Object.freeze([20525, 20577, 20579, 21300, 31737, 400055].map((id) => Object.freeze({
  id, categories: Object.freeze(['職業限制']), reason: 'Novice 不能穿（轉職後可穿）；使用者維持原設定、留池',
  source: 'DECISIONS:1388 (quote :1352)',
})));

/** Compare the exception table with the real failure set. Clean = no unexpected failure and no stale (not-failing) exception. */
export function checkWearExceptions(rows, table = W_EXCEPTIONS) {
  const declared = new Map(table.map((e) => [e.id, e]));
  const unexpected = [], stale = [];
  const failed = rows.filter((r) => !r.wearOk);
  for (const r of failed) {
    const ex = declared.get(r.id);
    const cats = [...new Set(r.wearReasons.map((x) => x.category))];
    if (!ex) unexpected.push({ id: r.id, categories: cats, why: 'not in exception table' });
    else if (!cats.every((c) => ex.categories.includes(c))) unexpected.push({ id: r.id, categories: cats, why: `reason outside excused categories ${ex.categories.join('/')}` });
  }
  const failedIds = new Set(failed.map((r) => r.id));
  for (const e of table) if (!failedIds.has(e.id)) stale.push({ id: e.id, why: rows.some((r) => r.id === e.id) ? 'passes W (exception not needed)' : 'not in pool' });
  return { clean: !unexpected.length && !stale.length, unexpected, stale, excused: failed.length - unexpected.length };
}

// ---- check A: RAP1 store (the current browser paper doll data source) ------------------------------------------------------------
// Original-client macro behavior: the client draws a character by looking each worn part up in its sprite/act tables
// (roBrowser Entity/EntityRender + the data tables). The web page does the same against the RAP1 store: appearance-paperdoll.mjs
// resolveAppearance(look, root, lookApi) maps the look value to asset keys, the store root/shards say whether that key exists.
// This tool asks exactly that, without a browser. Pixels are NOT compared here (that stays in audit-gacha-paperdoll-render.mjs).
const LOOK_FIELD = { Costume_Head_Top: 'headTop', Costume_Head_Mid: 'headMid', Costume_Head_Low: 'headBottom', Costume_Garment: 'robe' };
const NAKED_LOOK = { job: 0, hair: 2, weapon: 0, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: 1, body: 0 };
const UNIVERSE_PATH = 'scripts/data/ro-player-job-universe.json';

/** Read root + every shard of a store directory (the directory that holds root.<h16>.json.br). Objects (pixels) are not decoded. */
export async function loadRap1Store(storeDir) {
  const { readAppearance } = await import('./lib/ro-appearance-consumer.mjs');
  const dir = resolve(storeDir);
  const rootRel = readdirSync(dir).find((f) => /^root\.[a-f0-9]{16}\.json(\.br)?$/.test(f))?.replace(/\.br$/, '');
  if (!rootRel) throw new Error(`no root.*.json in RAP1 store ${dir}`);
  const { root, shards } = await readAppearance(dir, rootRel, { shardRels: [] });
  return { dir, rootRel, root, shards };
}

function loadUniverse(webRoot) {
  const path = join(webRoot, UNIVERSE_PATH);
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')).jobs.map((j) => ({ id: j.id, sexes: j.sexes }));
  return Object.keys(PLAYER_JOBS).map((id) => ({ id: Number(id), sexes: ['male', 'female'] }));
}

function storeEntry(rap1, need) {
  const { root, shards } = rap1;
  if (need.kind === 'robe') return shards.get(root.shards.jobsex[`${need.job}-${need.sex}`])?.robe?.[String(need.id)];
  const rel = root.shards[need.kind]?.find(([, lo, hi]) => need.id >= lo && need.id <= hi)?.[0];
  return shards.get(rel)?.entries?.[String(need.id)]?.[need.sex];
}

/** One worn part for one identity: look value -> resolveAppearance (the adapter the page calls) -> store entry with a stand group. Null = resolves. */
function resolvePart(rap1, deps, field, view, job, sex) {
  const look = { ...NAKED_LOOK, job, sex: sex === 'male' ? 1 : 0, [field]: view };
  const r = deps.resolveAppearance(look, rap1.root, deps.lookApi, { action: 'stand', dir: 0 });
  const planned = r.plan.find((p) => p.role === field);
  if (!planned) return `${field}: resolveAppearance 沒有產生需求 (${r.missing.find((m) => m.role === field)?.diagnosticCode ?? 'no need'})`;
  const entry = storeEntry(rap1, planned.need);
  if (!entry) return `${field}: RAP1 store 無 ${planned.need.kind} ${planned.need.id}${planned.need.job ? ` (job ${planned.need.job})` : ''} ${sex}`;
  if (!String(entry.groups).includes('S')) return `${field}: 無 stand 動作組`;
  return null;
}

/**
 * Check A at resolver level against the RAP1 store (same source as the browser paper doll; replaces the legacy showcase manifest).
 * Head slots: both sexes (job-independent). Garment (robe): every reachable job identity x sex of scripts/data/ro-player-job-universe.json
 * (robe entries are per job, so no layer is hard-coded to null). A multi-location costume passes when at least one slot resolves.
 */
export async function resolveRap1Asset(item, rap1, webRoot, deps = null) {
  const slots = [...item.locations].map((l) => LOOK_FIELD[l]).filter(Boolean);
  if (!rap1) return { ok: false, slots, problems: ['沒有 RAP1 store'] };
  if (!item.view) return { ok: false, slots, problems: ['View=0(無外觀編號)'] };
  const d = deps ?? await defaultDeps();
  const universe = loadUniverse(webRoot);
  const problems = [];
  let resolvedSlots = 0;
  for (const field of slots) {
    const before = problems.length;
    const value = d.lookApi.lookAsset(field, item.view);
    if (!value?.found) { problems.push(`${field}: 外觀編號 ${item.view} 查無 (${value?.diagnosticCode ?? 'not found'})`); continue; }
    for (const { id, sexes } of field === 'robe' ? universe : [{ id: 0, sexes: ['male', 'female'] }]) {
      for (const sex of sexes) {
        const why = resolvePart(rap1, d, field, item.view, id, sex);
        if (why) problems.push(field === 'robe' ? `${why} [job ${id}]` : why);
      }
    }
    if (problems.length === before) resolvedSlots++;
  }
  return { ok: resolvedSlots > 0, partial: resolvedSlots > 0 && resolvedSlots < slots.length, slots, problems };
}
let depsCache = null;
async function defaultDeps() {
  if (!depsCache) {
    const { resolveAppearance } = await import('../ops/ro-stack/dashboard/appearance-paperdoll.mjs');
    depsCache = { resolveAppearance, lookApi: createLookAssets(getRoAssetPublicSnapshot().indexes) };
  }
  return depsCache;
}

export async function auditPool({ nativeRoot, webRoot, rap1 = null, deps = null }) {
  const db = loadItemDb(nativeRoot);
  const pool = loadPool(nativeRoot);
  const names = loadNames(webRoot);
  const rows = [];
  for (const e of pool.entries) {
    const item = db.get(e.id) ?? null;
    const w = auditWear(item, e.memberships);
    const invisible = INVISIBLE_IDS.includes(e.id);
    const asset = item && !invisible && rap1 ? await resolveRap1Asset(item, rap1, webRoot, deps) : null;
    rows.push({
      id: e.id, name: names.get(e.id) ?? item?.name ?? '', memberships: e.memberships,
      machines: [...new Set(e.memberships.map((m) => m.machine))], tiers: [...new Set(e.memberships.map((m) => m.tier))],
      invisible, view: item?.view ?? null, type: item?.type ?? null, locations: item ? [...item.locations] : [],
      elvMin: item?.elvMin ?? null, elvMax: item?.elvMax ?? null, gender: item?.gender ?? null,
      wearOk: w.reasons.length === 0, wearReasons: w.reasons, doram: w.doram,
      formalAsset: asset,
    });
  }
  return { poolVersion: pool.poolVersion, sharedPoolVersion: pool.sharedPoolVersion, assetChecked: !!rap1, rows };
}


export function summarize(result) {
  const byCat = {};
  for (const r of result.rows) for (const c of new Set(r.wearReasons.map((x) => x.category))) (byCat[c] ??= []).push(r.id);
  const exceptions = checkWearExceptions(result.rows);
  const visible = result.rows.filter((r) => !r.invisible);
  return {
    poolVersion: result.poolVersion, total: result.rows.length,
    wFail: result.rows.filter((r) => !r.wearOk).length,
    wFailUnexcused: exceptions.unexpected.length, wExceptionsClean: exceptions.clean,
    wExceptionUnexpected: exceptions.unexpected, wExceptionStale: exceptions.stale,
    assetChecked: result.assetChecked,
    assetPass: result.assetChecked ? visible.filter((r) => r.formalAsset?.ok).length : null,
    assetFail: result.assetChecked ? visible.filter((r) => !r.formalAsset?.ok).length : null,
    wByCategory: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v.length])),
    doramRestricted: result.rows.filter((r) => r.doram.length).length,
  };
}

/** Pre-deploy gate verdict: W must be clean after the sourced exceptions; with a store, A must pass for every visible item. */
export function gateVerdict(summary) {
  const problems = [];
  if (!summary.wExceptionsClean) problems.push(`W: ${summary.wExceptionUnexpected.length} unexcused failure(s), ${summary.wExceptionStale.length} stale exception(s)`);
  if (summary.assetChecked && summary.assetFail > 0) problems.push(`A: ${summary.assetFail} visible item(s) have no RAP1 store entry`);
  return { ok: problems.length === 0, problems };
}

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const nativeRoot = resolve(arg('native') ?? (() => { throw new Error('--native <root> required'); })());
  const webRoot = resolve(arg('web', process.cwd()));
  const store = arg('store');
  if (process.argv.includes('--require-store') && !store) { console.error('--require-store: pass --store <deployed RAP1 store dir>; A cannot be skipped in the pre-deploy gate'); process.exit(2); }
  const result = await auditPool({ nativeRoot, webRoot, rap1: store ? await loadRap1Store(store) : null });
  const summary = summarize(result);
  const out = arg('out');
  if (out) {
    mkdirSync(resolve(out), { recursive: true });
    writeFileSync(join(resolve(out), `wear-${arg('label', 'run')}.json`),JSON.stringify({ summary, rows: result.rows }, null, 1));
  }
  console.log(JSON.stringify(summary, null, 1));
  const verdict = gateVerdict(summary);
  if (!verdict.ok) { console.error(`GACHA_AUDIT_FAIL ${verdict.problems.join(' | ')}`); process.exitCode = 1; }
}
