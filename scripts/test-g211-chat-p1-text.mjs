// G8L-211 chat p1: inline emoji text rules and the full text path without a server (send -> Native payload ->
// receipt bytes -> HEX read -> feed -> SSE JSON), plus the emoji picker insert and the voice wording.
// Expectations come from: Native social_message_valid (80 bytes, ghost-island-rathena persistent_agent_social.cpp:40),
// the charset probe of 12/06 (utf8mb3 session rejects 4-byte text; probe/evidence in the task folder), the user's
// 15-second voice decision (ops/ro-stack/config/voice-limits.json note) and roBrowserLegacy (no emoji in ChatBox).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CHAT_ASTRAL_NATIVE, PUBLIC_CHAT_MAX_BYTES, PublicChatError, chatTextRefusal, normalizePublicChatRequest,
  parsePublicChatReceipt, selectPublicChatFeed,
} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { CHAT_EMOJI, emojiChoices, insertEmoji } from '../ops/ro-stack/dashboard/chat-emotes.mjs';

let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const id = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const astralRe = /[\u{10000}-\u{10FFFF}]/u;
const bytes = (text) => Buffer.byteLength(text, 'utf8');

// Rule table: [text, refusal while astral closed, refusal while astral open].
const TEXT = [
  ['中文訊息', null, null],
  ['hello', null, null],
  ['❤️✨☕⭐', null, null], // U+2764+FE0F, U+2728, U+2615, U+2B50: all inside U+FFFF (3 bytes each)
  ['好 😄', 'CHAT_EMOJI_NOT_OPEN', null],
  ['👍', 'CHAT_EMOJI_NOT_OPEN', null],
  ['👨‍👩‍👧', 'CHAT_EMOJI_NOT_OPEN', null], // ZWJ family: astral parts
  ['🇹🇼', 'CHAT_EMOJI_NOT_OPEN', null], // regional indicators
  ['a\ud83db', 'CHAT_MESSAGE_CONTROL_CHARACTER', 'CHAT_MESSAGE_CONTROL_CHARACTER'], // split emoji: lone high surrogate
  ['a\ude04', 'CHAT_MESSAGE_CONTROL_CHARACTER', 'CHAT_MESSAGE_CONTROL_CHARACTER'], // lone low surrogate
  ['\ude04\ud83d', 'CHAT_MESSAGE_CONTROL_CHARACTER', 'CHAT_MESSAGE_CONTROL_CHARACTER'], // reversed pair
  ['', null, null],
];

// R4c (12/06): Native R26 confirmed production default_codepage utf8mb4, so 4-byte emoji are open by default.
await check('astral_flag_open_native_utf8mb4', () => {
  assert.equal(CHAT_ASTRAL_NATIVE, true);
});

await check('text_rule_table', () => {
  for (const [text, closed, open] of TEXT) {
    assert.equal(chatTextRefusal(text), open, `default ${JSON.stringify(text)}`);
    assert.equal(chatTextRefusal(text, false), closed, `closed ${JSON.stringify(text)}`);
    assert.equal(chatTextRefusal(text, true), open, `open ${JSON.stringify(text)}`);
  }
  for (const value of [undefined, null, 0, false, 'toString', '__proto__', 'constructor']) assert.equal(chatTextRefusal(value), null, String(value));
});

await check('server_route_rejects_the_same_text_before_queue', () => {
  for (const [text, closed, open] of TEXT) {
    if (!text) continue;
    const run = (astral) => normalizePublicChatRequest({ action: 'chat', message: text }, () => id(1),
      undefined, undefined, undefined, undefined, astral);
    for (const [astral, code] of [[false, closed], [true, open]]) {
      if (code) assert.throws(() => run(astral), (e) => e instanceof PublicChatError && e.statusCode === 422 && e.code === code, `${text} ${astral}`);
      else assert.equal(run(astral).message, text);
    }
  }
  // Default argument = the flag (open).
  assert.equal(normalizePublicChatRequest({ action: 'chat', message: '😄' }, () => id(1)).message, '😄');
});

