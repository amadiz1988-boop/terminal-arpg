import { dashboardSourceWithReadRoutes } from './lib/dashboard-source.mjs';
import { commandWriteGrant, enqueueCommand, withRegisteredCommand } from './fixtures/command-gate-runtime.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CHAT_ACTIONS, PUBLIC_CHAT_ACTION, PUBLIC_CHAT_EMPTY_CURSOR, PublicChatError, PARTY_CHAT_ACTION, PARTY_CHAT_NATIVE_RECEIPT, WHISPER_CHAT_NATIVE_RECEIPT,
  GLOBAL_CHAT_ACTION, GLOBAL_CHAT_NATIVE_RECEIPT, enabledChatActions, globalChatCapability,
  GUILD_CHAT_ACTION, GUILD_CHAT_NATIVE_RECEIPT, guildChatCapability,
  normalizePublicChatRequest, partyChatCapability, publicChatCapability, parsePublicChatReceipt,
  publicChatVisible, selectPublicChatFeed, decodePublicChatCursor, whisperChatCapability,
} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { readSocialFeed } from '../ops/ro-stack/persistent-agent/system-message-read-model.mjs';
import { createPushReadModel, createConnectionChatCache, restrictChatCapability } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { EMOTION_ACTIONS, emotionCapability } from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';

// G8L-71 authoritative Player public chat (+ G8L-241 whisper): pure contract + extracted route code.
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const id = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const fixedId = () => id(9);
const rejects = (fn, status, code) => assert.throws(fn, (e) => e instanceof PublicChatError && e.statusCode === status && e.code === code);
const receipt = (over = {}) => JSON.stringify({ schema: 'pa-public-chat-v1', channel: 'public', scope: 'area',
  accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER', map: 'g8l_hub', x: 50, y: 50, range: 9,
  message: 'hello hub', recipients: [150200], addressedCount: 1, recipientsTruncated: false,
  authority: 'rathena.clif_GlobalMessage', ...over });
const row = (n, at, over = {}, charId = 150105) => [id(n), String(charId), String(at), receipt(over)];
const whisperReceipt = (over = {}) => JSON.stringify({ schema: 'pa-whisper-chat-v1', channel: 'whisper', scope: 'whisper',
  accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER', map: 'g8l_hub', target: 'Alice', targetCharId: 150200,
  message: 'psst', recipients: [150200], authority: 'rathena.clif_wis_message', ...over });
const wrow = (n, at, over = {}, charId = 150105) => [id(n), String(charId), String(at), whisperReceipt(over), 'social_whisper'];
// G8L-239: mirrors Native global_chat_receipt (no recipient list).
const globalReceipt = (over = {}) => JSON.stringify({ schema: 'pa-global-chat-v1', channel: 'global', scope: 'server',
  accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER', map: 'g8l_hub', x: 50, y: 50, message: 'hello world',
  mapServerUsers: 3, serverUsers: 7, authority: 'rathena.intif_broadcast2', ...over });
const globalRow = (n, at, over = {}, charId = 150105) => [id(n), String(charId), String(at), globalReceipt(over), 'social_global'];
const partyReceipt = (over = {}) => receipt({ schema: 'pa-party-chat-v1', channel: 'party', scope: 'party', partyId: 77,
  authority: 'rathena.party_send_message', message: 'hello party', recipients: [150200], ...over });
const partyRow = (n, at, over = {}, charId = 150105) => [id(n), String(charId), String(at), partyReceipt(over), 'social_party'];
// G8L-251: exactly the fields Native guild_chat_receipt (pa-guild-chat-v1) writes.
const guildReceipt = (over = {}) => JSON.stringify({ schema: 'pa-guild-chat-v1', channel: 'guild', scope: 'guild',
  authority: 'rathena.guild_send_message', guildId: 77, accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER',
  map: 'g8l_hub', message: 'hello guild', recipients: [150105, 150200], ...over });
const guildRow = (n, at, over = {}, charId = 150105) => [id(n), String(charId), String(at), guildReceipt(over), 'social_guild'];

