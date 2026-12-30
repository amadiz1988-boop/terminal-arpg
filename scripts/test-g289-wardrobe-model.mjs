// G8L-289 時裝圖鑑的資料層：頁面照真 Native 錄下的推送走一遍，再看連點、被拒絕、逾時、漏訊、重新訂閱。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import {wardrobePayload, parseWardrobe, parsePages, slotsOfMask, itemsOfPage, parseOrder, orderItems, WARDROBE_ACTIONS} from '../ops/ro-stack/dashboard/wardrobe-contract.mjs';
import {createWardrobeModel, wearCells} from '../ops/ro-stack/dashboard/wardrobe-model.mjs';

const pushes = JSON.parse(readFileSync(new URL('./fixtures/g289-wardrobe-pushes.json', import.meta.url), 'utf8'));
const CID = 1501, MASKS = {5915: 1024, 5911: 1024, 5912: 2048, 5977: 1024, 19503: 7168, 15926: 0, 20001: 8192};
const slotsOf = id => slotsOfMask(MASKS[id]);
const flush = async () => { for (let n = 0; n < 20; n++) await new Promise(done => setImmediate(done)); };
const row = (send, status, extra = {}) => ({command: {commandId: send.commandId, charId: CID, action: send.action, status, reasonCode: null, ...extra}});
const worn = (...cells) => { const set = Array(16).fill(0); for (const [slot, id] of cells) set[slot - 1] = id; return set; };

// 一個頁面：送出的每個內容都要通過伺服器用的同一個檢查；結果由測試推送。
function rig({timeoutMs = 60_000, reply = null} = {}) {
  const context = {setTimeout, clearTimeout}; context.globalThis = context;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context});
  const bus = context.StateDelta.createCommandBus(), sent = [];
  let next = 0, draws = 0;
  const model = createWardrobeModel({charId: CID, slotsOf, results: () => bus, timeoutMs, onChange: () => { draws += 1; }, newId: () => `c${++next}`,
    send: async (charId, body) => {
      const {action, commandId, ...rest} = body;
      assert.equal(charId, CID); assert.deepEqual(wardrobePayload(action, rest), rest, `${action} 的內容要剛好是 Native 收的`);
      sent.push({action, commandId, body: rest});
      if (reply) return reply(sent.at(-1));
      return row(sent.at(-1), 'QUEUED');
    }});
  const confirm = (send, receipt) => bus.deliver(row(send, 'CONFIRMED', {receipt}));
  const reject = (send, reasonCode) => bus.deliver(row(send, 'REJECTED', {reasonCode}));
  return {model, bus, sent, confirm, reject, draws: () => draws, last: () => sent.at(-1)};
}
const call = (model, {send, body}) => ({
  costume_register: () => model.register(body, {dropEnchant: body.dropEnchant === true}), wardrobe_wear: () => model.wear(body.slot, body.itemId), wardrobe_save: () => model.save(body.cabinet),
  wardrobe_apply: () => model.apply(body.cabinet, body), wardrobe_star: () => model.star(body.itemId, body.star), costume_display: () => model.display(body.show),
})[send]();
const page = (wardrobe = {}) => ({serviceKind: 'WARDROBE', cid: CID, window: {wardrobe: {owned: [], order: '', worn: worn(), blocked: [], cabinets: [], src: 0, dirty: false, stars: [], starMax: 99, show: true, ...wardrobe}}});
const OWN = [[93, '0120000000000000'], [94, '0080000000000000'], [309, '0000001000000000']]; // 5912、5915、5977、19503

