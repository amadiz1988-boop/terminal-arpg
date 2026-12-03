// Borrowed: Legacy DBManager.js:2895-2900,5915-5934 joins iteminfo by numeric ID;
// EquipmentCommon.js:562 uses the identified BMP; Core/Client.js:276-286 keys out magenta.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { clientFile, readClientManifest, sha256, RUNTIME_DIR } from './lib/odin-rbl-assets.mjs';
import { addKoreanRows, cp949Latin1 } from './lib/odin-rbl-kr.mjs';
import { runLuaTables } from './lib/ro-lua51.mjs';
import { locateDescription } from './lib/item-description.mjs';
import { loadOwners, ownerUrl } from './lib/private-asset-owners.mjs';
import { decodeBmp } from './lib/odin-fx-codecs.mjs';
import { rblKey } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const repo = join(import.meta.dirname, '..');
const json = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const indexPath = join(repo, 'docs/ro-asset-index/item-icons.json');
const pendingPath = join(repo, 'docs/ro-asset-index/item-names-pending-translation.json');
const descriptionPath = join(repo, 'docs/ro-asset-index/item-descriptions.json');
const interfacePath = cp949Latin1('data/texture/유저인터페이스/item/');

// rAthena db/item_db.yml:93-97 and db/re/item_db.yml:93-95, Renewal followed by import.
function nativeIds(native) {
  const { nativeSha } = json('docs/g211/native-contract/manifest.json');
  const read = file => execFileSync('git', ['-C', native, 'show', `${nativeSha}:${file}`], { encoding: 'utf8', maxBuffer: 32 << 20 });
  const root = 'db/re/item_db.yml';
  const files = [root, ...[...read(root).matchAll(/^  - Path: (\S+)/gm)].map(m => m[1]), 'db/import/item_db.yml'];
  const ids = new Set(files.flatMap(file => [...read(file).matchAll(/^  - Id: (\d+)\s*$/gm)].map(m => Number(m[1]))));
  if (!ids.size) throw Error('Native item_db is empty');
  return { nativeSha, ids };
}

// Legacy FileManager.js:199-238 tries the ordered file roots; a KR table alias may fill a TW miss.
export function locateIcon(itemId, tables, files) {
  let named = false;
  for (const { table, decode } of tables) {
    const raw = table.get(itemId)?.get('identifiedResourceName');
    if (!raw) continue;
    named = true;
    const name = cp949Latin1(decode.decode(Buffer.from(raw, 'latin1')));
    if (name === null || /[\\/\0]/u.test(name)) continue;
    const key = rblKey(`${interfacePath}${name}.bmp`);
    if (files.has(key)) return { key };
  }
  return { reason: named ? 'client-bmp-missing' : 'client-iteminfo-missing' };
}

// Legacy DBManager.js:2895-2900 reads identifiedDisplayName from the same iteminfo row as the icon.
// Players only read zh-Hant: TW iteminfo is the name. A KR name is kept as `nameKr` for the translation queue and is never shown.
// Text without a Han/Hangul letter ("(null)", "HP+400") is not a name.
const HAN = /[㐀-鿿]/u, HANGUL = /[가-힯]/u;
export function locateName(itemId, tables) {
  let reason = 'iteminfo-missing';
  for (const [i, { table, decode }] of tables.entries()) {
    const row = table.get(itemId);
    if (!row) continue;
    const raw = row.get('identifiedDisplayName');
    if (!raw) { if (reason === 'iteminfo-missing') reason = 'name-empty'; continue; }
    const name = decode.decode(Buffer.from(raw, 'latin1')).trim();
    if (i === 0 && HAN.test(name)) return { name, nameSource: 'tw' };
    if (i > 0 && HANGUL.test(name)) return { nameKr: name, nameReason: 'kr-pending-translation' };
    reason = 'name-not-localized';
  }
  return { nameReason: reason };
}

