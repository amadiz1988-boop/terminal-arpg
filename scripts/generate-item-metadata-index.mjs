// Offline catalog compiler. Names/classification are NOT gated on extracted icons.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import { runLuaTables, numericEntries, isLuaTable } from './lib/ro-lua51.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const han = name => typeof name === 'string' && /\p{Script=Han}/u.test(name) && !/[a-z]/i.test(name) && !name.includes('�');
const fields = new Set(['AegisName', 'Name', 'Type', 'SubType', 'Locations', 'Slots', 'View', 'EquipLevelMin']);
// Native script_constants.hpp EQP aliases; composite slots are not separate bits.
const locations = { Both_Hand: 34, Both_Accessory: 136, Head_Low: 1, Right_Hand: 2, Garment: 4, Right_Accessory: 8, Armor: 16,
  Left_Hand: 32, Shoes: 64, Left_Accessory: 128, Head_Top: 256, Head_Mid: 512,
  Costume_Head_Top: 1024, Costume_Head_Mid: 2048, Costume_Head_Low: 4096, Costume_Garment: 8192,
  Ammo: 32768, Shadow_Armor: 65536, Shadow_Weapon: 131072, Shadow_Shield: 262144,
  Shadow_Shoes: 524288, Shadow_Right_Accessory: 1048576, Shadow_Left_Accessory: 2097152 };

export function readNativeItems(text) {
  // Select structured YAML metadata, not Script/Trade (the upstream snapshot has
  // duplicate unrelated Trade keys). Never infer an id from nearby constants.
  const rows = ['Body:'];
  let keep = false, started = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^  - Id: \d+\s*(?:#.*)?$/.test(line)) { rows.push(line); started = true; keep = false; continue; }
    if (!started) continue;
    const field = /^    (\w+):/.exec(line);
    if (field) keep = fields.has(field[1]);
    if (keep && !/^\S/.test(line)) rows.push(line);
  }
  return yaml.load(rows.join('\n')).Body ?? [];
}

export function readClientItems(bytes, encoding) {
  const globals = runLuaTables([bytes], new Map(), { allowFunctionDeclarations: true });
  const table = globals.get('tbl');
  if (!table) return new Map(); // iteminfo_f only declares the client's functions.
  const decoder = new TextDecoder(encoding, { fatal: true });
  const decode = raw => typeof raw === 'string' ? decoder.decode(Buffer.from(raw, 'latin1')) : null;
  return new Map(numericEntries(table).map(([id, row]) => {
    if (!isLuaTable(row)) throw Error(`CLIENT_ITEM_NOT_TABLE:${id}`);
    return [id, { name: decode(row.get('identifiedDisplayName'))?.trim(),
      // GRF resource names are CP949 in the legacy table, UTF-8 in the new one.
      resource: typeof row.get('identifiedResourceName') === 'string'
        ? new TextDecoder(encoding === 'big5' ? 'euc-kr' : encoding).decode(Buffer.from(row.get('identifiedResourceName'), 'latin1')) : null }];
  }));
}