test('七個指令的內容剛好是 Native 收的；多的欄位拿掉，不合格的不送', () => {
  assert.equal(WARDROBE_ACTIONS.length, 7);
  const good = {costume_register: {itemId: 5915, inventoryIndex: 0}, wardrobe_wear: {slot: 1, itemId: 0}, wardrobe_save: {cabinet: 7}, wardrobe_apply: {cabinet: 1, costumeOnly: false, discard: true}, wardrobe_star: {itemId: 5915, star: false}, costume_display: {show: true}, wardrobe_off_seen: {}};
  for (const action of WARDROBE_ACTIONS) {
    assert.deepEqual(wardrobePayload(action, {...good[action], commandId: 'x', charId: 3}), good[action]);
    for (const key of Object.keys(good[action])) { const {[key]: _gone, ...less} = good[action]; assert.equal(wardrobePayload(action, less), null, `${action} 少了 ${key}`); assert.equal(wardrobePayload(action, {...good[action], [key]: '1'}), null); }
  }
  assert.deepEqual(wardrobePayload('costume_register', {itemId: 5915, inventoryIndex: 0, dropEnchant: true}), {itemId: 5915, inventoryIndex: 0, dropEnchant: true});
  for (const [action, bad] of [['costume_register', {itemId: 0, inventoryIndex: 0}], ['costume_register', {itemId: 1, inventoryIndex: 200}], ['costume_register', {itemId: 1, inventoryIndex: 0, dropEnchant: 1}], ['wardrobe_wear', {slot: 0, itemId: 1}], ['wardrobe_wear', {slot: 17, itemId: 1}],
    ['wardrobe_wear', {slot: 1, itemId: -1}], ['wardrobe_save', {cabinet: 0}], ['wardrobe_save', {cabinet: 8}], ['wardrobe_apply', {cabinet: 8, costumeOnly: false, discard: false}], ['wardrobe_star', {itemId: 0, star: true}], ['equip', {}], ['wardrobe_wear', null], ['wardrobe_wear', []]])
    assert.equal(wardrobePayload(action, bad), null, JSON.stringify([action, bad]));
});

test('一頁 63 件；看不懂的快照整份不收', () => {
  assert.deepEqual(parsePages([[93, '0100000000000000']]).flatMap(([at, bits]) => itemsOfPage(at, bits)), [5915]);
  assert.deepEqual(itemsOfPage(0, 1n | (1n << 62n)), [0, 62]);
  for (const bad of [[[93, '8000000000000000']], [[93, '1']], [[93, 'g'.repeat(16)]], [[-1, '0'.repeat(16)]], [[1]], 'x']) assert.equal(parsePages(bad), null);
  const good = page().window.wardrobe; assert.ok(parseWardrobe(good));
  for (const [key, bad] of Object.entries({owned: null, worn: [1], blocked: [0], cabinets: [[8, worn()]], src: 8, dirty: 1, stars: ['5'], starMax: -1, show: null})) assert.equal(parseWardrobe({...good, [key]: bad}), null, key);
  const big = parseWardrobe(pushes.page.find(entry => entry.snapshot).snapshot.wardrobe);
  assert.equal(big.owned.flatMap(([at, bits]) => itemsOfPage(at, bits)).length, 3243); assert.equal(big.stars.length, 99); assert.equal(big.starMax, 99);
});

