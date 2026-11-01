// G8L-211 gacha pool audit: merge W (audit-gacha-wearable.mjs --out) and A (audit-gacha-paperdoll-render.mjs) results into
// audit.csv, FAIL.csv, FAIL-formal.csv and per-machine contact sheets. Pure post-processing; touches no repo or runtime state.
// Usage: node scripts/audit-gacha-report.mjs --out <dir> --wear P0=<wear-p0.json> --wear P1=<wear-p1.json>
//          --integrated <render json, rap1> [--formal <render json, legacy>] [--formal-p1 <render json>] [--generation <store generation.json>]
//          [--wear P2=<wear-p2.json>]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  out: { type: 'string' }, wear: { type: 'string', multiple: true }, integrated: { type: 'string' }, formal: { type: 'string' },
  generation: { type: 'string' }, 'shots-integrated': { type: 'string' }, 'shots-formal': { type: 'string' },
} });
const out = path.resolve(values.out); fs.mkdirSync(out, { recursive: true });
const load = (p) => JSON.parse(fs.readFileSync(path.resolve(p), 'utf8'));
const wears = Object.fromEntries((values.wear ?? []).map((s) => { const [k, ...r] = s.split('='); return [k, load(r.join('='))]; }));
const versions = Object.keys(wears).sort();
const integrated = values.integrated ? load(values.integrated) : null;
const formal = values.formal ? load(values.formal) : null;
const generation = values.generation ? load(values.generation) : null;
const missingKeys = new Set((generation?.missing ?? []).map((m) => m.key));
const oversize = new Set((generation?.oversizeDeferred ?? []).map((m) => m.key));
const byId = (render) => new Map((render?.results ?? []).map((r) => [r.id, r]));
const integratedBy = byId(integrated), formalBy = byId(formal);
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const MACHINE_ORDER = ['head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment', 'shared'];

// Version of an item = the first version whose pool contains it (P0 = current pool; P1/P2 = what that batch added).
const universe = new Map();
for (const v of versions) for (const row of wears[v].rows) if (!universe.has(row.id)) universe.set(row.id, { v, row, inVersions: [] });
for (const v of versions) { const ids = new Set(wears[v].rows.map((r) => r.id)); for (const [id, u] of universe) if (ids.has(id)) u.inVersions.push(v); }