await check('outbound_valid_request_normalized', () => {
  assert.deepEqual(normalizePublicChatRequest({ action: 'chat', channel: 'public', message: ' hi ' }, fixedId),
    { message: 'hi', commandId: id(9), channel: 'public', action: 'social_public', target: null });
  assert.equal(normalizePublicChatRequest({ action: 'chat', message: 'x', commandId: id(3).toUpperCase() }, fixedId).commandId, id(3));
});
await check('spoofed_identity_fields_rejected', () => {
  for (const key of ['accountId', 'charId', 'characterId', 'actor', 'sender', 'account', 'char', 'senderCharId'])
    rejects(() => normalizePublicChatRequest({ action: 'chat', message: 'x', [key]: 1 }, fixedId), 422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
});
await check('unsupported_channel_and_actions_501', () => {
  for (const body of [{ action: 'chat', channel: 'party', message: 'x' }, { action: 'chat', channel: 'whisper', message: 'x' },
    { action: 'chat', channel: 'toString', message: 'x' }, { action: 'emotion', emotionId: 1 }, { action: 'voice' }])
    rejects(() => normalizePublicChatRequest(body, fixedId), 501, 'CAPABILITY_NOT_NATIVE');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', target: 'Alice', message: 'x' }, fixedId, false),
    501, 'CAPABILITY_NOT_NATIVE');
});
await check('whisper_request_names_validated_target', () => {
  assert.equal(WHISPER_CHAT_NATIVE_RECEIPT, true);
  assert.deepEqual(normalizePublicChatRequest({ action: 'chat', channel: 'private', target: ' Alice ', message: ' hi ' }, fixedId, true),
    { message: 'hi', commandId: id(9), channel: 'private', action: 'social_whisper', target: 'Alice' });
  assert.equal(normalizePublicChatRequest({ action: 'chat', channel: 'private', target: '字'.repeat(7), message: 'x' }, fixedId, true).target, '字'.repeat(7));
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', message: 'x' }, fixedId, true), 422, 'CHAT_TARGET_REQUIRED');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', target: '  ', message: 'x' }, fixedId, true), 422, 'CHAT_TARGET_REQUIRED');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', target: 'a\u0000b', message: 'x' }, fixedId, true), 422, 'CHAT_TARGET_INVALID');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', target: '字'.repeat(8), message: 'x' }, fixedId, true), 422, 'CHAT_TARGET_INVALID');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'public', target: 'Alice', message: 'x' }, fixedId, true), 422, 'CHAT_TARGET_FORBIDDEN');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', target: 'Alice', message: '@kick' }, fixedId, true), 422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'private', target: 'Alice', message: 'x', senderCharId: 1 }, fixedId, true), 422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  assert.deepEqual([...CHAT_ACTIONS].sort(), ['social_global', 'social_guild', 'social_party', 'social_public', 'social_whisper']);
  // G8L-211 chat p2 (user 12/06): global is open by default (GLOBAL_CHAT_NATIVE_RECEIPT), so it joins the default feed.
  assert.deepEqual(enabledChatActions(false), ['social_public', 'social_global']);
  assert.deepEqual(enabledChatActions(false, false, false), ['social_public']);
});
await check('whisper_capability_fail_closed_without_native_receipt', () => {
  const stateRow = { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 7 };
  const input = { accountId: 2000163, charId: 150105, stateRow, liveStatus: { fresh: true, resident: true } };
  assert.deepEqual(whisperChatCapability(input, true), { outbound: true, inbound: true, reason: null });
  assert.deepEqual(whisperChatCapability(input, false), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  assert.equal(whisperChatCapability({ ...input, liveStatus: null }, true).reason, 'CHAT_CHARACTER_OFFLINE');
});
await check('whisper_receipt_exact_and_only_participants_see_it', () => {
  const e = parsePublicChatReceipt(wrow(1, 1000));
  assert.equal(e.channel, 'private');
  assert.equal(e.target, 'Alice');
  assert.equal(publicChatVisible(e, 150105), true);
  assert.equal(publicChatVisible(e, 150200), true);
  assert.equal(publicChatVisible(e, 150300), false);
  for (const bad of [{ schema: 'pa-public-chat-v1' }, { channel: 'public' }, { scope: 'area' }, { authority: 'rathena.clif_GlobalMessage' },
    { target: '' }, { targetCharId: 0 }, { recipients: [150200, 150300] }, { recipients: [150300] }, { recipients: [] }, { charId: 1 }])
    assert.equal(parsePublicChatReceipt(wrow(1, 1000, bad)), null);
  // A public receipt cannot be read as a whisper and vice versa.
  assert.equal(parsePublicChatReceipt([...row(1, 1000)].slice(0, 4).concat('social_whisper')), null);
  assert.equal(parsePublicChatReceipt(wrow(1, 1000).slice(0, 4)), null);
  assert.equal(parsePublicChatReceipt([...wrow(1, 1000)].slice(0, 4).concat('social_party')), null);
  const viewers = (viewer) => selectPublicChatFeed([wrow(1, 1000), row(2, 2000)], viewer, null, 120, true).events;
  assert.deepEqual(viewers(150300).map((e) => e.commandId), []);
  const recipient = viewers(150200);
  assert.deepEqual(recipient.map((e) => [e.channel, e.own, e.target ?? null]), [['private', false, 'Alice'], ['public', false, null]]);
  assert.equal(recipient.every((e) => !('recipients' in e) && !('targetCharId' in e) && !('senderCharId' in e)), true);
  assert.deepEqual(viewers(150105).map((e) => [e.channel, e.own]), [['private', true], ['public', true]]);
  assert.deepEqual(selectPublicChatFeed([wrow(1, 1000)], 150200, null, 120, false).events, []);
});
await check('sanitization_matches_native_policy', () => {
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: '   ' }, fixedId), 422, 'CHAT_MESSAGE_EMPTY');
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: 'a\u0007b' }, fixedId), 422, 'CHAT_MESSAGE_CONTROL_CHARACTER');
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: '@item 501' }, fixedId), 422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: '/w x' }, fixedId), 422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  assert.equal(normalizePublicChatRequest({ action: 'chat', message: '字'.repeat(26) }, fixedId).message.length, 26);
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: '字'.repeat(27) }, fixedId), 422, 'CHAT_MESSAGE_TOO_LONG');
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: 'a'.repeat(81) }, fixedId), 422, 'CHAT_MESSAGE_TOO_LONG');
  rejects(() => normalizePublicChatRequest({ action: 'chat', message: 'x', commandId: 'nope' }, fixedId), 422, 'invalid_command_id');
  rejects(() => normalizePublicChatRequest(null, fixedId), 422, 'CHAT_REQUEST_INVALID');
});
await check('capability_requires_own_resident_server_agent', () => {
  const stateRow = { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 7 };
  const live = { fresh: true, resident: true };
  assert.deepEqual(publicChatCapability({ accountId: 2000163, charId: 150105, stateRow, liveStatus: live }), { outbound: true, reason: null });
  const expect = (patch, reason, liveStatus = live) => assert.equal(publicChatCapability({ accountId: 2000163, charId: 150105,
    stateRow: patch === null ? null : { ...stateRow, ...patch }, liveStatus }).reason, reason);
  expect(null, 'CHAT_ACTOR_UNAVAILABLE');
  expect({ accountId: 1 }, 'CHAT_ACTOR_UNAVAILABLE');
  expect({ charId: 1 }, 'CHAT_ACTOR_UNAVAILABLE');
  expect({ controlOwner: 'OPENKORE' }, 'CAPABILITY_NOT_NATIVE');
  expect({ agentEnabled: false }, 'CAPABILITY_NOT_NATIVE');
  expect({ revision: NaN }, 'CHAT_REVISION_UNAVAILABLE');
  expect({}, 'CHAT_CHARACTER_OFFLINE', { fresh: false, resident: true });
  expect({}, 'CHAT_CHARACTER_OFFLINE', { fresh: true, resident: false });
  expect({}, 'CHAT_CHARACTER_OFFLINE', null);
});
await check('receipt_parse_exact_identity', () => {
  const e = parsePublicChatReceipt(row(1, 1000));
  assert.equal(e.senderCharId, 150105);
  assert.equal(e.sender, 'TEST_PLAYER');
  assert.equal(e.map, 'g8l_hub');
  assert.equal(e.message, 'hello hub');
  for (const bad of [{ schema: 'x' }, { channel: 'map' }, { charId: 1 }, { authority: 'web' }, { recipients: ['a'] },
    { message: '' }, { scope: 'global' }, { map: '../x' }])
    assert.equal(parsePublicChatReceipt(row(1, 1000, bad)), null);
  assert.equal(parsePublicChatReceipt([id(1), '150105', '1000', 'not json']), null);
  assert.equal(parsePublicChatReceipt(['x', '150105', '1000', receipt()]), null);
});
await check('voice_or_legacy_entries_cannot_masquerade_as_text', () => {
  const legacy = JSON.stringify({ at: 1, type: 'chat', sender: 'TEST_PLAYER', channel: 'public', message: 'fake' });
  const voice = JSON.stringify({ at: 1, type: 'voice', sender: 'TEST_PLAYER', voiceId: 'v1', message: '' });
  assert.equal(parsePublicChatReceipt([id(1), '150105', '1', legacy]), null);
  assert.equal(parsePublicChatReceipt([id(1), '150105', '1', voice]), null);
});
await check('visibility_follows_native_recipients', () => {
  const e = parsePublicChatReceipt(row(1, 1000));
  assert.equal(publicChatVisible(e, 150105), true);
  assert.equal(publicChatVisible(e, 150200), true);
  assert.equal(publicChatVisible(e, 150300), false);
  const room = parsePublicChatReceipt(row(2, 1000, { scope: 'chat_room', recipients: [150200] }));
  assert.equal(publicChatVisible(room, 150200), false);
  assert.equal(publicChatVisible(room, 150105), true);
});
await check('feed_dedupe_order_cursor_and_no_recipient_leak', () => {
  const rows = [row(3, 3000), row(1, 1000), row(2, 1000), row(1, 1000), row(4, 4000, { recipients: [999] }, 150400)];
  const first = selectPublicChatFeed(rows, 150200, null);
  assert.equal(first.reset, true);
  assert.deepEqual(first.events.map((e) => e.commandId), [id(1), id(2), id(3)]);
  assert.equal(first.events.every((e) => !('recipients' in e) && !('senderCharId' in e)), true);
  assert.equal(first.events[0].own, false);
  const delta = selectPublicChatFeed([...rows, row(5, 5000)], 150200, first.cursor);
  assert.equal(delta.reset, false);
  assert.deepEqual(delta.events.map((e) => e.commandId), [id(5)]);
  const idle = selectPublicChatFeed(rows, 150200, delta.cursor);
  assert.deepEqual(idle.events, []);
  assert.equal(idle.cursor, delta.cursor);
  const empty = selectPublicChatFeed([], 150200, null);
  assert.equal(empty.cursor, PUBLIC_CHAT_EMPTY_CURSOR);
  assert.notEqual(decodePublicChatCursor(empty.cursor), null);
  const own = selectPublicChatFeed(rows, 150105, null);
  assert.equal(own.events.every((e) => e.own), true);
  const bounded = selectPublicChatFeed(Array.from({ length: 150 }, (_, i) => row(i + 10, 10000 + i)), 150200, null);
  assert.equal(bounded.events.length, 120);
  assert.equal(bounded.events[0].commandId, id(40));
});

