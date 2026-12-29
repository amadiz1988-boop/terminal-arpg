// G8L-211 W-C-19~22: the gacha window goes to the page that has the gacha open, so it no longer reads /api/gacha after a draw, an
// exchange or a reconnect. The entry is readGachaEntry's, the one GET /api/gacha answers with, built from the pushed body alone
// (svcsnap GACHA; the state row's owner part is the one Native holds at that revision, as in service-window-push.mjs): 0 SQL.
// "Open" = this account read /api/gacha (opened()) and the character has not left the World Tree since; nobody else is sent the bag.
// What the page gets in its `service` frame is one of
//   {serviceKind:'GACHA', snapshot}      the entry
//   {serviceKind:'GACHA', lost:true, reason}  no usable content is coming: the page reads once
// Native's own notice (service GACHA with rev / gen and no body) says a content exists: it either came already, comes within the
// relay's assembly deadline, or is reported lost then (the relay's own one-shot timer, no polling).
// Reconnect: the first full of the new subscription is answered at once with the content in hand while that full confirms it.
import {readGachaEntry} from '../gacha-media.mjs';
import {readGachaNativeModel} from '../gacha-read-model.mjs';
import {GACHA_HUB_MAP} from '../dashboard/poc/gacha-v1/gacha-client.mjs';
import {createLiveStatusView} from './web-canary.mjs';
import {gachaSnapshotRow, snapshotConfirmed, snapshotLiveRow, snapshotReadModel} from './service-snapshots.mjs';

export const GACHA_OPEN_LIMIT = 512; // characters with the gacha open; the oldest goes first and then reads once per change

// GET /api/gacha's answer from one pushed body; null when that body is not a usable window of this account's character.
export async function gachaEntryOf(body, account, {maxAgeMs, clock = Date.now, enabled} = {}) {
  if (!body?.status) return null; // whose body it is: the read model refuses another character's or account's
  const live = {...createLiveStatusView(snapshotLiveRow(body, 0), {maxAgeMs}), accountId: body.accountId, charId: body.charId};
  const state = {charId: body.charId, accountId: body.accountId, revision: body.revision, agentEnabled: true,
    controlOwner: body.status.controlOwner, ownershipState: body.status.ownershipState};
  const pushedRow = gachaSnapshotRow(body, 0, clock());
  const entry = await readGachaEntry(account, async () => ({fresh: true, map: body.status.map, revision: body.revision}), {
    ...(enabled === undefined ? {} : {enabled}),
    readNative: async () => pushedRow && readGachaNativeModel(account, {pushedRow,
      readState: async () => state, readLive: async () => live, readModel: async () => snapshotReadModel(body, true)})});
  // Switched off or off the World Tree is a true answer; a window Native's values do not agree on is not.
  return entry.onHub && entry.reason !== 'GACHA_DISABLED' && entry.native?.consistent !== true ? null : entry;
}

