// G8L-211 chat room P1 (Web): the /api/social action chatroom rules, its Dashboard wiring, the feed's room channel and the
// room-event / sound rules (ops/ro-stack/dashboard/chat-room-contract.mjs). Expected values come from Native's own contract
// (docs/g211/native-contract/persistent_agent_commands.json social_chatroom_*: title 1..36 bytes, password 0..8, limit 1..20),
// Native's event shapes (persistent_agent_chatroom.hpp chat_event / member_event, REPORT g211-chatroom-p0 §7) and the user's
// 12/08 sound rule (someone else entering / leaving; never one's own). G211_ROOM_CONTRACT_MUTANT=<name> runs one in-memory mutant.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const CONTRACT = new URL('../ops/ro-stack/dashboard/chat-room-contract.mjs', import.meta.url);
export const MUTANTS = Object.freeze({
  'title-bytes-off-by-one': ['return bytes(text) > max ?', 'return bytes(text) > max + 1 ?'],
  'title-empty-allowed': ["if (!text) return emptyOk ? null : 'CHATROOM_TITLE_EMPTY';", "if (!text) return null;"],
  'control-allowed': ['if (control.test(text)) return', 'if (false && control.test(text)) return'],
  'limit-upper-open': ['body.limit > CHATROOM_LIMIT_MAX)', 'body.limit > CHATROOM_LIMIT_MAX + 1)'],
  'limit-lower-open': ['body.limit < 1 ||', 'body.limit < 0 ||'],
  'public-not-checked': ["if (typeof body.public !== 'boolean') throw", "if (false) throw"],
  'chatid-zero-allowed': ['body.chatId <= 0 ||', 'body.chatId < 0 ||'],
  'chatid-wide': ['body.chatId > 0xffffffff)', 'body.chatId > 0x1ffffffff)'],
  'op-proto': ['!Object.hasOwn(OPS, body.op)', '!(body.op in OPS)'],
  'identity-allowed': ['if (identityFields.some((key) => Object.hasOwn(body, key)))', 'if (false)'],
  'leave-password-allowed': ["if (Object.hasOwn(body, 'password')) throw", "if (false) throw"],
  'password-unchecked': ['const refusal = chatroomTextRefusal(body.password, CHATROOM_PASS_MAX_BYTES, true);', 'const refusal = null;'],
  'title-untrimmed': ["body.title.trim() : body.title", "body.title : body.title"],
  'capability-ignored': ['if (!capability.outbound) {', 'if (false) {'],
  'no-rate-limit': ["enforceRateLimit(account.accountId, 'chatroom');", ''],
  'field-zero-id': ['value.chatId <= 0) return null;', 'value.chatId < 0) return null;'],
  'field-owner-truthy': ['owner: value.owner === true', 'owner: Boolean(value.owner)'],
  'event-any-chat': ["(entry?.type === 'chat' && entry.channel === 'chatroom')", "entry?.type === 'chat'"],
  'sound-self': ["if (entry?.type !== 'chatroom' || entry.self === true) return null;", "if (entry?.type !== 'chatroom') return null;"],
  'sound-kick-silent': ["entry.kind === 'exit' || entry.kind === 'kick' ? 'leave'", "entry.kind === 'exit' ? 'leave'"],
  'sound-owner-rings': ["if (entry.kind === 'enter') return 'enter';", "if (entry.kind === 'enter' || entry.kind === 'owner') return 'enter';"],
});
const mutant = process.env.G211_ROOM_CONTRACT_MUTANT;
if (mutant) {
  const [from, to] = MUTANTS[mutant] ?? (() => { throw new Error(`unknown mutant ${mutant}`); })();
  const source = readFileSync(CONTRACT, 'utf8');
  if (source.split(from).length !== 2) throw new Error(`mutation anchor: ${from}`);
  registerHooks({ load(url, context, next) {
    return url === CONTRACT.href ? { format: 'module', source: source.replace(from, () => to), shortCircuit: true } : next(url, context);
  } });
}
const C = await import(CONTRACT.href);
const { selectPublicChatFeed } = await import('../ops/ro-stack/dashboard/public-chat-contract.mjs');
const { ownershipActionsFrom, COMMAND_TABLE } = await import('../ops/ro-stack/command-table.mjs');

