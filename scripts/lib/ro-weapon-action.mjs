// G8L-211 W3 r2：RBL 的「職業×武器類型→攻擊動作／揮擊時間／雙持」資料表，由原檔執行後輸出，不手寫。
// 原廠依據（RBL b6ee6af5，行號見各表）：
//   DB/Jobs/WeaponAction.js 全檔（WeaponAction[job][weaponType]＝0/1/2 → ATTACK1/2/3，EntityAction.js:96-97；
//     女／男雙表者為陣列 [0]=女 [1]=男，DBManager.js getWeaponAction）
//   DB/DBManager.js getWeaponAction／getAttackSlice／isDualWeapon／getPCAttackMotion／getWeaponType（原函式文字直接執行）
//   武器／盾 ACT 檔名：DBManager.js getWeaponPath／getShieldPath（WeaponJobTable、WeaponTable、ShieldTable）
import vm from 'node:vm';
import { RBL_COMMIT, RBL_REPO, PINNED_FILES, cp949, createRblRuntime, extractStaticMethod, gitBlobSha, readPinnedFile } from './ro-rbl-source.mjs';

export const PLAYER_ATTACK_ACTIONS = Object.freeze({ ATTACK1: 5, ATTACK2: 10, ATTACK3: 11 }); // EntityAction.js:159-174
export const SEX = Object.freeze({ female: 0, male: 1 }); // DBManager.js:111 SexTable = ['여','남']
const METHODS = ['getWeaponType', 'getWeaponAction', 'getAttackSlice', 'isDualWeapon', 'getPCAttackMotion'];

// 取固定 SHA 原檔（驗 blob SHA）後執行。
export function loadRbl(root) {
  const files = {};
  for (const path of Object.keys(PINNED_FILES)) files[path] = readPinnedFile(path, root);
  return loadRblFromFiles(files);
}

// files：PINNED_FILES 的路徑 → 位元組。測試可傳入縮小版原檔文字驗證「確實是執行原文」。
export function loadRblFromFiles(files) {
  const rt = createRblRuntime(files);
  const mod = (path) => rt.run(path);
  const JobId = mod('src/DB/Jobs/JobConst.js');
  const WeaponType = mod('src/DB/Items/WeaponType.js');
  const WeaponAction = mod('src/DB/Jobs/WeaponAction.js');
  const WeaponTypeExpansion = mod('src/DB/Items/WeaponTypeExpansion.js');
  const JobNameTable = mod('src/DB/Jobs/JobNameTable.js');
  const WeaponJobTable = mod('src/DB/Jobs/WeaponJobTable.js');
  const WeaponTable = mod('src/DB/Items/WeaponTable.js');
  const WeaponTrailTable = mod('src/DB/Items/WeaponTrailTable.js');
  const ShieldTable = mod('src/DB/Items/ShieldTable.js');
  const dbSource = files['src/DB/DBManager.js'].toString('latin1');
  const methods = METHODS.map((name) => extractStaticMethod(dbSource, name)).join('\n');
  // DBManager 的 ItemTable 在此為空：只查「武器類型編號」(< WeaponType.MAX)，不經 ItemTable（DBManager.js:2001-2008）。
  Object.assign(rt.context, { JobId, WeaponType, WeaponAction, WeaponTypeExpansion, ItemTable: {} });
  const DB = vm.runInContext(`(class DB {
${methods}
})`, rt.context, { filename: 'DBManager.js(static methods)' });
  return { files, JobId, WeaponType, WeaponAction, WeaponTypeExpansion, JobNameTable, WeaponJobTable, WeaponTable, WeaponTrailTable, ShieldTable, DB };
}

const range = (n) => Array.from({ length: n }, (_, i) => i);
const sortedNumeric = (obj) => Object.keys(obj).map(Number).sort((a, b) => a - b);

