// G8L-211 P-SOCIAL S0: one visibility rule for the social feed GET and (S1) push.
// The SQL selects viewer-independent columns only. socialRowEligible applies the
// conditions the pre-S0 GET kept in its WHERE (confirmed, result present, 30 minute
// window, enabled action, resident sender or the viewer itself; voice: stored clip
// row inside the retention window); the contract parse / visible / project follow.
// Viewer-independent SQL lets concurrent readers share one query (createSharedQuery).
import {
  PUBLIC_CHAT_FEED_LIMIT, PUBLIC_CHAT_WINDOW_MINUTES, decodePublicChatCursor, encodePublicChatCursor, parsePublicChatReceipt,
  projectChatEvent, publicChatVisible,
} from './public-chat-contract.mjs';
import {
  EMOTION_ACTION, EMOTION_NATIVE_RECEIPT, emotionVisible, parseEmotionReceipt, projectEmotionEvent,
} from './emotion-contract.mjs';
import {
  VOICE_ACTION, parseVoiceReceipt, projectVoiceEvent, voiceExpired, voiceFeatureReason, voiceVisible,
} from './voice-message-contract.mjs';

export const SOCIAL_FEED_ROW_LIMIT = 600;
const confirmedMs = 'ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000)';
const windowSql = `c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${PUBLIC_CHAT_WINDOW_MINUTES} MINUTE`;
// Chat and emotion rows: resident is NULL when the sender has no live status row.
const COMMAND_COLUMNS = `c.command_id,c.char_id,${confirmedMs},HEX(c.result_json),c.action,c.command_status,` +
  `IF(s.char_id IS NULL,NULL,s.resident=1),${windowSql}`;
const VOICE_COLUMNS = `c.command_id,c.char_id,${confirmedMs},HEX(c.result_json),c.action,c.command_status,` +
  'v.voice_id,v.char_id,v.created_at';

export function socialRowColumnsSql(kind) {
  return kind === 'voice' ? VOICE_COLUMNS : COMMAND_COLUMNS;
}
// Push reads one command by primary key (`FROM persistent_agent_command c <join> WHERE c.command_id=...`);
// the GET drives from its own indexes below. Both select the same columns.
export function socialRowJoinSql(kind) {
  return kind === 'voice'
    ? 'LEFT JOIN web_social_voice v ON v.command_id=c.command_id AND v.char_id=c.char_id'
    : 'LEFT JOIN persistent_agent_live_status s ON s.char_id=c.char_id';
}

const actionList = (actions) => actions.filter((action) => /^[a-z_]{1,48}$/.test(action)).map((action) => `'${action}'`).join(',');
// Cursor pushdown keeps "the oldest rows after the cursor"; without a cursor the newest window is read.
const afterCursorSql = (cursor) => (cursor
  ? ` AND (${confirmedMs}>${cursor.at} OR (${confirmedMs}=${cursor.at} AND c.command_id>'${cursor.commandId}'))` : '');
const orderSql = (cursor) => (cursor ? 'ORDER BY c.confirmed_at,c.command_id' : 'ORDER BY c.confirmed_at DESC,c.command_id DESC');

// Chat + emotion GET: same index path as before, without any viewer condition.
export function socialCommandFeedSql(actions, cursor = null) {
  return `SELECT ${COMMAND_COLUMNS} FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c ` +
    `FORCE INDEX (ix_agent_command_pending) ON c.char_id=s.char_id AND c.command_status='CONFIRMED' AND ${windowSql} ` +
    `WHERE c.action IN (${actionList(actions)}) AND c.result_json IS NOT NULL${afterCursorSql(cursor)} ` +
    `${orderSql(cursor)} LIMIT ${SOCIAL_FEED_ROW_LIMIT};`;
}
export function socialVoiceFeedSql(since, cursor = null) {
  return `SELECT ${VOICE_COLUMNS} FROM web_social_voice v FORCE INDEX (created_idx) STRAIGHT_JOIN persistent_agent_command c ` +
    `ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.created_at>=${Number(since)} AND c.action='${VOICE_ACTION}' ` +
    `AND c.command_status='CONFIRMED' AND c.result_json IS NOT NULL${afterCursorSql(cursor)} ${orderSql(cursor)} LIMIT ${SOCIAL_FEED_ROW_LIMIT};`;
}