const ID = '11111111-2222-4333-8444-555555555555';
const norm = (body) => C.normalizeChatroomRequest(body, () => ID);
const code = (body) => { try { norm(body); return 'OK'; } catch (error) { return error.code; } };
const create = (extra = {}) => ({ action: 'chatroom', op: 'create', title: '收 傑勒比', limit: 20, public: true, ...extra });
// Inputs per parameter: absent / null / undefined / 0 / '' / false / prototype keys (M70).
const ODD = [null, undefined, 0, '', false, 'toString', '__proto__', 'constructor'];

test('create: Native payload exactly (title trimmed, limit, public, password only when given)', () => {
  assert.deepEqual(norm(create({ title: '  一起聊天  ' })), { commandId: ID, action: 'social_chatroom_create', payload: { title: '一起聊天', limit: 20, public: true } });
  assert.deepEqual(norm(create({ public: false, password: 'abc12345', limit: 2 })).payload, { title: '收 傑勒比', limit: 2, public: false, password: 'abc12345' });
  assert.deepEqual(norm(create({ password: '' })).payload, { title: '收 傑勒比', limit: 20, public: true });
  assert.equal(norm(create({ commandId: ID.toUpperCase() })).commandId, ID);
});

test('create: title 1..36 UTF-8 bytes, no control byte (rAthena CHATROOM_TITLE_SIZE)', () => {
  assert.equal(code(create({ title: '一'.repeat(12) })), 'OK'); // 36 bytes
  assert.equal(code(create({ title: '一'.repeat(12) + 'a' })), 'CHATROOM_TITLE_TOO_LONG'); // 37
  assert.equal(code(create({ title: 'a'.repeat(36) })), 'OK');
  assert.equal(code(create({ title: '   ' })), 'CHATROOM_TITLE_EMPTY');
  assert.equal(code(create({ title: 'a\u0007b' })), 'CHATROOM_TEXT_CONTROL_CHARACTER');
  assert.equal(code(create({ title: 'a\u007fb' })), 'CHATROOM_TEXT_CONTROL_CHARACTER');
  const absent = create(); delete absent.title;
  assert.equal(code(absent), 'CHATROOM_REQUEST_INVALID');
  for (const title of ODD.filter((value) => typeof value !== 'string')) assert.equal(code(create({ title })), 'CHATROOM_REQUEST_INVALID', String(title));
  assert.equal(code(create({ title: '' })), 'CHATROOM_TITLE_EMPTY');
  for (const title of ['toString', '__proto__', 'constructor']) assert.equal(code(create({ title })), 'OK', title); // plain text
});

test('create: limit an integer 1..20, public a boolean', () => {
  for (const limit of [1, 2, 4, 8, 12, 20]) assert.equal(code(create({ limit })), 'OK', String(limit));
  for (const limit of [...ODD, 21, -1, 1.5, '20', 2 ** 53]) assert.equal(code(create({ limit })), 'CHATROOM_LIMIT_INVALID', String(limit));
  const noLimit = create(); delete noLimit.limit;
  assert.equal(code(noLimit), 'CHATROOM_LIMIT_INVALID');
  for (const value of [...ODD.filter((v) => v !== false), 'true', 1]) assert.equal(code(create({ public: value })), 'CHATROOM_REQUEST_INVALID', String(value));
  const noPublic = create(); delete noPublic.public;
  assert.equal(code(noPublic), 'CHATROOM_REQUEST_INVALID');
});

test('password: 0..8 bytes, text only, never on leave', () => {
  assert.equal(code(create({ public: false, password: '12345678' })), 'OK');
  assert.equal(code(create({ public: false, password: '123456789' })), 'CHATROOM_PASSWORD_TOO_LONG');
  assert.equal(code(create({ public: false, password: '密碼一' })), 'CHATROOM_PASSWORD_TOO_LONG'); // 9 bytes
  assert.equal(code(create({ password: 'a\nb' })), 'CHATROOM_TEXT_CONTROL_CHARACTER');
  for (const password of [null, 0, false, 12]) assert.equal(code(create({ password })), 'CHATROOM_REQUEST_INVALID', String(password));
  assert.equal(code({ action: 'chatroom', op: 'join', chatId: 5, password: '123456789' }), 'CHATROOM_PASSWORD_TOO_LONG');
  assert.equal(code({ action: 'chatroom', op: 'leave', password: '' }), 'CHATROOM_REQUEST_INVALID');
});

