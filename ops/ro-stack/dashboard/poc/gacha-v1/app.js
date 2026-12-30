// 世界樹轉蛋：遊戲頁裡的服務面板（gacha-shell.mjs 掛上）。關掉就整份收掉，再開重新掛。
// Presentation only. LIVE mode never decides balances, draws or exchanges: until the Native gacha admission is available
// every transaction control stays disabled (fail-closed). PREVIEW mode (preview.mjs, served only by preview-server.mjs on
// 127.0.0.1) uses local demo data in localStorage.
import { createGachaClient, createGachaHub, createPushWait, createWalletView, gachaRowsReached, GACHA_POLICY, previewGachaCost, previewGachaWeek, gachaRedeemChoices, gachaRedeemPayload, gachaRedeemRate, gachaMachineIndex, CARDS, gachaBatchRows, runGachaBatch, openRedeemQuick, confirmPreciousRedeem } from './gacha-client.mjs?v=g289-duplicate';
import { readJson } from '../../http-read.mjs';
import { itemNameOf } from '../../item-name.mjs';
import { commandAdmissionRefused } from '../../command-post.mjs';
import { createServiceShell, mountScope, connectPagePush } from '../../service-shell.mjs';
import { commandResults, waitPastDeadline, waitJoinPastDeadline } from '../../command-wait.mjs';
import { commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT } from '../../command-outcome.mjs';
// Card synthesis reel sound (EFF32 per crossing, EFF33 on landing) and its BBOnline light effect, shared as is.
import { BBCardEffects, primeCardSynthesisSound } from '../../card-synthesis-effects.mjs?v=g171-v2';

// The page: a shell in root, and this panel's program inside it. dispose() stops the push, the timers, the reveal and the film.
export function mountGacha(root, {query = '', live = true, connectServicePush = connectPagePush, onClose = () => {}, arrival = null} = {}) {
  let page;
  const shell = createServiceShell({title: '轉蛋', tabs: [{id: 'gacha', label: '轉蛋'}, {id: 'exchange', label: '卡片兌換'}],
    onTab: id => page.showPage(id), onClose, canFold: () => !page.busy()});
  shell.root.dataset.service = 'gacha';
  shell.board.id = 'win'; shell.aside.id = 'wallet'; shell.aside.title = '轉蛋貨幣'; shell.aside.setAttribute('aria-live', 'polite'); shell.body.id = 'page';
  const stage = document.createElement('div'); stage.id = 'stageHost'; stage.className = 'stage-host'; shell.root.append(stage);
  root.append(shell.root);
  const scope = mountScope(shell.root);
  page = gachaPage({...scope, addEventListener: scope.window.addEventListener, shell, query, LIVE: live, connectServicePush, onClose, arrival});
  return {dispose() { page.dispose(); scope.dispose(); shell.dispose(); }};
}
// document, window and addEventListener are this mount's own (service-shell.mjs mountScope): nothing here outlives dispose().
function gachaPage({document, window, addEventListener, shell, query, LIVE, connectServicePush, onClose, arrival = null}) {
const client = LIVE ? createGachaClient({redeemRate: itemId => gachaRedeemRate(cardCatalog, itemId)}) : null;
const SRC = LIVE ? {gods: '/api/gacha/assets/gods/', exchange: '/api/gacha/assets/exchange/'} : {gods: '/gods/', exchange: '/exchange/'};
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls = '', text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const params = new URLSearchParams(query);
const KEY = 'ghost-island.gacha-v1.preview';
const TIER_RGB = {A: '255 92 92', B: '255 176 64', C: '120 200 255', D: '196 140 255', E: '225 225 225', X: '255 200 90'};
const COIN = SRC.gods + 'item-icons/gacha-currency-72.webp', COIN_CARD = SRC.gods + 'item-icons/gacha-currency-288.webp'; // drawn at 16 to 24 px; at 96 px on the reveal card (3 pixels to one on a phone)
const PREVIEW_STORAGE = new Set(['Drops_Card', 'Condor_Card', 'Thief_Bug_Card', 'Angeling_Card', 'Mandragora_Card']);
function loadState() {
  const fresh = {coins: 120, refineWeek: 0, refineWeekStart: previewGachaWeek(), cards: Object.fromEntries(CARDS.map((c) => [c.key, c.own]))};
  if (params.get('reset') === '1') { localStorage.removeItem(KEY); return fresh; }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {...fresh, ...saved, ...(saved.refineWeekStart === fresh.refineWeekStart ? {} : {refineWeek: 0, refineWeekStart: fresh.refineWeekStart})};
  } catch { return fresh; }
}
const state = loadState();
if (LIVE) { state.coins = 0; state.cards = {}; }
// LIVE notices follow server availability, separately for draw, redeem and the selected machine.
let transactionMessage = '';
const closedReason = (operation, machineId) => {
  if (!LIVE) return '';
  if (gachaHub.recovery() === 'error') return '轉蛋狀態讀取失敗，請按「重新讀取轉蛋狀態」';
  if (operation === 'redeem' && catalogReadFailed) return '卡片資料讀取失敗，請按「重新讀取轉蛋狀態」';
  if (transactionMessage) return transactionMessage;
  if (reading()) return '讀取中';
  // W2 fix3 (r2 §1): the gate is this page's pushed map; an entry read off the World Tree waits for its one re-read.
  if (gachaHub.onHub() === false) return '請先前往世界樹';
  const label = operation === 'redeem' ? '卡片兌換' : '抽取';
  const unavailable = reason => label + '暫時無法使用' + (reason ? '（' + globalThis.StateDelta.automationReasonText(reason) + '）' : '');
  if (liveEntry.available === false) return unavailable(liveEntry.reason);
  const admitted = liveEntry.native?.admission?.['service_gacha_' + operation];
  if (liveEntry.available !== true || typeof admitted !== 'boolean') return label + '狀態待同步';
  const quote = operation === 'draw' ? liveEntry.native?.machines?.[machineId] : null;
  // G8L-171: when draw is refused, the selected Native quote carries the real reason (entry.reason is null).
  const quoteReason = () => quote?.reason ? [quote.reason, quote.prices?.['1']] : quote?.tenReason ? [quote.tenReason, quote.prices?.['10']] : null;
  const quoteNotice = ([code, price]) => code === 'GACHA_INSUFFICIENT_CURRENCY'
    ? '轉蛋代幣不足' + (Number.isSafeInteger(price) ? '（需要 ' + price + '）' : '') : unavailable(code);
  if (!admitted) { const q = quoteReason(); return q ? quoteNotice(q) : unavailable(liveEntry.reason); }
  if (operation === 'draw') {
    if (typeof quote?.available !== 'boolean') return '抽取狀態待同步';
    if (!quote.available) { const q = quoteReason(); return q ? quoteNotice(q) : unavailable(null); }
  }
  return '';
};
let arriving = false; // opened on arrival, the page is ahead of Native's first window: until that is here it says 讀取中, no failure (使用者 12/29)
const windowMissing = () => liveEntry?.onHub === true && liveEntry.reason === 'GACHA_NATIVE_CONTRACT_PENDING';
const reading = () => LIVE && gachaHub.recovery() !== 'error' &&
  (!liveEntry || (gachaHub.onHub() !== false && (liveEntry.onHub !== true || (windowMissing() && (arriving || gachaHub.recovery() === 'reading')))));
const missingText = () => reading() ? '—' : '待同步'; // the hint says 讀取中, once a page
const canTransact = (operation) => LIVE && liveEntry?.available === true && gachaHub.onHub() === true && !gachaHub.recovery() && !client.pending && liveEntry.native?.admission?.['service_gacha_' + operation] === true;
const canRetryPending = () => LIVE && !!client.pending && !client.pending.uncertain && !client.pending.expired && client.pending.charId === liveEntry?.charId;
const save = () => localStorage.setItem(KEY, JSON.stringify(state));
let liveEntry = null, servicePush = null, pools, gods, exchange, page = params.get('page') === 'exchange' ? 'exchange' : 'gacha', machineIndex = 0, busy = false, showNotice = false;
let redeemSnapshot = null, cardCatalog = null, selectedRedeem = null, redeemAmount = 1;
const gachaHub = createGachaHub({read: ({fresh} = {}) => refreshEntry(captureLiveScope(), {fresh}).then(ready => { if (ready && pools) renderPages(); }), changed: () => { if (pools && !liveScope.signal.aborted) renderPages(); }});
let revealOpen = false;
const sel = {};

