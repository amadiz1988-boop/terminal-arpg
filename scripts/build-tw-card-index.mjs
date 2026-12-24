#!/usr/bin/env node
// G8L-211 TW monster cards in the item index: one row per card of Native tools/tw-monsters/cards.csv (id 61000 + card number), rebuilt whole on every run.
//   type/category Card/card: the bag, storage, auction and sell lists treat it as they treat an RO card;
//   equipLocations []: it fits no gear (state-delta.js, dashboard.mjs: such a card is never `mergeable`);
//   cardSet 'tw': what the few places that tell them from RO cards read; `icon` is the card picture, as in an RO card's row.
//   cardType: what the card will be (--types, the skill card table's 主動／輔助／被動): the colour of its icon and the first line of its text, in words (red and green alone do not tell). No row in the table, or no table yet: none.
// The text is in item-descriptions.json too, the first line in the icon's colour (^RRGGBB, the client's own mark; ro-ui-kit.js lightens it for the dark window).
// The small icon is the RO card's in four colours and goes the RO cards' way: item-icons.json rows (after build-ro-item-icons.mjs, which knows only the client's items) that name the PNG.
// The pictures are private and never in Git: --art is the list of the staged files (card → big 600x800, tile 240x320, named by content hash; the five icons' sha256).
// Usage: RO_RATHENA_ROOT=<Native checkout> node scripts/build-tw-card-index.mjs --art <art.json> --types <card-types.json>
import {readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), INDEX = 'docs/ro-asset-index/items.json', ICONS = 'docs/ro-asset-index/item-icons.json', TEXTS = 'docs/ro-asset-index/item-descriptions.json';
const PUBLIC = '/ro/client/items/tw-card/', HASHED = /^[\w/-]+\.[0-9a-f]{16}\.webp$/u, mark = '"cardSet":"tw"', ICON_KEY = 'tw-card-', TYPES = {active: '主動技', support: '輔助', passive: '被動'}, INK = {active: 'e46056', support: '689ade', passive: '60be84'};

// TW代幣 (Native item 60001, no source and no use yet): its name, icon and text go with the cards'; it is no card, so it has no row in items.json.
export const TW_TOKEN = Object.freeze({itemId: 60001, zhHantName: 'TW代幣', iconKind: 'token', description: '天翼之鍊的代幣。\n用途之後開放。'});

