// G8L-289 時裝圖鑑在頁面上的那一份資料：伺服器推來的（開頁快照＋f.cw 的變動）是底，玩家剛按、還沒有結果的蓋在上面。
// 按下去畫面立刻變；CONFIRMED 把結果寫進底，REJECTED 只拿掉那一筆，畫面回到底，並說原因。期限到不回滾、不重送（連線鐵律 8）。
// 沒有輪詢，也沒有自己的計時器。畫面在 wardrobe-ui.mjs，這裡不碰 DOM。
import {parseWardrobe, parsePages, parseOrder, orderItems, parseSet, parseCells, pageOf, bitOf, itemsOfPage, ORDER_MARK, WARDROBE_CABINETS, WARDROBE_KIND, WARDROBE_SLOTS} from './wardrobe-contract.mjs';
import {followCommand, commandOutcome, commandResults} from './command-wait.mjs';
import {isNotDelivered, COMMAND_OUTCOME_TEXT} from './command-outcome.mjs';
import {requestCommandJson, commandAdmissionRefused, commandPath} from './command-post.mjs';
import {stateFetch} from './state-write.mjs';

const EMPTY = Object.freeze(Array(WARDROBE_SLOTS).fill(0));
const NOT_SENT = 'COMMAND_NOT_DELIVERED';
const same = (a, b) => a.length === b.length && a.every((value, at) => value === b[at]);
const countBits = bits => { let n = 0; for (let rest = bits; rest !== 0n; rest &= rest - 1n) n += 1; return n; };
const whole = value => Number.isSafeInteger(value) && value >= 0;

const post = (charId, body, options) => requestCommandJson(stateFetch, commandPath(charId),
  {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), charId, ...options});

// 穿上（或脫下）以後會變的格。Native 同一套規則：新的占到哪一格，那一格上的舊裝整件脫掉，跨幾格就空幾格。
export function wearCells(worn, slot, itemId, slotsOf) {
  const next = [...worn], own = itemId ? slotsOf(itemId) : [], cells = own.includes(slot) ? own : [slot];
  for (const cell of cells) { const old = next[cell - 1]; if (old) next.forEach((id, at) => { if (id === old) next[at] = 0; }); }
  if (itemId) for (const cell of cells) next[cell - 1] = itemId;
  return next;
}

