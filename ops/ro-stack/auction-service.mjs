import { auctionReadQuery, decodeAuctionRows, MAX_AUCTION_READ_ROWS, MAX_AUCTION_WATCH_TARGETS } from './auction-read-model.mjs';
import { getRoAssetPublicSnapshot, resolveItemIcon } from './ro-asset-resolver.mjs';
import { createAuctionWebStore, createAuctionWebHandlers } from './auction-web-store.mjs';
import { createWebOwnCommandAdmission, webOwnRefuse } from './web-own-command-admission.mjs';
import { createWebOwnCommandExecutor } from './web-own-command-executor.mjs';
import { snapshotAuctionCharacter } from './persistent-agent/service-snapshots.mjs';
import { itemRetired } from './retired-items.mjs';

const error = (code, status = 503) => { throw Object.assign(new Error(code), { status }); };
const ores = [756, 757, 984, 985, 6223, 6224], boxes = [603, 616, 617, 644, 12106, 12246, 23817];
export function auctionCatalog(entries) {
  return Object.fromEntries(entries.filter((x) => Number.isSafeInteger(x.itemId) && !itemRetired(x.itemId)).map((x) => {
    const kind = x.type === 'Weapon' ? 'weapon' : x.type === 'Armor' ? 'armor' : x.type === 'Card' ? 'card' : ores.includes(x.itemId) ? 'ore' : boxes.includes(x.itemId) || x.boxSet === 'tw' ? 'box' : 'use';
    const loc = x.equipLocations || [];
    const sub = x.cardSet === 'tw' ? 'tw' : kind === 'ore' ? x.itemId < 758 ? 'rough' : x.itemId > 6000 ? 'advanced' : 'refined' : kind === 'box' ? [616, 12246].includes(x.itemId) ? 'album' : 'random' : kind === 'use' ? x.type === 'Healing' ? 'heal' : 'buff' : kind === 'weapon' ? ({ '1hspear':'spear', '2hspear':'spear', '1haxe':'axe', '2haxe':'axe', '2hstaff':'staff', revolver:'gun', rifle:'gun', gatling:'gun', shotgun:'gun', grenade:'gun' }[String(x.weaponType || '').toLowerCase()] || String(x.weaponType || '').toLowerCase()) :
      loc.includes('Left_Hand') ? 'shield' : loc.includes('Garment') ? 'garment' : loc.includes('Shoes') ? 'shoes' :
      loc.includes('Armor') ? 'armor' : loc.includes('Right_Hand') ? 'weapon' : loc.some((s) => s.includes('Head')) ? 'head' : 'accessory';
    return [String(x.itemId), { id: x.itemId, zh: x.translationStatus === 'verified-zh-hant' ? x.canonicalZhHant || x.zhHantName : `道具 #${x.itemId}`, kind, sub,
      slots: x.slots ?? null, stack: x.stackable === true, weight: x.weight ?? null,
      icon: resolveItemIcon(x.itemId), // Legacy DBManager.js:2895-2900: numeric ID selects the client resource.
      ...(x.tileArt ? {art: x.tileArt} : {}),
       effect: kind === 'card' ? x.description || '效果資料缺漏' : null }];
  }));
}
export function createAuctionService({ sql, pool, character, wake, push, executor: suppliedExecutor, catalog = () => {
  const { indexes } = getRoAssetPublicSnapshot(); return auctionCatalog([...indexes.equipment, ...indexes.items]);
} }) {
  const store = createAuctionWebStore(pool, { textCleanupQueue: true, playerTextMail: false, wake });
  const executor = suppliedExecutor ?? createWebOwnCommandExecutor({ pool, push, handlers: createAuctionWebHandlers() });
  const admit = createWebOwnCommandAdmission({ sql, push });
  const rows = async (query) => decodeAuctionRows(await sql(query));
  const validate = (account) => {
    if (!Number.isSafeInteger(account?.accountId) || !Number.isSafeInteger(account?.characterId) || account.accountId < 1 || account.characterId < 1) error('login_required', 401);
  };
  return { ...store,
    kick: charId => executor.kick(charId), submit: (charId, commandId) => executor.submit(charId, commandId), recover: () => executor.recover(), idle: () => executor.idle(),
    async watch(account, body) {
      if (!body || Array.isArray(body) || Object.keys(body).some(key => !['commandId', 'kind', 'id', 'enabled'].includes(key)) ||
          !['market', 'orders'].includes(body.kind) || !Number.isSafeInteger(body.id) || body.id <= 0 || typeof body.enabled !== 'boolean') webOwnRefuse('WATCH_INVALID');
      return admit(account, body.enabled ? 'web_watch_add' : 'web_watch_remove', { kind: body.kind, id: body.id, enabled: body.enabled }, body.commandId);
    },
    async mailMeta(account, body) {
      if (!body || Array.isArray(body) || Object.keys(body).some(key => !['commandId', 'id', 'action', 'value'].includes(key)) ||
          !Number.isSafeInteger(body.id) || body.id <= 0 || !['read', 'star', 'delete'].includes(body.action) ||
          (body.action !== 'delete' && typeof body.value !== 'boolean')) webOwnRefuse('MAIL_META_INVALID');
      return admit(account, `web_mail_${body.action}`, { id: body.id, action: body.action,
        ...(body.action === 'delete' ? {} : { value: body.value }) }, body.commandId);
    },
    async summary(account) { validate(account); return (await rows(auctionReadQuery(account, 'mailSummary')))[0]; },
    async snapshot(account, filter = {}) {
      validate(account);
      const cid = account.characterId, aid = account.accountId;
      const offset = Number(filter.offset ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) error('AUCTION_PAGE_INVALID', 422);
      if (filter.sections !== undefined) {
        if (!Array.isArray(filter.sections) || filter.sections.length !== 3 || !['mail', 'attachments', 'mailSummary'].every(section => filter.sections.includes(section))) error('AUCTION_SECTION_INVALID', 422);
        // O5(b): an open mailbox hint reads only its bounded mail page, not the market or character.
        const [mail, mailSummary] = await Promise.all(['mail', 'mailSummary'].map(section => rows(auctionReadQuery(account, section, {limit: MAX_AUCTION_READ_ROWS, offset: section === 'mail' ? offset : 0}))));
        const mailIds = mail.map(m => String(m.id));
        const attachments = mailIds.length ? await rows(auctionReadQuery(account, 'attachments', {limit: MAX_AUCTION_READ_ROWS, mailIds})) : [];
        return {accountId: aid, charId: cid, mail, attachments, mailSummary, items: catalog(), fetchedAt: Date.now()};
      }
      const items = catalog();
      const f = filter.market || {}, o = filter.orders || {};
      if (![f, o].every((v) => v && typeof v === 'object' && !Array.isArray(v)) ||
          (f.cards !== undefined && !Array.isArray(f.cards))) error('AUCTION_FILTER_INVALID', 422);
      const ids = Object.keys(items).map(Number);
      const gear = ['weapon', 'armor'].includes(f.kind);
      const marketIds = ids.filter((id) => { const it = items[id]; return (!f.kind || f.kind === 'all' || it.kind === f.kind) &&
        (!f.sub || f.sub === 'all' || it.sub === f.sub) && (!f.q || it.zh.includes(String(f.q).slice(0, 100))) &&
        (!gear || f.slots == null || f.slots === 'any' || it.slots === Number(f.slots)); });
      const orderIds = ids.filter((id) => { const it = items[id], category = it.kind === 'card' ? 'CARD' : it.kind === 'ore' ? 'REFINE_ORE' : it.kind === 'box' ? 'RANDOM_BOX' : ['weapon', 'armor'].includes(it.kind) ? 'CLEAN_EQUIPMENT' : null;
        return (!o.cat || o.cat === 'all' || category === o.cat) && (!o.q || it.zh.includes(String(o.q).slice(0, 100))); });
      const snapshot = await character(account);
      const orderSelection = o.mine ? orderIds.filter((id) => snapshot.inventory.some((v) => v.itemId === id && v.itemIdentity && !v.itemIdentity.equip && !v.itemIdentity.bound &&
        (!['weapon', 'armor'].includes(items[id].kind) || (!v.itemIdentity.refine && !v.itemIdentity.cards?.some(Boolean))))) : orderIds;
      const sections = ['market', 'orders', 'myListings', 'myOrders', 'mail', 'mailSummary'];
      const values = await Promise.all(sections.map((section) => rows(auctionReadQuery(account, section, {
        limit: MAX_AUCTION_READ_ROWS, offset: ['market', 'orders', 'mail', 'attachments'].includes(section) ? offset : 0,
        ...(section === 'market' ? { itemIds: marketIds, refineMin: gear ? Number(f.refineMin || 0) : 0, noCard: gear && !!f.noCard,
          cardIds: gear ? (f.cards || []).map(Number) : [], freeSlot: gear && !!f.freeSlot, slotCounts: Object.fromEntries(ids.map((id) => [id, items[id].slots])), sortBy: f.sort } : {}),
        ...(section === 'orders' ? { itemIds: orderSelection, sortBy: o.sort } : {}),
      }))));
      const data = Object.fromEntries(sections.map((s, i) => [s, values[i]]));
      const mailIds = data.mail.map((m) => String(m.id));
      // Page attachments with their mails. Native currently creates one per
      // mail; the independent total still guards the all-claim button.
      data.attachments = mailIds.length ? await rows(auctionReadQuery(account, 'attachments', { limit: MAX_AUCTION_READ_ROWS, mailIds })) : [];
      const cardQueries = [0,1,2,3].map((i) => `SELECT l.listing_id,l.nameid,COALESCE(JSON_EXTRACT(l.item_json,'$.cards[${i}]'),0) AS card_id FROM g8l_auction_listing l WHERE l.state='ACTIVE' AND l.expires_at>UNIX_TIMESTAMP()`);
      data.marketCards = await rows(`SELECT HEX(JSON_OBJECT('itemId',nameid,'cardId',card_id,'count',COUNT(DISTINCT listing_id))) FROM (${cardQueries.join(' UNION ALL ')}) cards WHERE card_id>0 GROUP BY nameid,card_id`);
      const watches = await rows(`SELECT HEX(JSON_OBJECT('kind',w.kind,'id',CAST(w.target_id AS CHAR))) FROM web_auction_watch w JOIN \`char\` c ON c.char_id=w.char_id WHERE c.account_id=${aid} AND c.char_id=${cid} ORDER BY w.target_id DESC`);
      // Fetch watched closed rows independently of the currently visible page.
      const watchListings = [], watchOrders = [];
      for (const kind of ['market', 'orders']) {
        const targets = watches.filter((w) => w.kind === kind).map((w) => String(w.id));
        if (targets.length > MAX_AUCTION_WATCH_TARGETS) error('WATCH_READ_INVALID');
        if (!targets.length) continue;
        const query = auctionReadQuery(account, kind === 'market' ? 'myListings' : 'myOrders', { limit: MAX_AUCTION_READ_ROWS, watchIds: targets });
        const watched = await rows(query);
        watched.forEach((row) => { if (!row.own) delete row.depositRemaining; });
        (kind === 'market' ? watchListings : watchOrders).push(...watched);
      }
      return { ...snapshot, ...data, items, watches, watchListings, watchOrders, offset, fetchedAt: Date.now(),
        capabilities: { textMail: false, hubEntry: true } };
    },
  };
}

