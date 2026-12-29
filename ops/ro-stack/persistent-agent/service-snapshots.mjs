// G8L-211 PK-N5 1b (Web half): the service windows read the snapshot Native pushes when the window opens (t:"svcsnap",
// persistent_agent_export.cpp service_snapshot_json; rAthena storage_storageopen -> clif_storagelist, storage.cpp:164/175:
// the whole list once when the window opens, then only the changes) instead of the persistent_agent_live_* export.
// This server keeps the latest one per character and kind, in memory only, and hands it out in the very shapes the export
// read produced (dashboard.mjs parsePersistentAgentLiveStatusRow / readServerAgentReadModel, the catalog rows), so every
// window is projected by the same function from the same values. Anything it cannot vouch for is null and the caller reads
// as before, once (the hub has no SVC, nothing came, it was lost, or the push mirror is not valid now or already moved past it:
// an item, zeny, map, job or revision change after it). How long ago it came says nothing (rAthena sends the list once and then
// only changes: silence means unchanged, clif_storagelist / clif_storageitemadded). No timer, no DB, no poll.
import { gachaWeekStart } from '../gacha-read-model.mjs';
import { SVCSNAP_BYTES_MAX } from './svcsnap-rows.mjs';

const int = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const flag = (value) => value === true || value === 1;
const pair = (value, index) => Array.isArray(value) ? Number(value[index]) : NaN;

export const SERVICE_SNAPSHOT_LIMIT = 4096;

// PK-N5 2a: Native writes live_status only at a state transition, so its updated_at no longer says "alive". The push mirror does:
// valid now (null after a hub drop or a gap, until the next full) and holding these same values = the row is the current one.
export function mirrorConfirms(live, charId, { revision, zeny, map, weight }) {
  const f = live?.mirror(Number(charId))?.f;
  return Boolean(f) && int(f.rev) && f.rev === revision && int(f.zeny) && f.zeny === zeny && f.map === map && pair(f.weight, 0) === weight;
}

// One kept content {body, epoch, at} is still what its window shows: the mirror of this connection confirms every value it depends on.
// A page of the portable storage (`page`) is never a World Tree window's content.
export function snapshotConfirmed({ relay, live, clock = Date.now }, cid, entry) {
  const body = entry?.body, status = body?.status;
  return Boolean(status) && body.page === undefined && relay.position(cid)?.epoch === entry.epoch && clock() >= entry.at &&
    mirrorConfirms(live, cid, { revision: body.revision, zeny: status.zeny, map: status.map, weight: status.weight }) &&
    live.mirror(cid).f.inv?.gen === body.inventoryGeneration &&
    (body.character === undefined || Number(live.mirror(cid).f.job) === body.character.classId);
}

// PK-N5 2b: why a window could not use the pushed content and read the export instead. Counted per window kind (health
// `serviceSnapshots.fallbacks`) so that the export tables are dropped only once these stay at 0. No character data.
export const FALLBACK_REASONS = Object.freeze({
  NO_CHANNEL: 'the hub sends no snapshots', NOT_PUSHED: 'nothing came for this window', LOST: 'parts were lost',
  TOO_LARGE: 'over the 32 parts Native may send', PORTABLE_PAGE: 'the last content is one page of the portable storage',
  INCOMPLETE: 'the content has no status part', NO_MIRROR: 'no valid push mirror of this connection', CLOCK: 'the clock went back',
  AHEAD: 'the content is newer than the mirror', MOVED: 'the character moved on and no new content came',
  DIFFERS: 'same revision, another value', NO_STORAGE_ROW: 'the storage row could not be sent', NO_GACHA_ROW: 'no gacha part of this moment or week',
});
function fallbackReason({ relay, live, clock }, cid, entry) {
  if (relay?.serviceSnapshots !== true) return 'NO_CHANNEL';
  if (!entry) return 'NOT_PUSHED';
  if (!entry.body) return entry.why;
  if (entry.body.page !== undefined) return 'PORTABLE_PAGE';
  if (!entry.body.status) return 'INCOMPLETE';
  const rev = live?.mirror(cid)?.f?.rev;
  if (relay.position(cid)?.epoch !== entry.epoch || !int(rev)) return 'NO_MIRROR';
  if (clock() < entry.at) return 'CLOCK';
  return rev < entry.body.revision ? 'AHEAD' : rev > entry.body.revision ? 'MOVED' : 'DIFFERS';
}

