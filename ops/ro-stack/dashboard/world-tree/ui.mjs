// CI-824-TW World Tree shared service window. One shell for every priced-command
// service: selection slot, fee preview, confirm, processing, reveal (skippable) and
// errors. Handlers supply only their own content area and result view.
import {create, roWindow, zeny} from '../krm-frozen-shared.mjs';
import {audioControl} from '../service-audio.mjs';
import {ReasonText} from '../reason-text.generated.mjs';

// The result node is built from the confirmed receipt BEFORE the animation starts.
// Skipping only ends the animation; it can never change or re-request the result.
export function revealResult(host, resultNode, {durationMs = 1800, animate = true, setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
  host.replaceChildren();
  if (!animate || !(durationMs > 0)) { host.append(resultNode); return {skip() {}, done: Promise.resolve('SHOWN')}; }
  const stage = create('button', 'world-tree-reveal');
  stage.type = 'button'; stage.setAttribute('aria-label', '跳過動畫，直接查看結果');
  stage.append(create('span', 'world-tree-reveal-glow'), create('span', 'world-tree-reveal-hint', '點擊跳過'));
  host.append(stage);
  let settled = false, finish;
  const done = new Promise(resolve => { finish = resolve; });
  const show = how => {
    if (settled) return; settled = true; clearTimer(timer);
    stage.remove(); host.append(resultNode); finish(how);
  };
  const timer = setTimer(() => show('PLAYED'), durationMs);
  stage.addEventListener('click', () => show('SKIPPED'));
  return {skip: () => show('SKIPPED'), done};
}

export function serviceSurface(controller, ui, service) {
  // Wording: the handler's own REASONS (if any), else the worldTree scope of reason-text.json; prose stays, a code never shows.
  const reasonText = r => ui.REASONS?.[r] ?? ReasonText.display(r, 'worldTree');
  const scene = create('div', 'town-service-scene world-tree-scene');
  scene.dataset.serviceId = service.serviceId;
  const frame = roWindow(service.title, service.displayName); frame.classList.add('world-tree-window');
  const content = create('div', 'world-tree-content');
  const fee = create('p', 'world-tree-fee');
  const footer = create('div', 'world-tree-footer'), submit = create('button', 'primary world-tree-submit', '確認');
  submit.type = 'button'; footer.append(fee, submit);
  const result = create('div', 'world-tree-result'); result.setAttribute('aria-live', 'polite');
  const notice = create('p', 'town-service-notice world-tree-notice');
  notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite'); notice.tabIndex = 0;
  frame.append(content, footer, result, notice); scene.append(frame, audioControl().node);
  let view = null, active = true, shown = null;
  const locked = () => controller.busy || controller.checking || Boolean(controller.pending);
  const confirmDialog = () => {
    const snapshot = controller.snapshot, selection = view?.selection();
    if (!snapshot || !selection || locked()) return;
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay = create('div', 'town-service-quantity'), form = create('form', 'window town-service-quantity-window');
    const body = create('div', 'town-service-quantity-body');
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', '確認' + service.title);
    form.append(create('div', 'titlebar', '確認' + service.title));
    const summary = view.describe?.(selection);
    if (summary) body.append(summary);
    body.append(create('p', 'world-tree-confirm-fee', `費用：${zeny(snapshot.fee)}（目前 ${zeny(snapshot.zeny)}）`),
      create('p', 'world-tree-confirm-rule', '結果由伺服器決定；送出後不會重複扣款或重新抽取。'));
    const warn = create('p', 'refine-option-warning'); warn.setAttribute('role', 'status');
    const actions = create('div', 'town-service-quantity-actions'), cancel = create('button', '', '返回'), ok = create('button', 'primary', '確定');
    cancel.type = 'button'; ok.type = 'submit';
    cancel.addEventListener('click', () => { overlay.remove(); submit.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault(); if (locked()) return;
      if (controller.snapshot !== snapshot) { overlay.remove(); notice.textContent = reasonText('SERVICE_SELECTION_STALE'); paint(); return; }
      try { if (controller.select(selection) === false) return; overlay.remove(); void controller.submit(); }
      catch (error) { warn.textContent = reasonText(error.message); ok.disabled = true; }
    });
    form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
    actions.append(cancel, ok); body.append(warn); form.append(body, actions); overlay.append(form); scene.append(overlay); ok.focus();
  };
  const paint = () => {
    const snapshot = controller.snapshot, busy = locked();
    view = ui.renderSelection({snapshot, service, locked: busy, onChange: paint});
    content.replaceChildren(view.node);
    fee.textContent = snapshot?.consistent ? `費用：${zeny(snapshot.fee)}　持有：${zeny(snapshot.zeny)}` : '';
    const ready = Boolean(view.selection());
    submit.disabled = busy || !snapshot?.available || !ready || snapshot.zeny < snapshot.fee;
    submit.title = snapshot?.consistent && snapshot.zeny < snapshot.fee ? reasonText('ZENY_INSUFFICIENT') : '';
  };
  const showResult = detail => {
    const receipt = detail?.receipt;
    if (!receipt || shown === receipt.commandId) return;
    shown = receipt.commandId;
    const node = create('div', 'world-tree-result-body');
    node.append(ui.renderResult(receipt));
    const take = create('button', 'world-tree-acknowledge', '收下'); take.type = 'button';
    take.addEventListener('click', () => { shown = null; result.replaceChildren(); controller.acknowledge(); });
    node.append(take);
    revealResult(result, node, {durationMs: ui.REVEAL?.durationMs ?? 0, animate: !detail.replay});
  };
  scene.render = (state, snapshot, detail) => {
    if (!active) return;
    scene.dataset.state = state;
    if (state === 'CONFIRMED') { showResult(detail); notice.textContent = '伺服器已確認結果，背包與 Zeny 已核對。'; }
    else if (state === 'REJECTED') notice.textContent = detail === '讀取逾時，請手動重新讀取' ? detail : `服務遭拒絕：${reasonText(detail)}；物品與 Zeny 未變動。`;
    else if (state === 'CLOSED') notice.textContent = String(detail || '');
    else if (state === 'PENDING_VERIFICATION') notice.textContent = '結果待確認，點此核對原請求；不會重新送出。';
    else if (state === 'CHECKING') notice.textContent = '結果確認中';
    else if (['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'].includes(state)) notice.textContent = '等待伺服器確認與資料核對';
    else if (snapshot && !snapshot.available) notice.textContent = reasonText(snapshot.reason);
    else if (state === 'IDLE') notice.textContent = '';
    paint();
  };
  const check = () => { if (controller.pending) void controller.checkResult(); };
  notice.addEventListener('click', check); notice.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
  submit.addEventListener('click', () => { if (!submit.disabled) confirmDialog(); });
  scene.dispose = () => { active = false; };
  scene.render(controller.state, controller.snapshot, controller.detail);
  return scene;
}
