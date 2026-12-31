import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {CARD, ARMOR, KNIFE, POTION, createCardInsertFixture} from './lib/card-insert-fixture.mjs';

let browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

async function cardRequest(fixture) {
  await fixture.doubleClick(CARD);
  const selected = await fixture.snapshot();
  assert.equal(selected.dialogHidden, false, 'card double-click opens the merge dialog');
  assert.deepEqual(selected.candidates, ['棉襯衫空洞 1／1']);
  assert.equal(selected.requests.length, 0, 'selecting a card must not POST yet');
  await fixture.select();
  assert.equal((await fixture.snapshot()).requests.length, 0, 'choosing a piece must not POST: 插入 does');
  await fixture.choose();
  const sent = await fixture.snapshot();
  assert.deepEqual(sent.errors, [], 'real event handler must not throw');
  assert.equal(sent.requests.length, 1,
    `choosing a compatible armor must POST exactly once; player notice: ${sent.notice}`);
  return sent.requests[0];
}

test('card dialog → target emits exactly one card POST with source/target identities and source generation', async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    assert.equal(request.path, '/api/item-action');
    assert.equal(request.method, 'POST');
    assert.equal(request.command, true);
    const {commandId, ...body} = request.body;
    assert.equal(typeof commandId, 'string');
    assert.ok(commandId.length > 0);
    assert.deepEqual(body, {action: 'card', itemId: 4001, binId: 101, itemKey: 'card-4001', inventoryIndex: 3,
      inventoryGeneration: 17, targetItemId: 2302, targetBinId: 202, targetItemKey: 'armor-2302', targetInventoryIndex: 8,
      targetRefine: 0, targetCardIds: [0, 0, 0, 0], targetInventoryGeneration: 17, characterId: 7, expectedRevision: 23});
  } finally { await fixture.close(); }
});

test('a newly bought slotted weapon remains selectable while only cards are visible', async () => {
  const weapon = {...KNIFE, slots: undefined, slotCount: 3, equipLocations: ['Right_Hand']};
  const card = {...CARD, equipLocations: ['Right_Hand']};
  const fixture = await createCardInsertFixture(browser, {inventory: [card, weapon]});
  try {
    await fixture.page.locator('#inventory [data-category="equipment"]').evaluate(node => node.remove());
    await fixture.doubleClick(card);
    assert.deepEqual((await fixture.snapshot()).candidates, ['笨拙短劍空洞 3／3']);
    await fixture.choose();
    const {requests, errors} = await fixture.snapshot();
    assert.deepEqual(errors, []);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.targetItemId, weapon.itemId);
    assert.equal(requests[0].body.targetInventoryIndex, weapon.inventoryIndex);
  } finally { await fixture.close(); }
});

for (const hand of ['Right_Hand', 'Left_Hand']) test(`1704 Both_Hand with ${hand} card`, async () => {
  const weapon = {...KNIFE, itemId: 1704, itemKey: 'bow-1704', name: '弓', slotCount: 2, equipLocations: ['Both_Hand']};
  const card = {...CARD, equipLocations: [hand]};
  const fixture = await createCardInsertFixture(browser, {inventory: [card, weapon]});
  try {
    await fixture.doubleClick(card);
    const state = await fixture.snapshot();
    assert.deepEqual(state.errors, []);
    assert.deepEqual(state.candidates, hand === 'Right_Hand' ? ['弓空洞 2／2'] : []);
    assert.equal(state.requests.length, 0);
    if (hand === 'Right_Hand') {
      await fixture.choose();
      assert.equal((await fixture.snapshot()).requests[0].body.targetItemId, 1704);
    }
  } finally { await fixture.close(); }
});

// Native pc_insert_card contract supplied by the task (pc.cpp:5634–5695):
// Armor cards need matching Armor locations, a free slot, and an unequipped target.
// The expectations are independent examples, not a second implementation of compatibleCardTargets.
for (const {label, target, help, worn = []} of [
  {label: 'incompatible location', target: KNIFE, help: '部位不對：這張卡只能插鎧甲，你沒有這種裝備。'},
  {label: 'full card slot', target: {...ARMOR, cardIds: [4001, 0, 0, 0]}, help: '鎧甲都沒有空洞（沒有洞，或已經插滿）。'},
  {label: 'zero card slots', target: {...ARMOR, slots: 0}, help: '鎧甲都沒有空洞（沒有洞，或已經插滿）。'},
  {label: 'signed gear', target: {...ARMOR, slots: 4, cardIds: [255, 0, 5, 1]}, help: '鎧甲都沒有空洞（沒有洞，或已經插滿）。'},
  {label: 'equipped target', target: {...ARMOR, equipped: true}, help: '有空洞的鎧甲都穿在身上，先卸下再插。', worn: ['棉襯衫空洞 1／1穿著中，先卸下']},
]) {
  test(`card dialog excludes ${label} rather than offering an invalid target`, async () => {
    const fixture = await createCardInsertFixture(browser, {inventory: [CARD, target]});
    try {
      await fixture.doubleClick(CARD);
      const result = await fixture.snapshot();
      assert.deepEqual(result.errors, []);
      assert.equal(result.dialogHidden, false);
      assert.deepEqual(result.candidates, [], `${label} must not be a card candidate`);
      assert.equal(result.help, help, 'the reason is said');
      assert.deepEqual(result.worn, worn);
      assert.equal(await fixture.page.locator('#cardMergeInsert').evaluate(node => node.classList.contains('hidden')), true, 'nothing to insert into: no 插入');
      assert.equal(result.requests.length, 0);
    } finally { await fixture.close(); }
  });
}