// G8L-239 global chat; G8L-211 chat p2 (user 12/06): open by default (production Native bd2c8188 writes
// pa-global-chat-v1), PA_NATIVE_GLOBAL_CHAT_ENABLED=0 closes it in both directions.
const liveInput = { accountId: 2000163, charId: 150105, liveStatus: { fresh: true, resident: true },
  stateRow: { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 7 } };
await check('global_open_by_default_and_fail_closed_when_flag_off', () => {
  assert.equal(GLOBAL_CHAT_NATIVE_RECEIPT, true); // CI never sets PA_NATIVE_GLOBAL_CHAT_ENABLED=0.
  assert.deepEqual(enabledChatActions(), ['social_public', 'social_whisper', 'social_global']); // G8L-257: whisper receipt flag is on
  assert.deepEqual(enabledChatActions(false, false, '1'), ['social_public']);
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'global', message: 'x' }, fixedId, true, false, false), 501, 'CAPABILITY_NOT_NATIVE');
  assert.deepEqual(globalChatCapability(liveInput, false), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  assert.equal(globalChatCapability(liveInput).inbound, true);
  assert.deepEqual(selectPublicChatFeed([globalRow(1, 1000)], 150200, null, undefined, true, false, false).events, []);
  // Both Native forms: production main chat (intif_broadcast2) and the chat p2 #global channel (channel_send).
  assert.equal(parsePublicChatReceipt(globalRow(1, 1000, { authority: 'rathena.channel_send' })).channel, 'global');
  assert.equal(parsePublicChatReceipt(globalRow(1, 1000, { authority: 'rathena.channel_join' })), null);
  assert.deepEqual([...CHAT_ACTIONS].sort(), ['social_global', 'social_guild', 'social_party', 'social_public', 'social_whisper']);
});
await check('global_routes_to_social_global_when_flag_enabled', () => {
  assert.deepEqual(normalizePublicChatRequest({ action: 'chat', channel: 'global', message: ' yo ' }, fixedId, false, false, true),
    { message: 'yo', commandId: id(9), channel: 'global', action: GLOBAL_CHAT_ACTION, target: null });
  assert.deepEqual(enabledChatActions(false, false, true), ['social_public', 'social_global']);
  assert.deepEqual(enabledChatActions(false, true, true), ['social_public', 'social_party', 'social_global']);
  for (const channel of ['party', 'map', 'trade', 'toString', '__proto__'])
    rejects(() => normalizePublicChatRequest({ action: 'chat', channel, message: 'x' }, fixedId, false, false, true), 501, 'CAPABILITY_NOT_NATIVE');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'global', message: '@kick x' }, fixedId, false, false, true), 422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'global', message: 'a'.repeat(81) }, fixedId, false, false, true), 422, 'CHAT_MESSAGE_TOO_LONG');
  assert.deepEqual(globalChatCapability(liveInput, true), { outbound: true, inbound: true, reason: null });
  assert.equal(globalChatCapability({ ...liveInput, liveStatus: null }, true).reason, 'CHAT_CHARACTER_OFFLINE');
});
await check('global_receipt_bound_to_action_and_server_scope', () => {
  const e = parsePublicChatReceipt(globalRow(1, 1000));
  assert.equal(e.channel, 'global');
  assert.equal(e.scope, 'server');
  for (const viewer of [150105, 150200, 150999]) assert.equal(publicChatVisible(e, viewer), true);
  assert.equal(publicChatVisible(e, 0), false);
  for (const bad of [{ schema: 'pa-public-chat-v1' }, { channel: 'public' }, { scope: 'area' }, { authority: 'rathena.clif_GlobalMessage' },
    { recipients: [150200] }, { serverUsers: -1 }, { mapServerUsers: '3' }, { serverUsers: undefined }, { charId: 1 }, { message: '' }])
    assert.equal(parsePublicChatReceipt(globalRow(1, 1000, bad)), null);
  // A public receipt under the global action (or the reverse) is rejected.
  assert.equal(parsePublicChatReceipt([...row(1, 1000), 'social_global']), null);
  assert.equal(parsePublicChatReceipt([...globalRow(1, 1000).slice(0, 4), 'social_public']), null);
  assert.equal(parsePublicChatReceipt([...globalRow(1, 1000).slice(0, 4), 'social_map']), null);
  const feed = selectPublicChatFeed([row(1, 1000), globalRow(2, 2000, { charId: 150300 }, 150300), row(3, 3000, { recipients: [150999] })], 150200, null, 120, false, false, true);
  assert.deepEqual(feed.events.map((x) => [x.commandId, x.channel, x.own]), [[id(1), 'public', false], [id(2), 'global', false]]);
  assert.equal(feed.events.every((x) => !('recipients' in x) && !('senderCharId' in x)), true);
});
// G8L-251 guild chat: closed in both directions unless PA_NATIVE_GUILD_CHAT_ENABLED=1
// says the Native pa-guild-chat-v1 receipt is proven.
await check('guild_fail_closed_without_native_receipt_flag', () => {
  assert.equal(GUILD_CHAT_NATIVE_RECEIPT, false); // CI never sets PA_NATIVE_GUILD_CHAT_ENABLED.
  assert.deepEqual(enabledChatActions(false, false, false, '1'), ['social_public']);
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'guild', message: 'x' }, fixedId), 501, 'CAPABILITY_NOT_NATIVE');
  assert.deepEqual(guildChatCapability(liveInput), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  assert.deepEqual(guildChatCapability(liveInput, 1), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  assert.deepEqual(selectPublicChatFeed([guildRow(1, 1000)], 150200, null).events, []);
});
await check('guild_routes_to_social_guild_when_flag_enabled', () => {
  assert.deepEqual(normalizePublicChatRequest({ action: 'chat', channel: 'guild', message: ' gg ' }, fixedId, false, false, false, true),
    { message: 'gg', commandId: id(9), channel: 'guild', action: GUILD_CHAT_ACTION, target: null });
  assert.deepEqual(enabledChatActions(false, false, false, true), ['social_public', 'social_guild']);
  assert.deepEqual(enabledChatActions(true, true, true, true), ['social_public', 'social_whisper', 'social_party', 'social_global', 'social_guild']);
  for (const channel of ['party', 'global', 'clan', 'toString', '__proto__'])
    rejects(() => normalizePublicChatRequest({ action: 'chat', channel, message: 'x' }, fixedId, false, false, false, true), 501, 'CAPABILITY_NOT_NATIVE');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'guild', message: 'x', target: 'A' }, fixedId, false, false, false, true), 422, 'CHAT_TARGET_FORBIDDEN');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'guild', message: '@go x' }, fixedId, false, false, false, true), 422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  assert.deepEqual(guildChatCapability(liveInput, true), { outbound: true, inbound: true, reason: null });
  assert.equal(guildChatCapability({ ...liveInput, liveStatus: null }, true).reason, 'CHAT_CHARACTER_OFFLINE');
});
await check('guild_receipt_bound_to_action_and_addressed_members_only', () => {
  const e = parsePublicChatReceipt(guildRow(1, 1000));
  assert.equal(e.channel, 'guild');
  assert.equal(e.scope, 'guild');
  assert.equal(publicChatVisible(e, 150105), true);
  assert.equal(publicChatVisible(e, 150200), true);
  assert.equal(publicChatVisible(e, 150300), false);
  for (const bad of [{ guildId: 0 }, { guildId: undefined }, { schema: 'pa-party-chat-v1' }, { channel: 'party' }, { scope: 'server' },
    { authority: 'rathena.intif_broadcast2' }, { recipients: undefined }, { recipients: ['x'] }, { charId: 150106 }, { message: '' }])
    assert.equal(parsePublicChatReceipt(guildRow(1, 1000, bad)), null);
  // A receipt under another chat action (or the reverse) is rejected.
  assert.equal(parsePublicChatReceipt([...row(1, 1000), 'social_guild']), null);
  assert.equal(parsePublicChatReceipt([...partyRow(1, 1000).slice(0, 4), 'social_guild']), null);
  for (const action of ['social_public', 'social_party', 'social_clan'])
    assert.equal(parsePublicChatReceipt([...guildRow(1, 1000).slice(0, 4), action]), null);
  const feed = selectPublicChatFeed([row(1, 1000), guildRow(2, 2000, { charId: 150300 }, 150300),
    guildRow(3, 3000, { charId: 150300, recipients: [150300, 150999] }, 150300)], 150200, null, 120, false, false, false, true);
  assert.deepEqual(feed.events.map((x) => [x.commandId, x.channel, x.own]), [[id(1), 'public', false], [id(2), 'guild', false]]);
  assert.equal(feed.events.every((x) => !('recipients' in x) && !('guildId' in x) && !('senderCharId' in x)), true);
  // The sender always sees an own confirmed guild line, e.g. when alone online.
  assert.equal(selectPublicChatFeed([guildRow(4, 4000, { recipients: [150105] })], 150105, null, 120, false, false, false, true).events[0].own, true);
});
// G8L-240 party chat: Native executes social_party but writes no recipient
// receipt yet, so the shipped contract keeps party closed in both directions.
await check('party_fail_closed_without_native_receipt', () => {
  assert.equal(PARTY_CHAT_NATIVE_RECEIPT, false);
  assert.deepEqual(enabledChatActions(), ['social_public', 'social_whisper', 'social_global']);
  assert.deepEqual(enabledChatActions(false, true, false), ['social_public', 'social_party']);
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'party', message: 'x' }, fixedId), 501, 'CAPABILITY_NOT_NATIVE');
  const stateRow = { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 7 };
  const input = { accountId: 2000163, charId: 150105, stateRow, liveStatus: { fresh: true, resident: true } };
  assert.deepEqual(partyChatCapability(input), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  assert.deepEqual(selectPublicChatFeed([partyRow(1, 1000)], 150200, null).events, []);
  assert.deepEqual([...CHAT_ACTIONS].sort(), ['social_global', 'social_guild', 'social_party', 'social_public', 'social_whisper']);
});
await check('party_routes_to_social_party_when_native_receipt_enabled', () => {
  assert.deepEqual(normalizePublicChatRequest({ action: 'chat', channel: 'party', message: 'go' }, fixedId, false, true),
    { message: 'go', commandId: id(9), channel: 'party', action: PARTY_CHAT_ACTION, target: null });
  assert.deepEqual(enabledChatActions(false, true, false), ['social_public', 'social_party']);
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'guild', message: 'x' }, fixedId, false, true), 501, 'CAPABILITY_NOT_NATIVE');
  rejects(() => normalizePublicChatRequest({ action: 'chat', channel: 'toString', message: 'x' }, fixedId, false, true), 501, 'CAPABILITY_NOT_NATIVE');
  const stateRow = { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 7 };
  assert.deepEqual(partyChatCapability({ accountId: 2000163, charId: 150105, stateRow, liveStatus: { fresh: true, resident: true } }, true),
    { outbound: true, inbound: true, reason: null });
  assert.equal(partyChatCapability({ accountId: 2000163, charId: 150105, stateRow, liveStatus: null }, true).reason, 'CHAT_CHARACTER_OFFLINE');
});
await check('party_receipt_bound_to_action_and_members_only', () => {
  const e = parsePublicChatReceipt(partyRow(1, 1000));
  assert.equal(e.channel, 'party');
  assert.equal(e.scope, 'party');
  assert.equal(publicChatVisible(e, 150105), true);
  assert.equal(publicChatVisible(e, 150200), true);
  assert.equal(publicChatVisible(e, 150300), false);
  for (const bad of [{ partyId: 0 }, { schema: 'pa-public-chat-v1' }, { channel: 'public' }, { scope: 'area' },
    { authority: 'rathena.clif_GlobalMessage' }, { recipients: ['x'] }])
    assert.equal(parsePublicChatReceipt(partyRow(1, 1000, bad)), null);
  // A public receipt under the party action (or the reverse) is rejected.
  assert.equal(parsePublicChatReceipt([...row(1, 1000), 'social_party']), null);
  assert.equal(parsePublicChatReceipt([...partyRow(1, 1000).slice(0, 4), 'social_public']), null);
  assert.equal(parsePublicChatReceipt([...row(1, 1000), 'social_guild']), null);
  const feed = selectPublicChatFeed([row(1, 1000), partyRow(2, 2000), partyRow(3, 3000, { recipients: [150999] })], 150200, null, 120, false, true);
  assert.deepEqual(feed.events.map((x) => [x.commandId, x.channel]), [[id(1), 'public'], [id(2), 'party']]);
  assert.equal(feed.events.every((x) => !('recipients' in x)), true);
});