// slotsOf(itemId)：這件穿在哪幾格（道具資料）；onChange()：畫面要重畫；results：指令結果的匯流排（StateDelta.commands）。
export function createWardrobeModel({charId, slotsOf = () => [], onChange = () => {}, results = commandResults, send = post, newId = () => globalThis.crypto.randomUUID(), timeoutMs = 12_000} = {}) {
  let base = null;    // 底：{worn, blocked, src, dirty, show, count, starCount}，第一筆 cw（all）或開頁快照之前是 null＝伺服器還沒說
  let shelf = null;   // 開頁快照才有的：{pages: Map(頁 → 位元), order: 取得先後的那串字, cabinets: Map(方案 → 16 格), stars: Set, starMax}
  let missed = false; // 件數對不上＝漏了一筆，要重新開頁
  const life = new AbortController();
  let version = 0;
  const intents = []; // 還沒有結果的，照按下的順序
  const changed = () => { version += 1; onChange(); };

  // ---- 伺服器推來的 ----
  const owned = pages => { let n = 0; for (const bits of pages.values()) n += countBits(bits); return n; };
  function check() { if (shelf && base) missed = base.count !== owned(shelf.pages) || base.starCount !== shelf.stars.size; }
  function page(data) {
    if (data?.serviceKind !== WARDROBE_KIND || Number(data.cid ?? charId) !== charId) return false;
    const wardrobe = data.lost === true ? null : parseWardrobe(data.window?.wardrobe);
    if (!wardrobe) { missed = true; changed(); return false; }
    shelf = {pages: new Map(wardrobe.owned), order: wardrobe.order, cabinets: new Map(wardrobe.cabinets), stars: new Set(wardrobe.stars), starMax: wardrobe.starMax};
    base = {off: base?.off ?? [], worn: wardrobe.worn, blocked: wardrobe.blocked, src: wardrobe.src, dirty: wardrobe.dirty, show: wardrobe.show, count: owned(shelf.pages), starCount: shelf.stars.size};
    missed = false; changed(); return true;
  }
  // f.cw：只有變的小項，一格一格寫進底。看不懂的那一項不寫，當成漏了。
  function field(cw) {
    if (!cw || typeof cw !== 'object') return;
    if (cw.all === true) base = {off: [], worn: [...EMPTY], blocked: [], src: 0, dirty: false, show: true, count: base?.count ?? 0, starCount: base?.starCount ?? 0};
    else if (!base) return; // 還沒有底：接著來的 all 會帶全部
    let broken = false;
    const take = (name, parse, write) => { if (cw[name] === undefined) return; const value = parse(cw[name]); if (value === null) broken = true; else write(value); };
    const number = value => (whole(value) ? value : null), flag = value => (typeof value === 'boolean' ? value : null);
    take('w', parseCells, cells => { base.worn = patch(base.worn, cells); });
    take('blocked', value => (Array.isArray(value) && value.every(whole) ? value : null), value => { base.blocked = [...value]; });
    take('off', value => (Array.isArray(value) && value.every(whole) ? value : null), value => { base.off = [...value]; }); // 轉換時脫下、玩家還沒看過提醒的
    take('src', number, value => { base.src = value; });
    take('dirty', flag, value => { base.dirty = value; });
    take('show', flag, value => { base.show = value; });
    if (shelf) {
      take('u', parsePages, rows => { for (const [page, bits] of rows) shelf.pages.set(page, bits); });
      if (cw.o !== undefined) { // [從哪裡起, 後面是什麼]。接不上就照舊的排，不為了順序請玩家重開。
        const [at, rest] = Array.isArray(cw.o) ? cw.o : [], text = whole(at) && at % ORDER_MARK === 0 && at <= shelf.order.length ? parseOrder(rest) : null;
        if (text === null) console.warn('Wardrobe order update unreadable', at, shelf.order.length); else shelf.order = shelf.order.slice(0, at) + text;
      }
      take('st', value => (Array.isArray(value) && value.every(row => Array.isArray(row) && whole(row[0])) ? value : null), rows => { for (const [id, on] of rows) shelf.stars[on ? 'add' : 'delete'](id); });
      take('c', value => (Array.isArray(value) && value.every(row => Array.isArray(row) && parseSet(row[1])) ? value : null), rows => { for (const [n, set] of rows) shelf.cabinets.set(n, [...set]); });
    }
    take('n', number, value => { base.count = value; });
    take('sn', number, value => { base.starCount = value; });
    // 只有帶了件數的那一筆才比：分批送的時候，件數在最後一批。
    if (cw.n !== undefined || cw.sn !== undefined) check();
    if (broken) missed = true;
    changed();
  }
  const patch = (worn, cells) => { const next = [...worn]; for (const [slot, id] of cells) next[slot - 1] = id; return next; };

  // ---- 底＋還沒有結果的 ----
  // 同一個方案的樣子才算沒有變更；沒有來源方案時，身上有東西就是還沒存。
  const unsaved = (worn, src, cabinets) => (src > 0 && cabinets.has(src) ? !same(worn, cabinets.get(src)) : worn.some(id => id !== 0));
  function lay(state, {action, body}) {
    if (action === 'wardrobe_wear') { state.worn = wearCells(state.worn, body.slot, body.itemId, slotsOf); state.dirty = unsaved(state.worn, state.src, state.cabinets); }
    else if (action === 'wardrobe_save') { state.cabinets.set(body.cabinet, [...state.worn]); state.src = body.cabinet; state.dirty = false; }
    else if (action === 'wardrobe_apply') {
      const set = state.cabinets.get(body.cabinet); if (!set) return;
      state.worn = set.map((id, at) => (body.costumeOnly && at >= 4 ? state.worn[at] : id)); state.src = body.cabinet; state.dirty = unsaved(state.worn, state.src, state.cabinets);
    } else if (action === 'wardrobe_star') state.stars[body.star ? 'add' : 'delete'](body.itemId);
    else if (action === 'costume_display') state.show = body.show;
    else if (action === 'costume_register') state.added.add(body.itemId);
    else if (action === 'wardrobe_off_seen') state.off = [];
  }
  let drawn = null;
  function view() {
    if (drawn?.version === version) return drawn;
    const state = {version, ready: base !== null, open: shelf !== null, missed, off: [...(base?.off ?? [])], worn: [...(base?.worn ?? EMPTY)], blocked: base?.blocked ?? [], src: base?.src ?? 0, dirty: base?.dirty ?? false, show: base?.show ?? true,
      cabinets: new Map(shelf?.cabinets), stars: new Set(shelf?.stars), starMax: shelf?.starMax ?? 0, added: new Set(), checking: intents.some(intent => intent.late)};
    for (const intent of intents) lay(state, intent);
    const pages = shelf?.pages;
    state.has = id => state.added.has(id) || Boolean((pages?.get(pageOf(id)) ?? 0n) & bitOf(id));
    state.items = () => [...new Set([...[...(pages ?? [])].flatMap(([page, bits]) => itemsOfPage(page, bits)), ...state.added])].sort((a, b) => a - b);
    // 舊到新。剛登錄、先後還沒推來的是最新的。
    let sequence = null;
    state.order = () => { if (!sequence) { const listed = [...new Set(shelf ? orderItems(shelf.order) : [])].filter(state.has), known = new Set(listed); sequence = [...listed, ...state.items().filter(id => !known.has(id))]; } return sequence; };
    state.orderLength = shelf?.order.length ?? 0;
    state.count = (base?.count ?? 0) + [...state.added].filter(id => !((pages?.get(pageOf(id)) ?? 0n) & bitOf(id))).length;
    state.waiting = new Set(intents.filter(intent => intent.action === 'costume_register').map(intent => intent.body.itemId));
    return (drawn = state);
  }

  // ---- 指令 ----
  // 一條線一次送一個，前一個有結果才送下一個。連點同一格：還沒送出去的舊的不送了，只送最後一次。
  const LANES = {wardrobe_wear: () => 'worn', wardrobe_save: () => 'worn', wardrobe_apply: () => 'worn', wardrobe_star: body => `star:${body.itemId}`, costume_display: () => 'show', costume_register: () => 'register', wardrobe_off_seen: () => 'off'};
  const reach = ({body}) => { const own = body.itemId ? slotsOf(body.itemId) : []; return own.includes(body.slot) ? own : [body.slot]; };
  const replaces = (next, old) => (next.action !== old.action ? false
    : next.action === 'wardrobe_wear' ? reach(old).every(slot => reach(next).includes(slot)) : next.action === 'wardrobe_star' || next.action === 'costume_display');
  function ask(action, body) {
    if (life.signal.aborted) return Promise.resolve({ok: false, reason: null});
    const intent = {action, body, lane: LANES[action](body), sent: false, late: false};
    const done = new Promise(resolve => { intent.done = resolve; });
    // 只往回看到這條線上最近一個別種的指令：存方案前的那一次換裝還是要先送。
    for (let at = intents.length - 1; at >= 0; at -= 1) {
      const old = intents[at]; if (old.lane !== intent.lane) continue;
      if (old.sent || old.action !== action) break;
      if (replaces(intent, old)) { intents.splice(at, 1); old.done({ok: false, replaced: true, reason: null}); }
    }
    intents.push(intent); changed(); pump(intent.lane); return done;
  }
  function pump(lane) {
    const next = intents.find(intent => intent.lane === lane);
    if (next && !next.sent) void run(next);
  }
  function settle(intent, answer, write) {
    const at = intents.indexOf(intent); if (at < 0) return;
    intents.splice(at, 1); write?.(); changed(); intent.done(answer); pump(intent.lane);
  }
  async function run(intent) {
    intent.sent = true;
    const commandId = newId(), {action, body} = intent, own = {action, commandId, charId}, scope = globalThis.CommandTracking.scope(life.signal);
    const end = (answer, write) => { settle(intent, answer, write); scope.abort(); };
    // 先等結果再送：結果可能比受理的回覆早到。
    const following = followCommand({first: {commandId, action, charId, status: 'QUEUED'}, results: results(), commandId, timeoutMs, signal: scope.signal,
      onDeadline: () => { intent.late = true; changed(); },
      decide: row => {
        if (isNotDelivered(row, own)) { end({ok: false, reason: NOT_SENT}); return 'stop'; }
        const outcome = commandOutcome(row);
        if (outcome === 'PENDING' || outcome === 'UNCERTAIN') return 'wait';
        if (outcome === 'CONFIRMED') end({ok: true, receipt: row.receipt ?? null, commandId}, () => apply(action, row.receipt));
        else if (outcome === 'UNKNOWN_CLOSED') end({ok: false, reason: null, text: COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED});
        else end({ok: false, reason: row.reasonCode});
        return 'stop';
      }}).then(({verdict}) => { if (verdict !== 'stop') end({ok: false, reason: null}); }); // 被別台接手、換角色、沒有推送通道：只拿掉蓋上去的
    try {
      const posted = await send(charId, {action, commandId, ...body}, {signal: scope.signal});
      if (posted?.command) results()?.deliver?.({command: posted.command});
    } catch (error) {
      // 明確被拒絕才算失敗；其他的可能已經送到，等推送的結果。
      if (!scope.signal.aborted && commandAdmissionRefused(error)) end({ok: false, reason: error.code || error.message});
    }
    await following;
  }
  // 收據裡是這個指令直接改的那幾格；同樣的值稍後也會從 f.cw 來。
  function apply(action, receipt) {
    if (!receipt || !base) return;
    const cells = action === 'wardrobe_wear' || action === 'wardrobe_apply' ? parseCells(receipt.w) : null;
    if (cells) base.worn = patch(base.worn, cells);
    if (whole(receipt.src) && receipt.src <= WARDROBE_CABINETS) base.src = receipt.src;
    if (typeof receipt.dirty === 'boolean') base.dirty = receipt.dirty;
    if (typeof receipt.show === 'boolean') base.show = receipt.show;
    if (action === 'wardrobe_off_seen') base.off = [];
    if (!shelf) return;
    if (action === 'wardrobe_save' && parseSet(receipt.w)) shelf.cabinets.set(receipt.cabinet, [...receipt.w]);
    if (action === 'wardrobe_star') { shelf.stars[receipt.star ? 'add' : 'delete'](receipt.itemId); base.starCount = shelf.stars.size; }
    if (action === 'costume_register') { const [row] = parsePages([[receipt.page, receipt.bits]]) ?? []; if (row) { shelf.pages.set(...row); base.count = owned(shelf.pages); } }
  }

  return {
    charId, field, page, view,
    wear: (slot, itemId) => ask('wardrobe_wear', {slot, itemId}),
    save: cabinet => ask('wardrobe_save', {cabinet}),
    apply: (cabinet, {costumeOnly = false, discard = false} = {}) => ask('wardrobe_apply', {cabinet, costumeOnly, discard}),
    star: (itemId, star) => ask('wardrobe_star', {itemId, star}),
    display: show => ask('costume_display', {show}),
    register: ({itemId, inventoryIndex}, {dropEnchant = false} = {}) => ask('costume_register', {itemId, inventoryIndex, ...(dropEnchant ? {dropEnchant: true} : {})}),
    offSeen: () => ask('wardrobe_off_seen', {}),
    pending: () => intents.length,
    // 換角色、離開：不再等，也不再畫。已經送出去的伺服器照樣做完。
    close() { life.abort(); for (const intent of intents.splice(0)) intent.done({ok: false, reason: null}); },
  };
}
