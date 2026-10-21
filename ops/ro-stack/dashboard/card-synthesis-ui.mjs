import {registerServiceEntry} from './service-entry.mjs';
import {CardSynthesisController} from './card-synthesis-session.mjs';
import {CardSynthesisReveal, warmArt, cardIcon as itemIcon} from './card-synthesis-reveal.mjs';
import {primeCardSynthesisSound, prepareCardSynthesisEffects} from './card-synthesis-effects.mjs';
import {MAX_BATCH_GROUPS, MAX_LINES, tier1BulkSelection} from './card-synthesis-contract.mjs';
import {create, openSurface, closeSurface, roWindow, displayItem} from './krm-frozen-shared.mjs';
import {cardAlchemistStage} from './card-alchemist-film.mjs';
import {mountParticlePreview as mountReelParticles} from './card-synthesis-particle-preview.mjs';
const REASONS = {
  INVENTORY_FULL: '背包沒有空格', WEIGHT_LIMIT: '負重不足',
  CARD_SYNTHESIS_INPUT_BOUND: '含綁定卡片', CARD_SYNTHESIS_INPUT_RENTAL: '含租賃卡片', CARD_SYNTHESIS_CROSS_POOL: '含其他卡池的卡片',
  CARD_SYNTHESIS_INPUT_UNTRADEABLE: '含交易限制的卡片',
  CARD_SYNTHESIS_CARD_NOT_OPEN: '含未開放合成的卡片', CARD_SYNTHESIS_INPUT_COUNT_INVALID: '卡片數量不符',
  STALE_INVENTORY_GENERATION: '背包已變動，請重新選擇', CARD_SYNTHESIS_SELECTION_STALE: '資料已更新，請重新選擇',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可合成', CARD_SYNTHESIS_INPUT_INELIGIBLE: '此卡不可作為材料',
  CARD_SYNTHESIS_BATCH_INVALID: '合成次數不符',
  CARD_SYNTHESIS_INPUT_DELETE_FAILED: '材料扣除失敗，未發放獎勵；部分材料可能已扣除，請核對背包',
};
const reasonText = r => REASONS[r] || r || '';
const pct = x => { const v = x * 100; return `${v >= 1 ? +v.toFixed(2) : +v.toFixed(4)}%`; };
const catalogOf = snapshot => ({pools: Object.fromEntries((snapshot?.pools ?? []).map(p => [p.name, p]))});
// Per-result odds shown to the player; Native applies the same configured numbers.
function oddsOf(snapshot, p) {
  const up = p.upgrade, target = up && snapshot.pools.find(x => x.name === up.targetPool), u = up ? up.chanceBasisPoints / 10000 : 0;
  return {upgrade: u, stay: 1 - u, eachStay: (1 - u) / p.poolSize, target, eachUp: target ? u / target.poolSize : 0};
}
const SHORT = Object.freeze({NORMAL: '普通', BOSS: 'Boss', MVP: 'MVP'});