const nullable = (value) => (value === undefined || value === 'NULL' ? null : value);
// One object per output line; `tuple` is the row shape the contract parsers take.
export function parseSocialRows(kind, output, decodeHexText) {
  const rows = [];
  for (const line of String(output ?? '').split(/\r?\n/)) {
    if (!line) continue;
    const f = line.split('\t'), [commandId, charId, at, hex, action, status] = f;
    let text = null;
    if (nullable(hex) !== null) {
      try { text = decodeHexText(hex); } catch { text = ''; }
    }
    if (kind === 'voice') {
      const voiceId = nullable(f[6]), storedCharId = nullable(f[7]), createdAt = nullable(f[8]);
      rows.push({ commandId, charId: Number(charId), at, text, action, status, voiceId,
        createdAt: createdAt === null ? null : Number(createdAt), tuple: [commandId, charId, at, text, voiceId, storedCharId, createdAt] });
    } else {
      const resident = nullable(f[6]);
      rows.push({ commandId, charId: Number(charId), at, text, action, status, resident: resident === null ? null : Number(resident),
        fresh: f[7] === '1', tuple: [commandId, charId, at, text, action] });
    }
  }
  return rows;
}

// ctx: chat/emotion { actions } (enabled actions); voice { since }.
export function socialRowEligible(kind, row, viewerCharId, ctx = {}) {
  if (!row || row.status !== 'CONFIRMED' || row.text === null) return false;
  if (kind === 'voice')
    return row.action === VOICE_ACTION && row.voiceId !== null && row.createdAt !== null && row.createdAt >= Number(ctx.since);
  const viewer = Number(viewerCharId);
  return row.fresh && (ctx.actions ?? []).includes(row.action) &&
    (row.resident === 1 || (row.resident === 0 && row.charId === viewer));
}

// The contract receipt of a row, parsed once and cached on the row; viewer independent, so all
// readers of a shared read use the same receipt object (the selectors never mutate it).
export function socialRowReceipt(kind, row, maxDurationMs) {
  if (row.receiptFor !== maxDurationMs || !('receipt' in row)) {
    row.receipt = kind === 'voice' ? parseVoiceReceipt(row.tuple, maxDurationMs)
      : row.action === EMOTION_ACTION ? parseEmotionReceipt(row.tuple) : parsePublicChatReceipt(row.tuple);
    row.receiptFor = maxDurationMs;
  }
  return row.receipt;
}

// The browser event this viewer gets for one row, or null. Voice ctx adds { config, now, blocked }.
export function socialEventFor(kind, row, viewerCharId, ctx = {}) {
  if (!socialRowEligible(kind, row, viewerCharId, ctx)) return null;
  if (kind === 'voice') {
    if (voiceFeatureReason(ctx.config)) return null;
    const event = socialRowReceipt(kind, row, ctx.config?.maxDurationMs);
    return event && !voiceExpired(event, ctx.config, ctx.now) && voiceVisible(event, viewerCharId, ctx.blocked)
      ? projectVoiceEvent(event, viewerCharId) : null;
  }
  const event = socialRowReceipt(kind, row);
  if (row.action === EMOTION_ACTION) return event && emotionVisible(event, viewerCharId) ? projectEmotionEvent(event, viewerCharId) : null;
  return event && publicChatVisible(event, viewerCharId) ? projectChatEvent(event, viewerCharId) : null;
}

// Concurrent readers of the same key share one query. A reader never joins a query that
// started before it arrived: it waits for that one and shares the next, so no result is
// older than its request. build() runs when the query starts. No cache, no timer.
export function createSharedQuery(sql) {
  const pending = new Map(), running = new Map();
  return function shared(key, build) {
    const waiting = pending.get(key);
    if (waiting) return waiting;
    const prior = running.get(key);
    const next = (prior ? prior.then(() => {}, () => {}) : Promise.resolve()).then(async () => {
      pending.delete(key);
      const built = build();
      const query = sql(built.text);
      running.set(key, query);
      try { return { ...built, output: await query }; }
      finally { if (running.get(key) === query) running.delete(key); }
    });
    pending.set(key, next);
    return next;
  };
}

