// G8L-211 W2-A：Web 伺服器端的指令結果推送過渡版（指令結果推送合約 v0.4 §7、§2；Native 送 command frame（N3）之前使用）。
// - 在途名單：INSERT 之前登記；GET／冪等 POST 讀到非終態會重新登記。只在終態或 TTL（150 秒）時移除，不跟 viewer 綁在一起。
// - 讀取只由 PA_RESULT wake 觸發：V2 每次 wake、每個角色最多 1 次 PK 查詢；V1 只讀 30 秒內的在途、每次 ≤256 列；
//   查詢中又來的 wake 合併成最多再跑 1 次。0 人看、沒有在途就 0 讀取。沒有任何計時器、不輪詢。
// - (status, reasonCode) 每變一次推一次，且同一指令的 outcomeRank 不下降才推（V1／V2 並行時舊狀態晚到不倒退）；QUEUED／ACCEPTED(NULL) 不推；分類只用 commandOutcome（規則 A1）。
// - 收據白名單：只有「GET 本來就回收據」的 action 才帶；world_map_teleport v1／town 一律 null（TP fence marker）；hunt 與 v2 farm 只帶路線鍵（W-HUNT-a）；
//   Kafra 的 4 個陣列與 reconciliation 在 SQL 端用 JSON_REMOVE 拿掉，frame 用 rx 標明。
// 前提：只有一個 dashboard process（PA_RESULT 是單埠 UDP，名單在記憶體）。
import { commandOutcome, isTerminalOutcome, outcomeRank } from './dashboard/command-outcome.mjs';
import { AUCTION_ACTIONS } from './dashboard/auction-contract.mjs';
import { GACHA_ACTIONS } from './gacha-transaction.mjs';
import { WEB_OWN_ACTIONS } from './command-table.mjs';

const webOwnActions = new Set(WEB_OWN_ACTIONS);
const isWebOwnSettled = row => webOwnActions.has(row.action) && ['CONFIRMED', 'REJECTED'].includes(row.status);

export const COMMAND_PUSH_TTL_MS = 150_000;
const REGISTER_REJECT_LOG_MAX = 32; // log lines per TTL window only; metrics.registerRejected keeps counting
export const COMMAND_LINE_MAX_BYTES = 4096;
export const COMMAND_RECEIPT_MAX_BYTES = 3584;
const STORAGE_OMIT_KEYS = Object.freeze(['inventoryBefore', 'inventoryAfter', 'storageBefore', 'storageAfter', 'reconciliation']);
export const RECEIPT_OMIT_KEYS = Object.freeze({ service_storage_deposit: STORAGE_OMIT_KEYS, service_storage_withdraw: STORAGE_OMIT_KEYS });
// The actions whose GET returns a receipt today (dashboard.mjs readOwnershipCommand); world tree actions are added by the caller.
// G8L-211 P-ASYNC-Q (鐵律 2): stat and skill allocation are accepted without waiting, so their CONFIRMED result carries the
// changed cell on the push: N-STAT {stat,value,points,applied}, skill {skillId,level,points,up} (Native result_json).
export const STATIC_RECEIPT_ACTIONS = Object.freeze(['allocate_stat_point', 'allocate_skill_point',
  'service_job_change', 'service_shop_buy', 'service_shop_sell',
  'service_refine_item', 'service_card_synthesis', 'service_enter', ...Object.keys(RECEIPT_OMIT_KEYS), ...GACHA_ACTIONS,
  ...Object.keys(AUCTION_ACTIONS), ...WEB_OWN_ACTIONS]);
