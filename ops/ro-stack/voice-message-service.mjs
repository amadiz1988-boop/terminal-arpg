import { createHash } from 'node:crypto';
import { createItemActionAdmission } from './item-action-admission.mjs';
// G8L-244 voice message service: storage, social_voice command, authorized
// feed and playback, report, Web block list and retention. Dashboard helpers
// are injected so the routes stay testable without a server.
import { join } from 'node:path';
import {
  VOICE_ACTION, VOICE_BLOCK_LIST_MAX, VOICE_RATE_LIMIT_KEY, VoiceError, isVoiceId, normalizeVoiceReport,
  normalizeVoiceUpload, parseVoiceReceipt, resolveVoiceConfig, selectOwnVoiceRejections, selectVoiceEvents, validateVoiceData,
  voiceByteRange, voiceCapability, voiceErrorBody, voiceExpired, voiceFeatureReason, voiceVisible, VOICE_TYPES,
} from './dashboard/voice-message-contract.mjs';
import { PUBLIC_CHAT_WINDOW_MINUTES } from './dashboard/public-chat-contract.mjs';
import { createSharedQuery, createSocialVoiceRows, feedOrReenter } from './dashboard/social-feed-rows.mjs';

export const VOICE_SWEEP_INTERVAL_MS = 60000;
const VOICE_SWEEP_BATCH = 200;
// G8L-211 #266 M2: accounts whose block list is kept in memory, and accounts per batched read.
export const VOICE_BLOCK_CACHE_MAX = 5000;
const VOICE_BLOCK_BATCH = 500;
// Own rejections: one shared read of the newest rejected clips (the sweep removes them 1-2 intervals after upload).
const VOICE_REJECTED_SCAN = 600, VOICE_REJECTED_PER_VIEWER = 20;