export function cardSynthesisSurface(controller) {
  void prepareCardSynthesisEffects().catch(() => {});
  const scene = create('div', 'town-service-scene card-synthesis-scene');
  const frame = roWindow('卡片合成', '五疼遊戲'); frame.classList.add('card-synthesis-window');
  const tabs = create('div', 'card-synthesis-pools'); tabs.setAttribute('role', 'tablist');
  const list = create('div', 'card-synthesis-holdings');
  const footer = create('div', 'card-synthesis-footer');
  const batchBox = create('div', 'card-synthesis-batch'), batchMinus = create('button', 'card-synthesis-step', '−'), batchValue = create('span', 'card-synthesis-batch-value'), batchPlus = create('button', 'card-synthesis-step', '＋');
  const autofill = create('button', 'card-synthesis-autofill', '自動放入');
  batchMinus.type = batchPlus.type = autofill.type = 'button'; batchMinus.setAttribute('aria-label', '減少合成次數'); batchPlus.setAttribute('aria-label', '增加合成次數');
  const most = create('button', 'card-synthesis-most', '最多'); most.type = 'button'; most.setAttribute('aria-label', '以可用卡片設定最多次數並放入');
  batchBox.append(create('span', 'card-synthesis-label', '次數'), batchMinus, batchValue, batchPlus);
  const fillBox = create('div', 'card-synthesis-fill'); fillBox.append(most, autofill);
  const rowA = create('div', 'card-synthesis-foot-row'); rowA.append(batchBox, fillBox);
  const counter = create('div', 'card-synthesis-count');
  const upgradeRow = create('div', 'card-synthesis-upgrade'), upgradeLabel = create('span', 'card-synthesis-upgrade-text');
  // ro-ui-primitive keeps this small round badge out of the generic glass button skin.
  const info = create('button', 'card-synthesis-info ro-ui-primitive', '!'); info.type = 'button'; info.setAttribute('aria-label', '查看升階機率'); info.setAttribute('aria-expanded', 'false');
  upgradeRow.append(upgradeLabel, info);
  const submit = create('button', 'primary card-synthesis-submit ro-ui-primitive', '合成'); submit.type = 'button';
  const rowB = create('div', 'card-synthesis-foot-row'); rowB.append(upgradeRow, submit);
  const infoPanel = create('div', 'card-synthesis-info-panel'); infoPanel.hidden = true; infoPanel.setAttribute('role', 'note');
  const notice = create('p', 'card-synthesis-notice'); notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite'); notice.tabIndex = 0;
  footer.append(rowA, counter, rowB, notice, infoPanel);
  frame.append(tabs, list, footer); scene.append(frame);
  const film = cardAlchemistStage(scene);
  const stopParticles = mountReelParticles(scene);
  let poolName = controller.pending?.pool || 'NORMAL', chosen = new Map(), active = true, batch = 1, reveal = null, revealed = null, loading = null;
  let identity = null, materialGeneration = controller.snapshot?.inventoryGeneration;
  const inventoryChanged = event => { if (active) controller.applyInventory(event.detail); };
  window.addEventListener?.('inventory-state', inventoryChanged);
  const validIdentity = snapshot => snapshot?.consistent === true && snapshot.expiresInMs > 0 &&
    Number.isSafeInteger(snapshot.charId) && snapshot.charId > 0 && Number.isSafeInteger(snapshot.accountId) && snapshot.accountId > 0;
  const currentCharacter = () => Boolean(identity) && controller.snapshot?.charId === identity.charId && controller.snapshot?.accountId === identity.accountId;
  const pool = () => controller.snapshot?.pools?.find(p => p.name === poolName);
  const locked = () => !active || !currentCharacter() || controller.busy || controller.checking || controller.inventoryBlocked || Boolean(controller.pending) || Boolean(reveal);
  const maxBatch = () => pool()?.batch ? MAX_BATCH_GROUPS : 1;
  const total = () => [...chosen.values()].reduce((n, q) => n + q, 0);
  const need = () => (pool()?.inputCount ?? 0) * batch;
  const closeLoading = () => { loading?.remove(); loading = null; };
  const showLoading = () => {
    if (loading || reveal) return;
    // Reuse the reveal window's outer shell; no reel or result exists before CONFIRMED.
    loading = create('div', 'csr-stage'); loading.dataset.pool = poolName; loading.dataset.phase = 'LOADING';
    loading.setAttribute('role', 'dialog'); loading.setAttribute('aria-modal', 'true'); loading.setAttribute('aria-label', '卡片合成'); loading.setAttribute('aria-busy', 'true');
    const panel = create('div', 'csr-panel'), p = pool();
    panel.append(create('div', 'csr-title', batch > 1 ? `${p.label}　合成 ×${batch}` : `${p.label}　合成中`),
      create('p', 'csr-status'), create('div', 'csr-actions'));
    panel.querySelector('.csr-status').setAttribute('aria-live', 'polite');
    loading.append(panel); loading.tabIndex = -1; scene.append(loading); loading.focus({preventScroll: true});
  };
  const paintLoading = state => {
    if (!loading) return;
    loading.querySelector('.csr-status').textContent = notice.textContent;
    const actions = loading.querySelector('.csr-actions'); actions.replaceChildren();
    if (state === 'UNCERTAIN' || (state === 'RECONCILING' && !controller.checking)) {
      loading.setAttribute('aria-busy', 'false');
      const retry = create('button', 'primary', '核對原合成'), later = create('button', '', '稍後再看');
      retry.type = later.type = 'button'; retry.disabled = controller.checking;
      retry.addEventListener('click', () => { retry.disabled = true; check(); });
      later.addEventListener('click', () => { closeLoading(); notice.focus(); });
      actions.append(retry, later);
    } else loading.setAttribute('aria-busy', 'true');
  };
  // Card art loads on demand: when a pool is first shown, a small random sample of its art (and of
  // its upgrade pool) is fetched in idle time for the marquee; nothing loads the whole catalog.
  const warmed = new Set();
  const warmPool = p => {
    if (!p || warmed.has(p.name)) return; warmed.add(p.name);
    const idle = window.requestIdleCallback ?? (fn => setTimeout(fn, 300));
    idle(() => {
      if (!active || !currentCharacter()) return;
      warmArt(p.cards, {limit: 24});
      const up = p.upgrade && controller.snapshot?.pools?.find(x => x.name === p.upgrade.targetPool);
      if (up) warmArt(up.cards, {limit: 12});
    });
  };
  const lines = () => [...chosen].filter(([, q]) => q > 0).map(([index, quantity]) => {
    const h = controller.snapshot.holdings.find(x => x.inventoryIndex === index); return {inventoryIndex: index, itemId: h.itemId, quantity};
  });
  const confirmDialog = () => {
    const p = pool(), snapshot = controller.snapshot; if (!p || locked()) return;
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay = create('div', 'town-service-quantity'), form = create('form', 'window town-service-quantity-window'), body = create('div', 'town-service-quantity-body card-synthesis-confirm-body');
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', '確認合成');
    form.dataset.tier = String(p.tier);
    form.append(create('div', 'titlebar', '確認合成'));
    body.append(create('strong', '', `${p.label}：${p.inputCount * batch} 張換 ${batch} 張`));
    const consumed = create('ul', 'card-synthesis-consumed');
    for (const l of lines()) { const view = displayItem({itemId: l.itemId}); const li = create('li'); li.append(itemIcon(view), create('span', '', `${view.name} × ${l.quantity}`)); consumed.append(li); }
    const o = oddsOf(snapshot, p);
    body.append(consumed,
      create('p', 'card-synthesis-confirm-note', o.target ? `產出本池卡片，每張 ${pct(o.upgrade)} 機率升階為${o.target.label.replace('卡池', '卡片')}` : '產出本池卡片'));
    const warn = create('p', 'refine-option-warning'); warn.setAttribute('role', 'status');
    const actions = create('div', 'town-service-quantity-actions'), cancel = create('button', '', '返回'), ok = create('button', 'primary', '確定合成'); cancel.type = 'button'; ok.type = 'submit';
    cancel.addEventListener('click', () => { overlay.remove(); submit.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault(); if (locked()) return;
      if (controller.snapshot !== snapshot) { overlay.remove(); notice.textContent = '資料已更新，請重新選擇卡片。'; paint(); return; }
      try { if (controller.select(poolName, lines(), snapshot.services[0], batch) === false) return; primeCardSynthesisSound(); overlay.remove(); void controller.submit(); }
      catch (error) { warn.textContent = reasonText(error.message); ok.disabled = true; }
    });
    form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
    actions.append(cancel, ok); body.append(warn); form.append(body, actions); overlay.append(form); scene.append(overlay); ok.focus();
  };
  const infoText = () => {
    const snapshot = controller.snapshot; if (!snapshot?.pools) return;
    infoPanel.replaceChildren(create('strong', '', '升階機率'), ...snapshot.pools.map(p => {
      const o = oddsOf(snapshot, p), row = create('p', 'card-synthesis-info-row');
      row.append(create('b', '', p.label), create('span', '', o.target ? `每張 ${pct(o.upgrade)} 升階為${o.target.label.replace('卡池', '卡片')}` : '無升階'));
      return row;
    }), create('small', '', '每張產出各自判定；池內各卡機率相同。'));
  };
  const closeInfo = () => { infoPanel.hidden = true; info.setAttribute('aria-expanded', 'false'); };
  info.addEventListener('click', event => { event.stopPropagation(); const open = infoPanel.hidden; infoText(); infoPanel.hidden = !open; info.setAttribute('aria-expanded', String(open)); });
  infoPanel.addEventListener('keydown', event => { if (event.key === 'Escape') { closeInfo(); info.focus(); } });
  scene.addEventListener('click', event => { if (!infoPanel.hidden && !event.target.closest('.card-synthesis-info, .card-synthesis-info-panel')) closeInfo(); });
  const fill = () => {
    const p = pool(); if (!p?.batch || locked()) return;
    chosen = new Map(); let left = need();
    for (const h of tier1BulkSelection(controller.snapshot).lines) {
      if (left <= 0) break;
      const q = Math.min(h.quantity, left); chosen.set(h.inventoryIndex, q); left -= q;
    }
    notice.textContent = left > 0 ? `可用卡片不足，還差 ${left} 張` : '';
    paint();
  };
  autofill.addEventListener('click', fill);
  most.addEventListener('click', () => {
    const p = pool(), snapshot = controller.snapshot; if (!p?.batch || locked()) return;
    const n = tier1BulkSelection(snapshot).groups;
    if (n < 1) { notice.textContent = '可用卡片不足一次合成'; paint(); return; }
    batch = n; fill();
  });
  const setBatch = n => { if (locked()) return; batch = Math.max(1, Math.min(maxBatch(), n)); if (total() > need()) chosen = new Map(); paint(); };
  batchMinus.addEventListener('click', () => setBatch(batch - 1));
  batchPlus.addEventListener('click', () => setBatch(batch + 1));
  const paint = () => {
    const snapshot = controller.snapshot, p = pool(), busy = locked();
    warmPool(p);
    tabs.replaceChildren(...(snapshot?.pools ?? []).map(entry => {
      const b = create('button', 'card-synthesis-pool'); b.type = 'button'; b.setAttribute('role', 'tab');
      b.append(create('span', '', SHORT[entry.name] || entry.label), create('small', '', `${entry.inputCount} 換 1`));
      b.setAttribute('aria-label', `${entry.label}，${entry.inputCount} 換 1`);
      b.setAttribute('aria-selected', String(entry.name === poolName)); b.disabled = busy; b.dataset.pool = entry.name;
      b.addEventListener('click', () => { if (locked()) return; poolName = entry.name; batch = 1; chosen = new Map(); notice.textContent = ''; paint(); }); return b;
    }));
    frame.dataset.pool = poolName;
    const own = (snapshot?.holdings ?? []).filter(h => h.pool === poolName && h.synthesisEligible);
    list.replaceChildren(...own.map(h => {
      const view = displayItem({itemId: h.itemId}), row = create('div', 'card-synthesis-row'), q = chosen.get(h.inventoryIndex) ?? 0;
      if (h.protected) row.dataset.protected = 'true';
      const minus = create('button', 'card-synthesis-step', '−'), plus = create('button', 'card-synthesis-step', '＋'), amount = create('span', 'card-synthesis-qty', `${q} / ${h.amount}`);
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', `減少 ${view.name}`); plus.setAttribute('aria-label', `增加 ${view.name}`);
      minus.disabled = busy || q === 0; plus.disabled = busy || !h.synthesisEligible || q >= h.amount || !p || total() >= need() || (q === 0 && lines().length >= MAX_LINES);
      minus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q - 1); paint(); });
      plus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q + 1); paint(); });
      const name = create('span', 'card-synthesis-name', h.protected ? `${view.name}（最愛）` : view.name);
      if (q > 0) row.classList.add('card-synthesis-picked');
      row.append(itemIcon(view), name, minus, amount, plus); return row;
    }));
    if (!own.length) list.append(create('span', 'town-service-empty', snapshot?.consistent ? '背包中沒有此卡池可用的卡片' : '等待卡片資料'));
    counter.replaceChildren(create('span', '', p ? `已選 ${total()} / ${need()}${p.batch ? '' : '｜每次手動確認'}` : ''));
    rowA.hidden = !p?.batch;
    batchValue.textContent = String(batch); batchMinus.disabled = busy || batch <= 1; batchPlus.disabled = busy || batch >= maxBatch(); autofill.disabled = most.disabled = busy || !p?.batch;
    const o = p && oddsOf(snapshot, p);
    upgradeLabel.textContent = p ? (o.target ? `升階 ${pct(o.upgrade)}` : '無升階') : '';
    submit.textContent = batch > 1 ? `合成 ×${batch}` : '合成';
    submit.disabled = busy || !p || !snapshot?.available || total() !== need();
    notice.hidden = !notice.textContent;
  };
  scene.render = (state, snapshot, detail) => {
    if (!active) return; scene.dataset.state = state;
    if (!identity) {
      if (snapshot !== controller.snapshot || !validIdentity(snapshot)) {
        notice.textContent = '等待卡片資料'; paint(); return;
      }
      identity = {charId: snapshot.charId, accountId: snapshot.accountId};
      notice.textContent = '';
    }
    if (!currentCharacter()) {
      closeLoading(); reveal?.close(); scene.querySelector('.town-service-quantity')?.remove(); chosen = new Map();
      scene.dataset.state = 'STALE_CHARACTER'; notice.textContent = '角色已切換，請重新開啟卡片合成。'; paint(); return;
    }
    if (materialGeneration !== snapshot?.inventoryGeneration) { chosen = new Map(); materialGeneration = snapshot?.inventoryGeneration; }
    if (state === 'CONFIRMED' && detail) {
      chosen = new Map(); notice.textContent = '伺服器已確認合成結果，背包已核對。';
      if (revealed !== detail.commandId) {
        revealed = detail.commandId;
        reveal = new CardSynthesisReveal({host: scene, catalog: catalogOf(snapshot), sourcePool: detail.pool,
          lanes: detail.batchCount, onClose: () => { reveal = null; if (active && currentCharacter()) { paint(); submit.focus(); film.shock(); } }});
        closeLoading();
        reveal.land(detail.results);
      }
    } else if (state === 'REJECTED') { chosen = new Map(); closeLoading(); notice.textContent = `合成未完成：${reasonText(detail)}。`; reveal?.fail(`${reasonText(detail)}。`); }
    else if (state === 'CLOSED') { closeLoading(); notice.textContent = String(detail || ''); reveal?.fail(String(detail || '')); }
    else if (state === 'UNCERTAIN') { notice.textContent = '結果待確認，點此核對原合成。'; reveal?.uncertain('結果尚未核對完成，不會重新送出或重新抽取。', check); }
    else if (state === 'CHECKING') notice.textContent = '結果確認中';
    else if (state === 'VALIDATING') { showLoading(); notice.textContent = '正在核對卡片'; }
    else if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) notice.textContent = '等待伺服器確認與資料核對';
    else if (snapshot && !snapshot.available) notice.textContent = '請先前往卡片合成服務。';
    paintLoading(state); paint();
  };
  const check = () => { if (controller.pending) void controller.checkResult(); else void controller.checkInventory().catch(() => { if (active) { notice.textContent = '背包核對失敗，請再點此核對。'; paint(); } }); };
  notice.addEventListener('click', check); notice.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
  submit.addEventListener('click', () => { if (!submit.disabled) confirmDialog(); });
  scene.dispose = () => { active = false; window.removeEventListener?.('inventory-state', inventoryChanged); closeLoading(); reveal?.close(); stopParticles(); film.dispose(); };
  scene.render(controller.state, controller.snapshot, controller.detail); return scene;
}
export function mountCardSynthesis() {
  let scene;
  const controller = new CardSynthesisController({update: (state, snapshot, detail) => { if (scene?.isConnected) scene.render(state, snapshot, detail); }});
  registerServiceEntry('CARD_SYNTHESIS', {preview:true,close: () => {controller.detach();closeSurface();scene=null;}, mount: ({host, snapshot, isCurrent,pending=false}) => {
    if (!isCurrent()) return;
    controller.snapshot = snapshot; scene = cardSynthesisSurface(controller); openSurface(scene, host);
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      const generation=controller.generation;
      void controller.resume().catch(e => {if(generation===controller.generation&&isCurrent())controller.emit('UNCERTAIN', e.message);});};
    if(pending)return activate;activate(snapshot);
  }});
}
if (typeof document !== 'undefined') mountCardSynthesis();
