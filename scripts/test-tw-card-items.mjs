// G8L-211 TW monster cards as items: the index, the icon in four colours, the words on the card, where they drop. The screens are test-tw-card-items-browser.mjs.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {test} from 'node:test';
import {auctionCatalog} from '../ops/ro-stack/auction-service.mjs';
import {combatEventLine} from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import {getItemDescriptions, getItemNames, resolveItemAsset, resolveItemIcon} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {replaceTwIcons, replaceTwRows, replaceTwTexts, TW_TOKEN, twBoxRows, twCardRow, twHeroRow} from './build-tw-card-index.mjs';
import {buildCommandView} from '../ops/ro-stack/command-result-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const {StateDelta} = loadDashboardCore({files: ['state-delta'], autoRequires: false});
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), docs = 'docs/ro-asset-index/';
const files = {items: read(`${docs}items.json`), icons: read(`${docs}item-icons.json`), texts: read(`${docs}item-descriptions.json`)};
const all = JSON.parse(files.items).entries.filter(row => row.itemId > 61000 && row.itemId < 62000), cards = all.filter(row => row.itemId < 61400), heroes = all.filter(row => row.itemId > 61400), isTw = id => id > 61000 && id < 62000;

test('391 cards, each with its name, its pictures, its text and an icon', () => {
  assert.equal(cards.length, 391); assert.equal(new Set(cards.map(row => row.zhHantName)).size, 391, 'no two cards share a name');
  assert.ok(!cards.some(row => row.itemId === 61025), '寶物箱子 is a chest, it has no card'); // C025: the user's list leaves it out
  for (const {itemId} of cards) {
    const card = resolveItemAsset(itemId), number = `C${String(itemId - 61000).padStart(3, '0')}`;
    assert.match(card.name, /^[^A-Za-z]*\p{Script=Han}[^A-Za-z]*$/u, `${itemId}: Chinese only`); assert.equal(getItemNames([itemId]).names[itemId], card.name, 'the bag, the log and the bell say the same name');
    assert.deepEqual([card.type, card.stackable, card.equipLocations], ['Card', true, []]); assert.deepEqual([card.cardArt.sourceWidth, card.cardArt.sourceHeight], [600, 800]);
    for (const [file, folder] of [[card.cardArt.webPath, ''], [card.tileArt, 'tile/']]) assert.match(file, new RegExp(`^/ro/client/items/tw-card/${folder}${number}\\.[0-9a-f]{16}\\.webp$`, 'u'));
    assert.match(resolveItemIcon(itemId), /^\/ro\/client\/rbl\/item\/[0-9a-f]{64}\.png$/u, 'the RO cards\' way'); assert.notEqual(resolveItemIcon(itemId), resolveItemIcon(4001), 'not the RO card\'s icon');
    const text = getItemDescriptions([itemId]).descriptions[itemId].join('\n').replace(/\^[0-9a-f]{6}/gu, ''); assert.equal(text, card.description); assert.match(text, /天翼之鍊的怪物卡片。\n由.+掉落。\n用途之後開放。$/u);
  }
  assert.equal(execFileSync('git', ['ls-files', 'public/ro/client/items/tw-card'], {encoding: 'utf8'}), '', 'the pictures are private: none in this public repository');
});

