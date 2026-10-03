import {registerServiceEntry} from './service-entry.mjs';
import {CardSynthesisController} from './card-synthesis-session.mjs';
import {tier1BulkSelection, MAX_BATCH_GROUPS, MAX_LINES} from './card-synthesis-contract.mjs';
import {create, openSurface, closeSurface, roWindow, itemIcon, displayItem, zeny} from './krm-frozen-shared.mjs';
const REASONS = {
  ZENY_INSUFFICIENT: 'Zeny 不足', INVENTORY_FULL: '背包沒有空格', WEIGHT_LIMIT: '負重不足',
  CARD_SYNTHESIS_INPUT_BOUND: '含綁定卡片', CARD_SYNTHESIS_INPUT_RENTAL: '含租賃卡片', CARD_SYNTHESIS_CROSS_POOL: '含其他卡池的卡片',
  CARD_SYNTHESIS_CARD_NOT_OPEN: '含未開放合成的卡片', CARD_SYNTHESIS_INPUT_COUNT_INVALID: '卡片數量不符',
  STALE_INVENTORY_GENERATION: '背包已變動，請重新選擇', CARD_SYNTHESIS_SELECTION_STALE: '資料已更新，請重新選擇',
  CARD_SYNTHESIS_BATCH_INVALID: '合成次數不符', CARD_SYNTHESIS_INPUT_EQUIPPED: '含已裝備的卡片',
  CARD_SYNTHESIS_INPUT_UNTRADEABLE: '含交易限制的卡片',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，請重新讀取',
  CARD_SYNTHESIS_INPUT_INELIGIBLE: '此卡不可作為材料',
};
const reasonText = r => REASONS[r] || r || '';
const percent = (n, chance = 1) => `${(chance * 100 / n).toFixed(n > 100 ? 3 : 2)}%`;
const upgradeText = (snapshot, p) => p.upgrade
  ? `每張 ${p.upgrade.chanceBasisPoints / 100}% 機率升階為${snapshot.pools.find(x => x.name === p.upgrade.targetPool)?.tierLabel}卡；池內各卡等機率。`
  : '本池無升階；池內各卡等機率。';

