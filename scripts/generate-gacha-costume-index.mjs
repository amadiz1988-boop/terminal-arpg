// Append missing pool equipment only. Existing JSON entries and bytes stay intact.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

export const costumeLocations = Object.freeze({
  Costume_Head_Top: [1024, 'costumeHeadTop'],
  Costume_Head_Mid: [2048, 'costumeHeadMid'],
  Costume_Head_Low: [4096, 'costumeHeadLow'],
  Costume_Garment: [8192, 'costumeGarment'],
});
const root = fileURLToPath(new URL('../', import.meta.url));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

export function readPool(text) {
  const pool = new Map();
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line || line.startsWith('#') || line.startsWith('itemId\t')) continue;
    const columns = line.split('\t');
    // Accept the committed ID/name table and the original pool/audit TSVs.
    const [id, name] = /^\d+$/.test(columns[0]) ? columns : columns.slice(2, 4);
    if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) throw Error('INVALID_POOL_ID');
    if (pool.has(Number(id)) && pool.get(Number(id)) !== name) throw Error(`POOL_NAME_CONFLICT:${id}`);
    pool.set(Number(id), name?.trim() ?? '');
  }
  return [...pool].sort(([a], [b]) => a - b);
}

export function readNativeEquipment(text, pool) {
  const ids = new Set(pool.map(([id]) => id));
  const fields = new Set(['AegisName', 'Name', 'Type', 'Locations', 'EquipLevelMin', 'Jobs',
    'Classes', 'Gender', 'Slots', 'View', 'Weight', 'ArmorLevel', 'Refineable']);
  // Scripts/Trade do not describe Web equipment. Selecting only metadata also
  // avoids unrelated duplicate Trade keys present in this rAthena snapshot.
  const rows = ['Body:'];
  let selected = false, keep = false;
  for (const line of text.split(/\r?\n/)) {
    const id = /^  - Id: (\d+)\s*$/.exec(line);
    if (id) {
      selected = ids.has(Number(id[1])); keep = selected;
      if (selected) rows.push(line);
      continue;
    }
    if (!selected) continue;
    const field = /^    (\w+):/.exec(line);
    if (field) keep = fields.has(field[1]);
    if (keep) rows.push(line);
  }
  return yaml.load(rows.join('\n'));
}

export function generateEntries(pool, itemDb, indexes, record, date = '2026-10-15') {
  const native = new Map(itemDb.Body.map((item) => [item.Id, item]));
  const icons = new Map(record.files.map((item) => [item.path, item]));
  const result = [];
  for (const [itemId, auditName] of pool) {
    const item = native.get(itemId);
    if (!item) throw Error(`NATIVE_ITEM_MISSING:${itemId}`);
    const equipLocations = Object.keys(item.Locations ?? {}).filter((key) => item.Locations[key]);
    if (item.Type !== 'Armor' || !equipLocations.length || equipLocations.some((key) => !costumeLocations[key]))
      throw Error(`NOT_COSTUME_EQUIPMENT:${itemId}`);
    const previous = indexes.flatMap((index) => index.entries).find((entry) => entry.itemId === itemId);
    const zhHantName = previous?.canonicalZhHant ?? previous?.zhHantName ??
      (/\p{Script=Han}/u.test(auditName) ? auditName : null);
    const fallbackName = auditName && !/^\d+$/.test(auditName) ? auditName : item.AegisName;
    const name = zhHantName || fallbackName;
    const iconPath = `gods/item-icons/${itemId}.png`;
    const icon = icons.get(iconPath);
    if (!icon) throw Error(`PRIVATE_ICON_NOT_RECORDED:${itemId}`);
    result.push({
      itemId, aegisName: item.AegisName, internalName: item.AegisName,
      zhHantName, canonicalZhHant: zhHantName, enName: zhHantName ? item.Name || item.AegisName : fallbackName,
      aliases: [...new Set([item.AegisName, item.Name, name].filter(Boolean))],
      translationStatus: previous?.translationStatus ?? (zhHantName ? 'audit-zh-hant' : 'english-fallback'),
      type: item.Type, category: 'equipment', equipment: true, costume: true,
      stackable: false, consumable: false,
      equipSlot: costumeLocations[equipLocations[0]][1], equipLocations,
      equipMask: equipLocations.reduce((mask, key) => mask | costumeLocations[key][0], 0),
      requiredLevel: item.EquipLevelMin ?? 0, equipLevelMin: item.EquipLevelMin ?? 0,
      jobs: item.Jobs ?? { All: true }, classes: item.Classes ?? { All: true },
      gender: item.Gender ?? 'Both', slots: item.Slots ?? 0,
      viewId: item.View ?? null, weight: item.Weight ?? 0,
      armorLevel: item.ArmorLevel ?? 1, refineable: String(item.Refineable ?? false),
      description: `${name}\n裝備部位：${equipLocations.join('、')}\n要求等級：${item.EquipLevelMin ?? 0}`,
      assetStatus: 'ready', verificationGrade: 'X', paperDollAssetStatus: 'missing',
      icon: { sourceType: 'private-gacha', sourcePath: iconPath,
        webPath: `/api/gacha/assets/${iconPath}`, webSha256: icon.sha256,
        bytes: icon.bytes, assetRole: 'item-icon', modified: false },
      provenance: [
        { tier: 2, sourceType: 'rathena', sourcePath: `db/re/item_db_equip.yml:Id ${itemId}`, verifiedAt: date },
        { tier: 3, sourceType: 'gacha-pool-audit', sourcePath: `docs/ro-asset-index/gacha-costume-pool.tsv:Id ${itemId}`, verifiedAt: date },
        { tier: 1, sourceType: 'private-asset-record', sourcePath: `docs/project-control/world-tree-gacha-v1-private-assets.json:${iconPath}`, verifiedAt: date },
      ],
    });
  }
  return result;
}

