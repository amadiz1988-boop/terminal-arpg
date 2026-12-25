// 隨身倉庫、隨身商店（使用者 12/24）的控制器：畫面和世界樹同一套（kafra-surface.mjs、merchant-frozen-ui.mjs），角色照樣掛機。
// 內容由伺服器推「有新內容」的小通知（native:service），頁面讀一次；背包每打一隻怪都在變，所以清單以頁面收到的即時背包為準，每一格由 Native 再核對。
// 沒有輪詢。關掉視窗就忘掉，不存、不重送。
import {MerchantController} from './merchant-ui.mjs';
import {validItemIdentity} from './kafra-contract.mjs';
import {followCommand, commandOutcome, commandResults} from './command-wait.mjs';
import {isNotDelivered} from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused} from './command-post.mjs';
import {ReasonText} from './reason-text.generated.mjs';

export const say = code => ReasonText.display(code, 'portable') || ReasonText.GENERIC;
const UNREAD = '內容讀取失敗，請再試一次', NOT_SENT = '沒有送達，請再試一次';
// The slot named is no longer what was picked: the window is opened once more, nothing is sent again.
const MOVED = new Set(['INVENTORY_IDENTITY_MISMATCH', 'STORAGE_IDENTITY_MISMATCH', 'STALE_INVENTORY_SLOT', 'INVENTORY_ITEM_MISMATCH', 'INVENTORY_QUANTITY_INVALID', 'STALE_INVENTORY_GENERATION', 'SELL_ITEM_NOT_FOUND']);

async function requestJson(path, {post = false, ...options} = {}) {
  const {response, data, acceptanceUnknown} = await (post ? requestCommandResponseJson : readResponseJson)(stateFetch, path, {credentials: 'same-origin', ...options});
  if (!response.ok) throw Object.assign(Error(data?.error || UNREAD), {status: response.status, code: data?.code ?? data?.error, data, acceptanceUnknown});
  return data;
}

// One window: portable_open, then one portable_transact at a time. `view` is the controller the screen reads (busy, pending, staleSnapshot, stoppedAt);
// load() reads and shows the content of now, show(state, detail) draws.
export class PortableFlow {
  constructor(view, {kind, charId, load, show, request = requestJson, results = commandResults(), newId = () => crypto.randomUUID(), noticeMs = 8000}) {
    Object.assign(this, {view, kind, charId, load, show, request, results, newId, noticeMs, notices: 0, lost: false, wake: null});
    this.life = new AbortController();
  }
  get closed() { return this.life.signal.aborted; }
  close() { this.life.abort(); this.wake?.(false); }

  // A notice: the content changed (lost: it did not reach the server). Outside a trade it is read at once.
  notice(detail) {
    if (this.closed || detail?.serviceKind !== this.kind || Number(detail.cid ?? this.charId) !== this.charId) return;
    this.notices += 1; this.lost = detail.lost === true; this.tooLarge = detail.tooLarge === true; this.wake?.(!this.lost);
    if (!this.view.busy && !this.lost) void this.read().then(() => { if (!this.closed && !this.view.busy) this.show(this.view.state, this.view.detail); });
  }
  arrived(since) {
    if (this.notices > since) return Promise.resolve(!this.lost);
    return new Promise(done => {
      const timer = setTimeout(() => this.wake?.(false), this.noticeMs);
      this.wake = value => { clearTimeout(timer); this.wake = null; done(value); };
    });
  }
  // A notice during the read makes it old: once more, three times at most.
  async read() {
    for (let tries = 0; tries < 3; tries += 1) {
      const at = this.notices;
      try { if (!await this.load()) return false; } catch { return false; }
      if (this.closed || at === this.notices) break;
    }
    return !this.closed;
  }

