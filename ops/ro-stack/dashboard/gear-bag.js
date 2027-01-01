// G8L-211 裝備 and 道具 pages (12/24): the bag's order, foot and counts, and the comparison with what is worn. Classic script of the player page (scripts/lib/player-page-source.mjs).
// The tiles are renderInventoryList (player-items.js); the look is gear-page.css.
// 和身上的比: the item against everything worn in a place it would take. Only figures the catalog has for both.
function wornComparison(item, resolved) {
  const target = Number(item?.equipTarget ?? 0);
  if (item?.category !== 'equipment' || item.equipped || !target) return null;
  const figure = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const worn = inventoryItems.filter(other => other.category === 'equipment' && other.equipped && (Number(other.equipMask) & target) !== 0);
  if (!worn.length) return null;
  return {
    full: worn.reduce((mask, other) => mask | Number(other.equipMask), 0),
    target,
    worn: worn.map(other => {
      const theirs = window.roAssetResolver?.resolveEquipmentAsset(other), rows = [];
      for (const [label, key] of [['攻擊', 'attack'], ['防禦', 'defense'], ['卡片洞', 'slots']]) {
        const mine = figure(resolved?.[key]), have = figure(theirs?.[key]);
        if (mine !== null && have !== null && (mine || have)) rows.push({ label, mine, have });
      }
      const refine = [Number(item.refine ?? 0), Number(other.refine ?? 0)];
      if (refine[0] || refine[1]) rows.push({ label: '精煉', mine: refine[0], have: refine[1], sign: '+' });
      return { item: other, rows };
    }),
  };
}
// Returns the places of the worn items it is compared with, for the page to mark them.
function renderWornComparison(item, resolved) {
  const box = $('#itemDetailCompare');
  if (!box) return 0;
  const compared = wornComparison(item, resolved), line = (left, right, className = '') => {
    const row = document.createElement('div');
    row.className = className;
    row.append(left, Object.assign(document.createElement('b'), { textContent: right }));
    return row;
  };
  box.hidden = !compared?.worn.some(({ rows }) => rows.length);
  if (box.hidden) { box.replaceChildren(); return 0; }
  const nodes = compared.worn.flatMap(({ item: other, rows }) => {
    if (!rows.length) return [];
    const head = line(`和身上的${localizedItemDisplayName(other)}比`, '', 'is-head'), gaps = rows.filter(({ mine, have }) => mine !== have);
    head.lastChild.append(...(gaps.length ? gaps.map(({ label, mine, have }) => Object.assign(document.createElement('s'),
      { className: mine > have ? 'is-up' : '', textContent: `${mine > have ? '▲' : '▼'} ${label}${mine > have ? '多' : '少'} ${Math.abs(mine - have)}` })) : ['一樣']));
    return [head, ...rows.map(({ label, mine, have, sign = '' }) => line(label, `${sign}${mine}（身上 ${sign}${have}）`))];
  });
  if (compared.worn.some(({ rows }) => rows.some(row => row.label === '精煉') && rows.some(row => row.label === '防禦' || row.label === '攻擊')))
    nodes.push(Object.assign(document.createElement('small'), { textContent: '攻擊、防禦是裝備本身的數字，不含精煉和卡片。' }));
  box.replaceChildren(...nodes);
  // One figure, one place: a field the comparison shows is not listed above it as well. The window writes the list anew each time it opens an item.
  const shown = new Set(compared.worn.flatMap(({ rows }) => rows.map(({ label }) => label)));
  for (const row of document.querySelectorAll('#itemDetailStats > li')) if (shown.has(row.firstChild.textContent.replace('插槽', '卡片洞'))) row.remove();
  return compared.full;
}
// The item window calls this when it opens an item, and with nothing when it closes: the comparison, a frame round what is being looked at (and round what it
// is compared with, on the 裝備 page), and the tapped tile kept above the sheet.
globalThis.showWornComparison = function showWornComparison(detail, source, sheet) {
  for (const node of document.querySelectorAll('.is-compared')) node.classList.remove('is-compared');
  const bag = source?.closest?.('.gear-bag');
  for (const list of document.querySelectorAll('.gear-bag')) list.classList.toggle('is-under-sheet', Boolean(sheet) && list === bag);
  if (!detail) return;
  const compared = renderWornComparison(detail.item, detail.resolved);
  if (!sheet) return;
  (source.closest('.inventory-item') ?? source).classList.add('is-compared');
  for (const slot of document.querySelectorAll('#equipment .equip-slot')) if (Number(slot.__roItemDetail?.item?.equipMask ?? 0) & compared) slot.classList.add('is-compared');
  if (bag) source.closest('.inventory-item').scrollIntoView({ block: 'nearest' });
};
// The word on the wear button: rAthena's pc_equipitem takes off what is in the way, except that an accessory goes to a free side first.
globalThis.wearWord = function wearWord(item) {
  if (item?.equipped) return '卸下';
  const compared = wornComparison(item, null);
  if (!compared) return '穿上';
  return compared.target === 136 && (compared.full & 136) !== 136 ? '穿上' : '換上';
};
// The order both bags use: kind, then equipment by place, then as the server keeps it (整理: by name). Being worn plays no part, so a tile stays where it is
// when it is put on. Only what is shown; the server's slots stay where they are.
let bagSorted = false;
// The wallet lists its balance; Hunt Settings lists the three endless potions.
const hiddenBagItemIds = new Set([60000, 60201, 60202, 60203]);
const isVisibleBagItem = (item) => !hiddenBagItemIds.has(Number(item.itemId));
const bagKinds = ['consumable', 'equipment', 'card', 'etc'], wearPlaces = [2, 32, 256, 512, 1, 16, 4, 64, 136, 1024, 2048, 4096, 8192];
function bagRows(category) {
  const place = (item) => { const at = item.category === 'equipment' ? wearPlaces.findIndex((bits) => Number(item.equipTarget) & bits) : 0; return at < 0 ? wearPlaces.length : at; };
  return inventoryItems.filter((item) => isVisibleBagItem(item) && (category === 'all' || item.category === category))
    .map((item) => ({ item, kind: bagKinds.indexOf(item.category), place: place(item), name: bagSorted ? localizedItemDisplayName(item) : '' }))
    .sort((a, b) => a.kind - b.kind || a.place - b.place || (bagSorted ? a.name.localeCompare(b.name, 'zh-Hant-TW') || Number(b.item.refine ?? 0) - Number(a.item.refine ?? 0) : 0)).map(({ item }) => item);
}
const cardPlaces = [['Head_Top', '頭部'], ['Head_Mid', '頭部'], ['Head_Low', '頭部'], ['Right_Hand', '武器'], ['Left_Hand', '盾牌'], ['Armor', '鎧甲'], ['Garment', '披肩'], ['Shoes', '鞋子'], ['Right_Accessory', '飾品'], ['Left_Accessory', '飾品'], ['Both_Accessory', '飾品']];
let gearKind = 'equipment'; // the 裝備 page's bag; the 道具 page's own is inventoryCategory
const inventoryBaseSlots = 100; // rAthena mmo.hpp INVENTORY_BASE_SIZE; nothing on the web can expand it
// The slots taken as Native counts them (the endless potions and the wings take none, potion.hpp); the rows of the list until it has said so.
function bagCount(items, derived) {
  const max = derived?.inventoryMaxSlots > 0 ? derived.inventoryMaxSlots : inventoryBaseSlots;
  return { used: Math.min(max, Number.isSafeInteger(derived?.inventorySlots) ? derived.inventorySlots : items.length), max };
}
function renderBagCount() {
  const { used, max } = bagCount(inventoryItems, lastState?.derived), text = inventoryLoading ? '背包讀取中' : `背包 ${used}／${max}`;
  for (const foot of [$('#equipmentBagCount'), $('#inventoryTotal')]) {
    if (foot.textContent === text) continue;
    foot.textContent = text;
    foot.style.setProperty('--full', `${inventoryLoading ? 0 : used * 100 / max}%`);
  }
}
function renderGearBag() {
  renderInventoryList($('#equipmentInventoryList'), gearKind);
  renderBagCount();
  // 倉庫 / 商店 anywhere: only when the server has them on (supply.portable) and the page has the window to open.
  for (const button of document.querySelectorAll('[data-bag-service]')) button.hidden = !(lastState?.derived?.portableService === true && globalThis.openPortableService);
  if (!inventoryLoading) for (const button of document.querySelectorAll('[data-gear-kind]:not(:has(img))'))
    button.prepend(window.roAssetResolver?.createItemIconImage({ consumable: lastState?.derived?.potion ? 60202 : 501, equipment: 1108, card: 4001, etc: 909 }[button.dataset.gearKind]) ?? '');
  const visible = inventoryLoading ? [] : inventoryItems.filter(isVisibleBagItem);
  for (const button of document.querySelectorAll('[data-inventory]')) {
    const kind = button.dataset.inventory, count = kind === 'all' ? visible.length : visible.filter((item) => item.category === kind).length;
    let tag = button.querySelector('small'); if (!tag) button.append(tag = document.createElement('small'));
    tag.textContent = count || '';
  }
}