export function createServiceSnapshots({ relay, live, clock = Date.now, limit = SERVICE_SNAPSHOT_LIMIT }) {
  const entries = new Map(); // characterId -> Map(serviceKind -> { epoch, at, body | null })
  const metrics = { stored: 0, lost: 0, served: 0, missed: 0 };
  const reasons = new Map(); // kind -> { reason: times }; both are fixed words of this server, so it is bounded by them
  function fellBack(kind, reason) {
    const counts = reasons.get(kind) ?? {};
    counts[reason] = (counts[reason] ?? 0) + 1;
    reasons.set(kind, counts);
  }
  const accept = (event) => {
    const cid = Number(event?.cid);
    if (event?.type === 'svcsnap') {
      if (!entries.has(cid) && entries.size >= limit) entries.delete(entries.keys().next().value);
      const kinds = entries.get(cid) ?? new Map();
      entries.delete(cid); // newest last: the bound drops the character that heard nothing for longest
      entries.set(cid, kinds);
      let body = event.lost === undefined ? event.body : null;
      // Another page of the portable storage comes without the bag: the bag of the page before stays, with its own generation. None held = nothing to show, the page opens again.
      if (body?.page !== undefined && body.inventory === undefined) {
        const held = kinds.get(event.serviceKind), bag = held?.epoch === event.epoch && held.body?.page !== undefined ? held.body : null;
        body = bag?.inventory ? { ...body, inventory: bag.inventory, inventoryGeneration: bag.inventoryGeneration } : null;
      }
      kinds.set(event.serviceKind, { epoch: event.epoch, at: clock(), body, sid: event.sid,
        why: event.lost > SVCSNAP_BYTES_MAX ? 'TOO_LARGE' : 'LOST' });
      metrics[body ? 'stored' : 'lost'] += 1;
    } else if (['released', 'gone', 'resync'].includes(event?.type)) entries.delete(cid);
  };
  relay?.onEvent?.(accept);
  // The pushed body while the mirror confirms it is this window's current content, however long ago it came (so age 0);
  // null = read as before.
  function current(characterId, kind) {
    const cid = Number(characterId);
    const entry = relay?.serviceSnapshots === true ? entries.get(cid)?.get(kind) : null;
    const body = entry?.body;
    const ok = snapshotConfirmed({ relay, live, clock }, cid, entry);
    metrics[ok ? 'served' : 'missed'] += 1;
    if (!ok) fellBack(kind, fallbackReason({ relay, live, clock }, cid, entry));
    return ok ? { body, ageMs: 0 } : null;
  }
  // The last content pushed for a window, of the connection of now, whatever changed since (portable-window.mjs); null = nothing came or it was lost.
  function latest(characterId, kind) {
    const cid = Number(characterId), entry = entries.get(cid)?.get(kind);
    return entry?.body && relay?.position(cid)?.epoch === entry.epoch ? entry.body : null;
  }
  // The name of that content: the page sends it back with a trade, so the server fills in the identities of the rows the player saw and no others.
  function view(characterId, kind) {
    const entry = latest(characterId, kind) && entries.get(Number(characterId)).get(kind);
    return entry ? `${entry.epoch}:${entry.sid}` : null;
  }
  const summary = () => ({ ...metrics, held: entries.size, fallbacks: Object.fromEntries([...reasons].map(([kind, counts]) => [kind, { ...counts }])) });
  return { accept, current, latest, view, metrics, fellBack, summary, size: () => entries.size };
}

