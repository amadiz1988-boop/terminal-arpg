import {registerServiceEntry} from './service-entry.mjs';
import {CardSynthesisController} from './card-synthesis-session.mjs';
import {create, openSurface, closeSurface, roWindow, itemIcon, displayItem, zeny} from './krm-frozen-shared.mjs';
const REASONS = {
  ZENY_INSUFFICIENT: 'Zeny 不足', INVENTORY_FULL: '背包沒有空格', WEIGHT_LIMIT: '負重不足',
  CARD_SYNTHESIS_INPUT_BOUND: '含綁定卡片', CARD_SYNTHESIS_INPUT_RENTAL: '含租賃卡片', CARD_SYNTHESIS_CROSS_POOL: '含其他卡池的卡片',
  CARD_SYNTHESIS_INPUT_UNTRADEABLE: '含交易限制的卡片',
  CARD_SYNTHESIS_CARD_NOT_OPEN: '含未開放合成的卡片', CARD_SYNTHESIS_INPUT_COUNT_INVALID: '卡片數量不符',
  STALE_INVENTORY_GENERATION: '背包已變動，請重新選擇', CARD_SYNTHESIS_SELECTION_STALE: '資料已更新，請重新選擇',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可合成', CARD_SYNTHESIS_INPUT_INELIGIBLE: '此卡不可作為材料',
};
const reasonText = r => REASONS[r] || r || '';
const ROW_REASONS = {CARD_SYNTHESIS_INPUT_BOUND: '已綁定，不可作為材料', CARD_SYNTHESIS_INPUT_RENTAL: '租賃道具，不可作為材料',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可作為材料'};
const percent = n => `${(100 / n).toFixed(n > 100 ? 3 : 2)}%`;

export function cardSynthesisSurface(controller) {
  const scene = create('div', 'town-service-scene card-synthesis-scene');
  const frame = roWindow('卡片合成', 'Card Alchemist'); frame.classList.add('card-synthesis-window');
  const tabs = create('div', 'card-synthesis-pools'); tabs.setAttribute('role', 'tablist');
  const rule = create('p', 'card-synthesis-rule');
  const list = create('div', 'card-synthesis-holdings');
  const odds = create('details', 'card-synthesis-odds'); const oddsSummary = create('summary', '', '可能產出與機率'); const oddsList = create('div', 'card-synthesis-odds-list'); odds.append(oddsSummary, oddsList);
  const footer = create('div', 'card-synthesis-footer'), counter = create('span', 'card-synthesis-count'), submit = create('button', 'primary card-synthesis-submit', '合成');
  submit.type = 'button'; footer.append(counter, submit);
  const result = create('div', 'card-synthesis-result'); result.setAttribute('aria-live', 'polite');
  const notice = create('p', 'town-service-notice'); notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite'); notice.tabIndex = 0;
  frame.append(tabs, rule, list, odds, footer, result, notice); scene.append(frame);
  let poolName = controller.pending?.pool || 'NORMAL', chosen = new Map(), active = true;
  const pool = () => controller.snapshot?.pools?.find(p => p.name === poolName);
  const locked = () => controller.busy || controller.checking || Boolean(controller.pending);
  const total = () => [...chosen.values()].reduce((n, q) => n + q, 0);
  const lines = () => [...chosen].filter(([, q]) => q > 0).map(([index, quantity]) => {
    const h = controller.snapshot.holdings.find(x => x.inventoryIndex === index); return {inventoryIndex: index, itemId: h.itemId, quantity};
  });
  const confirmDialog = () => {
    const p = pool(), snapshot = controller.snapshot; if (!p || locked()) return;
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay = create('div', 'town-service-quantity'), form = create('form', 'window town-service-quantity-window'), body = create('div', 'town-service-quantity-body card-synthesis-confirm-body');
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', '確認合成');
    form.append(create('div', 'titlebar', '確認合成'));
    body.append(create('strong', '', `${p.label}：消耗 ${p.inputCount} 張，換 1 張`));
    const consumed = create('ul', 'card-synthesis-consumed');
    for (const l of lines()) { const view = displayItem({itemId: l.itemId}); const li = create('li'); li.append(itemIcon(view), create('span', '', `${view.name} × ${l.quantity}`)); consumed.append(li); }
    body.append(consumed, create('p', '', `費用：${zeny(p.zenyCost)}（目前 ${zeny(snapshot.zeny)}）`),
      create('p', '', `從本池 ${p.poolSize} 種卡片中等機率取得 1 張，每種 ${percent(p.poolSize)}；可能抽到與投入相同的卡片。`));
    const warn = create('p', 'refine-option-warning'); warn.setAttribute('role', 'status');
    const actions = create('div', 'town-service-quantity-actions'), cancel = create('button', '', '返回'), ok = create('button', 'primary', '確定合成'); cancel.type = 'button'; ok.type = 'submit';
    cancel.addEventListener('click', () => { overlay.remove(); submit.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault(); if (locked()) return;
      if (controller.snapshot !== snapshot) { overlay.remove(); notice.textContent = '資料已更新，請重新選擇卡片。'; paint(); return; }
      try { if (controller.select(poolName, lines(), snapshot.services[0]) === false) return; overlay.remove(); void controller.submit(); }
      catch (error) { warn.textContent = reasonText(error.message); ok.disabled = true; }
    });
    form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
    actions.append(cancel, ok); body.append(warn); form.append(body, actions); overlay.append(form); scene.append(overlay); ok.focus();
  };
  const paint = () => {
    const snapshot = controller.snapshot, p = pool(), busy = locked();
    tabs.replaceChildren(...(snapshot?.pools ?? []).map(entry => {
      const b = create('button', 'card-synthesis-pool', `${entry.label}（${entry.inputCount} 換 1）`); b.type = 'button'; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(entry.name === poolName)); b.disabled = busy;
      b.addEventListener('click', () => { poolName = entry.name; chosen = new Map(); result.textContent = ''; paint(); }); return b;
    }));
    rule.textContent = p ? `消耗 ${p.inputCount} 張${p.label}卡片（可混合不同卡片），費用 ${zeny(p.zenyCost)}，從 ${p.poolSize} 種卡片中等機率取得 1 張。` : (snapshot?.consistent === false ? '卡片合成資料尚未就緒。' : '');
    oddsSummary.textContent = p ? `可能產出與機率（${p.poolSize} 種，每種 ${percent(p.poolSize)}）` : '可能產出與機率';
    if (p && odds.open) oddsList.replaceChildren(...p.cards.map(id => { const view = displayItem({itemId: id}); const row = create('span', 'card-synthesis-odds-row'); row.append(itemIcon(view), create('span', '', view.name)); return row; }));
    const own = (snapshot?.holdings ?? []).filter(h => h.pool === poolName);
    list.replaceChildren(...own.map(h => {
      const view = displayItem({itemId: h.itemId}), row = create('div', 'card-synthesis-row'), q = chosen.get(h.inventoryIndex) ?? 0;
      const minus = create('button', 'card-synthesis-step', '−'), plus = create('button', 'card-synthesis-step', '＋'), amount = create('span', 'card-synthesis-qty', `${q} / ${h.amount}`);
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', `減少 ${view.name}`); plus.setAttribute('aria-label', `增加 ${view.name}`);
      minus.disabled = busy || q === 0; plus.disabled = busy || !h.synthesisEligible || q >= h.amount || !p || total() >= p.inputCount;
      minus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q - 1); paint(); });
      plus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q + 1); paint(); });
      const name = create('span', 'card-synthesis-name', view.name);
      if (!h.synthesisEligible) { row.classList.add('card-synthesis-ineligible'); name.append(create('small', 'card-synthesis-reason', ROW_REASONS[h.ineligibilityReason] || reasonText(h.ineligibilityReason))); }
      row.append(itemIcon(view), name, minus, amount, plus); return row;
    }));
    if (!own.length) list.append(create('span', 'town-service-empty', snapshot?.consistent ? '背包中沒有此卡池可用的卡片' : '等待卡片資料'));
    counter.textContent = p ? `已選 ${total()} / ${p.inputCount}` : '';
    if (p && snapshot && snapshot.zeny < p.zenyCost) counter.textContent += ` · Zeny 不足（需 ${zeny(p.zenyCost)}）`;
    submit.disabled = busy || !p || !snapshot?.available || total() !== p.inputCount || snapshot.zeny < p.zenyCost;
    submit.title = p && snapshot && snapshot.zeny < p.zenyCost ? 'Zeny 不足' : '';
  };
  odds.addEventListener('toggle', paint);
  scene.render = (state, snapshot, detail) => {
    if (!active) return; scene.dataset.state = state;
    if (state === 'CONFIRMED' && detail) {
      const view = displayItem({itemId: detail.resultItemId}); result.replaceChildren(itemIcon(view), create('strong', '', `取得：${view.name}`));
      chosen = new Map(); notice.textContent = '伺服器已確認合成結果，背包與 Zeny 已核對。';
    } else if (state === 'REJECTED') notice.textContent = `合成遭拒絕：${reasonText(detail)}；卡片與 Zeny 未變動。`;
    else if (state === 'UNCERTAIN') notice.textContent = '合成結果待確認，點此核對原合成；不會重新送出。';
    else if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) notice.textContent = '等待伺服器確認與資料核對';
    else if (snapshot && !snapshot.available) notice.textContent = '請先前往卡片合成服務。';
    else if (state === 'IDLE') notice.textContent = '';
    paint();
  };
  const check = () => { if (controller.pending) void controller.checkResult(); };
  notice.addEventListener('click', check); notice.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
  submit.addEventListener('click', () => { if (!submit.disabled) confirmDialog(); });
  scene.dispose = () => { active = false; };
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