const SHOT_DIR = 'shots-integrated'; // copy <render output dir>/shots to <report dir>/shots-integrated to make the CSV paths resolve
const normShot = (shot) => (shot ? `${SHOT_DIR}/${shot.split(/[\\/]/).pop()}` : '');
function wearText(row) {
  return row.wearOk ? ['OK', ''] : ['FAIL', row.wearReasons.map((r) => `${r.category}: ${r.detail}`).join(' ; ')];
}
function integratedAsset(row, rec) {
  if (row.invisible) return { asset: '免驗(隱形)', male: '免驗(隱形)', female: '免驗(隱形)', diffM: '', diffF: '', problems: [], shotM: '', shotF: '' };
  if (!rec && !row.view) return { asset: '缺素材', male: '無外觀', female: '無外觀', diffM: '', diffF: '', problems: ['View=0: 原廠沒有外觀編號(特效類／無外觀),穿了不會有外觀'], shotM: '', shotF: '' };
  if (!rec) return { asset: '未跑', male: '未跑', female: '未跑', diffM: '', diffF: '', problems: ['未渲染'], shotM: '', shotF: '' };
  const problems = [];
  const isRobe = rec.fields.includes('robe');
  const sexRes = (sex) => rec.sexes[sex];
  let asset = 'OK';
  const roleOk = (sex) => rec.fields.some((f) => Number.isInteger((isRobe ? rec.robe[`${sex}:0`]?.frames : sexRes(sex)?.frames)?.[f]));
  for (const sex of ['male', 'female']) {
    const key = (id, s) => `head:${id}:${s}`;
    if (!isRobe && missingKeys.has(key(rec.view, sex))) { asset = '缺素材'; problems.push(`缺素材: head view ${rec.view} ${sex} 原始檔不存在(store missing)`); }
    else if (!isRobe && oversize.has(key(rec.view, sex))) { asset = '缺素材'; problems.push(`延後: head view ${rec.view} ${sex} 單方向超過 512KiB(OVERSIZE_DEFERRED)`); }
    else if (!roleOk(sex)) { if (asset === 'OK') asset = '解析失敗'; problems.push(`解析失敗: ${sex} 沒有 ${rec.fields.join('/')} 影格`); }
  }
  if (isRobe) {
    const bad = new Set();
    for (const sex of ['male', 'female']) for (const j of rec.sexes[sex].failedJobs ?? []) bad.add(j);
    if (bad.size) { if (asset === 'OK') asset = '解析失敗'; problems.push(`披風: ${bad.size}/25 個職業身份(job id ${[...bad].join(',')})畫不出`); }
  }
  const partial = !isRobe && rec.fields.length > 1 ? rec.fields.filter((f) => !Number.isInteger(sexRes('male')?.frames?.[f])) : [];
  const note = partial.length && partial.length < rec.fields.length ? `多部位服飾:${partial.join('/')} 部位沒有獨立影格(同一圖已由其他部位畫出)` : '';
  const male = sexRes('male')?.status === 'DRAWN' ? 'OK' : (problems.length ? '畫不出來' : '畫不出來(差異像素過少)');
  const female = sexRes('female')?.status === 'DRAWN' ? 'OK' : (problems.length ? '畫不出來' : '畫不出來(差異像素過少)');
  return { note, asset, male, female, diffM: sexRes('male')?.diff ?? '', diffF: sexRes('female')?.diff ?? '', problems, shotM: normShot(sexRes('male')?.shot), shotF: normShot(sexRes('female')?.shot) };
}
function formalAsset(row, rec) {
  if (row.invisible) return { asset: '免驗(隱形)', male: '免驗(隱形)', female: '免驗(隱形)', diffM: '', diffF: '' };
  const resolved = row.formalAsset;
  const asset = resolved?.ok ? 'OK' : `無外觀: ${resolved?.problems?.[0] ?? '未解析'}`;
  if (!rec) return { asset, male: resolved?.ok ? '未渲染' : '無外觀層(解析器 layer=null)', female: resolved?.ok ? '未渲染' : '無外觀層(解析器 layer=null)', diffM: '', diffF: '' };
  const f = (s) => (s?.status === 'DRAWN' ? 'OK' : s?.status === 'NO_LAYER' ? '無外觀層(解析器 layer=null)' : '無外觀(實測:該部位圖層沒有繪出;差異像素只是版面雜訊,不計)');
  return { asset, male: f(rec.sexes.male), female: f(rec.sexes.female), diffM: rec.sexes.male?.diff ?? '', diffF: rec.sexes.female?.diff ?? '' };
}

const header = ['id', '中文名', '機台', '等級', '版本', '在池版本', 'W結果', 'W原因', 'A整合-資產', 'A整合-渲染男', 'A整合-渲染女', '整合差異像素男', '整合差異像素女',
  'A正式-資產', 'A正式-渲染男', 'A正式-渲染女', '正式差異像素男', '正式差異像素女', '整合截圖男', '整合截圖女', '備註', 'Doram限制(Doram未開放,不計失敗)'];
