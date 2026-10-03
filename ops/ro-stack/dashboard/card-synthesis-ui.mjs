import {registerServiceEntry} from './service-entry.mjs';
import {CardSynthesisController} from './card-synthesis-session.mjs';
import {CardSynthesisReveal, warmArt} from './card-synthesis-reveal.mjs';
import {MAX_BATCH} from './card-synthesis-contract.mjs';
import {create, openSurface, closeSurface, roWindow, itemIcon, displayItem, zeny} from './krm-frozen-shared.mjs';
const REASONS = {
  ZENY_INSUFFICIENT: 'Zeny 不足', INVENTORY_FULL: '背包沒有空格', WEIGHT_LIMIT: '負重不足',
  CARD_SYNTHESIS_INPUT_BOUND: '含綁定卡片', CARD_SYNTHESIS_INPUT_RENTAL: '含租賃卡片', CARD_SYNTHESIS_CROSS_POOL: '含其他卡池的卡片',
  CARD_SYNTHESIS_INPUT_UNTRADEABLE: '含交易限制的卡片',
  CARD_SYNTHESIS_CARD_NOT_OPEN: '含未開放合成的卡片', CARD_SYNTHESIS_INPUT_COUNT_INVALID: '卡片數量不符',
  STALE_INVENTORY_GENERATION: '背包已變動，請重新選擇', CARD_SYNTHESIS_SELECTION_STALE: '資料已更新，請重新選擇',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可合成', CARD_SYNTHESIS_INPUT_INELIGIBLE: '此卡不可作為材料',
  CARD_SYNTHESIS_BATCH_INVALID: '合成次數不符',
};
const reasonText = r => REASONS[r] || r || '';
const ROW_REASONS = {CARD_SYNTHESIS_INPUT_BOUND: '已綁定，不可作為材料', CARD_SYNTHESIS_INPUT_RENTAL: '租賃道具，不可作為材料',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可作為材料'};
const pct = x => { const v = x * 100; return `${v >= 1 ? +v.toFixed(2) : +v.toFixed(4)}%`; };
const catalogOf = snapshot => ({pools: Object.fromEntries((snapshot?.pools ?? []).map(p => [p.name, p]))});
// Per-result odds shown to the player; Native applies the same configured numbers.
function oddsOf(snapshot, p) {
  const up = p.upgrade, target = up && snapshot.pools.find(x => x.name === up.targetPool), u = up ? up.chanceBasisPoints / 10000 : 0;
  return {upgrade: u, stay: 1 - u, eachStay: (1 - u) / p.poolSize, target, eachUp: target ? u / target.poolSize : 0};
}
const SHORT = Object.freeze({NORMAL: '普通', BOSS: 'Boss', MVP: 'MVP'});

export function cardSynthesisSurface(controller) {
  const scene = create('div', 'town-service-scene card-synthesis-scene');
  const frame = roWindow('卡片合成', 'Card Alchemist'); frame.classList.add('card-synthesis-window');
  const tabs = create('div', 'card-synthesis-pools'); tabs.setAttribute('role', 'tablist');
  const list = create('div', 'card-synthesis-holdings');
  const footer = create('div', 'card-synthesis-footer');
  const batchBox = create('div', 'card-synthesis-batch'), batchMinus = create('button', 'card-synthesis-step', '−'), batchValue = create('span', 'card-synthesis-batch-value'), batchPlus = create('button', 'card-synthesis-step', '＋');
  const autofill = create('button', 'card-synthesis-autofill', '自動放入');
  batchMinus.type = batchPlus.type = autofill.type = 'button'; batchMinus.setAttribute('aria-label', '減少合成次數'); batchPlus.setAttribute('aria-label', '增加合成次數');
  const most = create('button', 'card-synthesis-most', '最多'); most.type = 'button'; most.setAttribute('aria-label', '以可用卡片與 Zeny 設定最多次數並放入');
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
  let poolName = controller.pending?.pool || 'NORMAL', chosen = new Map(), active = true, batch = 1, reveal = null, revealed = null;
  const pool = () => controller.snapshot?.pools?.find(p => p.name === poolName);
  const locked = () => controller.busy || controller.checking || Boolean(controller.pending);
  const total = () => [...chosen.values()].reduce((n, q) => n + q, 0);
  const need = () => (pool()?.inputCount ?? 0) * batch;
  // Card art loads on demand: when a pool is first shown, a small random sample of its art (and of
  // its upgrade pool) is fetched in idle time for the marquee; nothing loads the whole catalog.
  const warmed = new Set();
  const warmPool = p => {
    if (!p || warmed.has(p.name)) return; warmed.add(p.name);
    const idle = window.requestIdleCallback ?? (fn => setTimeout(fn, 300));
    idle(() => {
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
    form.append(create('div', 'titlebar', '確認合成'));
    body.append(create('strong', '', `${p.label}：${p.inputCount * batch} 張換 ${batch} 張`));
    const consumed = create('ul', 'card-synthesis-consumed');
    for (const l of lines()) { const view = displayItem({itemId: l.itemId}); const li = create('li'); li.append(itemIcon(view), create('span', '', `${view.name} × ${l.quantity}`)); consumed.append(li); }
    const o = oddsOf(snapshot, p);
    body.append(consumed, create('p', '', `費用 ${zeny(p.zenyCost * batch)}`),
      create('p', 'card-synthesis-confirm-note', o.target ? `產出本池卡片，每張 ${pct(o.upgrade)} 機率升階為${o.target.label.replace('卡池', '卡片')}` : '產出本池卡片'));
    const warn = create('p', 'refine-option-warning'); warn.setAttribute('role', 'status');
    const actions = create('div', 'town-service-quantity-actions'), cancel = create('button', '', '返回'), ok = create('button', 'primary', '確定合成'); cancel.type = 'button'; ok.type = 'submit';
    cancel.addEventListener('click', () => { overlay.remove(); submit.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault(); if (locked()) return;
      if (controller.snapshot !== snapshot) { overlay.remove(); notice.textContent = '資料已更新，請重新選擇卡片。'; paint(); return; }
      try { if (controller.select(poolName, lines(), snapshot.services[0], batch) === false) return; overlay.remove(); void controller.submit(); }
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
    const p = pool(); if (!p || locked()) return;
    chosen = new Map(); let left = need();
    for (const h of controller.snapshot.holdings) {
      if (left <= 0) break;
      if (h.pool !== poolName || !h.synthesisEligible) continue;
      const q = Math.min(h.amount, left); chosen.set(h.inventoryIndex, q); left -= q;
    }
    notice.textContent = left > 0 ? `可用卡片不足，還差 ${left} 張` : '';
    paint();
  };
  autofill.addEventListener('click', fill);
  most.addEventListener('click', () => {
    const p = pool(), snapshot = controller.snapshot; if (!p || locked()) return;
    const cards = snapshot.holdings.filter(h => h.pool === poolName && h.synthesisEligible).reduce((n, h) => n + h.amount, 0);
    const n = Math.min(MAX_BATCH, Math.floor(cards / p.inputCount), p.zenyCost ? Math.floor(snapshot.zeny / p.zenyCost) : MAX_BATCH);
    if (n < 1) { notice.textContent = '可用卡片或 Zeny 不足一次合成'; paint(); return; }
    batch = n; fill();
  });
  const setBatch = n => { batch = Math.max(1, Math.min(MAX_BATCH, n)); if (total() > need()) chosen = new Map(); paint(); };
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
      b.addEventListener('click', () => { poolName = entry.name; chosen = new Map(); notice.textContent = ''; paint(); }); return b;
    }));
    frame.dataset.pool = poolName;
    const own = (snapshot?.holdings ?? []).filter(h => h.pool === poolName);
    list.replaceChildren(...own.map(h => {
      const view = displayItem({itemId: h.itemId}), row = create('div', 'card-synthesis-row'), q = chosen.get(h.inventoryIndex) ?? 0;
      const minus = create('button', 'card-synthesis-step', '−'), plus = create('button', 'card-synthesis-step', '＋'), amount = create('span', 'card-synthesis-qty', `${q} / ${h.amount}`);
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', `減少 ${view.name}`); plus.setAttribute('aria-label', `增加 ${view.name}`);
      minus.disabled = busy || q === 0; plus.disabled = busy || !h.synthesisEligible || q >= h.amount || !p || total() >= need();
      minus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q - 1); paint(); });
      plus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q + 1); paint(); });
      const name = create('span', 'card-synthesis-name', view.name);
      if (q > 0) row.classList.add('card-synthesis-picked');
      if (!h.synthesisEligible) { row.classList.add('card-synthesis-ineligible'); name.append(create('small', 'card-synthesis-reason', ROW_REASONS[h.ineligibilityReason] || reasonText(h.ineligibilityReason))); }
      row.append(itemIcon(view), name, minus, amount, plus); return row;
    }));
    if (!own.length) list.append(create('span', 'town-service-empty', snapshot?.consistent ? '背包中沒有此卡池可用的卡片' : '等待卡片資料'));
    const cost = p ? p.zenyCost * batch : 0, poor = p && snapshot && snapshot.zeny < cost;
    counter.replaceChildren(create('span', '', p ? `已選 ${total()} / ${need()}` : ''), create('span', poor ? 'card-synthesis-cost card-synthesis-poor' : 'card-synthesis-cost', p ? zeny(cost) : ''));
    batchValue.textContent = String(batch); batchMinus.disabled = busy || batch <= 1; batchPlus.disabled = busy || batch >= MAX_BATCH; autofill.disabled = most.disabled = busy || !p;
    const o = p && oddsOf(snapshot, p);
    upgradeLabel.textContent = p ? (o.target ? `升階 ${pct(o.upgrade)}` : '無升階') : '';
    submit.textContent = batch > 1 ? `合成 ×${batch}` : '合成';
    submit.disabled = busy || !p || !snapshot?.available || total() !== need() || poor;
    submit.title = poor ? 'Zeny 不足' : '';
    notice.hidden = !notice.textContent;
  };
  const openReveal = () => {
    if (reveal || !controller.pending?.pool) return;
    revealed = null;
    reveal = new CardSynthesisReveal({host: scene, catalog: catalogOf(controller.snapshot), sourcePool: controller.pending.pool,
      lanes: controller.pending.batchCount || 1, onClose: () => { reveal = null; submit.focus(); }});
  };
  scene.render = (state, snapshot, detail) => {
    if (!active) return; scene.dataset.state = state;
    if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) openReveal();
    if (state === 'CONFIRMED' && detail) {
      chosen = new Map(); notice.textContent = `已取得：${detail.results.map(r => displayItem({itemId: r.itemId}).name).join('、')}`;
      if (revealed !== detail.commandId) { revealed = detail.commandId; reveal?.land(detail.results); }
    } else if (state === 'REJECTED') { notice.textContent = `合成未完成：${reasonText(detail)}；卡片與 Zeny 未變動。`; reveal?.fail(`${reasonText(detail)}；卡片與 Zeny 未變動。`); }
    else if (state === 'UNCERTAIN') { notice.textContent = '結果待確認，點此核對原合成。'; reveal?.uncertain('結果尚未核對完成，不會重新送出或重新抽取。', check); }
    else if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) notice.textContent = '';
    else if (snapshot && !snapshot.available) notice.textContent = '請先前往卡片合成服務。';
    paint();
  };
  const check = () => { if (controller.pending) void controller.checkResult(); };
  notice.addEventListener('click', check); notice.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
  submit.addEventListener('click', () => { if (!submit.disabled) confirmDialog(); });
  scene.dispose = () => { active = false; reveal?.close(); };
  scene.render(controller.state, controller.snapshot, controller.detail); return scene;
}
export function mountCardSynthesis() {
  let scene;
  const controller = new CardSynthesisController({update: (state, snapshot, detail) => { if (scene?.isConnected) scene.render(state, snapshot, detail); }});
  registerServiceEntry('CARD_SYNTHESIS', {close: closeSurface, mount: ({host, snapshot, isCurrent}) => {
    if (!isCurrent()) return;
    controller.snapshot = snapshot; scene = cardSynthesisSurface(controller); openSurface(scene, host);
    void controller.resume().catch(e => controller.emit('UNCERTAIN', e.message));
  }});
}
if (typeof document !== 'undefined') mountCardSynthesis();