// 主動＝紅、輔助＝藍銀、被動＝綠, said in words as well (user, 12/25: 「小圖示要看得出是主動、輔助還是被動」).
test('主動技／輔助／被動: the icon and the first line of the text', () => {
  const art = {big: 'C001.0123456789abcdef.webp', tile: 'tile/C001.0123456789abcdef.webp'}, sha = Object.fromEntries(['active', 'support', 'passive', 'none', 'token'].map((type, i) => [type, String(i + 1).repeat(64)]));
  const rows = ['active', 'support', 'passive', null].map((type, i) => twCardRow({card: `C00${i + 1}`, name: '測試卡片'}, ['測試怪'], art, type));
  assert.deepEqual(rows.map(row => row.description.split('\n')[0]), ['主動技', '輔助', '被動', '天翼之鍊的怪物卡片。']);
  const icons = JSON.parse(replaceTwIcons(files.icons, rows, sha)), byKey = new Map(icons.assets), iconOf = id => byKey.get(icons.entries.find(row => row.itemId === id).key).png.sha256;
  assert.deepEqual(rows.map(row => iconOf(row.itemId)), Object.values(sha).slice(0, 4), 'four colours'); assert.equal(icons.assets.length, JSON.parse(files.icons).assets.length, 'the old ones are gone');
  const lines = JSON.parse(replaceTwTexts(files.texts, rows)).entries.filter(([id]) => isTw(id)), first = lines.filter(([id]) => id < 61005).map(([, text]) => text[0]);
  assert.match(first[0], /^\^[0-9a-f]{6}主動技\^000000$/u); assert.equal(new Set(first.slice(0, 3).map(text => text.slice(1, 7))).size, 3, 'each in its own colour'); assert.equal(first[3], '天翼之鍊的怪物卡片。');
  assert.throws(() => twCardRow({card: 'C001', name: '測試卡片'}, ['測試怪'], art, '主動'), /TYPE_INVALID/u); assert.throws(() => twCardRow({card: 'C001', name: 'Test 卡片'}, ['測試怪'], art), /ROW_INVALID/u);
  // Built again from the same rows nothing moves, and nothing but these rows is ever touched.
  for (const [build, text] of [[(t, r) => replaceTwRows(t, r), files.items], [(t, r) => replaceTwTexts(t, r), files.texts]]) { assert.equal(build(text, text === files.texts ? [...all, TW_TOKEN] : all), text); assert.notEqual(build(text, rows), text); }
  const kept = replaceTwIcons(files.icons, rows, sha).split('\n').filter(line => !/tw-card-|^\]/u.test(line)).map(line => line.replace(/,$/u, '')); assert.deepEqual(kept, files.icons.split('\n').filter(line => !/tw-card-|^\]/u.test(line)).map(line => line.replace(/,$/u, '')));
});

// The advisor signed both lots (12/25): 155 主動, 121 輔助 (協戰 with them), 185 被動: 391 on monster cards, 70 on hero cards.
test('the signed table: every monster card has a kind; 70 hero cards exist and nothing drops them', () => {
  const count = rows => Object.fromEntries(['active', 'support', 'passive', undefined].map(type => [type ?? 'none', rows.filter(row => row.cardType === type).length]));
  assert.deepEqual(count(cards), {active: 141, support: 93, passive: 157, none: 0}); assert.deepEqual(count(heroes), {active: 14, support: 28, passive: 28, none: 0}); assert.deepEqual(count(all), {active: 155, support: 121, passive: 185, none: 0});
  const dropped = new Set(JSON.parse(read('public/ro/data/rainbow-item-drops.json')).items.map(item => item.id));
  for (const row of heroes) {
    const id = row.itemId; assert.ok(!dropped.has(id), `${row.zhHantName}: no source yet`); const number = `T${String(id - 61400).padStart(3, '0')}`;
    assert.match(row.cardArt.webPath, new RegExp(`^/ro/client/items/tw-card/${number}\\.[0-9a-f]{16}\\.webp$`, 'u')); assert.match(row.tileArt, new RegExp(`^/ro/client/items/tw-card/tile/${number}\\.[0-9a-f]{16}\\.webp$`, 'u')); assert.deepEqual([row.cardArt.sourceWidth, row.cardArt.sourceHeight], [600, 800]);
    assert.equal(auctionCatalog([resolveItemAsset(id)])[id].art, row.tileArt, '拍賣 shows it too'); assert.match(resolveItemIcon(id), /^\/ro\/client\/rbl\/item\/[0-9a-f]{64}\.png$/u);
    assert.equal(getItemNames([id]).names[id], row.zhHantName); assert.equal(getItemDescriptions([id]).descriptions[id].join('\n').replace(/\^[0-9a-f]{6}/gu, ''), `${{active: '主動技', support: '輔助', passive: '被動'}[row.cardType]}\n天翼之鍊的主角卡片。\n用途之後開放。`);
  }
  assert.equal(heroes.find(row => row.itemId === 61401).zhHantName, '路西安．圓月斬卡片'); assert.equal(new Set(heroes.flatMap(row => [row.cardArt.webPath, row.tileArt])).size, 140);
  assert.throws(() => twHeroRow({card: 'T001', name: '測試卡片'}, undefined), /TYPE_INVALID/u); assert.throws(() => twHeroRow({card: 'T001', name: '測試卡片'}, 'active', undefined), /ART_NAME_INVALID/u, 'no picture');
});