  // Resolves with the final row, {late: true} (open only), {refused: code} or null (closed). `late` hears that the answer is taking long; the wait goes on.
  command(action, fields, late = null) {
    const commandId = this.newId(), intent = {action, commandId, charId: this.charId, ...fields};
    this.commandId = commandId;
    return new Promise(done => {
      const stop = globalThis.CommandTracking.scope(this.life.signal), end = value => { done(value); stop.abort(); };
      void followCommand({first: {commandId, action, charId: this.charId, status: 'QUEUED'}, results: this.results, commandId, timeoutMs: 12_000, signal: stop.signal,
        onDeadline: () => (late ? late() : end({late: true})),
        decide: row => {
          if (isNotDelivered(row, intent)) { end({refused: NOT_SENT}); return 'stop'; }
          const outcome = commandOutcome(row);
          if (outcome === 'PENDING' && row.status === 'ACCEPTED' && row.reasonCode) this.show('WAITING_CONFIRMATION', say(row.reasonCode)); // 倉庫開啟中
          if (outcome === 'PENDING' || outcome === 'UNCERTAIN') return 'wait';
          end(row); return 'stop';
        }}).then(({verdict}) => done(verdict === 'timeout' ? {late: true} : null));
      this.request(`/api/ro/agents/${this.charId}/ownership/commands`, {post: true, method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(intent), signal: stop.signal})
        .then(posted => { if (!stop.signal.aborted && posted?.command) this.results?.deliver?.({command: posted.command}); },
          error => { if (!stop.signal.aborted && commandAdmissionRefused(error)) end({refused: error.code || error.message}); }); // anything else: it may have arrived, the pushed row decides
    });
  }

  // '' = the content on screen is of now, else why it is not. refused(reason): Native took nothing in hand, what was on screen still is.
  async renew(fields = this.view.place?.() ?? {}, refused = say) {
    const since = this.notices, row = await this.command('portable_open', {serviceKind: this.kind, ...fields});
    if (!row || this.closed) return '';
    if (row.late) return say('PORTABLE_BUSY');
    if (row.refused || commandOutcome(row) !== 'CONFIRMED') return refused(row.refused || row.reasonCode);
    return this.content(since);
  }
  async content(since) { return await this.arrived(since) && await this.read() ? '' : this.tooLarge ? say('SNAPSHOT_TOO_LARGE') : UNREAD; }
  stale(reason) { this.view.staleSnapshot = reason ? {reason} : null; }

  async open() {
    const {view} = this; if (view.busy || this.closed) return;
    view.busy = true; view.pending = null; this.show('IDLE');
    const problem = await this.renew(); if (this.closed) return;
    this.stale(problem); view.busy = false; this.show(problem ? 'REJECTED' : 'READY', problem || null);
  }

  async trade(fields) {
    const {view} = this; if (view.busy || view.pending || view.staleSnapshot || this.closed) return false;
    const since = this.notices;
    view.stoppedAt = null; view.busy = true; view.pending = {operation: fields.operation}; this.show('SUBMITTING');
    const row = await this.command('portable_transact', {...fields, view: view.window?.view}, () => { view.busy = false; this.show('CHECKING'); });
    if (!row || this.closed) return true;
    if (row.late) { view.busy = false; this.show('UNCERTAIN'); return true; }
    view.busy = true;
    const outcome = row.refused ? 'REJECTED' : commandOutcome(row), reason = row.refused || row.reasonCode;
    if (outcome === 'CONFIRMED') {
      // Shown as done only with the content after it: the storage is being saved until then and takes nothing.
      this.stale(await this.content(since)); if (this.closed) return true;
      view.stoppedAt = row.receipt?.stoppedAt ?? null;
      this.settle('CONFIRMED', {...row.receipt, commandId: row.commandId}); return true;
    }
    if (outcome === 'UNKNOWN_CLOSED' || MOVED.has(reason)) this.stale(await this.renew());
    if (outcome === 'REJECTED') view.stoppedAt = {...row.receipt?.stoppedAt, reason}; // the code: a batch goes on without an item the server does not take
    if (!this.closed) this.settle(outcome === 'REJECTED' ? 'REJECTED' : 'CLOSED', say(reason));
    return true;
  }
  settle(state, detail) { this.view.pending = null; this.view.busy = false; this.show(state, detail); }
  // 檢查交易結果: asks for the same command once; its row goes the way of a pushed one.
  async check() {
    if (!this.view.pending) return;
    try { const {command} = await this.request(`/api/ro/agents/${this.charId}/ownership/commands/${this.commandId}`, {signal: this.life.signal}); if (command) this.results?.deliver?.({command}); } catch { /* the pushed row still comes */ }
  }
}

