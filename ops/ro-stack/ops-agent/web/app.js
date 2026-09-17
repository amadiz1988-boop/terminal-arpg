const stateLabels = {
  healthy: '正常',
  degraded: '降級',
  unreachable: '無法連線',
  stopped: '已停止',
  starting: '啟動中',
  stopping: '停止中',
  quarantined: '已隔離',
  unknown: '證據不足',
};

const activityLabels = {
  grinding: '掛機中',
  questing: '任務中',
  idle: '待機中',
  stopped: '已停止',
  unknown: '無法判斷',
};

const activityDetailLabels = {
  attack: '戰鬥',
  route: '移動',
  items_take: '拾取',
  sellAuto: '販售',
  buyAuto: '購買補給',
  storageAuto: '倉庫整理',
  manual: '手動待機',
};

const serviceLabels = {
  'ops-agent': '管理監控服務',
  'ops-admin-tunnel': '管理後台外網入口',
  dashboard: '玩家 Dashboard',
  'cloudflare-tunnel': 'Cloudflare 公開入口',
  mariadb: 'MariaDB',
  'login-server': '登入伺服器',
  'char-server': '角色伺服器',
  'map-server': '地圖伺服器',
};

const reasonLabels = {
  STALE_HEARTBEAT: '角色程式仍在運行，但已停止回報狀態',
  OWNERSHIP_CONFLICT: '角色同時被兩個執行器控制',
  EVIDENCE_INSUFFICIENT: '無法確認角色程式是否仍在運行',
};

const recommendationLabels = {
  STALE_HEARTBEAT: '先查看最近事故；持續超過一分鐘時再重新啟動該角色執行器。',
  OWNERSHIP_CONFLICT: '暫停操作並解除重複控制，避免角色重複登入。',
  EVIDENCE_INSUFFICIENT: '重新更新一次；狀態仍不明時查看主機程序。',
};

const actionErrorLabels = {
  ACTION_IN_PROGRESS: '這個角色已有下線操作正在進行。',
  CONFIRMATION_MISMATCH: '角色名稱確認不一致，請重新整理後再試。',
  PROCESS_EVIDENCE_INSUFFICIENT: '目前無法安全確認角色程序，操作已取消。',
  PROCESS_IDENTITY_MISMATCH: '程序身分不一致，操作已取消。',
  PROCESS_NOT_RUNNING: '角色已經離線。',
  STALE_REVISION: '角色狀態已改變，請重新整理後再試。',
  STOP_NOT_ALLOWED: '目前角色狀態不允許從管理頁下線。',
  TARGET_NOT_FOUND: '找不到指定角色，請重新整理。',
};

const nodes = Object.fromEntries(
  [
    'healthBanner',
    'overallStatus',
    'refreshButton',
    'healthyCount',
    'issueCount',
    'activeCharacterCount',
    'characterIssueCount',
    'characterRecordSummary',
    'toggleStoppedButton',
    'logoutButton',
    'serviceObservedAt',
    'serviceList',
    'characterSearch',
    'characterEmpty',
    'characterList',
    'incidentEmpty',
    'incidentList',
    'incidentDetail',
    'lastUpdated',
    'stackOperationState',
    'stackActionStatus',
    'stackStartButton',
    'stackStopButton',
    'stackRestartButton',
  ].map((id) => [id, document.getElementById(id)]),
);

let characters = [];
let showStopped = false;

const stackOperationLabels = {
  idle: '待命',
  starting: '啟動中',
  stopping: '停止中',
  restarting: '重新啟動中',
};

const stackActionLabels = {
  start: '啟動遊戲伺服器',
  stop: '停止遊戲伺服器',
  restart: '重新啟動遊戲伺服器',
};

const stackResultLabels = {
  confirmed: '完成',
  accepted: '進行中',
  rejected: '已拒絕',
  failed: '失敗',
  timeout: '逾時',
};

