// G8L-211 weapon-fill: the one rule behind "no weapon/shield is missing a picture without a reason".
// Every roBrowser WeaponTable view (src/DB/Items/WeaponTable.js) and ShieldTable id (ShieldTable.js) x every manifest.body key is either
//   - drawn: manifest.equipment.weaponByView[view][key] / equipment.shield[<name>][key] exists, its PNG is in the private-asset record, or
//   - "原廠無": docs/project-control/showcase-weapon-views-v1-coverage.json says the RO client has no sprite file for that job there
//     (Legacy's getWeaponPath / getShieldPath point at a file the client lacks, so Legacy draws nothing either; nothing is borrowed from another job).
// Anything else is a problem. Returns the problems as strings; [] means the rule holds.
import { readFileSync } from 'node:fs';
const HEX64 = /^[0-9a-f]{64}$/;

// The ids the Legacy tables name: WeaponTable.js keys 1-23, 25-30 (24 = WeaponType.LAST has no entry); ShieldTable.js keys 1-4.
// ro-asset-resolver.js shieldKeys gives the manifest names of the four shields.
export const WEAPON_VIEWS = [...Array(23).keys()].map((i) => i + 1).concat([25, 26, 27, 28, 29, 30]);
export const SHIELD_IDS = [1, 2, 3, 4];
export const SHIELD_NAMES = { 1: 'guard', 2: 'buckler', 3: 'shield', 4: 'mirrorShield' };
const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
export const loadShowcaseCoverage = () => ({
  manifest: read('public/ro/client/showcase/manifest.json'),
  coverage: read('docs/project-control/showcase-weapon-views-v1-coverage.json'),
  record: read('docs/project-control/showcase-weapon-views-v1-private-assets.json'),
});

export function checkWeaponCoverage({ manifest, coverage, record, weaponViews = WEAPON_VIEWS, shieldIds = SHIELD_IDS, shieldNames = SHIELD_NAMES }) {
  const problems = [], bodyKeys = Object.keys(manifest.body ?? {});
  if (!bodyKeys.length) problems.push('manifest.body 沒有任何身體鍵');
  const sameSet = (label, got, want) => {
    const missing = want.filter((id) => !(got ?? []).includes(id)), extra = (got ?? []).filter((id) => !want.includes(id));
    if (missing.length || extra.length) problems.push(`${label} 與 Legacy 表不符：缺 ${missing} 多 ${extra}`);
  };
  sameSet('coverage.weapon.views', coverage.weapon?.views, weaponViews);
  sameSet('coverage.shield.ids', coverage.shield?.ids, shieldIds);

  const files = new Map();
  for (const row of record.files ?? []) {
    if (files.has(row.path)) problems.push(`private-assets 重複路徑 ${row.path}`);
    files.set(row.path, row);
    if (!HEX64.test(row.sha256 ?? '')) problems.push(`private-assets ${row.path} sha256 不是 64 位十六進位`);
    if (!Number.isInteger(row.bytes) || row.bytes <= 0) problems.push(`private-assets ${row.path} bytes 不是正整數`);
  }
  if (record.fileCount !== files.size) problems.push(`private-assets fileCount ${record.fileCount} ≠ 實際 ${files.size}`);
  if (record.totalBytes !== [...files.values()].reduce((sum, row) => sum + (row.bytes || 0), 0)) problems.push('private-assets totalBytes 與各檔加總不符');

  const referenced = new Set();
  const checkSheets = (label, sheets, mustBeInRecord) => {
    if (!sheets || typeof sheets !== 'object' || !Object.keys(sheets).length) { problems.push(`${label} 沒有任何動作圖`); return; }
    for (const [action, sheet] of Object.entries(sheets)) {
      const [pathname, query = ''] = String(sheet?.src ?? '').split('?'), name = pathname.split('/').pop();
      if (!Array.isArray(sheet?.frameCounts) || sheet.frameCounts.length !== 8 || sheet.frameCounts.some((n) => !Number.isInteger(n) || n < 1)) problems.push(`${label} ${action} frameCounts 不是八方向`);
      if (!Array.isArray(sheet?.anchors) || sheet.anchors.length !== 8) problems.push(`${label} ${action} anchors 不是八方向`);
      const row = files.get(name);
      if (!row) { if (mustBeInRecord(sheet, name)) problems.push(`${label} ${action} 的 ${name} 不在 private-assets 清單`); continue; }
      referenced.add(name);
      if (!query.startsWith(`v=${row.sha256.slice(0, 16)}`)) problems.push(`${label} ${action} 的 ?v= 與清單 sha256 不符`);
    }
  };

  const checkKind = (kind, ids, sheetsOf, noneOf, mustBeInRecord) => {
    for (const id of ids) for (const key of bodyKeys) {
      const label = `${kind} ${id} × ${key}`, sheets = sheetsOf(id, key), none = noneOf(id)?.[key];
      if (sheets && none !== undefined) problems.push(`${label}：有圖又列原廠無`);
      else if (!sheets && none === undefined) problems.push(`${label}：沒圖也沒列原廠無`);
      else if (sheets) checkSheets(label, sheets, mustBeInRecord);
      else if (typeof none !== 'string' || !none) problems.push(`${label}：原廠無沒寫缺的路徑／原因`);
    }
    for (const id of Object.keys(kind === 'weapon' ? coverage.weapon?.none ?? {} : coverage.shield?.none ?? {}))
      if (!ids.map(String).includes(id)) problems.push(`${kind} 原廠無清單有多餘的 ${id}`);
    for (const id of ids) for (const key of Object.keys(noneOf(id) ?? {})) if (!bodyKeys.includes(key)) problems.push(`${kind} ${id} 原廠無清單有非身體鍵 ${key}`);
  };
  checkKind('weapon', weaponViews, (view, key) => manifest.equipment?.weaponByView?.[view]?.[key], (view) => coverage.weapon?.none?.[view], () => true);
  // G8L-211 R2: a weapon's swing trail (Legacy files.weapon_trail) is its own sheet set; it must belong to a drawn weapon and be in the record.
  for (const [view, rows] of Object.entries(manifest.equipment?.weaponTrailByView ?? {})) for (const [key, sheets] of Object.entries(rows)) {
    if (!Object.hasOwn(manifest.equipment?.weaponByView?.[view] ?? {}, key)) problems.push(`weapon ${view} × ${key}：有刀光沒有武器圖`);
    else checkSheets(`weapon trail ${view} × ${key}`, sheets, () => true);
  }
  // Older shield sheets (front/back split) predate this record; only the sheets this build made (shield-<name>-...) must be in it, one by one:
  // an older shield entry can also hold a newer sheet (R4: its attack3).
  checkKind('shield', shieldIds, (id, key) => manifest.equipment?.shield?.[shieldNames[id]]?.[key], (id) => coverage.shield?.none?.[id],
    (sheet, name) => name.startsWith('shield-'));
  for (const name of files.keys()) if (!referenced.has(name)) problems.push(`private-assets 的 ${name} 沒有任何 manifest 引用`);
  return problems;
}
