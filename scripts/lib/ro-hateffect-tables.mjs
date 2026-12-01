// W0 hat effects: the client's HatEffectInfo tables, read with the table-only Lua 5.1 reader (#281, ro-lua51.mjs).
//   hateffectids.lub  : HatEFID[name] = number   (the number is what the server sends: ud->hatEffects / packet 0x0A3B)
//   hateffectinfo.lub : hatEffectTable[HatEFID.name] = { resourceFileName | hatEffectID | isEffectPair, ... }
// Entries are looked up by NUMBER only: the client table has names that differ only by case
// (HAT_EF_BLACK_THUNDER=159, HAT_EF_black_thunder=219).
import { runLuaTables, isLuaTable } from './ro-lua51.mjs';

const BOOLEAN_FIELDS = { isRenderBeforeCharacter: 'before', isAttachedHead: 'head', isIgnoreRiding: 'ignoreRiding',
  isAdjustPositionWhenShrinkState: 'adjPos', isAdjustSizeWhenShrinkState: 'adjSize', isEffectPair: 'pair' };
const NUMBER_FIELDS = { hatEffectPos: 'pos', hatEffectPosX: 'posX', hatEffectExtraDoramY: 'doramY', hatEffectID: 'effectId' };

/** Numeric client effects roBrowser can play, copied as DATA from roBrowserLegacy 43c73a22 src/DB/Effects/EffectTable.js
 *  (1240 :17325-17335, 1130 :15844-15855). `file` is relative to data\sprite\<SPR_FOLDER>\.
 *  Any other hatEffectID (2310, 2346, 2394, ...) has no roBrowser entry: reported as unsupported, never guessed. */
export const SPR_EFFECTS = Object.freeze({
  1240: Object.freeze({ file: 'digital_space/digital_space', repeat: true, attached: true, head: false, before: true, yOffset: 0 }),
  1130: Object.freeze({ file: 'bakuretsu_hadou/bakuretsu_hadou', repeat: true, attached: true, head: true, before: false, yOffset: -50 }),
});
// "이팩트" (the client's effect sprite folder; roBrowser EntityAttachments.js:78 spells it in CP949 bytes).
export const SPR_FOLDER = '이팩트';
export const STR_ROOT = 'data\\texture\\effect\\';

function table(files) {
  const globals = runLuaTables(files);
  const ids = globals.get('HatEFID'), info = globals.get('hatEffectTable');
  if (!isLuaTable(ids) || !isLuaTable(info)) throw new Error('HATFX_TABLE_MISSING: HatEFID/hatEffectTable');
  const names = new Map();
  for (const [name, number] of ids) {
    if (!Number.isSafeInteger(number) || number <= 0 || number > 65535) throw new Error(`HATFX_TABLE_BAD_ID ${name}`);
    names.set(number, name);
  }
  const entries = new Map();
  for (const [number, fields] of info) {
    if (!names.has(number)) throw new Error(`HATFX_TABLE_ORPHAN ${number}`);
    if (!isLuaTable(fields)) throw new Error(`HATFX_TABLE_BAD_ENTRY ${number}`);
    const entry = { id: number, name: names.get(number) };
    for (const [key, value] of fields) {
      if (key === 'resourceFileName') {
        if (typeof value !== 'string' || !value) throw new Error(`HATFX_TABLE_BAD_RESOURCE ${number}`);
        entry.resource = value;
      } else if (key in BOOLEAN_FIELDS) {
        if (typeof value !== 'boolean') throw new Error(`HATFX_TABLE_BAD_FIELD ${number}.${key}`);
        entry[BOOLEAN_FIELDS[key]] = value;
      } else if (key in NUMBER_FIELDS) {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`HATFX_TABLE_BAD_FIELD ${number}.${key}`);
        entry[NUMBER_FIELDS[key]] = value;
      } else throw new Error(`HATFX_TABLE_UNKNOWN_FIELD ${number}.${String(key)}`);
    }
    entries.set(number, entry);
  }
  return { names, entries };
}

/** @param {{ids:Buffer, info:Buffer, origin?:string}[]} sets TW first, KR after; a KR entry is used only for ids TW lacks.
 *  @returns {{entries:Map<number,object>, names:Map<number,string>}} `names` lists every HatEFID number (entries need an info row). */
export function readHatTables(sets) {
  const entries = new Map(), names = new Map();
  sets.forEach((set, order) => {
    const read = table([set.ids, set.info]);
    for (const [id, name] of read.names) if (!names.has(id)) names.set(id, name);
    for (const [id, entry] of read.entries) if (!entries.has(id)) entries.set(id, { ...entry, tableOrigin: set.origin ?? String(order) });
  });
  return { entries, names };
}