export function compileItemMetadata({ nativeRoot, clientSystem, twroFile, indexDir = path.join(root, 'docs/ro-asset-index') }) {
  const sources = [], native = new Map(), client = new Map();
  const input = (filename, sourcePath) => {
    const bytes = fs.readFileSync(filename); sources.push({ path: sourcePath, sha256: sha256(bytes) }); return bytes;
  };
  for (const file of ['re/item_db_usable.yml', 're/item_db_equip.yml', 're/item_db_etc.yml', 'import/item_db.yml']) {
    for (const item of readNativeItems(input(path.join(nativeRoot, 'db', file), 'db/' + file).toString('utf8'))) {
      const previous = native.get(item.Id) ?? {};
      native.set(item.Id, { ...previous, ...item, Locations: { ...previous.Locations, ...item.Locations } });
    }
  }
  // Like roBrowser, enumerate tbl fields, not bytecode constant adjacency. The
  // newer table overlays the legacy one by item id; function-only _f is verified
  // but never executed. There is no dynamic Lua code execution in this compiler.
  for (const [file, encoding] of [['iteminfo.lub', 'big5'], ['iteminfo_f.lub', 'big5'], ['iteminfo_new.lub', 'utf-8']]) {
    const bytes = input(path.join(clientSystem, file), 'System/' + file);
    for (const [id, row] of readClientItems(bytes, encoding)) client.set(id, { ...row, source: file });
  }
  const twro = new Map();
  for (const line of input(twroFile, 'tables/twRO/items.txt').toString('utf8').split(/\r?\n/)) {
    const match = /^(\d+)#(.*?)#\s*$/.exec(line);
    if (match && han(match[2])) twro.set(Number(match[1]), match[2].trim());
  }
  const indexes = ['items', 'equipment'].map(kind => JSON.parse(input(path.join(indexDir, kind + '.json'), `docs/ro-asset-index/${kind}.json`).toString('utf8')));
  const previous = new Map(indexes.flatMap(index => index.entries).map(item => [item.itemId, item]));
  const icons = new Map();
  for (const item of previous.values()) {
    const icon = item.icon;
    // Reuse only exact identifiedResourceName matches to a recorded original
    // item-icon. No Aegis-name guess, collection art or generic equipment icon.
    const resource = icon?.resourceName ?? icon?.sourcePath?.split(/[\\/]/).at(-1);
    if (icon?.webPath && icon.assetRole === 'item-icon' && resource) icons.set(resource.replace(/\.bmp$/i, ''), icon);
  }
  const privateIcons = new Map();
  const iconSourcesFile = path.join(indexDir, 'item-icon-sources.json');
  if (fs.existsSync(iconSourcesFile)) {
    const provenance = JSON.parse(input(iconSourcesFile, 'docs/ro-asset-index/item-icon-sources.json').toString('utf8'));
    const recordFile = path.join(indexDir, '../project-control/world-tree-gacha-v1-private-assets.json');
    const pins = new Map(JSON.parse(input(recordFile, 'docs/project-control/world-tree-gacha-v1-private-assets.json').toString('utf8')).files.map(row => [row.path, row]));
    for (const row of provenance.files) {
      const pin = pins.get(row.path);
      if (!/^gods\/item-icons\/\d+(?:-client-[0-9a-f]{16})?\.png$/.test(row.path) || pin?.sha256 !== row.sha256 || pin?.bytes !== row.bytes || client.get(row.itemId)?.resource !== row.resourceName)
        throw Error(`PRIVATE_ITEM_ICON_PROVENANCE_DRIFT:${row.itemId}`);
      privateIcons.set(row.itemId, { webPath: '/api/gacha/assets/' + row.path,
        assetRole: 'item-icon', resourceName: row.resourceName, sourcePath: row.sourcePath,
        sourceSha256: row.sourceSha256, sha256: row.sha256, bytes: row.bytes, width: row.width, height: row.height });
    }
  }
  const entries = [], missingNames = [], missingIcons = [], rejectedClientNames = [];
  for (const [itemId, item] of [...native].sort(([a], [b]) => a - b)) {
    const official = client.get(itemId), old = previous.get(itemId);
    const name = han(official?.name) ? official.name : twro.get(itemId) ??
      (han(item.Name) ? item.Name : han(old?.canonicalZhHant ?? old?.zhHantName) ? old.canonicalZhHant ?? old.zhHantName : null);
    const type = String(item.Type ?? 'Etc').toLowerCase();
    const category = ['weapon', 'armor', 'ammo', 'shadowgear', 'petarmor'].includes(type) ? 'equipment' :
      ['healing', 'usable', 'delayconsume', 'cash'].includes(type) ? 'consumable' : type === 'card' ? 'card' : 'etc';
    const equipLocations = Object.keys(item.Locations ?? {}).filter(key => item.Locations[key]);
    const icon = privateIcons.get(itemId) ?? (official?.resource ? icons.get(official.resource) : null);
    if (official?.name && !han(official.name)) rejectedClientNames.push(itemId);
    if (!name) missingNames.push(itemId);
    if (!icon && old?.icon?.assetRole !== 'item-icon') missingIcons.push(itemId);
    entries.push({ itemId, aegisName: item.AegisName, canonicalZhHant: name,
      translationStatus: name ? 'verified-zh-hant' : 'missing',
      nameSource: han(official?.name) ? `System/${official.source}` : twro.has(itemId) ? 'tables/twRO/items.txt' : name ? 'native-or-existing-zh-hant' : null,
      type: item.Type ?? 'Etc', category, equipment: category === 'equipment', slots: item.Slots ?? 0,
      equipLocations, ...(category === 'equipment' ? { equipMask: equipLocations.reduce((mask, key) => mask | (locations[key] ?? 0), 0) } : {}),
      ...(item.SubType ? { weaponType: item.SubType } : {}), ...(item.View != null ? { viewId: item.View } : {}),
      identifiedResourceName: official?.resource ?? null, ...(icon ? { icon, assetStatus: 'ready' } : {}) });
  }
  return { schemaVersion: 1, kind: 'item-metadata', sources, entries, diagnostics: { missingNames, missingIcons, rejectedClientNames } };
}

export function generateItemMetadata(options, { write = false } = {}) {
  const output = compileItemMetadata(options);
  const filename = path.join(options.indexDir ?? path.join(root, 'docs/ro-asset-index'), 'item-metadata.json');
  const text = JSON.stringify({ ...output, entries: undefined, diagnostics: undefined }, null, 2).replace(/\n}$/, ',\n  "entries": [\n') +
    output.entries.map(entry => '    ' + JSON.stringify(entry)).join(',\n') + '\n  ],\n  "diagnostics": ' + JSON.stringify(output.diagnostics) + '\n}\n';
  if (write) fs.writeFileSync(filename, text);
  else if (!fs.existsSync(filename) || fs.readFileSync(filename, 'utf8') !== text) throw Error('ITEM_METADATA_STALE: run with --write');
  return { entries: output.entries.length, missingNames: output.diagnostics.missingNames.length, missingIcons: output.diagnostics.missingIcons.length, sources: output.sources };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), options = {};
  let write = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--write') write = true;
    else if (args[i] === '--check') continue;
    else if (['--native-root', '--client-system', '--twro-file', '--index-dir'].includes(args[i]) && args[i + 1]) options[args[i++]] = args[i];
    else throw Error('Usage: --native-root <snapshot> --client-system <System> --twro-file <items.txt> [--index-dir <dir>] [--write|--check]');
  }
  if (!options['--native-root'] || !options['--client-system'] || !options['--twro-file']) throw Error('Native snapshot, client System and twRO table are required');
  console.log(JSON.stringify(generateItemMetadata({ nativeRoot: options['--native-root'], clientSystem: options['--client-system'], twroFile: options['--twro-file'], indexDir: options['--index-dir'] }, { write }), null, 2));
}