// The picker: rows tell pieces apart, the choice is visible, only 插入 sends; what is worn stands last and cannot be chosen.
const ROWS = [CARD,
  {...ARMOR, itemKey: 'worn', inventoryIndex: 1, equipped: true, equipMask: 16},
  ...[4, 5, 6].map(i => ({...ARMOR, itemKey: `same-${i}`, binId: 400 + i, inventoryIndex: i, slots: 3})),
  {...ARMOR, itemKey: 'refined', binId: 407, inventoryIndex: 7, slots: 3, refine: 7},
  {...ARMOR, itemKey: 'filled', binId: 408, inventoryIndex: 10, slots: 3, cardIds: [4001, 4001, 0, 4700]}];
async function rowsCheck(fixture) {
  await fixture.doubleClick(CARD);
  const open = await fixture.snapshot();
  assert.deepEqual(open.candidates, ['棉襯衫 × 3空洞 3／3', '+7 棉襯衫空洞 3／3', '棉襯衫空洞 1／3已插：波利卡片 × 2']);
  assert.deepEqual(open.worn, ['棉襯衫空洞 1／1穿著中，先卸下']);
  assert.equal(await fixture.page.locator('.card-merge-candidate').last().isDisabled(), true, 'worn stands last');
  assert.equal(open.canInsert, false, 'nothing chosen yet');
  await fixture.select(0);
  await fixture.select(1);
  const pressed = () => fixture.page.locator('.card-merge-candidate').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed')));
  assert.deepEqual(await pressed(), ['false', 'true', 'false', null], 'one choice, the last one');
  assert.equal((await fixture.snapshot()).requests.length, 0, 'choosing sends nothing');
  assert.deepEqual([await fixture.page.locator('#cardMergeCancel').textContent(), await fixture.page.locator('#cardMergeInsert').textContent()], ['取消', '插入']);
  await fixture.page.locator('#cardMergeInsert').click();
  const {requests} = await fixture.snapshot();
  assert.deepEqual(requests.map(({body}) => [body.targetInventoryIndex, body.targetRefine]), [[7, 7]], 'the chosen piece, once');
}
async function cancelCheck(fixture) {
  await fixture.doubleClick(CARD);
  await fixture.select(0);
  await fixture.page.locator('#cardMergeCancel').click();
  const result = await fixture.snapshot();
  assert.deepEqual([result.dialogHidden, result.requests.length, result.selection.itemKey], [true, 0, '']);
}
// The item window: names with counts and the cards' own text, without what is no effect; nothing for an empty or a signed piece.
async function detailCheck(fixture) {
  const paint = item => fixture.page.evaluate(async entry => {
    paintInsertedCards(entry);
    await new Promise(resolve => setTimeout(resolve));
    const box = document.querySelector('#itemDetailCards');
    return box.hidden ? null : [...box.querySelectorAll(':scope > div')].map(row => [row.querySelector('b').textContent, row.querySelector('p').innerHTML]);
  }, item);
  assert.deepEqual(await paint({...ARMOR, slots: 3, cardIds: [4001, 4001, 0, 4700]}),
    [['波利卡片 × 2', 'LUK+2。<br>完全迴避+1。']], 'an enchant beyond the slots is not a card');
  assert.equal(await fixture.page.locator('#itemDetailCards > strong').textContent(), '已插入的卡片');
  const name = await fixture.page.evaluate(entry => {
    const node = document.createElement('p');
    paintCardedEquipmentName(node, entry, 3);
    return node.textContent;
  }, {...KNIFE, refine: 4, cardIds: [4001, 4001, 4001, 4700]});
  assert.equal(name, '+4 三倍幸運的 笨拙短劍');
  assert.deepEqual(await fixture.page.evaluate(entry => [[4002, 4002, 0, 4001], [4014, 4001, 4014], [255, 4001], [999999]].map(cardIds => {
    const title = document.createElement('p');
    paintCardedEquipmentName(title, {...entry, name: '坎普茲弓', cardIds}, 3);
    return title.textContent;
  }), KNIFE), ['雙倍生的 坎普茲弓', '幸運的 坎普茲弓 雙倍冠軍的', '坎普茲弓', '坎普茲弓']);
  assert.equal(await paint({...ARMOR, cardIds: [255, 0, 5, 1]}), null, 'a signature is no card');
  assert.equal(await paint(ARMOR), null);
  assert.equal(await paint(CARD), null);
}
const enchantCheck = async fixture => {
  await fixture.doubleClick(CARD);
  assert.deepEqual((await fixture.snapshot()).candidates, ['棉襯衫空洞 1／1'], 'an enchant behind the slots takes none');
};
const ENCHANTED = [CARD, {...ARMOR, cardIds: [0, 0, 0, 4700]}];
for (const [name, check, inventory, mutations] of [
  ['rows, one visible choice, 插入 sends it once', rowsCheck, ROWS, ['send-on-choice', 'offer-worn', 'merge-refine']],
  ['取消 sends nothing', cancelCheck, ROWS, []],
  ['an enchant fills no slot', enchantCheck, ENCHANTED, ['count-enchant']],
  ['the item window lists the cards in a piece', detailCheck, [CARD, ARMOR], ['signed-as-cards', 'no-card-effect']],
]) {
  test(`picker: ${name}`, {timeout: 60000}, async () => {
    const fixture = await createCardInsertFixture(browser, {inventory});
    try { await check(fixture); assert.deepEqual((await fixture.snapshot()).errors, []); } finally { await fixture.close(); }
    for (const mutation of mutations) {
      const mutant = await createCardInsertFixture(browser, {inventory, mutation});
      try { await assert.rejects(() => check(mutant), {code: 'ERR_ASSERTION'}, mutation); } finally { await mutant.close(); }
    }
  });
}