// The dashboard catalogs already ship zh-Hant names; an item they name needs no name row here (resolver reads the catalog first).
export function catalogZhIds() {
  const ids = new Set();
  for (const file of ['equipment', 'items'])
    for (const e of json(`docs/ro-asset-index/${file}.json`).entries) if (HAN.test(e.canonicalZhHant ?? e.zhHantName ?? '')) ids.add(e.itemId);
  return ids;
}
// Name chain: TW iteminfo -> item-names-tw-extra.json (TW names found elsewhere, each with its source) -> catalog zh-Hant -> "道具 #id".
// An extra name is stored as a TW name (`nameSource:'tw'`) plus `nameFrom` so the resolver and its readers stay unchanged.
export function loadExtraNames() {
  const extra = new Map();
  for (const { itemId, name, source, selfTranslated } of json('docs/ro-asset-index/item-names-tw-extra.json').entries) {
    // selfTranslated rows are our own glossary-based translations (replace them when an official name turns up).
    if (!Number.isInteger(itemId) || !HAN.test(name) || HANGUL.test(name) || !source || (selfTranslated !== undefined && selfTranslated !== true)) throw Error(`Bad extra name ${itemId}`);
    if (extra.has(itemId)) throw Error(`Duplicate extra name ${itemId}`);
    extra.set(itemId, name);
  }
  return extra;
}
export function nameRow(label, catalog, extraName) {
  if (label.nameSource === 'tw') return label;
  if (extraName) return { name: extraName, nameSource: 'tw', nameFrom: 'tw-extra' };
  if (!catalog) return label;
  const { nameReason, ...rest } = label;
  return { ...rest, nameSource: 'catalog' };
}

