// G8L-211 W3：從台版客戶端（GRF 拆包）的 ACT 抽出聲音事件，並核對 R6/R8/R9/R10 的 wav 是否在 GRF。
// 用法：RO_CLIENT_FULL=<ro-client-full 資料夾（含 MANIFEST.csv 與 extract/raw）> node scripts/generate-ro-act-sounds.mjs --write|--check
// 怪物 manifest 預設 public/ro/client/monsters/manifest.json；測試可設 RO_CLIENT_MONSTER_MANIFEST。缺檔即失敗，不靜默略過。
// 產生物（只准本腳本 --write，不手改）：
//   docs/ro-asset-index/mob-act-sounds.json  怪物 attack/hurt/die 的 ACT 聲音事件
//   docs/ro-asset-index/body-act-atk.json    職業身體 ACT 的 ATTACK1/2/3 聲音（atk）格號＋R23 人聲普查
//   docs/ro-asset-index/grf-wav-presence.json R6/R8/R9/R10 與 ACT 引用的 wav 在 GRF 的存在清單
//   docs/ro-asset-index/layer-act-sounds.json 各圖層（身體／頭／武器／盾／披風／頭飾）ACT 的聲音事件（r2，RBL EntityRender.js:778-780）
//   docs/ro-asset-index/weapon-action.json   RBL WeaponAction／getAttackSlice／isDualWeapon／getPCAttackMotion 資料表（r2，由 RBL 固定 SHA 原檔執行產生）
// r2 另需：RO_APPEARANCE_INVENTORY=<g211-a0-g1 的 inventory.json>（現有 appearance jobMap 的來源）；RBL 原檔走 `gh api`，或設 RBL_SRC=<RBL checkout>。
// --check：重新建置並與已提交檔逐字比較。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeAct } from './lib/ro-client-image.mjs';
import { jobKey } from './lib/ro-appearance-inventory.mjs';
import { LayerCensus, compactJson } from './lib/ro-layer-census.mjs';
import { jobLayerRows } from './lib/ro-job-layers.mjs';
import { buildWeaponActionTables, loadRbl } from './lib/ro-weapon-action.mjs';
import { BODY_ATTACK_MOTIONS, MONSTER_MOTIONS, actCategory, isVoiceSound, motionsOf, wavNames } from './lib/ro-act-sounds.mjs';

const repo = join(import.meta.dirname, '..');
const mode = process.argv[2];
if (!['--write', '--check'].includes(mode)) throw new Error('用法：--write 或 --check');
const clientManifestPath = process.env.RO_CLIENT_MONSTER_MANIFEST
  || join(repo, 'public/ro/client/monsters/manifest.json');
if (!existsSync(clientManifestPath)) {
  throw new Error(`missing client monster manifest: ${clientManifestPath}`);
}
const clientRoot = process.env.RO_CLIENT_FULL;
if (!clientRoot) throw new Error('RO_CLIENT_FULL is required（ro-client-full 資料夾）');

const inventoryPath = process.env.RO_APPEARANCE_INVENTORY;
if (!inventoryPath) throw new Error('RO_APPEARANCE_INVENTORY is required（g211-a0-g1 inventory.json）');
const rblTables = buildWeaponActionTables(loadRbl());

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifestBytes = readFileSync(join(clientRoot, 'MANIFEST.csv'));
const rows = manifestBytes.toString('utf8').split(/\r?\n/).slice(1).filter(Boolean).map((line) => {
  const c = line.split(',');
  return { path: c[1], safe: c[2], source: c[3], size: Number(c[4]), sha: c[5], type: c[6], assumedWinner: c[9] === '1' };
});
const byPath = new Map();
for (const row of rows) {
  const key = row.path.toLowerCase();
  if (!byPath.has(key)) byPath.set(key, []);
  byPath.get(key).push(row);
}
const rawFile = (row) => join(clientRoot, 'extract', 'raw', row.source.replace(/\.grf$/, ''), ...row.safe.split('\\'));
const actCache = new Map();
const loadAct = (row) => {
  if (!actCache.has(row.safe + row.source)) actCache.set(row.safe + row.source, decodeAct(readFileSync(rawFile(row))));
  return actCache.get(row.safe + row.source);
};