test('card result is confirmed only by server push, clears selection, and renders Chinese success', async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    const accepted = await fixture.snapshot();
    assert.equal(accepted.dialogHidden, true);
    assert.deepEqual(accepted.pending, ['card-4001', 'armor-2302']);
    assert.deepEqual(accepted.observers, [request.body.commandId]);
    assert.notEqual(accepted.notice, '已插入 波利卡片', 'HTTP acceptance is not a game result');
    await fixture.doubleClick(ARMOR);
    assert.equal((await fixture.snapshot()).requests.length, 1, 'the insertion target cannot be equipped while its card command is pending');
    const inventory = [{...CARD, amount: 1, inventoryGeneration: 18},
      {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 18}];
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card', status: 'CONFIRMED'}, inventory);
    const result = await fixture.snapshot();
    assert.deepEqual(result.errors, []);
    assert.equal(result.notice, '已插入 波利卡片');
    assert.equal(result.equipmentNotice, result.notice);
    assert.deepEqual(result.pending, []);
    assert.deepEqual(result.observers, []);
    assert.deepEqual(result.selection, {itemKey: '', binId: null, inventoryIndex: null});
    assert.equal(result.inventory.find(item => item.itemId === 4001).amount, 1);
    assert.deepEqual(result.inventory.find(item => item.itemId === 2302).cardIds, [4001, 0, 0, 0]);
    assert.equal(result.requests.length, 1, 'settlement cannot POST or refresh');
  } finally { await fixture.close(); }
});

for (const [reasonCode, notice] of [
  ['card_incompatible', '這張卡片不能插在這件裝備上'],
  ['no_free_card_slot', '這件裝備的卡片孔已滿'],
  ['target_equipped', '裝備穿著中，請先卸下再插卡'],
]) {
  test(`real StateDelta ${reasonCode} rejection shows Chinese refusal without consuming the card`, async () => {
    const fixture = await createCardInsertFixture(browser);
    try {
      const request = await cardRequest(fixture);
      await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card', status: 'REJECTED', reasonCode});
      const result = await fixture.snapshot();
      assert.deepEqual(result.errors, []);
      assert.equal(result.notice, notice);
      assert.equal(result.equipmentNotice, notice);
      assert.deepEqual(result.pending, []);
      assert.deepEqual(result.observers, []);
      assert.deepEqual(result.inventory, [CARD, ARMOR]);
      assert.equal(result.requests.length, 1, 'refusal must not retry or refresh');
      assert.deepEqual(result.selection, {itemKey: '', binId: null, inventoryIndex: null},
        'a rejected card intent cannot hijack the next ordinary equipment action');
      await fixture.doubleClick(ARMOR);
      const ordinary = await fixture.snapshot();
      assert.equal(ordinary.requests.length, 2);
      assert.equal(ordinary.requests[1].body.action, 'equip');
    } finally { await fixture.close(); }
  });
}