// ---------- the god of the machine, above the board ----------
let film = null, timeline = null;
function playFilm(next, base, plate) {
  if (film === next) return;
  film = next; shell.setPlate(plate);
  shell.setFilm({src: base + next.video, poster: base + next.poster, focus: next.idleFocus,
    shock: {at: timeline?.shockAt, until: timeline?.returnAt, focus: next.shockFaceFocus || next.shockFocus || next.idleFocus}});
  const seek = Number(params.get('seek'));
  if (seek > 0) shell.video.addEventListener('loadedmetadata', () => { shell.video.currentTime = seek; }, {once: true});
}

// ---------- demo draws ----------
const machineKeys = () => Object.keys(pools.machines).filter((k) => k !== 'refine'); // the material machine is off sale (user 2026-12-24); Native refuses it
const weighted = (list, w) => { let r = Math.random() * list.reduce((s, x) => s + w(x), 0); for (const x of list) { r -= w(x); if (r <= 0) return x; } return list[list.length - 1]; };
const itemImage = id => id === 'gacha-currency' ? Object.assign(el('img'), {src: COIN_CARD, alt: ''}) : window.roAssetResolver.createItemIconImage(id);
function refineCost(n) { return previewGachaCost('refine', 1, n); }
function drawOnce(key) {
  const m = pools.machines[key];
  if (key === 'refine') { const p = weighted(m.prizes, (x) => x.pct); return {id: p.id, name: p.n, qty: p.qty, tier: p.tier}; }
  const tier = weighted(Object.keys(m.tiers), (t) => m.tiers[t]);
  if ('ABC'.includes(tier)) { const p = weighted(pools.shared.filter((x) => x.tier === tier), (x) => x.w); return {id: p.id, name: p.n, qty: 1, tier, effect: p.e}; }
  const list = m[tier].length ? m[tier] : m.E, p = list[Math.floor(Math.random() * list.length)];
  return {id: p.id, name: p.n, qty: 1, tier: m[tier].length ? tier : 'E'};
}
function costFor(key, count) {
  if (state.refineWeekStart !== previewGachaWeek()) { state.refineWeek = 0; state.refineWeekStart = previewGachaWeek(); }
  return previewGachaCost(key, count, state.refineWeek);
}
function decoys(key, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const tease = Math.random() < 0.3, m = pools.machines[key];
    if (key === 'refine') { const p = m.prizes[Math.floor(Math.random() * m.prizes.length)]; out.push({id: p.id, qty: p.qty, tier: p.tier}); continue; }
    if (tease) { const p = pools.shared[Math.floor(Math.random() * pools.shared.length)]; out.push({id: p.id, qty: 1, tier: p.tier}); continue; }
    const list = Math.random() < 0.25 && m.D.length ? m.D : m.E, t = list === m.D ? 'D' : 'E', p = list[Math.floor(Math.random() * list.length)];
    out.push({id: p.id, qty: 1, tier: t});
  }
  return out;
}

// ---------- reveal: reel timing and endings reused from G8L-106 card-synthesis-reveal.mjs ----------
const jitter = (v, a) => v + (Math.random() * 2 - 1) * a;
const MIN_SPIN_MS = 2000, REEL_MS = 15000, MAX_LANES = 8, TEASE_FROM = 0.46, ENDING_WAIT_MS = 4000, RESULT_PAUSE_MS = 300; // RESULT_PAUSE_MS: after the landing rays end, was 900 (load-opt 5: card synthesis waits 1000, here nothing else is pending)
const RUN = [[0, 14], [0.12, 10], [0.28, 6.5], [0.46, 3]];
const ENDINGS = [
  () => [[0.62, jitter(1.2, 0.15)], [0.77, jitter(0.2, 0.05)], [0.88, jitter(-0.55, 0.12)], [0.95, -0.18], [1, 0]],
  () => [[0.62, jitter(0.9, 0.1)], [0.76, jitter(-1.15, 0.1)], [0.87, -0.85], [0.95, -0.22], [1, 0]],
  () => [[0.62, jitter(1.1, 0.1)], [0.74, 0.5], [0.84, 0.5], [0.92, jitter(-0.5, 0.1)], [0.97, -0.15], [1, 0]],
  () => [[0.62, jitter(0.8, 0.1)], [0.74, -0.5], [0.84, -0.5], [0.93, -0.2], [1, 0]],
  () => [[0.62, jitter(1.4, 0.15)], [0.77, 0.6], [0.89, 0.22], [0.96, 0.04], [1, 0]],
];
let reveal = null; // the draw on screen now
const landingProfile = () => [...RUN, ...ENDINGS[Math.floor(Math.random() * ENDINGS.length)]()];
function itemNode(it, target = false) {
  const n = el('div', 'gr-item' + (target ? ' gr-target' : '')); n.style.setProperty('--t', TIER_RGB[it.tier] || TIER_RGB.E);
  n.append(itemImage(it.id));
  if (it.tier && 'ABCD'.includes(it.tier)) n.append(el('span', 'tier', it.tier + '賞'));
  if (it.qty > 1 || (it.currency || it.registered) && !target) n.append(el('span', it.registered ? 'q converted registered' : it.currency ? 'q converted' : 'q', it.registered ? '進圖鑑' : it.currency ? '幣×' + it.currency : '×' + it.qty));
  return n;
}
class GachaReveal {
  constructor({title, machine, results, onClose, blankCloses = true}) {
    reveal = this; Object.assign(this, {machine, results, onClose, blankCloses, state: 'LANDING', landed: 0, animations: [], timers: []});
    const lanes = Math.min(results.length, MAX_LANES);
    this.stage = el('div', 'gr-stage'); this.stage.tabIndex = -1;
    this.panel = el('div', 'gr-panel'); this.flash = el('div', 'gr-flash');
    this.box = el('div', 'gr-lanes' + (lanes > 4 ? ' grid' : ''));
    this.status = el('p', 'gr-status', '點擊畫面可跳過'); this.status.setAttribute('aria-live', 'polite');
    this.panel.append(el('div', 'gr-title', title), this.box, this.status); this.stage.append(this.panel, this.flash);
    // The result covers the board, so it carries its own X, in the place of the board's.
    shell.cover(this.stage);
    this.stage.addEventListener('click', (e) => { if (!e.target.closest('button')) this.skip(); });
    this.stage.addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key === ' ') { e.preventDefault(); this.skip(); } });
    $('#stageHost').append(this.stage); this.stage.focus({preventScroll: true});
    this.lanes = Array.from({length: lanes}, (_, i) => this.lane(i));
    this.startedAt = Date.now(); this.endings = [];
    // Effects follow the reel; missing effect assets or WebGL leave the draw itself unchanged.
    this.effects = new BBCardEffects(this.stage, () => {});
    this.effects.ready.then(() => {
      if (this.state !== 'LANDING') { this.effects.dispose(); return; }
      this.effects.start(this.lanes.map((l) => l.frame));
      this.lanes.forEach((l, i) => { if (l.lane.classList.contains('gr-landed')) this.endings.push(this.effects.land(i, l.target)); });
    }, () => {});
  }
  lane(i) {
    const lane = el('div', 'gr-lane'), strip = el('div', 'gr-strip'), marker = el('div', 'gr-marker');
    const before = decoys(this.machine, 30), after = decoys(this.machine, 10), res = this.results[i];
    strip.append(...before.map((x) => itemNode(x)), itemNode(res, true), ...after.map((x) => itemNode(x)));
    lane.append(strip, marker); this.box.append(lane);
    const target = strip.children[before.length];
    // Marker geometry in the shape BBCardEffects reads (same as card-synthesis-reveal.mjs lane frames).
    const frame = {readCardMotion: () => {
      const r = marker.getBoundingClientRect(), c = strip.firstChild.getBoundingClientRect();
      return {offset: r.left + r.width / 2 - strip.getBoundingClientRect().left - c.width / 2, step: c.width + 8, clearance: Math.max(0, (r.width - c.width) / 2)};
    }, getBoundingClientRect: () => {
      const r = marker.getBoundingClientRect(), c = strip.firstChild.getBoundingClientRect();
      return {left: r.left + (r.width - c.width) / 2, top: r.top + (r.height - c.height) / 2, width: c.width, height: c.height};
    }};
    requestAnimationFrame(() => {
      const w = target.getBoundingClientRect().width || 76, step = w + 8, laneW = lane.getBoundingClientRect().width || 320;
      const end = laneW / 2 - (before.length * step + w / 2), duration = Math.max(1000, REEL_MS - (lanes(this) - 1 - i) * 100);
      const anim = strip.animate(landingProfile().map(([offset, left]) => ({offset, transform: 'translateX(' + (end + left * step) + 'px)', easing: offset < 0.46 ? 'linear' : 'ease-in-out'})), {duration, fill: 'forwards'});
      this.animations.push(anim); anim.finished.then(() => this.hit(i), () => {});
      this.timers.push(setTimeout(() => { if (!lane.classList.contains('gr-landed')) lane.classList.add('gr-teasing'); }, duration * TEASE_FROM));
    });
    return {lane, target, frame};
  }
  hit(i) {
    const {lane, target} = this.lanes[i];
    if (this.state !== 'LANDING' || lane.classList.contains('gr-landed')) return;
    lane.classList.remove('gr-teasing'); lane.classList.add('gr-landed');
    this.endings.push(this.effects.land(i, target));
    if (++this.landed === this.lanes.length) {
      this.state = 'SETTLED'; this.status.textContent = '';
      // Let the landing rays and EFF33 finish (as card synthesis does); a blocked sound never holds the result.
      const endings = Promise.race([Promise.all(this.endings), new Promise((r) => this.timers.push(setTimeout(r, ENDING_WAIT_MS)))]);
      endings.then(() => { if (this.state === 'SETTLED') this.timers.push(setTimeout(() => this.show(0), RESULT_PAUSE_MS)); });
    }
  }
  skip() {
    if (this.state === 'LANDING' && Date.now() - this.startedAt > MIN_SPIN_MS) for (const a of this.animations) a.finish();
    else if (this.state === 'SHOW' && this.index < this.results.length - 1) this.show(this.index + 1);
    else if (this.state === 'SHOW' && this.blankCloses) this.close();
  }
  show(index) {
    if (this.state === 'CLOSED') return;
    this.effects.dispose(); this.state = 'SHOW'; this.index = index; this.showBox?.remove();
    const res = this.results[index], total = this.results.length, last = index === total - 1;
    this.panel.classList.add('gr-panel-out');
    const box = el('div', 'gr-show'), rgb = TIER_RGB[res.tier] || TIER_RGB.E; box.style.setProperty('--t', rgb); this.flash.style.setProperty('--t', rgb);
    const stage = el('div', 'gr-show-stage');
    for (let k = 0; k < (('AB'.includes(res.tier)) ? 26 : 14); k++) {
      const jet = el('span', 'gr-jet'), a = (k / 7) * Math.PI + Math.random() * 0.5, d = 110 + Math.random() * 90;
      jet.style.setProperty('--x', (Math.cos(a) * d).toFixed(0) + 'px'); jet.style.setProperty('--y', (Math.sin(a) * d * 0.8).toFixed(0) + 'px');
      jet.style.setProperty('--s', (0.8 + Math.random() * 0.8).toFixed(2)); jet.style.animationDelay = (Math.random() * 400).toFixed(0) + 'ms'; stage.append(jet);
    }
    const card = el('div', 'gr-show-card'); card.append(itemImage(res.id));
    stage.append(el('div', 'gr-show-halo'), card);
    if ('ABCD'.includes(res.tier)) stage.append(el('span', 'gr-show-tier', res.tier + '賞'));
    box.append(stage, el('div', 'gr-show-name', res.name + (res.qty > 1 ? ' ×' + res.qty : '')));
    if (res.registered || res.currency || res.effect) box.append(el('div', res.registered ? 'gr-show-converted registered' : res.currency ? 'gr-show-converted' : 'gr-show-effect', res.registered ? '已進圖鑑，不佔背包' : res.currency ? '重複，已換成代幣 ×' + res.currency : res.effect.replace(/（評分 \d+.*?）/, '')));
    const foot = el('div', 'gr-show-foot', (total > 1 ? (index + 1) + ' / ' + total + '・' : '') + (last ? '點擊空白處關閉' : '點擊畫面看下一張')); box.append(foot);
    if (last) {
      if (total > 1) { const sum = el('div', 'gr-summary'); for (const r of this.results) sum.append(itemNode(r)); box.append(sum); }
      const ok = el('button', 'gr-show-ok', '確定'); ok.type = 'button'; ok.onclick = () => this.close(); box.append(ok); setTimeout(() => ok.focus({preventScroll: true}), 0);
    } else if (total > 2) { const jump = el('button', 'gr-show-skip', '略過剩下 ' + (total - index - 1) + ' 個'); jump.type = 'button'; jump.onclick = () => this.show(total - 1); box.append(jump); }
    this.flash.classList.remove('gr-flash-on'); void this.flash.offsetWidth; this.flash.classList.add('gr-flash-on');
    this.showBox = box; this.stage.append(box);
  }
  close() { this.state = 'CLOSED'; this.effects.dispose(); for (const t of this.timers) clearTimeout(t); for (const a of this.animations) a.cancel(); this.stage.remove(); reveal = null; this.onClose?.(); }
}
const lanes = (r) => r.lanes?.length || 1;