export function twCardRow({card, name}, mobNames, art, type = null) {
  const id = 61000 + Number(card.slice(1)), aegis = `TW_Card_${card}`;
  if (!/^C\d{3}$/u.test(card) || /[A-Za-z]/u.test(name)) throw Error(`TW_CARD_ROW_INVALID ${card} ${name}`);
  if (!mobNames.length || mobNames.some(mob => !/\p{Script=Han}/u.test(mob ?? ''))) throw Error(`TW_CARD_MOB_NAME_MISSING ${card}`);
  if (![art?.big, art?.tile].every(file => HASHED.test(file))) throw Error(`TW_CARD_ART_NAME_INVALID ${card}`);
  if (type !== null && !Object.hasOwn(TYPES, type)) throw Error(`TW_CARD_TYPE_INVALID ${card} ${type}`);
  const picture = {webPath: PUBLIC + art.big, sourceWidth: 600, sourceHeight: 800, verified: true, assetRole: 'card-art'};
  return {itemId: id, aegisName: aegis, internalName: aegis, zhHantName: name, canonicalZhHant: name, aliases: [aegis, name], translationStatus: 'verified-zh-hant',
    type: 'Card', category: 'card', cardSet: 'tw', ...(type ? {cardType: type} : {}), stackable: true, consumable: false, equipment: false, assetStatus: 'ready', verificationGrade: 'A',
    provenance: [{tier: 1, sourceType: 'native', sourcePath: 'tools/tw-monsters/cards.csv'}],
    description: `${type ? `${TYPES[type]}\n` : ''}天翼之鍊的怪物卡片。\n由${[...new Set(mobNames)].join('、')}掉落。\n用途之後開放。`, equipLocations: [],
    icon: picture, cardArt: picture, tileArt: PUBLIC + art.tile};
}
// A hero card (Native tools/tw-monsters/hero-cards.csv, id 61400 + skill card number): an item with its kind and its icon, no monster, and no picture made yet.
export function twHeroRow({card, name}, type) {
  const id = 61400 + Number(card.slice(1)), aegis = `TW_Card_${card}`;
  if (!/^T[0-5]\d\d$/u.test(card) || /[A-Za-z]/u.test(name)) throw Error(`TW_CARD_ROW_INVALID ${card} ${name}`);
  if (!Object.hasOwn(TYPES, type)) throw Error(`TW_CARD_TYPE_INVALID ${card} ${type}`);
  return {itemId: id, aegisName: aegis, internalName: aegis, zhHantName: name, canonicalZhHant: name, aliases: [aegis, name], translationStatus: 'verified-zh-hant',
    type: 'Card', category: 'card', cardSet: 'tw', cardType: type, stackable: true, consumable: false, equipment: false, assetStatus: 'ready', verificationGrade: 'A',
    provenance: [{tier: 1, sourceType: 'native', sourcePath: 'tools/tw-monsters/hero-cards.csv'}],
    description: `${TYPES[type]}\n天翼之鍊的主角卡片。\n用途之後開放。`, equipLocations: []};
}
export function replaceTwRows(source, rows) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n', kept = source.split(nl).filter(line => !line.includes(mark)).join(nl);
  const end = kept.search(/,?\r?\n  \],\r?\n  "researchStatus"/u);
  if (end < 0) throw Error('ITEM_INDEX_SHAPE_CHANGED');
  const tail = kept.slice(end).replace(/^,/u, '');
  return kept.slice(0, end) + rows.map(row => `,${nl}    ${JSON.stringify(row)}`).join('') + tail;
}
// item-icons.json keeps one row a line: the TW rows are taken out and put back at the end of each list.
export function replaceTwIcons(source, rows, icons) {
  const ids = new Set(rows.map(row => row.itemId)), line = value => `${JSON.stringify(value)}`;
  const own = text => { try { const row = JSON.parse(text.trim().replace(/,$/u, '')); return ids.has(row.itemId) || row[0]?.startsWith?.(ICON_KEY); } catch { return false; } };
  const kept = source.split('\n').filter(text => !own(text)).join('\n').replace(/,\n\](,\n"assets"|\})/gu, '\n]$1'), [entries, assets, rest] = kept.split(/\n\](?=,\n"assets"|\})/u);
  if (rest === undefined || !['none', 'token', ...Object.keys(TYPES)].every(type => /^[0-9a-f]{64}$/u.test(icons[type]))) throw Error('ITEM_ICONS_SHAPE_CHANGED');
  const text = `${entries},\n${rows.map(row => line({itemId: row.itemId, key: ICON_KEY + (row.iconKind ?? row.cardType ?? 'none'), name: row.zhHantName, nameSource: 'tw'})).join(',\n')}\n]${assets},\n${Object.entries(icons).map(([type, sha256]) => line([ICON_KEY + type, {png: {sha256}}])).join(',\n')}\n]${rest}`;
  return text.replace(/"namesTw":\d+/u, `"namesTw":${JSON.parse(text).entries.filter(row => row.nameSource === 'tw').length}`); // the count at its head
}
// item-descriptions.json: one item a line, ours at the end.
export function replaceTwTexts(source, rows) {
  const ids = new Set(rows.map(row => row.itemId)), end = /,?\n\]\}\s*$/u, lines = source.split('\n').filter(text => !ids.has(Number(/^\[(\d+),/u.exec(text)?.[1]))).join('\n');
  if (!end.test(lines)) throw Error('ITEM_DESCRIPTIONS_SHAPE_CHANGED');
  const text = lines.replace(end, () => `,\n${rows.map(row => JSON.stringify([row.itemId, row.description.split('\n').map((line, i) => row.cardType && !i ? `^${INK[row.cardType]}${line}^000000` : line)])).join(',\n')}${/\n\]\}\s*$/u.exec(lines)[0]}`);
  const stats = JSON.parse(text).stats, count = JSON.parse(text).entries.length; // the counts at its head
  return text.replace(/"stats":\{[^}]*\}/u, `"stats":${JSON.stringify({...stats, total: count + stats.missingDescription, withDescription: count})}`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--art'), native = process.env.RO_RATHENA_ROOT;
  if (at < 0 || !process.argv.includes('--types') || !native) throw Error('RO_RATHENA_ROOT=<Native checkout> node scripts/build-tw-card-index.mjs --art <art.json> --types <card-types.json>');
  const art = JSON.parse(readFileSync(process.argv[at + 1], 'utf8'));
  const typesAt = process.argv.indexOf('--types'), types = JSON.parse(readFileSync(process.argv[typesAt + 1], 'utf8')).types;
  const mobs = new Map(JSON.parse(readFileSync(join(root, 'docs/ro-asset-index/monsters.json'), 'utf8')).entries.map(row => [row.mobId, row.canonicalZhHant ?? row.zhHantName]));
  const lines = name => readFileSync(join(native, 'tools/tw-monsters', name), 'utf8').trim().split(/\r?\n/u).slice(1);
  const cards = lines('cards.csv').map(line => {
    const [card, name, , ids] = line.split(',');
    return twCardRow({card, name}, ids.split('、').map(id => mobs.get(Number(id))?.replace(/^TW/u, '天翼')), art.cards[card], types[card]);
  });
  const heroes = lines('hero-cards.csv').map(line => { const [card, name] = line.split(','); return twHeroRow({card, name}, types[card]); }), rows = [...cards, ...heroes];
  const file = join(root, INDEX), text = replaceTwRows(readFileSync(file, 'utf8'), rows);
  const iconFile = join(root, ICONS), icons = replaceTwIcons(readFileSync(iconFile, 'utf8'), [...rows, TW_TOKEN], art.icons);
  const textFile = join(root, TEXTS), texts = replaceTwTexts(readFileSync(textFile, 'utf8'), [...rows, TW_TOKEN]);
  JSON.parse(text); JSON.parse(icons); JSON.parse(texts); writeFileSync(file, text); writeFileSync(iconFile, icons); writeFileSync(textFile, texts);
  console.log(JSON.stringify({cards: cards.length, typed: cards.filter(row => row.cardType).length, heroes: heroes.length}));
}
