// G8L-211 A4 hatfx-in-rbl: the files Legacy reads to draw a hat effect (特效時裝) on any entity, put into the rbl tree (PLAN D15: no hatfx root).
// Rule: a hat effect Native can send (scripts/data/look-universe.json hatfx: item_db `hateffect HAT_EF_*`) is drawn by Legacy's own path; the files
// that path needs are Legacy's own rules run on the client's tables, and an id the client cannot draw is listed with its reason (原廠無: Legacy
// draws nothing, as the original client).
// 借鏡來源 (roBrowserLegacy 00018f7, vendor/rbl, run verbatim):
//   packet   Engine/MapEngine/Entity.js onHatEffects :2907-2965 (ZC.HAT_EFFECT 0x0A3B, hooked :3075): DB.getHatResource(id) -> EffectManager.spamHatEffect.
//   tables   DB/DBManager.js loadHatEffectInfo :6775-6915 (hateffectids.lub, hateffectinfo.lub, footprinteffectinfo.lub under LUA_PATH + 'hateffectinfo/'),
//            getHatResource :4539 -> HatEffectInfo[id] (resourceFileName, hatEffectID, hatEffectPos/PosX, isAttachedHead, isRenderBeforeCharacter ...).
//   draw     Renderer/EffectManager.js spamHatEffect :1575-1650: resourceFileName ".str" -> attachments.add({ strFile: 'data/texture/effect/' + name });
//            no file -> EffectDB[hatEffectID] rows (the EffectTable's sprite / STR effects, spamEffect). Renderer/Entity/EntityAttachments.js :87-110:
//            the texture folder is the STR's own folder (StrEffect -> Loaders/Str.js STRLayer :74).
// The eye runs no DB.init and no Lua (plan B.5), so the lub tables are not in the tree: the rows of HatEffectInfo (DBManager.js:6802-6819 shape) go to
// scope.json tables.hatEffects and the stage answers DB.getHatResource from them (odin-rbl-stage installHatEffects). Legacy reads one lub (the client's
// own, Taiwan first as the manifest orders its roots), so an id only the Korean table has has no row: listed with that reason (the Korean table is read
// to say so, never a second table). The files each id needs may come from either client (odin-rbl-kr).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { decodeStr } from './odin-fx-codecs.mjs';
import { clientFile } from './odin-rbl-assets.mjs';
import { KR_DIR } from './odin-rbl-kr.mjs';
import { runLuaTables, isLuaTable } from './ro-lua51.mjs';

export const HATFX_LUA = 'data/luafiles514/lua files/hateffectinfo/';
const STR_ROOT = 'data/texture/effect/';
// Legacy HatEffectInfo field -> the client table's key (DBManager.js:6802-6819); the rows keep Legacy's own names.
const FIELDS = new Set(['resourceFileName', 'hatEffectID', 'hatEffectPos', 'hatEffectPosX', 'isAttachedHead', 'isIgnoreRiding', 'isRenderBeforeCharacter',
  'isAdjustPositionWhenShrinkState', 'isAdjustSizeWhenShrinkState']);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// A client Lua table set (hateffectids.lub + hateffectinfo.lub): { names: Map<id, name>, info: Map<id, row> }; rows by NUMBER (names differ by case only).
function readTables(idsBytes, infoBytes) {
  const globals = runLuaTables([idsBytes, infoBytes]);
  const ids = globals.get('HatEFID'), info = globals.get('hatEffectTable');
  if (!isLuaTable(ids) || !isLuaTable(info)) throw new Error('hat effect tables missing HatEFID / hatEffectTable');
  const names = new Map(), rows = new Map();
  for (const [name, number] of ids) if (Number.isSafeInteger(number)) names.set(number, name);
  for (const [number, fields] of info) {
    if (!isLuaTable(fields)) continue;
    const row = {};
    for (const [key, value] of fields) {
      if (FIELDS.has(key)) row[key] = value; // verbatim; HatEffectInfo's own coercions are legacyRow's
    }
    rows.set(number, row);
  }
  return { names, rows };
}

// HatEffectInfo[id] as DBManager.js:6802-6819 builds it from a client row.
export function legacyRow(row) {
  return {
    resourceFileName: row.resourceFileName ? String(row.resourceFileName) : null,
    hatEffectID: row.hatEffectID ? Number(row.hatEffectID) : 0,
    hatEffectPos: row.hatEffectPos || 0,
    hatEffectPosX: row.hatEffectPosX || 0,
    isAttachedHead: !!row.isAttachedHead,
    isIgnoreRiding: !!row.isIgnoreRiding,
    isRenderBeforeCharacter: !!row.isRenderBeforeCharacter,
    isAdjustPositionWhenShrinkState: !!row.isAdjustPositionWhenShrinkState,
    isAdjustSizeWhenShrinkState: !!row.isAdjustSizeWhenShrinkState,
    footprint: false,
  };
}