// ── 怪物 ──
const monsters = JSON.parse(readFileSync(join(repo, 'docs/ro-asset-index/monsters.json'), 'utf8')).entries;
const mobEntries = {};
const mobProblems = [];
for (const entry of monsters) {
  if (!entry.sprite?.actPath) continue;
  const winners = (byPath.get(entry.sprite.actPath.split('/').join('\\').toLowerCase()) ?? [])
    .filter((row) => row.sha === entry.sprite.actSha256);
  if (!winners.length) { mobProblems.push(`${entry.mobId} ${entry.sprite.actPath}`); continue; }
  const act = loadAct(winners[0]);
  mobEntries[entry.mobId] = {
    aegisName: entry.aegisName,
    act: entry.sprite.actPath,
    actSha256: entry.sprite.actSha256,
    ...motionsOf(act, MONSTER_MOTIONS),
  };
}

// S8：monsters.json 只有既有 127 筆帶 ACT 路徑。全量清單在 client manifest，
// 聲音仍用該怪自己的 ACT（同一套 motionsOf），不借別隻。已在索引裡的不重覆。
const clientManifest = JSON.parse(readFileSync(clientManifestPath, 'utf8'));
const extra = Object.values(clientManifest)
  .filter((entry) => entry?.source?.act && entry.mobId != null && !mobEntries[entry.mobId])
  .sort((a, b) => a.mobId - b.mobId);
for (const entry of extra) {
  const winners = (byPath.get(entry.source.act.split('/').join('\\').toLowerCase()) ?? [])
    .filter((row) => row.sha === entry.source.actSha256);
  if (!winners.length) { mobProblems.push(`${entry.mobId} ${entry.source.act}`); continue; }
  const act = loadAct(winners[0]);
  mobEntries[entry.mobId] = {
    aegisName: entry.aegisName,
    act: entry.source.act,
    actSha256: entry.source.actSha256,
    ...motionsOf(act, MONSTER_MOTIONS),
  };
}

// ── 身體 ──
const bodyRows = rows.filter((row) => row.type === 'act' && /^data\\sprite\\인간족\\몸통\\(남|여)\\[^\\]+\.act$/.test(row.path));
const bodies = {};
for (const row of bodyRows.sort((a, b) => (a.path + a.source).localeCompare(b.path + b.source))) {
  const act = loadAct(row);
  bodies[`${row.path}@${row.source}`] = { actSha256: row.sha, ...motionsOf(act, BODY_ATTACK_MOTIONS) };
}

// ── 全 ACT 普查：R23 人聲、聲音表去重 ──
const layerCensus = new LayerCensus();
const actSoundNames = new Set();
const voice = {};
const categories = {};
let actCount = 0;
for (const row of rows.filter((item) => item.type === 'act')) {
  const act = loadAct(row);
  actCount += 1;
  if (row.assumedWinner) layerCensus.add(row.path, act); else layerCensus.addVariant(row.path, row.source, act);
  const tally = (categories[actCategory(row.path)] ??= { acts: 0, withAtkPlaceholder: 0, withAttackWav: 0 });
  tally.acts += 1;
  if (act.sounds.includes('atk')) tally.withAtkPlaceholder += 1;
  if (act.sounds.some((name) => /^attack_/i.test(name))) tally.withAttackWav += 1;
  for (const name of act.sounds) {
    actSoundNames.add(name.toLowerCase());
    if (isVoiceSound(name)) (voice[name.toLowerCase()] ??= new Set()).add(`${row.path}@${row.source}`);
  }
  actCache.delete(row.safe + row.source);
}
const voiceCensus = Object.fromEntries(Object.keys(voice).sort().map((name) => [name, [...voice[name]].sort()]));

// ── GRF wav 存在清單 ──
const wavRow = (file) => byPath.get(`data\\wav\\${file}`.toLowerCase());
const presence = (file) => {
  const found = wavRow(file);
  return found
    ? { present: true, exactCase: found.some((row) => row.path === `data\\wav\\${file}`), sources: found.map((row) => row.source), size: found[0].size, sha256: found[0].sha }
    : { present: false };
};
const tableRows = wavNames().map(({ table, file }) => ({ table, file, ...presence(file) }));
const actSounds = [...actSoundNames].filter((name) => name.endsWith('.wav')).sort();
const missingActSounds = actSounds.filter((name) => !wavRow(name));

