import {commandResults, waitForCommand} from './command-wait.mjs';
import { auctionCommandRequest, parseAuctionReceipt, auctionCompletion, auctionMailText } from './auction-contract.mjs';
import {stateFetch} from './state-write.mjs';

export const safeId = (value) => {
  if (!/^[0-9]+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('AUCTION_ID_OUT_OF_RANGE');
  return Number(value);
};
// itemJson is visual only. Use exported itemIdentity verbatim when submitting.
const visual = (json) => { try { const v = JSON.parse(json); return { refine: v.refine || 0, cards: (v.cards || []).filter(Boolean).map(String) }; } catch { return { refine: 0, cards: [] }; } };
const mailAttachment = (a) => ({ ...a, ...visual(a.itemJson), id: safeId(a.id), version: safeId(a.version), item: a.kind === 'ITEM' ? String(a.itemId) : null });
const mailRows = (mail, attachments, items) => mail.map((m) => {
  const atts = attachments.filter((a) => String(a.mailId) === m.id);
  return { id: safeId(m.id), kind: m.sender_kind, from: m.sender_name,
    ...auctionMailText(m, (id) => items[id]?.zh || `道具 #${id}`), read: !!m.read, star: !!m.starred, at: m.createdAt,
    protected: !!m.protected, attachments: atts, attach: atts.find((a) => a.state !== 'CLAIMED') || atts[0] };
});
// G8L-211 S4: the mail tab projects mail rows only, from a mail-only or a full snapshot.
export function mailProjection(raw) {
  const items = raw.items || {};
  return { items, mails: mailRows(raw.mail, raw.attachments.map(mailAttachment), items) };
}
export function auctionProjection(raw) {
  const items = structuredClone(raw.items), now = Date.now() / 1000;
  const ensure = (id) => { if (id && !items[id]) items[id] = { id: Number(id), zh: `道具 #${id}`, kind: 'unknown', slots: null, stack: false, weight: null, restricted: true }; };
  const listing = (r) => ({ ...r, ...visual(r.itemJson), id: safeId(r.id), version: safeId(r.version), item: String(r.itemId), qty: r.amount, unit: r.unitPrice, left: r.expiresAt - now });
  const order = (r) => ({ ...r, id: safeId(r.id), version: safeId(r.version), item: String(r.itemId), unit: r.unitPrice,
    total: r.quantityTotal, filled: r.quantityFilled, reserved: r.quantityReserved, left: r.expiresAt - now });
  const attachments = raw.attachments.map(mailAttachment);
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
  state.mails = mailRows(raw.mail, attachments, items);
  return state;
}

// G8L-112: Native sends reason "OK" on success; only real reasons are shown.
const shownReason = (reason) => Boolean(reason) && reason !== 'OK';
export function auctionResultLines(result, message) {
  return [`指令 ${result.commandId}`, ...(shownReason(result.reason) ? [message(result.reason)] : []),
    ...(result.ops || []).map((op, index) => `附件／步驟 ${index + 1}：${op.outcome || '待確認'}${shownReason(op.reason) ? '，' + op.reason : ''}`)];
}

export function createAuctionClient({ fetcher = stateFetch, storage = sessionStorage, uuid = () => crypto.randomUUID() } = {}) {
  let raw = null, busy = false, filter = {}, latestRead = 0, lastRead = 'snapshot';
  const key = () => `auction-command:${raw.accountId}:${raw.charId}`;
  const pending = () => { try { return JSON.parse(storage.getItem(key())); } catch { return null; } };
  const textKey = () => `${key()}:text`;
  const pendingText = () => { try { return JSON.parse(storage.getItem(textKey())); } catch { return null; } };
  async function request(url, body) {
    const response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.code || data.error || `HTTP_${response.status}`), { status: response.status });
    return data;
  }
  async function refresh(next = filter) {
    filter = structuredClone(next); lastRead = 'snapshot'; const serial = ++latestRead;
    const value = await request('/api/auction/snapshot?filter=' + encodeURIComponent(JSON.stringify(next)));
    if (serial === latestRead) raw = value;
    return raw;
  }
  // G8L-211 S4: the mail tab reads mail only (no catalog, market, orders or watches).
  async function refreshMail() {
    lastRead = 'mail'; const serial = ++latestRead;
    const value = await request('/api/auction/mail');
    if (serial === latestRead) raw = value;
    return raw;
  }
  // A result readback repeats this client's own read: the mail tab never loads the auction snapshot.
  const reread = () => lastRead === 'mail' ? refreshMail() : refresh();
  // A push may carry only mail (items optional); it replaces those keys and keeps the rest,
  // e.g. the claim gate's character fields. mailComplete: the page held every mail.
  function acceptPush(snapshot) {
    if (!snapshot || (raw && (snapshot.charId !== raw.charId || snapshot.accountId !== raw.accountId))) return false;
    if (!Array.isArray(snapshot.mail) || !Array.isArray(snapshot.attachments) ||
        (snapshot.items !== undefined && (!snapshot.items || typeof snapshot.items !== 'object'))) return false;
    latestRead += 1; // An in-flight opening read cannot overwrite this push.
    raw = { ...raw, ...snapshot, items: { ...raw?.items, ...snapshot.items },
      mailComplete: snapshot.mailComplete ?? snapshot.mail.length < 100 };
    return true;
  }
  // F072: a confirmed read/star/delete changes this mailbox locally; no reload.
  function applyMailMeta({ id, action, value }) {
    if (!Array.isArray(raw?.mail)) return;
    latestRead += 1;
    const key = String(id);
    if (action === 'delete') raw = { ...raw, mail: raw.mail.filter((m) => String(m.id) !== key), attachments: raw.attachments.filter((a) => String(a.mailId) !== key) };
    else raw = { ...raw, mail: raw.mail.map((m) => String(m.id) === key ? { ...m, [action === 'read' ? 'read' : 'starred']: value ? 1 : 0 } : m) };
  }
  async function settle(command) {
    const p = pending(); if (!p) return null;
    let result = { state: 'PENDING', commandId: p.commandId, ops: [] };
    const matches = row => row?.commandId === p.commandId && row.charId === raw.charId && row.action === p.action;
    const project = command => {
      if (!matches(command)) return result;
      acceptPush(command.snapshot);
      const receipt = parseAuctionReceipt(command.receipt, { ...p, accountId: raw.accountId, charId: raw.charId });
      let state = auctionCompletion(command, receipt, raw);
      if (state === 'AWAITING_RECORD_READBACK' && command.status === 'CONFIRMED' && command.recordReadback === true) state = 'CONFIRMED';
      // PA admission can reject before creating an intent/receipt.
      if (!receipt && command.status === 'REJECTED') state = 'REJECTED';
      const reason = command.reasonCode || receipt?.reason;
      // G8L-112: Native reports UNCERTAIN + AUCTION_SAVE_PENDING while the character
      // save that commits the command is still in flight. Await its push;
      // this interim receipt is not a final manual-review state.
      if (state === 'UNCERTAIN' && reason === 'AUCTION_SAVE_PENDING') state = 'PENDING';
      return { state, commandId: p.commandId, reason, ops: receipt?.ops || [] };
    };
    const finished = value => ['CONFIRMED', 'REJECTED', 'UNCERTAIN'].includes(value.state);
    try {
      result = project(command);
      if (!finished(result)) {
        const pushed = await waitForCommand(commandResults(), p.commandId, {
          until: row => matches(row) && finished(project(row)),
        });
        if (pushed) result = project(pushed);
      }
      if (['CONFIRMED', 'REJECTED'].includes(result.state)) storage.removeItem(key());
    } catch (error) { result.reason = error.message; }
    return result;
  }
  async function reconcile() {
    const p = pending(); if (!p) return null;
    try {
      // One read for an explicit result check or page opening; later results are pushed.
      const {command} = await request(`/api/ro/agents/${raw.charId}/ownership/commands/${p.commandId}`);
      return settle(command);
    } catch (error) {
      return {state: 'PENDING', commandId: p.commandId, reason: error.message, ops: []};
    }
  }
  return {
    get raw() { return raw; }, get pending() { return raw ? pending() : null; },
    acceptPush,
    get pendingText() { return raw ? pendingText() : null; }, refresh, refreshMail, reread, reconcile,
    async sendText(fields) {
      if (!raw) throw new Error('login_required');
      const prior = pendingText();
      const body = prior || { ...fields, requestId: uuid() };
      if (prior && ['guild', 'to', 'title', 'body'].some(k => prior[k] !== fields[k]))
        throw new Error('MAIL_TEXT_PENDING');
      // Save before POST, so a lost response/reload reuses the committed request.
      storage.setItem(textKey(), JSON.stringify(body));
      let receipt;
      try { receipt = await request('/api/auction/mail/text', body); }
      catch (error) {
        if ([400, 401, 403, 404, 422, 429].includes(error.status)) storage.removeItem(textKey());
        throw error;
      }
      if (receipt.confirmed !== true || receipt.requestId !== body.requestId)
        throw new Error('MAIL_TEXT_PENDING');
      storage.removeItem(textKey());
      return receipt;
    },
    async command(action, fields) {
      if (busy || pending()) throw new Error('AUCTION_COMMAND_PENDING');
      if (!raw?.consistent) throw new Error('AUCTION_READ_MODEL_STALE');
      if (raw.map !== 'g8l_hub') throw new Error('AUCTION_WORLD_TREE_REQUIRED');
      const body = { ...fields, action, commandId: uuid(), expectedRevision: raw.revision };
      auctionCommandRequest({ accountId: raw.accountId, characterId: raw.charId }, body);
      busy = true;
      try {
        storage.setItem(key(), JSON.stringify({ commandId: body.commandId, action }));
        let response;
        try { response = await request(`/api/ro/agents/${raw.charId}/ownership/commands`, body); }
        catch (error) {
          // An explicit validation/access rejection means this request was not
          // queued. Network/5xx and 409 retain the key for read-only recovery.
          if ([400, 401, 403, 422].includes(error.status)) { storage.removeItem(key()); throw error; }
        }
        return await settle(response?.command);
      } finally { busy = false; }
    },
    async write(kind, body) {
      const receipt = await request('/api/auction/' + kind, body);
      if (kind === 'mail/meta' && receipt?.confirmed === true) applyMailMeta(body);
      return receipt;
    },
    claims(atts) { return atts.map((a) => ({ attachmentId: a.id, version: a.version, claimId: uuid() })); },
  };
}
