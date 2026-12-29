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
const PUBLIC = '/ro/client/items/tw-card/', HASHED = /^[\w/-]+\.[0-9a-f]{16}\.(?:webp|png)$/u, mark = '"cardSet":"tw"', ICON_KEY = 'tw-card-', BOX_MARK = '"boxSet":"tw"', BOX_KEY = 'tw-box-', TYPES = {active: '主動技', support: '輔助', passive: '被動'}, INK = {active: 'e46056', support: '689ade', passive: '60be84'};

// TW代幣 (Native item 60001, no source and no use yet): its name, icon and text go with the cards'; it is no card, so it has no row in items.json.
export const TW_TOKEN = Object.freeze({itemId: 60001, zhHantName: 'TW代幣', iconKind: 'token', description: '天翼之鍊的代幣。\n用途之後開放。'});

// G8L-211 the three endless potions (Native items 60201-60203, src/map/potion.hpp): name, icon and text only, like the token. The icons are private too: here is the sha256 of each PNG.
export const POTIONS = Object.freeze([
  {itemId: 60201, zhHantName: '勇敢藥水', iconKind: 'brave', description: '移動、施法、攻擊都快 20%，一次 30 分鐘。\n喝不完，不佔背包格，不能丟棄或販賣。\n66 級以下免費，67 級起喝了才扣 Zeny。'},
  {itemId: 60202, zhHantName: '紅色藥水', iconKind: 'red', description: '喝一口立刻回復生命，體力越高補得越多。\n喝不完，不佔背包格，不能丟棄或販賣。\n66 級以下免費，67 級起喝完一瓶才扣下一瓶的 Zeny。'},
  {itemId: 60203, zhHantName: '藍色藥水', iconKind: 'blue', description: '30 分鐘內魔力恢復變快，智力越高越快（2～3 倍）。\n喝不完，不佔背包格，不能丟棄或販賣。\n66 級以下免費，67 級起喝了才扣 Zeny。'},
]);
const POTION_ICONS = {brave: '63af4ca4cdec0209934a00f31143873f720858fd849004337ed79e8738af1ac4', red: '5ff750f27f356f430e6627193081b310f8f650fb9c8405c33fb2d0c605435a69', blue: 'c6959fb63994bfc67eb5e3bfe6b872711c87f9ce5d7458f924154360af7cb1ce'};
export const potionIcons = source => replaceTwIcons(source, POTIONS, POTION_ICONS, 'potion-');
export const potionTexts = source => replaceTwTexts(source, POTIONS);