// The Korean copy of a hateffectinfo file: MANIFEST-KR.csv row, the same path under kr-feb2026/raw (odin-rbl-kr.mjs addKoreanRows' file rule).
const krFile = (clientRoot, name) => join(clientRoot, KR_DIR, 'raw', ...`${HATFX_LUA}${name}`.split('/'));

// The ids' tables, Taiwan first (the client's own lub, the manifest row Legacy asks for), Korean only for ids Taiwan has no row for.
export function hatEffectTables({ manifest, clientRoot }) {
  const sources = {};
  const read = name => {
    const row = manifest.rows.get(rblKey(HATFX_LUA + name));
    if (!row) throw new Error(`client file missing: ${HATFX_LUA}${name}`);
    sources[`hateffectinfo/${name}`] = row.sha256;
    return readFileSync(clientFile(clientRoot, row));
  };
  const tw = readTables(read('hateffectids.lub'), read('hateffectinfo.lub'));
  const kr = ['hateffectids.lub', 'hateffectinfo.lub'].map(name => {
    const bytes = readFileSync(krFile(clientRoot, name));
    sources[`kr:hateffectinfo/${name}`] = createHash('sha256').update(bytes).digest('hex');
    return bytes;
  });
  return { tw, kr: readTables(...kr), sources };
}

// What the tree needs for every hat effect id Native can send, and what each id comes to.
//   found: the tree's keys (every STR and its textures, the sprite effects the numeric ids play)
//   rows: { id: HatEffectInfo row } of the drawn ids (scope.json tables.hatEffects)
//   status: per id { id, const, items, state: 'drawn' | 'absent', origin: 'tw'|'kr', kind: 'str'|'effect', reason?, files }
// effectFiles(effectId) -> { keys: [Legacy keys], ok: boolean, reason? } answers for a numeric effect the EffectTable plays (the caller's table pass).
export function hatEffectNames({ universe, manifest, clientRoot, effectFiles }) {
  const tables = hatEffectTables({ manifest, clientRoot });
  const found = new Set();
  const has = key => manifest.rows.has(key);
  const status = [], rows = {};
  for (const entry of [...universe.hatfx].sort((a, b) => a.id - b.id)) {
    const out = { id: entry.id, const: entry.const, items: entry.items, state: 'absent', origin: null, kind: null, reason: null, files: [] };
    status.push(out);
    const twRow = tables.tw.rows.get(entry.id), krRow = tables.kr.rows.get(entry.id);
    const row = twRow;
    out.origin = twRow ? 'tw' : krRow ? 'kr' : null;
    if (krRow && !row) { out.reason = 'only the Korean table has the id (Legacy loads the Taiwan lub)'; continue; }
    if (!row) { out.reason = tables.tw.names.has(entry.id) || tables.kr.names.has(entry.id) ? 'both client tables name the id but neither has an info row' : 'neither client table has this id'; continue; }
    const info = legacyRow(row);
    if (info.resourceFileName) {
      out.kind = 'str';
      if (!/\.str$/i.test(info.resourceFileName)) { out.reason = `resource is not a .str: ${info.resourceFileName}`; continue; }
      const strKey = rblKey(STR_ROOT + info.resourceFileName);
      const strRow = manifest.rows.get(strKey);
      if (!strRow) { out.reason = `the client has no ${STR_ROOT}${info.resourceFileName}`; continue; }
      const folder = info.resourceFileName.replaceAll('\\', '/').includes('/') ? info.resourceFileName.replaceAll('\\', '/').replace(/[^/]*$/, '') : '';
      let layers;
      try { layers = decodeStr(readFileSync(clientFile(clientRoot, strRow)), folder).layers; } catch (error) { out.reason = `STR does not decode: ${error.message}`; continue; }
      const textures = [...new Set(layers.flatMap(layer => layer.texname).map(rblKey))].sort(order);
      const lacking = textures.filter(key => !has(key));
      if (lacking.length) { out.reason = `texture the client lacks: ${lacking.join(', ')}`; continue; }
      out.files = [strKey, ...textures];
    } else if (info.hatEffectID) {
      out.kind = 'effect';
      const answer = effectFiles(info.hatEffectID);
      if (!answer.ok) { out.reason = answer.reason; continue; }
      out.files = answer.keys;
    } else { out.reason = 'the table row has neither a resource file nor an effect id'; continue; }
    out.state = 'drawn';
    rows[entry.id] = info;
    for (const key of out.files) found.add(key);
  }
  return { found: [...found].sort(order), rows, status, sources: tables.sources };
}