// ---------- pages ----------
const pushWait = createPushWait({results: commandResults, wait: waitJoinPastDeadline, connected: () => !!servicePush});
// arrival: that trip's command (gacha-shell.mjs). The wait has the page's usual deadline for pushed content; after it the reason itself is shown.
const arrivalWait = createPushWait({results: commandResults, wait: waitJoinPastDeadline, connected: () => !!servicePush});
const awaitWindow = () => arrival && !arriving && arrivalWait.first(() => liveEntry.onHub === true && !windowMissing(), {commandId: arrival, charId: liveEntry.charId},
  on => { arriving = on; if (!on && !liveScope.signal.aborted && windowMissing()) renderPages(); });
const walletView = createWalletView({live: LIVE, entry: () => liveEntry, coins: () => state.coins, coin: COIN, current: () => !liveScope.signal.aborted, missing: missingText, documentImpl: document});
const wallet = () => walletView.render();
let liveScope = new AbortController();
const captureLiveScope = () => ({signal: liveScope.signal, accountId: liveEntry?.accountId, charId: liveEntry?.charId, view: page});
const currentLiveScope = scope => !scope.signal.aborted && scope.view === page &&
  (!scope.accountId || scope.accountId === liveEntry?.accountId) && (!scope.charId || scope.charId === liveEntry?.charId);
function abortLiveScope(renew = false) { liveScope.abort(); client?.expirePending?.(); if (renew) liveScope = new AbortController(); busy = false; }
addEventListener('pagehide', () => abortLiveScope());
// BFCache restores the view, not an old intent. The push owns reconnect; this listener performs no read.
addEventListener('pageshow', event => {
  if (!event.persisted || !liveScope.signal.aborted) return;
  liveScope = new AbortController();
  if (!pools || !gods || !exchange || (LIVE && (!liveEntry || !cardCatalog || (page === 'exchange' && liveEntry.onHub && !redeemSnapshot)))) unavailablePage();
  else renderPages();
});
let entryRead = null, readbackFailed = false, readbackEarly = false, rowNotices = 0, redeemed = null, catalogReadFailed = false; // redeemed: the last exchange settled
// The page never goes back to an older Native snapshot: a read or push below the revision in hand is a late answer.
const olderEntry = next => next?.charId === liveEntry?.charId && Number.isSafeInteger(next?.native?.revision) &&
  Number.isSafeInteger(liveEntry?.native?.revision) && next.native.revision < liveEntry.native.revision;