export const VOICE_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS web_social_voice (
  voice_id CHAR(36) NOT NULL PRIMARY KEY,
  command_id CHAR(36) NOT NULL,
  account_id INT UNSIGNED NOT NULL,
  char_id INT UNSIGNED NOT NULL,
  mime_type VARCHAR(32) NOT NULL,
  file_ext VARCHAR(8) NOT NULL,
  byte_size INT UNSIGNED NOT NULL,
  duration_ms INT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY command_once (command_id), INDEX created_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS web_voice_reports (
  voice_id CHAR(36) NOT NULL,
  reporter_account_id INT UNSIGNED NOT NULL,
  reporter_char_id INT UNSIGNED NOT NULL,
  sender_char_id INT UNSIGNED NOT NULL,
  reason_code VARCHAR(16) NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (voice_id,reporter_account_id), INDEX sender_idx (sender_char_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
  `CREATE TABLE IF NOT EXISTS web_social_blocks (
  account_id INT UNSIGNED NOT NULL,
  blocked_char_id INT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (account_id,blocked_char_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];

const lines = (output) => (output ? String(output).split(/\r?\n/).filter(Boolean) : []);

// G8L-211 #266 M2: voice block lists in memory, so the voice feed reads no block list per viewer.
// Invalidation: this service is the only writer of web_social_blocks (block / unblock, guarded by
// test-social-feed-rows.mjs); each write drops the account's entry, and a read that was running across
// the write is not cached. Bound: at most `max` accounts, least recently used dropped first.
// A miss joins the other misses of the same moment in one PK read (account_id IN (...), <= 20 per account).
export function createVoiceBlockCache({ sql, max = VOICE_BLOCK_CACHE_MAX }) {
  const cache = new Map(), waiting = new Map(), loading = new Map();
  let running = false;
  const remember = (accountId, set) => {
    cache.delete(accountId);
    cache.set(accountId, set);
    while (cache.size > max) cache.delete(cache.keys().next().value);
  };
  async function flush() {
    if (running || !waiting.size) return;
    running = true;
    const batch = [...waiting].slice(0, VOICE_BLOCK_BATCH);
    for (const [accountId, entry] of batch) {
      waiting.delete(accountId);
      loading.set(accountId, entry);
    }
    try {
      const ids = batch.map(([accountId]) => accountId);
      const lists = new Map(ids.map((accountId) => [accountId, []]));
      for (const line of lines(await sql(
        `SELECT account_id,blocked_char_id FROM (SELECT account_id,blocked_char_id,ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY blocked_char_id) AS n FROM web_social_blocks WHERE account_id IN (${ids.join(',')})) b WHERE n<=${VOICE_BLOCK_LIST_MAX};`,
      ))) {
        const [accountId, charId] = line.split('\t').map(Number);
        lists.get(accountId)?.push(charId);
      }
      for (const [accountId, entry] of batch) {
        const set = new Set(lists.get(accountId));
        if (!entry.stale) remember(accountId, set);
        entry.resolve(set);
      }
    } catch (error) {
      for (const [, entry] of batch) entry.reject(error);
    } finally {
      for (const [accountId, entry] of batch) if (loading.get(accountId) === entry) loading.delete(accountId);
      running = false;
      void flush();
    }
  }
  return {
    get(accountId) {
      const id = Number(accountId);
      // One bad id must not break the shared read of everyone in its batch.
      if (!Number.isSafeInteger(id) || id < 0) return Promise.reject(new Error('VOICE_BLOCK_ACCOUNT_INVALID'));
      const known = cache.get(id);
      if (known) {
        remember(id, known);
        return Promise.resolve(known);
      }
      const pending = waiting.get(id) ?? (loading.get(id)?.stale === false ? loading.get(id) : null);
      if (pending) return pending.promise;
      const entry = { stale: false };
      entry.promise = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
      waiting.set(id, entry);
      void Promise.resolve().then(flush);
      return entry.promise;
    },
    invalidate(accountId) {
      const id = Number(accountId);
      cache.delete(id);
      const entry = loading.get(id);
      if (entry) entry.stale = true;
    },
  };
}

export function createVoiceMessageService({
  sql, decodeHexText, voiceRoot, requestBinary, requestBody, enforceSocialRateLimit,
  readPublicChatCapability, queueOwnershipCommand, randomUUID, json, securityHeaders,
  fs, runtimeMode, env = process.env, now = Date.now, config = resolveVoiceConfig({ runtimeMode, env }),
}) {
  const admitUpload = createItemActionAdmission({ HttpError: VoiceError });
  const fileFor = (voiceId, extension) => join(voiceRoot, `${voiceId}.${extension}`);
  const charIdOf = (account) => {
    const id = Number(account?.characterId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new VoiceError(409, 'CHAT_ACTOR_UNAVAILABLE');
    return id;
  };

  async function capability(account) {
    if (voiceFeatureReason(config)) return { capability: voiceCapability(config, null) };
    const publicCapability = await readPublicChatCapability(account);
    return { capability: voiceCapability(config, publicCapability), stateRow: publicCapability.stateRow };
  }

  async function upload(account, request) {
    const charId = charIdOf(account);
    const commandId = String(request.headers['x-command-id'] ?? '').toLowerCase();
    if (!isVoiceId(commandId)) throw new VoiceError(422, 'invalid_command_id');
    const { capability: open, stateRow } = await capability(account);
    if (!open.outbound) {
      request.resume?.();
      throw new VoiceError(open.reason === 'CHAT_CHARACTER_OFFLINE' ? 409 : 501, open.reason);
    }
    const { mime, extension } = normalizeVoiceUpload(request.headers, config);
    const data = await requestBinary(request, config.maxBytes).catch((error) => {
      throw /語音檔案太大/.test(error?.message) ? new VoiceError(413, 'VOICE_TOO_LARGE') : error;
    });
    const durationMs = validateVoiceData(mime, data, config);
    return admitUpload(account, { commandId, mime, sha256: createHash('sha256').update(data).digest('hex') }, async () => {
    enforceSocialRateLimit(account.accountId, VOICE_RATE_LIMIT_KEY);
    const voiceId = String(randomUUID()).toLowerCase();
    const target = fileFor(voiceId, extension), createdAt = now();
    await fs.writeFile(target, data, { flag: 'wx' });
    try {
      await sql(`INSERT INTO web_social_voice (voice_id,command_id,account_id,char_id,mime_type,file_ext,byte_size,duration_ms,created_at) VALUES ('${voiceId}','${commandId}',${Number(account.accountId)},${charId},'${mime}','${extension}',${data.length},${durationMs},${createdAt});`);
      const command = await queueOwnershipCommand(account, charId, {
        action: VOICE_ACTION, commandId, expectedRevision: stateRow.revision,
      }, { voiceId, durationMs });
      return { commandId: command.commandId, status: command.status, voiceId, transport: 'persistent_agent_command' };
    } catch (error) {
      await sql(`DELETE FROM web_social_voice WHERE voice_id='${voiceId}';`).catch(() => {});
      await fs.unlink(target).catch(() => {});
      throw error;
    }
    }, '/api/social/voice');
  }

  const blocks = createVoiceBlockCache({ sql });
  const blockedSenders = (account) => blocks.get(account.accountId);

  const receiptColumns = 'c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),v.voice_id,v.char_id,v.created_at';
  function receiptRow(line) {
    const [commandId, charId, at, hex, voiceId, storedCharId, createdAt, ...rest] = line.split('\t');
    let text = '';
    try { text = decodeHexText(hex); } catch { text = ''; }
    return [[commandId, charId, at, text, voiceId, storedCharId, createdAt], rest];
  }

  // G8L-211 P-SOCIAL S0: newest window, viewer-independent and shared by concurrent feeds.
  const feedSince = () => now() - Math.min(config.retentionMs, PUBLIC_CHAT_WINDOW_MINUTES * 60000);
  const voiceRows = createSocialVoiceRows({ sql, decodeHexText, maxDurationMs: config.maxDurationMs, since: feedSince });
  // #266 M2: own rejections come from one shared read of the newest rejected clips in the window (created_idx,
  // newest first, bounded); each feed keeps its own <= 20 (the browser matches only its pending clip).
  const rejectedRead = createSharedQuery(sql);
  async function ownRejections(viewer) {
    const { output } = await rejectedRead('rejected', () => ({
      text: `SELECT v.voice_id,c.command_status,c.reason_code,v.char_id FROM web_social_voice v FORCE INDEX (created_idx) STRAIGHT_JOIN persistent_agent_command c ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.created_at>=${feedSince()} AND c.command_status='REJECTED' ORDER BY v.created_at DESC LIMIT ${VOICE_REJECTED_SCAN};`,
    }));
    return lines(output).map((line) => line.split('\t')).filter((row) => Number(row[3]) === viewer).slice(0, VOICE_REJECTED_PER_VIEWER);
  }
  async function feed(account, cursorText) {
    const viewer = charIdOf(account);
    // The shared read is requested before this feed's own reads: one rejected shared read fails every
    // feed sharing it, so a burst of feeds must not crowd it out of the DB queue (#266).
    const rows = voiceFeatureReason(config) ? null : voiceRows(viewer, cursorText);
    rows?.catch(() => {}); // awaited below; never left unhandled when capability() throws
    const { capability: open } = await capability(account);
    if (!rows) return { cursor: null, reset: true, events: [], capability: open };
    // #266 M2: no per-viewer SQL: blocks from memory, own rejections from one shared read.
    const [blocked, own] = await Promise.all([blockedSenders(account), ownRejections(viewer)]);
    // #266 M3/M4: a cursor read that is a gap (600 rows or a page of visible clips after it) re-enters with the newest window.
    const select = ({ clips }, cursor) => selectVoiceEvents(clips, viewer, cursor, { blocked, config, now: now() });
    return {
      ...await feedOrReenter(rows, (cursor) => voiceRows(viewer, cursor), select),
      rejected: selectOwnVoiceRejections(own),
      capability: open,
    };
  }

  // One authorized lookup for playback and report.
  async function visibleVoice(account, voiceId) {
    const viewer = charIdOf(account);
    if (!isVoiceId(voiceId) || voiceFeatureReason(config)) return null;
    const [output, blocked] = await Promise.all([
      sql(`SELECT ${receiptColumns},v.mime_type,v.file_ext FROM web_social_voice v STRAIGHT_JOIN persistent_agent_command c ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.voice_id='${voiceId}' AND c.action='${VOICE_ACTION}' AND c.command_status='CONFIRMED' LIMIT 1;`),
      blockedSenders(account),
    ]);
    const [line] = lines(output);
    if (!line) return null;
    const [row, [mime, extension]] = receiptRow(line);
    const event = parseVoiceReceipt(row, config.maxDurationMs);
    if (!event || voiceExpired(event, config, now()) || !voiceVisible(event, viewer, blocked) ||
        VOICE_TYPES.get(mime) !== extension) return null;
    return { event, mime, extension, own: event.senderCharId === viewer };
  }

  async function serve(account, voiceId, request, response) {
    const voice = await visibleVoice(account, voiceId);
    if (!voice) return json(response, 404, voiceErrorBody('VOICE_NOT_FOUND'));
    let content;
    try { content = await fs.readFile(fileFor(voiceId, voice.extension)); }
    catch { return json(response, 404, voiceErrorBody('VOICE_NOT_FOUND')); }
    const headers = {
      'content-type': voice.mime, 'accept-ranges': 'bytes', 'cache-control': 'private, no-store',
      'content-disposition': 'inline', ...securityHeaders,
    };
    const range = voiceByteRange(request.headers?.range, content.length);
    if (range?.invalid) {
      response.writeHead(416, { ...headers, 'content-range': `bytes */${content.length}` });
      return response.end();
    }
    if (range) {
      response.writeHead(206, { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${content.length}`,
        'content-length': range.end - range.start + 1 });
      return response.end(content.subarray(range.start, range.end + 1));
    }
    response.writeHead(200, { ...headers, 'content-length': content.length });
    return response.end(content);
  }

  async function report(account, voiceId, body) {
    const { reason } = normalizeVoiceReport(body);
    const voice = await visibleVoice(account, voiceId);
    if (!voice || voice.own) throw new VoiceError(404, 'VOICE_NOT_FOUND');
    enforceSocialRateLimit(account.accountId, 'voice_report');
    await sql(`INSERT IGNORE INTO web_voice_reports (voice_id,reporter_account_id,reporter_char_id,sender_char_id,reason_code,created_at) VALUES ('${voiceId}',${Number(account.accountId)},${charIdOf(account)},${voice.event.senderCharId},'${reason}',${now()});`);
    return { reported: true };
  }

  async function listBlocks(account) {
    const output = await sql(`SELECT c.name FROM web_social_blocks b JOIN \`char\` c ON c.char_id=b.blocked_char_id WHERE b.account_id=${Number(account.accountId)} ORDER BY b.created_at LIMIT ${VOICE_BLOCK_LIST_MAX};`);
    return { blocks: lines(output).map((name) => ({ name })), max: VOICE_BLOCK_LIST_MAX };
  }

  // Block by a voice the viewer was allowed to hear; the browser never names
  // a character id.
  async function block(account, body) {
    const voiceId = String(body?.voiceId ?? '');
    const voice = await visibleVoice(account, voiceId);
    if (!voice || voice.own) throw new VoiceError(404, 'VOICE_NOT_FOUND');
    enforceSocialRateLimit(account.accountId, 'voice_block');
    const accountId = Number(account.accountId);
    const count = Number(await sql(`SELECT COUNT(*) FROM web_social_blocks WHERE account_id=${accountId};`));
    if (!(count < VOICE_BLOCK_LIST_MAX)) throw new VoiceError(409, 'VOICE_BLOCK_LIST_FULL');
    try { await sql(`INSERT IGNORE INTO web_social_blocks (account_id,blocked_char_id,created_at) VALUES (${accountId},${voice.event.senderCharId},${now()});`); }
    finally { blocks.invalidate(accountId); } // also when the write's outcome is unknown
    return { blocked: true, ...(await listBlocks(account)) };
  }

  async function unblock(account, body) {
    const name = String(body?.name ?? '');
    if (!name || name.length > 23 || /\p{Cc}/u.test(name)) throw new VoiceError(422, 'VOICE_BLOCK_NAME_INVALID');
    enforceSocialRateLimit(account.accountId, 'voice_block');
    const escaped = name.replaceAll('\\', '\\\\').replaceAll("'", "''");
    try { await sql(`DELETE b FROM web_social_blocks b JOIN \`char\` c ON c.char_id=b.blocked_char_id WHERE b.account_id=${Number(account.accountId)} AND c.name='${escaped}';`); }
    finally { blocks.invalidate(account.accountId); }
    return { unblocked: true, ...(await listBlocks(account)) };
  }

  async function purge(where) {
    const rows = lines(await sql(`SELECT v.voice_id,v.file_ext FROM web_social_voice v ${where} LIMIT ${VOICE_SWEEP_BATCH};`));
    for (const line of rows) {
      const [voiceId, extension] = line.split('\t');
      if (!isVoiceId(voiceId) || ![...VOICE_TYPES.values()].includes(extension)) continue;
      await fs.unlink(fileFor(voiceId, extension)).catch((error) => {
        if (error?.code !== 'ENOENT') throw error;
      });
      await sql(`DELETE FROM web_social_voice WHERE voice_id='${voiceId}';`);
    }
    return rows.length;
  }

  // Retention: expired and Native-rejected clips are deleted. While the
  // feature is closed every stored clip is purged (fail closed).
  async function sweep() {
    if (voiceFeatureReason(config)) {
      let removed = 0, batch;
      while ((batch = await purge('')) > 0) removed += batch;
      return removed;
    }
    const expired = await purge(`WHERE v.created_at<=${now() - config.retentionMs}`);
    // Rejected clips stay one sweep interval so the sender's feed can say why.
    const rejected = await purge(`JOIN persistent_agent_command c ON c.command_id=v.command_id WHERE c.command_status='REJECTED' AND v.created_at<${now() - VOICE_SWEEP_INTERVAL_MS}`);
    return expired + rejected;
  }

  // #266 M2: requests share one retention sweep per interval instead of 2 SQL each; one that is running is
  // awaited, so a request still never runs before a due sweep. A failed sweep is retried next interval.
  let sweeping = null, sweptAt = -Infinity;
  function sweepDue() {
    if (!sweeping && now() - sweptAt >= VOICE_SWEEP_INTERVAL_MS) {
      sweptAt = now();
      sweeping = sweep().finally(() => { sweeping = null; });
    }
    return sweeping;
  }

  async function init() {
    for (const statement of VOICE_SCHEMA_SQL) await sql(statement);
    await fs.mkdir(voiceRoot, { recursive: true });
    // Retention sweep runs on explicit voice requests, never on a timer.
  }

  // Routes below /api/social/ other than the text chat routes.
  async function handle(url, request, response, account) {
    const path = url.pathname;
    try {
      await sweepDue();
      if (path === '/api/social/voice-feed' && request.method === 'GET')
        return json(response, 200, await feed(account, url.searchParams.get('cursor'))), true;
      if (path === '/api/social/blocks' && request.method === 'GET')
        return json(response, 200, await listBlocks(account)), true;
      if (path === '/api/social/blocks' && request.method === 'POST')
        return json(response, 200, await block(account, await requestBody(request))), true;
      if (path === '/api/social/blocks/remove' && request.method === 'POST')
        return json(response, 200, await unblock(account, await requestBody(request))), true;
      const match = /^\/api\/social\/voice\/([^/]+)(\/report)?$/.exec(path);
      if (match && !match[2] && request.method === 'GET') return await serve(account, match[1], request, response), true;
      if (match && match[2] && request.method === 'POST')
        return json(response, 200, await report(account, match[1], await requestBody(request))), true;
    } catch (error) {
      if (!(error instanceof VoiceError)) throw error;
      return json(response, error.statusCode, voiceErrorBody(error.code, config)), true;
    }
    return false;
  }

  async function handleUpload(account, request, response) {
    try {
      return json(response, 202, await upload(account, request));
    } catch (error) {
      if (!(error instanceof VoiceError)) throw error;
      return json(response, error.statusCode, voiceErrorBody(error.code, config));
    }
  }

  // /api/social capability flag for the record button (no extra query).
  const outbound = (publicCapability) => voiceCapability(config, publicCapability).outbound === true;

  return { config, outbound, init, sweep, handle, handleUpload, upload, feed, serve, report, block, unblock, listBlocks, stop() {} };
}
