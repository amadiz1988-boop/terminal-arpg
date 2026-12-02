// G8L-211 G2：各畫面素材庫的「鍵快照」。只有鍵，沒有 bytes；已提交，CI 沒有客戶端／正式機也能算有缺。
// 每個素材產生器在寫出素材時呼叫對應的 write*Keys，把這一版的鍵寫到 scripts/data/asset-keys/<庫>.json；
// scripts/check-asset-coverage.mjs 只讀這些快照（showcase、rbl 另外用已提交的 manifest／record 重算比對，快照過期就紅）。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';

export const KEYS_DIR = join(import.meta.dirname, '..', 'data', 'asset-keys');
export const keysFile = (name, dir = KEYS_DIR) => join(dir, `${name}.json`);

/** [1,2,3,5] → "1-3,5"（快照裡的整數清單；排序去重）。 */
export function packInts(list) {
  const a = [...new Set(list.map(Number))].sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length;) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i + 1 ? `${a[i]}-${a[j]}` : a.slice(i, j + 1).join(','));
    i = j + 1;
  }
  return out.join(',');
}
export function unpackInts(text) {
  const out = [];
  for (const part of String(text || '').split(',').filter(Boolean)) {
    const m = /^(-?\d+)-(\d+)$/.exec(part);
    if (m) for (let n = Number(m[1]); n <= Number(m[2]); n++) out.push(n); else out.push(Number(part));
  }
  return out;
}
const sorted = (list) => [...new Set(list)].sort();
const mapObj = (o, f) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([k, v]) => [k, f(v, k)]));

export function writeKeys(name, data, dir = KEYS_DIR) {
  mkdirSync(dir, { recursive: true });
  const text = `${JSON.stringify(data)}\n`;
  const file = keysFile(name, dir);
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return false;
  writeFileSync(file, text);
  return true;
}
export const readKeys = (name, dir = KEYS_DIR) => JSON.parse(readFileSync(keysFile(name, dir), 'utf8'));
export const listKeyFiles = (dir = KEYS_DIR) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort() : []);

// ---------------------------------------------------------------- showcase（public/ro/client/showcase/manifest.json）
/** 讀取端 ro-asset-resolver.js resolveLookPaperDoll 會查的鍵：body／hair／headgear／weapon／shield。 */
export function showcaseKeys(manifest) {
  const eq = manifest.equipment ?? {};
  const sexes = (v) => ['male', 'female'].filter((s) => v?.[s]);
  return {
    schema: 'asset-keys-showcase-v1',
    body: sorted(Object.keys(manifest.body ?? {})),
    hair: sorted(Object.keys(manifest.hair ?? {})),
    headgearByView: mapObj(eq.headgearByView ?? {}, (v) => ({ slot: v.slot, sexes: sexes(v) })),
    headByItem: Object.fromEntries(['headTop', 'headMid', 'headLow'].map((slot) => [slot, mapObj(eq[slot] ?? {}, (v) => sexes(v).join(','))])),
    weapon: mapObj(eq.weapon ?? {}, (v) => sorted(Object.keys(v))),
    weaponByView: mapObj(eq.weaponByView ?? {}, (v) => sorted(Object.keys(v))),
    shield: mapObj(eq.shield ?? {}, (v) => sorted(Object.keys(v))),
  };
}

// ---------------------------------------------------------------- rbl（public/ro/client/rbl/index.json）
// 只留紙娃娃／怪物／調色盤的路徑（鍵是原廠 GRF 路徑，cp949 位元組以 latin1 字元表示，同 rbl-client-static.mjs rblKey）。
const RBL_FAMILIES = ['data/sprite/\xb7\xce\xba\xea/', 'data/sprite/\xbe\xc7\xbc\xbc\xbb\xe7\xb8\xae/', 'data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/',
  'data/sprite/\xb9\xe6\xc6\xd0/', 'data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/', 'data/palette/'];
const RBL_EXT = { spr: 's', act: 'a', pal: 'p' }, RBL_EXT_BACK = { s: 'spr', a: 'act', p: 'pal' };
export function rblKeys(index) {
  const scope = index.scope ?? {}, byDir = {};
  for (const key of Object.keys(index.files ?? {})) {
    if (!RBL_FAMILIES.some((p) => key.startsWith(p))) continue;
    const slash = key.lastIndexOf('/'), dot = key.lastIndexOf('.'), ext = RBL_EXT[key.slice(dot + 1)];
    if (!ext || dot < slash) throw new Error(`rbl 快照不認得的副檔名：${key}`);
    ((byDir[key.slice(5, slash)] ??= {})[key.slice(slash + 1, dot)] ??= []).push(ext); // 去掉 "data/"；同名的 spr／act／pal 併成一筆
  }
  return {
    schema: 'asset-keys-rbl-v1',
    treeSha256: index.treeSha256,
    scope: { jobs: packInts(scope.jobs ?? []), sexes: [...(scope.sexes ?? [])], hairs: packInts(scope.hairs ?? []), mobs: packInts(scope.mobs ?? []) },
    files: Object.fromEntries(Object.keys(byDir).sort().map((dir) => [dir, Object.entries(byDir[dir]).map(([base, exts]) => `${base}.${exts.sort().join('')}`).sort()])),
  };
}
/** 快照 → 完整原廠路徑集合（"data/<dir>/<name>.<spr|act|pal>"，鍵同 rbl-client-static.mjs rblKey）。 */
export function rblKeySet(snapshot) {
  const out = new Set();
  for (const [dir, names] of Object.entries(snapshot.files)) for (const entry of names) {
    const dot = entry.lastIndexOf('.');
    for (const ch of entry.slice(dot + 1)) out.add(`data/${dir}/${entry.slice(0, dot)}.${RBL_EXT_BACK[ch]}`);
  }
  return out;
}