async function refreshEntry(scope = captureLiveScope(), {fresh = false} = {}) {
  if (!currentLiveScope(scope)) return false;
  // A Native hint postdates the read in flight (its answer may predate the snapshot): wait for it, then read once more.
  if (entryRead?.signal === scope.signal) return fresh ? entryRead.promise.catch(() => false).then(() => refreshEntry(scope)) : entryRead.promise;
  const read = {signal: scope.signal}; entryRead = read;
  let readingReadback = false;
  read.promise = Promise.resolve().then(async () => {
    if (!currentLiveScope(scope)) return false;
    const next = await readJson(fetch, '/api/gacha', {signal: scope.signal});
    if (!currentLiveScope(scope)) return false;
    if (scope.charId && next.charId !== scope.charId) {
      abortLiveScope(); servicePush?.stop(); servicePush = null; $('#win').inert = true; return false;
    }
    readbackFailed = false;
    if (!olderEntry(next)) liveEntry = next;
    gachaHub.adopt(liveEntry);
    if (!servicePush) servicePush = connectServicePush({characterId: liveEntry.charId, accountId: liveEntry.accountId,
      onPosition: ({map}) => gachaHub.pushed(map),
      onState: pushed => walletView.apply(pushed),
      onTaken: () => abortLiveScope(true), // another device took the character: the draw in flight no longer reveals here; 繼續 goes on with a new scope
      onService: data => {
        if (data.serviceKind !== 'GACHA') return;
        // G8L-211 W-C-19~22 (gacha-push.mjs): the server sends the entry after every change and after a reconnect. `lost: true` = none is
        // coming: one read. Native's bare notice reads nothing (the content comes by itself); it also says the rows are written, so an
        // exchange readback that came too early is read once more.
        if (data.lost === true) { contentLosses += 1; gachaHub.hinted(data.reason); pushWait.wake(); return; }
        if (data.snapshot == null) { rowNotices += 1; if (readbackEarly) pushedReadback(); return; }
        if (data.snapshot.charId !== liveEntry?.charId || olderEntry(data.snapshot)) return;
        const shown = sameEntry(data.snapshot, liveEntry), heldStorage = redeemSnapshot, wasFailed = readbackFailed;
        liveEntry = data.snapshot;
        pushWait.wake();
        if (data.readback?.consistent && data.readback.accountId === liveEntry.accountId && data.readback.charId === liveEntry.charId) {
          redeemSnapshot = data.readback; readbackFailed = false;
        } else if (data.readback != null) {
          redeemSnapshot = null; readbackFailed = true;
        } else if (!readbackCurrent()) redeemSnapshot = null; // a failed storage read stays failed (manual button)
        gachaHub.adopt(liveEntry);
        if (readbackFailed) gachaHub.readFailed();
        if (!redeemSnapshot && !readbackFailed && readbackNeeded()) pushedReadback(); // drawn once the storage is here
        else if (pools && !(shown && heldStorage === redeemSnapshot && wasFailed === readbackFailed)) renderPages();
      }});
    redeemSnapshot = null; readbackEarly = false;
    if (readbackNeeded()) { readingReadback = true; return await readReadback(scope); }
    return true;
  }).catch(error => {
    if (currentLiveScope(scope)) { readbackFailed = readingReadback; gachaHub.readFailed(); }
    throw error;
  }).finally(() => { if (entryRead === read) entryRead = null; });
  return read.promise;
}
const sameEntry = (a, b) => { const bare = e => JSON.stringify({...e, native: e?.native && {...e.native, observedAtUnix: 0}}); return bare(a) === bare(b); };
// The exchange also needs the storage, which Native's GACHA content does not carry (docs/g211/gacha-push-flow.md): /api/kafra, once
// per change and only on the exchange tab or for an exchange in flight. /api/gacha is not read with it.
const readbackNeeded = () => liveEntry?.onHub === true && (page === 'exchange' || client.pending?.operation === 'redeem');
const readbackCurrent = () => redeemSnapshot?.consistent === true && Number.isSafeInteger(liveEntry?.native?.revision) &&
  redeemSnapshot.revision === liveEntry.native.revision && redeemSnapshot.inventoryGeneration === liveEntry.native.inventoryGeneration;