for (const {action, item, after, notice} of [
  {action: 'use', item: POTION, after: {...POTION, amount: 2}, notice: '已使用 紅色藥水'},
  {action: 'equip', item: ARMOR, after: {...ARMOR, equipped: true}, notice: '已穿上 棉襯衫'},
  {action: 'unequip', item: {...ARMOR, equipped: true}, after: ARMOR, notice: '已卸下 棉襯衫'},
]) {
  test(`ordinary ${action} keeps its POST, identity, generation and pushed success`, async () => {
    const fixture = await createCardInsertFixture(browser, {inventory: [item]});
    try {
      await fixture.doubleClick(item);
      const sent = await fixture.snapshot();
      assert.deepEqual(sent.errors, []);
      assert.equal(sent.requests.length, 1);
      const request = sent.requests[0], {commandId, ...body} = request.body;
      assert.equal(request.path, '/api/item-action');
      assert.equal(request.method, 'POST');
      assert.equal(request.command, true);
      assert.equal(typeof commandId, 'string');
      assert.deepEqual(body, {action, binId: item.binId, itemKey: item.itemKey, inventoryIndex: item.inventoryIndex,
        inventoryGeneration: 17, characterId: 7, expectedRevision: 23});
      await fixture.push({commandId, charId: 7, action, status: 'CONFIRMED'}, [{...after, inventoryGeneration: 18}]);
      const result = await fixture.snapshot();
      assert.deepEqual(result.errors, []);
      assert.equal(result.notice, notice);
      assert.equal(result.equipmentNotice, notice);
      assert.deepEqual(result.pending, []);
      assert.deepEqual(result.observers, []);
      assert.equal(result.requests.length, 1);
    } finally { await fixture.close(); }
  });
}

test('a pending card source cannot reopen its dialog before settlement', async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    await fixture.doubleClick(CARD);
    const pending = await fixture.snapshot();
    assert.equal(pending.dialogHidden, true);
    assert.equal(pending.requests.length, 1);
    assert.equal(pending.notice, '此道具操作仍在伺服器確認中');
    await fixture.push({commandId: request.body.commandId, charId: 7,
      action: 'card_insert', status: 'REJECTED', reasonCode: 'card_incompatible'});
    assert.deepEqual((await fixture.snapshot()).selection, {itemKey: '', binId: null, inventoryIndex: null});
  } finally { await fixture.close(); }
});

test('settling card A preserves the newer card B dialog and its own insertion intent', async () => {
  const secondCard = {...CARD, binId: 102, itemKey: 'second-card-4001', inventoryIndex: 13};
  const fixture = await createCardInsertFixture(browser, {inventory: [CARD, secondCard, ARMOR]});
  try {
    const request = await cardRequest(fixture);
    await fixture.doubleClick(secondCard);
    const selected = await fixture.snapshot();
    assert.equal(selected.dialogHidden, false);
    assert.equal(selected.selection.itemKey, secondCard.itemKey);
    await fixture.push({commandId: request.body.commandId, charId: 7,
      action: 'card_insert', status: 'CONFIRMED'});
    const settled = await fixture.snapshot();
    assert.deepEqual(settled.selection, selected.selection, 'an older result cannot clear a newer selection');
    assert.equal(settled.dialogHidden, false);
    await fixture.choose();
    const sent = await fixture.snapshot();
    assert.equal(sent.requests.length, 2);
    assert.equal(sent.requests[1].body.action, 'card');
    assert.notEqual(sent.requests[1].body.commandId, request.body.commandId);
    assert.equal(sent.requests[1].body.itemKey, secondCard.itemKey);
    assert.equal(sent.requests[1].body.inventoryIndex, secondCard.inventoryIndex);
  } finally { await fixture.close(); }
});

test('the slot push of card A ends a newer card B picker that showed the same armor', async () => {
  const secondCard = {...CARD, binId: 102, itemKey: 'second-card-4001', inventoryIndex: 13};
  const fixture = await createCardInsertFixture(browser, {inventory: [CARD, secondCard, ARMOR]});
  try {
    const request = await cardRequest(fixture);
    await fixture.doubleClick(secondCard);
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card_insert', status: 'CONFIRMED'},
      [{...CARD, amount: 1, inventoryGeneration: 18}, {...secondCard, inventoryGeneration: 18}, {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 18}]);
    const settled = await fixture.snapshot();
    assert.equal(settled.dialogHidden, true);
    assert.deepEqual(settled.selection, {itemKey: '', binId: null, inventoryIndex: null});
    await fixture.choose();
    assert.equal((await fixture.snapshot()).requests.length, 1, 'the second card cannot go into the armor that just filled');
  } finally { await fixture.close(); }
});