// G8L-211 W-HUNT-a (P-ASYNC-5 §2.3, §6; control ruling 2): the go-farm route receipt. Key = action + kind + version: `hunt`, and
// `world_map_teleport` intentVersion 2 kind 'farm' (v1 and town keep NULL: their result_json holds the TP fence marker). Only these
// keys leave the DB; `stage` is not a receipt key, it is the command frame's own field (command.stage, the one film signal).
export const JOURNEY_RECEIPT_KEYS = Object.freeze(['route', 'map', 'prevMap', 'cooldownUntil', 'nextMap']);
const JOURNEY_RECEIPT_SQL = `(c.action='hunt' OR c.action='world_map_teleport' AND JSON_EXTRACT(c.payload,'$.intentVersion')=2 AND ` +
  `JSON_UNQUOTE(JSON_EXTRACT(c.payload,'$.kind'))='farm')`;
const JOURNEY_RECEIPT_OBJECT = `JSON_OBJECT(${[...JOURNEY_RECEIPT_KEYS, 'stage'].map((key) => `'${key}',JSON_EXTRACT(c.result_json,'$.${key}')`).join(',')})`;
export const isJourneyReceiptRow = (row) => row?.action === 'hunt' || row?.action === 'world_map_teleport' &&
  row.payload?.intentVersion === 2 && row.payload?.kind === 'farm';
const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ACTION_NAME = /^[a-z][a-z0-9_]{0,47}$/;
// Web's own terminal for an abandon that Native never received: Native cannot push it, so it is not a compared result.
const isAbandonTombstone = (row) => row.action === 'abandon' && row.status === 'ABANDONED' && row.reasonCode === 'COMMAND_NOT_DELIVERED';
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
// G8L-211 J-D3 S4 (D04-SPEC §4, Native notify_command_result): a terminal's `values` leave the receipt for command.values,
// whole or not at all (≤ 3072 bytes); outside a terminal they are dropped. The Web view repeats Native's lift.
export const VALUES_ACTIONS = Object.freeze(Object.keys(AUCTION_ACTIONS));
export const COMMAND_VALUES_MAX_BYTES = 3072;
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const quoted = (values) => values.map((value) => `'${value}'`).join(',');

// One SELECT for the ids; ids and action names are validated, never escaped user text. accountId adds the GET's
// ownership join. The receipt column is NULL outside the whitelist, so a TP marker never leaves the DB.
export function commandViewSql({ ids, charId = null, accountId = null, receiptActions = STATIC_RECEIPT_ACTIONS, admission = false }) {
  const safeIds = ids.map((id) => String(id).toLowerCase()).filter((id) => COMMAND_ID.test(id));
  if (!safeIds.length) throw new Error('command ids required');
  const omitted = Object.keys(RECEIPT_OMIT_KEYS);
  const plain = [...receiptActions].filter((action) => ACTION_NAME.test(action) && !omitted.includes(action));
  const receipt = `CASE WHEN c.action IN (${quoted(omitted)}) THEN JSON_REMOVE(c.result_json,${quoted(STORAGE_OMIT_KEYS.map((key) => `$.${key}`))})` +
    ` WHEN c.action IN (${quoted(plain)}) THEN c.result_json WHEN ${JOURNEY_RECEIPT_SQL} THEN ${JOURNEY_RECEIPT_OBJECT} ELSE NULL END`;
  const where = [`c.command_id IN (${quoted(safeIds)})`, charId !== null && `c.char_id=${Number(charId)}`,
    accountId !== null && `s.account_id=${Number(accountId)}`].filter(Boolean).join(' AND ');
  return `SELECT c.command_id,c.char_id,c.action,c.expected_revision,c.command_status,COALESCE(c.reason_code,''),` +
    `COALESCE(c.resulting_revision,''),COALESCE(ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),''),HEX(COALESCE(${receipt},'')),c.command_seq,` +
    `HEX(COALESCE(CASE WHEN c.action IN ('world_map_teleport','stop_farm') THEN ` +
    `JSON_OBJECT('intentVersion',JSON_EXTRACT(c.payload,'$.intentVersion'),'kind',JSON_EXTRACT(c.payload,'$.kind'),` +
    `'nextFarmMap',JSON_EXTRACT(c.payload,'$.nextFarmMap')) ELSE NULL END,''))` +
    (admission ? ',c.payload_hash,s.account_id' : '') +
    ` FROM persistent_agent_command c${admission ? ' LEFT JOIN persistent_agent_state s ON s.char_id=c.char_id' : accountId !== null ? ' JOIN persistent_agent_state s ON s.char_id=c.char_id' : ''} WHERE ${where}${admission ? ' LIMIT 1' : ''};`;
}