test('取得先後：照伺服器說的排；抽到的接在後面；剛登錄、還沒推來的是最新的；接不上就照舊', async () => {
  // 編號和寫法對照 Native 的 test-gacha-draw.cpp。
  assert.deepEqual(orderItems('~4o*:L000}}}'), [490242, 0, 614124]); assert.deepEqual([parseOrder(''), parseOrder('~4o*:L'), ...['~4', '0~0', '0 0', '0,0', null, 5].map(parseOrder)], ['', '~4o*:L', null, null, null, null, null, null]);
  const {model, confirm, last} = rig(), mark = {5912: '0-L', 5915: '0-O', 5977: '0.r', 19503: '2XC'}; assert.deepEqual(Object.values(mark).flatMap(orderItems), Object.keys(mark).map(Number));
  model.field({all: true, w: [], n: 2, sn: 0}); model.page(page({owned: [[93, '0100000000000000'], [309, '0000001000000000']], order: `~05${mark[19503]}${mark[5915]}`})); assert.deepEqual(model.view().order(), [19503, 5915]);
  const done = model.register({itemId: 5912, inventoryIndex: 0}); assert.deepEqual(model.view().order(), [19503, 5915, 5912]); await flush();
  confirm(last(), {itemId: 5912, page: 93, bits: '0120000000000000', slot: {inventoryIndex: 0, amount: 0}}); await done; assert.deepEqual(model.view().order(), [19503, 5915, 5912]);
  model.field({n: 4, u: [[93, '0120000000000000'], [94, '0080000000000000']], o: [9, `~06${mark[5977]}${mark[5912]}`]}); assert.deepEqual([model.view().order(), model.view().missed], [[19503, 5915, 5977, 5912], false], '以伺服器說的為準');
  model.field({o: [12, mark[5912]]}); assert.deepEqual(model.view().order(), [19503, 5915, 5912, 5977], '存不進去、收回的那件換成別的'); assert.equal(model.view().missed, false);
  for (const bad of [[90, mark[5977]], [1, mark[5977]], [0, '壞'], 'x', null]) model.field({o: bad});
  assert.deepEqual([model.view().order(), model.view().missed], [[19503, 5915, 5912, 5977], false], '順序壞掉不請玩家重開');
});

test('整份內容裡的先後缺少、長度不對、夾怪字：圖鑑照開，照編號排，記一筆告警', () => {
  const warn = console.warn; let warned = 0; console.warn = () => { warned += 1; };
  try {
    for (const order of [undefined, '~000', '~00 壞', null, 5]) {
      const {model} = rig(); warned = 0; assert.equal(model.page(page({owned: OWN, order})), true, String(order));
      assert.deepEqual([model.view().open, model.view().missed, model.view().order(), warned], [true, false, [5912, 5915, 5977, 19503], 1], String(order));
    }
    warned = 0; assert.equal(rig().model.page(page({owned: OWN})), true); assert.equal(warned, 0, '新玩家的空字串是正常的');
  } finally { console.warn = warn; }
});

test('照真 Native 的順序走一遍：每一步按下去就變，最後和重新訂閱拿到的一樣', async () => {
  const {model, bus, sent} = rig(); model.field(pushes.main[0].cw); model.page(page());
  const answers = [], bad = new Set(['c8', 'c11', 'c12', 'c19', 'c20', 'c21', 'c22']); // 這幾個內容本來就不合格，網頁不會送
  let skipped = 0; const map = new Map();
  for (const entry of pushes.main) {
    if (entry.send) {
      if (wardrobePayload(entry.send, entry.body) === null) { skipped += 1; map.set(entry.commandId, null); continue; }
      answers.push(call(model, entry).then(answer => [entry.commandId, answer.ok ? 'ok' : answer.reason]));
      await flush(); map.set(entry.commandId, sent.at(-1).commandId); assert.equal(sent.at(-1).action, entry.send);
    } else if (entry.command) {
      const commandId = map.get(entry.command.commandId); if (!commandId) continue;
      bus.deliver({command: {...entry.command, commandId}}); await flush();
    } else if (!entry.cw.all) { model.field(entry.cw); assert.equal(model.view().missed, false, JSON.stringify(entry.cw)); }
    else {
      const before = model.view(), {ready, worn: was, dirty, src, show, count} = before;
      model.field(entry.cw); const after = model.view();
      if (!model.pending()) assert.deepEqual([ready, was, dirty, src, show, count], [true, after.worn, after.dirty, after.src, after.show, after.count]);
    }
  }
  assert.ok(skipped >= 4 && skipped <= bad.size, String(skipped));
  assert.deepEqual(model.view().items(), [5912, 5915, 5977, 19503]); assert.deepEqual(model.view().worn, worn([2, 5912]), '最後一個脫頭上還沒有結果，畫面照樣是脫下的');
  assert.equal(model.pending(), 1); model.close();
  const got = Object.fromEntries(await Promise.all(answers));
  const expected = Object.fromEntries(pushes.main.filter(entry => entry.command && map.get(entry.command.commandId)).map(({command}) => [command.commandId, command.status === 'CONFIRMED' ? 'ok' : command.reasonCode]));
  assert.deepEqual(got, {...expected, c36: null});
});

