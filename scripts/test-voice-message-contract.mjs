import assert from 'node:assert/strict';
import { readDashboardTestFile as readFile } from './lib/dashboard-asset-version-test.mjs';
import {
  VOICE_ACTION, VOICE_BLOCK_LIST_MAX, VOICE_MAX_BYTES, VOICE_MAX_DURATION_MS, VOICE_RETENTION_DEFAULT_MS,
  resolveVoiceMaxDurationMs, resolveVoiceRetentionMs, VOICE_NATIVE_LIVE_VERIFIED, VOICE_RETENTION_MS, VoiceError,
  normalizeVoiceUpload, parseVoiceReceipt, resolveVoiceConfig, selectOwnVoiceRejections, selectVoiceFeed,
  validateVoiceData, voiceByteRange, voiceCapability, voiceErrorBody, voiceExpired, voiceVisible,
} from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { VOICE_LIMITS, resolveVoiceLimits } from '../ops/ro-stack/config/voice-limits.mjs';
import { measureVoiceDurationMs } from '../ops/ro-stack/dashboard/voice-duration.mjs';
import { createVoiceMessageService } from '../ops/ro-stack/voice-message-service.mjs';
import { dashboardAssetUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';

// G8L-244 voice messages: pure contract + service with injected doubles (no server, no DB).
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const id = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const OPEN = { ...VOICE_LIMITS, verified: true, retentionMs: 3600000 };
const NOW = 1_800_000_000_000;
const receipt = (over = {}) => JSON.stringify({ schema: 'pa-voice-v1', channel: 'public', scope: 'area',
  accountId: 2000163, charId: 150105, sender: 'TEST_SENDER', map: 'g8l_hub', x: 50, y: 50, range: 9,
  voiceId: id(100), durationMs: 1500, recipients: [150200], addressedCount: 2, ignoredCount: 1,
  recipientsTruncated: false, authority: 'rathena.persistent_agent.voice_area', ...over });
const row = (n, at, over = {}, voiceId = id(100 + n)) =>
  [id(n), '150105', String(at), receipt({ voiceId, ...over }), voiceId, '150105', String(at - 500)];
// Synthetic containers whose length only the bytes tell (no real audio needed).
const raw = (size = 256) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(size - 4, 1)]);
const webm = (ms = 1500) => {
  const parts = [Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]), Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])];
  for (let base = 0; base < ms; base += 5000) {
    parts.push(Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x82, base >> 8, base & 255]));
    for (let t = base; t < Math.min(base + 5000, ms); t += 20)
      parts.push(Buffer.from([0xa3, 0x8c, 0x81, (t - base) >> 8, (t - base) & 255, 0x80, 1, 2, 3, 4, 5, 6, 7, 8]));
  }
  return Buffer.concat(parts);
};
const ogg = (ms, preSkip = 312) => {
  const page = (type, granule, body) => {
    const head = Buffer.alloc(28);
    head.write('OggS', 0); head[5] = type; head.writeBigUInt64LE(BigInt(granule), 6); head.writeUInt32LE(7, 14); head[26] = 1; head[27] = body.length;
    return Buffer.concat([head, body]);
  };
  const opusHead = Buffer.alloc(19); opusHead.write('OpusHead', 0); opusHead[8] = 1; opusHead[9] = 1; opusHead.writeUInt16LE(preSkip, 10); opusHead.writeUInt32LE(48000, 12);
  return Buffer.concat([page(2, 0, opusHead), page(0, 0, Buffer.alloc(60, 1)), page(4, ms * 48 + preSkip, Buffer.alloc(60, 2))]);
};
const box = (type, ...body) => { const b = Buffer.concat(body); const head = Buffer.alloc(8); head.writeUInt32BE(8 + b.length, 0); head.write(type, 4); return Buffer.concat([head, b]); };
const mp4 = (ms, scale = 1000) => {
  const header = (extra) => { const b = Buffer.alloc(extra); b.writeUInt32BE(scale, 12); b.writeUInt32BE(Math.round((ms * scale) / 1000), 16); return b; };
  return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isomiso2', 'latin1')),
    box('moov', box('mvhd', header(100)), box('trak', box('mdia', box('mdhd', header(24))))), box('free', Buffer.alloc(40))]);
};
const rejects = (fn, status, code) => assert.throws(fn, (e) => e instanceof VoiceError && e.statusCode === status && e.code === code);

