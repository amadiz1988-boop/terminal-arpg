// G8L-108 World Tree job change surface. Presentation only: legal branches, thresholds,
// eligibility and the job change itself come from Native receipts and accepted live fields.
import {registerServiceEntry} from './service-entry.mjs';
import {serviceRequest, serviceCommandScope} from './service-entry-session.mjs';
import {jobChangeCatalogCurrent} from './job-change-contract.mjs';
import {commandResults, waitJoinPastDeadline} from './command-wait.mjs';
import {JobChangeSession} from './job-change-session.mjs?v=g108-v3';
import {create, openSurface, closeSurface, roWindow} from './krm-frozen-shared.mjs';
import {valkyrieStage} from './valkyrie-film.mjs';
import {ReasonText} from './reason-text.generated.mjs';

export const JOB_NAMES = Object.freeze({
  // job-table:begin names
  0: '初心者',
  1: '劍士',
  2: '魔法師',
  3: '弓箭手',
  4: '服事',
  5: '商人',
  6: '盜賊',
  7: '騎士',
  8: '祭司',
  9: '巫師',
  10: '鐵匠',
  11: '獵人',
  12: '刺客',
  13: '騎士',
  14: '十字軍',
  15: '武道家',
  16: '賢者',
  17: '流氓',
  18: '鍊金術師',
  19: '吟遊詩人',
  20: '舞孃',
  21: '十字軍',
  23: '超級初心者',
  24: '神槍手',
  25: '忍者',
  4001: '進階初學者',
  4002: '進階劍士',
  4003: '進階魔法師',
  4004: '進階弓箭手',
  4005: '進階服事',
  4006: '進階商人',
  4007: '進階盜賊',
  4008: '騎士領主',
  4009: '神官',
  4010: '超魔導師',
  4011: '神工匠',
  4012: '神射手',
  4013: '十字刺客',
  4014: '騎士領主',
  4015: '聖殿十字軍',
  4016: '武術宗師',
  4017: '智者',
  4018: '神行太保',
  4019: '創造者',
  4020: '搞笑藝人',
  4021: '冷豔舞姬',
  4022: '聖殿十字軍',
  4046: '跆拳',
  4047: '拳聖',
  4049: '悟靈士',
  4054: '盧恩騎士',
  4055: '咒術士',
  4056: '遊俠',
  4057: '大主教',
  4058: '機械工匠',
  4059: '十字斬首者',
  4060: '盧恩騎士',
  4061: '咒術士',
  4062: '遊俠',
  4063: '大主教',
  4064: '機械工匠',
  4065: '十字斬首者',
  4066: '皇家禁衛隊',
  4067: '妖術師',
  4068: '宮廷樂師',
  4069: '浪姬舞者',
  4070: '修羅',
  4071: '基因學者',
  4072: '魅影追蹤者',
  4073: '皇家禁衛隊',
  4074: '妖術師',
  4075: '宮廷樂師',
  4076: '浪姬舞者',
  4077: '修羅',
  4078: '基因學者',
  4079: '魅影追蹤者',
  4080: '盧恩騎士',
  4081: '盧恩騎士',
  4082: '皇家禁衛隊',
  4083: '皇家禁衛隊',
  4084: '遊俠',
  4085: '遊俠',
  4086: '機械工匠',
  4087: '機械工匠',
  // job-table:end names
});
export const jobName = id => id == null ? '讀取中' : JOB_NAMES[id] ?? `職業 ${id}`;
const reasonText = r => ReasonText.known(r, 'jobChange') ?? '轉職未完成，職業沒有變更';

// Level gaps and the remaining point blocker come from Native.
export function levelGaps(snapshot) {
  const rows = [];
  for (const [label, current, required] of [['Base Lv', snapshot?.baseLevel, snapshot?.requiredBaseLv], ['Job Lv', snapshot?.jobLevel, snapshot?.requiredJobLv]])
    if (Number.isSafeInteger(current) && Number.isSafeInteger(required) && current < required)
      rows.push({label, current, required, text: `${label} 還需要 ${required - current} 級`});
  return rows;
}

