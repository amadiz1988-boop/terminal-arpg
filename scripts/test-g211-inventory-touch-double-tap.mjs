// G8L-211 U2 R3: on a phone (390×844 touch) a double tap on a bag item is that item's double-click — it sends the action
// like Legacy's inventory dblclick (roBrowserLegacy src/UI/Components/Inventory/InventoryCommon.js:252-256) instead of the
// second tap landing on the detail popup's mask; one tap still opens the detail (≤300 ms); sending clears the last refusal.
// Real app.js entry (setupCardArtPreview + document dblclick handler + setItemActionNotice) in Chromium; no server.
import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {ARMOR, createCardInsertFixture} from './lib/card-insert-fixture.mjs';

const RING = Object.freeze({...ARMOR, binId: 204, itemKey: 'ring-2609', inventoryIndex: 43, itemId: 2609, name: '骷髏戒指', slots: 0});
const BULLET = Object.freeze({...ARMOR, binId: 205, itemKey: 'bullet-13200', inventoryIndex: 6, itemId: 13200, name: '子彈', slots: 0});
const PHONE = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const DESKTOP = {viewport: {width: 1280, height: 900}};
const T = {timeout: 30_000};

let browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

const open = (contextOptions, mutation) => createCardInsertFixture(browser,
  {inventory: [BULLET, RING], contextOptions, touchPreview: true, mutation});
const center = async (page, item) => {
  const box = await page.locator(`#inventory [data-item-key="${item.itemKey}"]`).boundingBox();
  return {x: box.x + box.width / 2, y: box.y + box.height / 2};
};
async function doubleTap(page, item) {
  const {x, y} = await center(page, item);
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}
// The bullet's real refusal (Native not_equippable) leaves its text in the bag notice, as on 12/05 11:10.
async function refuseBullet(fixture) {
  await fixture.doubleClick(BULLET);
  const {requests} = await fixture.snapshot();
  await fixture.push({commandId: requests[0].body.commandId, charId: 7, action: 'equip_item', status: 'REJECTED', reasonCode: 'not_equippable'});
  const {notice} = await fixture.snapshot();
  assert.match(notice, /無法穿上/, 'precondition: the bullet refusal is shown');
  return notice;
}

async function phoneDoubleTapSendsAndClears(mutation) {
  const fixture = await open(PHONE, mutation);
  try {
    const refusal = await refuseBullet(fixture);
    await doubleTap(fixture.page, RING);
    await fixture.page.waitForTimeout(400); // past the 240 ms detail timer: a late detail popup must not appear either
    const after = await fixture.snapshot();
    assert.deepEqual(after.errors, []);
    const sent = after.requests.slice(1);
    assert.equal(sent.length, 1, `double tap must send exactly one action; notice: ${after.notice}`);
    assert.equal(sent[0].body.action, 'equip');
    assert.equal(sent[0].body.inventoryIndex, RING.inventoryIndex);
    assert.notEqual(after.notice, refusal, 'the previous item\'s refusal must not stay in the bag notice');
    assert.notEqual(after.equipmentNotice, refusal);
    assert.equal(await fixture.page.evaluate(() => document.querySelector('#cardArtPreview').classList.contains('hidden')), true,
      'a double tap must not leave the detail popup open');
  } finally { await fixture.close(); }
}

test('phone 390×844 touch: double tap on the ring sends equip once and clears the old refusal', T,
  () => phoneDoubleTapSendsAndClears());

test('phone 390×844 touch: one tap opens the detail within 300 ms and sends nothing', T, async () => {
  const fixture = await open(PHONE);
  try {
    const {page} = fixture;
    await page.evaluate(() => document.addEventListener('click', () => { globalThis.fixtureTapAt ??= performance.now(); }, true));
    const {x, y} = await center(page, RING);
    await page.touchscreen.tap(x, y);
    await page.waitForFunction(() => globalThis.fixturePreviewOpens.length === 1);
    const {delay, opens} = await page.evaluate(() => ({delay: globalThis.fixturePreviewOpens[0].at - globalThis.fixtureTapAt, opens: globalThis.fixturePreviewOpens}));
    console.log(`single-tap detail delay ${delay.toFixed(1)} ms`);
    assert.ok(delay <= 300, `single tap opened the detail after ${delay} ms`);
    assert.equal(opens[0].name, RING.name);
    assert.equal((await fixture.snapshot()).requests.length, 0, 'one tap must not send');
    // A later tap is a new gesture on the open popup's mask: it closes the popup, it is not a double tap.
    await page.waitForTimeout(400);
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(300);
    assert.equal((await fixture.snapshot()).requests.length, 0);
  } finally { await fixture.close(); }
});

test('desktop mouse double-click still sends exactly one equip', T, async () => {
  const fixture = await open(DESKTOP);
  try {
    const {x, y} = await center(fixture.page, RING);
    await fixture.page.mouse.dblclick(x, y);
    await fixture.page.waitForTimeout(400);
    const {requests, errors} = await fixture.snapshot();
    assert.deepEqual(errors, []);
    assert.deepEqual(requests.map(r => [r.body.action, r.body.inventoryIndex]), [['equip', RING.inventoryIndex]]);
    assert.equal(await fixture.page.evaluate(() => globalThis.fixturePreviewOpens.length), 0, 'double-click must not open the detail');
  } finally { await fixture.close(); }
});

// Browsers that also raise their own dblclick after a double tap (click, click, dblclick — the order a mouse double-click
// gives in a phone-width touch-mode page) must still send once and show the send, not "still confirming".
async function nativeDoubleClickAfterTapPair(mutation) {
  const fixture = await open(PHONE, mutation);
  try {
    await refuseBullet(fixture);
    const {x, y} = await center(fixture.page, RING);
    await fixture.page.mouse.dblclick(x, y);
    await fixture.page.waitForTimeout(400);
    const after = await fixture.snapshot();
    assert.equal(after.requests.length, 2, 'bullet + ring');
    assert.equal(after.notice, '正在送出操作', `notice after the ring send: ${after.notice}`);
  } finally { await fixture.close(); }
}
test('phone touch mode: the browser own dblclick after the tap pair does not act a second time', T,
  () => nativeDoubleClickAfterTapPair());

// Mutants of the fix and of the notice reset must each fail a phone proof.
for (const [mutation, proof] of [['touch-detail-at-once', phoneDoubleTapSendsAndClears], ['no-tap-pair', phoneDoubleTapSendsAndClears],
  ['no-sending-notice', phoneDoubleTapSendsAndClears], ['no-native-dedupe', nativeDoubleClickAfterTapPair]]) {
  test(`mutant ${mutation} is killed by ${proof.name}`, T, async () => {
    await assert.rejects(proof(mutation), assert.AssertionError);
  });
}