export function appendMissing(source, generated) {
  const existing = new Set(JSON.parse(source).entries.map((item) => item.itemId));
  const additions = generated.filter((item) => !existing.has(item.itemId));
  if (!additions.length) return source;
  const start = /"entries"\s*:\s*\[/.exec(source);
  if (!start) throw Error('INDEX_ENTRIES_MISSING');
  let end = start.index + start[0].length, depth = 1, quoted = false, escaped = false;
  for (; end < source.length; end++) {
    const char = source[end];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '[') depth++;
    else if (char === ']' && --depth === 0) break;
  }
  if (depth) throw Error('INDEX_ENTRIES_UNCLOSED');
  while (/\s/.test(source[end - 1])) end--;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  return source.slice(0, end) + (existing.size ? ',' : '') + newline +
    additions.map((entry) => `    ${JSON.stringify(entry)}`).join(',' + newline) + source.slice(end);
}

export function generate({ poolFile, itemDbFile, indexDir = path.join(root, 'docs/ro-asset-index') }) {
  const files = ['items.json', 'equipment.json'].map((name) => path.join(indexDir, name));
  const sources = files.map((file) => fs.readFileSync(file, 'utf8'));
  const indexes = sources.map((source) => JSON.parse(source));
  const pool = readPool(fs.readFileSync(poolFile, 'utf8'));
  const entries = generateEntries(pool,
    readNativeEquipment(fs.readFileSync(itemDbFile, 'utf8'), pool), indexes,
    readJson(path.join(root, 'docs/project-control/world-tree-gacha-v1-private-assets.json')));
  const counts = files.map((file, i) => {
    const output = appendMissing(sources[i], entries);
    if (output !== sources[i]) fs.writeFileSync(file, output);
    return { file: path.basename(file), added: JSON.parse(output).entries.length - indexes[i].entries.length };
  });
  return { poolCount: entries.length, counts };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length % 2 || args.some((value, i) => i % 2 === 0 && !['--pool', '--item-db', '--index-dir'].includes(value)))
    throw Error('Usage: --item-db <item_db_equip.yml> [--pool <pool.tsv>] [--index-dir <directory>]');
  const options = Object.fromEntries(Array.from({ length: args.length / 2 }, (_, i) => args.slice(i * 2, i * 2 + 2)));
  if (!options['--item-db']) throw Error('--item-db is required');
  console.log(JSON.stringify(generate({ poolFile: options['--pool'] ?? path.join(root, 'docs/ro-asset-index/gacha-costume-pool.tsv'),
    itemDbFile: options['--item-db'], indexDir: options['--index-dir'] }), null, 2));
}
