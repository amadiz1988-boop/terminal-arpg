// G8L-108 World Tree job change surface. Presentation only: legal branches, thresholds,
// eligibility and the job change itself come from Native receipts and readback.
import {registerServiceEntry} from './service-entry.mjs';
import {serviceRequest} from './service-entry-session.mjs';
import {JobChangeSession} from './job-change-session.mjs?v=g108-v3';
import {create, openSurface, closeSurface, roWindow} from './krm-frozen-shared.mjs';
import {valkyrieStage} from './valkyrie-film.mjs';

export const JOB_NAMES = Object.freeze({0: '初心者', 1: '劍士', 2: '魔法師', 3: '弓箭手', 4: '服事', 5: '商人', 6: '盜賊',
  7: '騎士', 8: '祭司', 9: '巫師', 10: '鐵匠', 11: '獵人', 12: '刺客', 14: '十字軍', 15: '武道家', 16: '賢者',
  17: '流氓', 18: '鍊金術師', 19: '吟遊詩人', 20: '舞孃'});
export const jobName = id => id == null ? '讀取中' : JOB_NAMES[id] ?? `職業 ${id}`;
const REASONS = {
  JOB_CHANGE_SKILL_POINTS_UNSPENT: '請先使用剩餘技能點數，再進行轉職',
  JOB_CHANGE_BASE_LEVEL_REQUIRED: 'Base Lv 未達轉職等級', JOB_CHANGE_JOB_LEVEL_REQUIRED: 'Job Lv 未達轉職等級',
  JOB_CHANGE_CURRENT_JOB_CHANGED: '角色職業已變更，請重新開啟轉職服務', JOB_CHANGE_BRANCH_INVALID: '目前職業不能轉為此職業',
  JOB_CHANGE_SELECTION_STALE: '資料已更新，請重新開啟轉職服務', JOB_CHANGE_SERVICE_UNAVAILABLE: '轉職服務目前無法使用',
  JOB_CHANGE_RULES_UNCONFIRMED: '轉職服務尚未開放', JOB_CHANGE_READBACK_UNAVAILABLE: '角色資料同步中，請稍後再試',
};
const reasonText = r => REASONS[r] || '轉職未完成，職業沒有變更';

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
  let chosen = null, done = false, alive = true;
  const stat = (term, value) => { const row = create('div', 'job-change-stat'); row.append(create('dt', '', term), create('dd', '', value)); return row; };
  const showStats = (job, base, level) => stats.replaceChildren(stat('目前職業', jobName(job)), stat('Base Lv', String(base)), stat('Job Lv', String(level)));
  showStats(snapshot?.currentJob, snapshot?.baseLevel ?? '—', snapshot?.jobLevel ?? '—');
  const paintChoices = () => {
    body.replaceChildren(); footer.hidden = true;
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
      b.addEventListener('click', () => { if (session.busy || done) return; chosen = option.nextJob; paintChoices(); });
      choices.append(b);
    }
    body.append(choices); footer.hidden = false;
    confirm.disabled = session.busy || done || chosen === null;
  };
  scene.setSnapshot=fresh=>{snapshot=fresh;chosen=null;showStats(snapshot?.currentJob,snapshot?.baseLevel??'—',snapshot?.jobLevel??'—');paintChoices();};
  const dialog = () => {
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
      void session.confirm(snapshot, option.nextJob);
    });
    form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel.click(); } });
    actions.append(cancel, ok); form.append(inner, actions); overlay.append(form); scene.append(overlay); ok.focus();
  };
  confirm.addEventListener('click', () => { if (!confirm.disabled) dialog(); });
  scene.render = (state, detail) => {
    if (!alive) return; scene.dataset.state = state;
    if (state === 'CONFIRMED') {
      if (!done) film.shock();
      done = true; const character = detail?.readback?.character;
      showStats(detail.receipt.resultingJobId, character?.baseLevel ?? detail.receipt.baseLevelAfter, character?.jobLevel ?? detail.receipt.jobLevelAfter);
      body.replaceChildren(create('p', 'job-change-success', `轉職成功：${jobName(detail.receipt.resultingJobId)}`)); footer.hidden = true;
      notice.textContent = '伺服器已確認轉職，角色職業已核對。'; return;
    }
    if (state === 'SUBMITTING' || state === 'PENDING_VERIFICATION' || state === 'CHECKING') {
      confirm.disabled = true; notice.textContent = state === 'SUBMITTING' ? '正在送出轉職' : state === 'CHECKING' ? '結果確認中'
        : '等待伺服器確認轉職結果；不會重複送出。';
      body.querySelectorAll('button').forEach(b => { b.disabled = true; }); return;
    }
    if (state === 'CLOSED') { notice.textContent = String(detail || ''); chosen = null; paintChoices(); return; }
    if (state === 'REJECTED') { notice.textContent = `轉職未完成：${reasonText(detail?.reasonCode ?? detail?.reason)}`; chosen = null; paintChoices(); return; }
    paintChoices();
  };
  scene.dispose = () => { alive = false; film.dispose(); };
  paintChoices(); return scene;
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
