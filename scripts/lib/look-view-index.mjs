// G8L-211 A3: client-derived headgear/robe view index, the top-level `clientViewIndex` key of docs/ro-asset-index/equipment.json (not an `entries` row:
// auction/item catalogs read every entry as an item). Pure functions, no I/O,
// so tests can import (and mutate) this file alone; scripts/build-look-view-index.mjs does the client reading.
//
// 借鏡來源（原廠做法）:
//   roBrowserLegacy ops/ro-stack/dashboard/vendor/rbl/DB/DBManager.js:604 lazyInit; :648-654 loadLuaTable(accessoryid.lub + accname.lub,
//     'AccNameTable') -> Object.assign(HatTable, json); :658-664 spriterobeid.lub + spriterobename.lub 'RobeNameTable' -> RobeTable.
//     (upstream b6ee6af5 src/DB/DBManager.js:383 lazyInit, :428-438)
//   getHatPath(id, sex) b6ee6af5 src/DB/DBManager.js:1447-1452: `id === 0 || !(id in HatTable)` -> null, the hat view space is one
//     table for top/mid/low (no slot in the key); getRobePath :1461-1463 same with RobeTable.
//   source order: TW client first, KR client only fills what TW lacks (scripts/lib/ro-hateffect-source.mjs:1-5, g211-kr-assets rule).
export const VIEW_INDEX_KEY = 'clientViewIndex';
export const VIEW_INDEX_SCHEMA = 'client-view-index-v1';

const ints = (list, where) => {
  if (!Array.isArray(list)) throw Error(`VIEW_LIST_NOT_ARRAY ${where}`);
  for (const v of list) if (!Number.isInteger(v) || v <= 0) throw Error(`VIEW_ID_INVALID ${where}: ${String(v)}`);
  return [...new Set(list)].sort((a, b) => a - b);
};

/** tw/kr: { hat: number[], robe: number[] } = view ids named by each client's accname / spriterobename. */
export function deriveViews({ tw, kr }) {
  const split = (name) => {
    const twList = ints(tw[name], `tw.${name}`), twSet = new Set(twList);
    return { tw: twList, krOnly: ints(kr[name], `kr.${name}`).filter((v) => !twSet.has(v)) };
  };
  return { head: split('hat'), robe: split('robe') };
}

/** sources: { '<root>:<file>': sha256 } - what the views were read from (`provenance` is stripped from the public /api/ro-assets payload). */
export function buildViewIndex(views, sources) {
  return {
    schema: VIEW_INDEX_SCHEMA,
    provenance: { generator: 'scripts/build-look-view-index.mjs', rule: 'view in accname/spriterobename = client can draw it; TW first, KR fills gaps', sources },
    ...views,
  };
}

// Integer arrays wrap at 20 per line, everything else is plain 2-space JSON, so one changed view touches one line.
function format(value, indent) {
  if (Array.isArray(value) && value.every((v) => Number.isInteger(v))) {
    if (!value.length) return '[]';
    const rows = [];
    for (let i = 0; i < value.length; i += 20) rows.push(`${indent}  ${value.slice(i, i + 20).join(', ')}`);
    return `[\n${rows.join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    return keys.length ? `{\n${keys.map((k) => `${indent}  ${JSON.stringify(k)}: ${format(value[k], `${indent}  `)}`).join(',\n')}\n${indent}}` : '{}';
  }
  return JSON.stringify(value);
}
export const formatIndex = (index) => format(index, '  ');

const KEY_START = `,\n  ${JSON.stringify(VIEW_INDEX_KEY)}: `;
const FILE_END = '\n}\n';
/** Replace (or append) the top-level key, which is always the last one; every other byte of equipment.json stays as it was. */
export function spliceIndex(text, index) {
  if (!text.endsWith(FILE_END)) throw Error('EQUIPMENT_JSON_SHAPE: file does not end with the root object');
  const start = text.indexOf(KEY_START);
  if (start >= 0 && text.indexOf(KEY_START, start + 1) >= 0) throw Error('EQUIPMENT_JSON_SHAPE: duplicate view index key');
  return `${text.slice(0, start >= 0 ? start : text.length - FILE_END.length)}${KEY_START}${formatIndex(index)}${FILE_END}`;
}

/** Offline consistency (no client needed): shape, sorted unique ids, tw and krOnly disjoint. Returns problems[]. */
export function validateIndex(index) {
  const problems = [];
  if (!index) return ['view index missing'];
  if (index.schema !== VIEW_INDEX_SCHEMA) problems.push(`schema ${index.schema}`);
  for (const part of ['head', 'robe']) {
    const group = index[part];
    if (!group) { problems.push(`${part} missing`); continue; }
    for (const side of ['tw', 'krOnly']) {
      const list = group[side];
      if (!Array.isArray(list) || !list.length && side === 'tw') { problems.push(`${part}.${side} empty/not array`); continue; }
      if (list.some((v, i) => !Number.isInteger(v) || v <= 0 || (i && v <= list[i - 1]))) problems.push(`${part}.${side} not sorted unique positive ints`);
    }
    const tw = new Set(Array.isArray(group.tw) ? group.tw : []);
    if ((Array.isArray(group.krOnly) ? group.krOnly : []).some((v) => tw.has(v))) problems.push(`${part}.krOnly overlaps tw`);
  }
  const sources = index.provenance?.sources;
  if (!sources || !Object.keys(sources).length || Object.values(sources).some((s) => !/^[0-9a-f]{64}$/u.test(s))) problems.push('provenance sources missing/not sha256');
  return problems;
}
