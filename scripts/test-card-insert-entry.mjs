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
  assert.deepEqual(selected.candidates, ['棉襯衫可用插槽 1／1']);
  assert.equal(selected.requests.length, 0, 'selecting a card must not POST yet');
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
      characterId: 7, expectedRevision: 23});
  } finally { await fixture.close(); }
});

// Native pc_insert_card contract supplied by the task (pc.cpp:5634–5695):
// Armor cards need matching Armor locations, a free slot, and an unequipped target.
// The expectations are independent examples, not a second implementation of compatibleCardTargets.
for (const {label, target} of [
  {label: 'incompatible location', target: KNIFE},
  {label: 'full card slot', target: {...ARMOR, cardIds: [4001, 0, 0, 0]}},
  {label: 'zero card slots', target: {...ARMOR, slots: 0}},
  {label: 'equipped target', target: {...ARMOR, equipped: true}},
]) {
  test(`card dialog excludes ${label} rather than offering an invalid target`, async () => {
    const fixture = await createCardInsertFixture(browser, {inventory: [CARD, target]});
    try {
      await fixture.doubleClick(CARD);
      const result = await fixture.snapshot();
      assert.deepEqual(result.errors, []);
      assert.equal(result.dialogHidden, false);
      assert.deepEqual(result.candidates, [], `${label} must not be a card candidate`);
      assert.equal(await fixture.page.locator('.card-merge-empty').textContent(),
        '身上目前沒有可插入此卡片且仍有空洞的裝備。');
      assert.equal(result.requests.length, 0);
    } finally { await fixture.close(); }
  });
}

test('card result is confirmed only by server push, clears selection, and renders Chinese success', async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    const accepted = await fixture.snapshot();
    assert.equal(accepted.dialogHidden, true);
    assert.deepEqual(accepted.pending, ['card-4001']);
    assert.deepEqual(accepted.observers, [request.body.commandId]);
    assert.notEqual(accepted.notice, '伺服器已確認卡片插入裝備', 'HTTP acceptance is not a game result');
    await fixture.doubleClick(ARMOR);
    assert.equal((await fixture.snapshot()).requests.length, 1, 'pending card action cannot be submitted twice');
    const inventory = [{...CARD, amount: 1, inventoryGeneration: 18},
      {...ARMOR, cardIds: [4001, 0, 0, 0], inventoryGeneration: 18}];
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card', status: 'CONFIRMED'}, inventory);
    const result = await fixture.snapshot();
    assert.deepEqual(result.errors, []);
    assert.equal(result.notice, '伺服器已確認卡片插入裝備');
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
  {action: 'use', item: POTION, after: {...POTION, amount: 2}, notice: '伺服器已確認使用道具'},
  {action: 'equip', item: ARMOR, after: {...ARMOR, equipped: true}, notice: '伺服器已確認穿上裝備'},
  {action: 'unequip', item: {...ARMOR, equipped: true}, after: ARMOR, notice: '伺服器已確認卸下裝備'},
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
      action: 'card_insert', status: 'CONFIRMED'},
    [{...CARD, amount: 1}, secondCard, {...ARMOR, cardIds: [4001, 0, 0, 0]}]);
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
    assert.notEqual((await fixture.snapshot()).notice, '伺服器已確認卡片插入裝備');
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card_insert', status: 'CONFIRMED'});
    assert.equal((await fixture.snapshot()).notice, '伺服器已確認卡片插入裝備');
  } finally { await fixture.close(); }
});

test('matching Native confirmation waits for source consumption and target slot together', {timeout: 30000}, async () => {
  const fixture = await createCardInsertFixture(browser);
  try {
    const request = await cardRequest(fixture);
    await fixture.push({commandId: request.body.commandId, charId: 7, action: 'card_insert', status: 'CONFIRMED'},
      [{...CARD, amount: 1}, ARMOR]);
    assert.notEqual((await fixture.snapshot()).notice, '伺服器已確認卡片插入裝備');
    await fixture.push(null, [{...CARD, amount: 1}, {...ARMOR, cardIds: [4001, 0, 0, 0]}]);
    assert.equal((await fixture.snapshot()).notice, '伺服器已確認卡片插入裝備');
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

for (const mutation of ['handwritten-actions', 'ignore-identity', 'ignore-command-id']) {
  test(`mutation: ${mutation} is killed through the public card entry`, {timeout: 30000}, async t => {
    async function check(fixture) {
      if (mutation === 'handwritten-actions') return projectedAction(fixture);
      if (mutation === 'ignore-identity') {
        const card = {...CARD, itemKey: null, binId: null}, armor = {...ARMOR, itemKey: null, binId: null};
        await fixture.doubleClick(card);
        await fixture.push(null, [card, {...armor, itemId: 2304}]);
        await fixture.choose();
        assert.equal((await fixture.snapshot()).requests.length, 0, 'replacement must not receive the selected card');
      } else {
        const request = await cardRequest(fixture);
        await fixture.push(null, [{...CARD, amount: 1}, {...ARMOR, cardIds: [4001, 0, 0, 0]}]);
        assert.deepEqual((await fixture.snapshot()).observers, [request.body.commandId], 'both changes must still await this commandId');
      }
    }
    const options = mutation === 'handwritten-actions' ? {extraItemAction: 'inspect'}
      : mutation === 'ignore-identity' ? {inventory: [{...CARD, itemKey: null, binId: null}, {...ARMOR, itemKey: null, binId: null}]} : {};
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