async function build(client, native, stage, write) {
  const { nativeSha, ids } = nativeIds(native);
  const manifest = readClientManifest(client);
  addKoreanRows(manifest, client);
  const paths = ['extract/raw/loose/System/iteminfo_new.lub', 'kr-feb2026/loose/System/itemInfo_true.lub'];
  const bytes = paths.map(path => readFileSync(join(client, path)));
  const tables = bytes.map((input, i) => ({
    table: runLuaTables([input], new Map(), { ignoreFunctions: i === 1 }).get('tbl'),
    decode: new TextDecoder(i === 0 ? 'utf-8' : 'euc-kr'),
  }));
  const gacha = json('docs/project-control/world-tree-gacha-v1-private-assets.json').files;
  const custom = new Map(gacha.map(f => [f.path, f]));
  const gachaBySha = new Map(gacha.filter(f => /^gods\/item-icons\/\d+\.png$/u.test(f.path)).map(f => [f.sha256, f]));
  const owners = loadOwners(repo); // private-asset-owners.mjs:25-38 keeps one physical owner per hash.
  const rbl = new Set(json('docs/project-control/odin-rbl-v1-private-assets.json').files.map(f => f.sha256));
  const pool = new Set(readFileSync(join(repo, 'docs/ro-asset-index/gacha-costume-pool.tsv'), 'utf8').trimEnd().split(/\r?\n/u).slice(1).map(line => Number(line.split('\t')[0])));
  const assets = new Map(), objects = new Map(), entries = [];
  const root = join(stage, RUNTIME_DIR);
  const stageObject = (sha, content) => {
    if (rbl.has(sha) || objects.has(sha)) return;
    objects.set(sha, content.length);
    const target = join(root, 'obj', `${sha}.bin`);
    if (existsSync(target) && sha256(readFileSync(target)) === sha) return;
    if (!write) throw Error(`Missing or drifted object ${sha}`);
    writeFileSync(`${target}.tmp`, content);
    renameSync(`${target}.tmp`, target);
  };
  const catalogZh = catalogZhIds();
  const extraNames = loadExtraNames();
  if (write) mkdirSync(join(root, 'obj'), { recursive: true });
  for (const itemId of [...new Set([...ids, ...pool])].sort((a, b) => a - b)) {
    const hit = locateIcon(itemId, tables, manifest.rows);
    const label = nameRow(locateName(itemId, tables), catalogZh.has(itemId), extraNames.get(itemId));
    if (hit.key) {
      if (!assets.has(hit.key)) {
        const row = manifest.rows.get(hit.key);
        const bmp = readFileSync(clientFile(client, row));
        if (sha256(bmp) !== row.sha256) throw Error(`Changed client file: ${row.path}`);
        const { width, height, rgba } = decodeBmp(bmp);
        const png = await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
        const pngSha = sha256(png);
        const owner = owners.get(pngSha);
        const shared = owner ? null : gachaBySha.get(pngSha);
        if (owners.has(row.sha256)) throw Error(`BMP is already owned: ${row.sha256}`);
        stageObject(row.sha256, bmp);
        if (!owner && !shared) stageObject(pngSha, png);
        assets.set(hit.key, { path: row.path, source: row.source, bmpSha: row.sha256,
          png: { derivedFrom: hit.key, sha256: pngSha, shared: shared?.path, owner: owner && ownerUrl(owner) } });
      }
      entries.push({ itemId, key: hit.key, ...label });
    } else {
      const fallback = pool.has(itemId) ? custom.get(`gods/item-icons/${itemId}.png`) : null;
      entries.push({ itemId, reason: hit.reason, ...(fallback ? { custom: fallback.path } : {}), ...label });
    }
  }
  const stats = { native: ids.size, nativeWithIcon: entries.filter(e => ids.has(e.itemId) && (e.key || e.custom)).length,
    pool: pool.size, poolMissing: entries.filter(e => pool.has(e.itemId) && !e.key && !e.custom).length,
    custom: entries.filter(e => e.custom).length,
    namesTw: entries.filter(e => e.nameSource === 'tw').length, namesTwExtra: entries.filter(e => e.nameFrom === 'tw-extra').length, namesCatalog: entries.filter(e => e.nameSource === 'catalog').length,
    namesKrPending: entries.filter(e => e.nameReason === 'kr-pending-translation').length,
    namesMissing: entries.filter(e => e.nameReason && e.nameReason !== 'kr-pending-translation').length, objects: objects.size, bytes: [...objects.values()].reduce((a, b) => a + b, 0) };
  const header = { schema: 1, nativeSha, manifestSha: manifest.sha256, iteminfo: bytes.map(sha256), stats };
  const rows = list => [...list].map(row => JSON.stringify(row)).join(',\n');
  const text = `${JSON.stringify(header).slice(0, -1)},\n"entries":[\n${rows(entries)}\n],\n"assets":[\n${rows(assets)}\n]}\n`;
  console.log(JSON.stringify(stats));
  if (stats.poolMissing) throw Error('Gacha pool missing icons');
  // Korean-only names wait here for a TW translation (looked up separately); nothing in this file is shown to players.
  const pending = `${JSON.stringify(entries.filter(e => e.nameReason === 'kr-pending-translation').map(e => ({ itemId: e.itemId, nameKr: e.nameKr })), null, 1)}\n`;
  // zh-Hant descriptions by ID (lines keep Legacy's ^RRGGBB colour codes). Served per request by /api/ro-item-desc, never as one table.
  const descriptions = entries.flatMap(e => { const lines = locateDescription(e.itemId, tables); return lines ? [[e.itemId, lines]] : []; });
  const descStats = { total: entries.length, withDescription: descriptions.length, missingDescription: entries.length - descriptions.length };
  console.log(JSON.stringify(descStats));
  const descBody = `${JSON.stringify({ schema: 1, iteminfo: header.iteminfo[0], stats: descStats }).slice(0, -1)},
"entries":[
${rows(descriptions)}
]}
`;
  for (const [path, body] of [[indexPath, text], [pendingPath, pending], [descriptionPath, descBody]]) {
    if (write) writeFileSync(path, body);
    else if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== body) throw Error(`Stale ${path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, client, native, stage] = process.argv.slice(2);
  if (!['--write', '--check'].includes(mode) || !client || !native || !stage) {
    throw Error('node scripts/build-ro-item-icons.mjs --write|--check <client root> <native repo> <stage root>');
  }
  await build(client, native, stage, mode === '--write');
}