test('TW代幣: its own icon, name and text; no card, no way to get one', () => {
  const id = TW_TOKEN.itemId; assert.equal(id, 60001); assert.equal(getItemNames([id]).names[id], 'TW代幣'); assert.deepEqual(getItemDescriptions([id]).descriptions[id], ['天翼之鍊的代幣。', '用途之後開放。']);
  assert.match(resolveItemIcon(id), /^\/ro\/client\/rbl\/item\/[0-9a-f]{64}\.png$/u); assert.notEqual(resolveItemIcon(id), resolveItemIcon(61001));
  assert.ok(!JSON.parse(read('public/ro/data/rainbow-item-drops.json')).items.some(item => item.id === id), 'no monster drops it');
});

// 14 boxes, one a hero (user, 12/25): opened, each gives one of that hero's five cards. The odds and the opening are Native's (test-tw-hero-boxes.py).
test('盲盒: 14 boxes, usable, each says whose five cards are in it; every hero card is in one', () => {
  const boxes = JSON.parse(files.items).entries.filter(row => row.boxSet === 'tw'), named = [];
  assert.deepEqual(boxes.map(row => row.itemId), Array.from({length: 14}, (_, i) => 60101 + i)); assert.deepEqual([boxes[0].zhHantName, boxes[13].zhHantName], ['路西安盲盒', '貝雅盲盒']);
  const catalog = auctionCatalog(boxes.map(row => resolveItemAsset(row.itemId)));
  for (const {itemId, zhHantName} of boxes) {
    const hero = zhHantName.slice(0, -2), [first, ...cards] = getItemDescriptions([itemId]).descriptions[itemId], from = cards.pop(), notes = cards.splice(-2); named.push(...cards);
    assert.deepEqual(notes, ['五張機會相同。', '卡片可以先收集，用途之後開放。'], 'user, 12/26: the odds, and that the cards have no use yet');
    assert.equal(from, `野外掛機時偶爾會遇到${hero}，打倒後有機會掉落。`, 'where it comes from: the hero is on no map');
    assert.equal(getItemNames([itemId]).names[itemId], zhHantName); assert.equal(first, `打開後隨機得到${hero}的一張卡片：`); assert.equal(cards.length, 5); assert.ok(cards.every(name => name.startsWith(`${hero}．`)), zhHantName);
    const slot = StateDelta.nativeSlot({i: 1, id: itemId, n: 3}, 1, resolveItemAsset(itemId)); assert.deepEqual([slot.category, slot.usable, slot.equippable, slot.mergeable], ['consumable', true, false, false], '道具頁 shows 使用道具');
    assert.deepEqual([catalog[itemId].kind, catalog[itemId].sub, catalog[itemId].stack], ['box', 'random', true], '拍賣: 隨機箱, for sale and for buying orders');
    assert.match(resolveItemIcon(itemId), /^\/ro\/client\/rbl\/item\/[0-9a-f]{64}\.png$/u); assert.match(resolveItemAsset(itemId).collectionArt.webPath, new RegExp(`^/ro/client/items/tw-box/${String(itemId).slice(-2)}\\.[0-9a-f]{16}\\.png$`, 'u'));
  }
  assert.equal(new Set([617, ...boxes.map(row => row.itemId)].map(id => resolveItemIcon(id))).size, 15, 'each its own icon'); assert.equal(execFileSync('git', ['ls-files', 'public/ro/client/items/tw-box'], {encoding: 'utf8'}), '', 'private pictures');
  assert.deepEqual(named.toSorted(), heroes.map(row => row.zhHantName).toSorted(), 'the 70 hero cards, each once');
  assert.throws(() => twBoxRows([{card: 'T001', name: '路西安．圓月斬卡片'}]), /TW_BOX_HEROES_INVALID/u);
  // A box with its own picture changes that box's icon and nothing else.
  const own = Object.fromEntries(boxes.map((row, i) => [String(i + 1).padStart(2, '0'), String(i % 10).repeat(64)])), icons = JSON.parse(replaceTwIcons(files.icons, boxes, own, 'tw-box-')), was = JSON.parse(files.icons);
  assert.equal(new Map(icons.assets).get('tw-box-03').png.sha256, '2'.repeat(64)); assert.deepEqual([icons.entries.length, icons.assets.length], [was.entries.length, was.assets.length]);
  // What came out of the box reaches the page on the command's own result.
  const row = {commandId: '00000000-0000-4000-8000-000000000001', charId: 7, action: 'use_item', status: 'CONFIRMED', reasonCode: null};
  assert.deepEqual(buildCommandView(row, '{"got":[[61401,1]]}').receipt, {got: [[61401, 1]]});
});