// ---------------------------------------------------------------- RAP1（public/ro/client/appearance/root.*.json.br ＋ shard/）
const brJson = (file) => { const b = readFileSync(file); try { return JSON.parse(zlib.brotliDecompressSync(b)); } catch { return JSON.parse(b.toString('utf8')); } };
/** 從 RAP1 store 取出鍵。dirs：一個或多個目錄（先找到的算；例：[新增檔的 --out, 已部署的 store]），rootName 例：root.929d2b647ecc1ff7.json.br */
export function readRap1Store(dirs, rootName) {
  const list = [].concat(dirs);
  const found = (rel) => { const d = list.find((x) => existsSync(join(x, rel))); if (!d) throw new Error(`RAP1 store 找不到 ${rel}`); return join(d, rel); };
  const root = brJson(found(rootName));
  const read = (rel) => brJson(found(`${rel}.br`));
  const legacy = { head: { male: new Set(), female: new Set() }, hair: { male: {}, female: {} }, jobsex: {} };
  for (const [rel] of root.shards.head ?? []) for (const [id, bySex] of Object.entries(read(rel).entries)) for (const sex of Object.keys(bySex)) legacy.head[sex].add(id);
  for (const [rel] of root.shards.hair ?? []) for (const [k, byColor] of Object.entries(read(rel).entries)) { const [id, sex] = k.split('-'); legacy.hair[sex][id] = packInts(Object.keys(byColor)); }
  for (const [key, rel] of Object.entries(root.shards.jobsex)) { const s = read(rel); legacy.jobsex[key] = { bodyColors: packInts(Object.keys(s.body ?? {})), robe: packInts(Object.keys(s.robe ?? {})) }; }
  const raw = { head: { male: new Set(), female: new Set() }, hair: { male: {}, female: {} }, jobsex: {}, weapon: {}, shield: {}, trail: {} };
  for (const f of [...new Set(list.flatMap((d) => (existsSync(join(d, 'shard')) ? readdirSync(join(d, 'shard')) : [])))].filter((f) => f.startsWith('r-'))) {
    const s = brJson(found(`shard/${f}`)), keys = Object.keys(s.entries), fam = s.family;
    if (fam === 'head') for (const k of keys) { const [id, sex] = k.split('-'); raw.head[sex].add(id); }
    else if (fam === 'hair') for (const k of keys) { const [id, sex, p] = k.split('-'); (raw.hair[sex][id] ??= []); if (p) raw.hair[sex][id].push(p.slice(1)); }
    else if (fam.startsWith('js-')) raw.jobsex[fam.slice(3)] = { body: keys.includes('body'), palettes: packInts(keys.filter((k) => /^p\d+$/.test(k)).map((k) => k.slice(1))), robe: packInts(keys.filter((k) => /^r\d+$/.test(k)).map((k) => k.slice(1))) };
    else for (const kind of ['weapon', 'shield', 'trail']) if (fam.startsWith(`${kind}-`)) raw[kind][fam.slice(kind.length + 1)] = keys.sort();
  }
  return rap1Keys({ root, legacy, raw });
}
export function rap1Keys({ root, legacy, raw }) {
  const ints = (set) => packInts([...set]);
  return {
    schema: 'asset-keys-rap1-v1',
    rootSchema: root.schema,
    jobMap: root.jobMap,
    hairMap: root.hairMap,
    jobsexKeys: sorted(Object.keys(root.shards.jobsex)),
    legacy: {
      head: { male: ints(legacy.head.male), female: ints(legacy.head.female) },
      hairColorsByStyle: legacy.hair,
      jobsex: mapObj(legacy.jobsex, (v) => v),
      weapon: null, // refs 沒有武器盾分片（appearance-loader.mjs:100-102）；有了就改成 {<job>-<sex>: 清單}
      shield: null,
    },
    raw: {
      head: { male: ints(raw.head.male), female: ints(raw.head.female) },
      hair: { male: mapObj(raw.hair.male, (c) => packInts(c)), female: mapObj(raw.hair.female, (c) => packInts(c)) },
      jobsex: mapObj(raw.jobsex, (v) => v),
      weapon: mapObj(raw.weapon, (v) => v), shield: mapObj(raw.shield, (v) => v), trail: mapObj(raw.trail, (v) => v),
    },
  };
}