const stackStageLabels = {
  stop: '停止階段',
  start: '啟動階段',
  verify: '健康驗證階段',
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function formatTime(value) {
  if (!value) return '無資料';
  const date = new Date(value);
  return Number.isFinite(date.valueOf())
    ? new Intl.DateTimeFormat('zh-TW', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(date)
    : '無資料';
}

function formatAge(value) {
  if (!value) return '尚無資料';
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return '尚無資料';
  const seconds = Math.max(0, Math.floor((Date.now() - date.valueOf()) / 1000));
  if (seconds < 60) return `${seconds} 秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  return formatTime(value);
}

function formatDaysSince(value) {
  if (!value) return '尚無資料';
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return '尚無資料';
  const days = Math.floor(Math.max(0, Date.now() - date.valueOf()) / 86_400_000);
  return days < 1 ? '未滿 1 天' : `${days} 天`;
}

function compactFact(label, value, title = '') {
  const fact = element('span', 'compact-fact');
  fact.append(element('small', '', label), element('strong', '', value));
  if (title) fact.title = title;
  return fact;
}

function oldestFirstValue(value) {
  if (!value) return Number.MIN_SAFE_INTEGER;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.MIN_SAFE_INTEGER;
}

function compareCharacters(left, right) {
  const stoppedOrder =
    Number(left.lifecycle === 'stopped') - Number(right.lifecycle === 'stopped');
  if (stoppedOrder) return stoppedOrder;
  const webLoginOrder =
    oldestFirstValue(left.lastWebLoginAt) - oldestFirstValue(right.lastWebLoginAt);
  if (webLoginOrder) return webLoginOrder;
  const value =
    oldestFirstValue(left.lastCombatAt) - oldestFirstValue(right.lastCombatAt);
  return Number.isFinite(value) ? value : Number.MIN_SAFE_INTEGER;
}

async function getJson(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (response.status === 401) {
    location.replace('/');
    throw new Error('AUTH_REQUIRED');
  }
  if (!response.ok) throw new Error(`${path} HTTP ${response.status}`);
  return await response.json();
}

async function postJson(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 401) {
    location.replace('/');
    throw new Error('AUTH_REQUIRED');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `HTTP_${response.status}`);
  return result;
}

function stateBadge(state) {
  const badge = element('span', 'state-badge', stateLabels[state] ?? state);
  badge.dataset.state = state;
  return badge;
}

function renderServices(services) {
  nodes.serviceList.replaceChildren();
  for (const service of services) {
    const card = element('article', 'service-card');
    card.dataset.state = service.state;
    const row = element('div', 'card-row');
    row.append(
      element('span', 'card-title', serviceLabels[service.serviceId] ?? service.serviceId),
      stateBadge(service.state),
    );
    const meta = element('div', 'meta');
    meta.append(
      element('span', '', service.pid ? `PID ${service.pid}` : 'PID 無資料'),
      element('span', '', service.port ? `Port ${service.port}` : '無固定 Port'),
      element('span', '', `心跳 ${formatTime(service.lastHeartbeatAt)}`),
    );
    card.append(row, meta);
    if (service.lastErrorCode) {
      card.append(element('p', 'reason', `原因：${service.lastErrorCode}`));
    }
    const details = document.createElement('details');
    details.append(element('summary', '', `檢查證據 ${service.evidence.length} 項`));
    const list = element('ul', 'evidence-list');
    for (const item of service.evidence) {
      list.append(
        element(
          'li',
          '',
          `${item.status.toUpperCase()} · ${item.type} · ${item.summary ?? '無摘要'}`,
        ),
      );
    }
    details.append(list);
    card.append(details);
    nodes.serviceList.append(card);
  }
}

function renderCharacters() {
  const query = nodes.characterSearch.value.trim().toLowerCase();
  const visible = characters
    .filter((character) => showStopped || character.lifecycle !== 'stopped')
    .filter((character) =>
      [
        character.accountId,
        character.characterId,
        character.characterName,
        character.map,
        character.provider,
      ]
        .filter((value) => value != null)
        .some((value) => String(value).toLowerCase().includes(query)),
    )
    .sort(
      (left, right) =>
        compareCharacters(left, right) ||
        Number(right.lastErrorCode != null) - Number(left.lastErrorCode != null) ||
        left.accountId - right.accountId,
    );
  nodes.characterList.replaceChildren();
  nodes.characterEmpty.classList.toggle('hidden', visible.length > 0);
  for (const character of visible) {
    const card = element('article', 'character-card');
    card.dataset.issue = String(character.lastErrorCode != null);
    const row = element('div', 'card-row');
    row.append(
      element('span', 'character-id', character.characterName),
      (() => {
        const badge = element(
          'span',
          'state-badge activity-badge',
          activityLabels[character.activity] ?? '無法判斷',
        );
        badge.dataset.state = character.lastErrorCode
          ? 'degraded'
          : character.activity;
        return badge;
      })(),
    );
    const facts = element('div', 'character-facts');
    facts.append(
      compactFact('地圖', character.map ?? '尚無資料'),
      compactFact(
        '未登入 Web',
        formatDaysSince(character.lastWebLoginAt),
        character.lastWebLoginAt ? formatTime(character.lastWebLoginAt) : '',
      ),
      compactFact(
        '最後打怪',
        formatAge(character.lastCombatAt),
        character.lastCombatAt ? formatTime(character.lastCombatAt) : '',
      ),
    );
    card.append(row, facts);
    if (character.lastErrorCode) {
      card.append(
        element(
          'p',
          'reason',
          reasonLabels[character.lastErrorCode] ?? '角色狀態需要人工確認',
        ),
        element(
          'p',
          'recommendation',
          `建議：${recommendationLabels[character.lastErrorCode] ?? '查看事故紀錄與進階資訊。'}`,
        ),
      );
    }
    const details = document.createElement('details');
    details.append(element('summary', '', '進階資訊'));
    const list = element('ul', 'evidence-list');
    list.append(
      element('li', '', `帳號 ${character.accountId}`),
      element('li', '', `角色編號 ${character.characterId}`),
      element('li', '', `角色狀態 ${activityLabels[character.activity] ?? '無法判斷'}`),
      element(
        'li',
        '',
        `目前動作 ${activityDetailLabels[character.activityDetail] ?? character.activityDetail ?? '尚無資料'}`,
      ),
      element('li', '', `最後登入 Web ${formatTime(character.lastWebLoginAt)}`),
      element('li', '', `最後打怪 ${formatTime(character.lastCombatAt)}`),
      element('li', '', `最後回報 ${formatTime(character.lastHeartbeatAt)}`),
      element('li', '', `執行器 ${character.provider}`),
      element('li', '', `技術狀態 ${character.lifecycle}`),
      element('li', '', `錯誤碼 ${character.lastErrorCode ?? '無'}`),
    );
    details.append(list);
    card.append(details);
    if (character.actionAllowed && character.capabilities?.stop) {
      const button = element('button', 'danger-button', '踢下線');
      const status = element('p', 'action-status');
      button.type = 'button';
      button.dataset.opsAction = 'stop-character';
      button.addEventListener('click', async () => {
        const confirmed = window.confirm(
          `確定要讓「${character.characterName}」下線嗎？\n\n這會停止該角色的自動執行器，不會刪除角色資料。`,
        );
        if (!confirmed) return;
        button.disabled = true;
        button.textContent = '下線處理中';
        status.textContent = '正在確認角色程序並停止自動執行器。';
        try {
          await postJson(`/api/v1/characters/${character.accountId}/stop`, {
            characterId: character.characterId,
            expectedRevision: character.revision,
            confirmation: character.characterName,
          });
          button.textContent = '已踢下線';
          status.textContent = '角色已離線，角色資料保留。';
          await new Promise((resolve) => setTimeout(resolve, 300));
          await refresh();
        } catch (error) {
          button.disabled = false;
          button.textContent = '踢下線';
          status.textContent =
            actionErrorLabels[error.message] ?? '下線操作失敗，角色未被確認停止。';
        }
      });
      card.append(button, status);
    }
    nodes.characterList.append(card);
  }
}

async function showIncident(snapshotId) {
  nodes.incidentDetail.classList.remove('hidden');
  nodes.incidentDetail.replaceChildren(element('p', '', '正在讀取事故詳情…'));
  try {
    const incident = await getJson(`/api/v1/incidents/${encodeURIComponent(snapshotId)}`);
    const title = element('h3', '', `事故快照 ${formatTime(incident.createdAt)}`);
    const issues = [
      ...incident.services
        .filter((service) => service.state !== 'healthy')
        .map(
          (service) =>
            `${serviceLabels[service.serviceId] ?? service.serviceId}：${stateLabels[service.state] ?? service.state} · ${service.lastErrorCode ?? '無錯誤碼'}`,
        ),
      ...incident.characters
        .filter((character) => character.lastErrorCode)
        .map(
          (character) =>
            `角色 #${character.characterId}：${character.lastErrorCode}`,
        ),
    ];
    const list = element('ul', 'evidence-list');
    for (const issue of issues) list.append(element('li', '', issue));
    nodes.incidentDetail.replaceChildren(title, list);
    nodes.incidentDetail.scrollIntoView({ block: 'nearest' });
  } catch {
    nodes.incidentDetail.replaceChildren(
      element('p', 'reason', '事故詳情讀取失敗，請重新更新。'),
    );
  }
}

