// G8L-211 U4d: 紙娃娃武器／盾圖層的「職業×武器類型→素材檔名」表。
// 原廠依據（RBL b6ee6af5，行號見 docs/ro-asset-index/weapon-action.json 的 source）：
//   DB/DBManager.js:2494-2536 getWeaponPath、:2543 getWeaponTrail、:2447-2460 getShieldPath、:1193 isDoram
//   WeaponJobTable（職業→目錄名）、ShieldTable（1 가드／2 버클러／3 쉴드／4 미러쉴드）
// 客戶端 weapontable.lub 的 WeaponNameTable／Expansion_Weapon_IDs 覆蓋 Legacy 舊表（兩手劍 `_양손검` 等，R2 裁定）。
// 本檔是純函式：Node 建置、產生器、測試與瀏覽器模組共用同一份表（瀏覽器端只吃產生物，不含韓文）。
import { createHash } from 'node:crypto';

export const TRAIL_SUFFIX = '_검광';
// DBManager.js:1193 isDoram：4217–4220、4308、4315。
export const DORAM_JOBS = Object.freeze([4217, 4218, 4219, 4220, 4308, 4315]);
// DBManager.js:72-82 PRIEST_KNUCKLE_INCOMPATIBLE_JOBS 的職業編號，由 weapon-action.json 的 jobNames 以名稱查出。
export const KNUCKLE_BLOCKED_NAMES = Object.freeze(['PRIEST', 'PRIEST_H', 'PRIEST_B', 'ARCHBISHOP', 'ARCHBISHOP_H', 'ARCHBISHOP_B', 'ARCH_BISHOP_2ND', 'CARDINAL', 'CARDINAL_RIDING']);
export const SHIELD_VIEWS = Object.freeze([1, 2, 3, 4]);
export const WEAPON_TYPE_MAX = 103; // WeaponType.MAX：view 小於它＝直接是武器類型

// 檔名片段 → 只含 [a-z0-9_-] 的 ASCII：[a-z0-9-] 原樣，其餘（含底線、韓文、大寫）一律 `_uXXXX`（與素材樹 safePath 同形，單射）。
export const slug = (text) => [...text].map(ch => (/[a-z0-9-]/.test(ch) ? ch : `_u${ch.codePointAt(0).toString(16).padStart(4, '0')}`)).join('');
export const sexName = (sex) => ({ male: '남', female: '여' })[sex];
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// 客戶端 weapontable.lub → 文件資料（docs/ro-asset-index/weapon-sprite.json 的 nameTable／expansion）。
export function readClientWeaponTable(lubBytes, lua) {
  const globals = lua.runLuaTables([lubBytes], new Map(), { ignoreFunctions: true });
  const nameTable = {}, expansion = {};
  for (const [id, name] of globals.get('WeaponNameTable')) nameTable[id] = lua.decodeCp949(name);
  for (const [id, type] of globals.get('Expansion_Weapon_IDs')) expansion[id] = type;
  return { nameTable, expansion };
}

// action＝docs/ro-asset-index/weapon-action.json，sprite＝docs/ro-asset-index/weapon-sprite.json。
export function buildSpriteTable(action, sprite) {
  const names = Object.keys(sprite.nameTable).map(Number).sort((a, b) => a - b);
  const classNames = [...new Set(Object.values(action.paths.weaponClass))].sort((a, b) => a.localeCompare(b, 'en'));
  const classes = classNames.map(name => ({ name, slug: slug(name) }));
  if (new Set(classes.map(c => c.slug)).size !== classes.length) throw new Error('weapon class slug collision');
  const jobClass = {};
  for (const [job, name] of Object.entries(action.paths.weaponClass)) jobClass[job] = classNames.indexOf(name);
  const jobIds = Object.entries(action.jobNames);
  const blocked = KNUCKLE_BLOCKED_NAMES.map(n => jobIds.find(([, name]) => name === n)?.[0]).filter(v => v !== undefined).map(Number);
  if (blocked.length !== KNUCKLE_BLOCKED_NAMES.length) throw new Error('knuckle-blocked job names not all found');
  const weapons = {}, trails = {};
  for (const id of names) {
    const name = sprite.nameTable[id];
    if (!name) continue;
    weapons[id] = name;
    // getWeaponTrail：realId＝展開後的真實類型；只有 Legacy 的 WeaponTrailTable 有該類型時才有刀光，檔名＝類型字尾＋_검광。
    const real = sprite.expansion[id] ?? id;
    if (action.paths.weaponTrailSuffix[real] && sprite.nameTable[real]) trails[id] = `${sprite.nameTable[real]}${TRAIL_SUFFIX}`;
  }
  const baseNames = Object.entries(action.weaponType).filter(([, v]) => v >= 1 && v <= 23);
  const dual = {};
  for (const [right, rid] of baseNames) for (const [left, lid] of baseNames) {
    const combo = action.weaponType[`${right}_${left}`];
    if (combo !== undefined && weapons[combo]) (dual[rid] ??= {})[lid] = combo;
  }
  const shields = Object.fromEntries(SHIELD_VIEWS.map(v => [v, `_${action.paths.shieldSuffix[v]}`]));
  return { classes, jobClass, doram: [...DORAM_JOBS], knuckleBlocked: blocked, knuckleType: action.weaponType.KNUKLE, weapons, trails, expansion: sprite.expansion, dual, shields };
}

// 預烘的檔案宇宙：(目錄種類, 職業類別, 性別) → 後綴清單。weapon／shield 分兩族，與 root.shards 對應。
export function spriteGroups(table) {
  const suffixes = [...new Set([...Object.values(table.weapons), ...Object.values(table.trails)])].sort((a, b) => a.localeCompare(b, 'en'));
  const shields = [...new Set(Object.values(table.shields))];
  const groups = [];
  for (const cls of table.classes) for (const sex of ['male', 'female']) {
    for (const race of ['h', 'd']) groups.push({ kind: 'weapon', key: `${race}-${cls.slug}-${sex}`, race, dir: race === 'h' ? '인간족' : '도람족', cls: cls.name, sex, suffixes });
    groups.push({ kind: 'shield', key: `${cls.slug}-${sex}`, dir: '방패', cls: cls.name, sex, suffixes: shields });
  }
  return groups;
}
export const spriteStem = (group, suffix) => `${group.cls}_${sexName(group.sex)}${suffix}`;
// 素材樹內相對路徑（不含副檔名），以 `/` 分隔、韓文原樣。
export const spriteRel = (group, suffix) => `data/sprite/${group.dir}/${group.cls}/${spriteStem(group, suffix)}`;

// 瀏覽器產生物：只放 ASCII 後綴 slug，執行期不需要韓文。
export function browserTable(table) {
  const sl = (value) => slug(value.replace(/^_/, ''));
  const map = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, sl(v)]));
  return {
    classes: table.classes.map(c => c.slug), jobClass: table.jobClass, doram: table.doram, knuckleBlocked: table.knuckleBlocked, knuckleType: table.knuckleType,
    weapons: map(table.weapons), trails: map(table.trails), expansion: table.expansion, dual: table.dual, shields: map(table.shields),
  };
}
export const suffixId = (suffix) => slug(suffix.replace(/^_/, ''));
