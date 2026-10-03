import {registerServiceEntry} from './service-entry.mjs';
import {CardSynthesisController} from './card-synthesis-session.mjs';
import {CardSynthesisReveal} from './card-synthesis-reveal.mjs';
import {MAX_BATCH, POOL_LABELS} from './card-synthesis-contract.mjs';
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
const percent = n => pct(1 / n);
const catalogOf = snapshot => ({pools: Object.fromEntries((snapshot?.pools ?? []).map(p => [p.name, p]))});
// Per-result odds shown to the player; Native applies the same configured numbers.
function oddsOf(snapshot, p) {
  const up = p.upgrade, target = up && snapshot.pools.find(x => x.name === up.targetPool), u = up ? up.chanceBasisPoints / 10000 : 0;
  return {upgrade: u, stay: 1 - u, eachStay: (1 - u) / p.poolSize, target, eachUp: target ? u / target.poolSize : 0};
}
const upgradeText = (snapshot, p) => { const o = oddsOf(snapshot, p); return o.target ? `升階機率 ${pct(o.upgrade)}（→ ${o.target.label}）` : '最高階卡池，無升階'; };

export function cardSynthesisSurface(controller) {
  const scene = create('div', 'town-service-scene card-synthesis-scene');
  const frame = roWindow('卡片合成', 'Card Alchemist'); frame.classList.add('card-synthesis-window');
  const tabs = create('div', 'card-synthesis-pools'); tabs.setAttribute('role', 'tablist');
  const rule = create('p', 'card-synthesis-rule');
  const list = create('div', 'card-synthesis-holdings');
  const odds = create('details', 'card-synthesis-odds'); const oddsSummary = create('summary', '', '可能產出與機率'); const oddsList = create('div', 'card-synthesis-odds-list'); odds.append(oddsSummary, oddsList);
  const footer = create('div', 'card-synthesis-footer'), counter = create('span', 'card-synthesis-count'), submit = create('button', 'primary card-synthesis-submit', '合成');
  submit.type = 'button';
  const batchBox = create('div', 'card-synthesis-batch'), batchMinus = create('button', 'card-synthesis-step', '−'), batchValue = create('span', 'card-synthesis-batch-value'), batchPlus = create('button', 'card-synthesis-step', '＋');
  const autofill = create('button', 'card-synthesis-autofill', '自動放入');
  batchMinus.type = batchPlus.type = autofill.type = 'button'; batchMinus.setAttribute('aria-label', '減少合成次數'); batchPlus.setAttribute('aria-label', '增加合成次數');
  batchBox.append(create('span', '', '次數'), batchMinus, batchValue, batchPlus, autofill);
  const upgradeRow = create('div', 'card-synthesis-upgrade'), upgradeLabel = create('span', 'card-synthesis-upgrade-text');
  const info = create('button', 'card-synthesis-info', '!'); info.type = 'button'; info.setAttribute('aria-label', '查看升階機率'); info.setAttribute('aria-expanded', 'false');
  const infoPanel = create('div', 'card-synthesis-info-panel'); infoPanel.hidden = true; infoPanel.setAttribute('role', 'note');
  upgradeRow.append(upgradeLabel, info);
  const submitBox = create('div', 'card-synthesis-submit-box'); submitBox.append(upgradeRow, submit);
  footer.append(counter, batchBox, submitBox, infoPanel);
  const result = create('div', 'card-synthesis-result'); result.setAttribute('aria-live', 'polite');
  const notice = create('p', 'town-service-notice'); notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite'); notice.tabIndex = 0;
  frame.append(tabs, rule, list, odds, footer, result, notice); scene.append(frame);
  let poolName = controller.pending?.pool || 'NORMAL', chosen = new Map(), active = true, batch = 1, reveal = null, revealed = null;
  const pool = () => controller.snapshot?.pools?.find(p => p.name === poolName);
  const locked = () => controller.busy || controller.checking || Boolean(controller.pending);
  const total = () => [...chosen.values()].reduce((n, q) => n + q, 0);
  const need = () => (pool()?.inputCount ?? 0) * batch;
  const lines = () => [...chosen].filter(([, q]) => q > 0).map(([index, quantity]) => {
    const h = controller.snapshot.holdings.find(x => x.inventoryIndex === index); return {inventoryIndex: index, itemId: h.itemId, quantity};
  });
  const confirmDialog = () => {
    const p = pool(), snapshot = controller.snapshot; if (!p || locked()) return;
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay = create('div', 'town-service-quantity'), form = create('form', 'window town-service-quantity-window'), body = create('div', 'town-service-quantity-body card-synthesis-confirm-body');
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', '確認合成');
    form.append(create('div', 'titlebar', '確認合成'));
    body.append(create('strong', '', `${p.label}：消耗 ${p.inputCount * batch} 張，換 ${batch} 張`));
    const consumed = create('ul', 'card-synthesis-consumed');
    for (const l of lines()) { const view = displayItem({itemId: l.itemId}); const li = create('li'); li.append(itemIcon(view), create('span', '', `${view.name} × ${l.quantity}`)); consumed.append(li); }
    const o = oddsOf(snapshot, p);
    body.append(consumed, create('p', '', `費用：${zeny(p.zenyCost * batch)}（目前 ${zeny(snapshot.zeny)}）`),
      create('p', '', o.target
        ? `每張產出：${pct(o.stay)} 從本池 ${p.poolSize} 種中等機率取得（每種 ${pct(o.eachStay)}）；${pct(o.upgrade)} 升階，從${o.target.label} ${o.target.poolSize} 種中等機率取得（每種 ${pct(o.eachUp)}）。可能抽到與投入相同的卡片。`
        : `每張產出：從本池 ${p.poolSize} 種卡片中等機率取得，每種 ${percent(p.poolSize)}；可能抽到與投入相同的卡片。`));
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
      row.append(create('b', '', p.label), create('span', '', o.target ? `每張產出有 ${pct(o.upgrade)} 升階為${o.target.label.replace('卡池', '卡片')}，升階卡每種 ${pct(o.eachUp)}` : '最高階卡池，無升階'));
      return row;
    }), create('small', '', '機率由伺服器套用，每次合成的每張產出各自獨立判定。'));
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
    if (left > 0) notice.textContent = `可用卡片不足，還差 ${left} 張`;
    paint();
  };
  autofill.addEventListener('click', fill);
  const setBatch = n => { batch = Math.max(1, Math.min(MAX_BATCH, n)); if (total() > need()) chosen = new Map(); paint(); };
  batchMinus.addEventListener('click', () => setBatch(batch - 1));
  batchPlus.addEventListener('click', () => setBatch(batch + 1));
  const paint = () => {
    const snapshot = controller.snapshot, p = pool(), busy = locked();
    tabs.replaceChildren(...(snapshot?.pools ?? []).map(entry => {
      const b = create('button', 'card-synthesis-pool', `${entry.label}（${entry.inputCount} 換 1）`); b.type = 'button'; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(entry.name === poolName)); b.disabled = busy;
      b.dataset.pool = entry.name;
      b.addEventListener('click', () => { poolName = entry.name; chosen = new Map(); result.textContent = ''; paint(); }); return b;
    }));
    frame.dataset.pool = poolName;
    rule.textContent = p ? `每次消耗 ${p.inputCount} 張${p.label}卡片（可混合不同卡片），費用 ${zeny(p.zenyCost)}，從 ${p.poolSize} 種卡片中等機率取得 1 張。` : (snapshot?.consistent === false ? '卡片合成資料尚未就緒。' : '');
    const o = p && oddsOf(snapshot, p);
    oddsSummary.textContent = p ? (o.target ? `可能產出與機率（本池每種 ${pct(o.eachStay)}，升階卡每種 ${pct(o.eachUp)}）` : `可能產出與機率（${p.poolSize} 種，每種 ${percent(p.poolSize)}）`) : '可能產出與機率';
    const oddsRows = (cards, each) => cards.map(id => { const view = displayItem({itemId: id}); const row = create('span', 'card-synthesis-odds-row'); row.append(itemIcon(view), create('span', '', `${view.name}　${pct(each)}`)); return row; });
    if (p && odds.open) oddsList.replaceChildren(create('b', 'card-synthesis-odds-head', `${p.label}（${pct(o.stay)}）`), ...oddsRows(p.cards, o.eachStay),
      ...(o.target ? [create('b', 'card-synthesis-odds-head', `升階：${o.target.label}（${pct(o.upgrade)}）`), ...oddsRows(o.target.cards, o.eachUp)] : []));
    const own = (snapshot?.holdings ?? []).filter(h => h.pool === poolName);
    list.replaceChildren(...own.map(h => {
      const view = displayItem({itemId: h.itemId}), row = create('div', 'card-synthesis-row'), q = chosen.get(h.inventoryIndex) ?? 0;
      const minus = create('button', 'card-synthesis-step', '−'), plus = create('button', 'card-synthesis-step', '＋'), amount = create('span', 'card-synthesis-qty', `${q} / ${h.amount}`);
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', `減少 ${view.name}`); plus.setAttribute('aria-label', `增加 ${view.name}`);
      minus.disabled = busy || q === 0; plus.disabled = busy || !h.synthesisEligible || q >= h.amount || !p || total() >= need();
      minus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q - 1); paint(); });
      plus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q + 1); paint(); });
      const name = create('span', 'card-synthesis-name', view.name);
      if (!h.synthesisEligible) { row.classList.add('card-synthesis-ineligible'); name.append(create('small', 'card-synthesis-reason', ROW_REASONS[h.ineligibilityReason] || reasonText(h.ineligibilityReason))); }
      row.append(itemIcon(view), name, minus, amount, plus); return row;
    }));
    if (!own.length) list.append(create('span', 'town-service-empty', snapshot?.consistent ? '背包中沒有此卡池可用的卡片' : '等待卡片資料'));
    const cost = p ? p.zenyCost * batch : 0;
    counter.textContent = p ? `已選 ${total()} / ${need()} · 費用 ${zeny(cost)}` : '';
    if (p && snapshot && snapshot.zeny < cost) counter.textContent += ` · Zeny 不足`;
    batchValue.textContent = String(batch); batchMinus.disabled = busy || batch <= 1; batchPlus.disabled = busy || batch >= MAX_BATCH; autofill.disabled = busy || !p;
    upgradeLabel.textContent = p ? upgradeText(snapshot, p) : '';
    submit.textContent = batch > 1 ? `合成 ×${batch}` : '合成';
    submit.disabled = busy || !p || !snapshot?.available || total() !== need() || snapshot.zeny < cost;
    submit.title = p && snapshot && snapshot.zeny < cost ? 'Zeny 不足' : '';
  };
  const openReveal = () => {
    if (reveal || !controller.pending?.pool) return;
    revealed = null;
    reveal = new CardSynthesisReveal({host: scene, catalog: catalogOf(controller.snapshot), sourcePool: controller.pending.pool,
      lanes: controller.pending.batchCount || 1, onClose: () => { reveal = null; submit.focus(); }});
  };
  odds.addEventListener('toggle', paint);
  scene.render = (state, snapshot, detail) => {
    if (!active) return; scene.dataset.state = state;
    if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) openReveal();
    if (state === 'CONFIRMED' && detail) {
      result.replaceChildren(...detail.results.map(r => {
        const view = displayItem({itemId: r.itemId}), chip = create('span', 'card-synthesis-result-chip'); chip.dataset.pool = r.pool;
        chip.append(itemIcon(view), create('strong', '', view.name)); if (r.upgraded) chip.append(create('small', 'card-synthesis-up', `升階 · ${POOL_LABELS[r.pool]}`));
        return chip;
      }));
      chosen = new Map(); notice.textContent = '伺服器已確認合成結果，背包與 Zeny 已核對。';
      if (revealed !== detail.commandId) { revealed = detail.commandId; reveal?.land(detail.results); }
    } else if (state === 'REJECTED') { notice.textContent = `合成遭拒絕：${reasonText(detail)}；卡片與 Zeny 未變動。`; reveal?.fail(`${reasonText(detail)}；卡片與 Zeny 未變動。`); }
    else if (state === 'UNCERTAIN') { notice.textContent = '合成結果待確認，點此核對原合成；不會重新送出。'; reveal?.uncertain('結果尚未核對完成，不會重新送出或重新抽取。', check); }
    else if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) notice.textContent = '等待伺服器確認與資料核對';
    else if (snapshot && !snapshot.available) notice.textContent = '請先前往卡片合成服務。';
    else if (state === 'IDLE') notice.textContent = '';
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

