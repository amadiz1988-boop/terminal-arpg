// G8L-211 W3 r2：各圖層（body／head／weapon／shield／robe／accessory）ACT 的聲音事件普查（純函式，產生器與測試共用）。
// 規則來源：RBL EntityRender.js:778-780 每個被畫的圖層在動畫格有 sound 就呼叫 entity.sound.play(act.sounds[sound])；
// 'atk' 才換成 attackFile（EntitySound.js:56-63）。所以這裡只記「各圖層 ACT 自己寫了什麼」。
import { createHash } from 'node:crypto';
import { LAYER_CATEGORIES, groupedActionEvents, layerCategory } from './ro-act-sounds.mjs';

export const ATTACK_NAME_BY_MOTION = Object.freeze({ 5: 'ATTACK1', 10: 'ATTACK2', 11: 'ATTACK3' });

export const sigIdOf = (groups) => createHash('sha1').update(JSON.stringify(groups)).digest('hex').slice(0, 10);

// 武器／劍光 ACT：data\sprite\인간족\<職業>\<職業>_<남|여><後綴>.act（RBL getWeaponPath／getWeaponTrail，DBManager.js:2118-2176）。
export function weaponActSuffix(path) {
  const parts = path.split('\\');
  if (parts.length !== 5) return null;
  const base = parts[4].replace(/\.act$/i, '');
  const prefix = `${parts[3]}_`;
  if (!base.startsWith(prefix)) return null;
  const rest = base.slice(prefix.length);
  const sex = rest.slice(0, 1);
  return sex === '남' || sex === '여' ? { sex, suffix: rest.slice(1) } : null;
}
export const suffixKey = (suffix) => suffix.replace(/\d+/g, '#');

const bump = (map, key) => { map[key] = (map[key] ?? 0) + 1; };
const sortedObject = (map) => Object.fromEntries(Object.keys(map).sort().map((key) => [key, map[key]]));

export class LayerCensus {
  constructor() {
    this.tally = Object.fromEntries(LAYER_CATEGORIES.map((name) => [name, { acts: 0, withSound: 0, actsWithFile: {}, actsWithAttackFile: {} }]));
    this.sigs = {};
    this.acts = Object.fromEntries(LAYER_CATEGORIES.map((name) => [name, {}]));
    this.weapon = {};
    this.seen = new Set();
    this.variants = [];
  }

  // 同路徑多個 GRF 版本時生效版本無實證（MANIFEST-ASSUMPTION.txt）：主表用 MANIFEST 假設優先序第一列，其餘版本若聲音不同記在 variantConflicts。
  addVariant(path, source, act) {
    if (!layerCategory(path)) return;
    const groups = groupedActionEvents(act);
    this.variants.push({ path, source, groups, sig: groups.length ? sigIdOf(groups) : null });
  }

  // row.path＝客戶端路徑（backslash）；act＝decodeAct 結果。非圖層路徑回傳 false。
  add(path, act) {
    const layer = layerCategory(path);
    if (!layer) return false;
    if (this.seen.has(path.toLowerCase())) throw new Error(`圖層 ACT 路徑重複：${path}`);
    this.seen.add(path.toLowerCase());
    const tally = this.tally[layer];
    tally.acts += 1;
    const groups = groupedActionEvents(act);
    const files = new Set();
    const attackFiles = new Set();
    for (const group of groups) {
      for (const [, file] of group.events) {
        files.add(file.toLowerCase());
        for (const action of group.actions) {
          const name = ATTACK_NAME_BY_MOTION[Math.floor(action / 8)];
          if (name) attackFiles.add(`${name}:${file.toLowerCase()}`);
        }
      }
    }
    if (groups.length) {
      tally.withSound += 1;
      const id = sigIdOf(groups);
      this.sigs[id] ??= groups;
      this.acts[layer][path] = id;
    }
    files.forEach((file) => bump(tally.actsWithFile, file));
    attackFiles.forEach((file) => bump(tally.actsWithAttackFile, file));
    if (layer === 'weapon') {
      const parsed = weaponActSuffix(path);
      const entry = (this.weapon[parsed ? suffixKey(parsed.suffix) : '(unparsed)'] ??= { acts: 0, withSound: 0, withAttackSound: 0, files: {} });
      entry.acts += 1;
      if (groups.length) entry.withSound += 1;
      if (attackFiles.size) entry.withAttackSound += 1;
      files.forEach((file) => bump(entry.files, file));
    }
    return true;
  }

  result(weaponTypeNames) {
    const census = {};
    for (const [name, tally] of Object.entries(this.tally)) {
      census[name] = { acts: tally.acts, withSound: tally.withSound, actsWithFile: sortedObject(tally.actsWithFile), actsWithAttackFile: sortedObject(tally.actsWithAttackFile) };
    }
    const weaponSuffixCensus = {};
    for (const key of Object.keys(this.weapon).sort()) {
      const entry = this.weapon[key];
      weaponSuffixCensus[key] = { ...entry, files: sortedObject(entry.files), ...(weaponTypeNames[key] ? { weaponTable: weaponTypeNames[key] } : {}) };
    }
    const variantConflicts = [];
    for (const variant of this.variants) {
      const winnerSig = this.acts[layerCategory(variant.path)][variant.path] ?? null;
      if (winnerSig === variant.sig) continue;
      if (variant.sig) this.sigs[variant.sig] ??= variant.groups;
      variantConflicts.push({ path: variant.path, source: variant.source, sig: variant.sig, winnerSig });
    }
    variantConflicts.sort((a, b) => (a.path + a.source).localeCompare(b.path + b.source));
    return {
      census,
      variantConflicts,
      weaponSuffixCensus,
      sigs: Object.fromEntries(Object.keys(this.sigs).sort().map((id) => [id, this.sigs[id]])),
      acts: Object.fromEntries(LAYER_CATEGORIES.map((name) => [name, Object.fromEntries(Object.keys(this.acts[name]).sort().map((path) => [path, this.acts[name][path]]))])),
    };
  }
}

// 緊湊輸出：短的子樹寫成一行，長的才展開。決定性，供 --write／--check 逐字比較。
export function compactJson(value, indent = '', width = 110) {
  const flat = JSON.stringify(value);
  if (flat.length <= width || typeof value !== 'object' || value === null) return flat;
  const inner = `${indent} `;
  if (Array.isArray(value)) return `[\n${value.map((item) => inner + compactJson(item, inner, width)).join(',\n')}\n${indent}]`;
  return `{\n${Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => `${inner}${JSON.stringify(key)}: ${compactJson(item, inner, width)}`).join(',\n')}\n${indent}}`;
}