// ── r2：圖層聲音簽名、職業→圖層路徑（接 appearance 盤點的 jobMap）──
const inventoryBytes = readFileSync(inventoryPath);
const bodyRecords = JSON.parse(inventoryBytes).categories.body.records.filter((record) => record.complete).map((record) => {
  const fix = record.jobKey === 'ninja:cash-mount' ? (path) => path.replace(/노비스포링(?=_)/g, '두꺼비닌자') : (path) => path; // ro-appearance-inventory.mjs clientBodyRecord 同一修正
  return { jobId: record.jobId, jobKey: jobKey(record.jobKey), sex: record.sex, act: fix(record.files.find((path) => path.endsWith('.act'))).split('/').join('\\') };
});
const typeName = {};
for (const [name, id] of Object.entries(rblTables.weaponType)) typeName[id] ??= name;
const tableNamesBySuffix = {};
for (const [kind, table] of [['WeaponTable', rblTables.paths.weaponSuffix], ['WeaponTrailTable', rblTables.paths.weaponTrailSuffix]]) {
  for (const [id, suffix] of Object.entries(table)) (tableNamesBySuffix[suffix] ??= []).push(`${kind}:${typeName[id]}`);
}
const layerResult = layerCensus.result(tableNamesBySuffix);
const jobLayers = jobLayerRows({
  bodyRecords, paths: rblTables.paths, weaponTypeIds: Object.keys(rblTables.paths.weaponSuffix).map(Number),
  exists: (path) => byPath.get(path.toLowerCase())?.[0].path ?? null,
  sigOf: (layer, path) => layerResult.acts[layer][path],
});

const source = { manifestSha256: sha256(manifestBytes), manifestRows: rows.length, actCount };
const outputs = {
  'docs/ro-asset-index/mob-act-sounds.json': { schema: 'mob-act-sounds-1', source, motions: MONSTER_MOTIONS,
    note: 'ms＝格號×ACT 每格毫秒（RBL Action.js:58-60 float×25）；file 為 ACT 聲音表原字串，"atk" 是揮擊音佔位。',
    unresolved: mobProblems, monsters: mobEntries },
  'docs/ro-asset-index/body-act-atk.json': { schema: 'body-act-atk-1', source, motions: BODY_ATTACK_MOTIONS,
    note: '只記 ACT 事實；武器→ATTACK1/2/3 的選擇是 RBL DB/Jobs/WeaponAction.js，不在本檔。',
    categoryCensus: Object.fromEntries(Object.keys(categories).sort().map((key) => [key, categories[key]])),
    voiceCensus, bodies },
  'docs/ro-asset-index/grf-wav-presence.json': { schema: 'grf-wav-presence-1', source,
    tables: tableRows, actSoundMissing: missingActSounds, actSoundCount: actSounds.length },
};
outputs['docs/ro-asset-index/layer-act-sounds.json'] = { schema: 'layer-act-sounds-1',
  source: { ...source, appearanceInventorySha256: sha256(inventoryBytes), appearanceBodyRecords: bodyRecords.length },
  note: 'RBL 原樣：每個被畫的圖層 ACT 在動畫格的 sound 都播放（EntityRender.js:778-780）；groups＝同樣內容的動作索引（motion×8＋方向）分組，frameMs＝每格毫秒（Action.js:58-60），events＝[格號, 檔名]；"atk" 才換武器音表（EntitySound.js:56-63）。acts 只列有聲音事件的 ACT，沒列＝沒有聲音。jobLayers 的 sig 為 null＝該 ACT 存在但沒有聲音。',
  ...layerResult, jobLayers };
outputs['docs/ro-asset-index/weapon-action.json'] = rblTables;
const compactFiles = new Set(['docs/ro-asset-index/layer-act-sounds.json', 'docs/ro-asset-index/weapon-action.json']);
const text = (value) => `${JSON.stringify(value, null, 1)}\n`;
let failed = 0;
for (const [path, value] of Object.entries(outputs)) {
  const file = join(repo, path);
  const render = compactFiles.has(path) ? `${compactJson(value)}\n` : text(value);
  if (mode === '--write') { writeFileSync(file, render); console.log(`wrote ${path}`); continue; }
  let committed = '';
  try { committed = readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { /* 缺檔視為不同 */ }
  if (committed !== render) { failed += 1; console.error(`DRIFT ${path}`); } else console.log(`ok ${path}`);
}
console.log(JSON.stringify({ mobs: Object.keys(mobEntries).length, mobUnresolved: mobProblems.length, bodies: Object.keys(bodies).length,
  actCount, voiceNames: Object.keys(voiceCensus).length, tableRows: tableRows.length, tableMissing: tableRows.filter((r) => !r.present).length,
  actSoundMissing: missingActSounds.length,
  layerActsWithSound: Object.fromEntries(Object.entries(layerResult.census).map(([name, tally]) => [name, `${tally.withSound}/${tally.acts}`])),
  jobLayers: Object.fromEntries(Object.entries(jobLayers).map(([name, rows]) => [name, rows.length])) }));
if (failed) process.exit(1);