test('locally blocked insertion cannot hijack a later ordinary equip', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    await fixture.doubleClick(CARD);
    await fixture.page.evaluate('for (let i = 0; i < 8; i++) skillCommandProjections.set(i, {})');
    await fixture.choose();
    assert.equal((await fixture.snapshot()).requests.length, 0);
    await fixture.page.evaluate('skillCommandProjections.clear()');
    await fixture.doubleClick(ARMOR);
    assert.equal((await fixture.snapshot()).requests[0].body.action, 'equip');
  } finally { await fixture.close(); }
});

for (const changed of ['source', 'target', 'instance', 'index']) {
  test(`picker refuses stale ${changed} identity before POST`, {timeout: 30000}, async () => {
    const card = {...CARD, itemKey: null, binId: null};
    const armor = {...ARMOR, itemKey: null, binId: null};
    const fixture = await createCardInsertFixture(browser, {inventory: [card, armor]});
    try {
      await fixture.doubleClick(card);
      const source = changed === 'source' ? {...card, itemId: 4002} : card;
      const target = changed === 'target' ? {...armor, itemId: 2304}
        : changed === 'instance' ? {...armor, binId: 999}
        : changed === 'index' ? {...armor, inventoryIndex: 9} : armor;
      await fixture.push(null, [source, target]);
      await fixture.choose();
      const result = await fixture.snapshot();
      assert.equal(result.requests.length, 0);
      assert.match(result.notice, /資料已更新，請重新選擇卡片/);
    } finally { await fixture.close(); }
  });
}

test('unrelated source decrease cannot preempt the same command Native rejection', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    await fixture.push(null, [{...CARD, amount: 1}, ARMOR]);
    assert.deepEqual((await fixture.snapshot()).observers, [request.body.commandId]);
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card_insert',
      status: 'REJECTED', reasonCode: 'card_incompatible'});
    assert.equal((await fixture.snapshot()).notice, '這張卡片不能插在這件裝備上');
  } finally { await fixture.close(); }
});

test('both inventory changes still wait for this commandId rather than another command result', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    await fixture.push({commandId: 'other-command', charId: 7, action: 'card_insert', status: 'CONFIRMED'},
      [{...CARD, amount: 1}, {...ARMOR, cardIds: [4001, 0, 0, 0]}]);
    assert.deepEqual((await fixture.snapshot()).observers, [request.body.commandId]);
    assert.notEqual((await fixture.snapshot()).notice, '已插入 波利卡片');
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card_insert', status: 'CONFIRMED'});
    assert.equal((await fixture.snapshot()).notice, '已插入 波利卡片');
  } finally { await fixture.close(); }
});

test('matching Native confirmation settles at once, whatever the bag shows', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card_insert', status: 'CONFIRMED'});
    const settled = await fixture.snapshot();
    assert.equal(settled.notice, '已插入 波利卡片');
    assert.deepEqual(settled.pending, []);
    assert.deepEqual(settled.inventory, [CARD, ARMOR], 'the bag waits for its own push; nothing is inferred');
    const pushed = [{...CARD, amount: 1, inventoryGeneration: 18}, {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 18}];
    await fixture.push(null, pushed);
    assert.deepEqual((await fixture.snapshot()).inventory, pushed);
  } finally { await fixture.close(); }
});

// G8L-211 R3 the four review probes (r2-probes.mjs F1～F4), through the public dblclick / dialog entry and the page's own clock.
const row = (commandId, status = 'CONFIRMED', extra = {}) => ({commandId, charId: 7, action: 'card_insert', status, ...extra});
const consumed = generation => [{...CARD, amount: 1, inventoryGeneration: generation},
  {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: generation}];
const CHECKING = '結果確認中';
const noKey = {card: {...CARD, binId: null, itemKey: null}, armor: {...ARMOR, binId: null, itemKey: null, refine: 0}};

// F1: same nameid and index, a different item underneath. No fresh choice, no request.
for (const {label, change} of [
  {label: 'refine', change: armor => ({...armor, refine: 9})},
  {label: 'cards', change: armor => ({...armor, cardIds: [4001, 0, 0, 0]})},
  {label: 'generation', change: armor => ({...armor, inventoryGeneration: 18})},
]) {
  test(`F1 a push that changes the target ${label} ends the picker: nothing is sent and a fresh choice works`, {timeout: 30000}, async () => {
    const fixture = await createCardInsertFixture(browser, {inventory: [noKey.card, noKey.armor]});
    try {
      await fixture.doubleClick(noKey.card);
      const changed = change(noKey.armor);
      await fixture.push(null, [noKey.card, changed]);
      const ended = await fixture.snapshot();
      assert.deepEqual(ended.errors, []);
      assert.equal(ended.dialogHidden, true, 'the picker ends on the push itself');
      assert.equal(ended.notice, '道具資料已更新，請重新選擇卡片');
      assert.deepEqual(ended.selection, {itemKey: '', binId: null, inventoryIndex: null});
      await fixture.choose();
      assert.equal((await fixture.snapshot()).requests.length, 0, 'the stale choice cannot send');
    } finally { await fixture.close(); }
  });
}