test('開放時脫下的名單：跟著第一筆推送來，登錄一件少一件；關掉馬上不見，被拒絕才回來', async () => {
  const {model, sent, confirm, reject} = rig(), all = {all: true, w: [], blocked: [], src: 0, dirty: false, show: true, n: 0, sn: 0};
  assert.deepEqual(model.view().off, []); model.field({...all, off: [5915, 5912]}); assert.deepEqual(model.view().off, [5915, 5912]); model.page(page()); assert.deepEqual(model.view().off, [5915, 5912], '開圖鑑不會弄丟');
  model.field({off: [5912]}); assert.deepEqual(model.view().off, [5912]);
  const no = model.offSeen(); assert.deepEqual(model.view().off, []); await flush(); assert.equal(sent.at(-1).action, 'wardrobe_off_seen'); reject(sent.at(-1), 'storage_error'); assert.equal((await no).ok, false); assert.deepEqual(model.view().off, [5912]);
  const yes = model.offSeen(); await flush(); confirm(sent.at(-1), {off: []}); assert.equal((await yes).ok, true); assert.deepEqual(model.view().off, []);
  model.field({...all, off: [5915]}); model.field(all); assert.deepEqual(model.view().off, [], '重新訂閱沒有帶就是沒有'); model.close();
});

test('換裝規則和 Native 一樣：跨幾格的時裝整件脫掉', () => {
  assert.deepEqual(wearCells(worn(), 2, 19503, slotsOf), worn([1, 19503], [2, 19503], [3, 19503]));
  assert.deepEqual(wearCells(worn([1, 19503], [2, 19503], [3, 19503]), 2, 5912, slotsOf), worn([2, 5912]));
  assert.deepEqual(wearCells(worn([1, 19503], [2, 19503], [3, 19503], [4, 20001]), 3, 0, slotsOf), worn([4, 20001]));
  assert.deepEqual(wearCells(worn([1, 5915], [2, 5912]), 1, 19503, slotsOf), worn([1, 19503], [2, 19503], [3, 19503]));
});

test('同一格連點 10 下：畫面每一下都跟，只送第一次和最後一次', async () => {
  const {model, sent, confirm} = rig(); model.page(page({owned: OWN})); const answers = [];
  for (let n = 1; n <= 10; n++) { const id = n % 2 ? 5915 : 5977; answers.push(model.wear(1, id)); assert.equal(model.view().worn[0], id, `第 ${n} 下馬上看到`); }
  await flush(); assert.deepEqual(sent.map(({body}) => body.itemId), [5915]);
  confirm(sent[0], {w: [[1, 5915]], src: 0, dirty: true}); await flush();
  assert.deepEqual(sent.map(({body}) => body.itemId), [5915, 5977]); assert.equal(model.view().worn[0], 5977, '第一次的結果到了，畫面不跳回去');
  model.field({w: [[1, 5915]], dirty: true}); assert.equal(model.view().worn[0], 5977, '第一次的推送晚到也不跳');
  confirm(sent[1], {w: [[1, 5977]], src: 0, dirty: true}); await flush();
  assert.equal(model.pending(), 0); assert.equal(model.view().worn[0], 5977);
  const done = await Promise.all(answers); assert.deepEqual([done.filter(answer => answer.ok).length, done.filter(answer => answer.replaced).length], [2, 8]);
});

