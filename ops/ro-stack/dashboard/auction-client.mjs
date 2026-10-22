import {commandResults, waitPastDeadline, commandOutcome, isTerminalCommand} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT, isNotDelivered} from './command-outcome.mjs';
import { auctionCommandRequest, parseAuctionReceipt, auctionCompletion, auctionMailText } from './auction-contract.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused} from './command-post.mjs';

// Capture the parent's writer independently of the HTTP helper's shorter lifetime.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
export const safeId = (value) => {
  if (!/^[0-9]+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('AUCTION_ID_OUT_OF_RANGE');
  return Number(value);
};
// itemJson is visual only. Use exported itemIdentity verbatim when submitting.
const visual = (json) => { try { const v = JSON.parse(json); return { refine: v.refine || 0, cards: (v.cards || []).filter(Boolean).map(String) }; } catch { return { refine: 0, cards: [] }; } };
export function auctionProjection(raw) {
  const items = structuredClone(raw.items), now = Date.now() / 1000;
  const ensure = (id) => { if (id && !items[id]) items[id] = { id: Number(id), zh: `道具 #${id}`, kind: 'unknown', slots: null, stack: false, weight: null, restricted: true }; };
  const listing = (r) => ({ ...r, ...visual(r.itemJson), id: safeId(r.id), version: safeId(r.version), item: String(r.itemId), qty: r.amount, unit: r.unitPrice, left: r.expiresAt - now });
  const order = (r) => ({ ...r, id: safeId(r.id), version: safeId(r.version), item: String(r.itemId), unit: r.unitPrice,
    total: r.quantityTotal, filled: r.quantityFilled, reserved: r.quantityReserved, left: r.expiresAt - now });
  const attachments = raw.attachments.map((a) => ({ ...a, ...visual(a.itemJson), id: safeId(a.id), version: safeId(a.version), item: a.kind === 'ITEM' ? String(a.itemId) : null }));
  const state = { me: raw.name, zeny: raw.zeny, items, guildLeader: !!raw.guildLeader,
    listings: raw.market.map(listing), myListings: raw.myListings.map(listing), orders: raw.orders.map(order), myOrders: raw.myOrders.map(order),
    inventory: raw.inventory.map((v) => ({ ...v, idx: v.inventoryIndex, item: String(v.itemId), refine: v.itemIdentity?.refine || 0,
      cards: (v.itemIdentity?.cards || []).filter(Boolean).map(String), equipped: !!v.itemIdentity?.equip, bound: !!v.itemIdentity?.bound })),
    watch: raw.watches.filter((v) => v.kind === 'market').map((v) => safeId(v.id)),
    owatch: raw.watches.filter((v) => v.kind === 'orders').map((v) => safeId(v.id)),
    watchSnap: Object.fromEntries(raw.watchListings.map((v) => [safeId(v.id), listing(v)])),
    owatchSnap: Object.fromEntries(raw.watchOrders.map((v) => [safeId(v.id), order(v)])),
    bag: { otherSlots: (raw.slots || 0) - raw.inventory.length, maxSlots: raw.maxSlots || 0, weight: raw.weight || 0, maxWeight: raw.maxWeight || 0 },
    mails: [], refreshedAt: raw.fetchedAt,
  };
  for (const row of [...state.listings, ...state.myListings, ...state.orders, ...state.myOrders, ...state.inventory, ...attachments, ...Object.values(state.watchSnap), ...Object.values(state.owatchSnap)]) {
    ensure(row.item); row.cards?.forEach(ensure);
  }
  state.mails = raw.mail.map((m) => {
    const atts = attachments.filter((a) => String(a.mailId) === m.id);
    return { id: safeId(m.id), kind: m.sender_kind, from: m.sender_name,
      ...auctionMailText(m, (id) => items[id]?.zh || `道具 #${id}`), read: !!m.read, star: !!m.starred, at: m.createdAt,
      protected: !!m.protected, attachments: atts, attach: atts.find((a) => a.state !== 'CLAIMED') || atts[0] };
  });
  return state;
}

// G8L-112: Native sends reason "OK" on success; only real reasons are shown.
const shownReason = (reason) => Boolean(reason) && reason !== 'OK';
export function auctionResultLines(result, message) {
  return [`指令 ${result.commandId}`, ...(shownReason(result.reason) ? [message(result.reason)] : []),
    ...(result.ops || []).map((op, index) => `附件／步驟 ${index + 1}：${op.outcome || '待確認'}${shownReason(op.reason) ? '，' + op.reason : ''}`)];
}

export function createAuctionClient({ fetcher = stateFetch, storage = sessionStorage, uuid = () => crypto.randomUUID(), update = () => {} } = {}) {
  let raw = null, busy = false, filter = {}, latestRead = 0, active = null, reads = null, generation = 0;
  function detach() { generation += 1; active?.abort(); active = null; reads?.abort(); reads = null; latestRead += 1; }
  function readSignal() {
    if (!reads || reads.signal.aborted) reads = globalThis.CommandTracking.scope();
    return reads.signal;
  }
  const key = () => `auction-command:${raw.accountId}:${raw.charId}`;
  const pending = () => { try { return JSON.parse(storage.getItem(key())); } catch { return null; } };
  const textKey = () => `${key()}:text`;
  const pendingText = () => { try { return JSON.parse(storage.getItem(textKey())); } catch { return null; } };
  async function request(url, body, signal, commandPost = false) {
    let response, data, acceptanceUnknown;
    if (body) {
      ({response, data, acceptanceUnknown} = await (commandPost ? requestCommandResponseJson : requestResponseJson)(fetcher, url, {credentials: 'same-origin', cache: 'no-store', method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: signal ?? readSignal()}));
    } else ({response, data} = await readResponseJson(fetcher, url, {signal: signal ?? readSignal()}));
    if (!response.ok) throw Object.assign(new Error(data.code || data.error || `HTTP_${response.status}`), {status: response.status, code: data.code ?? data.error, data, acceptanceUnknown});
    return data;
  }
  async function refresh(next = filter, {signal} = {}) {
    filter = structuredClone(next); const serial = ++latestRead, life = generation, owner = captureOwner();
    const value = await request('/api/auction/snapshot?filter=' + encodeURIComponent(JSON.stringify(next)), null, signal);
    if (life !== generation || !owner() || signal?.aborted) return null;
    if (serial === latestRead) raw = value;
    return raw;
  }
  function acceptPush(snapshot) {
    if (!snapshot || (raw && (snapshot.charId !== raw.charId || snapshot.accountId !== raw.accountId))) return false;
    if (!Array.isArray(snapshot.mail) || !Array.isArray(snapshot.attachments) || !snapshot.items) return false;
    latestRead += 1; // An in-flight opening read cannot overwrite this push.
    raw = snapshot;
    return true;
  }
  function begin() { active?.abort(); active = globalThis.CommandTracking.scope(); active.owner = captureOwner(); return active; }
  async function settle(command, scope = begin(), onTerminal = () => {}) {
    const p = pending(); if (!p || scope.signal.aborted || active !== scope) { scope.abort(); return null; }
    const current = () => active === scope && !scope.signal.aborted && scope.owner();
    const pendingKey = key();
    let result = { state: 'PENDING', commandId: p.commandId, ops: [] };
    const notDelivered = row => isNotDelivered(row, {commandId: p.commandId, charId: raw.charId});
    const matches = row => notDelivered(row) || row?.status !== 'ABANDONED' && row?.commandId === p.commandId && row.charId === raw.charId && row.action === p.action;
    // G8L-211 W2-B C5 (指令結果推送合約 v0.4 §1.5): classify by commandOutcome only. PENDING (AUCTION_SAVE_PENDING included)
    // waits for the push; a settled result reads the auction snapshot once (pushed rows carry no snapshot).
    const project = command => {
      if (!matches(command)) return result;
      if (notDelivered(command)) { onTerminal(); return {state: 'REJECTED', commandId: p.commandId, reason: '沒有送達，請再試一次', ops: []}; }
      const outcome = commandOutcome(command);
      if (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome)) onTerminal();
      if (outcome === 'PENDING') return { state: 'PENDING', commandId: p.commandId, reason: command.reasonCode || undefined, ops: [] };
      if (outcome === 'UNKNOWN_CLOSED') return { state: 'CLOSED', commandId: p.commandId, reason: COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED, ops: [] };
      const receipt = parseAuctionReceipt(command.receipt, { ...p, accountId: raw.accountId, charId: raw.charId });
      let state = outcome === 'UNCERTAIN' ? 'UNCERTAIN' : outcome === 'REJECTED' ? 'REJECTED' : auctionCompletion(command, receipt, raw);
      if (state === 'AWAITING_RECORD_READBACK' && command.recordReadback === true) state = 'CONFIRMED';
      // A truncated push (rt:1) has no receipt: the player's 重新整理 reads the command once.
      if (state === 'PENDING') state = 'AWAITING_READBACK';
      return { state, commandId: p.commandId, reason: command.reasonCode || receipt?.reason, ops: receipt?.ops || [] };
    };
    try {
      let row = matches(command) ? command : null;
      result = project(command);
      if (['PENDING', 'UNCERTAIN'].includes(result.state)) {
        if (result.state === 'UNCERTAIN') update(result);
        const pushed = await waitPastDeadline(commandResults(), p.commandId, {timeoutMs: 30_000, charId: raw.charId,
          signal: scope.signal, isCurrent: current, until: next => matches(next) && isTerminalCommand(next),
          onUpdate: next => { if (current() && matches(next) && commandOutcome(next) === 'UNCERTAIN') { result = project(next); update(result); } },
          onDeadline: () => { if (result.state !== 'UNCERTAIN') { result = {...result, state: 'CHECKING', reason: COMMAND_OUTCOME_TEXT.CHECKING}; update(result); } }
        });
        if (!current()) return null;
        if (pushed) { row = pushed; result = project(pushed); }
      }
      if (!current()) return null;
      if (result.state === 'AWAITING_READBACK' && row?.receipt) { await refresh(filter, {signal: scope.signal}); if (!current()) return null; result = project(row); }
      if (['CONFIRMED', 'REJECTED', 'CLOSED'].includes(result.state)) storage.removeItem(pendingKey);
      update(result);
    } catch (error) {
      if (!current()) return null;
      result.reason = error.message; update(result);
    }
    finally { scope.abort(); if (active === scope) active = null; }
    return result;
  }
  async function reconcile() {
    const p = pending(); if (!p) return null;
    const scope = begin();
    try {
      // One read for an explicit result check or page opening; later results are pushed.
      const {command} = await request(`/api/ro/agents/${raw.charId}/ownership/commands/${p.commandId}`, null, scope.signal);
      return await settle(command, scope);
    } catch (error) {
      if (scope.signal.aborted || active !== scope || !scope.owner()) return null;
      return {state: 'PENDING', commandId: p.commandId, reason: error.message, ops: []};
    } finally { scope.abort(); if (active === scope) active = null; }
  }
  return {
    get raw() { return raw; }, get pending() { return raw ? pending() : null; },
    get following() { return !!active && !active.signal.aborted; },
    acceptPush, detach, setUpdate(callback) { update = callback; },
    get pendingText() { return raw ? pendingText() : null; }, refresh, reconcile,
    async sendText(fields) {
      if (!raw) throw new Error('login_required');
      const prior = pendingText();
      const body = prior || { ...fields, requestId: uuid() };
      if (prior && ['guild', 'to', 'title', 'body'].some(k => prior[k] !== fields[k]))
        throw new Error('MAIL_TEXT_PENDING');
      // Save before POST, so a lost response/reload reuses the committed request.
      storage.setItem(textKey(), JSON.stringify(body));
      const owner = captureOwner(), life = generation, pendingKey = textKey(), scope = globalThis.CommandTracking.scope(readSignal());
      let receipt;
      try { receipt = await request('/api/auction/mail/text', body, scope.signal); }
      catch (error) {
        if (life !== generation || !owner() || scope.signal.aborted) return null;
        if ([400, 401, 403, 404, 422, 429].includes(error.status)) storage.removeItem(pendingKey);
        throw error;
      } finally { scope.abort(); }
      if (life !== generation || !owner()) return null;
      if (receipt.confirmed !== true || receipt.requestId !== body.requestId)
        throw new Error('MAIL_TEXT_PENDING');
      storage.removeItem(pendingKey);
      return receipt;
    },
    async command(action, fields) {
      if ((busy && !busy.signal.aborted) || pending()) throw new Error('AUCTION_COMMAND_PENDING');
      if (!raw?.consistent) throw new Error('AUCTION_READ_MODEL_STALE');
      if (raw.map !== 'g8l_hub') throw new Error('AUCTION_WORLD_TREE_REQUIRED');
      const body = { ...fields, action, commandId: uuid(), expectedRevision: raw.revision };
      auctionCommandRequest({ accountId: raw.accountId, characterId: raw.charId }, body);
      const scope = begin(), pendingKey = key(), life = generation;
      const transport = globalThis.CommandTracking.scope(scope.signal);
      const current = () => life === generation && active === scope && !scope.signal.aborted && scope.owner();
      busy = scope;
      try {
        storage.setItem(pendingKey, JSON.stringify({commandId: body.commandId, action}));
        // Subscribe before starting HTTP. Both sources use the same monotone result bus.
        const following = commandResults()?.wait ? settle(null, scope, transport.abort) : null;
        const sending = (async () => {
          try {
            const response = await request(`/api/ro/agents/${raw.charId}/ownership/commands`, body, transport.signal, true);
            if (!current()) return null;
            if (!following) return await settle(response?.command, scope, transport.abort);
            if (response?.command) commandResults()?.deliver?.({command: response.command});
            return await following;
          } catch (error) {
            if (!current()) return null;
            if (transport.signal.aborted && following) return await following;
            if (commandAdmissionRefused(error)) { storage.removeItem(pendingKey); scope.abort(); throw error; }
            // HTTP loss/5xx cannot cancel an accepted command's observer or clear its ID.
            const result = {state: 'UNCERTAIN', commandId: body.commandId, reason: COMMAND_OUTCOME_TEXT.UNCERTAIN, ops: []};
            update(result); return result;
          } finally { transport.abort(); }
        })();
        return await (following ? Promise.race([following, sending]) : sending);
      } finally { if (scope.owner() && busy === scope) busy = false; }
    },
    async write(kind, body) {
      const owner = captureOwner(), life = generation, scope = globalThis.CommandTracking.scope(readSignal());
      try { const result = await request('/api/auction/' + kind, body, scope.signal); return life === generation && owner() && !scope.signal.aborted ? result : null; }
      catch (error) { if (life !== generation || !owner() || scope.signal.aborted) return null; throw error; }
      finally { scope.abort(); }
    },
    claims(atts) { return atts.map((a) => ({ attachmentId: a.id, version: a.version, claimId: uuid() })); },
  };
}