function renderIncidents(incidents) {
  nodes.incidentList.replaceChildren();
  nodes.incidentEmpty.classList.toggle('hidden', incidents.length > 0);
  for (const incident of incidents) {
    const button = element('button', 'incident-button');
    button.type = 'button';
    button.append(
      element('strong', '', formatTime(incident.createdAt)),
      element('span', '', incident.trigger),
      element(
        'span',
        'incident-count',
        `${incident.serviceIssueCount + incident.characterIssueCount} 項警示`,
      ),
    );
    button.addEventListener('click', () => showIncident(incident.snapshotId));
    nodes.incidentList.append(button);
  }
}

function renderStackState(state) {
  const operation = state?.operation ?? 'idle';
  nodes.stackOperationState.textContent = stackOperationLabels[operation] ?? '待命';
  nodes.stackOperationState.dataset.state = operation;
}

let stackControlAvailable = false;

function setStackButtonsDisabled(disabled) {
  for (const button of [
    nodes.stackStartButton,
    nodes.stackStopButton,
    nodes.stackRestartButton,
  ]) {
    if (button) button.disabled = disabled;
  }
}

async function loadStackAvailability() {
  try {
    stackControlAvailable = (await getJson('/health')).mode === 'limited-control';
  } catch {
    stackControlAvailable = false;
  }
  if (!stackControlAvailable) {
    setStackButtonsDisabled(true);
    nodes.stackActionStatus.textContent = '目前為唯讀模式，未開放伺服器控制。';
    return;
  }
  await fetchStackState();
}

