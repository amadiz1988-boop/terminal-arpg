// G8L-289 時裝圖鑑在網頁伺服器這一段：七個指令怎麼進來、結果帶不帶收據、進圖鑑那一份內容怎麼到頁面。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {COMMAND_TABLE, WARDROBE_ACTIONS as TABLE_ACTIONS, ownershipActionsFrom} from '../ops/ro-stack/command-table.mjs';
import {STATIC_RECEIPT_ACTIONS} from '../ops/ro-stack/command-result-push.mjs';
import {WARDROBE_ACTIONS, parseWardrobe, wardrobePayload} from '../ops/ro-stack/dashboard/wardrobe-contract.mjs';
import {costumeSlots, COSTUME_COUNT} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';
import {serviceWindowEvent, attachServiceWindowPush} from '../ops/ro-stack/persistent-agent/service-window-push.mjs';
import {SERVICE_KINDS, parseServiceEntryReceipt} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {entryFactoryFor} from './g211-tt/entries.mjs';

const pushes = JSON.parse(readFileSync(new URL('./fixtures/g289-wardrobe-pushes.json', import.meta.url), 'utf8'));
const server = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const snapshot = pushes.page.find(entry => entry.snapshot).snapshot, CID = snapshot.charId;
const event = (extra = {}) => ({type: 'svcsnap', cid: CID, epoch: 'e1', serviceKind: 'WARDROBE', sid: 1, rev: snapshot.revision, gen: 1, ts: 1, body: snapshot, ...extra});

test('七個指令：指令表、可用清單、收據清單、開關都是同一份', () => {
  assert.deepEqual([...TABLE_ACTIONS], [...WARDROBE_ACTIONS]);
  const open = ownershipActionsFrom({AUCTION_ACTIONS: {}, CHAT_ACTIONS: [], VOICE_ACTION: 'v'});
  for (const action of WARDROBE_ACTIONS) {
    const rows = COMMAND_TABLE.filter(row => row.native === action); assert.equal(rows.length, 1, action);
    assert.deepEqual([rows[0].stopFarm, rows[0].entry.gate, rows[0].flow], [false, true, 'F189']); assert.ok(open.includes(action)); assert.ok(STATIC_RECEIPT_ACTIONS.includes(action));
  }
  assert.match(server, /'portable_transact',\n {2}\.\.\.WARDROBE_ACTIONS,\n {2}'run_server_command'/, '營運開關關掉時一起擋下');
});

test('進圖鑑：3,243 件的整份內容一次到頁面，照 Native 的樣子', () => {
  const frame = serviceWindowEvent(event(), 15000);
  assert.deepEqual(frame, {type: 'service', cid: CID, epoch: 'e1', serviceKind: 'WARDROBE', sid: 1, window: {consistent: true, charId: CID, accountId: snapshot.accountId, revision: snapshot.revision, wardrobe: snapshot.wardrobe}});
  assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 6000, `${Buffer.byteLength(JSON.stringify(frame))} 位元組`); assert.ok(parseWardrobe(frame.window.wardrobe));
  const lost = {type: 'service', cid: CID, epoch: 'e1', serviceKind: 'WARDROBE', sid: 1, lost: true};
  assert.deepEqual(serviceWindowEvent(event({body: undefined, lost: 9}), 15000), lost); assert.deepEqual(serviceWindowEvent(event({cid: 9}), 15000), {...lost, cid: 9});
  assert.deepEqual(serviceWindowEvent(event({body: {...snapshot, wardrobe: {...snapshot.wardrobe, worn: [1]}}}), 15000), lost); assert.deepEqual(serviceWindowEvent(event({body: {...snapshot, wardrobe: undefined}}), 15000), lost);
});

test('沒有人看就不送', () => {
  let listener; const sent = [], byCharacter = new Map();
  attachServiceWindowPush({relay: {onEvent: fn => { listener = fn; }}, broker: {byCharacter, publish: frame => sent.push(frame)}, maxAgeMs: 15000, log() {}});
  listener(event()); assert.equal(sent.length, 0); byCharacter.set(CID, new Set([1])); listener(event()); assert.equal(sent.length, 1);
});

test('入口：收據要是世界樹那位時裝 NPC', () => {
  assert.ok(SERVICE_KINDS.includes('WARDROBE')); const {receipt} = pushes.page.find(entry => entry.command?.action === 'service_enter').command;
  assert.ok(parseServiceEntryReceipt(receipt)); assert.equal(parseServiceEntryReceipt({...receipt, npcName: 'G8L_HubGacha'}), null);
});

test('每個原因都有中文，沒有英文代碼', () => {
  const codes = new Set(Object.values(pushes).flat().map(entry => entry?.command?.reasonCode).filter(Boolean)); assert.ok(codes.size >= 12, [...codes].join());
  for (const code of [...codes, 'WARDROBE_SAVE_FULL', 'WARDROBE_SAVE_FAILED', 'ALREADY_REGISTERED', 'class_restricted']) { const text = ReasonText.known(code, 'wardrobe'); assert.match(text ?? '', /^[^A-Za-z]*[一-鿿][^A-Za-z]*$/, code); }
});

test('部位表：3,243 件，不是時裝的沒有部位', () => {
  assert.equal(COSTUME_COUNT, 3243); const {owned} = parseWardrobe(snapshot.wardrobe); let seen = 0;
  for (const [page, bits] of owned) for (let at = 0; at < 63; at += 1) if (bits >> BigInt(at) & 1n) { seen += 1; assert.ok(costumeSlots(page * 63 + at).length > 0); }
  assert.equal(seen, 3243); assert.deepEqual([costumeSlots(5915), costumeSlots(19503), costumeSlots(501)], [[1], [1, 2, 3], []]);
});

test('錄下來的每一個指令，網頁送的內容和當時 Native 收的一樣', () => {
  let same = 0;
  for (const {send, body} of [...pushes.main, ...pushes.off]) if (WARDROBE_ACTIONS.includes(send)) { const payload = wardrobePayload(send, body); if (payload) { assert.deepEqual(payload, body); same += 1; } }
  assert.ok(same > 25); assert.equal(typeof entryFactoryFor(COMMAND_TABLE.find(row => row.id === 'wardrobe.wear')), 'function');
});