// 回傳可直接 JSON 化的資料表。typeIds＝武器類型編號 0..30（基本 0–23＋雙持組合 25–30）。
export function buildWeaponActionTables(rbl) {
  const { JobId, WeaponType, WeaponAction, WeaponTypeExpansion, JobNameTable, WeaponJobTable, WeaponTable, WeaponTrailTable, ShieldTable, DB } = rbl;
  const jobIds = [...new Set(Object.values(JobId))].sort((a, b) => a - b);
  const jobNames = {};
  for (const [name, id] of Object.entries(JobId)) jobNames[id] ??= name;
  const typeIds = range(WeaponType.SWORD_AXE + 1).filter((id) => id !== WeaponType.LAST);

  // 原函式逐點執行（getWeaponAction 先過 getWeaponType(id, true)）。
  const tableOf = (job, sex) => {
    const table = {};
    for (const id of typeIds) {
      const value = DB.getWeaponAction(id, job, sex);
      if (value !== 0) table[id] = value;
    }
    return table;
  };
  // 展開後的 id（31+）必須與其展開類型同值，否則「只存 0–30」會漏。
  // 原表有 id→undefined 的項目（WeaponTypeExpansion.js 引用了不存在的 WeaponType 名）；原函式對 undefined 型別回傳 0。
  for (const [rawId, type] of Object.entries(WeaponTypeExpansion)) {
    if (type === undefined) continue;
    for (const job of jobIds) for (const sex of [0, 1]) {
      if (DB.getWeaponAction(Number(rawId), job, sex) !== DB.getWeaponAction(type, job, sex)) throw new Error(`展開類型 ${rawId}→${type} 動作不一致 job ${job}`);
    }
  }
  const tables = {};
  const refOf = (table) => {
    const key = JSON.stringify(table);
    tables[key] ??= `t${Object.keys(tables).length}`;
    return tables[key];
  };
  const jobs = {};
  for (const job of jobIds) {
    const entry = WeaponAction[job];
    if (!entry) continue;
    jobs[job] = Array.isArray(entry) ? [refOf(tableOf(job, 0)), refOf(tableOf(job, 1))] : refOf(tableOf(job, 0));
    if (!(Array.isArray(entry)) && JSON.stringify(tableOf(job, 0)) !== JSON.stringify(tableOf(job, 1))) throw new Error(`單表職業 ${job} 男女不同`);
  }
  const actionTables = Object.fromEntries(Object.entries(tables).map(([json, ref]) => [ref, JSON.parse(json)]));

  const attackSlice = {};
  const dualWeapon = {};
  const motionRows = {}; // job → `${sex}|${dual}|${motion}` → 武器類型清單
  for (const job of jobIds) for (const sex of [0, 1]) for (const type of typeIds) {
    const slice = DB.getAttackSlice(job, type);
    if (slice && sex === 0) (attackSlice[job] ??= {})[type] = slice;
    const dual = DB.isDualWeapon(job, sex, type);
    if (dual) ((dualWeapon[job] ??= {})[sex] ??= []).push(type);
    for (const isDual of [false, true]) {
      const motion = DB.getPCAttackMotion(job, sex, type, isDual);
      if (motion !== 6) (((motionRows[job] ??= {})[`${sex}|${isDual ? 1 : 0}|${motion}`]) ??= []).push(type);
    }
  }

  const pcAttackMotion = {};
  for (const [job, groups] of Object.entries(motionRows)) {
    pcAttackMotion[job] = Object.entries(groups).map(([key, types]) => {
      const [sex, dual, motion] = key.split('|').map(Number);
      return [sex, dual, motion, types.length === typeIds.length ? 'all' : types];
    });
  }

  const decode = (map) => Object.fromEntries(sortedNumeric(map).map((id) => [id, cp949(map[id])]));
  const jobSet = jobIds.filter((id) => JobNameTable[id] !== undefined || WeaponJobTable[id] !== undefined);
  const weaponClass = Object.fromEntries(jobSet.filter((id) => WeaponJobTable[id] !== undefined).map((id) => [id, cp949(WeaponJobTable[id])]));
  const bodyClass = Object.fromEntries(jobSet.filter((id) => JobNameTable[id] !== undefined).map((id) => [id, cp949(JobNameTable[id])]));
  // vm 內建立的物件轉成本 realm 的純 JSON（產生物與測試比較都用同一份）。
  return JSON.parse(JSON.stringify({
    schema: 'weapon-action-1',
    source: {
      repo: RBL_REPO, commit: RBL_COMMIT,
      files: Object.fromEntries(Object.entries(rbl.files).map(([path, bytes]) => [path, gitBlobSha(bytes)])),
    },
    note: '全表由 RBL 原檔執行產生（scripts/lib/ro-weapon-action.mjs），不手寫。action 值 0/1/2＝ATTACK1/2/3（EntityAction.js:96-97）；sex 0＝女、1＝男；缺的武器類型＝0。',
    attackActions: PLAYER_ATTACK_ACTIONS,
    weaponType: WeaponType,
    weaponTypeExpansion: WeaponTypeExpansion,
    jobNames,
    weaponAction: { tables: actionTables, jobs },
    attackSlice,
    dualWeapon,
    pcAttackMotion: { default: 6, columns: ['sex', 'dual', 'motion', 'weaponTypes（"all"＝全部類型）'], byJob: pcAttackMotion },
    paths: {
      bodyClass, weaponClass,
      weaponSuffix: decode(WeaponTable), weaponTrailSuffix: decode(WeaponTrailTable), shieldSuffix: decode(ShieldTable),
    },
  }));
}