test('不同格各送各的；存方案前按的換裝一定先送', async () => {
  const {model, sent, confirm} = rig(); model.page(page({owned: OWN}));
  void model.wear(1, 5915); void model.wear(2, 5912); void model.save(3); void model.wear(1, 5977); await flush();
  assert.deepEqual(model.view().worn, worn([1, 5977], [2, 5912])); assert.deepEqual(model.view().cabinets.get(3), worn([1, 5915], [2, 5912])); assert.equal(model.view().dirty, true);
  const order = []; while (order.length < 4) { const send = sent.at(-1); order.push(`${send.action}:${JSON.stringify(send.body)}`); confirm(send, send.action === 'wardrobe_save' ? {cabinet: 3, w: worn([1, 5915], [2, 5912]), src: 3, dirty: false} : {w: [[send.body.slot, send.body.itemId]], src: 0, dirty: true}); await flush(); }
  assert.deepEqual(order, ['wardrobe_wear:{"slot":1,"itemId":5915}', 'wardrobe_wear:{"slot":2,"itemId":5912}', 'wardrobe_save:{"cabinet":3}', 'wardrobe_wear:{"slot":1,"itemId":5977}']);
});

test('被拒絕：只有那一筆換回，並帶原因；別格不動', async () => {
  const {model, sent, reject, confirm} = rig(); model.page(page({owned: OWN, worn: worn([1, 5915])}));
  const first = model.wear(1, 5977), second = model.star(5912, true), third = model.star(5915, true); await flush();
  assert.equal(sent.length, 3, '換裝和星號不互相等'); reject(sent[0], 'class_restricted'); await flush();
  assert.deepEqual(await first, {ok: false, reason: 'class_restricted'}); assert.equal(model.view().worn[0], 5915); assert.deepEqual([...model.view().stars], [5912, 5915]);
  confirm(sent[1], {itemId: 5912, star: true}); reject(sent[2], 'WARDROBE_STAR_FULL'); await flush();
  assert.deepEqual([(await second).ok, (await third).reason, [...model.view().stars]], [true, 'WARDROBE_STAR_FULL', [5912]]);
});

test('還沒送到就被退回：換回，不留在等待裡', async () => {
  const refuse = Object.assign(Error('x'), {code: 'invalid_payload', status: 422, data: {admission: 'refused'}});
  const {model} = rig({reply: () => { throw refuse; }}); model.page(page({owned: OWN}));
  assert.deepEqual(await model.wear(1, 5915), {ok: false, reason: 'invalid_payload'}); assert.equal(model.view().worn[0], 0); assert.equal(model.pending(), 0);
});

test('回覆斷了、期限到：不換回、不重送，只說還在確認；結果晚到照樣算', async () => {
  const {model, sent, confirm} = rig({timeoutMs: 20, reply: () => { throw Object.assign(Error('network'), {acceptanceUnknown: true}); }}); model.page(page({owned: OWN}));
  const answer = model.wear(1, 5915); await new Promise(done => setTimeout(done, 60));
  assert.deepEqual([model.view().worn[0], model.view().checking, sent.length, model.pending()], [5915, true, 1, 1]);
  confirm(sent[0], {w: [[1, 5915]], src: 0, dirty: true}); assert.equal((await answer).ok, true); assert.deepEqual([model.view().checking, model.view().worn[0]], [false, 5915]);
});

test('件數對不上就是漏了：要重新開頁，開了就好', () => {
  const {model} = rig(); model.page(page({owned: OWN})); assert.equal(model.view().missed, false);
  model.field({n: 4}); assert.equal(model.view().missed, false); model.field({n: 6, u: [[1, '0000000000000001']]}); assert.equal(model.view().missed, true, '少了一件');
  model.page(page({owned: [...OWN, [1, '0000000000000003']]})); assert.equal(model.view().missed, false); assert.equal(model.view().has(64), true);
  model.field({sn: 1}); assert.equal(model.view().missed, true); model.page(page({owned: OWN, stars: [5915]})); assert.equal(model.view().missed, false);
  // 分批送：還沒帶件數的那幾批不比
  model.field({u: [[1, '0000000000000001']]}); assert.equal(model.view().missed, false); model.field({n: 6, u: [[2, '0000000000000001']]}); assert.equal(model.view().missed, false);
  for (const cw of [{w: [[0, 1]]}, {u: [['1', 'x']]}, {src: 'a'}, {c: [[1, [1]]]}]) { const other = rig().model; other.page(page({owned: OWN})); other.field(cw); assert.equal(other.view().missed, true, JSON.stringify(cw)); }
  assert.equal(model.page({serviceKind: 'WARDROBE', cid: CID, lost: true}), false); assert.equal(model.view().missed, true);
  assert.equal(model.page({...page(), cid: 7}), false); assert.equal(model.page({...page(), serviceKind: 'GACHA'}), false);
});