export function attachGachaPush({relay, broker, live, snapshots, maxAgeMs, clock = Date.now, enabled, limit = GACHA_OPEN_LIMIT, log = console.warn}) {
  const open = new Map(); // characterId -> {account, token, body, at, epoch, seen: {rev, gen} | null, hub, timer}
  const metrics = {content: 0, lost: 0};
  const watched = (cid) => broker.byCharacter.get(cid)?.size > 0;
  const tokenOf = (cid) => [...broker.byCharacter.get(cid) ?? []].at(-1)?.token ?? null;
  const settle = (entry) => { if (entry?.timer) { relay.clearTimer(entry.timer); entry.timer = null; } };
  const drop = (cid) => { settle(open.get(cid)); open.delete(cid); };
  const lost = (cid, epoch, reason) => {
    if (!watched(cid) || live.mirror(cid)?.f?.map !== GACHA_HUB_MAP) return; // off the World Tree nothing is shown; arriving is read
    metrics.lost += 1;
    if (reason !== 'NOT_OPENED') log(`GACHA_CONTENT_LOST cid=${cid} reason=${reason}`);
    broker.publish({type: 'service', cid, epoch, serviceKind: 'GACHA', lost: true, reason});
  };
  async function send(cid, entry) {
    const {body, epoch} = entry;
    let snapshot = null;
    try { snapshot = await gachaEntryOf(body, entry.account, {maxAgeMs, clock, enabled}); } catch { /* reported below */ }
    if (open.get(cid) !== entry || entry.body !== body || !watched(cid)) return; // a newer one is on its way, or nobody looks
    if (!snapshot) { entry.body = null; lost(cid, epoch, 'MISMATCH'); return; }
    metrics.content += 1;
    broker.publish({type: 'service', cid, epoch, serviceKind: 'GACHA', snapshot});
  }
  const reached = (seen, event) => Boolean(seen) && (seen.rev > event.rev || (seen.rev === event.rev && seen.gen >= event.gen));

  relay?.onEvent((event) => {
    const cid = Number(event.cid), entry = open.get(cid);
    if (event.type === 'svcsnap' && event.serviceKind === 'GACHA') {
      if (!entry) return; // its notice tells the page
      settle(entry);
      entry.seen = {rev: event.rev, gen: event.gen}; entry.epoch = event.epoch;
      entry.body = event.lost === undefined ? event.body : null;
      entry.at = clock();
      if (!watched(cid) || (entry.body && entry.body.status?.map !== GACHA_HUB_MAP)) return;
      if (entry.body) void send(cid, entry); else lost(cid, event.epoch, 'LOST');
    } else if (event.type === 'service' && event.serviceKind === 'GACHA') {
      if (!entry) { lost(cid, event.epoch, 'NOT_OPENED'); return; }
      if (reached(entry.seen, event) || entry.timer) return;
      if (relay.serviceSnapshots !== true) { lost(cid, event.epoch, 'NO_CHANNEL'); return; }
      entry.timer = relay.setTimer(() => { entry.timer = null; if (open.get(cid) === entry) lost(cid, event.epoch, 'NOT_DELIVERED'); }, relay.svcsnapTimeoutMs);
    } else if (event.type === 'full' || event.type === 'delta') {
      const map = event.f?.map;
      if (entry && map === GACHA_HUB_MAP) entry.hub = true;
      else if (entry?.hub && typeof map === 'string') { drop(cid); return; }
      if (event.type !== 'full' || event.inStep || map !== GACHA_HUB_MAP || !watched(cid)) return;
      // The first full of a (re)subscription. The same page keeps its stream token; another device has not opened the gacha.
      // A page that read before it had any stream has just read: its first full is no reconnect (Native tells every new owner once anyway).
      const first = entry?.token === null;
      if (entry && (entry.token ??= tokenOf(cid)) !== tokenOf(cid)) drop(cid);
      if (!open.has(cid)) { lost(cid, event.epoch, 'NOT_OPENED'); return; }
      settle(entry);
      if (first && !entry.body) return;
      if (entry.body && snapshotConfirmed({relay, live, clock}, cid, entry)) void send(cid, entry);
      else { entry.body = null; entry.seen = null; lost(cid, event.epoch, 'RECONNECT'); }
    } else if (event.type === 'gone') drop(cid);
    else if (event.type === 'released' || event.type === 'resync') settle(entry); // the full that follows answers
  });

  return {
    metrics, size: () => open.size,
    // GET /api/gacha of this account: from now on its character's page is sent the content.
    opened(account) {
      const cid = Number(account?.characterId);
      if (!relay || !Number.isSafeInteger(cid) || cid <= 0) return;
      const held = open.get(cid), body = snapshots.latest(cid, 'GACHA');
      open.delete(cid); // newest last
      open.set(cid, held?.account.accountId === account.accountId ? Object.assign(held, {token: tokenOf(cid) ?? held.token}) : (settle(held), {
        account: {accountId: account.accountId, characterId: cid}, token: tokenOf(cid), body, at: clock(), epoch: relay.position(cid)?.epoch ?? null,
        seen: body ? {rev: body.revision, gen: body.inventoryGeneration} : null, hub: live.mirror(cid)?.f?.map === GACHA_HUB_MAP, timer: null}));
      while (open.size > limit) drop(open.keys().next().value);
    },
  };
}