test('join and leave payloads', () => {
  assert.deepEqual(norm({ action: 'chatroom', op: 'join', chatId: 150000 }), { commandId: ID, action: 'social_chatroom_join', payload: { chatId: 150000 } });
  assert.deepEqual(norm({ action: 'chatroom', op: 'join', chatId: 0xffffffff, password: 'pw' }).payload, { chatId: 0xffffffff, password: 'pw' });
  for (const chatId of [...ODD, -1, 1.5, '5', 2 ** 32]) assert.equal(code({ action: 'chatroom', op: 'join', chatId }), 'CHATROOM_REQUEST_INVALID', String(chatId));
  assert.equal(code({ action: 'chatroom', op: 'join' }), 'CHATROOM_REQUEST_INVALID');
  assert.deepEqual(norm({ action: 'chatroom', op: 'leave' }), { commandId: ID, action: 'social_chatroom_leave', payload: {} });
});

test('request shape: action, op, identity fields, command id', () => {
  for (const op of [...ODD, 'kick', 'CREATE', 'hasOwnProperty']) assert.equal(code({ action: 'chatroom', op }), 'CHATROOM_REQUEST_INVALID', String(op));
  assert.equal(code({ action: 'chatroom' }), 'CHATROOM_REQUEST_INVALID');
  for (const body of [null, undefined, 0, '', false, [], 'chatroom', { action: 'chat', op: 'leave' }, { op: 'leave' }])
    assert.equal(code(body), 'CHATROOM_REQUEST_INVALID', JSON.stringify(body));
  for (const key of ['accountId', 'charId', 'characterId', 'sender', 'senderCharId'])
    assert.equal(code({ action: 'chatroom', op: 'leave', [key]: 1 }), 'CHAT_IDENTITY_FIELD_FORBIDDEN', key);
  for (const commandId of ['x', '', 0, false, null]) assert.equal(code({ action: 'chatroom', op: 'leave', commandId }), 'invalid_command_id', String(commandId));
});