// The bag of now over the window's: a slot keeps the window's identity when it still holds the same item. A stackable needs none; a piece of equipment picked up since
// has none yet and is left out (`missing`), 更新 opens the window again.
const stacks = row => row.amount > 1 || globalThis.roAssetResolver?.resolveItemAsset?.(row)?.stackable === true;
export function liveBag(window, state) {
  const generation = state?.inventoryGeneration, known = new Map(window.inventory.map(row => [row.inventoryIndex, row]));
  const live = Number(state?.character?.charId) === window.charId && Array.isArray(state.inventory) && generation >= window.inventoryGeneration &&
    state.automationNative?.revision >= window.revision && state.inventory.every(row => row.inventoryGeneration === generation);
  let missing = 0;
  const inventory = (live ? state.inventory : window.inventory).flatMap(row => {
    const own = known.get(row.inventoryIndex), identity = own?.itemId === row.itemId ? own.itemIdentity : null;
    if (stacks(row)) return [{...row, itemIdentity: {equip: Number(row.equipMask) || 0, equipSwitch: identity?.equipSwitch ?? 0, favorite: Number(row.fv ?? identity?.favorite) || 0,
      bound: Number(row.b ?? identity?.bound) || 0, expireTime: identity?.expireTime ?? 0, cards: row.cardIds ?? []}}];
    if (!identity) { missing += 1; return []; }
    return [{...row, itemIdentity: {...identity, equip: Number(row.equipMask) || 0}}];
  });
  return {inventory, missing, inventoryGeneration: live ? generation : window.inventoryGeneration, ...(live && Number.isSafeInteger(state.character.zeny) ? {zeny: state.character.zeny} : {})};
}
// own: the player saw this very piece; the server adds its identity from the same content (`view`), so 100 pieces fit one request.
const inputOf = (row, quantity, slot) => ({[slot]: row[slot], itemId: row.itemId, quantity, ...(validItemIdentity(row.itemIdentity) ? {own: 1} : {})});
const picksOf = (row, quantity) => (Array.isArray(row) ? row : [{row, quantity}]);

export class PortableStorage {
  constructor({charId, update = () => {}, live = () => null, request = requestJson, ...options}) {
    Object.assign(this, {update, live, snapshot: null, window: null, page: 0, state: 'IDLE', detail: null, busy: false, pending: null, staleSnapshot: null, stoppedAt: null, missing: 0});
    this.flow = new PortableFlow(this, {kind: 'KAFRA', charId, request, ...options, show: (state, detail = null) => { this.state = state; this.detail = detail; this.update(state, this.snapshot, detail); },
      load: async () => {
        const held = this.turning ? this.window : null, window = await request(`/api/portable?kind=KAFRA&page=${this.page}${held ? `&bag=${held.inventoryGeneration}` : ''}`, {signal: this.flow.life.signal});
        if (!window?.consistent || window.charId !== charId) return false;
        // A page turned over the same bag comes without it.
        this.window = window.inventory ? window : {...window, inventory: held.inventory}; this.page = window.storId; this.applyInventory(); return true;
      }});
  }
  // One storage on screen, the main one first; the next one comes when it is chosen (user, 12/25), without the bag.
  place() { return this.window?.paged ? {storId: this.page} : {}; }
  async selectPage(storId) {
    if (this.busy || this.pending || this.staleSnapshot || this.flow.closed || storId === this.page || !this.window?.pages.some(page => page.storId === storId)) return false;
    const before = this.page; let kept = false;
    this.page = storId; this.busy = this.turning = true; this.flow.show('IDLE');
    const problem = this.window.paged ? await this.flow.renew({storId, bag: false}, code => { kept = true; return say(code); }) : await this.flow.read() ? '' : UNREAD;
    this.turning = false; if (this.flow.closed) return false;
    if (problem) this.page = before;
    if (!kept) this.flow.stale(problem);
    this.busy = false; this.flow.show(problem ? 'REJECTED' : 'READY', problem || null); return !problem;
  }
  applyInventory(state = this.live()) {
    if (!this.window) return;
    const {missing, inventory, inventoryGeneration} = liveBag(this.window, state);
    this.missing = missing; this.snapshot = {...this.window, inventory, inventoryGeneration};
  }
  open() { return this.flow.open(); }
  check() { return this.flow.check(); }
  submit(row, operation, quantity = 1) {
    const picks = picksOf(row, quantity), slot = operation === 'DEPOSIT' ? 'inventoryIndex' : 'storageIndex';
    const storId = operation === 'DEPOSIT' ? 0 : this.snapshot.storId;
    return this.flow.trade({operation, storId, inputs: picks.map(pick => inputOf(pick.row, pick.quantity, slot))});
  }
  close() { this.flow.close(); }
}