async function readReadback(scope, notices = rowNotices) {
  const snapshot = await readJson(fetch, '/api/kafra', {signal: scope.signal});
  if (!currentLiveScope(scope)) return false;
  // Not consistent, or older than the entry in hand or the last exchange = the rows are not written yet: Native's notice after the write reads it once more (at once if it came during this read). A timeout stays manual.
  readbackEarly = snapshot?.charId === liveEntry.charId && (snapshot.consistent === false || snapshot.revision < liveEntry.native?.revision ||
    snapshot.inventoryGeneration < liveEntry.native?.inventoryGeneration || !gachaRowsReached(snapshot, redeemed));
  if (readbackEarly && notices !== rowNotices) return readReadback(scope);
  if (!snapshot?.consistent || snapshot.accountId !== liveEntry.accountId || snapshot.charId !== liveEntry.charId) throw new Error('READ_UNAVAILABLE');
  redeemSnapshot = snapshot; readbackFailed = false; pushWait.wake();
  return true;
}
let readbackRead = null;
function refreshReadback(scope = captureLiveScope()) {
  if (!currentLiveScope(scope)) return Promise.resolve(false);
  if (readbackCurrent() && gachaRowsReached(redeemSnapshot, redeemed)) return Promise.resolve(true);
  if (entryRead?.signal === scope.signal) return entryRead.promise; // it reads the storage too
  if (readbackRead?.signal === scope.signal) return readbackRead.promise;
  const read = {signal: scope.signal}; readbackRead = read; readbackEarly = false;
  read.promise = readReadback(scope).then(ready => { if (ready) gachaHub.adopt(liveEntry); return ready; }, error => {
    if (currentLiveScope(scope)) { readbackFailed = true; gachaHub.readFailed(); }
    throw error;
  }).finally(() => { if (readbackRead === read) readbackRead = null; });
  return read.promise;
}
function pushedReadback() { refreshReadback().then(ready => { if (ready && pools) renderPages(); }, () => {}); }
// After CONFIRMED: until the pushed entry of that revision and inventoryGeneration (a draw keeps the revision) is here, or the server says none is coming, or the time is up (then one read).
let contentLosses = 0;
async function pushedEntry(command, scope, written = null) { // `written`: an exchange's rows are awaited instead
  const losses = contentLosses;
  if (written || !entryRead) await pushWait.until(written ?? (() => liveEntry?.native?.revision >= command.resultingRevision && liveEntry.native.inventoryGeneration >= (command.receipt?.inventoryGenerationAfter ?? 0) || contentLosses !== losses), command, scope.signal);
}
async function settleLive(command, {scope = captureLiveScope(), late = false} = {}) {
  if (!currentLiveScope(scope)) return '';
  // A late terminal row closes only from its validated Native receipt; an expired intent cannot read back or reveal.
  const draw = command?.receipt?.operation === 'GACHA_DRAW';
  // Load-opt 5: a draw is first checked against the snapshot the Native push already holds (same check, same source); else the pushed entry of the command is awaited, and the entry is read once only if it does not come or does not match.
  const confirmed = !late && draw && commandOutcome(command) === 'CONFIRMED';
  const settleHeld = () => confirmed && Number.isSafeInteger(liveEntry?.native?.revision) && Number.isSafeInteger(command.resultingRevision) && liveEntry.native.revision >= command.resultingRevision && client.settle(command, liveEntry.accountId, liveEntry.native, {terminalOnly: false});
  let settledEarly = settleHeld();
  if (confirmed && !settledEarly) {
    await pushedEntry(command, scope);
    if (!currentLiveScope(scope)) return '';
    settledEarly = settleHeld();
    if (!settledEarly && !await refreshEntry(scope)) return '';
  }
  if (!settledEarly && client.closeUnknown(command)) { wallet(); return COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED; }
  // A CONFIRMED exchange closes from its own validated receipt; the rows in hand may still be those from before it (gachaRowsReached: why R143 got stuck).
  // The receipt check needs the card catalog (payout per card); without one, the exact check against the rows is what is left.
  const receiptOnly = late || !draw && !!cardCatalog && commandOutcome(command) === 'CONFIRMED';
  if (!settledEarly && !client.settle(command, liveEntry.accountId, draw ? liveEntry.native : redeemSnapshot, {terminalOnly: receiptOnly})) return WAITING_TEXT;
  if (command.status !== 'CONFIRMED') return command.action === 'abandon' ? '剛才沒有送出，請再按一次' : '伺服器拒絕交易：' + globalThis.StateDelta.automationReasonText(command.reasonCode || command.receipt?.reason);
  if (!draw) { redeemed = command; return '兌換完成，轉蛋貨幣 +' + command.receipt.currencyDelta; }
  wallet();
  if (late) return '抽卡完成，請以目前背包與餘額為準';
  const r = command.receipt, key = r.request.machineId;
  const results = r.rewards.map(v => {
    const metadata = key === 'refine' ? pools.machines[key]?.prizes.find(p => p.id === v.itemId)
      : [...pools.shared, ...(pools.machines[key]?.D || []), ...(pools.machines[key]?.E || [])].find(p => p.id === v.itemId);
    return { id: v.itemId, qty: v.amount, tier: v.tier, name: metadata?.n || itemNameOf({ itemId: v.itemId }), effect: metadata?.e, currency: v.currency, registered: v.registered === true };
  });
  revealOpen = true;
  new GachaReveal({title: (pools.machines[key]?.label ?? '轉蛋') + (results.length > 1 ? '　×' + results.length : ''), machine: pools.machines[key] ? key : machineKeys()[0], results,
    onClose: () => { revealOpen = false; busy = false; renderPages(); }});
  return '抽卡完成，轉蛋貨幣 -' + r.currencySpent + (results.some(v => v.registered) ? '，' + results.filter(v => v.registered).length + ' 件進圖鑑' : '') + (r.currencyConverted ? '，重複時裝換回 +' + r.currencyConverted : '');
}
const WAITING_TEXT = '還在確認結果，請稍候', READ_FAILED_TEXT = '結果讀取失敗，請按「再確認一次」';
// The next exchange is built from rows that show the one before it: Native refuses older generations. They come with the push; if it stays out, one read.
async function redeemRows(scope) {
  const reached = () => gachaRowsReached(redeemSnapshot, redeemed);
  const read = () => refreshReadback(scope).catch(error => { if (!redeemed || !readbackEarly) throw error; return true; });
  if (await read() && !reached()) { await pushedEntry(redeemed, scope, reached); if (currentLiveScope(scope) && !reached()) await read(); }
  if (currentLiveScope(scope) && !reached()) throw new Error('READ_UNAVAILABLE');
  return currentLiveScope(scope);
}
async function liveTransaction(operation, payload) {
  if (busy || (client.pending ? !canRetryPending() : !canTransact(operation))) return {ok: false, reason: busy ? '處理中' : client.pending ? '有指令待確認' : '目前無法交易'};
  let outcome = {ok: false}, late = false;
  const scope = captureLiveScope();
  if (!currentLiveScope(scope)) return outcome;
  busy = true; transactionMessage = '正在等候伺服器收據'; renderPages();
  const update = row => { if (currentLiveScope(scope) && client.isUncertain(row)) { late = true; busy = false; client.expirePending?.(); transactionMessage = COMMAND_OUTCOME_TEXT.UNCERTAIN; renderPages(); } };
  const post = new AbortController(), observer = new AbortController(), cancelPost = () => {post.abort(); observer.abort();};
  scope.signal.addEventListener('abort', cancelPost, {once: true});
  let following = true, refused = false, acceptanceUnknown = false;
  const onDeadline = () => { late = true; busy = false; client.expirePending?.(); transactionMessage = waitingText(); renderPages(); };
  const waitingText = () => acceptanceUnknown ? '結果未定，繼續等候伺服器推送' : COMMAND_OUTCOME_TEXT.CHECKING;
  try {
    // submit persists the original ID synchronously. Observe it before yielding to
    // HTTP: a pushed result must not wait for POST headers or its JSON body.
    const submitted = client.submit(operation, liveEntry, payload, {signal: post.signal});
    const intent = client.pending;
    if (!intent) { await submitted; return outcome; }
    const pendingResult = waitPastDeadline(commandResults(), intent.body.commandId, {timeoutMs: 15000,
      until: row => isTerminalOutcome(commandOutcome(row)), charId: intent.charId,
      signal: observer.signal, isCurrent: () => currentLiveScope(scope), onUpdate: update, onDeadline});
    void submitted.then(result => {
      if (!following || !currentLiveScope(scope)) return;
      // Both HTTP and push use the same monotone command bus, never two settlers.
      if (result.command?.commandId === intent.body.commandId) commandResults()?.deliver({command: result.command});
    }, error => {
      if (!following || !currentLiveScope(scope)) return;
      if (commandAdmissionRefused(error)) { refused = true; observer.abort(); return; }
      acceptanceUnknown = error.acceptanceUnknown === true; onDeadline();
    });
    const command = await pendingResult;
    following = false; post.abort();
    if (!currentLiveScope(scope)) return outcome;
    if (!command) { transactionMessage = refused ? '交易未受理，可查詢或手動重試原指令' : WAITING_TEXT; return outcome; }
    transactionMessage = await settleLive(command, {scope, late});
    outcome = {ok: currentLiveScope(scope) && command.status === 'CONFIRMED' && !client.pending, late, delta: Number(command.receipt?.currencyDelta) || 0};
  } catch {
    if (currentLiveScope(scope)) transactionMessage = client.pending ? WAITING_TEXT : '交易暫時無法送出';
  } finally {
    following = false; cancelPost(); scope.signal.removeEventListener('abort', cancelPost);
    if (currentLiveScope(scope)) { busy = revealOpen; renderPages(); }
  }
  return outcome;
}
// G8L-171: multi-select exchange. Native takes one slot per command, so picks go out one at a time:
// re-read the snapshot before each, re-match the card by itemId + itemIdentity, stop on the first failure,
// and show a single combined result. Redeem settles without a reveal, so nothing animates between commands.
let redeemBatchRunning = false;
async function redeemBatch(picks, quick = false) { // quick: picks are whole items, sent many slots per command (G8L-289)
  const blocked = redeemBatchRunning ? '兌換進行中' : busy ? '處理中' : client.pending ? '有指令待確認' : !canTransact('redeem') ? '目前無法兌換' : !picks.length ? '尚未選擇卡片' : '';
  if (blocked) { transactionMessage = '未送出兌換：' + blocked + '，已保留選取'; renderPages(); return {done: 0, coins: 0, cards: 0, stopped: 'BUSY', blocked}; }
  redeemSelection = {}; const scope = captureLiveScope(); // cleared only once the batch really starts (N4)
  redeemBatchRunning = true; let done = 0, coins = 0, cards = 0, stopped = '', expired = false;
  try {
    if (quick) ({done, cards, coins, stopped, expired} = await runGachaBatch({picks, slots: liveEntry.native.redeemBatchSlots,
      readRows: async () => await redeemRows(scope) ? {snapshot: redeemSnapshot, rows: gachaBatchRows(redeemSnapshot, cardCatalog, pools)} : null,
      transact: (payload, sent) => { transactionMessage = ''; const run = liveTransaction('redeem', payload); if (busy) { transactionMessage = '正在兌換，已換 ' + sent.cards + '／' + picks.reduce((n, p) => n + p.amount, 0) + ' 張'; renderPages(); } return run.then(r => r.ok ? r : {...r, reason: r.reason || transactionMessage || '兌換失敗'}); }}));
    else for (const p of picks) {
      try {
        if (!await redeemRows(scope)) break;
        // N5: same card (itemId + itemIdentity); prefer the original stack, then any stack holding enough cards.
        const same = gachaRedeemChoices(redeemSnapshot, cardCatalog).filter(c => c.source === p.source && c.row.itemId === p.itemId &&
          JSON.stringify(c.row.itemIdentity) === JSON.stringify(p.itemIdentity) && c.row.amount >= p.amount);
        const slotOf = c => c.source === 'storage' ? c.row.storageIndex : c.row.inventoryIndex;
        const choice = same.find(c => p.slot !== undefined && slotOf(c) === p.slot) || same[0];
        let payload = null;
        try { if (choice) payload = gachaRedeemPayload(redeemSnapshot, choice, p.amount); } catch { payload = null; }
        if (!payload) { stopped = (p.name || '卡片') + ' 數量已變動'; break; }
        transactionMessage = ''; // a stop reason must come from this command, never from an earlier one
        const r = await liveTransaction('redeem', payload); expired ||= r?.late === true; // a slow one is waited for, the rest still goes out
        if (!r?.ok) { stopped = r?.reason || transactionMessage || '兌換失敗'; break; }
        done++; cards += p.amount; coins += r.delta;
      } catch { stopped = '讀取卡片失敗，請稍後手動確認'; break; }
    }
  } finally { redeemBatchRunning = false; }
  if (!currentLiveScope(scope)) return {done, coins, cards, stopped: '已離開交易畫面'};
  transactionMessage = !stopped ? '兌換完成：' + cards + ' 張，轉蛋貨幣 +' + coins
    : quick ? '已換 ' + cards + ' 張（轉蛋貨幣 +' + coins + '），已停止：' + stopped : '已完成 ' + done + '／' + picks.length + ' 筆（轉蛋貨幣 +' + coins + '），已停止：' + stopped;
  if (coins > 0 && !expired) {
    revealOpen = true; busy = true;
    new GachaReveal({title: '卡片兌換', machine: machineKeys()[0], results: [{id: 'gacha-currency', name: '轉蛋貨幣', qty: coins, tier: 'X'}], blankCloses: true,
      onClose: () => { revealOpen = false; busy = false; renderPages(); }}).show(0);
  }
  renderPages();
  return {done, coins, cards, stopped};
}
async function queryPending() {
  if (!currentLiveScope(captureLiveScope()) || busy || !client.pending || client.pending.charId !== liveEntry?.charId) return;
  // A running batch still waits for this command: give it the answer, it settles it and goes on.
  if (redeemBatchRunning) return client.readback(liveEntry.charId, {signal: liveScope.signal}).then(({command}) => { commandResults()?.deliver({command}); }, () => { if (client.pending && !busy) { transactionMessage = READ_FAILED_TEXT; renderPages(); } });
  // Hand off observation to this deliberate one-shot lookup, never settle/reveal twice.
  abortLiveScope(true);
  busy = true; renderPages();
  const scope = captureLiveScope(); let late = client.pending.expired === true || client.pending.uncertain === true;
  try {
    let {command} = await client.readback(liveEntry.charId, {signal: scope.signal});
    if (!currentLiveScope(scope)) return;
    const update = row => { if (currentLiveScope(scope) && client.isUncertain(row)) { late = true; busy = false; client.expirePending?.(); transactionMessage = COMMAND_OUTCOME_TEXT.UNCERTAIN; renderPages(); } };
    update(command);
    if (!isTerminalOutcome(commandOutcome(command))) command = await waitPastDeadline(commandResults(), command.commandId, {
      timeoutMs: 15000, charId: command.charId, until: row => isTerminalOutcome(commandOutcome(row)),
      signal: scope.signal, isCurrent: () => currentLiveScope(scope), onUpdate: update,
      onDeadline: () => { late = true; busy = false; client.expirePending?.(); transactionMessage = COMMAND_OUTCOME_TEXT.CHECKING; renderPages(); }});
    if (currentLiveScope(scope)) transactionMessage = command ? await settleLive(command, {scope, late}) : WAITING_TEXT;
  } catch {
    if (currentLiveScope(scope)) transactionMessage = client.pending ? READ_FAILED_TEXT : '伺服器查無原指令，可重新選擇交易';
  } finally { if (currentLiveScope(scope)) { busy = revealOpen; renderPages(); } }
}
function pendingControls(root) {
  if (LIVE && (gachaHub.recovery() === 'error' || catalogReadFailed)) {
    const read = el('button', '', '重新讀取轉蛋狀態'); read.type = 'button'; read.disabled = busy;
    read.onclick = () => catalogReadFailed ? loadGachaPage() : gachaHub.retryEntry(); root.append(read);
  }
  if (!LIVE || !client.pending || busy) return; // only when the answer did not come by itself
  const query = el('button', '', '再確認一次'); query.type = 'button';
  query.disabled = client.pending.charId !== liveEntry?.charId;
  query.onclick = () => { void queryPending(); };
  const retry = el('button', '', '重試原指令'); retry.type = 'button'; retry.disabled = !canRetryPending();
  retry.onclick = () => {
    const {operation, body} = client.pending;
    const payload = Object.fromEntries(Object.entries(body).filter(([k]) => !['commandId', 'expectedRevision'].includes(k)));
    void liveTransaction(operation, payload);
  };
  root.append(query, retry);
}
function renderPages() {
  if (!pools || !gods || !exchange) { unavailablePage(); return; }
  shell.selectTab(page);
  wallet(); page === 'exchange' ? renderExchange() : renderGacha();
}
// The machine's full name, the same words as the World Tree card (dashboard/service-rotation.mjs gachaDuty): on the title and on each draw key, because a draw has no second step.
const machineName = key => pools.machines[key].label + (key === 'refine' ? '' : '時裝');
function renderGacha() {
  const keys = machineKeys(), key = keys[machineIndex], m = pools.machines[key], god = gods.machines.find(g => g.machine === key) ?? gods.machines[machineIndex];
  playFilm(god, SRC.gods, god.name);
  const root = $('#page'); root.replaceChildren();
  const tabs = el('div', 'svc-chips svc-chips-4');
  keys.forEach((k, i) => { const b = el('button', 'lg-rim', pools.machines[k].label); b.type = 'button'; b.setAttribute('aria-pressed', String(i === machineIndex)); b.onclick = () => { if (busy) return; machineIndex = i; showNotice = false; renderGacha(); }; tabs.append(b); });
  const box = el('div', 'machine svc-list lg-rim'), h = el('h3', '', machineName(key));
  const info = el('button', 'info', '!'); info.type = 'button'; info.setAttribute('aria-label', '機率說明'); info.setAttribute('aria-expanded', String(showNotice));
  info.onclick = () => { showNotice = !showNotice; renderGacha(); }; h.append(info);
  box.append(h);
  if (showNotice && key === 'refine') {
    const n = el('div', 'notice'); n.append(el('b', '', '內容物與機率'));
    const list = el('ul', 'prize-list');
    for (const p of m.prizes) { const li = el('li'); Object.assign(li.dataset, {detailItem: p.id, detailName: p.n}); li.append(itemImage(p.id), el('span', '', p.n + (p.qty > 1 ? ' ×' + p.qty : '')), el('b', '', p.pct + '%')); list.append(li); }
    n.append(list); n.onclick = () => { showNotice = false; renderGacha(); }; box.append(n);
  }
  if (showNotice && key !== 'refine') {
    const n = el('div', 'notice'); n.append(el('b', '', '有能力加成的飾品為共用獎池'));
    const odds = el('div', 'odds'); for (const [t, p] of Object.entries(m.tiers)) { const s = el('span', '', t + '賞 ' + p + '%'); s.style.setProperty('--t', TIER_RGB[t]); odds.append(s); }
    n.append(odds); n.onclick = () => { showNotice = false; renderGacha(); }; box.append(n);
  }
  if (key === 'refine') box.append(el('p', 'sub', '精鍊素材與鐵匠的祝福。'));
  const cost = el('div', 'cost');
  const quote = liveEntry?.native?.machines?.[key];
  const unit = LIVE ? quote?.prices?.['1'] : key === 'refine' ? refineCost(state.refineWeek) : m.cost;
  cost.append('每次');
  cost.append(Object.assign(el('img', 'coin'), {src: COIN, alt: ''}));
  cost.append(el('b', '', Number.isSafeInteger(unit) ? String(unit) : missingText()));
  box.append(cost);
  if (key === 'refine') box.append(el('div', 'week', (LIVE ? '本週已抽 ' + (liveEntry?.native?.weeklyCount ?? missingText()) + ' 次' : '本週已抽 ' + state.refineWeek + ' 次・第 1～70 次 5 個、第 71～140 次 10 個、之後 20 個') + '・' + GACHA_POLICY.weeklyReset + '・無每週上限'));
  const pulls = el('div', 'pulls'), hint = el('div', 'hint');
  for (const n of [1, 10]) {
    const c = LIVE ? quote?.prices?.[String(n)] : costFor(key, n), b = el('button', 'pull lg-key'); b.type = 'button';
    b.disabled = busy || (LIVE ? !canTransact('draw') || quote?.admission?.[String(n)] !== true : state.coins < c);
    const small = el('small');
    small.append(Object.assign(el('img'), {src: COIN, alt: ''}));
    small.append(Number.isSafeInteger(c) ? String(c) : missingText());
    b.append(el('span', 'pull-machine', machineName(key)), '抽 ' + n + ' 次', small); b.onclick = () => pull(key, n); pulls.append(b);
    if (LIVE) hint.textContent = closedReason('draw', key);
    else if (state.coins < c && n === 1) hint.textContent = '轉蛋貨幣不足，可到「卡片兌換」用卡片換取。';
  }
  root.append(tabs, box, pulls, hint); pendingControls(root);
}
function pull(key, n) {
  primeCardSynthesisSound(); // inside the tap, so iOS/Android allow the reveal sounds later
  if (LIVE) return liveTransaction('draw', {machineId: key, drawCount: n, poolVersion: liveEntry?.native?.poolVersion, inventoryGeneration: liveEntry?.native?.inventoryGeneration});
  const c = costFor(key, n); if (busy || state.coins < c) return;
  busy = true; state.coins -= c; if (key === 'refine') state.refineWeek += n; save(); renderGacha(); wallet();
  const results = Array.from({length: n}, () => drawOnce(key));
  new GachaReveal({title: pools.machines[key].label + (n > 1 ? '　×' + n : ''), machine: key, results, onClose: () => { busy = false; renderGacha(); }});
}
// G8L-171 card exchange, iOS-style redesign (variants a/b/c). Pure presentation: caller supplies items, rates and onConfirm.
// items: [{key, name, tier:'NORMAL'|'BOSS'|'MVP', source:'inventory'|'storage', amount, img}]; per command max 50 cards per slot.
const IOSX_MAX_PER_SLOT = 50;
const iosxEl = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
// One hold timer for the whole page. Each step re-renders and detaches the pressed button, so stopping must not rely on
// the button: window pointerup/pointercancel/blur, document visibilitychange, pointerleave and any outside re-render stop it,
// and it stops by itself once the value stops changing (0 or the cap).
let iosxHoldTimer = null, iosxHoldWired = false;
function iosxStopHold() { if (iosxHoldTimer !== null) clearTimeout(iosxHoldTimer); iosxHoldTimer = null; }
function iosxWireHoldStop() {
  if (iosxHoldWired) return; iosxHoldWired = true;
  for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, iosxStopHold);
  document.addEventListener('visibilitychange', iosxStopHold);
}
function iosxHoldRepeat(btn, fn) { // tap = once; hold = repeat, accelerating; fn() returns false when nothing changed
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation(); iosxStopHold();
    if (fn() === false) return;
    let d = 380;
    const loop = () => { iosxHoldTimer = setTimeout(() => { if (fn() === false) { iosxStopHold(); return; } d = Math.max(60, d * 0.75); loop(); }, d); };
    loop();
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, iosxStopHold);
  btn.addEventListener('click', (e) => { e.stopPropagation(); if (e.detail === 0) fn(); }); // keyboard (Enter/Space) click
  btn.addEventListener('keydown', (e) => e.stopPropagation());
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}
let iosxPressTimer = null; // one row long-press at a time; cleared on every (re-)render so a detached row never fires
function iosxStopPress() { if (iosxPressTimer !== null) clearTimeout(iosxPressTimer); iosxPressTimer = null; }
function iosxLongPress(node, onTap, onLong) {
  let fired = false;
  node.addEventListener('pointerdown', () => { fired = false; iosxStopPress(); iosxPressTimer = setTimeout(() => { iosxPressTimer = null; fired = true; onLong(); }, 450); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => node.addEventListener(ev, iosxStopPress));
  node.addEventListener('click', () => { if (!fired) onTap(); });
  node.addEventListener('contextmenu', (e) => e.preventDefault());
}
function renderExchangeIOS(root, opt) {
  const { variant = 'a', items, rates, coinSrc, disabled = false, closedText = '', onConfirm } = opt;
  const sel = opt.selection || (opt.selection = {});
  const cap = (it) => Math.min(it.amount, IOSX_MAX_PER_SLOT);
  const set = (it, v) => { const before = sel[it.key] || 0, next = Math.max(0, Math.min(cap(it), v)); sel[it.key] = next; draw(); return next !== before; };
  iosxWireHoldStop(); iosxStopHold(); iosxStopPress(); // an outside re-render ends any running hold or long-press
  let focusables = new Map(); // key:part -> element, rebuilt by every draw() (N1)
  const reg = (node, key, part) => { node._iosxKey = key; node._iosxPart = part; focusables.set(key + ':' + part, node); };
  const wrap = iosxEl('div', 'iosx iosx-' + variant); root.replaceChildren(wrap);
  let editing = null;
  function totals() { let n = 0, coins = 0; for (const it of items) { const q = sel[it.key] || 0; n += q; coins += q * rates[it.tier]; } return { n, coins }; }
  function legend() {
    const l = iosxEl('div', 'iosx-legend');
    if (opt.onQuick) { const b = iosxEl('button', 'iosx-quick-open', '快速選取'); b.type = 'button'; b.disabled = disabled; b.onclick = () => { if (!overlayOpen()) opt.onQuick(wrap); }; l.append(b); }
    for (const t of Object.keys(rates)) { const s = iosxEl('span', 'tier-' + t.toLowerCase()); s.append(iosxEl('i'), iosxEl('em', '', '1 張 → ' + rates[t])); l.append(s); }
    return l;
  }
  function stepper(it, inSheet = false) {
    const q = sel[it.key] || 0, s = iosxEl('div', 'iosx-step' + (q ? ' on' : ''));
    const m = iosxEl('button', 'm', '−'), v = iosxEl('b', '', String(q)), p = iosxEl('button', 'p', '+');
    m.type = p.type = 'button'; m.disabled = disabled || !q; p.disabled = disabled || q >= cap(it);
    m.setAttribute('aria-label', '減少 ' + it.name); p.setAttribute('aria-label', '增加 ' + it.name);
    iosxHoldRepeat(m, () => set(it, (sel[it.key] || 0) - 1)); iosxHoldRepeat(p, () => set(it, (sel[it.key] || 0) + 1));
    reg(m, it.key, inSheet ? 'sm' : 'm'); reg(p, it.key, inSheet ? 'sp' : 'p');
    s.append(m, v, p); return s;
  }
  function art(it) { const a = iosxEl('div', 'iosx-art'); a.append(itemImage(it.itemId)); return a; }
  function row(it) {
    const q = sel[it.key] || 0, r = iosxEl('div', 'iosx-row tier-' + it.tier.toLowerCase() + (q ? ' sel' : ''));
    r.setAttribute('role', 'button'); r.tabIndex = 0; r.setAttribute('data-key', it.key); reg(r, it.key, 'row');
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!disabled && !overlayOpen()) set(it, (sel[it.key] || 0) + 1); } });
    const name = iosxEl('div', 'iosx-name'); name.append(iosxEl('span', 'n', it.name), iosxEl('span', 'c', '×' + it.amount));
    r.append(art(it), name);
    if (variant === 'b') { if (q) r.append(iosxEl('span', 'iosx-badge', String(q))); if (editing === it.key) r.append(stepper(it)); }
    else r.append(stepper(it));
    iosxLongPress(r, () => { if (!disabled && !overlayOpen()) set(it, q + 1); }, () => { if (disabled || overlayOpen()) return; editing = editing === it.key ? null : it.key; if (variant !== 'b') openQty(it); else draw(); });
    return r;
  }
  function section(src, title, icon) {
    const list = items.filter((i) => i.source === src);
    const s = iosxEl('section', 'iosx-sec iosx-sec-' + src), hd = iosxEl('header');
    const picked = list.reduce((a, i) => a + (sel[i.key] || 0), 0);
    hd.append(iosxEl('span', 'ic', icon), iosxEl('span', 't', title), iosxEl('span', 'k', list.length + ' 種' + (picked ? '・已選 ' + picked : '')));
    const body = iosxEl('div', 'iosx-list'); list.forEach((it) => body.append(row(it)));
    if (!list.length) body.append(iosxEl('p', 'iosx-empty', '沒有可兌換的卡片'));
    s.append(hd, body); return s;
  }
  function overlayOpen() { return !!wrap.querySelector('.iosx-ov'); }
  // N-A: while a dialog is open the page behind it is inert (no Tab/Shift+Tab, click or Enter can reach a card row).
  function syncInert() { const m = wrap.querySelector('.iosx-main'); if (!m) return; const on = overlayOpen(); m.inert = on; if (on) m.setAttribute('aria-hidden', 'true'); else m.removeAttribute?.('aria-hidden'); }
  function closeOv(ov) { ov.remove(); syncInert(); }
  // N-B: Esc is heard on the document while the dialog is open, wherever focus is; the listener removes itself once the dialog is gone.
  function escClose(ov, close) {
    const h = (e) => { if (!ov.isConnected) { document.removeEventListener('keydown', h, true); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); document.removeEventListener('keydown', h, true); close(); } };
    document.addEventListener('keydown', h, true);
  }
  function openQty(it) { // long-press sheet: big stepper + quick amounts
    if (!it || overlayOpen()) return;
    const ov = iosxEl('div', 'iosx-ov'), sh = iosxEl('div', 'iosx-sheet');
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    const t = iosxEl('div', 'iosx-sheet-t tier-' + it.tier.toLowerCase()); t.append(iosxEl('span', 'n', it.name), iosxEl('span', 'c', '持有 ×' + it.amount));
    const quick = iosxEl('div', 'iosx-quick');
    for (const [lab, v] of [['0', 0], ['1', 1], ['一半', Math.ceil(cap(it) / 2)], ['全部', cap(it)]]) { const b = iosxEl('button', '', lab); b.type = 'button'; b.onclick = () => { sel[it.key] = v; closeOv(ov); editing = null; draw(); }; quick.append(b); }
    const done = iosxEl('button', 'iosx-done', '完成'); done.type = 'button'; done.onclick = () => { closeOv(ov); editing = null; draw(); refocus(it.key + ':row'); };
    escClose(ov, () => done.onclick());
    const st = iosxEl('div'); const re = () => { st.replaceChildren(stepper(it, true)); };
    sh.append(t, st, quick, done); ov.append(sh); ov.onclick = (e) => { if (e.target === ov) done.onclick(); };
    wrap.append(ov); syncInert(); re(); wrap._qty = re; done.focus?.();
  }
  function confirm() {
    const { n, coins } = totals(); if (!n || disabled || overlayOpen()) return;
    // N-A: the exchange is built from this snapshot, so it always matches what the dialog shows.
    const picks = items.filter((i) => sel[i.key]).map((i) => ({ item: i, amount: sel[i.key] }));
    const ov = iosxEl('div', 'iosx-ov iosx-ov-alert'), al = iosxEl('div', 'iosx-alert');
    ov.setAttribute('role', 'alertdialog'); ov.setAttribute('aria-modal', 'true');
    al.append(iosxEl('h3', '', '確認兌換'), iosxEl('p', '', '將 ' + n + ' 張卡片換成 ' + coins + ' 個轉蛋貨幣。換出後無法換回卡片。'));
    const ul = iosxEl('ul', 'iosx-confirm-list');
    for (const { item: it, amount: q } of picks) { const li = iosxEl('li', 'tier-' + it.tier.toLowerCase()); li.append(iosxEl('span', 'n', it.name), iosxEl('span', 's', it.source === 'storage' ? '倉庫' : '背包'), iosxEl('b', '', '×' + q)); ul.append(li); }
    const coin = iosxEl('div', 'iosx-confirm-coin'); if (coinSrc) { const i = iosxEl('img'); i.src = coinSrc; i.alt = ''; i.onerror = () => i.remove(); coin.append(i); } coin.append('+' + coins);
    const bt = iosxEl('div', 'iosx-alert-btns'), no = iosxEl('button', '', '取消'), yes = iosxEl('button', 'ok', '兌換');
    no.type = yes.type = 'button'; no.onclick = () => { closeOv(ov); refocus('go'); }; escClose(ov, no.onclick);
    yes.onclick = () => { if (!ov.isConnected) return; closeOv(ov); onConfirm && onConfirm(picks, coins); };
    bt.append(no, yes); al.append(ul, coin, bt); ov.append(al); wrap.append(ov); syncInert(); no.focus?.();
  }
  function refocus(id) { const n = focusables.get(id); if (n && !n.disabled) n.focus?.(); }
  function draw() {
    iosxStopPress();
    const a = document.activeElement, fk = a && a._iosxKey !== undefined ? [a._iosxKey, a._iosxPart] : null;
    focusables = new Map();
    if (wrap._qty && wrap.querySelector('.iosx-sheet')) { wrap._qty(); }
    const keepOv = [...wrap.querySelectorAll('.iosx-ov')];
    wrap.replaceChildren(); const main = iosxEl('div', 'iosx-main');
    main.append(legend());
    const cols = iosxEl('div', 'iosx-cols'); cols.append(section('inventory', '背包', '🎒'), section('storage', '倉庫', '🏛')); main.append(cols);
    if (closedText) main.append(iosxEl('p', 'iosx-closed', closedText));
    const { n, coins } = totals(), bar = iosxEl('div', 'iosx-bar' + (n ? ' on' : ''));
    const sum = iosxEl('div', 'iosx-sum'); sum.append(iosxEl('span', '', n ? '已選 ' + n + ' 張' : '點卡片選擇，長按調整數量'));
    const g = iosxEl('b'); if (coinSrc) { const i = iosxEl('img'); i.src = coinSrc; i.alt = ''; i.onerror = () => i.remove(); g.append(i); } g.append('+' + coins); sum.append(g);
    const ok = iosxEl('button', 'iosx-go', '兌換'); ok.type = 'button'; ok.disabled = disabled || !n; ok.onclick = confirm; reg(ok, 'go', 'go'); focusables.set('go', ok);
    const clr = iosxEl('button', 'iosx-clr', '清除'); clr.type = 'button'; clr.disabled = !n; clr.onclick = () => { for (const k in sel) sel[k] = 0; draw(); };
    bar.append(clr, sum, ok); main.append(bar); wrap.append(main, ...keepOv); syncInert();
    if (fk) { const n = focusables.get(fk[0] + ':' + fk[1]); (n && !n.disabled ? n : focusables.get(fk[0] + ':row'))?.focus?.(); }
  }
  draw();
  return { confirm, openQty: (k) => openQty(items.find((i) => i.key === k)), select: (k, v) => { sel[k] = v; draw(); } };
}
let redeemSelection = null;
function renderExchange() {
  playFilm(exchange.scene, SRC.exchange, exchange.scene.name);
  const root = $('#page'); root.replaceChildren();
  if (LIVE) {
    // G8L-171 iOS exchange (variant c): 背包/倉庫 sections, colour = tier, +/- & long-press, multi-select, confirm dialog.
    const choices = gachaRedeemChoices(redeemSnapshot, cardCatalog);
    const slotKey = c => c.source + ':' + (c.row.storageIndex ?? c.row.inventoryIndex), nameOf = r => r.name || window.roAssetResolver.resolveItemAsset({itemId: r.itemId}).name;
    const items = choices.map(c => ({key: slotKey(c), name: nameOf(c.row), tier: c.tier, source: c.source === 'storage' ? 'storage' : 'inventory',
      amount: c.row.amount, itemId: c.row.itemId, choice: c}));
    redeemSelection ||= {}; const ex = el('div', 'iosx-host'); root.append(ex);
    renderExchangeIOS(ex, {variant: 'c', items, rates: GACHA_POLICY.rates, coinSrc: COIN, selection: redeemSelection,
      disabled: busy || redeemBatchRunning || !!client.pending || !canTransact('redeem'),
      onQuick: liveEntry?.native?.redeemBatchSlots > 0 && (host => openRedeemQuick({document, host}, gachaBatchRows(redeemSnapshot, cardCatalog, pools).map(r => ({...r, name: nameOf(r)})),
        {onConfirm: plan => void redeemBatch(plan.picks, true)})),
      onConfirm: picks => confirmPreciousRedeem({document, host: ex.firstChild}, picks.map(({item, amount}) => ({...item, amount})), () => void redeemBatch(picks.map(({item, amount}) => ({source: item.source,
        itemId: item.choice.row.itemId, itemIdentity: item.choice.row.itemIdentity, amount, name: item.name, slot: item.choice.row[item.source + 'Index']}))))});
    root.append(el('p', 'hint', closedReason('redeem'))); pendingControls(root); return;
  }
  // PREVIEW: same split-view component on local demo data (PREVIEW_STORAGE marks which demo cards sit in storage).
  const items = CARDS.filter(c => state.cards[c.key] > 0).map(c => ({key: c.key, name: c.name, tier: c.pool,
    source: PREVIEW_STORAGE.has(c.key) ? 'storage' : 'inventory', amount: state.cards[c.key], itemId: c.id}));
  const ex = el('div', 'iosx-host'); root.append(ex); renderExchangeIOS(ex, {variant: 'c', items, rates: pools.exchange.rates, coinSrc: COIN, selection: sel, disabled: busy,
    onConfirm: (picks, total) => {
      if (busy) return; busy = true;
      for (const {item, amount} of picks) state.cards[item.key] -= amount;
      for (const k in sel) sel[k] = 0;
      state.coins += total; save(); wallet();
      new GachaReveal({title: '卡片兌換', machine: machineKeys()[0], results: [{id: 'gacha-currency', name: '轉蛋貨幣', qty: total, tier: 'X'}], blankCloses: true, onClose: () => { busy = false; renderExchange(); }}).show(0);
    }});
}
function showPage(next) {
  if (busy) return; abortLiveScope(true); page = next; renderPages();
  if (LIVE && (!cardCatalog || !liveEntry || (page === 'exchange' && liveEntry.onHub && !redeemSnapshot))) void (!cardCatalog ? loadGachaPage() : liveEntry ? refreshReadback() : refreshEntry()).then(ready => { if (ready) renderPages(); }).catch(() => {}); // PK-W3 (W-C-52): read once, then the push; a page switch reads only what is lacking
}