const auditRows = [header], fail = [['id', '中文名', '機台', '版本', '分類', '原因']], failFormal = [['id', '中文名', '機台', '版本', '分類', '原因']];
const cells = new Map(); // machine -> [{id, shotM, shotF, ok}]
const counts = {};
for (const [id, u] of [...universe].sort((a, b) => a[0] - b[0])) {
  const row = u.row, rec = integratedBy.get(id), frec = formalBy.get(id);
  const [w, wWhy] = wearText(row);
  const a = integratedAsset(row, rec), f = formalAsset(row, frec);
  const machines = row.machines.join('+'), tiers = row.tiers.join('+');
  auditRows.push([id, row.name, machines, tiers, u.v, u.inVersions.join('+'), w, wWhy, a.asset, a.male, a.female, a.diffM, a.diffF, f.asset, f.male, f.female, f.diffM, f.diffF, a.shotM, a.shotF, a.note ?? '', row.doram.join(' ; ')]);
  for (const r of row.wearReasons) fail.push([id, row.name, machines, u.v, r.category.startsWith('不能穿') || ['職業限制', '性別限制', '等級限制'].includes(r.category) ? r.category : `不能穿-${r.category}`, r.detail]);
  const aFail = !row.invisible && (a.asset !== 'OK' || a.male !== 'OK' || a.female !== 'OK');
  if (aFail) {
    const sexOnly = (a.male === 'OK') !== (a.female === 'OK');
    const cat = sexOnly ? '只有單性別' : a.asset === '缺素材' ? '缺素材' : a.asset === '解析失敗' ? '解析失敗' : a.asset === '未跑' ? '未渲染' : '畫不出來';
    fail.push([id, row.name, machines, u.v, cat, a.problems.join(' ; ') || `整合渲染差異像素男${a.diffM}/女${a.diffF}`]);
  }
  if (!row.invisible && f.asset !== 'OK') failFormal.push([id, row.name, machines, u.v, '正式路徑無外觀', f.asset]);
  for (const m of row.machines) {
    const k = (cells.get(m) ?? cells.set(m, []).get(m));
    k.push({ id, shotM: a.shotM, shotF: a.shotF, ok: w === 'OK' && !aFail, invisible: row.invisible });
  }
  for (const v of u.inVersions) { const c = (counts[v] ??= { total: 0, wFail: 0, aFail: 0, aFormalFail: 0 }); c.total++; if (w !== 'OK') c.wFail++; if (aFail) c.aFail++; if (!row.invisible && f.asset !== 'OK') c.aFormalFail++; }
}
const BOM = '﻿';
const writeCsv = (name, rows) => fs.writeFileSync(path.join(out, name), BOM + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
writeCsv('audit.csv', auditRows); writeCsv('FAIL.csv', fail); writeCsv('FAIL-formal.csv', failFormal);

// ---- contact sheets (id label drawn with SVG digits; no CJK fonts needed) ----------------------------------------------------
const sharp = (await import('sharp')).default;
const CELL_W = 72, CELL_H = 108, COLS_ITEMS = 8, ROWS = 28;
async function cell(shotRel) {
  if (!shotRel) return sharp({ create: { width: CELL_W, height: CELL_H, channels: 4, background: '#2a2a2a' } }).png().toBuffer();
  // CSV paths are <SHOT_DIR>/<file>; the files themselves sit in <render output dir>/shots/<file>.
  const file = path.join(path.resolve(values['shots-integrated'] ?? path.dirname(path.resolve(values.integrated))), 'shots', path.basename(shotRel));
  if (!fs.existsSync(file)) return sharp({ create: { width: CELL_W, height: CELL_H, channels: 4, background: '#552222' } }).png().toBuffer();
  return sharp(file).resize(CELL_W, CELL_H, { fit: 'contain', background: '#d8d8d8' }).flatten({ background: '#d8d8d8' }).png().toBuffer();
}
fs.mkdirSync(path.join(out, 'contact'), { recursive: true });
const sheets = [];
for (const machine of MACHINE_ORDER) {
  const list = cells.get(machine); if (!list?.length) continue;
  const perPage = COLS_ITEMS * ROWS;
  for (let page = 0; page * perPage < list.length; page++) {
    const slice = list.slice(page * perPage, (page + 1) * perPage);
    const rows = Math.ceil(slice.length / COLS_ITEMS);
    const composites = [];
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i], x = (i % COLS_ITEMS) * CELL_W * 2, y = Math.floor(i / COLS_ITEMS) * (CELL_H + 12);
      composites.push({ input: await cell(c.shotM), left: x, top: y + 12 }, { input: await cell(c.shotF), left: x + CELL_W, top: y + 12 });
      const svg = `<svg width="${CELL_W * 2}" height="12" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="${c.invisible ? '#446' : c.ok ? '#264' : '#a22'}"/><text x="2" y="10" font-size="10" font-family="monospace" fill="#fff">${c.id}${c.invisible ? ' inv' : c.ok ? '' : ' FAIL'}</text></svg>`;
      composites.push({ input: Buffer.from(svg), left: x, top: y });
    }
    const name = `contact/${machine}-${String(page + 1).padStart(2, '0')}.png`;
    await sharp({ create: { width: COLS_ITEMS * CELL_W * 2, height: rows * (CELL_H + 12), channels: 4, background: '#111' } }).composite(composites).png().toFile(path.join(out, name));
    sheets.push({ machine, page: page + 1, file: name, items: slice.length });
  }
}
const summary = { versions, counts, sheets, universe: universe.size, generated: new Date().toISOString() };
fs.writeFileSync(path.join(out, 'report-summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify({ counts, sheets: sheets.length }));