// The merchant's controller with its categories and cache; the content comes from the portable window and a trade goes through the flow.
export class PortableShop extends MerchantController {
  constructor({charId, update, live = () => null, request = requestJson, ...options}) {
    super({update, storage: null, request: (path, init) => request(path.replace('/api/merchant?', '/api/portable?kind=MERCHANT&'), init).catch(error => { throw Error(say(error.code || error.message)); })});
    Object.assign(this, {live, window: null, staleSnapshot: null, stoppedAt: null, missing: 0});
    this.flow = new PortableFlow(this, {kind: 'MERCHANT', charId, request, ...options, show: (state, detail = null) => this.emit(state, this.snapshot, detail),
      load: async () => {
        const window = await this.request('/api/merchant?view=state', {signal: this.flow.life.signal});
        if (!window?.consistent || !window.available || window.charId !== charId) return false;
        this.applyState(window); await this.selectCategory(this.category); return true;
      }});
  }
  applyState(window) { this.window = window; super.applyState(window); this.applyInventory(); return this.snapshot; }
  // The price is the item's: a stack that came since has the price of the others. An item the window never saw has none yet (missing).
  applyInventory(state = this.live()) {
    if (!this.window?.consistent || !this.snapshot) return false;
    const {inventory, inventoryGeneration, missing, zeny = this.window.zeny} = liveBag(this.window, state), seen = new Set(this.window.inventory.map(row => row.itemId));
    this.missing = missing + inventory.filter(row => !seen.has(row.itemId)).length;
    this.snapshot = {...this.snapshot, inventory, inventoryGeneration, zeny, shops: this.snapshot.shops.map((shop, at) => {
      const quotes = this.window.shops[at].sell, price = new Map(quotes.map(row => [row.itemId, row])), own = new Map(quotes.map(row => [`${row.inventoryIndex}:${row.itemId}`, row]));
      return {...shop, sell: inventory.flatMap(row => {
        const quote = own.get(`${row.inventoryIndex}:${row.itemId}`) ?? price.get(row.itemId);
        return quote && !row.itemIdentity.equip && !row.itemIdentity.equipSwitch ? [{...quote, inventoryIndex: row.inventoryIndex, amount: row.amount, inventoryGeneration, locked: row.itemIdentity.favorite > 0,
          plain: !row.itemIdentity.bound && !Number(row.itemIdentity.expireTime), itemIdentity: row.itemIdentity}] : [];
      })};
    })};
    return true;
  }
  open() { return this.flow.open(); }
  refresh() { return this.flow.open(); }
  submit(shop, row, operation, quantity = 1) {
    if (this.stateLoading || this.categoryLoading || operation === 'BUY' && this.categoryError) return Promise.resolve(false);
    const many = Array.isArray(row) && row.length > 1, one = Array.isArray(row) ? row[0] : {row, quantity};
    return this.flow.trade(operation === 'BUY' ? {operation, ...(many ? {inputs: row.map(pick => ({itemId: pick.row.itemId, quantity: pick.quantity}))} : {itemId: one.row.itemId, quantity: one.quantity})}
      : {operation, inputs: picksOf(row, quantity).map(pick => inputOf(pick.row, pick.quantity, 'inventoryIndex'))});
  }
  close() { this.flow.close(); this.detach(); }
}