function twArt(card, art) {
  if (![art?.big, art?.tile].every(file => HASHED.test(file))) throw Error(`TW_CARD_ART_NAME_INVALID ${card}`);
  const picture = {webPath: PUBLIC + art.big, sourceWidth: 600, sourceHeight: 800, verified: true, assetRole: 'card-art'};
  return {icon: picture, cardArt: picture, tileArt: PUBLIC + art.tile};
}
export function twCardRow({card, name}, mobNames, art, type = null) {
  const id = 61000 + Number(card.slice(1)), aegis = `TW_Card_${card}`;
  if (!/^C\d{3}$/u.test(card) || /[A-Za-z]/u.test(name)) throw Error(`TW_CARD_ROW_INVALID ${card} ${name}`);
  if (!mobNames.length || mobNames.some(mob => !/\p{Script=Han}/u.test(mob ?? ''))) throw Error(`TW_CARD_MOB_NAME_MISSING ${card}`);
  const pictures = twArt(card, art);
  if (type !== null && !Object.hasOwn(TYPES, type)) throw Error(`TW_CARD_TYPE_INVALID ${card} ${type}`);
  return {itemId: id, aegisName: aegis, internalName: aegis, zhHantName: name, canonicalZhHant: name, aliases: [aegis, name], translationStatus: 'verified-zh-hant',
    type: 'Card', category: 'card', cardSet: 'tw', ...(type ? {cardType: type} : {}), stackable: true, consumable: false, equipment: false, assetStatus: 'ready', verificationGrade: 'A',
    provenance: [{tier: 1, sourceType: 'native', sourcePath: 'tools/tw-monsters/cards.csv'}],
    description: `${type ? `${TYPES[type]}\n` : ''}天翼之鍊的怪物卡片。\n由${[...new Set(mobNames)].join('、')}掉落。\n用途之後開放。`, equipLocations: [], ...pictures};
}
// A hero card (Native tools/tw-monsters/hero-cards.csv, id 61400 + skill card number): an item with its kind, its icon and its pictures as a monster card has them, but no monster.
// Another picture for one card: its line in --art, then this script; its one row in items.json is all that changes.
export function twHeroRow({card, name}, type, art) {
  const id = 61400 + Number(card.slice(1)), aegis = `TW_Card_${card}`;
  if (!/^T[0-5]\d\d$/u.test(card) || /[A-Za-z]/u.test(name)) throw Error(`TW_CARD_ROW_INVALID ${card} ${name}`);
  if (!Object.hasOwn(TYPES, type)) throw Error(`TW_CARD_TYPE_INVALID ${card} ${type}`);
  return {itemId: id, aegisName: aegis, internalName: aegis, zhHantName: name, canonicalZhHant: name, aliases: [aegis, name], translationStatus: 'verified-zh-hant',
    type: 'Card', category: 'card', cardSet: 'tw', cardType: type, stackable: true, consumable: false, equipment: false, assetStatus: 'ready', verificationGrade: 'A',
    provenance: [{tier: 1, sourceType: 'native', sourcePath: 'tools/tw-monsters/hero-cards.csv'}],
    description: `${TYPES[type]}\n天翼之鍊的主角卡片。\n用途之後開放。`, equipLocations: [], ...twArt(card, art)};
}
// The hero boxes (Native items 60101-60114, tools/tw-monsters/gen_tw_hero_boxes.py): one a hero, in the order of hero-cards.csv; opened like 神秘紫箱 617.
// art: {"01": {icon: sha256 of the 24x24 PNG, big: the 75x100 PNG, named by content hash}, ...}, private like the cards' pictures.
export function twBoxRows(heroes, art) {
  const byHero = Map.groupBy(heroes, card => card.name.split('．')[0]);
  if (byHero.size !== 14 || [...byHero.values()].some(cards => cards.length !== 5)) throw Error('TW_BOX_HEROES_INVALID');
  return [...byHero].map(([hero, cards], i) => {
    const no = String(i + 1).padStart(2, '0'), aegis = `TW_Box_${no}`, name = `${hero}盲盒`;
    if (!HASHED.test(art?.[no]?.big)) throw Error(`TW_BOX_ART_INVALID ${no}`);
    return {itemId: 60101 + i, aegisName: aegis, internalName: aegis, zhHantName: name, canonicalZhHant: name, aliases: [aegis, name], translationStatus: 'verified-zh-hant',
      type: 'Usable', category: 'consumable', boxSet: 'tw', stackable: true, consumable: true, equipment: false, assetStatus: 'ready', verificationGrade: 'A',
      provenance: [{tier: 1, sourceType: 'native', sourcePath: 'tools/tw-monsters/hero-cards.csv'}],
      description: [`打開後隨機得到${hero}的一張卡片：`, ...cards.map(card => card.name), '五張機會相同。', '卡片可以先收集，用途之後開放。', `野外掛機時偶爾會遇到${hero}，打倒後有機會掉落。`].join('\n'),
      collectionArt: {webPath: `/ro/client/items/tw-box/${art[no].big}`, sourceWidth: 75, sourceHeight: 100, verified: true, assetRole: 'collection-art'}};
  });
}
export function replaceTwRows(source, rows, own = mark) {
  const nl = source.includes('\r\n') ? '\r\n' : '\n', kept = source.split(nl).filter(line => !line.includes(own)).join(nl);
  const end = kept.search(/,?\r?\n  \],\r?\n  "researchStatus"/u);
  if (end < 0) throw Error('ITEM_INDEX_SHAPE_CHANGED');
  const tail = kept.slice(end).replace(/^,/u, '');
  return kept.slice(0, end) + rows.map(row => `,${nl}    ${JSON.stringify(row)}`).join('') + tail;
}
// item-icons.json keeps one row a line: the TW rows are taken out and put back at the end of each list.
export function replaceTwIcons(source, rows, icons, prefix = ICON_KEY) {
  const ids = new Set(rows.map(row => row.itemId)), line = value => `${JSON.stringify(value)}`, kind = row => row.boxSet ? row.aegisName.slice(-2) : row.iconKind ?? row.cardType ?? 'none';
  const own = text => { try { const row = JSON.parse(text.trim().replace(/,$/u, '')); return ids.has(row.itemId) || row[0]?.startsWith?.(prefix); } catch { return false; } };
  const kept = source.split('\n').filter(text => !own(text)).join('\n').replace(/,\n\](,\n"assets"|\})/gu, '\n]$1'), [entries, assets, rest] = kept.split(/\n\](?=,\n"assets"|\})/u);
  if (rest === undefined || ![...rows.map(kind), ...Object.keys(icons)].every(type => /^[0-9a-f]{64}$/u.test(icons[type]))) throw Error('ITEM_ICONS_SHAPE_CHANGED');
  const text = `${entries},\n${rows.map(row => line({itemId: row.itemId, key: prefix + kind(row), name: row.zhHantName, nameSource: 'tw'})).join(',\n')}\n]${assets},\n${Object.entries(icons).map(([type, sha256]) => line([prefix + type, {png: {sha256}}])).join(',\n')}\n]${rest}`;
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
  const heroes = lines('hero-cards.csv').map(line => { const [card, name] = line.split(','); return {card, name}; }), rows = [...cards, ...heroes.map(hero => twHeroRow(hero, types[hero.card], art.cards[hero.card]))], boxes = twBoxRows(heroes, art.boxes);
  const file = join(root, INDEX), text = replaceTwRows(replaceTwRows(readFileSync(file, 'utf8'), boxes, BOX_MARK), rows);
  const iconFile = join(root, ICONS), boxIcons = Object.fromEntries(Object.entries(art.boxes).map(([no, {icon}]) => [no, icon]));
  const icons = replaceTwIcons(replaceTwIcons(potionIcons(readFileSync(iconFile, 'utf8')), boxes, boxIcons, BOX_KEY), [...rows, TW_TOKEN], art.icons);
  const textFile = join(root, TEXTS), texts = replaceTwTexts(replaceTwTexts(potionTexts(readFileSync(textFile, 'utf8')), boxes), [...rows, TW_TOKEN]);
  JSON.parse(text); JSON.parse(icons); JSON.parse(texts); writeFileSync(file, text); writeFileSync(iconFile, icons); writeFileSync(textFile, texts);
  console.log(JSON.stringify({cards: cards.length, typed: cards.filter(row => row.cardType).length, heroes: heroes.length, boxes: boxes.length}));
}