test('F1 a push that leaves everything the picker showed untouched keeps it, and the frozen facts go to the server', {timeout: 30000}, async () => {
  const armor = {...noKey.armor, refine: 4};
  const fixture = await createCardInsertFixture(browser, {inventory: [noKey.card, armor]});
  try {
    await fixture.doubleClick(noKey.card);
    await fixture.push(null, [noKey.card, {...armor}]);
    assert.equal((await fixture.snapshot()).dialogHidden, false);
    await fixture.choose();
    const {requests} = await fixture.snapshot();
    assert.equal(requests.length, 1);
    assert.deepEqual([requests[0].body.targetRefine, requests[0].body.targetCardIds, requests[0].body.targetInventoryGeneration], [4, [0, 0, 0, 0], 17]);
  } finally { await fixture.close(); }
});

test('F2 a late result keeps the newer pushed bag: amount and generation never go backwards', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    await fixture.push(null, consumed(18));
    const newer = [{...CARD, amount: 3, inventoryGeneration: 19}, {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 19}];
    await fixture.push(null, newer);
    await fixture.push(row(request.body.commandId));
    const settled = await fixture.snapshot();
    assert.deepEqual(settled.errors, []);
    assert.equal(settled.notice, '已插入 波利卡片');
    assert.deepEqual(settled.inventory, newer);
  } finally { await fixture.close(); }
});

test('F3 Native CONFIRMED unlocks the source at once even if replenishment hides the decrease, and the source is usable again', {timeout: 30000}, async () => {
  const twoSlots = {...ARMOR, slots: 2};
  const fixture = await createCardInsertFixture(browser, {holdExperienceTrace: true, inventory: [CARD, twoSlots]});
  try {
    await fixture.doubleClick(CARD);
    await fixture.choose();
    const request = (await fixture.snapshot()).requests[0];
    const replenished = [{...CARD, amount: 2, inventoryGeneration: 19}, {...twoSlots, cardIds: [4001, 0, 0, 0], inventoryGeneration: 19}];
    await fixture.push(row(request.body.commandId), replenished);
    const settled = await fixture.snapshot();
    assert.deepEqual(settled.errors, []);
    assert.deepEqual(settled.pending, [], 'no timer involved: the result released it, with the experience trace still open');
    assert.deepEqual(settled.observers, []);
    assert.equal(settled.notice, '已插入 波利卡片');
    assert.deepEqual(settled.inventory, replenished);
    await fixture.doubleClick(CARD);
    await fixture.choose();
    assert.equal((await fixture.snapshot()).requests.length, 2, 'the source is usable again');
  } finally { await fixture.close(); }
});

test('F3 Native REJECTED unlocks at once too, and shows the Native reason', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser, {holdExperienceTrace: true});
  try {
    const request = await cardRequest(fixture);
    await fixture.push(row(request.body.commandId, 'REJECTED', {reasonCode: 'no_free_card_slot'}));
    const settled = await fixture.snapshot();
    assert.deepEqual(settled.pending, []);
    assert.equal(settled.notice, '這件裝備的卡片孔已滿');
  } finally { await fixture.close(); }
});

test('F3 an older press finishing its trace cannot unlock a newer press of the same item', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser, {holdExperienceTrace: true, inventory: [ARMOR]});
  try {
    await fixture.doubleClick(ARMOR);
    const first = (await fixture.snapshot()).requests[0].body.commandId;
    await fixture.push({commandId: first, charId: 7, action: 'equip_item', status: 'CONFIRMED'});
    await fixture.doubleClick(ARMOR);
    assert.equal((await fixture.snapshot()).requests.length, 2);
    await fixture.releaseTraces();
    assert.deepEqual((await fixture.snapshot()).pending, [ARMOR.itemKey], 'the newer press is still waiting for its own result');
  } finally { await fixture.close(); }
});

test('F4 the deadline text follows the command, not the bag: the bag arriving first does not take it away', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    await fixture.page.clock.install();
    const request = await cardRequest(fixture);
    await fixture.push(null, consumed(18));
    await fixture.page.clock.fastForward(8000);
    await fixture.page.evaluate(() => Promise.resolve());
    const late = await fixture.snapshot();
    assert.deepEqual(late.errors, []);
    assert.deepEqual(late.observers, [request.body.commandId], 'the deadline ends nothing');
    assert.equal(late.notice, CHECKING);
    await fixture.push(row(request.body.commandId));
    assert.equal((await fixture.snapshot()).notice, '已插入 波利卡片');
  } finally { await fixture.close(); }
});