test('a card that goes into no gear, no mixing pot and no coin machine; 拍賣 has a page for it', () => {
  const slot = id => StateDelta.nativeSlot({i: 1, id, n: 1}, 1, resolveItemAsset(id)); // as the server and the page build a pushed bag row
  assert.deepEqual([slot(61001).category, slot(61001).mergeable, slot(4001).mergeable], ['card', false, true]);
  assert.doesNotMatch(read('ops/ro-stack/dashboard/card-synthesis-pools.json'), /\b61\d{3}\b/u);
  const {61001: tw, 4001: ro} = auctionCatalog([resolveItemAsset(61001), resolveItemAsset(4001)]);
  assert.deepEqual([tw.kind, tw.sub, tw.art, tw.icon], ['card', 'tw', resolveItemAsset(61001).tileArt, resolveItemIcon(61001)]); assert.deepEqual([ro.sub, ro.art], ['armor', undefined]);
  assert.equal(combatEventLine({eventType: 'LOOT_ACQUIRED', facts: {itemId: 61001, amount: 1}}, {itemName: id => getItemNames([id]).names[id]}), '拾取 葉子精卡片 (61001) × 1');
});

test('地圖情報 and 彩虹橋: the monster of the card, 5 %', () => {
  const dir = 'public/ro/data/map-info/', seen = new Set(); let rows = 0;
  for (const name of fs.readdirSync(new URL(`../${dir}`, import.meta.url))) for (const mob of JSON.parse(read(dir + name)).monsters ?? []) for (const drop of mob.drops ?? []) if (isTw(drop.itemId)) {
    rows++; seen.add(drop.itemId); assert.equal(drop.ratePerTenThousand, 500, `${name} ${mob.name}`); assert.ok(resolveItemAsset(drop.itemId).description.includes(mob.name.replace(/^TW/u, '天翼')), `${mob.name} drops ${drop.name}`);
  }
  assert.ok(rows > 1000); const found = JSON.parse(read('public/ro/data/rainbow-item-drops.json')).items.filter(item => isTw(item.id));
  assert.ok(found.length >= 375); for (const item of found) { assert.ok(item.card && item.drops.every(drop => drop[2] === 500), item.zh); assert.equal(item.zh, resolveItemAsset(item.id).name); }
});