await check('byte_limit_counts_utf8_like_native', () => {
  const exact = '中'.repeat(26) + 'ab'; // 78 + 2 = 80 bytes
  assert.equal(bytes(exact), PUBLIC_CHAT_MAX_BYTES);
  assert.equal(normalizePublicChatRequest({ action: 'chat', message: exact }, () => id(1)).message, exact);
  assert.throws(() => normalizePublicChatRequest({ action: 'chat', message: exact + 'c' }, () => id(1)), (e) => e.code === 'CHAT_MESSAGE_TOO_LONG');
  const emoji = '😄'.repeat(20); // 80 bytes, 40 UTF-16 units
  assert.equal(normalizePublicChatRequest({ action: 'chat', message: emoji }, () => id(1), undefined, undefined, undefined, undefined, true).message, emoji);
  assert.throws(() => normalizePublicChatRequest({ action: 'chat', message: emoji + 'a' }, () => id(1), undefined, undefined, undefined, undefined, true), (e) => e.code === 'CHAT_MESSAGE_TOO_LONG');
});

// Web -> Native -> DB -> Web: the bytes Native sees and the text a viewer sees are the sender's text, unchanged.
await check('full_text_path_round_trip', () => {
  const cases = [['中文 ❤️✨ 測試', false], ['弓箭手要怎麼裝備箭', false], ['好 😄 👍🏽 👨‍👩‍👧', true], ['😄'.repeat(20), true]];
  for (const [text, astral] of cases) {
    const request = normalizePublicChatRequest({ action: 'chat', message: text }, () => id(2), undefined, undefined, undefined, undefined, astral);
    // dashboard.mjs queueCommand: payload = JSON.stringify(payloadObject), stored in utf8mb4 longtext.
    const payload = JSON.stringify({ message: request.message });
    const stored = Buffer.from(payload, 'utf8');
    // Native reads it back (nlohmann::json::parse) and checks the UTF-8 byte length (social_message_valid).
    const nativeMessage = Buffer.from(JSON.parse(stored.toString('utf8')).message, 'utf8');
    assert.ok(nativeMessage.length <= 80 && nativeMessage.equals(Buffer.from(text, 'utf8')), `native bytes ${text}`);
    // Native receipt: nlohmann dump(-1, ' ', false) keeps raw UTF-8; the Web reads HEX(result_json) (decodeHexText).
    const receipt = JSON.stringify({ schema: 'pa-public-chat-v1', channel: 'public', scope: 'area', accountId: 2000163,
      charId: 150105, sender: '吉娃娃', map: 'prontera', x: 1, y: 1, range: 9, message: nativeMessage.toString('utf8'),
      recipients: [150200], addressedCount: 1, recipientsTruncated: false, authority: 'rathena.clif_GlobalMessage' });
    const hex = Buffer.from(receipt, 'utf8').toString('hex').toUpperCase();
    const decoded = Buffer.from(hex, 'hex').toString('utf8');
    assert.ok(parsePublicChatReceipt([id(3), '150105', '1000', decoded]), 'receipt parses');
    const feed = selectPublicChatFeed([[id(3), '150105', '1000', decoded]], 150200, null);
    assert.equal(feed.events.length, 1);
    // SSE frame is JSON text; the viewer parses it and shows message as textContent.
    const shown = JSON.parse(JSON.stringify(feed.events[0])).message;
    assert.equal(shown, text);
    assert.equal(shown.normalize('NFC'), text.normalize('NFC'));
  }
});