function describeStackAction(action) {
  if (!action) return '';
  const label = stackActionLabels[action.action] ?? action.action;
  const result = stackResultLabels[action.result] ?? action.result;
  const parts = [`${label}：${result}`];
  if (action.durationMs != null) {
    parts.push(`${Math.round(action.durationMs / 1000)} 秒`);
  }
  if (action.failedStage) {
    parts.push(
      `失敗於${stackStageLabels[action.failedStage] ?? action.failedStage}`,
    );
  }
  return parts.join('，');
}

async function fetchStackState() {
  try {
    const state = await getJson('/api/v1/stack');
    renderStackState(state);
    return state;
  } catch {
    return null;
  }
}

function friendlyStackError(message) {
  return message === 'OPERATION_IN_PROGRESS'
    ? '已有伺服器操作正在進行，請稍候再試。'
    : message === 'ALREADY_RUNNING'
      ? '伺服器已在運行中，無需重複啟動。'
      : message === 'STACK_SCRIPT_UNAVAILABLE'
        ? '找不到正式伺服器啟動腳本，操作已取消。'
        : '操作未完成，請查看服務狀態與稽核紀錄。';
}

async function waitForStackCompletion(kind, timeoutMs = 20 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await fetchStackState();
    if (state?.operation === 'idle' && state.lastAction?.action === kind) {
      return state.lastAction;
    }
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

const STACK_REQUEST_PENDING = Symbol('STACK_REQUEST_PENDING');

async function runStackAction(kind) {
  if (!stackControlAvailable) return;
  const confirmation =
    kind === 'stop'
      ? '確定要停止 Login / Char / Map Server？'
      : '確定要重新啟動 Login / Char / Map Server？';
  if (kind !== 'start' && !window.confirm(confirmation)) return;
  setStackButtonsDisabled(true);
  nodes.stackActionStatus.textContent = `${
    stackOperationLabels[
      kind === 'start' ? 'starting' : kind === 'stop' ? 'stopping' : 'restarting'
    ]
  }，伺服器操作進行中，請稍候…`;

  // The operation can outlive an edge/proxy request timeout (Cloudflare Access
  // proxies time out well before a full restart finishes). Never rely on the
  // POST response for completion; poll the authoritative operation state.
  const request = postJson(`/api/v1/stack/${kind}`, {});
  request.catch(() => {});
  let immediate;
  try {
    immediate = await Promise.race([
      request,
      new Promise((resolve) =>
        setTimeout(() => resolve(STACK_REQUEST_PENDING), 4000),
      ),
    ]);
  } catch (error) {
    immediate = error;
  }

  try {
    let action = null;
    if (immediate === STACK_REQUEST_PENDING) {
      action = await waitForStackCompletion(kind);
      if (!action) throw new Error('STACK_STATUS_UNKNOWN');
    } else if (immediate instanceof Error) {
      throw immediate;
    } else {
      action = immediate?.action ?? null;
    }
    nodes.stackActionStatus.textContent =
      describeStackAction(action) || '操作完成。';
  } catch (error) {
    nodes.stackActionStatus.textContent = friendlyStackError(error.message);
  } finally {
    setStackButtonsDisabled(!stackControlAvailable);
    if (stackControlAvailable) await fetchStackState();
    await refresh();
  }
}

async function refresh() {
  nodes.refreshButton.disabled = true;
  nodes.overallStatus.textContent = '正在更新服務證據';
  try {
    const [evidence, incidentResponse] = await Promise.all([
      getJson('/api/v1/evidence'),
      getJson('/api/v1/incidents'),
    ]);
    const healthy = evidence.summary.serviceCounts.healthy ?? 0;
    const issueCount = evidence.services.length - healthy;
    const characterIssues = evidence.characters.filter(
      (character) => character.lastErrorCode,
    ).length;
    nodes.healthyCount.textContent = String(healthy);
    nodes.issueCount.textContent = String(issueCount);
    const activeCharacters = evidence.characters.filter(
      (character) => character.lifecycle === 'active',
    ).length;
    const stoppedCharacters = evidence.characters.filter(
      (character) => character.lifecycle === 'stopped',
    ).length;
    nodes.activeCharacterCount.textContent = String(activeCharacters);
    nodes.characterIssueCount.textContent = String(characterIssues);
    nodes.characterRecordSummary.textContent = `共 ${evidence.characters.length} 筆紀錄，其中 ${stoppedCharacters} 筆已停止`;
    nodes.healthBanner.dataset.state = issueCount ? 'issue' : 'healthy';
    nodes.overallStatus.textContent = issueCount
      ? `${issueCount} 個服務需要注意`
      : '所有已查核服務正常';
    nodes.serviceObservedAt.textContent = formatTime(evidence.observedAt);
    nodes.lastUpdated.textContent = formatTime(evidence.observedAt);
    characters = evidence.characters;
    renderServices(evidence.services);
    renderCharacters();
    renderIncidents(incidentResponse.incidents);
  } catch {
    nodes.healthBanner.dataset.state = 'issue';
    nodes.overallStatus.textContent = '管理資料讀取失敗';
  } finally {
    nodes.refreshButton.disabled = false;
  }
}

nodes.refreshButton.addEventListener('click', refresh);
nodes.stackStartButton.addEventListener('click', () => runStackAction('start'));
nodes.stackStopButton.addEventListener('click', () => runStackAction('stop'));
nodes.stackRestartButton.addEventListener('click', () =>
  runStackAction('restart'),
);
nodes.characterSearch.addEventListener('input', renderCharacters);
nodes.toggleStoppedButton.addEventListener('click', () => {
  showStopped = !showStopped;
  nodes.toggleStoppedButton.textContent = showStopped
    ? '隱藏已停止紀錄'
    : '顯示已停止紀錄';
  renderCharacters();
});
nodes.logoutButton.addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST' });
  location.replace('/');
});
await loadStackAvailability();
await refresh();
setInterval(refresh, 15000);