export function parseCommandViewRows(text) {
  return String(text ?? '').split(/\r?\n/).filter(Boolean).map((line) => {
    const c = line.split('\t');
    let payload = null;
    try { if (c[10]) payload = JSON.parse(Buffer.from(c[10], 'hex').toString('utf8')); } catch {}
    return {
      row: { commandId: c[0], charId: Number(c[1]), action: c[2], expectedRevision: Number(c[3]), status: c[4],
        reasonCode: c[5] || null, resultingRevision: c[6] ? Number(c[6]) : null, confirmedAt: c[7] ? Number(c[7]) : null,
        seq: Number(c[9]), payload },
      raw: c[8] ? Buffer.from(c[8], 'hex').toString('utf8') : '',
    };
  });
}

// The `command` object of a t:"command" frame (§2.1); HTTP responses use the same object (§2.2). The receipt is the raw
// result_json (no parser), null outside the whitelist or when it is not a JSON object. The JS omit repeats the SQL one.
export function buildCommandView(row, rawResultJson, receiptActions = STATIC_RECEIPT_ACTIONS) {
  const journey = isJourneyReceiptRow(row);
  const allowed = journey || (receiptActions instanceof Set ? receiptActions.has(row.action) : receiptActions.includes(row.action));
  let receipt = null, stage = null;
  if (allowed && rawResultJson) {
    try { const value = JSON.parse(rawResultJson); if (value && typeof value === 'object' && !Array.isArray(value)) receipt = value; } catch {}
  }
  if (journey && receipt) { // the JS boundary repeats the SQL one (the first-acceptance view has no SELECT)
    stage = receipt.stage === 'travel' ? 'travel' : null;
    const kept = Object.fromEntries(JOURNEY_RECEIPT_KEYS.filter((key) => receipt[key] !== undefined && receipt[key] !== null)
      .map((key) => [key, receipt[key]]));
    receipt = Object.keys(kept).length ? kept : null;
  }
  let values = null;
  if (receipt && VALUES_ACTIONS.includes(row.action) && Object.hasOwn(receipt, 'values')) {
    if (['CONFIRMED', 'REJECTED'].includes(row.status) && bytes(receipt.values) <= COMMAND_VALUES_MAX_BYTES) values = receipt.values;
    delete receipt.values;
  }
  const omit = receipt ? RECEIPT_OMIT_KEYS[row.action] : null;
  if (omit) for (const key of omit) delete receipt[key];
  // Public intent is a classification, never the stored route, policy or account payload.
  // Repeat the SQL boundary for the first-acceptance view (which has no SELECT).
  const intent = row.payload;
  let payload = null;
  if (intent && typeof intent === 'object' && !Array.isArray(intent) && intent.intentVersion === 2) {
    if (row.action === 'world_map_teleport' && intent.kind === 'farm') payload = { intentVersion: 2, kind: 'farm' };
    else if (row.action === 'stop_farm' && typeof intent.nextFarmMap === 'string' && /^[a-z0-9_]{1,31}$/.test(intent.nextFarmMap))
      payload = { intentVersion: 2, nextFarmMap: intent.nextFarmMap };
  }
  return { commandId: row.commandId, charId: row.charId, action: row.action, status: row.status, reasonCode: row.reasonCode,
    expectedRevision: row.expectedRevision, resultingRevision: row.resultingRevision, confirmedAt: row.confirmedAt, receipt,
    ...(stage ? { stage } : {}), ...(Number.isSafeInteger(row.seq) && row.seq > 0 ? { seq: row.seq } : {}),
    ...(payload ? { payload } : {}), ...(omit ? { rx: [...omit] } : {}), ...(values ? { values } : {}) };
}