test('F4 a result before the deadline is final: the clock passing later writes no text', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    await fixture.page.clock.install();
    const request = await cardRequest(fixture);
    await fixture.push(row(request.body.commandId));
    assert.equal((await fixture.snapshot()).notice, '已插入 波利卡片');
    await fixture.page.clock.fastForward(8000); // a final notice clears itself after 4 s; the 7 s deadline must not write over it
    await fixture.page.evaluate(() => Promise.resolve());
    assert.equal((await fixture.snapshot()).notice, '');
  } finally { await fixture.close(); }
});

test('F4 past the deadline an uncertain result keeps saying uncertain', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    await fixture.page.clock.install();
    const request = await cardRequest(fixture);
    const uncertain = await fixture.page.evaluate(() => globalThis.StateDelta.COMMAND_OUTCOME_TEXT.UNCERTAIN);
    await fixture.push(row(request.body.commandId, 'ACCEPTED', {reasonCode: 'AGENT_QUARANTINED_RESULT_UNKNOWN'}));
    assert.equal((await fixture.snapshot()).notice, uncertain);
    await fixture.page.clock.fastForward(8000);
    await fixture.page.evaluate(() => Promise.resolve());
    assert.equal((await fixture.snapshot()).notice, uncertain);
  } finally { await fixture.close(); }
});

async function projectedAction(fixture) {
  await fixture.page.locator('[data-item-key="armor-2302"]').evaluate(node => { node.dataset.action = 'inspect'; });
  await fixture.doubleClick(ARMOR);
  const result = await fixture.snapshot();
  assert.deepEqual(result.errors, []);
  assert.equal(result.requests.length, 1, 'table addition must reach POST without editing a Web list');
  assert.equal(result.requests[0].body.action, 'inspect');
}

test('new item action in command-table projection is automatically admitted by Web', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser, {extraItemAction: 'inspect'});
  try { await projectedAction(fixture); } finally { await fixture.close(); }
});

for (const action of ['service_card_synthesis', 'unregistered']) {
  test(`unregistered item-route ${action} remains blocked`, {timeout: 30000}, async () => {
    const fixture = await createCardInsertFixture(browser);
    try {
      await fixture.page.locator('[data-item-key="armor-2302"]').evaluate((node, value) => { node.dataset.action = value; }, action);
      await fixture.doubleClick(ARMOR);
      assert.equal((await fixture.snapshot()).requests.length, 0);
      assert.equal((await fixture.snapshot()).notice, '此道具目前沒有可用操作');
    } finally { await fixture.close(); }
  });
}