const compareKey = (a, b) => a.at - b.at || (a.commandId < b.commandId ? -1 : a.commandId > b.commandId ? 1 : 0);
// What one read scanned: the newest (confirmed_at, command_id) key of its rows and whether it hit the LIMIT.
export function socialFeedScan(rows) {
  let last = null;
  for (const row of rows) {
    const key = { at: Number(row.at), commandId: row.commandId };
    if (Number.isSafeInteger(key.at) && (!last || compareKey(key, last) > 0)) last = key;
  }
  return { last, full: rows.length >= SOCIAL_FEED_ROW_LIMIT };
}
// #266 M1/M3: rows hidden from this viewer must not hold its cursor in place. A read that returned every row
// this viewer may see up to the last scanned row moves the cursor there: a newest-window read always (it returns
// the newest visible rows), a cursor read when it returned fewer events than the feed limit. Only a cursor read
// that hit the feed limit keeps its last returned event (feedOrReenter re-enters before that). So a later read
// is a gap only when a page of visible rows or 600 rows arrived after this read, and a first read with no event
// never hands out the empty cursor (oldest end).
export function advanceFeedCursor(feed, cursorText, scan, limit = PUBLIC_CHAT_FEED_LIMIT) {
  if (!scan?.last || (decodePublicChatCursor(cursorText) && feed.events.length >= limit)) return feed;
  const current = decodePublicChatCursor(feed.cursor);
  return current && compareKey(current, scan.last) >= 0 ? feed : { ...feed, cursor: encodePublicChatCursor(scan.last) };
}

// #266 M3/M4 (rule 11): a cursor read is a gap when it filled the LIMIT (600+ rows after the cursor) or when this
// viewer's selection filled the feed limit (a page or more of visible events after the cursor). A gap is not read
// page by page: the same request re-enters with the newest window (the shared no-cursor read) and answers with
// reset:true. first = the read already started for the request's cursor (commandRows / voiceRows: { scan, cursor });
// read(null) re-enters; select(rows, cursor) -> this viewer's feed. Returns the feed with its cursor advanced.
export async function feedOrReenter(first, read, select, limit = PUBLIC_CHAT_FEED_LIMIT) {
  let rows = await first;
  if (rows.cursor) {
    const feed = rows.scan.full ? null : select(rows, rows.cursor);
    if (feed && feed.events.length < limit) return advanceFeedCursor(feed, rows.cursor, rows.scan, limit);
    rows = await read(null);
  }
  return advanceFeedCursor(select(rows, null), null, rows.scan, limit);
}

// Rows of one shared read, parsed once for all the readers that share it.
function rowsOf(memo, kind, read, decodeHexText) {
  let parsed = memo.get(read);
  if (!parsed) {
    const rows = parseSocialRows(kind, read.output, decodeHexText);
    memo.set(read, parsed = { rows, scan: socialFeedScan(rows) });
  }
  return parsed;
}

export function createSocialFeedReader({ sql, decodeHexText, emotionReceipt = EMOTION_NATIVE_RECEIPT }) {
  const shared = createSharedQuery(sql), memo = new WeakMap();
  return {
    // For the system feed and global mirror reads: viewer-independent too.
    db: { sql: async (text) => (await shared(text, () => ({ text }))).output, decodeHexText },
    // Parsed receipts this viewer may see (for selectChatEvents / mergeEmotionEvents); emotion is null while closed.
    // One read for the cursor (null when absent or invalid); scan and cursor are for feedOrReenter.
    async commandRows(viewerCharId, cursorText, chatActions) {
      const actions = [...chatActions, ...(emotionReceipt === true ? [EMOTION_ACTION] : [])];
      const cursor = decodePublicChatCursor(cursorText) ? String(cursorText) : null;
      const text = socialCommandFeedSql(actions, decodePublicChatCursor(cursor));
      const { rows: all, scan } = rowsOf(memo, 'chat', await shared(text, () => ({ text })), decodeHexText);
      const rows = all.filter((row) => socialRowEligible('chat', row, viewerCharId, { actions }));
      const receipts = (emotionRows) => rows.filter((row) => (row.action === EMOTION_ACTION) === emotionRows)
        .map((row) => socialRowReceipt('chat', row));
      return { chat: receipts(false), emotion: emotionReceipt === true ? receipts(true) : null, scan, cursor };
    },
  };
}

// Voice feed: one read for the cursor (null when absent or invalid): parsed clips for selectVoiceEvents, scan and
// cursor for feedOrReenter; since = now - window, taken when the shared query starts.
export function createSocialVoiceRows({ sql, decodeHexText, since, maxDurationMs }) {
  const shared = createSharedQuery(sql), memo = new WeakMap();
  return async function voiceRows(viewerCharId, cursorText) {
    const cursor = decodePublicChatCursor(cursorText) ? String(cursorText) : null;
    const read = await shared(`voice:${cursor ?? ''}`, () => {
      const start = since();
      return { text: socialVoiceFeedSql(start, decodePublicChatCursor(cursor)), since: start };
    });
    const { rows, scan } = rowsOf(memo, 'voice', read, decodeHexText);
    const clips = rows.filter((row) => socialRowEligible('voice', row, viewerCharId, { since: read.since }))
      .map((row) => socialRowReceipt('voice', row, maxDurationMs));
    return { clips, scan, cursor };
  };
}