// dashboard.mjs parsePersistentAgentLiveStatusRow's shape. targetRules: the state row's at the same revision (the export's subquery).
export function snapshotLiveRow(body, ageMs, stateRow = null) {
  const s = body.status;
  return { charId: body.charId, accountId: body.accountId, revision: body.revision, resident: flag(s.resident),
    hp: s.hp, maxHp: s.maxHp, sp: s.sp, maxSp: s.maxSp, zeny: s.zeny, map: s.map || null, x: s.x, y: s.y,
    runtimePhase: s.runtimePhase || 'IDLE', supplyItemId: s.supplyItemId, supplyItemAmount: s.supplyItemAmount,
    controlOwner: s.controlOwner || null, ownershipState: s.ownershipState || null, runtimeState: s.runtimeState || null,
    agentMode: s.agentMode || null, updatedAt: null, ageMs, weight: s.weight, maxWeight: s.maxWeight,
    targetRules: stateRow && Number(stateRow.revision) === body.revision ? stateRow.targetRules ?? null : null };
}

// dashboard.mjs readServerAgentReadModel's shape (parseLive*Row). No nearby entities: no service window reads them.
export function snapshotReadModel(body, includeItemIdentity = false) {
  const c = body.character, gen = body.inventoryGeneration;
  if (!c) return null;
  return {
    character: { revision: body.revision, inventoryGeneration: gen, baseLevel: c.baseLevel, jobLevel: c.jobLevel, classId: c.classId,
      baseExp: c.baseExp, jobExp: c.jobExp, str: c.str, agi: c.agi, vit: c.vit, int: c.int, dex: c.dex, luk: c.luk,
      statusPoint: c.statusPoint, skillPoint: c.skillPoint, baseExpMax: c.baseExpNext ?? null, jobExpMax: c.jobExpNext ?? null,
      baseLevelMaxed: flag(c.baseLevelMaxed), jobLevelMaxed: flag(c.jobLevelMaxed) },
    inventory: [...(body.inventory ?? [])].sort((a, b) => a.inventoryIndex - b.inventoryIndex).map(row => ({
      inventoryIndex: row.inventoryIndex, inventoryGeneration: gen, itemId: row.itemId, amount: row.amount, equipMask: row.equipMask,
      identified: flag(row.identified), refine: row.refine, cardIds: [...row.cardIds],
      ...(includeItemIdentity ? { itemIdentity: row.itemIdentity } : {}) })),
    skills: (body.skills ?? []).map(row => ({ skillId: row.skillId, level: row.level, upgradable: flag(row.upgradable), handle: row.handle || '' })),
    entities: [],
    quests: (body.quests ?? []).map(row => ({ questId: row.questId, state: row.state, mobId: row.mobId, goal: row.goal, count: row.count })),
  };
}

// The readers one window uses, bound to one decision: all from the snapshot, or all as before (`fallback`). Never mixed.
// fallback: { readState, readLive, readModel } of the export read; readState is the persistent state row either way.
export function serviceReaders(snapshots, charId, kind, fallback) {
  const hit = snapshots?.current(charId, kind);
  if (!hit) return { ...fallback, snapshot: null };
  let state = null;
  const readState = (id) => (state ??= fallback.readState(id));
  return { readState, ageMs: hit.ageMs,
    fellBack: (reason) => snapshots.fellBack?.(kind, reason), // the content is current but lacks this window's rows: it reads the export after all
    snapshot: hit.body, // the svcsnap frame's one event (notify-events.json svcsnap.snapshot): the whole window body
    readLive: async (id) => snapshotLiveRow(hit.body, hit.ageMs, await readState(id)),
    readModel: async (_id, includeItemIdentity = false) => snapshotReadModel(hit.body, includeItemIdentity) };
}

// The catalog rows the export read produced (merchant persistent_agent_live_shop, refine persistent_agent_live_refine).
export const snapshotMerchantRow = (body) => body.shop === undefined ? null
  : { revision: body.revision, inventoryGeneration: body.inventoryGeneration, catalog: body.shop };
