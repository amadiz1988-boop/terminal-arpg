// G8L-211 PK-N5 1b (Web half): the service windows read the snapshot Native pushes when the window opens (t:"svcsnap",
// persistent_agent_export.cpp service_snapshot_json; rAthena storage_storageopen -> clif_storagelist, storage.cpp:164/175:
// the whole list once when the window opens, then only the changes) instead of the persistent_agent_live_* export.
// This server keeps the latest one per character and kind, in memory only, and hands it out in the very shapes the export
// read produced (dashboard.mjs parsePersistentAgentLiveStatusRow / readServerAgentReadModel, the catalog rows), so every
// window is projected by the same function from the same values. Anything it cannot vouch for is null and the caller reads
// as before, once (the hub has no SVC, nothing came, it was lost, it is older than the window's freshness, or the push mirror
// already moved past it: an item, zeny, map, job or revision change after it). No timer, no DB, no poll.
const int = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const flag = (value) => value === true || value === 1;
const pair = (value, index) => Array.isArray(value) ? Number(value[index]) : NaN;

export const SERVICE_SNAPSHOT_LIMIT = 4096;

export function createServiceSnapshots({ relay, live, clock = Date.now, limit = SERVICE_SNAPSHOT_LIMIT }) {
  const entries = new Map(); // characterId -> Map(serviceKind -> { epoch, at, body | null })
  const metrics = { stored: 0, lost: 0, served: 0, missed: 0 };
  const accept = (event) => {
    const cid = Number(event?.cid);
    if (event?.type === 'svcsnap') {
      if (!entries.has(cid) && entries.size >= limit) entries.delete(entries.keys().next().value);
      const kinds = entries.get(cid) ?? new Map();
      entries.delete(cid); // newest last: the bound drops the character that heard nothing for longest
      entries.set(cid, kinds);
      const body = event.lost === undefined ? event.body : null;
      kinds.set(event.serviceKind, { epoch: event.epoch, at: clock(), body });
      metrics[body ? 'stored' : 'lost'] += 1;
    } else if (['released', 'gone', 'resync'].includes(event?.type)) entries.delete(cid);
  };
  relay?.onEvent?.(accept);
  // The pushed body when it still is this window's current content; null = read as before.
  function current(characterId, kind, maxAgeMs) {
    const cid = Number(characterId);
    const entry = relay?.serviceSnapshots === true ? entries.get(cid)?.get(kind) : null;
    const body = entry?.body, ageMs = entry ? clock() - entry.at : -1;
    const f = body ? live?.mirror(cid)?.f : null;
    const status = body?.status;
    const ok = Boolean(f) && relay.position(cid)?.epoch === entry.epoch && ageMs >= 0 && ageMs < maxAgeMs &&
      f.rev === body.revision && f.inv?.gen === body.inventoryGeneration && f.zeny === status?.zeny && f.map === status?.map &&
      pair(f.weight, 0) === status?.weight && (body.character === undefined || Number(f.job) === body.character.classId);
    metrics[ok ? 'served' : 'missed'] += 1;
    return ok ? { body, ageMs } : null;
  }
  return { accept, current, metrics, size: () => entries.size };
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
export function serviceReaders(snapshots, charId, kind, maxAgeMs, fallback) {
  const hit = snapshots?.current(charId, kind, maxAgeMs);
  if (!hit) return { ...fallback, snapshot: null };
  let state = null;
  const readState = (id) => (state ??= fallback.readState(id));
  return { readState, ageMs: hit.ageMs,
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
export function kafraSnapshotRows(body) {
  const rows = Array.isArray(body?.storages) ? body.storages : null;
  const main = rows?.find(r => r?.storId === 0);
  if (!main || main.snapshot === null || typeof main.snapshot !== 'object' || !int(main.storageGeneration) || !int(main.updatedAt) ||
      !int(main.revision) || typeof main.activeCommandId !== 'string') return null;
  return {
    storageRow: { revision: main.revision, generation: main.storageGeneration, available: main.available === true,
      activeCommandId: main.activeCommandId, updatedAt: main.updatedAt, snapshot: main.snapshot },
    extensionRows: rows.filter(r => int(r?.storId, 1) && r.storId <= 8 && r.available === true).map(r => r.snapshot && typeof r.snapshot === 'object'
      ? { storId: r.storId, generation: r.storageGeneration, activeCommandId: r.activeCommandId, snapshot: r.snapshot } : null),
  };
}

// PK-N5 1c: gacha-read-model.mjs readGachaNativeModel's export row from the GACHA snapshot: only a body that carries the window
// (character: a 1b Native sent the read model alone) and whose read model is of the body's own revision and generation; null =
// read as before. now (seconds) is this server's clock, as the export row's was the SQL server's on the same host.
export function gachaSnapshotRow(body, ageMs, nowMs) {
  const g = body?.gacha;
  if (!body?.character || !g || typeof g !== 'object' || g.revision !== body.revision || g.inventoryGeneration !== body.inventoryGeneration)
    return null;
  return { revision: body.revision, generation: body.inventoryGeneration, ageMs, nowUnix: Math.floor(nowMs / 1000), snapshot: g };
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