// Extracted current dashboard.mjs route code with doubles.
const source = (dashboardSourceWithReadRoutes() + '\n' + await readFile('ops/ro-stack/social-chat.mjs', 'utf8')).replace(/\r\n/g, '\n');
const commandTableSource = (await readFile('ops/ro-stack/command-table.mjs', 'utf8')).replace(/\r\n/g, '\n');
const writerSource = await readFile('ops/ro-stack/command-queue-writer.mjs', 'utf8');
function balanced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) return i + 1;
  }
  throw new Error('UNBALANCED');
}
function fn(name, isAsync = true) {
  const start = source.indexOf((isAsync ? 'async function ' : 'function ') + name + '(');
  assert.ok(start >= 0, 'missing ' + name);
  return source.slice(start, balanced(source, source.indexOf('{', source.indexOf(')', start))));
}
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
// B2 (D31): the capability comes from the real per-connection chat cache (dashboard-push-read-model.mjs
// createConnectionChatCache, loaded once at stream admission, dashboard.mjs:5218) joined with the Native push mirror
// (createPushReadModel.chatInput: residency and revision come from the pushed live fields; a pushed social capability revokes
// at once). The extracted `const connectionChatCache = ...` statement is the shipped wiring; the relay double only holds the mirror
// and fans each event out in the shipped order (dashboard.mjs:516-517).
function connectionChatCacheSource() {
  const start = source.indexOf('const connectionChatCache = createConnectionChatCache({');
  assert.ok(start >= 0, 'missing connectionChatCache');
  const end = source.indexOf('\n});\n', start);
  return source.slice(start, end + 4);
}
function routes(env) {
  const code = [connectionChatCacheSource(), fn('readPublicChatCapability'), fn('submitPublicChat'), fn('readPublicChatFeed'),
    'return {submitPublicChat,readPublicChatFeed,readPublicChatCapability,connectionChatCache};'].join('\n');
  const mirror = (charId) => env.live && charId === account.characterId ? { epoch: 1, f: { rev: env.rev ?? 41, resident: env.live.resident, ...env.f } } : null;
  const pushReadModel = createPushReadModel({ mirror });
  // env.global stands in for PA_NATIVE_GLOBAL_CHAT_ENABLED=1; party keeps its contract default (closed).
  const on = env.global === true, guildOn = env.guild === true; // env.guild: PA_NATIVE_GUILD_CHAT_ENABLED=1
  const deps = { HttpError, SERVER_AGENT_OWNER: 'SERVER_AGENT', randomUUID: fixedId,
    // The shipped flags are closed until Native is live; these route tests open whisper only (party stays closed).
    enabledChatActions: () => enabledChatActions(true, undefined, on, guildOn),
    PUBLIC_CHAT_WINDOW_MINUTES: 30, normalizePublicChatRequest: (b, n) => normalizePublicChatRequest(b, n, true, undefined, on, guildOn),
    publicChatCapability, partyChatCapability, globalChatCapability: (i) => globalChatCapability(i, on),
    guildChatCapability: (i) => guildChatCapability(i, guildOn),
    selectPublicChatFeed: (r, v, c, l) => selectPublicChatFeed(r, v, c, l, true, undefined, on, guildOn), whisperChatCapability: (i) => whisperChatCapability(i, true),
    readAgentStateRow: async (c) => env.state(c), readPersistentAgentLiveStatusView: async () => env.live,
    enforceSocialRateLimit: (a, k) => { env.rate.push([a, k]); if (env.rateFail) throw new Error('訊息發送過快'); },
    queueOwnershipCommand: async (...a) => { env.queued.push(a); return { commandId: a[2].commandId, status: 'QUEUED' }; },
    sql: async (q) => { env.sql.push(q); return env.rows; },
    decodeHexText: (h) => Buffer.from(h, 'hex').toString('utf8'),
    createConnectionChatCache, restrictChatCapability, pushReadModel };
  const r = new Function(...Object.keys(deps), code)(...Object.values(deps));
  // Every route call here comes from a viewer whose stream was admitted (connect is idempotent per account+character).
  const connected = (route) => async (a, ...rest) => { await r.connectionChatCache.connect(a); return route(a, ...rest); };
  return { submitPublicChat: connected(r.submitPublicChat), readPublicChatFeed: r.readPublicChatFeed,
    readPublicChatCapability: connected(r.readPublicChatCapability), raw: r,
    emit: (event) => { pushReadModel.accept(event); r.connectionChatCache.accept(event); } };
}
const baseEnv = () => ({ queued: [], rate: [], sql: [], live: { fresh: true, resident: true }, rows: '',
  state: (c) => ({ charId: c, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 41 }) });