export const snapshotRefineRow = (body, ageMs) => body.refine === undefined ? null
  : { revision: String(body.revision), inventoryGeneration: String(body.inventoryGeneration), catalog: body.refine, ageMs };

// PK-N5 1c: dashboard.mjs readKafraSnapshot's rows (stor_id 0 as it is, 1..8 when available) from the KAFRA snapshot's storages
// (Native persistent_agent_state_storage_rows: the same live_storage rows, read when the window opened). null = no usable main row
// (an old Native without them, no row, a damaged one): the window reads as before. A damaged extension is dropped alone, as there.
// updatedAt is now: the caller took the body from current(), so it is this moment's content (kafraSnapshot's 15 s is for a DB row).
export function kafraSnapshotRows(body, now = Date.now()) {
  const rows = Array.isArray(body?.storages) ? body.storages : null;
  const main = rows?.find(r => r?.storId === 0);
  if (!main || main.snapshot === null || typeof main.snapshot !== 'object' || !int(main.storageGeneration) || !int(main.updatedAt) ||
      !int(main.revision) || typeof main.activeCommandId !== 'string') return null;
  return {
    storageRow: { revision: main.revision, generation: main.storageGeneration, available: main.available === true,
      activeCommandId: main.activeCommandId, updatedAt: now, snapshot: main.snapshot },
    extensionRows: rows.filter(r => int(r?.storId, 1) && r.storId <= 8 && r.available === true).map(r => r.snapshot && typeof r.snapshot === 'object'
      ? { storId: r.storId, generation: r.storageGeneration, activeCommandId: r.activeCommandId, snapshot: r.snapshot } : null),
  };
}

// PK-N5 1c: gacha-read-model.mjs readGachaNativeModel's export row from the GACHA snapshot: only a body that carries the window
// (character: a 1b Native sent the read model alone) and whose read model is of the body's own revision and generation; null =
// read as before. now (seconds) is this server's clock, as the export row's was the SQL server's on the same host. pushed: Native
// sends a new one whenever its content changes (content key without the clock), so observedAtUnix may be old; the week count of
// another week is not this week's (Native's next build brings it), so that reads as before.
export function gachaSnapshotRow(body, ageMs, nowMs) {
  const g = body?.gacha;
  const nowUnix = Math.floor(nowMs / 1000);
  if (!body?.character || !g || typeof g !== 'object' || g.revision !== body.revision || g.inventoryGeneration !== body.inventoryGeneration ||
      g.weekStartUtc !== gachaWeekStart(nowUnix)) return null;
  return { revision: body.revision, generation: body.inventoryGeneration, ageMs, nowUnix, snapshot: g, pushed: true };
}

// auction-service.mjs readAuctionCharacter: the live half of its row (status, character revision, inventory with identity) from
// the snapshot; name, owner and guild leadership stay in the persistent tables (`saved`).
export function snapshotAuctionCharacter(body, ageMs, saved) {
  const s = body.status;
  const after = { charId: body.charId, accountId: body.accountId, name: saved.name, revision: saved.revision,
    liveRevision: String(body.revision), characterRevision: String(body.revision), inventoryGeneration: String(body.inventoryGeneration),
    zeny: s.zeny, map: s.map, resident: flag(s.resident) ? 1 : 0, owner: saved.owner, slots: s.inventorySlots, maxSlots: s.inventoryMaxSlots,
    weight: s.weight, maxWeight: s.maxWeight, guildLeader: saved.guildLeader, ageMs };
  const inventory = [...(body.inventory ?? [])].sort((a, b) => a.inventoryIndex - b.inventoryIndex).map(row => ({
    inventoryIndex: row.inventoryIndex, inventoryGeneration: String(body.inventoryGeneration), itemId: row.itemId, amount: row.amount,
    identityJson: JSON.stringify(row.itemIdentity) }));
  return { after, inventory, valid: int(body.revision) && int(body.inventoryGeneration) };
}