export function cardSynthesisSurface(controller) {
  const scene = create('div', 'town-service-scene card-synthesis-scene');
  const frame = roWindow('卡片合成', 'Card Alchemist'); frame.classList.add('card-synthesis-window');
  const tabs = create('div', 'card-synthesis-pools'); tabs.setAttribute('role', 'tablist');
  const tier = create('div', 'card-synthesis-tier');
  const rule = create('p', 'card-synthesis-rule');
  const bulk = create('div', 'card-synthesis-bulk'), bulkButton = create('button', 'primary card-synthesis-bulk-button', '一鍵放入全部一階卡'), bulkNote = create('span', 'card-synthesis-bulk-note');
  bulkButton.type = 'button'; bulk.append(bulkButton, bulkNote);
  const list = create('div', 'card-synthesis-holdings');
  const odds = create('details', 'card-synthesis-odds'); const oddsSummary = create('summary', '', '可能產出與機率'); const oddsList = create('div', 'card-synthesis-odds-list'); odds.append(oddsSummary, oddsList);
  const footer = create('div', 'card-synthesis-footer'), counter = create('span', 'card-synthesis-count'), submit = create('button', 'primary card-synthesis-submit', '合成');
  submit.type = 'button'; footer.append(counter, submit);
  const result = create('div', 'card-synthesis-result'); result.setAttribute('aria-live', 'polite');
  const notice = create('p', 'town-service-notice'); notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite'); notice.tabIndex = 0;
  frame.append(tabs, tier, rule, bulk, list, odds, footer, result, notice); scene.append(frame);
  let poolName = controller.pending?.pool || 'NORMAL', chosen = new Map(), active = true;
  const pool = () => controller.snapshot?.pools?.find(p => p.name === poolName);
  const locked = () => controller.busy || controller.checking || Boolean(controller.pending);
  const total = () => [...chosen.values()].reduce((n, q) => n + q, 0);
  // Tier 1 may carry several complete groups in one command; Tier 2/3 are always exactly one group.
  const capacity = p => p.batch ? p.inputCount * MAX_BATCH_GROUPS : p.inputCount;
  const groups = p => p && total() > 0 && total() % p.inputCount === 0 ? total() / p.inputCount : 0;
  const lines = () => [...chosen].filter(([, q]) => q > 0).map(([index, quantity]) => {
    const h = controller.snapshot.holdings.find(x => x.inventoryIndex === index); return {inventoryIndex: index, itemId: h.itemId, quantity};
  });
  const confirmDialog = () => {
    const p = pool(), snapshot = controller.snapshot, count = groups(p); if (!p || !count || locked()) return;
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay = create('div', 'town-service-quantity'), form = create('form', 'window town-service-quantity-window card-synthesis-confirm'), body = create('div', 'town-service-quantity-body');
    const title = count > 1 ? '確認批次合成' : '確認合成';
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', title);
    form.dataset.tier = String(p.tier); form.append(create('div', 'titlebar', title));
    const summary = create('div', 'card-synthesis-confirm-summary');
    summary.append(create('strong', '', `即將消耗 ${total()} 張${p.tierLabel}卡`),
      create('strong', '', `將進行 ${count} 次卡片合成`), create('strong', '', `總費用：${zeny(p.zenyCost * count)}`));
    body.append(create('p', 'card-synthesis-confirm-pool', `${p.tierLabel}｜${p.label}：每 ${p.inputCount} 張換 1 張`), summary);
    const consumed = create('ul', 'card-synthesis-consumed');
    for (const l of lines()) { const view = displayItem({itemId: l.itemId}); const li = create('li'); li.append(itemIcon(view), create('span', '', `${view.name} × ${l.quantity}`)); consumed.append(li); }
    body.append(consumed, create('p', '', `目前 ${zeny(snapshot.zeny)}`),
      create('p', '', upgradeText(snapshot, p)));
    const warn = create('p', 'refine-option-warning'); warn.setAttribute('role', 'status');
    const actions = create('div', 'town-service-quantity-actions'), cancel = create('button', '', '取消'), ok = create('button', 'primary', '確認合成'); cancel.type = 'button'; ok.type = 'submit';
    cancel.addEventListener('click', () => { overlay.remove(); submit.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault(); if (locked()) return;
      if (controller.snapshot !== snapshot) { overlay.remove(); notice.textContent = '資料已更新，請重新選擇卡片。'; paint(); return; }
      try { if (controller.select(poolName, lines(), snapshot.services[0], count) === false) return; overlay.remove(); void controller.submit(); }
      catch (error) { warn.textContent = reasonText(error.message); ok.disabled = true; }
    });
    form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
    actions.append(cancel, ok); body.append(warn); form.append(body, actions); overlay.append(form); scene.append(overlay); ok.focus();
  };
  const paint = () => {
    const snapshot = controller.snapshot, p = pool(), busy = locked();
    tabs.replaceChildren(...(snapshot?.pools ?? []).map(entry => {
      const b = create('button', 'card-synthesis-pool'); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.tier = String(entry.tier);
      b.append(create('b', 'card-synthesis-tier-badge', entry.tierLabel), create('span', '', `${entry.label}（${entry.inputCount} 換 1）`));
      b.setAttribute('aria-selected', String(entry.name === poolName)); b.disabled = busy;
      b.addEventListener('click', () => { poolName = entry.name; chosen = new Map(); result.textContent = ''; paint(); }); return b;
    }));
    frame.dataset.tier = p ? String(p.tier) : '';
    tier.textContent = p ? `目前：${p.tierLabel}卡池｜${p.label}` : '';
    rule.textContent = p ? (p.batch
      ? `每 ${p.inputCount} 張${p.tierLabel}卡（可混合不同卡片）合成 1 次，費用 ${zeny(p.zenyCost)}；一次最多 ${MAX_BATCH_GROUPS} 次，依伺服器卡池及升階規則產出。`
      : `手動選擇 ${p.inputCount} 張${p.tierLabel}卡合成 1 次，費用 ${zeny(p.zenyCost)}，依伺服器卡池及升階規則產出；每次合成都需確認。`)
      : (snapshot?.consistent === false ? '卡片合成資料尚未就緒。' : '');
    if (p) rule.textContent += ` ${upgradeText(snapshot, p)}`;
    bulk.hidden = !p?.batch;
    if (p?.batch) {
      const plan = tier1BulkSelection(snapshot);
      bulkButton.disabled = busy || !snapshot?.available || plan.groups === 0;
      bulkNote.textContent = plan.groups ? `可放入 ${plan.cards} 張（${plan.groups} 次），保留 ${plan.remainder} 張` :
        plan.reason === 'ZENY_INSUFFICIENT' ? 'Zeny 不足一次合成' : `合法一階卡 ${plan.eligible} 張，未滿 ${p.inputCount} 張`;
      if (snapshot?.lockedCount) bulkNote.textContent += `；不可投入卡片 ${snapshot.lockedCount} 張不列入`;
    }
    oddsSummary.textContent = p ? `產出與升階機率（${p.tierLabel}）` : '產出與升階機率';
    if (p && odds.open) {
      const up = p.upgrade && snapshot.pools.find(x => x.name === p.upgrade.targetPool);
      const chance = p.upgrade ? p.upgrade.chanceBasisPoints / 10000 : 0;
      oddsList.replaceChildren(...[{pool: p, chance: 1 - chance}, ...(up ? [{pool: up, chance}] : [])].flatMap(output =>
        output.pool.cards.map(id => { const view = displayItem({itemId: id}); const row = create('span', 'card-synthesis-odds-row');
          row.append(itemIcon(view), create('span', '', `${view.name}（${percent(output.pool.poolSize, output.chance)}）`)); return row; })));
    }
    const own = (snapshot?.holdings ?? []).filter(h => h.pool === poolName && h.synthesisEligible);
    list.replaceChildren(...own.map(h => {
      const view = displayItem({itemId: h.itemId}), row = create('div', 'card-synthesis-row'), q = chosen.get(h.inventoryIndex) ?? 0;
      if (h.protected) row.dataset.protected = 'true';
      const minus = create('button', 'card-synthesis-step', '−'), plus = create('button', 'card-synthesis-step', '＋'), amount = create('span', 'card-synthesis-qty', `${q} / ${h.amount}`);
      minus.type = plus.type = 'button'; minus.setAttribute('aria-label', `減少 ${view.name}`); plus.setAttribute('aria-label', `增加 ${view.name}`);
      minus.disabled = busy || q === 0; plus.disabled = busy || q >= h.amount || !p || total() >= capacity(p) ||
        (q === 0 && lines().length >= MAX_LINES);
      minus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q - 1); paint(); });
      plus.addEventListener('click', () => { chosen.set(h.inventoryIndex, q + 1); paint(); });
      row.append(itemIcon(view), create('span', 'card-synthesis-name', h.protected ? `${view.name}（最愛）` : view.name), minus, amount, plus); return row;
    }));
    if (!own.length) list.append(create('span', 'town-service-empty', snapshot?.consistent ? '背包中沒有此卡池可用的卡片' : '等待卡片資料'));
    const count = groups(p);
    counter.textContent = !p ? '' : p.batch ? `已選 ${total()} 張｜${count ? `${count} 次合成` : `需為 ${p.inputCount} 的倍數`}` : `已選 ${total()} / ${p.inputCount}`;
    submit.textContent = count > 1 ? `合成 ${count} 次` : '合成';
    submit.disabled = busy || !p || !snapshot?.available || !count || snapshot.zeny < p.zenyCost * count;
    submit.title = p && snapshot && count && snapshot.zeny < p.zenyCost * count ? 'Zeny 不足' : '';
  };
  odds.addEventListener('toggle', paint);
  bulkButton.addEventListener('click', () => {
    const p = pool(); if (!p?.batch || locked()) return;
    const plan = tier1BulkSelection(controller.snapshot); if (!plan.groups) return;
    chosen = new Map(plan.lines.map(l => [l.inventoryIndex, l.quantity])); result.textContent = '';
    notice.textContent = `已放入 ${plan.cards} 張一階卡，共 ${plan.groups} 次合成；未滿 ${p.inputCount} 張的 ${plan.remainder} 張保留在背包。`;
    paint(); submit.focus();
  });
  scene.render = (state, snapshot, detail) => {
    if (!active) return; scene.dataset.state = state;
    if (state === 'CONFIRMED' && detail) {
      result.replaceChildren(create('strong', '', detail.results.length > 1 ? `取得 ${detail.results.length} 張：` : '取得：'),
        ...detail.results.map(res => { const view = displayItem({itemId: res.itemId}); const chip = create('span', 'card-synthesis-result-card');
          chip.dataset.pool = res.pool; chip.dataset.upgraded = String(res.upgraded);
          chip.append(itemIcon(view), create('span', '', `${view.name}${res.upgraded ? '（升階）' : ''}`)); return chip; }));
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

