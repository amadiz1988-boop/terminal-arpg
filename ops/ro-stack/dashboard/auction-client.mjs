import {commandResults, waitPastDeadline, waitJoinPastDeadline, pastDeadline, commandOutcome, isTerminalCommand} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT, isNotDelivered} from './command-outcome.mjs';
import { auctionCommandRequest, parseAuctionReceipt, auctionCompletion, auctionMailText, parseAuctionValues, applyAuctionValues, auctionValuesComplete } from './auction-contract.mjs';
import {itemNameOf, zhOrItemName} from './item-name.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused} from './command-post.mjs';

// Capture the parent's writer independently of the HTTP helper's shorter lifetime.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
// Native's mail edge carries no count: repeated hints only establish a lower bound.
export function mailHintSummary(detail, summary = {}) {
  if (!(typeof detail?.mid === 'string' && /^\d{1,20}$/.test(detail.mid)) && !(Number.isSafeInteger(detail?.lost) && detail.lost > 0)) return null;
  const atLeastOne = value => Number.isSafeInteger(value) && value > 0 ? value : 1;
  return {...summary, count: atLeastOne(summary.count), unread: atLeastOne(summary.unread)};
}
export const safeId = (value) => {
  if (!/^[0-9]+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('AUCTION_ID_OUT_OF_RANGE');
  return Number(value);
};
// itemJson is visual only. Use exported itemIdentity verbatim when submitting.
const visual = (json) => { try { const v = JSON.parse(json); return { refine: v.refine || 0, cards: (v.cards || []).filter(Boolean).map(String) }; } catch { return { refine: 0, cards: [] }; } };
export function auctionProjection(raw) {
  const items = structuredClone(raw.items), now = Date.now() / 1000;
  const ensure = (id) => { if (id && !items[id]) items[id] = { id: Number(id), zh: itemNameOf({ itemId: id }), kind: 'unknown', slots: null, stack: false, weight: null, restricted: true }; };
  const listing = (r) => ({ ...r, ...visual(r.itemJson), id: safeId(r.id), version: safeId(r.version), item: String(r.itemId), qty: r.amount, unit: r.unitPrice, left: r.expiresAt - now });
  const order = (r) => ({ ...r, id: safeId(r.id), version: safeId(r.version), item: String(r.itemId), unit: r.unitPrice,
    total: r.quantityTotal, filled: r.quantityFilled, reserved: r.quantityReserved, left: r.expiresAt - now });
  const attachments = raw.attachments.map((a) => ({ ...a, ...visual(a.itemJson), id: safeId(a.id), version: safeId(a.version), item: a.kind === 'ITEM' ? String(a.itemId) : null }));
  const state = { me: raw.name, zeny: raw.zeny, items, guildLeader: !!raw.guildLeader,
    listings: raw.market.map(listing), myListings: raw.myListings.map(listing), orders: raw.orders.map(order), myOrders: raw.myOrders.map(order),
    inventory: raw.inventory.map((v) => { const look = v.itemIdentity ?? v.pushed ?? {}; // pushed: a bag slot from the live push (no identity)
      return { ...v, idx: v.inventoryIndex, item: String(v.itemId), refine: look.refine || 0,
        cards: (look.cards || []).filter(Boolean).map(String), equipped: !!look.equip, bound: !!look.bound }; }),
    watch: raw.watches.filter((v) => v.kind === 'market').map((v) => safeId(v.id)),
    owatch: raw.watches.filter((v) => v.kind === 'orders').map((v) => safeId(v.id)),
    watchCounts: {market: raw.watchCounts?.market ?? raw.watches.filter(v => v.kind === 'market').length,
      orders: raw.watchCounts?.orders ?? raw.watches.filter(v => v.kind === 'orders').length},
    watchSnap: Object.fromEntries(raw.watchListings.map((v) => [safeId(v.id), listing(v)])),
    owatchSnap: Object.fromEntries(raw.watchOrders.map((v) => [safeId(v.id), order(v)])),
    bag: { otherSlots: (raw.slots || 0) - raw.inventory.length, maxSlots: raw.maxSlots || 0, weight: raw.weight || 0, maxWeight: raw.maxWeight || 0 },
    mails: [], mailUnread: raw.mailSummary?.[0]?.unread, mailTotal: raw.mailSummary?.[0]?.count, refreshedAt: raw.fetchedAt,
  };
  for (const row of [...state.listings, ...state.myListings, ...state.orders, ...state.myOrders, ...state.inventory, ...attachments, ...Object.values(state.watchSnap), ...Object.values(state.owatchSnap)]) {
    ensure(row.item); row.cards?.forEach(ensure);
  }
  state.mails = raw.mail.map((m) => {
    const atts = attachments.filter((a) => String(a.mailId) === m.id);
    return { id: safeId(m.id), kind: m.sender_kind, from: m.sender_name,
      ...auctionMailText(m, (id) => zhOrItemName(items[id]?.zh, id)), read: !!m.read, star: !!m.starred, at: m.createdAt,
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

const META_CELLS = {web_mail_read: 'mailMeta', web_mail_star: 'mailMeta', web_mail_delete: 'mailMeta',
  web_watch_add: 'watchMeta', web_watch_remove: 'watchMeta'};
function metadataReceipt(command) {
  const action = command?.action, receipt = command?.receipt;
  if (!META_CELLS[action] || !receipt || typeof receipt !== 'object') return null;
  const id = value => /^[1-9][0-9]*$/.test(String(value)) && Number.isSafeInteger(Number(value));
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (META_CELLS[action] === 'mailMeta') {
    const field = {web_mail_read: 'isRead', web_mail_star: 'isStarred', web_mail_delete: 'deleted'}[action];
    return id(receipt.mailId) && count(receipt.unread) && typeof receipt[field] === 'boolean' &&
      (field !== 'deleted' || receipt.deleted === true && count(receipt.count)) ? receipt : null;
  }
  return ['market', 'orders'].includes(receipt.kind) && id(receipt.id) && count(receipt.count) && receipt.count <= 10 &&
    receipt.enabled === (action === 'web_watch_add') ? receipt : null;
}

// characterLive: this page shows zeny/bag and binds the live push (acceptLive); resync: the existing one full re-entry (Q1).
export function createAuctionClient({ fetcher = stateFetch, storage = sessionStorage, uuid = () => crypto.randomUUID(), update = () => {},
  characterLive = false, resync = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let raw = null, busy = false, filter = {}, latestRead = 0, active = null, reads = null, generation = 0;
  let unsubscribe = null, observedIdentity = null;
  const versions = new Map(), applied = new Set();
  // G8L-211 J-D3 S4: Native after-values. live = the pushed character side; valuesApplied keeps one application per commandId.
  let live = null;
  const liveWaiters = new Set(), valuesApplied = new Set();
  // A list whose order/paging the values cannot place (a new row, a row leaving a full or later page) is read once when shown.
  const stale = new Set();
  function acceptLive(state) {
    const zeny = state?.character?.zeny ?? state?.derived?.zeny, revision = state?.automationNative?.revision, gen = state?.inventoryGeneration;
    live = {...live, ...(zeny !== undefined ? {zeny} : {}), ...(revision !== undefined && revision !== null ? {revision} : {}),
      ...(gen !== undefined ? {gen, inventory: state.inventory} : {}), ...(state?.derived?.weight !== undefined ? {weight: state.derived.weight} : {})};
    const wakes = [...liveWaiters]; // copy: a waiter may re-register while being woken
    for (const wake of wakes) wake();
  }
  // The bag keeps the opening read's identity only where the same item still holds the same slot; a new slot is shown, not tradable.
  function foldLive() {
    if (!characterLive || !raw || !live) return;
    if (Array.isArray(live.inventory)) {
      const prior = new Map((raw.inventory ?? []).map(v => [v.inventoryIndex, v]));
      raw.inventory = live.inventory.map(slot => {
        const old = prior.get(slot.inventoryIndex), same = old && Number(old.itemId) === Number(slot.itemId);
        return {inventoryIndex: slot.inventoryIndex, inventoryGeneration: live.gen, itemId: Number(slot.itemId), amount: Number(slot.amount),
          itemIdentity: same ? old.itemIdentity : null,
          ...(same ? {} : {pushed: {refine: slot.refine, cards: slot.cardIds, equip: slot.equipped, bound: !!slot.b}})};
      });
      raw.slots = raw.inventory.length;
    }
    Object.assign(raw, {zeny: live.zeny, revision: live.revision, inventoryGeneration: live.gen}, live.weight !== undefined ? {weight: live.weight} : {});
  }
  // One wait for the live push to hold the terminal's character side (receipt-first); null on its one-shot deadline.
  const waitLive = (ready, ms, signal) => new Promise(resolve => {
    let timer = null;
    const done = value => { clearTimer(timer); liveWaiters.delete(check); signal.removeEventListener('abort', cancel); resolve(value); };
    const check = () => { if (ready()) done(true); }, cancel = () => done(null);
    if (signal.aborted) { resolve(null); return; }
    liveWaiters.add(check); signal.addEventListener('abort', cancel, {once: true});
    if (ms !== null) timer = setTimer(() => done(null), ms);
    check();
  });
  function detach() { generation += 1; active?.abort(); active = null; reads?.abort(); reads = null; latestRead += 1; unsubscribe?.(); unsubscribe = null; }
  function observeMetadata() {
    if (!raw) return;
    const identity = `${raw.accountId}:${raw.charId}`;
    if (observedIdentity !== identity) { unsubscribe?.(); unsubscribe = null; versions.clear(); applied.clear(); observedIdentity = identity; }
    if (unsubscribe || !commandResults()?.subscribe) return;
    const owner = captureOwner(), life = generation;
    unsubscribe = commandResults().subscribe(command => {
      if (life !== generation || !owner() || command.status !== 'CONFIRMED' ||
          Number(command.charId) !== Number(raw.charId) || command.accountId !== undefined && Number(command.accountId) !== Number(raw.accountId)) return;
      const receipt = metadataReceipt(command);
      if (!receipt || applied.has(command.commandId)) return;
      applied.add(command.commandId); if (applied.size > 256) applied.delete(applied.values().next().value);
      let changed = false;
      const newer = key => {
        const seq = Number(command.seq);
        if (!Number.isSafeInteger(seq) || seq <= 0) { changed = true; return true; }
        if ((versions.get(key) ?? 0) >= seq) return false;
        versions.set(key, seq); changed = true;
        if (versions.size > 256) { versions.delete(versions.keys().next().value); console.warn('METADATA_HISTORY_DROPPED', {lost: 1}); }
        return true;
      };
      const cell = META_CELLS[command.action];
      if (cell === 'mailMeta') {
        const mailId = String(receipt.mailId), key = `mail:${mailId}`;
        const deletedAt = versions.get(`${key}:deleted`) ?? 0;
        const deleted = receipt.deleted && newer(`${key}:deleted`);
        if (deleted) raw.mail = raw.mail.filter(mail => String(mail.id) !== mailId);
        else if (!receipt.deleted && (!deletedAt || Number(command.seq) > deletedAt) && newer(`${key}:${command.action}`)) {
          const mail = raw.mail.find(mail => String(mail.id) === mailId);
          if (mail) { if ('isRead' in receipt) mail.read = receipt.isRead; if ('isStarred' in receipt) mail.starred = receipt.isStarred; }
        }
        const summary = raw.mailSummary?.[0] ?? {count: raw.mail.length, unread: 0};
        raw.mailSummary = [{...summary, ...(newer('mail:unread') ? {unread: receipt.unread} : {}),
          ...(receipt.deleted && newer('mail:count') ? {count: receipt.count} : {})}];
      } else {
        if (newer(`watch:${receipt.kind}:${receipt.id}`)) {
          raw.watches = raw.watches.filter(watch => watch.kind !== receipt.kind || String(watch.id) !== String(receipt.id));
          const field = receipt.kind === 'market' ? 'watchListings' : 'watchOrders';
          if (receipt.enabled) {
            raw.watches.push({kind: receipt.kind, id: String(receipt.id)});
            const known = raw[receipt.kind].find(row => String(row.id) === String(receipt.id));
            if (known && !raw[field].some(row => String(row.id) === String(receipt.id))) raw[field].push(structuredClone(known));
          } else raw[field] = raw[field].filter(row => String(row.id) !== String(receipt.id));
        }
        if (newer(`watch:${receipt.kind}:count`)) raw.watchCounts = {...raw.watchCounts, [receipt.kind]: receipt.count};
      }
      if (!changed) return;
      latestRead += 1; // A response begun before this result must not overwrite its values.
      update({state: 'CONFIRMED', commandId: command.commandId, receipt, cells: [cell]});
    }, {charId: Number(raw.charId)});
  }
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
      ({response, data, acceptanceUnknown} = await (commandPost ? requestCommandResponseJson : requestResponseJson)(fetcher, url, {credentials: 'same-origin', cache: 'no-store', method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal: signal ?? readSignal(), ...(commandPost ? {charId: raw?.charId} : {})}));
    } else ({response, data} = await readResponseJson(fetcher, url, {signal: signal ?? readSignal()}));
    if (!response.ok) throw Object.assign(new Error(data.code || data.error || `HTTP_${response.status}`), {status: response.status, code: data.code ?? data.error, data, acceptanceUnknown});
    return data;
  }
  async function refresh(next = filter, {signal, sections} = {}) {
    filter = structuredClone(next); const serial = ++latestRead, life = generation, owner = captureOwner();
    const value = await request('/api/auction/snapshot?filter=' + encodeURIComponent(JSON.stringify(sections ? {...next, sections} : next)), null, signal);
    if (life !== generation || !owner() || signal?.aborted) return null;
    if (sections && raw && (value.charId !== raw.charId || value.accountId !== raw.accountId)) return null;
    if (serial === latestRead) {
      if (!sections) stale.clear();
      raw = sections ? {...(raw ?? {consistent: false, market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: []}),
        accountId: value.accountId, charId: value.charId, mail: value.mail, attachments: value.attachments, mailSummary: value.mailSummary,
        items: {...raw?.items, ...value.items}, fetchedAt: value.fetchedAt} : value;
      observeMetadata();
    }
    return raw;
  }
  function acceptPush(snapshot) {
    if (!snapshot || (raw && (snapshot.charId !== raw.charId || snapshot.accountId !== raw.accountId))) return false;
    if (!Array.isArray(snapshot.mail) || !Array.isArray(snapshot.attachments) || !snapshot.items) return false;
    latestRead += 1; // An in-flight opening read cannot overwrite this push.
    raw = snapshot;
    observeMetadata();
    return true;
  }
  function begin() { active?.abort(); active = globalThis.CommandTracking.scope(); active.owner = captureOwner(); return active; }
  async function settle(command, scope = begin(), onTerminal = () => {}) {
    const p = pending(); if (!p || scope.signal.aborted || active !== scope) { scope.abort(); return null; }
    const current = () => active === scope && !scope.signal.aborted && scope.owner();
    const pendingKey = key();
    const metadataCells = META_CELLS[p.action] ? {cells: [META_CELLS[p.action]]} : {};
    let result = { state: 'PENDING', commandId: p.commandId, ops: [], ...metadataCells }, resynced = false;
    // Q1: a result (or its values) still missing at the deadline gets the existing full re-entry once; no GET of its own.
    const stall = () => { if (!resynced) { resynced = true; resync(); } };
    const notDelivered = row => isNotDelivered(row, {commandId: p.commandId, charId: raw.charId});
    const matches = row => notDelivered(row) || row?.status !== 'ABANDONED' && row?.commandId === p.commandId && row.charId === raw.charId && row.action === p.action;
    // G8L-211 W2-B C5 (指令結果推送合約 v0.4 §1.5): classify by commandOutcome only. PENDING (AUCTION_SAVE_PENDING included)
    // waits for the push; a settled result reads the auction snapshot once (pushed rows carry no snapshot).
    const project = command => {
      if (!matches(command)) return result;
      if (notDelivered(command)) { onTerminal(); return {state: 'REJECTED', commandId: p.commandId, reason: '沒有送達，請再試一次', ops: [], ...metadataCells}; }
      const outcome = commandOutcome(command);
      if (META_CELLS[p.action]) {
        const receipt = metadataReceipt(command);
        if (outcome === 'CONFIRMED' && !receipt) return {state: 'PENDING', commandId: p.commandId, ops: [], ...metadataCells};
        if (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome)) onTerminal();
        return {state: outcome === 'UNKNOWN_CLOSED' ? 'CLOSED' : outcome, commandId: p.commandId,
          reason: command.reasonCode, receipt, cells: [META_CELLS[p.action]], ops: []};
      }
      if (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome)) onTerminal();
      if (outcome === 'PENDING') return { state: 'PENDING', commandId: p.commandId, reason: command.reasonCode || undefined, ops: [] };
      if (outcome === 'UNKNOWN_CLOSED') return { state: 'CLOSED', commandId: p.commandId, reason: COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED, ops: [] };
      const receipt = parseAuctionReceipt(command.receipt, { ...p, accountId: raw.accountId, charId: raw.charId });
      const values = ['CONFIRMED', 'REJECTED'].includes(outcome) ? parseAuctionValues(command.values, p.action) : null;
      if (values && !valuesApplied.has(command.commandId)) {
        valuesApplied.add(command.commandId); if (valuesApplied.size > 256) valuesApplied.delete(valuesApplied.values().next().value);
        const before = {market: raw.market?.length, orders: raw.orders?.length}, paged = Number(raw.offset) > 0;
        if (applyAuctionValues(raw, values)) latestRead += 1; // an opening read begun before these values must not overwrite them
        const shrank = field => raw[field]?.length < before[field] && (paged || before[field] >= 100);
        if (p.action === 'service_auction_list' || shrank('market')) stale.add('market');
        if (p.action === 'service_auction_order_create' || shrank('orders') || (filter?.orders?.mine && values.gen !== undefined)) stale.add('orders');
        if (paged && values.mails?.length) stale.add('mail');
      }
      let state = outcome === 'UNCERTAIN' ? 'UNCERTAIN' : outcome === 'REJECTED' ? 'REJECTED' : !values ? auctionCompletion(command, receipt, raw)
        : !characterLive || auctionValuesComplete(command, values, live) ? 'CONFIRMED' : 'AWAITING_READBACK';
      // Every confirmed command moved the ownership revision (a cancel too): the next command on this page must expect the new one.
      if (values && state === 'CONFIRMED' && command.resultingRevision > raw.revision) raw.revision = command.resultingRevision;
      if (values?.zeny !== undefined && state === 'CONFIRMED') foldLive(); // a cancel moves no wallet/bag: nothing to fold
      // No values (rt:1, older Native, a dropped value set): checking stays; the player's 重新整理 reads the command once.
      if (state === 'PENDING') state = 'AWAITING_READBACK';
      return { state, commandId: p.commandId, reason: command.reasonCode || receipt?.reason, ops: receipt?.ops || [] };
    };
    try {
      let row = matches(command) ? command : null;
      result = project(command);
      if (['PENDING', 'UNCERTAIN'].includes(result.state)) {
        if (result.state === 'UNCERTAIN') update(result);
        const follow = META_CELLS[p.action]
          ? (results, id, options) => waitJoinPastDeadline(results, id, next => matches(next) && isTerminalCommand(next) &&
            (commandOutcome(next) !== 'CONFIRMED' || !!metadataReceipt(next)), options).then(value => value?.command ?? null)
          : waitPastDeadline;
        const pushed = await follow(commandResults(), p.commandId, {timeoutMs: 30_000, charId: raw.charId,
          signal: scope.signal, isCurrent: current, until: next => matches(next) && isTerminalCommand(next),
          onUpdate: next => { if (current() && matches(next) && commandOutcome(next) === 'UNCERTAIN') { result = project(next); update(result); } },
          onDeadline: () => { if (result.state !== 'UNCERTAIN') { result = {...result, state: 'CHECKING', reason: COMMAND_OUTCOME_TEXT.CHECKING}; update(result); } stall(); }
        });
        if (!current()) return null;
        if (pushed) { row = pushed; result = project(pushed); }
      }
      if (!current()) return null;
      const values = row && result.state === 'AWAITING_READBACK' ? parseAuctionValues(row.values, p.action) : null;
      if (values) {
        const ready = () => auctionValuesComplete(row, values, live);
        const done = await pastDeadline((ms, signal) => waitLive(ready, ms, signal), {timeoutMs: 30_000, signal: scope.signal, isCurrent: current,
          onDeadline: () => { update(result); stall(); }});
        if (!current()) return null;
        if (done) result = project(row);
      } else if (row && row !== command && ['AWAITING_READBACK', 'AWAITING_RECORD_READBACK'].includes(result.state)) stall(); // Q1: a pushed terminal without its values
      if (['CONFIRMED', 'REJECTED', 'CLOSED'].includes(result.state)) storage.removeItem(pendingKey);
      if (!META_CELLS[p.action] || result.state !== 'CONFIRMED') update(result);
    } catch (error) {
      if (!current()) return null;
      result.reason = error.message; update(result);
    }
    finally { scope.abort(); if (active === scope) active = null; }
    return result;
  }
  async function reconcile({followExisting = false} = {}) {
    const p = pending(); if (!p) return null;
    const observer = followExisting && active && !active.signal.aborted && active.owner() ? active : null;
    // A manual read supplements the existing observer; it must not abort its POST.
    const scope = observer ? globalThis.CommandTracking.scope(observer.signal) : begin();
    const current = () => !scope.signal.aborted && active === (observer ?? scope) && (observer ?? scope).owner();
    try {
      // One read for an explicit result check or page opening; later results are pushed.
      const {command} = await request(`/api/ro/agents/${raw.charId}/ownership/commands/${p.commandId}`, null, scope.signal);
      if (!current()) return null;
      if (observer || META_CELLS[p.action]) commandResults()?.deliver?.({command});
      if (observer) return null;
      return await settle(command, scope);
    } catch (error) {
      if (!current()) return null;
      return {state: 'PENDING', commandId: p.commandId, reason: error.message, ops: []};
    } finally { scope.abort(); if (active === scope) active = null; }
  }
  async function submit(action, body, path) {
    const scope = begin(), pendingKey = key(), life = generation;
    const transport = globalThis.CommandTracking.scope(scope.signal);
    const current = () => life === generation && active === scope && !scope.signal.aborted && scope.owner();
    busy = scope;
    try {
      storage.setItem(pendingKey, JSON.stringify({commandId: body.commandId, action}));
      if (META_CELLS[action]) update({state: 'PENDING', commandId: body.commandId, cells: [META_CELLS[action]], ops: []});
      // Subscribe before starting HTTP. Both sources use the same monotone result bus.
      const following = commandResults()?.wait ? settle(null, scope, transport.abort) : null;
      const sending = (async () => {
        try {
          const response = await request(path, body, transport.signal, true);
          if (!current()) return null;
          if (!following) return await settle(response?.command ?? response, scope, transport.abort);
          if (response?.command) commandResults()?.deliver?.({command: response.command});
          return await following;
        } catch (error) {
          if (!current()) return null;
          if (transport.signal.aborted && following) return await following;
          if (commandAdmissionRefused(error)) { storage.removeItem(pendingKey); scope.abort(); throw error; }
          // HTTP loss/5xx cannot cancel an accepted command's observer or clear its ID.
          const result = {state: 'UNCERTAIN', commandId: body.commandId, reason: COMMAND_OUTCOME_TEXT.UNCERTAIN, ops: [],
            ...(META_CELLS[action] ? {cells: [META_CELLS[action]]} : {})};
          update(result); return result;
        } finally { transport.abort(); }
      })();
      return await (following ? Promise.race([following, sending]) : sending);
    } finally { if (scope.owner() && busy === scope) busy = false; }
  }
  return {
    get raw() { return raw; }, get pending() { return raw ? pending() : null; },
    get following() { return !!active && !active.signal.aborted; }, get stale() { return new Set(stale); },
    acceptPush, acceptLive, detach, setUpdate(callback) { update = callback; },
    acceptMailEvent(detail) {
      if (detail?.snapshot) return acceptPush(detail.snapshot);
      if (!raw) return false;
      const summary = detail?.summary;
      const next = summary ? [summary.count, summary.unread].every(n => Number.isSafeInteger(n) && n >= 0)
        ? {...raw.mailSummary?.[0], ...summary} : null : mailHintSummary(detail, raw.mailSummary?.[0]);
      if (!next) return false;
      raw.mailSummary = [next];
      return true;
    },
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
      if (fields && 'itemIdentity' in fields && !fields.itemIdentity) {
        // A bag slot known only from the live push has no identity (the push has no uniqueId): the player's press reads the snapshot once.
        await refresh(filter);
        const slot = raw?.inventory?.find(v => v.inventoryIndex === fields.inventoryIndex && Number(v.itemId) === Number(fields.itemId));
        fields = {...fields, itemIdentity: slot?.itemIdentity ?? null, ...(slot ? {inventoryGeneration: slot.inventoryGeneration} : {})};
        if (!fields.itemIdentity) throw new Error('AUCTION_READ_MODEL_STALE');
      }
      if (!raw?.consistent) throw new Error('AUCTION_READ_MODEL_STALE');
      if (raw.map !== 'g8l_hub') throw new Error('AUCTION_WORLD_TREE_REQUIRED');
      const body = { ...fields, action, commandId: uuid(), expectedRevision: raw.revision };
      auctionCommandRequest({ accountId: raw.accountId, characterId: raw.charId }, body);
      return submit(action, body, `/api/ro/agents/${raw.charId}/ownership/commands`);
    },
    async write(kind, body) {
      const path = '/api/auction/' + kind;
      if (kind === 'mail/meta' || kind === 'watch') {
        if (!raw) throw new Error('login_required');
        if ((busy && !busy.signal.aborted) || pending()) throw new Error('AUCTION_COMMAND_PENDING');
        const action = kind === 'watch' ? body.enabled ? 'web_watch_add' : 'web_watch_remove'
          : {read: 'web_mail_read', star: 'web_mail_star', delete: 'web_mail_delete'}[body.action];
        if (!action) throw new Error('AUCTION_INVALID_FIELD');
        observeMetadata();
        return submit(action, {...body, commandId: uuid()}, path);
      }
      const owner = captureOwner(), life = generation, scope = globalThis.CommandTracking.scope(readSignal());
      try { const result = await request(path, body, scope.signal); return life === generation && owner() && !scope.signal.aborted ? result : null; }
      catch (error) { if (life !== generation || !owner() || scope.signal.aborted) return null; throw error; }
      finally { scope.abort(); }
    },
    claims(atts) { return atts.map((a) => ({ attachmentId: a.id, version: a.version, claimId: uuid() })); },
  };
}