// Whole line ≤ 4096 bytes and receipt ≤ 3584 bytes; otherwise receipt:null + rt:1 (never a partial receipt).
export function buildCommandFrame(view, { epoch = null, aid = 0, ts, mt }) {
  const frame = { type: 'command', v: 1, t: 'command', cid: view.charId, ...(aid ? { aid } : {}), epoch, ts, mt, command: view };
  if (!view.receipt || (bytes(view.receipt) <= COMMAND_RECEIPT_MAX_BYTES && bytes(frame) <= COMMAND_LINE_MAX_BYTES)) return { frame, truncated: false };
  const { rx: _omitted, ...rest } = view;
  return { frame: { ...frame, command: { ...rest, receipt: null }, rt: 1 }, truncated: true };
}

export function createCommandResultPush({ sql, broker, resultWake = null,
  conflictError = () => Object.assign(new Error('idempotency_conflict'), { statusCode: 409 }),
  receiptActions = STATIC_RECEIPT_ACTIONS, clock = Date.now,
  log = (line) => console.warn(line), ttlMs = COMMAND_PUSH_TTL_MS, perCharacterLimit = 16, globalLimit = 4096,
  v1WindowMs = 30_000, v1RowLimit = 256, onSettled = null }) {
  const allowed = new Set(receiptActions);
  const inflight = new Map(); // charId -> Map(commandId -> { action, since, lastSent: {status, reason} | null })
  const reads = new Map(); // charId -> { running, again } (V2)
  let v1 = null; // { running, again } while a V1 read is in flight
  const reported = new Set();
  let count = 0;
  const metrics = { registered: 0, registerRejected: 0, expired: 0, wakes: 0, queries: 0, rows: 0, frames: 0,
    receiptTruncated: 0, unregisteredReasons: 0, errors: 0,
    sourceMatched: 0, sourceMismatch: 0, webOnly: 0, nativeOnly: 0, sourceRejected: 0, sourceUncomparable: 0, nativeToWebMs: null,
    coverage: {} };
  let rejectLogged = 0, rejectWindowAt = 0;
  // G8L-211 W-RESULT-b1 (m1-plan §3.3): both-period evidence. commandId -> { action, since, web, native, settled }: each side's
  // first terminal (status, reasonCode), memory only, capped at globalLimit; no read, no wait, no resend. Deleted with J4.
  const sources = new Map();
  // J-D3 S4 (D-05): a compared entry has done its work, so it is the first to give its slot to a new id (the cap is unchanged);
  // until then it still absorbs a repeated side. coverage: per action, every settled id lands in exactly one bucket.
  const compared = new Set();
  let sourceLogged = 0, sourceWindowAt = 0, coverageAt = clock(), coverageDirty = false;
  const COVERAGE_ACTIONS_MAX = 256;
  function tally(action, bucket) {
    const key = Object.hasOwn(metrics.coverage, action) || Object.keys(metrics.coverage).length < COVERAGE_ACTIONS_MAX ? action : '(other)';
    const row = metrics.coverage[key] ??= { matched: 0, mismatch: 0, uncomparable: 0, webOnly: 0, nativeOnly: 0 };
    row[bucket] += 1; coverageDirty = true;
  }
  // Canonical projection of one side: owner/action, terminal, reason and the direct after-values; transport fields are not compared.
  const project = (command) => ({ charId: Number(command.charId), action: command.action, values: command.values === undefined ? undefined :
    JSON.stringify(canonical(command.values)) });
  const active = () => (broker.settings?.commandSource ?? 'web') !== 'native';
  const comparing = () => (broker.settings?.commandSource ?? 'web') !== 'web';
  const viewers = (cid) => [...(broker.byCharacter?.get(cid) ?? [])].filter((viewer) => viewer.delta && !viewer.closed);
  const classify = (row) => commandOutcome(row, { onUnregistered: (reason) => {
    if (reported.has(reason) || reported.size >= 256) return;
    reported.add(reason);
    metrics.unregisteredReasons += 1;
    log(`COMMAND_REASON_UNREGISTERED ${JSON.stringify({ reasonCode: reason, action: row.action })}`);
  } });

  function remove(cid, id) {
    const entries = inflight.get(cid);
    if (!entries?.delete(id)) return;
    count -= 1;
    if (!entries.size) inflight.delete(cid);
  }
  // TTL expiry is silent and read-free; it runs only when a character's list is touched (no timer).
  function prune(cid, now = clock()) {
    for (const [id, entry] of inflight.get(cid) ?? []) if (now - entry.since >= ttlMs) { remove(cid, id); metrics.expired += 1; }
    sweep(now);
    return inflight.get(cid) ?? null;
  }
  function sourceLog(line, now) {
    if (now - sourceWindowAt >= ttlMs) { sourceWindowAt = now; sourceLogged = 0; } // same cap as COMMAND_PUSH_REGISTER_REJECTED
    if (sourceLogged < REGISTER_REJECT_LOG_MAX) { sourceLogged += 1; log(line); }
  }
  // Insertion order is age order (since is never renewed), so expiry stops at the first live entry.
  function sweep(now) {
    for (const [id, entry] of sources) {
      if (now - entry.since < ttlMs) break;
      sources.delete(id); compared.delete(id);
      if (entry.web && !entry.native) {
        metrics.webOnly += 1; tally(entry.action, 'webOnly');
        sourceLog(`COMMAND_SOURCE_WEB_ONLY ${JSON.stringify({ commandId: id, action: entry.action })}`, now);
      } else if (entry.native && !entry.web) { metrics.nativeOnly += 1; tally(entry.action, 'nativeOnly'); }
    }
    // Event-driven, at most once per TTL window and only after a change (no timer): the observation window's denominator.
    if (coverageDirty && now - coverageAt >= ttlMs) {
      coverageAt = now; coverageDirty = false;
      log(`COMMAND_COVERAGE ${JSON.stringify({ rejected: metrics.sourceRejected, open: sources.size, actions: metrics.coverage })}`);
    }
  }
  // One terminal per side per commandId; the second side compares. Returns the entry, or null when not comparing or full.
  function observe(side, command) {
    if (!comparing() || isAbandonTombstone(command) || isWebOwnSettled(command)) return null; // Web-only terminals have no Native counterpart
    const id = String(command.commandId).toLowerCase(), now = clock();
    sweep(now);
    // A re-read of a result older than the TTL is history, not a live result of either side (it would count as WEB_ONLY).
    if (Number.isFinite(command.confirmedAt) && now - command.confirmedAt >= ttlMs) return null;
    let entry = sources.get(id);
    if (!entry) {
      if (sources.size >= globalLimit && compared.size) { const oldest = compared.values().next().value; compared.delete(oldest); sources.delete(oldest); }
      if (sources.size >= globalLimit) { metrics.sourceRejected += 1; return null; }
      entry = { action: command.action, since: now, web: null, native: null, settled: false };
      sources.set(id, entry);
    }
    if (entry[side]) return entry;
    entry[side] = { status: command.status, reasonCode: command.reasonCode ?? null, at: now, view: project(command) };
    const { web, native } = entry;
    if (!web || !native) return entry;
    compared.add(id);
    metrics.nativeToWebMs = web.at - native.at;
    const same = web.status === native.status && web.reasonCode === native.reasonCode;
    const owner = web.view.charId === native.view.charId && web.view.action === native.view.action;
    // A value present on one side only cannot be compared: a coverage gap, never a match.
    const field = !same ? null : !owner ? 'owner' : web.view.values === native.view.values ? null
      : web.view.values === undefined || native.view.values === undefined ? 'uncomparable' : 'values';
    if (same && !field) { metrics.sourceMatched += 1; tally(entry.action, 'matched'); }
    else if (field === 'uncomparable') {
      metrics.sourceUncomparable += 1; tally(entry.action, 'uncomparable');
      sourceLog(`COMMAND_SOURCE_UNCOMPARABLE ${JSON.stringify({ commandId: id, action: entry.action,
        web: web.view.values !== undefined, native: native.view.values !== undefined })}`, now);
    } else {
      metrics.sourceMismatch += 1; tally(entry.action, 'mismatch');
      sourceLog(`COMMAND_SOURCE_MISMATCH ${JSON.stringify({ commandId: id, action: entry.action,
        web: { status: web.status, reasonCode: web.reasonCode }, native: { status: native.status, reasonCode: native.reasonCode },
        ...(field ? { field } : {}) })}`, now);
    }
    return entry;
  }
  // onSettled once per commandId while comparing (Native frame or Web terminal, whichever first); web mode is unchanged.
  // onSettled MUST be idempotent per commandId: with no entry (table full, history, tombstone) each side calls it, so one id can fire twice.
  function settledOnce(row, side) {
    const entry = observe(side, row);
    if (entry?.settled) return;
    if (entry) entry.settled = true;
    try { onSettled?.(row); } catch {}
  }
  // A Native command frame (relay, both/native only): classify, compare and settle the caller's bookkeeping. The in-flight
  // entry stays, so the Web side still reaches its own terminal for the comparison.
  function observeNative(command) {
    if (!comparing() || !command || !COMMAND_ID.test(String(command.commandId ?? '').toLowerCase())) return;
    if (isTerminalOutcome(commandOutcome(command))) settledOnce(command, 'native');
  }
  broker.relay?.onEvent?.((event) => { if (event?.type === 'command') observeNative(event.command); });
  function register(charId, commandId, action = null) {
    const cid = Number(charId), id = String(commandId ?? '').toLowerCase();
    if ((!active() && !webOwnActions.has(action)) || !Number.isSafeInteger(cid) || cid <= 0 || !COMMAND_ID.test(id)) return false;
    const now = clock(), existing = prune(cid, now)?.get(id);
    if (existing) { existing.since = now; if (action) existing.action = action; return true; }
    if (count >= globalLimit) for (const other of [...inflight.keys()]) prune(other, now);
    if ((inflight.get(cid)?.size ?? 0) >= perCharacterLimit || count >= globalLimit) {
      metrics.registerRejected += 1;
      if (now - rejectWindowAt >= ttlMs) { rejectWindowAt = now; rejectLogged = 0; } // the cap renews once per TTL window
      if (rejectLogged < REGISTER_REJECT_LOG_MAX) { rejectLogged += 1; log(`COMMAND_PUSH_REGISTER_REJECTED ${JSON.stringify({ characterId: cid, perCharacter: inflight.get(cid)?.size ?? 0, total: count })}`); }
      return false;
    }
    if (!inflight.has(cid)) inflight.set(cid, new Map());
    inflight.get(cid).set(id, { action, since: now, lastSent: null });
    count += 1;
    metrics.registered += 1;
    return true;
  }

  function publish(row, raw) {
    const now = clock();
    const { frame, truncated } = buildCommandFrame(buildCommandView(row, raw, allowed), {
      epoch: broker.relay?.position?.(row.charId)?.epoch ?? null, aid: viewers(row.charId)[0]?.accountId ?? 0, ts: now, mt: row.confirmedAt ?? now });
    if (truncated) {
      metrics.receiptTruncated += 1;
      log(`COMMAND_PUSH_RECEIPT_TRUNCATED ${JSON.stringify({ characterId: row.charId, commandId: row.commandId, action: row.action })}`);
    }
    metrics.frames += 1;
    broker.publish(frame);
  }
  function settle(row, raw = '') {
    remove(row.charId, row.commandId);
    broker.clearWake?.(row.charId, row.commandId);
    // W2 fix16: lets the caller end memory-only bookkeeping for a command that reached a terminal state (never throws into the push).
    // The compared Web side is the same view a frame/GET carries (values lifted from the stored result, no extra read).
    const values = raw && comparing() ? buildCommandView(row, raw, allowed).values : undefined;
    settledOnce(values ? { ...row, values } : row, 'web');
  }
  function handleRows(text) {
    for (const { row, raw } of parseCommandViewRows(text)) {
      const entry = inflight.get(row.charId)?.get(row.commandId);
      if (!entry) continue; // a V1 row is pushed only to the character that registered it
      metrics.rows += 1;
      entry.action = row.action;
      const quiet = row.status === 'QUEUED' || (row.status === 'ACCEPTED' && row.reasonCode === null);
      const outcome = classify(row), rank = outcomeRank(outcome);
      // A stale V1/V2 read may arrive after a newer one: never push a lower-rank state for the same command.
      if (!quiet && rank >= (entry.rank ?? 0) && (entry.lastSent?.status !== row.status || entry.lastSent?.reason !== row.reasonCode)) {
        entry.lastSent = { status: row.status, reason: row.reasonCode };
        entry.rank = rank;
        publish(row, raw);
      }
      if (isTerminalOutcome(outcome)) settle(row, raw);
    }
  }
  async function query(ids, cid = null) {
    metrics.queries += 1;
    try { handleRows(await sql(commandViewSql({ ids, charId: cid, receiptActions: allowed }))); }
    catch (error) {
      metrics.errors += 1;
      log(`COMMAND_PUSH_READ_FAILED ${JSON.stringify({ characterId: cid, error: String(error?.message ?? error).slice(0, 200) })}`);
    }
  }
  // One query in flight per character; wakes that arrive meanwhile fold into at most one more.
  function wakeCharacter(cid) {
    if (!viewers(cid).length || !prune(cid)) return undefined;
    const state = reads.get(cid);
    if (state) { state.again = true; return state.running; }
    const next = { running: null, again: false };
    reads.set(cid, next);
    next.running = (async () => {
      try {
        do {
          next.again = false;
          const entries = prune(cid);
          if (!entries || !viewers(cid).length) break;
          await query([...entries.keys()], cid);
        } while (next.again);
      } finally { reads.delete(cid); }
    })();
    return next.running;
  }
  // PA_RESULT_V1 names no character: the recent in-flight ids of watched characters, newest first, capped.
  function recentIds() {
    const now = clock(), picked = [];
    for (const cid of [...inflight.keys()]) {
      if (!viewers(cid).length) continue;
      for (const [id, entry] of prune(cid, now) ?? []) if (now - entry.since <= v1WindowMs) picked.push([entry.since, id]);
    }
    return picked.sort((a, b) => b[0] - a[0]).slice(0, v1RowLimit).map(([, id]) => id);
  }
  // Same shape as wakeCharacter: the state is published before the async body runs, so a body that finishes
  // synchronously (no ids, no await) clears its own state instead of leaving a settled promise behind.
  function wakeAll() {
    if (v1) { v1.again = true; return v1.running; }
    const next = { running: null, again: false };
    v1 = next;
    next.running = (async () => {
      try {
        do {
          next.again = false;
          const ids = recentIds();
          if (!ids.length) break;
          await query(ids);
        } while (next.again);
      } finally { if (v1 === next) v1 = null; }
    })();
    return next.running;
  }

  return {
    metrics,
    // Only explicit Web-owned registrations (or the exact abandon tombstone) may publish committed values directly.
    publishSettled(row, rawResultJson = '') {
      if (!isAbandonTombstone(row) && !isWebOwnSettled(row)) throw Error('invalid_web_settled_result');
      try { if (isAbandonTombstone(row) || viewers(row.charId).length) publish(row, rawResultJson); }
      finally { settle(row); }
    },
    // Compatibility entry: keep the original strict abandon contract and delegate to the same channel.
    publishAbandoned(row) {
      if (!isAbandonTombstone(row)) throw Error('invalid_abandon_result');
      return this.publishSettled(row);
    },
    readAbandon(account, charId, commandId) { return this.readAdmission(account, charId, commandId, null, {abandon: true}); },
    limits: { ttlMs, perCharacterLimit, globalLimit, v1WindowMs, v1RowLimit },
    register,
    observeNative,
    unregister: (charId, commandId) => remove(Number(charId), String(commandId).toLowerCase()),
    has: (charId, commandId) => Boolean(prune(Number(charId))?.has(String(commandId).toLowerCase())),
    size: () => count,
    async wake(hint) {
      metrics.wakes += 1;
      if (!active()) return;
      const cid = hint?.characterId == null ? null : Number(hint.characterId);
      await (cid === null ? wakeAll() : wakeCharacter(cid));
    },
    // Internal admission lookup folds owner/hash into the existing view SELECT.
    // The private columns never enter buildCommandView/frame/browser responses.
    // Probe by global UUID so a cross-owner collision fails before registration/wake.
    async readAdmission(account, charId, commandId, expectedHash, { abandon = false } = {}) {
      const cid = Number(charId), id = String(commandId).toLowerCase();
      const alreadyWatching = Boolean(prune(cid)?.has(id));
      let hinted = false;
      // Listen before the SELECT without registering an unverified UUID. The
      // existing receiver holds only this request's hint bit, never a timer.
      const unlisten = resultWake?.listen(hint => {
        if (hint?.characterId == null || Number(hint.characterId) === cid) hinted = true;
      });
      try {
        const text = await sql(commandViewSql({ ids: [id], receiptActions: allowed, admission: true }));
        if (!String(text ?? '').trim()) return null;
        const columns = String(text).split('\t');
        const [hit] = parseCommandViewRows(text);
        const tombstone = isAbandonTombstone(hit.row);
        if (hit.row.charId !== cid || Number(columns[12]) !== Number(account.accountId) ||
            (!abandon && !tombstone && columns[11] !== expectedHash)) throw conflictError();
        if (isTerminalOutcome(classify(hit.row))) settle(hit.row, hit.raw);
        else if (!alreadyWatching) {
          register(cid, id, hit.row.action);
          // A real hint during first/re-entry lookup owes one targeted read;
          // ordinary admission still has exactly one SELECT. Existing observers
          // were already registered before their wake, so do not resurrect one
          // that settled while this SELECT was returning an older pending row.
          if (hinted) await wakeCharacter(cid);
        } else if (inflight.get(cid)?.has(id)) register(cid, id, hit.row.action);
        return buildCommandView(hit.row, hit.raw, allowed);
      } finally { unlisten?.(); }
    },
    // Browser GET / POST response (§2.2). Registers before the SELECT, so a wake during the read is not lost (§7.2);
    // a terminal or missing row leaves the list. Caller checks the session's character and the id pattern.
    async readView(account, charId, commandId) {
      const cid = Number(charId), id = String(commandId).toLowerCase();
      register(cid, id);
      const [hit] = parseCommandViewRows(await sql(commandViewSql({ ids: [id], charId: cid, accountId: Number(account.accountId), receiptActions: allowed })));
      if (!hit) { remove(cid, id); return null; }
      const entry = inflight.get(cid)?.get(id);
      if (entry) entry.action = hit.row.action;
      if (isTerminalOutcome(classify(hit.row))) settle(hit.row, hit.raw);
      return buildCommandView(hit.row, hit.raw, allowed);
    },
  };
}