// LIVE reads /api/gacha once (refreshEntry, which also opens this page's push); later World Tree changes come from the push.
const unavailablePage = () => {
  const retry = el('button', '', '重新讀取轉蛋狀態'); retry.type = 'button';
  retry.onclick = () => loadGachaPage();
  $('#page').replaceChildren(el('p', 'hint', '轉蛋資料讀取失敗，請按「重新讀取轉蛋狀態」'), retry);
};
let bootstrapRead = null;
function loadGachaPage() {
  const scope = captureLiveScope();
  if (!currentLiveScope(scope)) return Promise.resolve(false);
  if (bootstrapRead?.signal === scope.signal) return bootstrapRead.promise;
  const load = {signal: scope.signal}; bootstrapRead = load;
  const read = Promise.all([SRC.gods + 'pools.json', SRC.gods + 'manifest-r2.json', SRC.exchange + 'manifest.json']
    .map(u => readJson(fetch, u, {signal: scope.signal}))).then(async ([p, g, x]) => {
    if (!currentLiveScope(scope)) return false;
    pools = p; gods = g; exchange = x; timeline = g.timeline;
    machineIndex = gachaMachineIndex(machineKeys(), gods.machines, params.get('machine'));
    renderPages();
    if (LIVE) {
      // Optional asset-name preparation must not hold entry/command recovery hostage.
      void window.roAssetResolver.load().catch(() => null);
      const [, catalog] = await Promise.all([refreshEntry(scope), readJson(fetch, '/card-synthesis-pools.json', {signal: scope.signal}).catch(() => null)]);
      if (!currentLiveScope(scope)) return false;
      cardCatalog = catalog; catalogReadFailed = !catalog;
      awaitWindow(); renderPages(); if (client.pending) void queryPending();
      if (catalogReadFailed) return false;
    }
    return true;
  }).catch(() => { if (currentLiveScope(scope)) unavailablePage(); return false; })
    .finally(() => { if (bootstrapRead === load) bootstrapRead = null; });
  load.promise = read;
  return read;
}
void loadGachaPage();

return {showPage, busy: () => busy, dispose() {
  abortLiveScope(); servicePush?.stop(); servicePush = null;
  if (reveal) { reveal.onClose = null; reveal.close(); }
  iosxStopHold(); iosxStopPress();
}};
}