// Existing PA read models only. Revision sandwich detects updates across SELECTs.
// Age uses live_status only: Native coalesces identical live_character writes for up to 30 s, so its
// updated_at is not a freshness signal. The revision and inventoryGeneration equality checks below bind it.
// G8L-211 PK-N5 1b: `snapshot` ({body, ageMs} from service-snapshots current(), pushed when the window opened) replaces the live
// half of this read (status, character revision, inventory identity); the saved half (name, owner, guild) is one SELECT.
// PK-N5 2a: live_status is written at state transitions only; `confirmed` (service-snapshots mirrorConfirms) says the push mirror
// holds the row's values now, which makes it current whatever its updated_at.
export async function readAuctionCharacter(sql, account, maxAgeMs = 15000, snapshot = null, confirmed = () => false) {
  const cid = account?.characterId, aid = account?.accountId;
  if (![cid, aid].every((v) => Number.isSafeInteger(v) && v > 0)) error('login_required', 401);
  const query = `SELECT HEX(JSON_OBJECT('charId',s.char_id,'accountId',s.account_id,'name',c.name,
    'revision',CAST(s.revision AS CHAR),'liveRevision',CAST(l.revision AS CHAR),'characterRevision',CAST(r.revision AS CHAR),
    'inventoryGeneration',CAST(r.inventory_generation AS CHAR),'zeny',l.zeny,'map',l.map,'resident',l.resident,
    'owner',s.control_owner,'slots',l.inventory_slots,'maxSlots',l.inventory_max_slots,'weight',l.weight,'maxWeight',l.max_weight,
    'guildLeader',EXISTS(SELECT 1 FROM guild g WHERE g.guild_id=c.guild_id AND g.char_id=c.char_id),
    'ageMs',TIMESTAMPDIFF(MICROSECOND,l.updated_at,CURRENT_TIMESTAMP(3))/1000))
    FROM persistent_agent_state s JOIN \`char\` c ON c.char_id=s.char_id AND c.account_id=s.account_id
    JOIN persistent_agent_live_status l ON l.char_id=s.char_id AND l.account_id=s.account_id
    JOIN persistent_agent_live_character r ON r.char_id=s.char_id AND r.account_id=s.account_id
    WHERE s.char_id=${cid} AND s.account_id=${aid}`;
  let before, inventory, after;
  if (snapshot) {
    const [saved] = decodeAuctionRows(await sql(`SELECT HEX(JSON_OBJECT('name',c.name,'revision',CAST(s.revision AS CHAR),'owner',s.control_owner,
    'guildLeader',EXISTS(SELECT 1 FROM guild g WHERE g.guild_id=c.guild_id AND g.char_id=c.char_id)))
    FROM persistent_agent_state s JOIN \`char\` c ON c.char_id=s.char_id AND c.account_id=s.account_id
    WHERE s.char_id=${cid} AND s.account_id=${aid}`));
    if (saved && snapshot.body?.charId === cid && snapshot.body.accountId === aid)
      ({ after, inventory } = snapshotAuctionCharacter(snapshot.body, snapshot.ageMs, saved));
    before = after; inventory ??= [];
  } else {
  [before] = decodeAuctionRows(await sql(query));
  inventory = decodeAuctionRows(await sql(`SELECT HEX(JSON_OBJECT('inventoryIndex',i.inventory_index,
    'inventoryGeneration',CAST(i.inventory_generation AS CHAR),'itemId',i.item_id,'amount',i.amount,'identityJson',i.identity_json))
    FROM persistent_agent_live_inventory i JOIN \`char\` c ON c.char_id=i.char_id AND c.account_id=i.account_id
    WHERE i.char_id=${cid} AND i.account_id=${aid} ORDER BY i.inventory_index`));
  [after] = decodeAuctionRows(await sql(query));
  if (after && confirmed({ revision: Number(after.liveRevision), zeny: after.zeny, map: after.map, weight: after.weight })) after.ageMs = 0;
  }
  if (!after) return { charId: cid, accountId: aid, consistent: false, inventory: [], reason: 'AUCTION_CHARACTER_NOT_RESIDENT' };
  const safe = (v) => v !== null && v !== undefined && Number.isSafeInteger(Number(v)) && Number(v) >= 0;
  let identityValid = true;
  for (const row of inventory) {
    try { row.itemIdentity = JSON.parse(row.identityJson); } catch { row.itemIdentity = null; }
    delete row.identityJson;
    identityValid &&= row.inventoryGeneration === after.inventoryGeneration && safe(row.inventoryGeneration) &&
      row.itemIdentity?.itemId === row.itemId && typeof row.itemIdentity?.uniqueId === 'string';
    row.inventoryGeneration = safe(row.inventoryGeneration) ? Number(row.inventoryGeneration) : null;
  }
  const consistent = !!before && ['revision','liveRevision','characterRevision','inventoryGeneration','zeny','slots','maxSlots','weight','maxWeight'].every((k) => safe(after[k]) && before[k] === after[k]) &&
    after.revision === after.liveRevision && after.revision === after.characterRevision && after.owner === 'SERVER_AGENT' &&
    after.resident === 1 && after.ageMs >= 0 && after.ageMs <= maxAgeMs && identityValid && inventory.length === after.slots;
  return { ...after, revision: safe(after.revision) ? Number(after.revision) : null,
    inventoryGeneration: safe(after.inventoryGeneration) ? Number(after.inventoryGeneration) : null,
    consistent, inventory, reason: consistent ? null : 'AUCTION_READ_MODEL_STALE' };
}