const account = { accountId: 2000163, characterId: 150105 };
await check('submit_binds_session_actor_and_server_revision', async () => {
  const env = baseEnv(), r = routes(env);
  const out = await r.submitPublicChat(account, { action: 'chat', channel: 'public', message: " it's ok " });
  assert.deepEqual(out, { commandId: id(9), status: 'QUEUED', transport: 'persistent_agent_command' });
  const [acct, charId, body, payload] = env.queued[0];
  assert.equal(acct, account);
  assert.equal(charId, 150105);
  assert.deepEqual(body, { action: 'social_public', commandId: id(9), expectedRevision: 41 });
  assert.deepEqual(payload, { message: "it's ok" });
  assert.deepEqual(env.rate, [[2000163, 'chat_public']]);
});
await check('submit_whisper_queues_target_payload_and_shares_rate_limit', async () => {
  const env = baseEnv(), r = routes(env);
  await r.submitPublicChat(account, { action: 'chat', channel: 'private', target: 'Alice', message: 'psst' });
  const [, charId, body, payload] = env.queued[0];
  assert.equal(charId, 150105);
  assert.deepEqual(body, { action: 'social_whisper', commandId: id(9), expectedRevision: 41 });
  assert.deepEqual(payload, { target: 'Alice', message: 'psst' });
  assert.deepEqual(env.rate, [[2000163, 'chat_public']]);
  const offline = { ...baseEnv(), live: { fresh: true, resident: false } };
  await assert.rejects(routes(offline).submitPublicChat(account, { action: 'chat', channel: 'private', target: 'Alice', message: 'x' }),
    (e) => e.statusCode === 409 && e.message === 'CHAT_CHARACTER_OFFLINE');
  assert.equal(offline.queued.length, 0);
});
await check('submit_rejects_spoof_offline_legacy_ratelimit_before_queue', async () => {
  for (const [patch, status, message] of [
    [{}, 422, 'CHAT_IDENTITY_FIELD_FORBIDDEN'],
    [{ live: { fresh: true, resident: false } }, 409, 'CHAT_CHARACTER_OFFLINE'],
    [{ state: (c) => ({ charId: c, accountId: 2000163, controlOwner: 'OPENKORE', ownershipState: 'OPENKORE', agentEnabled: false, revision: 1 }) }, 409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'],
    // No agent state row and no Native mirror: nothing vouches for the actor (chatInput keeps the null baseline).
    [{ state: () => null, live: null }, 409, 'CHAT_ACTOR_UNAVAILABLE'],
    [{ party: true }, 501, 'CAPABILITY_NOT_NATIVE'],
    [{ channel: 'global' }, 501, 'CAPABILITY_NOT_NATIVE'],
    [{ channel: 'global', global: true, live: null }, 409, 'CHAT_CHARACTER_OFFLINE'],
    [{ channel: 'guild' }, 501, 'CAPABILITY_NOT_NATIVE'],
    [{ channel: 'guild', guild: true, live: null }, 409, 'CHAT_CHARACTER_OFFLINE'],
  ]) {
    const env = { ...baseEnv(), ...patch }, r = routes(env);
    const body = message === 'CHAT_IDENTITY_FIELD_FORBIDDEN' ? { action: 'chat', message: 'x', charId: 1 }
      : { action: 'chat', message: 'x', ...(patch.channel ? { channel: patch.channel } : patch.party ? { channel: 'party' } : {}) };
    await assert.rejects(r.submitPublicChat(account, body), (e) => e.statusCode === status && e.message === message);
    assert.equal(env.queued.length, 0);
  }
  const env = { ...baseEnv(), rateFail: true }, r = routes(env);
  await assert.rejects(r.submitPublicChat(account, { action: 'chat', message: 'x' }), /訊息發送過快/);
  assert.equal(env.queued.length, 0);
});
await check('submit_global_queues_social_global_with_own_rate_key', async () => {
  const env = { ...baseEnv(), global: true }, r = routes(env);
  const out = await r.submitPublicChat(account, { action: 'chat', channel: 'global', message: 'hi all' });
  assert.equal(out.commandId, id(9));
  assert.deepEqual(env.queued[0][2], { action: 'social_global', commandId: id(9), expectedRevision: 41 });
  assert.deepEqual(env.queued[0][3], { message: 'hi all' });
  assert.deepEqual(env.rate, [[2000163, 'chat_global']]);
  const capability = await r.readPublicChatCapability(account);
  assert.deepEqual(capability.global, { outbound: true, inbound: true, reason: null });
  const closed = await routes(baseEnv()).readPublicChatCapability(account);
  assert.deepEqual(closed.global, { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
});
await check('submit_guild_queues_social_guild_with_own_rate_key', async () => {
  const env = { ...baseEnv(), guild: true }, r = routes(env);
  const out = await r.submitPublicChat(account, { action: 'chat', channel: 'guild', message: 'hi guild' });
  assert.equal(out.commandId, id(9));
  assert.deepEqual(env.queued[0][2], { action: 'social_guild', commandId: id(9), expectedRevision: 41 });
  assert.deepEqual(env.queued[0][3], { message: 'hi guild' });
  assert.deepEqual(env.rate, [[2000163, 'chat_guild']]);
  assert.deepEqual((await r.readPublicChatCapability(account)).guild, { outbound: true, inbound: true, reason: null });
  assert.deepEqual((await routes(baseEnv()).readPublicChatCapability(account)).guild, { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  const hex = Buffer.from(guildReceipt({ charId: 150300, accountId: 6, recipients: [150105, 150300] }), 'utf8').toString('hex').toUpperCase();
  const genv = { ...baseEnv(), guild: true, rows: [id(3), '150300', '3000', hex, 'social_guild'].join('\t') };
  assert.deepEqual((await routes(genv).readPublicChatFeed(account, null)).events.map((e) => [e.commandId, e.channel]), [[id(3), 'guild']]);
  assert.match(genv.sql[0], /c\.action IN \('social_public','social_whisper','social_guild'\)/);
  assert.deepEqual((await routes({ ...baseEnv(), rows: genv.rows }).readPublicChatFeed(account, null)).events, []);
});
await check('capability_revision_and_residency_follow_the_native_push_mirror', async () => {
  // The cached state row says revision 41; the pushed live fields say 57: the admission carries the pushed revision.
  const env = { ...baseEnv(), rev: 57 }, r = routes(env);
  await r.submitPublicChat(account, { action: 'chat', channel: 'public', message: 'hi' });
  assert.equal(env.queued[0][2].expectedRevision, 57);
  // No mirror (no Native live push for this character): offline, nothing queued.
  const cold = { ...baseEnv(), live: null };
  await assert.rejects(routes(cold).submitPublicChat(account, { action: 'chat', message: 'x' }),
    (e) => e.statusCode === 409 && e.message === 'CHAT_CHARACTER_OFFLINE');
  assert.equal(cold.queued.length, 0);
  // The baseline is loaded once per admitted connection, not per request.
  let loads = 0;
  const counted = { ...baseEnv(), state: (c) => { loads += 1; return baseEnv().state(c); } }, rc = routes(counted);
  await rc.submitPublicChat(account, { action: 'chat', message: 'a' });
  await rc.submitPublicChat(account, { action: 'chat', message: 'b' });
  assert.equal(loads, 1);
  // Without an admitted connection there is no baseline: the actor is not vouched for.
  assert.equal((await rc.raw.readPublicChatCapability({ accountId: 2000163, characterId: 150999 })).reason, 'CHAT_ACTOR_UNAVAILABLE');
});
await check('pushed_social_capability_revokes_outbound_at_once', async () => {
  const env = baseEnv(), r = routes(env);
  r.emit({ type: 'full', cid: 150105, epoch: 1, f: { rev: 41, resident: true } });
  r.emit({ type: 'social', cid: 150105, epoch: 1, capabilities: { publicText: { outbound: false, reason: 'CHAT_MUTED' } } });
  await assert.rejects(r.submitPublicChat(account, { action: 'chat', message: 'x' }),
    (e) => e.statusCode === 409 && e.message === 'CHAT_MUTED');
  assert.equal(env.queued.length, 0);
  // A later live delta that moves the revision drops the pushed capability overlay (dashboard-push-read-model.mjs accept).
  r.emit({ type: 'delta', cid: 150105, epoch: 1, f: { rev: 42 } });
  await r.submitPublicChat(account, { action: 'chat', message: 'y' });
  assert.equal(env.queued.length, 1);
});
await check('feed_query_bounded_indexed_and_viewer_scoped', async () => {
  const hex = (t) => Buffer.from(t, 'utf8').toString('hex').toUpperCase();
  const env = baseEnv();
  env.rows = [[id(1), '150200', '1000', hex(receipt({ charId: 150200, accountId: 5, recipients: [150105] })), 'social_public'].join('\t'),
    [id(2), '150300', '2000', hex(receipt({ charId: 150300, accountId: 6, recipients: [150999] })), 'social_public'].join('\t'),
    [id(3), '150200', '3000', hex(whisperReceipt({ charId: 150200, accountId: 5, sender: 'Alice', target: 'TEST_PLAYER', targetCharId: 150105, recipients: [150105] })), 'social_whisper'].join('\t'),
    [id(4), '150200', '4000', hex(whisperReceipt({ charId: 150200, accountId: 5, sender: 'Alice', target: 'Bob', targetCharId: 150300, recipients: [150300] })), 'social_whisper'].join('\t')].join('\n');
  const r = routes(env);
  const feed = await r.readPublicChatFeed(account, null);
  assert.deepEqual(feed.events.map((e) => [e.commandId, e.channel]), [[id(1), 'public'], [id(3), 'private']]);
  const q = env.sql[0];
  assert.match(q, /FORCE INDEX \(ix_agent_command_pending\)/);
  assert.match(q, /c\.command_status='CONFIRMED'/);
  assert.match(q, /INTERVAL 30 MINUTE/);
  assert.match(q, /c\.action IN \('social_public','social_whisper'\)/);
  assert.match(q, /HEX\(c\.result_json\),c\.action FROM/);
  // PK-N5 1a: the sender filter is char.online on the PA state row, not the retired live export's resident flag.
  assert.match(q, /ch\.online=1 OR s\.char_id=150105/);
  assert.doesNotMatch(q, /persistent_agent_live_/);
  assert.match(q, /LIMIT 600;$/);
  const hexGlobal = Buffer.from(globalReceipt({ charId: 150300, accountId: 6 }), 'utf8').toString('hex').toUpperCase();
  const genv = { ...baseEnv(), global: true, rows: [id(3), '150300', '3000', hexGlobal, 'social_global'].join('\t') };
  const gfeed = await routes(genv).readPublicChatFeed(account, null);
  assert.deepEqual(gfeed.events.map((e) => [e.commandId, e.channel]), [[id(3), 'global']]);
  assert.match(genv.sql[0], /c\.action IN \('social_public','social_whisper','social_global'\)/);
  const closed = { ...baseEnv(), rows: genv.rows };
  assert.deepEqual((await routes(closed).readPublicChatFeed(account, null)).events, []);
});
await check('social_public_insert_sql_escapes_hostile_payload', async () => {
  // Wiring check on the real INSERT builder: chat (social_public / G8L-240
  // social_party / G8L-241 social_whisper / G8L-239 social_global) payloads must pass through escapeSql (a marking double),
  // other plain actions must not.
  const marks = (v) => 'ESC<' + v + '>';
  const build = new Function('escapeSql', 'isKafraAction', 'isGachaAction', 'AUCTION_ACTIONS', 'CHAT_ACTIONS', 'EMOTION_ACTIONS', 'commandWriteGrant', 'enqueueCommand',
    fn('buildAgentCommandInsertSql', false) + '\nreturn buildAgentCommandInsertSql;')(marks, () => false, () => false, {}, CHAT_ACTIONS, EMOTION_ACTIONS, commandWriteGrant, enqueueCommand);
  const env = baseEnv(), r = routes(env);
  await r.submitPublicChat(account, { action: 'chat', message: "x' OR 1=1 -- \\" });
  const payload = JSON.stringify(env.queued[0][3]);
  const insert = await withRegisteredCommand('social_public', () => build(id(9), 150105, 'social_public', payload, 'h'.repeat(64), 41));
  assert.equal(insert.includes(",'social_public','" + marks(payload) + "','"), true);
  assert.equal(insert.includes(",'social_public','" + payload + "','"), false);
  assert.equal((await withRegisteredCommand('social_party', () => build(id(9), 150105, 'social_party', payload, 'h'.repeat(64), 41))).includes(",'social_party','" + marks(payload) + "','"), true);
  assert.equal((await withRegisteredCommand('social_whisper', () => build(id(9), 150105, 'social_whisper', payload, 'h'.repeat(64), 41))).includes(",'social_whisper','" + marks(payload) + "','"), true);
  assert.equal((await withRegisteredCommand('social_global', () => build(id(9), 150105, 'social_global', payload, 'h'.repeat(64), 41))).includes(",'social_global','" + marks(payload) + "','"), true);
  assert.equal((await withRegisteredCommand('start_farm', () => build(id(9), 1, 'start_farm', '{}', 'h', 1))).includes(",'start_farm','{}','"), true);
  assert.equal((await withRegisteredCommand('social_emotion', () => build(id(9), 150105, 'social_emotion', '{"emotionId":3}', 'h', 41))).includes(",'social_emotion','" + marks('{"emotionId":3}') + "','"), true);
});
const queueGuard = (over = {}) => {
  const deps = { serviceEntryAdmission: {}, farmOperations: { assertCurrent() {} }, HttpError, allocationPayload, SERVER_AGENT_OWNER, runtimeMode: 'production',
    ownershipActions: new Set(['resume_paid_farm_switch', ...CHAT_ACTIONS, ...EMOTION_ACTIONS]), rolloutGatedActions: new Set(), commandIdPattern: /^[0-9a-f-]{36}$/,
    isKafraAction: () => false, isGachaAction: () => false, AUCTION_ACTIONS: {}, CHAT_ACTIONS, EMOTION_ACTIONS, randomUUID: fixedId,
    STATE_REVISION: Symbol('push-mirror.revision'), // dashboard.mjs:3868, module-private; a numeric expectedRevision never equals it
    ...over };
  return new Function(...Object.keys(deps), fn('queueOwnershipCommand') + '\nreturn queueOwnershipCommand;')(...Object.values(deps));
};
await check('browser_cannot_queue_server_only_actions_invalid_transition_422', async () => {
  const queue = queueGuard();
  for (const action of ['resume_paid_farm_switch', 'social_public', 'social_party', 'social_whisper', 'social_global', 'social_guild'])
    await assert.rejects(queue(account, 150105, { action, expectedRevision: 1, commandId: id(5) }, null),
      (e) => e instanceof HttpError && e.statusCode === 422 && e.message === 'invalid_transition');
  // G8L-239: social_emotion is server-constructed only (submitEmotion).
  await assert.rejects(queue(account, 150105, { action: 'social_emotion', expectedRevision: 1, commandId: id(5) }, null),
    (e) => e instanceof HttpError && e.statusCode === 422 && e.message === 'invalid_transition');
});
const socialRoute = (method, env) => {
  const marker = "url.pathname === '/api/social' && request.method === '" + method + "') {";
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'missing /api/social ' + method);
  const body = source.slice(source.indexOf('{', start), balanced(source, source.indexOf('{', start)));
  const forbidden = (n) => () => { env.legacy.push(n); throw new Error('legacy path used: ' + n); };
  const deps = { url: new URL('http://x/api/social?cursor=c1'), request: { method }, response: {}, account: env.account,
    json: (_r, status, payload) => ({ status, payload }), requestBody: async () => env.body,
    readSocialFeed, enabledChatActions, GLOBAL_CHAT_ACTION, sql: async () => '', decodeHexText: (h) => h, // G8L-245
    readPublicChatFeed: async (a, c) => { env.feedArgs = [a, c]; return { cursor: 'cur', reset: false, events: [] }; },
    readPublicChatCapability: async () => ({ outbound: true, reason: null, party: partyChatCapability(null), whisper: whisperChatCapability(null, false), global: globalChatCapability(null, false), guild: guildChatCapability(null) }),
    domainRevisionTracker: { observe: (_c, v) => ({ social: v.social }) },
    submitPublicChat: async (a, b) => { env.submitted = [a, b]; return { commandId: id(9), status: 'QUEUED' }; },
    emotionCapability, // G8L-239
    submitEmotion: async (a, b) => { env.emotion = [a, b]; return { commandId: id(8), status: 'QUEUED' }; },
    readSocialEvents: forbidden('readSocialEvents'), productionLegacyOrCapabilityRefusal: forbidden('productionLegacyOrCapabilityRefusal'),
    queueSocialAction: forbidden('queueSocialAction'), readFile: forbidden('social.jsonl'),
    voiceMessages: { outbound: () => false, config: { maxDurationMs: 15000, audioBitsPerSecond: 32000, stopLeadMs: 300, maxBytes: 120000 }, handleUpload: forbidden('voiceUpload'), handle: async () => false } }; // G8L-244
  return new Function(...Object.keys(deps), 'return (async () => ' + body + ')();')(...Object.values(deps));
};
await check('get_social_uses_native_feed_not_legacy_readers', async () => {
  const env = { legacy: [], account };
  const out = await socialRoute('GET', env);
  assert.equal(out.status, 200);
  assert.deepEqual(env.feedArgs, [account, 'c1']);
  assert.deepEqual(out.payload.capabilities, { publicText: { outbound: true, inbound: true, reason: null },
    systemText: { outbound: false, inbound: true, reason: null }, partyText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' },
    privateText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' },
    globalText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' },
    guildText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' },
    // G8L-211 chat p1: EMOTION_NATIVE_RECEIPT is open (Native bd2c8188 carries bdb3082a), so emotion follows public text.
    emotion: { outbound: true, inbound: true, reason: null }, voice: false, voiceMaxDurationMs: 15000,
    voiceRecorder: { audioBitsPerSecond: 32000, stopLeadMs: 300, maxBytes: 120000 } });
  assert.deepEqual(env.legacy, []);
  const noChar = await socialRoute('GET', { legacy: [], account: { accountId: 1 } });
  assert.equal(noChar.status, 409);
});
await check('post_social_uses_submit_public_chat_not_legacy_queue', async () => {
  const env = { legacy: [], account, body: { action: 'chat', message: 'hi' } };
  const out = await socialRoute('POST', env);
  assert.equal(out.status, 202);
  assert.deepEqual(env.submitted, [account, env.body]);
  assert.deepEqual(env.legacy, []);
  // G8L-239: only action 'emotion' goes to submitEmotion; chat never does.
  const emote = { legacy: [], account, body: { action: 'emotion', emotionId: 3 } };
  assert.equal((await socialRoute('POST', emote)).status, 202);
  assert.deepEqual(emote.emotion, [account, emote.body]);
  assert.equal(emote.submitted, undefined);
  assert.equal(env.emotion, undefined);
});
await check('non_public_and_forbidden_inputs_never_reach_queue', async () => {
  for (const body of [{ action: 'chat', channel: 'private', message: 'x' }, { action: 'chat', channel: 'party', message: 'x' }, { action: 'chat', channel: 'global', message: 'x' }, { action: 'chat', channel: 'guild', message: 'x' }, { action: 'voice' }, { action: 'chat', message: '@warp' },
    { action: 'chat', message: '/w x' }, { action: 'chat', message: 'a'.repeat(81) }]) {
    const env = baseEnv(), r = routes(env);
    await assert.rejects(r.submitPublicChat(account, body), (e) => [422, 501].includes(e.statusCode));
    assert.equal(env.queued.length, 0);
  }
});
await check('route_and_queue_source_contract', () => {
  const get = source.slice(source.indexOf("url.pathname === '/api/social' && request.method === 'GET'"), source.indexOf("url.pathname === '/api/social/voice' && request.method === 'POST'"))
    .replace(/^\s*\/\/.*$/gm, '');
  // G8L-211 chat p2: emotes are never chat lines, so the GET reads the chat feed itself (no emotion feed wrapper).
  assert.match(get, /readSocialFeed\(url\.searchParams\.get\('cursor'\), \(chat\) => readPublicChatFeed\(account, chat\),/);
  assert.doesNotMatch(get, /withEmotionFeed/);
  assert.match(get, /publicText: \{ outbound: capability\.outbound, inbound: true/);
  assert.match(get, /privateText: capability\.whisper,/);
  assert.match(get, /guildText: capability\.guild,/);
  assert.doesNotMatch(get, /readSocialEvents|social\.jsonl|productionLegacyOrCapabilityRefusal/);
  assert.match(get, /\? submitEmotion : body\?\.action === 'chatroom' \? submitChatroom : submitPublicChat\)\(account, body\)/);
  assert.match(source, /action === 'resume_paid_farm_switch' \|\| CHAT_ACTIONS\.has\(action\) \|\| EMOTION_ACTIONS\.has\(action\)\) \{[^}]*throw new HttpError\(422, 'invalid_transition'\)/s);
  // B2: the INSERT text now comes from the one writer (command-queue-writer.mjs) with escapePayload chosen by the builder;
  // the behaviour is pinned by social_public_insert_sql_escapes_hostile_payload above.
  assert.match(fn('buildAgentCommandInsertSql', false), /escapePayload: isKafraAction\(action\) \|\| isGachaAction\(action\) \|\| CHAT_ACTIONS\.has\(action\) \|\| EMOTION_ACTIONS\.has\(action\) \|\| Object\.hasOwn\(AUCTION_ACTIONS, action\)/);
  assert.match(writerSource, /escapePayload \? escapeSql\(payload\) : payload/);
  // The ownership action list moved from dashboard.mjs to command-table.mjs (ownershipActionsFrom, dashboard.mjs:1623).
  assert.match(commandTableSource,
    /\/\/ G8L-71 \/ G8L-239 \/ G8L-240 \/ G8L-241 \/ G8L-251: server-constructed only; see submitPublicChat\.\n\s*\.\.\.CHAT_ACTIONS,/);
  assert.match(source, /const ownershipActions = new Set\(ownershipActionsFrom\(\{ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION \}\)\);/);
  assert.equal(PUBLIC_CHAT_ACTION, 'social_public');
  assert.deepEqual([...CHAT_ACTIONS].sort(), ['social_global', 'social_guild', 'social_party', 'social_public', 'social_whisper']);
});

console.log('PUBLIC_CHAT_CONTRACT_PASS checks=' + checks);