test('重新訂閱（all）：身上的全部重來，圖鑑那一頁件數對得上就不用重讀', () => {
  const {model} = rig(); model.field({w: [[1, 5915]]}); assert.equal(model.view().ready, false, '還沒有底');
  model.page(page({owned: OWN, worn: worn([1, 5915], [2, 5912]), blocked: [2], stars: [5915]}));
  model.field({all: true, w: [[1, 5977]], blocked: [], src: 0, dirty: true, show: false, n: 4, sn: 1});
  assert.deepEqual([model.view().worn, model.view().blocked, model.view().show, model.view().missed], [worn([1, 5977]), [], false, false]);
  model.field({all: true, blocked: [], src: 0, dirty: false, show: true, n: 5, sn: 1}); assert.deepEqual([model.view().worn, model.view().missed], [worn(), true], '斷線時登錄了一件');
});

test('登錄：馬上看到，件數加一；附魔的要玩家點頭才帶 dropEnchant', async () => {
  const {model, sent, confirm, reject} = rig(); model.page(page({owned: [[93, '0100000000000000']]}));
  const first = model.register({itemId: 5912, inventoryIndex: 4}), second = model.register({itemId: 5977, inventoryIndex: 5}); await flush();
  assert.deepEqual([model.view().has(5912), model.view().count, model.view().items(), [...model.view().waiting]], [true, 3, [5912, 5915, 5977], [5912, 5977]]);
  assert.deepEqual(sent.map(({body}) => body), [{itemId: 5912, inventoryIndex: 4}], '一件一件來');
  confirm(sent[0], {itemId: 5912, page: 93, bits: '0120000000000000', slot: {inventoryIndex: 4, amount: 0}}); await flush(); reject(sent[1], 'COSTUME_ENCHANTED');
  assert.deepEqual([(await first).ok, (await second).reason], [true, 'COSTUME_ENCHANTED']); assert.deepEqual([model.view().items(), model.view().count], [[5912, 5915], 2]);
  model.field({n: 2, u: [[93, '0120000000000000']]}); assert.equal(model.view().missed, false);
  void model.register({itemId: 5977, inventoryIndex: 5}, {dropEnchant: true}); await flush(); assert.deepEqual(sent.at(-1).body, {itemId: 5977, inventoryIndex: 5, dropEnchant: true});
});

test('換方案：只換 1～4 格時別的格不動；離開頁面後不再畫、不再送', async () => {
  const {model, sent, draws} = rig(); const set = worn([1, 5915], [5, 777]);
  model.page(page({owned: OWN, worn: worn([2, 5912], [6, 888]), cabinets: [[2, set]]}));
  const one = model.apply(2, {costumeOnly: true}); assert.deepEqual(model.view().worn, worn([1, 5915], [6, 888])); assert.equal(model.view().src, 2);
  const two = model.wear(1, 5977); await flush(); const before = draws(); model.close(); await flush();
  assert.deepEqual([await one, await two], [{ok: false, reason: null}, {ok: false, reason: null}]); assert.deepEqual([sent.length, draws()], [1, before]);
  assert.deepEqual(await model.wear(1, 5915), {ok: false, reason: null}); assert.equal(sent.length, 1);
});