// R4c: 😀🎉🐉 typed with the default flag, on 一般 and 全服, send -> Native payload -> receipt -> HEX -> feed -> SSE -> shown.
await check('emoji_round_trip_default_flag_public_and_global', () => {
  const text = '😀🎉🐉';
  assert.equal(bytes(text), 12);
  for (const [n, channel, receipt] of [
    [10, 'public', { schema: 'pa-public-chat-v1', channel: 'public', scope: 'area', map: 'prontera', x: 1, y: 1, range: 9,
      recipients: [150200], addressedCount: 1, recipientsTruncated: false, authority: 'rathena.clif_GlobalMessage' }],
    [11, 'global', { schema: 'pa-global-chat-v1', channel: 'global', scope: 'server', map: 'g8l_hub', x: 50, y: 50,
      mapServerUsers: 3, serverUsers: 7, authority: 'rathena.channel_send' }],
  ]) {
    const request = normalizePublicChatRequest({ action: 'chat', channel, message: text }, () => id(n));
    assert.equal(request.message, text, channel);
    const native = JSON.parse(Buffer.from(JSON.stringify({ message: request.message }), 'utf8').toString('utf8')).message;
    assert.ok(Buffer.from(native, 'utf8').equals(Buffer.from(text, 'utf8')), `native bytes ${channel}`);
    const json = JSON.stringify({ ...receipt, accountId: 2000163, charId: 150105, sender: '吉娃娃', message: native });
    const decoded = Buffer.from(Buffer.from(json, 'utf8').toString('hex'), 'hex').toString('utf8');
    const action = channel === 'global' ? 'social_global' : 'social_public';
    const feed = selectPublicChatFeed([[id(n), '150105', '1000', decoded, action]], 150200, null);
    assert.equal(feed.events.length, 1, `feed ${channel}`);
    assert.equal(JSON.parse(JSON.stringify(feed.events[0])).message, text, `shown ${channel}`);
  }
});

class FakeInput extends EventTarget {
  constructor(value = '', start = value.length, end = start) { super(); this.value = value; this.selectionStart = start; this.selectionEnd = end; this.inputs = 0; this.addEventListener('input', () => { this.inputs += 1; }); }
  setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); this.selectionStart = this.selectionEnd = start + text.length; }
}

await check('picker_lists_only_sendable_emoji', () => {
  assert.equal(new Set(CHAT_EMOJI).size, CHAT_EMOJI.length, 'no duplicates');
  const closed = emojiChoices(false), open = emojiChoices(true);
  assert.deepEqual(closed, ['✌️', '❤️', '✨', '⭐'], 'symbols inside U+FFFF stay offered when closed');
  assert.ok(closed.every((emoji) => !astralRe.test(emoji)));
  assert.deepEqual(open, [...CHAT_EMOJI]);
  assert.ok(open.some((emoji) => astralRe.test(emoji)), 'opening the flag adds the 4-byte emoji');
  assert.deepEqual(emojiChoices(), open, 'default follows the flag');
  assert.equal(CHAT_EMOJI.length, 32, 'the approved mock lists 32 text emoji');
  for (const emoji of CHAT_EMOJI) assert.equal(chatTextRefusal(emoji, true), null, emoji);
});

await check('insert_at_caret_and_keep_80_bytes', () => {
  const mid = new FakeInput('ab', 1);
  assert.equal(insertEmoji(mid, '❤️'), 'a❤️b');
  assert.deepEqual([mid.value, mid.selectionStart, mid.inputs], ['a❤️b', 3, 1]);
  const replace = new FakeInput('abcd', 1, 3);
  assert.equal(insertEmoji(replace, '✨'), 'a✨d');
  const noCaret = new FakeInput('x'); noCaret.selectionStart = noCaret.selectionEnd = null;
  assert.equal(insertEmoji(noCaret, '☕'), 'x☕');
  const full = new FakeInput('中'.repeat(26)); // 78 bytes
  assert.equal(insertEmoji(full, '☕'), null, '78 + 3 > 80');
  assert.deepEqual([full.value, full.inputs], ['中'.repeat(26), 0], 'nothing changed');
  const fits = new FakeInput('中'.repeat(25) + 'ab'); // 77 bytes
  assert.equal(insertEmoji(fits, '☕'), '中'.repeat(25) + 'ab☕');
  assert.equal(bytes(fits.value), 80);
});

await check('voice_wording_matches_the_server_limit', async () => {
  const limits = JSON.parse(await readFile(new URL('../ops/ro-stack/config/voice-limits.json', import.meta.url), 'utf8'));
  const seconds = limits.maxDurationMs / 1000;
  assert.equal(seconds, 15);
  const html = await readFile(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
  assert.match(html, new RegExp(`title="錄製最多 ${seconds} 秒語音"`));
  assert.match(html, new RegExp(`語音最長 ${seconds} 秒。`));
  assert.doesNotMatch(html, /最多 30 秒|最長 30 秒|1 MB/);
});

console.log(`G211_CHAT_P1_TEXT_PASS checks=${checks}`);