test('submit: actor rule, social rate limit, one session-bound PA command', async () => {
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const calls = [];
  const make = (capability) => C.createChatroomSubmit({
    readCapability: async () => capability, enforceRateLimit: (accountId, key) => calls.push(['rate', accountId, key]),
    queueCommand: async (account, charId, command, payload) => { calls.push(['queue', charId, command, payload]); return { commandId: command.commandId, status: 'QUEUED' }; },
    newCommandId: () => ID, HttpError, serverAgentOwner: 'SERVER_AGENT',
  });
  const account = { accountId: 9, characterId: '150001' };
  const out = await make({ outbound: true, stateRow: { revision: 41 } })(account, create({ limit: 8 }));
  assert.deepEqual(out, { commandId: ID, status: 'QUEUED', transport: 'persistent_agent_command' });
  assert.deepEqual(calls, [['rate', 9, 'chatroom'], ['queue', 150001, { action: 'social_chatroom_create', commandId: ID, expectedRevision: 41 }, { title: '收 傑勒比', limit: 8, public: true }]]);
  calls.length = 0;
  await assert.rejects(make({ outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' })(account, create()), (error) => error.status === 409 && error.message === 'CHAT_CHARACTER_OFFLINE');
  await assert.rejects(make({ outbound: false, reason: 'CAPABILITY_NOT_NATIVE', stateRow: { controlOwner: 'OPENKORE' } })(account, create()),
    (error) => error.message === 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
  await assert.rejects(make({ outbound: true, stateRow: { revision: 1 } })(account, create({ title: '' })), (error) => error.code === 'CHATROOM_TITLE_EMPTY');
  assert.deepEqual(calls, [], 'nothing is rate-counted or queued for a refusal');
});

test('chatroom field: Native {chatId,title,limit,users,public,owner} or no room', () => {
  assert.deepEqual(C.chatroomField({ chatId: 7, title: 'T', limit: 8, users: 2, public: false, owner: true }), { chatId: 7, title: 'T', limit: 8, users: 2, public: false, owner: true });
  assert.equal(C.chatroomField({ chatId: 7, title: 'T', limit: 8, users: 2, public: true, owner: 1 }).owner, false);
  for (const value of [...ODD, {}, { chatId: 0 }, { chatId: -3 }, { chatId: '7' }, []]) assert.equal(C.chatroomField(value), null, JSON.stringify(value));
});

test('room events leave the feed; sounds ring for someone else entering or leaving only', () => {
  const room = [{ type: 'chat', channel: 'chatroom', sender: 'A', message: 'x', at: 1, chatId: 7 }, { type: 'chatroom', kind: 'enter', chatId: 7, name: 'A', self: false }];
  const feed = [{ type: 'chat', channel: 'public', sender: 'A', message: 'x', at: 1 }, { type: 'emotion' }, { type: 'chat', channel: 'party' }, null, undefined, {}];
  for (const entry of room) assert.equal(C.isChatroomEvent(entry), true);
  for (const entry of feed) assert.equal(C.isChatroomEvent(entry), false, JSON.stringify(entry));
  const ring = (kind, self = false) => C.chatroomSound({ type: 'chatroom', kind, chatId: 7, name: 'A', self });
  assert.deepEqual(['enter', 'exit', 'kick', 'owner', 'member', 'status', 'close'].map((kind) => ring(kind)), ['enter', 'leave', 'leave', null, null, null, null]);
  assert.deepEqual(['enter', 'exit', 'kick'].map((kind) => ring(kind, true)), [null, null, null]);
  for (const entry of [...feed, room[0]]) assert.equal(C.chatroomSound(entry), null);
  assert.deepEqual(C.CHATROOM_SOUNDS, { enter: 'ui_button_original.wav', leave: '버튼소리_.wav' });
});

test('feed: the sender\'s own room line (receipt scope chat_room) is channel chatroom; area lines stay public', () => {
  const receipt = (n, scope, recipients) => [`0000000${n}-0000-4000-8000-000000000000`, 150001, 1000 + n, JSON.stringify({
    schema: 'pa-public-chat-v1', channel: 'public', scope, authority: 'rathena.clif_GlobalMessage', charId: 150001, accountId: 9,
    sender: 'Me', map: 'prontera', message: `m${n}`, recipients }), 'social_public'];
  const out = selectPublicChatFeed([receipt(1, 'area', [150002]), receipt(2, 'chat_room', [150002])], 150001, null);
  assert.deepEqual(out.events.map((e) => [e.message, e.channel, e.own]), [['m1', 'public', true], ['m2', 'chatroom', true]]);
  assert.deepEqual(selectPublicChatFeed([receipt(2, 'chat_room', [150002])], 150002, null).events, [], 'other members read room lines from Native, not receipts');
});

test('wiring: command table row, gate log, Dashboard route and queue (server-built only)', () => {
  const row = COMMAND_TABLE.find((entry) => entry.id === 'social.chatroom');
  assert.equal(row.path, '/api/social');
  assert.deepEqual(row.match, { action: 'chatroom' });
  assert.deepEqual(new Set(row.native), C.CHATROOM_ACTIONS);
  // The browser's ownership route cannot name them (only submitChatroom builds them).
  const ownership = ownershipActionsFrom({ AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), VOICE_ACTION: 'v' });
  for (const action of C.CHATROOM_ACTIONS) assert.equal(ownership.includes(action), false, action);
  const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.match(dashboard, /body\?\.action === 'chatroom' \? submitChatroom : submitPublicChat/);
  assert.match(dashboard, /const submitChatroom = createChatroomSubmit\(\{ readCapability: readPublicChatCapability, enforceRateLimit: enforceSocialRateLimit, queueCommand: queueOwnershipCommand,/);
  assert.match(dashboard, /if \(!ownershipActions\.has\(action\) && !\(serverResolvedPayload && \(action === 'hunt' \|\| action\.startsWith\('social_chatroom_'\)\)\)\)/);
  assert.match(dashboard, /escapePayload: [^\n]*\|\| action\.startsWith\('social_chatroom_'\) \}\);/);
  const gate = readFileSync(new URL('../ops/ro-stack/command-gate.mjs', import.meta.url), 'utf8');
  assert.match(gate, /\.\.\.EMOTION_ACTIONS, \.\.\.CHATROOM_ACTIONS, \.\.\.GACHA_ACTIONS/);
});