// One red per rule. A mutant only counts when the same check passes on the unmutated control first.
const staleTarget = change => async fixture => {
  await fixture.doubleClick(noKey.card);
  await fixture.push(null, [noKey.card, change(noKey.armor)]);
  await fixture.choose();
  assert.equal((await fixture.snapshot()).requests.length, 0, 'stale target must not receive the card');
};
const picker = {inventory: [noKey.card, noKey.armor]};
const f2 = async fixture => {
  const request = await cardRequest(fixture);
  await fixture.push(null, consumed(18));
  const newer = [{...CARD, amount: 3, inventoryGeneration: 19}, {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 19}];
  await fixture.push(null, newer);
  await fixture.push(row(request.body.commandId));
  assert.deepEqual((await fixture.snapshot()).inventory, newer);
};
const f3 = async fixture => {
  const request = await cardRequest(fixture);
  await fixture.push(row(request.body.commandId), [{...CARD, inventoryGeneration: 19}, {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 19}]);
  assert.deepEqual((await fixture.snapshot()).pending, []);
};
const f4 = async fixture => {
  await fixture.page.clock.install();
  await cardRequest(fixture);
  await fixture.push(null, consumed(18));
  await fixture.page.clock.fastForward(8000);
  await fixture.page.evaluate(() => Promise.resolve());
  assert.equal((await fixture.snapshot()).notice, CHECKING);
};
for (const {mutation, check, options = {}} of [
  {mutation: 'handwritten-actions', check: projectedAction, options: {extraItemAction: 'inspect'}},
  {mutation: 'ignore-identity', check: staleTarget(armor => ({...armor, binId: 999})), options: picker},
  {mutation: 'ignore-fingerprint', check: staleTarget(armor => ({...armor, refine: 9})), options: picker},
  {mutation: 'fingerprint-no-refine', check: staleTarget(armor => ({...armor, refine: 9})), options: picker},
  {mutation: 'fingerprint-no-cards', check: staleTarget(armor => ({...armor, cardIds: [4001, 0, 0, 0]})), options: picker},
  {mutation: 'fingerprint-no-generation', check: staleTarget(armor => ({...armor, inventoryGeneration: 18})), options: picker},
  {mutation: 'no-push-invalidate', options: picker, check: async fixture => {
    await fixture.doubleClick(noKey.card);
    await fixture.push(null, [noKey.card, {...noKey.armor, refine: 9}]);
    assert.equal((await fixture.snapshot()).dialogHidden, true, 'the picker ends on the push, not on the click');
  }},
  {mutation: 'write-back', check: f2},
  {mutation: 'ignore-result', check: f3},
  {mutation: 'no-release-on-result', check: f3, options: {holdExperienceTrace: true}},
  {mutation: 'release-unguarded', options: {inventory: [ARMOR], holdExperienceTrace: true}, check: async fixture => {
    await fixture.doubleClick(ARMOR);
    const first = (await fixture.snapshot()).requests[0].body.commandId;
    await fixture.push({commandId: first, charId: 7, action: 'equip_item', status: 'CONFIRMED'});
    await fixture.doubleClick(ARMOR);
    await fixture.releaseTraces();
    assert.deepEqual((await fixture.snapshot()).pending, [ARMOR.itemKey]);
  }},
  {mutation: 'any-command-settles', check: async fixture => {
    const request = await cardRequest(fixture);
    await fixture.push(row('other-command'));
    assert.deepEqual((await fixture.snapshot()).observers, [request.body.commandId], 'another command cannot finish this one');
  }},
  {mutation: 'rejected-as-confirmed', check: async fixture => {
    const request = await cardRequest(fixture);
    await fixture.push(row(request.body.commandId, 'REJECTED', {reasonCode: 'no_free_card_slot'}));
    assert.equal((await fixture.snapshot()).notice, '這件裝備的卡片孔已滿');
  }},
  {mutation: 'no-deadline-text', check: f4},
  {mutation: 'bag-cancels-deadline', check: f4},
  {mutation: 'deadline-over-uncertain', check: async fixture => {
    await fixture.page.clock.install();
    const request = await cardRequest(fixture);
    await fixture.push(row(request.body.commandId, 'ACCEPTED', {reasonCode: 'AGENT_QUARANTINED_RESULT_UNKNOWN'}));
    const uncertain = (await fixture.snapshot()).notice;
    await fixture.page.clock.fastForward(8000);
    await fixture.page.evaluate(() => Promise.resolve());
    assert.equal((await fixture.snapshot()).notice, uncertain);
  }},
]) {
  test(`mutation: ${mutation} is killed through the public card entry`, {timeout: 60000}, async t => {
    const control = await createCardInsertFixture(browser, options);
    try { await check(control); } finally { await control.close(); }
    const mutant = await createCardInsertFixture(browser, {...options, mutation});
    try {
      await assert.rejects(() => check(mutant), error => error.code === 'ERR_ASSERTION');
      t.diagnostic(`KILLED ${mutation}: public behavior assertion`);
    } finally { await mutant.close(); }
  });
}

// Both probes require their unmutated public behavior to pass first. A red baseline is not a killed mutant.
// The coordinator runs these only after the product fix; all transforms affect loaded ASTs in memory.
test('mutation: removing item-action POST is killed by the real dialog → dblclick behavior', async t => {
  const control = await createCardInsertFixture(browser);
  try { await cardRequest(control); } finally { await control.close(); }
  const mutant = await createCardInsertFixture(browser, {mutation: 'delete-post'});
  try {
    await assert.rejects(() => cardRequest(mutant), error =>
      error.code === 'ERR_ASSERTION' && error.actual === 0 && error.expected === 1);
    t.diagnostic('KILLED delete-post: dialog target produced zero API calls instead of exactly one');
  } finally { await mutant.close(); }
});

test('mutation: dropping matchingLocation is killed by incompatible-target DOM behavior', async t => {
  const inventory = [CARD, KNIFE];
  async function check(fixture) {
    await fixture.doubleClick(CARD);
    const result = await fixture.snapshot();
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.candidates, [], 'incompatible Knife must not be an Armor card candidate');
  }
  const control = await createCardInsertFixture(browser, {inventory});
  try { await check(control); } finally { await control.close(); }
  const mutant = await createCardInsertFixture(browser, {inventory, mutation: 'ignore-location'});
  try {
    await assert.rejects(() => check(mutant), error => error.code === 'ERR_ASSERTION'
      && error.message.includes('incompatible Knife must not be an Armor card candidate'));
    t.diagnostic('KILLED ignore-location: incompatible Knife appeared in Armor card candidate DOM');
  } finally { await mutant.close(); }
});
