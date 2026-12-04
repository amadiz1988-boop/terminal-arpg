// G8L-211 H3: the floor items Legacy draws (Renderer/ItemObject.js:35-69 add: DB.getItemInfo name, DB.getItemPath sprite, DB.getMessage(183) label)
// for every item a monster can drop (scripts/data/look-universe.json item). The stage runs no DB.init, so the rows DB.init would load come as JSON
// (scope.json tables.items / tables.msg, odin-rbl-stage installLookTables), read here as Legacy reads them:
//   items  DBManager.js:643 System/itemInfo.lub (getSystemAliases: the plain name first), AddItem :5911-5931: display names in the user charpage
//          (Taiwan langtype -> big5, Utils/CodepageManager.js detectEncodingByLangtype), resource names as their bytes (latin1, as rblKey keys).
//          An id iteminfo lacks gets Legacy's unknownItem, as in the original; it is listed (noRow), not made up.
//   msg    :578-587 data/msgstringtable.txt (loadTable '#', comments dropped, charpage) then data/msgstringtable.csv over it (loadCSV :4760-4805).
//   sprite data/sprite/아이템/<resource>.spr|.act (getItemPath :2895-2901), identified and unidentified; a file the client lacks is absent.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clientFile } from './odin-rbl-assets.mjs';

export const ITEM_SPRITE = 'data/sprite/\xbe\xc6\xc0\xcc\xc5\xdb/'; // 아이템, DBManager.js:2898
export const ITEM_MESSAGES = Object.freeze([183]); // ItemObject.js:48 "%s: %d ea"
const ITEMINFO = 'system/iteminfo.lub', MSG_TXT = 'data/msgstringtable.txt', MSG_CSV = 'data/msgstringtable.csv';

// loadTable(file, '#', 1): element i of ('\n' + text less `//` lines).split('#'), trimmed, is message i; the text after the last '#' is not one.
export function msgTxt(text) {
  return ('\n' + text).replace(/\n(\/\/[^\n]+)/g, '').split('#').slice(0, -1).map(s => s.replace(/^\s+|\s+$/g, ''));
}
// loadCSV(file, table, 0, 1): base64 `key,value` rows unless the text does not end in '=', then tab rows; the n-th row read is message n.
export function msgCsv(bytes) {
  const latin = bytes.toString('latin1'), base64 = latin.trimEnd().endsWith('=');
  const text = base64 ? latin : new TextDecoder('utf-8').decode(bytes), out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const parts = base64 ? line.split(',') : line.split('\t');
    if (parts.length <= 1) continue;
    out.push(base64 ? new TextDecoder('utf-8').decode(Buffer.from(parts[1].trim(), 'base64')) : parts[1].trim());
  }
  return out;
}
// DB.init's MsgStringTable: the txt rows, then the csv's (loaded after it, :586) over them.
export function messages(txtText, csvBytes) {
  const out = msgTxt(txtText);
  if (csvBytes) msgCsv(csvBytes).forEach((value, i) => { out[i] = value; });
  return out;
}

export async function itemNames({ universe, manifest, clientRoot, charset = 'big5' }) {
  const { runLuaTables } = await import('./ro-lua51.mjs');
  // MANIFEST source loose:<dir> is a file outside the GRFs (iteminfo.lub is one), kept under extract/raw/loose/.
  const onDisk = row => (row.source.startsWith('loose:') ? join(clientRoot, 'extract', 'raw', 'loose', ...row.safe.split('\\')) : clientFile(clientRoot, row));
  const file = key => { const row = manifest.rows.get(key); if (!row) throw new Error(`client file missing: ${key}`); return { row, bytes: readFileSync(onDisk(row)) }; };
  const info = file(ITEMINFO), txt = file(MSG_TXT), csv = manifest.rows.has(MSG_CSV) ? file(MSG_CSV) : null;
  const tbl = runLuaTables([info.bytes], new Map(), { ignoreFunctions: true }).get('tbl');
  const user = new TextDecoder(charset), name = v => (typeof v === 'string' ? user.decode(Buffer.from(v, 'latin1')) : '');
  const res = v => (typeof v === 'string' ? v : '');
  const items = {}, noRow = [], paths = new Set();
  for (const { id } of universe.item ?? []) {
    const r = tbl.get(id);
    if (!r) { noRow.push(id); continue; }
    const row = [name(r.get('unidentifiedDisplayName')), res(r.get('unidentifiedResourceName')), name(r.get('identifiedDisplayName')), res(r.get('identifiedResourceName'))];
    items[id] = row;
    for (const resource of [row[1], row[3]]) if (resource) paths.add(ITEM_SPRITE + resource);
  }
  const table = messages(user.decode(txt.bytes), csv?.bytes);
  const msg = Object.fromEntries(ITEM_MESSAGES.filter(id => id in table).map(id => [id, table[id]]));
  const sources = { 'System/iteminfo.lub': info.row.sha256, 'data/msgstringtable.txt': txt.row.sha256, ...(csv ? { 'data/msgstringtable.csv': csv.row.sha256 } : {}) };
  return { items, msg, noRow, paths: [...paths].sort(), sources };
}