export function jobChangeSurface(snapshot, session) {
  const scene = create('div', 'town-service-scene job-change-scene');
  const frame = roWindow('轉職', '轉職導師'); frame.classList.add('job-change-service-window');
  const stats = create('dl', 'job-change-stats');
  const body = create('div', 'job-change-body');
  const footer = create('div', 'job-change-footer'), confirm = create('button', 'primary job-change-confirm', '轉職');
  confirm.type = 'button'; confirm.disabled = true; footer.append(confirm);
  const notice = create('p', 'town-service-notice'); notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite');
  frame.append(stats, body, footer, notice); scene.append(frame);
  const film = valkyrieStage(scene);
  let chosen = null, done = false, alive = true, success = null, observer = null;
  const results = session.results ?? commandResults();
  const stat = (term, value) => { const row = create('div', 'job-change-stat'); row.append(create('dt', '', term), create('dd', '', value)); return row; };
  const showStats = (job, base, level) => stats.replaceChildren(stat('目前職業', jobName(job)), stat('Base Lv', String(base)), stat('Job Lv', String(level)));
  showStats(snapshot?.currentJob, snapshot?.baseLevel ?? '—', snapshot?.jobLevel ?? '—');
  const paintChoices = () => {
    body.replaceChildren(); footer.hidden = true; confirm.disabled = true;
    if (!snapshot?.consistent) { body.append(create('p', 'job-change-empty', '轉職資料尚未就緒，請重新開啟轉職服務。')); return; }
    if (!snapshot.available) { body.append(create('p', 'job-change-empty', '轉職服務尚未開放。')); return; }
    if (!snapshot.options.length) {
      if (snapshot.reason === 'NO_NEXT_JOB') { body.append(create('p', 'job-change-empty', '目前職業尚無可轉職職業。')); return; }
      const gaps = levelGaps(snapshot), list = create('ul', 'job-change-gaps');
      for (const gap of gaps) {
        const li = create('li'); li.append(create('strong', '', gap.text), create('span', '', `目前 ${gap.current}／需要 ${gap.required}`)); list.append(li);
      }
      for (const text of snapshot.missing) if (!gaps.some(gap => gap.text === text)) list.append(create('li', '', text));
      body.append(create('p', 'job-change-heading', '尚未符合轉職條件'), list); return;
    }
    body.append(create('p', 'job-change-heading', '選擇下一個職業'));
    const choices = create('div', 'job-change-choices'); choices.setAttribute('role', 'radiogroup'); choices.setAttribute('aria-label', '可轉職的職業');
    for (const option of snapshot.options) {
      const b = create('button', 'job-change-choice', option.displayNameZh); b.type = 'button';
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(chosen === option.nextJob)); b.dataset.nextJob = String(option.nextJob);
      b.addEventListener('click', () => { if (session.busy || done || !snapshot.consistent) return; chosen = option.nextJob; paintChoices(); });
      choices.append(b);
    }
    body.append(choices); footer.hidden = false;
    confirm.disabled = session.busy || done || chosen === null;
  };
  const invalidate = () => {
    if (!snapshot?.consistent || done) return;
    snapshot = {...snapshot, consistent: false, available: false}; chosen = null;
    scene.querySelector('.town-service-quantity')?.remove(); confirm.disabled = true;
    paintChoices(); notice.textContent = '轉職資料已變更，請重新開啟轉職服務。';
  };
  const observe = () => {
    observer?.abort(); observer = null;
    if (!snapshot?.entryCommandId || !results?.waitJoin) return;
    const scope = serviceCommandScope(); observer = scope;
    // Existing bus only: one cancellable observer while the window is open, no extra channel/timer.
    void waitJoinPastDeadline(results, snapshot.entryCommandId, (_command, live) => {
      if (!alive || !scope.isCurrent()) { scope.abort(); return false; }
      if (success && live?.gone !== true && live?.job === success.resultingJobId &&
          Array.isArray(live.lv) && live.lv.length === 2 && live.lv.every(n => Number.isSafeInteger(n) && n > 0))
        showStats(live.job, live.lv[0], live.lv[1]);
      else if (!done && !jobChangeCatalogCurrent(snapshot, live)) invalidate();
      return false; // observe each accepted field update until dispose/setSnapshot aborts
    }, {charId: snapshot.charId, timeoutMs: null, signal: scope.signal});
  };
  scene.setSnapshot=fresh=>{snapshot=fresh;chosen=null;showStats(snapshot?.currentJob,snapshot?.baseLevel??'—',snapshot?.jobLevel??'—');paintChoices();observe();};
  const dialog = () => {
    if (!snapshot?.consistent || !snapshot.available || !jobChangeCatalogCurrent(snapshot, results?.live?.(snapshot.charId))) { invalidate(); return; }
    const option = snapshot.options.find(o => o.nextJob === chosen); if (!option || session.busy || done) return;
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay = create('div', 'town-service-quantity'), form = create('form', 'window town-service-quantity-window job-change-confirm-dialog'), inner = create('div', 'town-service-quantity-body');
    form.setAttribute('role', 'dialog'); form.setAttribute('aria-modal', 'true'); form.setAttribute('aria-label', '確認轉職');
    form.append(create('div', 'titlebar', '確認轉職'));
    inner.append(create('strong', '', `${jobName(snapshot.currentJob)} → ${option.displayNameZh}`), create('p', '', '確認後立即轉職，無法復原。'));
    const actions = create('div', 'town-service-quantity-actions'), cancel = create('button', '', '取消'), ok = create('button', 'primary', '確認轉職');
    cancel.type = 'button'; ok.type = 'submit';
    cancel.addEventListener('click', () => { overlay.remove(); confirm.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault(); ok.disabled = true; overlay.remove();
      if (!alive || done || session.busy || !snapshot?.consistent || !snapshot.available ||
          !jobChangeCatalogCurrent(snapshot, results?.live?.(snapshot.charId)) ||
          !snapshot.options.some(row => row.nextJob === option.nextJob)) { invalidate(); return; }
      void session.confirm(snapshot, option.nextJob);
    });
    form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
    actions.append(cancel, ok); form.append(inner, actions); overlay.append(form); scene.append(overlay); ok.focus();
  };
  confirm.addEventListener('click', () => { if (!confirm.disabled) dialog(); });
  scene.render = (state, detail) => {
    if (!alive) return; scene.dataset.state = state;
    if (state === 'CONFIRMED') {
      if (!done && detail.freshTransition) { film.shock(); globalThis.glassMotion?.flood('轉職成功！'); } // G8L-211 glass motion 19
      done = true; success = detail.receipt;
      showStats(success.resultingJobId, detail.live?.lv?.[0] ?? success.baseLevelAfter, detail.live?.lv?.[1] ?? success.jobLevelAfter);
      body.replaceChildren(create('p', 'job-change-success', `轉職成功：${jobName(detail.receipt.resultingJobId)}`)); footer.hidden = true;
      notice.textContent = '伺服器已確認轉職，角色職業已核對。'; return;
    }
    if (state === 'SUBMITTING' || state === 'PENDING_VERIFICATION' || state === 'CHECKING') {
      confirm.disabled = true; notice.textContent = state === 'SUBMITTING' ? '正在送出轉職' : state === 'CHECKING' ? '結果確認中'
        : '等待伺服器確認轉職結果；不會重複送出。';
      body.querySelectorAll('button').forEach(b => { b.disabled = true; }); return;
    }
    if (state === 'CLOSED') { notice.textContent = String(detail || ''); chosen = null; paintChoices(); return; }
    if (state === 'REJECTED') {
      const reason = detail?.reasonCode ?? detail?.reason;
      if (reason === 'JOB_CHANGE_CURRENT_JOB_CHANGED' || reason === 'JOB_CHANGE_SELECTION_STALE') invalidate();
      notice.textContent = `轉職未完成：${reasonText(reason)}`; chosen = null; paintChoices(); return;
    }
    paintChoices();
  };
  scene.dispose = () => { alive = false; observer?.abort(); observer = null; film.dispose(); };
  paintChoices(); observe(); return scene;
}

export function mountJobChange({storage = globalThis.localStorage} = {}) {
  let scene = null;
  const session = new JobChangeSession({request: serviceRequest, storage, update: (state, detail) => {
    if (scene?.isConnected) scene.render(state, detail);
    if (state === 'CONFIRMED' && detail.freshTransition)
      document.dispatchEvent(new CustomEvent('ro-job-change-readback', {detail}));
  }});
  registerServiceEntry('JOB_CHANGE', {preview:true,close: () => { session.detach(); scene?.dispose(); closeSurface(); scene = null; }, mount: ({host, snapshot, isCurrent,pending=false}) => {
    if (!isCurrent()) return;
    scene = jobChangeSurface(snapshot, session); openSurface(scene, host);
    // A persisted intent (reload, lost response) is re-read by its original command id only.
    const activate=fresh=>{scene.setSnapshot(fresh);
      if (fresh?.charId && storage.getItem(`job-change-pending-${fresh.charId}`)) void session.confirm(fresh, null);};
    if(pending)return activate;activate(snapshot);
  }});
}
if (typeof document !== 'undefined') mountJobChange();