await check('release_flag_and_retention_fail_closed', () => {
  assert.equal(VOICE_NATIVE_LIVE_VERIFIED, true);
  assert.equal(VOICE_RETENTION_MS, 86400000);
  assert.equal(VOICE_RETENTION_DEFAULT_MS, 86400000);
  assert.equal(resolveVoiceRetentionMs({}), 86400000);
  assert.equal(resolveVoiceRetentionMs({ RO_VOICE_RETENTION_MS: '3600000' }), 3600000);
  assert.equal(resolveVoiceRetentionMs({ RO_VOICE_RETENTION_MS: '-5' }), 86400000);
  assert.equal(resolveVoiceRetentionMs({ RO_VOICE_RETENTION_MS: 'abc' }), 86400000);
  assert.equal(resolveVoiceConfig({ runtimeMode: 'production', env: {} }).retentionMs, 86400000);
  const prod = resolveVoiceConfig({ runtimeMode: 'production', env: { RO_VOICE_TEST_ENABLED: '1', RO_VOICE_TEST_RETENTION_MINUTES: '5' } });
  assert.deepEqual(voiceCapability(prod, { outbound: true }), { outbound: true, reason: null }); // G8L-257: release flag on
  assert.deepEqual(voiceCapability(prod, { outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' }), { outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' });
  assert.deepEqual(voiceCapability({ ...prod, verified: false }, { outbound: true }), { outbound: false, reason: 'VOICE_NATIVE_UNVERIFIED' });
  const testNoRetention = resolveVoiceConfig({ runtimeMode: 'isolated-test', env: { RO_VOICE_TEST_ENABLED: '1' } });
  assert.deepEqual(voiceCapability(testNoRetention, { outbound: true }), { outbound: true, reason: null });
  const testBadRetention = resolveVoiceConfig({ runtimeMode: 'isolated-test', env: { RO_VOICE_TEST_ENABLED: '1', RO_VOICE_TEST_RETENTION_MINUTES: 'abc' } });
  const testOpen = resolveVoiceConfig({ runtimeMode: 'isolated-test', env: { RO_VOICE_TEST_ENABLED: '1', RO_VOICE_TEST_RETENTION_MINUTES: '5' } });
  assert.deepEqual(voiceCapability(testOpen, { outbound: true }), { outbound: true, reason: null });
  assert.equal(testOpen.retentionMs, 300000);
  for (const c of [prod, testNoRetention, testBadRetention, testOpen, resolveVoiceConfig({ runtimeMode: 'production', env: {} })])
    assert.ok(Number.isSafeInteger(c.retentionMs) && c.retentionMs > 0);
  assert.equal(testNoRetention.retentionMs, VOICE_RETENTION_DEFAULT_MS);
  assert.equal(testBadRetention.retentionMs, VOICE_RETENTION_DEFAULT_MS);
  assert.equal(voiceCapability(testOpen, { outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' }).reason, 'CHAT_CHARACTER_OFFLINE');
});
await check('upload_headers_are_only_a_hint', () => {
  assert.deepEqual(normalizeVoiceUpload({ 'content-type': 'audio/webm;codecs=opus', 'x-ro-voice-duration': '1500' }),
    { mime: 'audio/webm', extension: 'webm', hintMs: 1500 });
  assert.equal(normalizeVoiceUpload({ 'content-type': 'audio/ogg', 'x-ro-voice-duration': '1e3' }).hintMs, null);
  assert.equal(normalizeVoiceUpload({ 'content-type': 'audio/ogg' }).hintMs, null);
  rejects(() => normalizeVoiceUpload({ 'content-type': 'text/html', 'x-ro-voice-duration': '1500' }), 415, 'VOICE_FORMAT_UNSUPPORTED');
  rejects(() => normalizeVoiceUpload({ 'content-type': 'audio/ogg', 'content-length': String(VOICE_LIMITS.maxBytes + 1) }), 413, 'VOICE_TOO_LARGE');
  normalizeVoiceUpload({ 'content-type': 'audio/ogg', 'content-length': String(VOICE_LIMITS.maxBytes) });
});
await check('payload_signature_must_match_mime', () => {
  assert.equal(validateVoiceData('audio/webm', webm()), 1500);
  rejects(() => validateVoiceData('audio/webm', raw(64)), 422, 'VOICE_EMPTY');
  rejects(() => validateVoiceData('audio/ogg', webm()), 415, 'VOICE_FORMAT_MISMATCH');
  rejects(() => validateVoiceData('audio/webm', Buffer.from('<script>alert(1)</script>'.padEnd(200, ' '))), 415, 'VOICE_FORMAT_MISMATCH');
});
await check('receipt_must_match_stored_row', () => {
  assert.ok(parseVoiceReceipt(row(1, NOW)));
  assert.equal(parseVoiceReceipt(row(1, NOW, { schema: 'pa-public-chat-v1' })), null);
  assert.equal(parseVoiceReceipt(row(1, NOW, { voiceId: id(999) }, id(101))), null);
  assert.equal(parseVoiceReceipt(row(1, NOW, { charId: 150106 })), null);
  assert.equal(parseVoiceReceipt(row(1, NOW, { recipients: ['x'] })), null);
  assert.equal(parseVoiceReceipt(row(1, NOW, { map: '../etc' })), null);
});
await check('only_sender_and_native_recipients_minus_blocks_see_voice', () => {
  const event = parseVoiceReceipt(row(1, NOW));
  assert.equal(voiceVisible(event, 150105), true);
  assert.equal(voiceVisible(event, 150200), true);
  assert.equal(voiceVisible(event, 150300), false);
  assert.equal(voiceVisible(event, 150200, new Set([150105])), false);
  assert.equal(voiceVisible(event, 150105, new Set([150105])), true);
});
await check('retention_expires_clips', () => {
  const event = parseVoiceReceipt(row(1, NOW));
  assert.equal(voiceExpired(event, OPEN, NOW), false);
  assert.equal(voiceExpired(event, OPEN, event.createdAt + OPEN.retentionMs), true);
  assert.equal(voiceExpired(event, { verified: true, retentionMs: null }, NOW), true);
  assert.equal(voiceExpired(event, { verified: false, retentionMs: 1e9 }, NOW), true);
});
await check('feed_hides_recipients_and_paginates', () => {
  const feed = selectVoiceFeed([row(1, NOW - 2), row(2, NOW - 1), row(2, NOW - 1)], 150200, null, { config: OPEN, now: NOW });
  assert.equal(feed.reset, true);
  assert.deepEqual(feed.events.map((e) => e.commandId), [id(1), id(2)]);
  assert.equal(JSON.stringify(feed).includes('recipients'), false);
  assert.equal(JSON.stringify(feed).includes('150105'), false);
  const next = selectVoiceFeed([row(1, NOW - 2), row(2, NOW - 1)], 150200, feed.cursor, { config: OPEN, now: NOW });
  assert.equal(next.events.length, 0);
  assert.equal(selectVoiceFeed([row(1, NOW)], 150300, null, { config: OPEN, now: NOW }).events.length, 0);
});
await check('byte_range_for_mobile_audio', () => {
  assert.deepEqual(voiceByteRange('bytes=0-1', 500), { start: 0, end: 1 });
  assert.deepEqual(voiceByteRange('bytes=-100', 500), { start: 400, end: 499 });
  assert.deepEqual(voiceByteRange('bytes=600-', 500), { invalid: true });
  assert.equal(voiceByteRange(undefined, 500), null);
});
await check('error_body_and_own_rejections_are_player_text', () => {
  assert.deepEqual(voiceErrorBody('VOICE_NOT_FOUND'), { error: '語音訊息不存在或已過期', code: 'VOICE_NOT_FOUND' });
  assert.deepEqual(selectOwnVoiceRejections([[id(1), 'REJECTED', 'VOICE_SENDER_MUTED'], [id(2), 'REJECTED', "x'<b>"], ['bad', 'REJECTED', 'X']]),
    [{ voiceId: id(1), code: 'VOICE_SENDER_MUTED', message: '角色目前被禁言' }]);
});

await check('max_duration_is_one_shared_config_value', async () => {
  const file = JSON.parse(await readFile(new URL('../ops/ro-stack/config/voice-limits.json', import.meta.url), 'utf8'));
  assert.equal(file.maxDurationMs, 15000);
  assert.equal(VOICE_LIMITS.maxDurationMs, 15000);
  assert.equal(VOICE_MAX_DURATION_MS, VOICE_LIMITS.maxDurationMs);
  assert.equal(resolveVoiceMaxDurationMs({}), file.maxDurationMs);
  assert.equal(resolveVoiceMaxDurationMs({ RO_VOICE_MAX_DURATION_MS: '20000' }), 20000);
  assert.equal(resolveVoiceMaxDurationMs({ RO_VOICE_MAX_DURATION_MS: 'x' }), file.maxDurationMs);
  assert.equal(resolveVoiceConfig({ runtimeMode: 'production', env: {} }).maxDurationMs, file.maxDurationMs);
  assert.equal(resolveVoiceConfig({ runtimeMode: 'production', env: { RO_VOICE_MAX_DURATION_MS: '20000' } }).maxDurationMs, 20000);
  // maxBytes = ceil(seconds x bytes/s x overhead), derived in the loader only.
  assert.equal(VOICE_LIMITS.maxBytes, Math.ceil((file.maxDurationMs / 1000) * (file.audioBitsPerSecond / 8) * file.sizeOverhead));
  assert.equal(VOICE_MAX_BYTES, VOICE_LIMITS.maxBytes);
  assert.equal(resolveVoiceLimits({ RO_VOICE_MAX_DURATION_MS: '30000' }).maxBytes, VOICE_LIMITS.maxBytes * 2);
  assert.deepEqual(voiceErrorBody('VOICE_DURATION_INVALID'), { error: '語音長度需在 0.25–15 秒', code: 'VOICE_DURATION_INVALID' });
  assert.equal(voiceErrorBody('VOICE_DURATION_INVALID', resolveVoiceLimits({ RO_VOICE_MAX_DURATION_MS: '20000' })).error, '語音長度需在 0.25–20 秒');
});
await check('native_contract_fixture_matches_shared_config', async () => {
  const fixture = JSON.parse(await readFile(new URL('../tests/fixtures/voice-limits.contract.json', import.meta.url), 'utf8'));
  assert.equal(fixture.maxDurationMs, 15000);
  assert.equal(fixture.maxDurationMs, VOICE_LIMITS.maxDurationMs);
  assert.equal(fixture.minDurationMs, VOICE_LIMITS.minDurationMs);
});
await check('duration_measured_from_bytes_per_container', () => {
  assert.equal(measureVoiceDurationMs('audio/webm', webm(1500)), 1500);
  assert.equal(measureVoiceDurationMs('audio/webm', webm(12345)), 12360); // 20 ms block granularity
  assert.equal(measureVoiceDurationMs('audio/ogg', ogg(2500)), 2500);
  assert.equal(measureVoiceDurationMs('audio/mp4', mp4(3000)), 3000);
  assert.equal(measureVoiceDurationMs('audio/mp4', mp4(3000, 44100)), 3000);
  assert.equal(measureVoiceDurationMs('audio/webm', raw(300)), null);
  assert.equal(measureVoiceDurationMs('audio/ogg', raw(300)), null);
  assert.equal(measureVoiceDurationMs('audio/mp4', raw(300)), null);
  assert.equal(measureVoiceDurationMs('audio/webm', webm(1500).subarray(0, 40)), null);
});
await check('measured_duration_accepted_at_limit_rejected_over', () => {
  const limit = VOICE_LIMITS.maxDurationMs;
  assert.equal(validateVoiceData('audio/webm', webm(limit)), limit);
  assert.equal(validateVoiceData('audio/ogg', ogg(limit)), limit);
  assert.equal(validateVoiceData('audio/mp4', mp4(limit)), limit);
  rejects(() => validateVoiceData('audio/webm', webm(limit + 20)), 422, 'VOICE_DURATION_INVALID');
  rejects(() => validateVoiceData('audio/ogg', ogg(limit + 1)), 422, 'VOICE_DURATION_INVALID');
  rejects(() => validateVoiceData('audio/mp4', mp4(limit + 1)), 422, 'VOICE_DURATION_INVALID');
  rejects(() => validateVoiceData('audio/ogg', ogg(100)), 422, 'VOICE_DURATION_INVALID'); // under the minimum
});
await check('unmeasurable_audio_is_rejected_422', () => {
  rejects(() => validateVoiceData('audio/webm', raw(300)), 422, 'VOICE_DURATION_UNMEASURABLE');
  rejects(() => validateVoiceData('audio/ogg', Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 1)])), 422, 'VOICE_DURATION_UNMEASURABLE');
  rejects(() => validateVoiceData('audio/mp4', Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp'), Buffer.alloc(200, 1)])), 422, 'VOICE_DURATION_UNMEASURABLE');
});
await check('size_cap_413_before_parsing', () => {
  const big = raw(VOICE_LIMITS.maxBytes + 1);
  rejects(() => validateVoiceData('audio/webm', big), 413, 'VOICE_TOO_LARGE');
  rejects(() => validateVoiceData('audio/ogg', big), 413, 'VOICE_TOO_LARGE'); // before the signature check too
  assert.ok(VOICE_LIMITS.maxBytes < 1024 * 1024);
});

// Service with doubles.
function harness({ config = OPEN, capability = { outbound: true, reason: null, stateRow: { revision: 7 } }, sqlRows = {} } = {}) {
  const env = { sql: [], files: new Map(), queued: [], responses: [], rate: [] };
  const sql = async (text) => {
    env.sql.push(text);
    for (const [pattern, value] of Object.entries(sqlRows)) if (text.includes(pattern)) return typeof value === 'function' ? value(text) : value;
    return '';
  };
  let uuid = 0;
  const service = createVoiceMessageService({
    sql, decodeHexText: (hex) => Buffer.from(hex, 'hex').toString('utf8'), voiceRoot: 'C:/voice-test-root',
    requestBinary: async (request) => request.body, requestBody: async (request) => request.body,
    enforceSocialRateLimit: (accountId, key) => env.rate.push(key),
    readPublicChatCapability: async () => capability,
    queueOwnershipCommand: async (account, charId, body, payload) => { env.queued.push({ charId, body, payload }); return { commandId: body.commandId, status: 'QUEUED' }; },
    randomUUID: () => id(500 + (uuid += 1)).toUpperCase(),
    json: (response, status, body) => { env.responses.push({ status, body }); },
    securityHeaders: {}, runtimeMode: 'isolated-test', config, now: () => NOW,
    fs: {
      writeFile: async (path, data) => env.files.set(path.replace(/\\/g, '/'), data), unlink: async (path) => env.files.delete(path.replace(/\\/g, '/')),
      readFile: async (path) => { const data = env.files.get(path.replace(/\\/g, '/')); if (!data) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return data; },
      mkdir: async () => {},
    },
  });
  return { env, service };
}
const account = { accountId: 2000163, characterId: 150105 };
let uploadSequence = 501;
const uploadRequest = (body = webm(), headers = {}) => ({ headers: { 'content-type': 'audio/webm', 'x-command-id': id(++uploadSequence), 'x-ro-voice-duration': '1500', ...headers }, body, resume() {} });

await check('upload_stores_clip_then_queues_social_voice', async () => {
  const { env, service } = harness();
  const result = await service.upload(account, uploadRequest());
  assert.equal(result.voiceId, id(501));
  assert.equal(result.commandId, id(502));
  assert.deepEqual(env.queued, [{ charId: 150105, body: { action: VOICE_ACTION, commandId: id(502), expectedRevision: 7 }, payload: { voiceId: id(501), durationMs: 1500 } }]);
  assert.ok(env.files.has(`C:/voice-test-root/${id(501)}.webm`));
  assert.match(env.sql[0], /INSERT INTO web_social_voice/);
  assert.deepEqual(env.rate, ['voice']);
});
await check('upload_closed_feature_stores_nothing', async () => {
  const { env, service } = harness({ config: { ...VOICE_LIMITS, verified: false, retentionMs: null } });
  await assert.rejects(service.upload(account, uploadRequest()), (e) => e.code === 'VOICE_NATIVE_UNVERIFIED' && e.statusCode === 501);
  assert.equal(env.files.size + env.queued.length + env.sql.length, 0);
});
await check('upload_queue_failure_rolls_back', async () => {
  const env = { sql: [], files: new Map() };
  await assert.rejects(createVoiceMessageService({
    sql: async (t) => { env.sql.push(t); return ''; }, decodeHexText: String, voiceRoot: 'C:/r', requestBinary: async (r) => r.body,
    requestBody: async () => ({}), enforceSocialRateLimit() {}, readPublicChatCapability: async () => ({ outbound: true, stateRow: { revision: 1 } }),
    queueOwnershipCommand: async () => { throw new Error('stale_revision'); }, randomUUID: () => id(9), json() {}, securityHeaders: {},
    runtimeMode: 'isolated-test', config: OPEN, now: () => NOW,
    fs: { writeFile: async (p) => env.files.set(p, 1), unlink: async (p) => env.files.delete(p), readFile: async () => Buffer.alloc(0), mkdir: async () => {} },
  }).upload(account, uploadRequest()), /stale_revision/);
  assert.equal(env.files.size, 0);
  assert.match(env.sql.at(-1), /DELETE FROM web_social_voice/);
});
const hex = (text) => Buffer.from(text, 'utf8').toString('hex').toUpperCase();
const receiptLine = (n, over = {}, tail = []) => {
  const r = row(n, NOW - 1000, over);
  return [r[0], r[1], r[2], hex(r[3]), r[4], r[5], r[6], ...tail].join('\t');
};
await check('playback_only_for_authorized_viewer', async () => {
  const { env, service } = harness({ sqlRows: { 'v.mime_type,v.file_ext': receiptLine(1, {}, ['audio/webm', 'webm']) } });
  env.files.set(`C:/voice-test-root/${id(101)}.webm`, raw());
  const response = { head: null, body: null, writeHead(status, headers) { this.head = { status, headers }; }, end(body) { this.body = body; } };
  await service.serve({ accountId: 2, characterId: 150200 }, id(101), { headers: {} }, response);
  assert.equal(response.head.status, 200);
  assert.equal(response.head.headers['content-type'], 'audio/webm');
  assert.equal(response.head.headers['cache-control'], 'private, no-store');
  await service.serve({ accountId: 3, characterId: 150300 }, id(101), { headers: {} }, response);
  assert.equal(env.responses.at(-1).status, 404);
  await service.serve({ accountId: 2, characterId: 150200 }, "x' OR 1=1 -- ", { headers: {} }, response);
  assert.equal(env.responses.at(-1).status, 404);
  assert.equal(env.sql.some((q) => q.includes('OR 1=1')), false);
});
await check('report_and_block_use_visible_voice_only', async () => {
  const { env, service } = harness({ sqlRows: { 'v.mime_type,v.file_ext': receiptLine(1, {}, ['audio/webm', 'webm']), 'SELECT COUNT(*)': '0', 'SELECT c.name': 'TEST_SENDER' } });
  const viewer = { accountId: 2, characterId: 150200 };
  assert.deepEqual(await service.report(viewer, id(101), { reason: 'spam' }), { reported: true });
  assert.ok(env.sql.some((q) => /INSERT IGNORE INTO web_voice_reports .*'spam'/.test(q) && q.includes(',150105,')));
  await assert.rejects(service.report(viewer, id(101), { reason: "spam'" }), (e) => e.code === 'VOICE_REPORT_REASON_INVALID');
  await assert.rejects(service.report(account, id(101), { reason: 'spam' }), (e) => e.code === 'VOICE_NOT_FOUND');
  const blocked = await service.block(viewer, { voiceId: id(101) });
  assert.deepEqual(blocked.blocks, [{ name: 'TEST_SENDER' }]);
  assert.ok(env.sql.some((q) => q.includes('INSERT IGNORE INTO web_social_blocks') && q.includes('(2,150105,')));
  await service.unblock(viewer, { name: "a'b" });
  assert.ok(env.sql.some((q) => q.includes("c.name='a''b'")));
});
await check('block_list_bounded_by_rathena_ignore_max', async () => {
  const { service } = harness({ sqlRows: { 'v.mime_type,v.file_ext': receiptLine(1, {}, ['audio/webm', 'webm']), 'SELECT COUNT(*)': String(VOICE_BLOCK_LIST_MAX) } });
  await assert.rejects(service.block({ accountId: 2, characterId: 150200 }, { voiceId: id(101) }), (e) => e.code === 'VOICE_BLOCK_LIST_FULL');
});
await check('sweep_purges_everything_while_closed_and_expired_when_open', async () => {
  let served = false;
  const closed = harness({ config: { ...VOICE_LIMITS, verified: false, retentionMs: null }, sqlRows: { 'SELECT v.voice_id,v.file_ext': () => (served ? '' : (served = true, `${id(101)}\twebm`)) } });
  closed.env.files.set(`C:/voice-test-root/${id(101)}.webm`, raw());
  assert.equal(await closed.service.sweep(), 1);
  assert.equal(closed.env.files.size, 0);
  const open = harness();
  await open.service.sweep();
  assert.ok(open.env.sql.some((q) => q.includes(`v.created_at<=${NOW - OPEN.retentionMs}`)));
  assert.ok(open.env.sql.some((q) => q.includes("c.command_status='REJECTED'")));
});
await check('upload_service_measures_bytes_and_ignores_forged_header', async () => {
  const { env, service } = harness();
  const limit = VOICE_LIMITS.maxDurationMs;
  // Forged short header, long audio: rejected on the measured length.
  await assert.rejects(service.upload(account, uploadRequest(webm(limit + 5000), { 'x-ro-voice-duration': '1000' })), (e) => e.statusCode === 422 && e.code === 'VOICE_DURATION_INVALID');
  // Forged long header, short audio: accepted, the stored duration is the measured one.
  const ok = await service.upload(account, uploadRequest(webm(2000), { 'x-ro-voice-duration': '14000' }));
  assert.equal(ok.status, 'QUEUED');
  assert.equal(env.queued.at(-1).payload.durationMs, 2000);
  assert.ok(env.sql.some((q) => /,2000,\d+\);$/.test(q)));
  await service.upload(account, uploadRequest(webm(limit), {}));
  assert.equal(env.queued.at(-1).payload.durationMs, limit);
  env.files.clear(); env.queued.length = 0;
  await assert.rejects(service.upload(account, uploadRequest(raw(400))), (e) => e.statusCode === 422 && e.code === 'VOICE_DURATION_UNMEASURABLE');
  await assert.rejects(service.upload(account, uploadRequest(raw(VOICE_LIMITS.maxBytes + 1))), (e) => e.statusCode === 413 && e.code === 'VOICE_TOO_LARGE');
  await service.handleUpload(account, uploadRequest(webm(limit + 5000), {}), {});
  assert.deepEqual(env.responses.at(-1), { status: 422, body: { error: '語音長度需在 0.25–15 秒', code: 'VOICE_DURATION_INVALID' } });
  assert.equal(env.files.size + env.queued.length, 0);
});
await check('expired_voice_is_deleted_file_and_row_unexpired_kept', async () => {
  const cutoff = NOW - OPEN.retentionMs;
  const stored = new Set([id(201), id(202)]); // 201 expired, 202 unexpired
  const { env, service } = harness({ sqlRows: {
    'SELECT v.voice_id,v.file_ext': () => (stored.has(id(201)) ? `${id(201)}\twebm` : ''),
    'DELETE FROM web_social_voice': (text) => { for (const key of [...stored]) if (text.includes(key)) stored.delete(key); return ''; },
  } });
  env.files.set(`C:/voice-test-root/${id(201)}.webm`, raw());
  env.files.set(`C:/voice-test-root/${id(202)}.ogg`, raw());
  assert.equal(await service.sweep(), 1);
  assert.ok(env.sql.some((q) => q.includes(`v.created_at<=${cutoff}`)));
  assert.equal(env.files.has(`C:/voice-test-root/${id(201)}.webm`), false);
  assert.equal(env.files.has(`C:/voice-test-root/${id(202)}.ogg`), true);
  assert.ok(env.sql.includes(`DELETE FROM web_social_voice WHERE voice_id='${id(201)}';`));
  assert.equal(env.sql.some((q) => q.startsWith('DELETE FROM web_social_voice') && q.includes(id(202))), false);
  assert.equal(stored.has(id(201)), false);
  assert.equal(stored.has(id(202)), true);
});
await check('playback_and_feed_refuse_expired_voice', async () => {
  const expired = receiptLine(1, {}, ['audio/webm', 'webm']).split('\t');
  expired[6] = String(NOW - OPEN.retentionMs - 1); // created_at older than retention
  const { env, service } = harness({ sqlRows: { 'v.mime_type,v.file_ext': expired.join('\t') } });
  env.files.set(`C:/voice-test-root/${id(101)}.webm`, raw());
  const response = { head: null, writeHead(status) { this.head = { status }; }, end() {} };
  await service.serve({ accountId: 2, characterId: 150200 }, id(101), { headers: {} }, response);
  assert.equal(env.responses.at(-1).status, 404);
  assert.equal(response.head, null);
  const feedRow = (createdAt) => [id(1), '150105', String(NOW), receipt({ voiceId: id(101) }), id(101), '150105', String(createdAt)];
  assert.equal(selectVoiceFeed([feedRow(NOW - OPEN.retentionMs)], 150200, null, { config: OPEN, now: NOW }).events.length, 0);
  assert.equal(selectVoiceFeed([feedRow(NOW - OPEN.retentionMs + 1)], 150200, null, { config: OPEN, now: NOW }).events.length, 1);
});
await check('frontend_auto_stop_uses_server_config_not_literal', async () => {
  const app = await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('async function startVoiceRecording'), end = app.indexOf("$('#voiceRecord').onclick");
  const block = app.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.doesNotMatch(block, /\b(15000|30000)\b/);
  assert.match(block, /audioBitsPerSecond: recorder\.audioBitsPerSecond/);
  assert.match(block, /voiceLimitMs = Number\(chatCapabilities\?\.voiceMaxDurationMs\)/);
  assert.match(block, /channel = currentChatSendChannel, limitMs = voiceLimitMs/);
  assert.match(block, /stop = lifetime\.stop/);
  assert.match(block, /setTimeout\(stop, Math\.max\(0, limitMs - recorder\.stopLeadMs\)\)/);
  assert.match(block, /Math\.min\(limitMs, durationMs\)/);
  const dash = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.match(dash, /voiceMaxDurationMs: voiceMessages\.config\.maxDurationMs/);
  assert.match(dash, /voiceRecorder: \{ audioBitsPerSecond: voiceMessages\.config\.audioBitsPerSecond, stopLeadMs: voiceMessages\.config\.stopLeadMs, maxBytes: voiceMessages\.config\.maxBytes \}/);
  // No literal duration limit anywhere else in the voice code.
  for (const name of ['dashboard/voice-message-contract.mjs', 'dashboard/voice-message-ui.mjs', 'voice-message-service.mjs', 'dashboard/voice-duration.mjs']) {
    const text = await readFile(new URL('../ops/ro-stack/' + name, import.meta.url), 'utf8');
    assert.doesNotMatch(text.replace(/\/\/.*$/gm, ''), /\b(15000|30000)\b/, name);
  }
});
await check('frontend_voice_mime_prefers_opus_and_stays_under_byte_limit', async () => {
  // G8L-112: Chromium's mp4 encoder ignored the 32 kbps request; a 15 s clip hit 413.
  const app = (await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const start = app.indexOf('function preferredVoiceMimeType'), end = app.indexOf('function stopVoiceRecording');
  assert.ok(start > 0 && end > start);
  const load = (supported) => new Function('window', app.slice(start, end) +
    '\nreturn { preferredVoiceMimeType, voiceByteBudget };')({ MediaRecorder: { isTypeSupported: (type) => supported.includes(type) } });
  assert.equal(load(['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']).preferredVoiceMimeType(), 'audio/webm;codecs=opus');
  assert.equal(load(['audio/mp4', 'audio/ogg;codecs=opus']).preferredVoiceMimeType(), 'audio/ogg;codecs=opus');
  assert.equal(load(['audio/mp4']).preferredVoiceMimeType(), 'audio/mp4');
  const { voiceByteBudget } = load([]);
  assert.equal(voiceByteBudget({ maxBytes: VOICE_LIMITS.maxBytes }), Math.floor(VOICE_LIMITS.maxBytes * 0.9));
  assert.ok(voiceByteBudget({ maxBytes: VOICE_LIMITS.maxBytes }) < VOICE_LIMITS.maxBytes);
  for (const bad of [undefined, null, {}, { maxBytes: 0 }, { maxBytes: -1 }, { maxBytes: 'x' }, { maxBytes: 1.5 }])
    assert.equal(voiceByteBudget(bad), 0);
  const block = app.slice(app.indexOf('async function startVoiceRecording'), app.indexOf("$('#voiceRecord').onclick"));
  assert.match(block, /const byteBudget = voiceByteBudget\(recorder\)/);
  assert.match(block, /if \(byteBudget && voiceBytes >= byteBudget\) stop\(\);/);
  // A blob still over the limit is refused locally instead of uploading for a 413.
  assert.ok(block.indexOf('blob.size > maxBytes') > 0 && block.indexOf('blob.size > maxBytes') < block.indexOf("api('/api/social/voice'"));
  // The 120,000-byte production limit itself is unchanged.
  const limits = JSON.parse(await readFile(new URL('../ops/ro-stack/config/voice-limits.json', import.meta.url), 'utf8'));
  assert.equal(Math.ceil((limits.maxDurationMs / 1000) * (limits.audioBitsPerSecond / 8) * limits.sizeOverhead), 120000);
});
await check('frontend_voice_upload_outcome_stays_visible', async () => {
  // G8L-112: the channel reset in finally used to overwrite 語音檔案太大 / 語音已送出.
  const app = (await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const block = app.slice(app.indexOf('async function startVoiceRecording'), app.indexOf("$('#voiceRecord').onclick"));
  const fin = block.slice(block.lastIndexOf('} finally {'));
  assert.ok(fin.indexOf('selectChatSendChannel(channel);') >= 0);
  assert.ok(fin.indexOf("if (outcome) $('#chatStatus').textContent = outcome;") > fin.indexOf('selectChatSendChannel(channel);'));
  assert.match(fin, /if \(intent\.isCurrent\(\)\)/);
  assert.match(block, /outcome = !error\.status \|\| error\.status >= 500 \? '語音送達結果未定，請勿重複上傳' : error\.message;/);
  assert.match(block, /outcome = '語音已送出，等待遊戲伺服器確認';/);
  assert.doesNotMatch(block.slice(block.indexOf('try {', block.indexOf("'正在上傳語音'"))), /\$\('#chatStatus'\)\.textContent = error\.message/);
});
await check('dashboard_wiring_source_contract', async () => {
  const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.match(source, /voice: voiceMessages\.outbound\(capability\)/);
  assert.match(source, /action === VOICE_ACTION\) \{\s*throw new HttpError\(422, 'invalid_transition'\)/);
  assert.doesNotMatch(source, /async function queueVoiceMessage|async function serveVoice|web_voice_messages/);
  const html = await readFile(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
  assert.equal(dashboardModuleScriptUrl(html, 'voice-message-ui.mjs'), dashboardAssetUrl('voice-message-ui.mjs'));
  const ui = await readFile(new URL('../ops/ro-stack/dashboard/voice-message-ui.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(ui, /innerHTML|insertAdjacentHTML|outerHTML/);
});

await check('voice_uuid_is_required_and_duplicate_bytes_execute_once', async () => {
  const { env, service } = harness();
  await assert.rejects(service.upload(account, uploadRequest(webm(), { 'x-command-id': '' })), e => e.statusCode === 422);
  assert.equal(env.queued.length, 0);
  const request = uploadRequest();
  const [a, b] = await Promise.all([service.upload(account, request), service.upload(account, uploadRequest(webm(), { 'x-command-id': request.headers['x-command-id'] }))]);
  assert.equal(a, b); assert.equal(env.queued.length, 1); assert.equal(env.files.size, 1);
  await assert.rejects(service.upload(account, uploadRequest(webm(2000), { 'x-command-id': request.headers['x-command-id'] })), e => e.statusCode === 409);
});

console.log('VOICE_MESSAGE_CONTRACT_PASS checks=' + checks);
