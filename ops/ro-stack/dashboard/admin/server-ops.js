import {TONE_CLASS, HEALTH_RANK, esc, dot, badge, fmtBytes, fmtMs, fmtWhen, fmtAgo, bar, jobName, freshnessLabel, activityEmpty, activityLabel, webPresence, statusBadge, labelStatus, labelEvent, computeHealth, computeAlerts} from './server-ops-display.mjs';
// Server Ops · Ops Console (frontend-only).
// Consumes the existing admin APIs; all sort/filter/search is local. Security is
// owned by the outer Cloudflare Access boundary.
import { characterHealthRank, compareCharacterHealth } from './server-ops-sort.mjs';
import {
  CHARACTER_STATUS, controlMode, characterStatus, isAbnormal, compareCharactersAbnormalFirst,
  matchesStatusChip, matchesCharacterQuery, statusChipCounts, rescueDecision, rescueErrorText,
} from './server-ops-sort.mjs';
import { createRescueApi, buildRescueBody, rescueStateBlocker, rescueActionForm, collectRescueValues, RESCUE_PROGRESS_TEXT } from './server-ops-rescue-api.mjs';
import {requestResponseJson} from '../http-read.mjs';
// All rescue endpoints come from the existing API layer; continuation is a manual same-ID read.
let pageLifetime = new AbortController(), modalScope, viewEpoch = 0;
const actionScopes = new Map(), readScopes = new Map();
function adminScope() {
  const parent = pageLifetime, controller = new AbortController(), epoch = viewEpoch;
  const stop = () => controller.abort(); parent.signal.addEventListener('abort', stop, {once: true});
  return {signal: controller.signal, isCurrent: () => !parent.signal.aborted && !controller.signal.aborted && epoch === viewEpoch,
    abort() {parent.signal.removeEventListener('abort', stop); controller.abort();}};
}
function leaveView() {
  viewEpoch++; modalScope?.abort(); el('modal').classList.remove('on');
  for (const [key, scope] of actionScopes) {
    if (typeof key === 'number' && RESCUE_BUSY.has(state.charActions[key]?.status))
      setCharAction(key, {status: 'pending', message: '結果確認中，請勿重複送出'});
    scope.abort();
  }
  for (const scope of readScopes.values()) scope.abort();
  actionScopes.clear(); readScopes.clear(); state.busy = false;
}
function selectTab(tab) {
  if (state.tab !== tab) {leaveView(); state.tab = tab;}
}
function characterOwner(charId) {
  const fields = ['accountId', 'controlOwner', 'ownershipState'];
  const before = state.characters?.find(c => c.charId === charId);
  const identity = fields.map(key => before?.[key]);
  return () => {const now = state.characters?.find(c => c.charId === charId); return Boolean(before && now && fields.every((key, i) => now[key] === identity[i]));};
}
function beginModal() {
  modalScope?.abort(); const scope = modalScope = adminScope();
  return {...scope, isCurrent: () => scope.isCurrent() && modalScope?.signal === scope.signal && el('modal').classList.contains('on'),
    close() {if (modalScope?.signal !== scope.signal) return; scope.abort(); el('modal').classList.remove('on');}};
}
window.addEventListener('pagehide', () => {pageLifetime.abort(); leaveView();});
window.addEventListener('pageshow', event => {if (event.persisted) pageLifetime = new AbortController();});
const rescueApi = createRescueApi({ fetchImpl: (...args) => fetch(...args) });
const TABS = [
  ['overview', '總覽'], ['servers', '伺服器'], ['characters', '角色'], ['connectivity', '連線'],
  ['web', 'Web 體驗'], ['resources', '系統資源'], ['events', '事件'],
];
const ORIGINS = ['PLAYER', 'ADMIN', 'SYSTEM', 'UNKNOWN'];
const ROLES = ['PRODUCTION', 'CANARY', 'TEST', 'UNKNOWN'];
const ORIGIN_LABELS = { PLAYER: '玩家建立', ADMIN: '管理建立', SYSTEM: '系統建立', UNKNOWN: '未分類' };
const ROLE_LABELS = { PRODUCTION: '正式', CANARY: 'Canary', TEST: '測試', UNKNOWN: '未分類' };
const CONTROL_MODES = [...new Set(Object.entries(CHARACTER_STATUS).filter(([k]) => k !== 'STALE' && k !== 'OTHER').map(([, s]) => s.label))];
const PROCESS_ROLES = ['login', 'char', 'map', 'mysqld', 'dashboard'];
const state = {
  tab: (location.hash || '#overview').slice(1),
  status: null, health: null, characters: null, events: [],
  loading: 'loading', error: null, lastLoadedAt: null,
  search: '', charSearch: '', busy: false, expanded: null,
  charActions: {}, metaPending: {}, supportPending: {},
  filters: { status: 'ALL', web: 'ALL', control: 'ALL', origin: 'ALL', role: 'ALL', map: 'ALL', job: 'ALL', freshness: 'ALL', farmSource: 'ALL', activity: 'ALL' },
  webOnlyFailures: false,
  sort: {
    servers: { key: 'health', dir: -1 }, characters: { key: 'status', dir: 1 },
    web: { key: 'health', dir: -1 }, resources: { key: 'health', dir: -1 },
  },
};
const el = (id) => document.getElementById(id);
async function api(path, options) {
  const {response, data: text} = await requestResponseJson(fetch, path, { ...options, decode: 'text', headers: { 'content-type': 'application/json', ...(options?.headers ?? {}) } });
  let body = null; try { body = JSON.parse(text); } catch { body = null; }
  return { status: response.status, ok: response.ok, body };
}

/* ---------- top ---------- */
function renderTop() {
  const h = state.health;
  el('overall').innerHTML = `${dot(h ? h.overall : 'UNKNOWN')}<span class="lbl">Overall</span><span class="val">${esc(h ? h.overall : 'UNKNOWN')}</span>`;
  if (!h) { el('lights').innerHTML = ''; el('alerts').className = 'alerts'; return; }
  const p = h.procs ?? {};
  const fmt = (name, status, extra = '', tip = '') => `<div class="light"${tip ? ` title="${esc(tip)}"` : ''}>${dot(status)}<span class="lbl">${esc(name)}</span><span class="val">${esc(status)}</span>${extra ? ` <span class="muted">${extra}</span>` : ''}</div>`;
  const rows = [];
  rows.push(fmt('Database', h.by.DATABASE?.applicationHealth ?? 'UNKNOWN'));
  for (const [label, role] of [['Login', 'login'], ['Char', 'char'], ['Map', 'map']]) {
    const proc = p[role];
    rows.push(fmt(label, h.by[label.toUpperCase()]?.applicationHealth ?? 'UNKNOWN', proc ? `PID ${proc.pid} · ${fmtBytes(proc.workingSetBytes)} WS` : ''));
  }
  rows.push(fmt('Persistent Agent', h.by.PERSISTENT_AGENT?.applicationHealth ?? 'UNKNOWN', `資料更新：${Number.isFinite(h.readModel?.readModelAgeMs) ? fmtAgo(h.readModel.readModelAgeMs) : '—'}`, 'Process: map-server in-process\nApplication: Persistent Agent read-model\n資料新鮮度：距離 persistent_agent_live_status 最後更新時間（非網路延遲）'));
  rows.push(fmt('Dashboard', h.by.DASHBOARD?.applicationHealth ?? 'UNKNOWN', p.dashboard ? `PID ${p.dashboard.pid}` : ''));
  const wf = (h.web.checks ?? []).reduce((a, c) => a + (c.consecutiveFailures || 0), 0);
  rows.push(fmt('Web Experience', wf > 0 ? 'DEGRADED' : 'HEALTHY', `${(h.web.checks ?? []).length} checks`));
  el('lights').innerHTML = rows.join('');
  const alerts = computeAlerts(h);
  const strip = el('alerts');
  strip.className = alerts.length ? 'alerts on' : 'alerts';
  strip.innerHTML = alerts.map((a) => `<span class="alert ${a.sev}">${a.sev === 'ERROR' ? '⛔' : '⚠'} ${esc(a.text)}</span>`).join('');
  el('sampled').textContent = state.status?.sampledAt ? `sampled ${fmtWhen(state.status.sampledAt)} (+${fmtMs(state.status.ageMs)})` : '';
  // The characters tab has its own search box (name / CID / account).
  el('search').style.display = ['servers', 'resources'].includes(state.tab) ? '' : 'none';
}
function renderTabs() {
  el('tabs').innerHTML = TABS.map(([k, label]) => `<button role="tab" data-tab="${k}" aria-selected="${state.tab === k}">${label}</button>`).join('');
  el('tabs').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { selectTab(b.dataset.tab); location.hash = `#${state.tab}`; renderTabs(); renderTop(); render(); }));
}

/* ---------- tables ---------- */
function th(tableKey, key, label, extra = '') {
  const s = state.sort[tableKey];
  const arrow = s?.key === key ? `<span class="arrow">${s.dir < 0 ? '▼' : '▲'}</span>` : '';
  return `<th data-table="${tableKey}" data-key="${key}" class="${extra}">${esc(label)}${arrow}</th>`;
}
function wireSortHandlers() {
  document.querySelectorAll('th[data-table]').forEach((n) => n.addEventListener('click', () => {
    const t = n.dataset.table, k = n.dataset.key, s = state.sort[t];
    if (s.key === k) s.dir = -s.dir; else state.sort[t] = { key: k, dir: 1 };
    render();
  }));
}
function sortRows(tableKey, rows, valueOf, secondaryOf) {
  const s = state.sort[tableKey] ?? { key: null, dir: 1 };
  if (!s.key) return [...rows];
  return [...rows].sort((a, b) => {
    const va = valueOf(a, s.key), vb = valueOf(b, s.key);
    const cmp = typeof va === 'number' && typeof vb === 'number'
      ? va - vb
      : String(va ?? '').localeCompare(String(vb ?? ''), 'zh-Hant');
    if (cmp !== 0) return cmp * s.dir;
    // Stable secondary sort for equal primary keys (e.g. same health rank).
    return secondaryOf ? secondaryOf(a, b) : 0;
  });
}

/* ---------- views ---------- */
function renderOverview() {
  const h = state.health; if (!h) return '';
  const host = h.status?.hostMetrics, procs = h.procs;
  const wf = (h.web.checks ?? []).reduce((a, c) => a + (c.consecutiveFailures || 0), 0);
  const failed = (h.web.checks ?? []).filter((c) => c.consecutiveFailures > 0);
  const core = ['LOGIN', 'CHAR', 'MAP'].map((c) => h.by[c]?.applicationHealth ?? 'UNKNOWN');
  const residents = (h.chars ?? []).filter((c) => c.resident).length;
  const quarantined = (h.chars ?? []).filter((c) => controlMode(c).key === 'QUARANTINED').length;
  return `
    <h3>A · Health Summary</h3><div class="panel"><div class="kv">${h.lights.map(([n, v]) => `<div class="row"><span>${esc(n)}</span><span>${dot(v)} ${esc(v)}</span></div>`).join('')}</div></div>
    <h3>B · Active Alerts</h3>${computeAlerts(h).length ? `<div class="panel">${computeAlerts(h).map((a) => `<div class="row"><span class="badge ${a.sev === 'ERROR' ? 'DOWN' : 'DEGRADED'}">${esc(a.sev)}</span> <span>${esc(a.text)}</span></div>`).join('')}</div>` : '<div class="panel muted">No active alerts.</div>'}
    <h3>C · Server Resource Summary</h3><div class="panel"><div class="kv">
      <div class="row"><span>Host CPU</span><span>${bar(host?.cpuPercent ?? 0)}</span></div>
      <div class="row"><span>Host RAM</span><span>${host ? `${fmtBytes(host.memory.usedBytes)} / ${fmtBytes(host.memory.totalBytes)}` : '—'} ${bar(host?.memory?.usedPercent ?? 0)}</span></div>
      <div class="row"><span>map-server WS</span><span>${fmtBytes(procs.map?.workingSetBytes)}</span></div>
      <div class="row"><span>map-server Private</span><span>${fmtBytes(procs.map?.privateBytes)}</span></div>
      <div class="row"><span>Sampler</span><span>${badge(h.status?.snapshotStatus ?? 'UNKNOWN')} +${fmtMs(h.status?.ageMs)}</span></div>
    </div></div>
    <h3>D · Player / Agent counts</h3><div class="panel"><div class="kv">
      <div class="row"><span>Players Online</span><span>${Number.isFinite(h.onlinePlayers) ? h.onlinePlayers : '—'}</span></div>
      <div class="row"><span>Characters (roster)</span><span>${state.characters ? state.characters.length : '—'}</span></div>
      <div class="row"><span>Residents</span><span>${h.chars?.length ? residents : '—'}</span></div>
      <div class="row"><span>Quarantined</span><span>${h.chars?.length ? quarantined : '—'}</span></div>
    </div></div>
    <h3>E · Web Experience summary</h3><div class="panel"><div class="kv">
      <div class="row"><span>Checks</span><span>${(h.web.checks ?? []).length}</span></div>
      <div class="row"><span>Total failure streak</span><span>${wf}</span></div>
      <div class="row"><span>Read model</span><span>${badge(h.readModel?.liveState ?? 'UNKNOWN')} ${Number.isFinite(h.readModel?.readModelAgeMs) ? fmtAgo(h.readModel.readModelAgeMs) : ''}</span></div>
      <div class="row"><span>Core RO</span><span>${dot(core.includes('DOWN') ? 'DOWN' : core.includes('DEGRADED') ? 'DEGRADED' : 'HEALTHY')} ${core.join(' / ')}</span></div>
    </div></div>
    <h3>F · Recent errors</h3>${failed.length ? `<div class="panel">${failed.map((c) => `<div class="row"><span>${esc(c.name)}</span><span class="muted">${esc(c.lastError ?? '')}</span></div>`).join('')}</div>` : '<div class="panel muted">None.</div>'}`;
}

function renderServers() {
  const procs = state.health?.procs ?? {};
  const ports = { login: 6901, char: 6122, map: 5122, mysqld: 3307, dashboard: 8788 };
  const connByRole = { login: 'LOGIN', char: 'CHAR', map: 'MAP', mysqld: 'DATABASE', dashboard: 'DASHBOARD' };
  let rows = PROCESS_ROLES.map((role) => ({ role, p: procs[role], health: state.health?.by?.[connByRole[role]]?.applicationHealth ?? (procs[role] ? 'HEALTHY' : 'DOWN') }));
  const q = state.search.trim().toLowerCase();
  if (q) rows = rows.filter((r) => r.role.includes(q) || String(r.p?.pid ?? '').includes(q));
  rows = sortRows('servers', rows, (r, k) => (k === 'health' ? HEALTH_RANK[r.health] ?? 0 : k === 'name' ? r.role : Number(r.p?.[k] ?? 0)));
  const lifecycle = state.status?.lifecycleState ?? 'UNKNOWN';
  const body = rows.map((r) => r.p
    ? `<tr><td>${dot(r.health)}</td><td>${esc(r.p.name)}</td><td class="num">${r.p.pid}</td><td class="num">${ports[r.role] ?? ''}</td><td class="num">${r.p.cpuPercent}%</td><td class="num">${fmtBytes(r.p.workingSetBytes)}</td><td class="num">${fmtBytes(r.p.privateBytes)}</td><td class="num">${r.p.threadCount}</td><td class="num">${r.p.handleCount}</td><td class="num">${fmtMs(r.p.uptimeMs)}</td></tr>`
    : `<tr class="abnormal"><td>${dot('DOWN')}</td><td>${esc(r.role)}</td><td colspan="8" class="muted">DOWN</td></tr>`).join('');
  return `<h3>Server Controls</h3><div class="panel">
      <div class="row"><span class="muted">Current state</span> <span>${badge(lifecycle)}</span></div>
      <div class="toolbar" style="margin-top:8px">
        ${lifecycle !== 'RUNNING' ? `<button class="action" data-lifecycle="start"${state.busy || state.lifecyclePending ? ' disabled' : ''}>Start</button>` : ''}
        <button class="action danger" data-lifecycle="restart"${state.busy || state.lifecyclePending ? ' disabled' : ''}>Restart</button>
        <button class="action danger" data-lifecycle="stop"${state.busy || state.lifecyclePending ? ' disabled' : ''}>Stop</button>
        ${state.busy || state.lifecyclePending ? `<span class="muted">${esc(state.busy ? state.busyLabel : '結果未定，請看伺服器狀態')}</span>` : ''}
      </div>
      <div class="muted">Stop/Restart control login/char/map only — MariaDB and the Dashboard control plane stay up.</div>
    </div>
    <h3>Processes</h3><div class="table-wrap"><table class="grid"><thead><tr>
      ${th('servers', 'health', 'Health')}${th('servers', 'name', 'Process')}${th('servers', 'pid', 'PID', 'num')}${th('servers', 'port', 'Port', 'num')}${th('servers', 'cpuPercent', 'CPU', 'num')}${th('servers', 'workingSetBytes', 'Working Set', 'num')}${th('servers', 'privateBytes', 'Private Bytes', 'num')}${th('servers', 'threadCount', 'Threads', 'num')}${th('servers', 'handleCount', 'Handles', 'num')}${th('servers', 'uptimeMs', 'Uptime', 'num')}
    </tr></thead><tbody>${body || '<tr><td colspan="10" class="empty">No processes</td></tr>'}</tbody></table></div>`;
}

function webState(c) { return webPresence(c).state; }
// Single source of truth for the rendered Health dot. The sort ranks THIS key
// (see server-ops-sort.mjs) so the visible colour group and the sort group can
// never disagree.
function charHealthKey(c) {
  if (controlMode(c).key === 'QUARANTINED') return 'DOWN';
  if (c.freshness === 'STALE') return 'DEGRADED';
  if (c.freshness === 'OFFLINE') return 'OFFLINE';
  return c.resident ? 'HEALTHY' : 'OFFLINE';
}
function characterHealthRow(c) {
  return { health: charHealthKey(c), charId: c.charId, name: c.name };
}
function agentStatusBadge(ca) {
  if (!ca || !ca.status || ca.status === 'idle') return '<span class="muted">待機</span>';
  const cls = ca.status === 'confirmed' ? 'HEALTHY' : ca.status === 'failed' ? 'DOWN' : 'DEGRADED';
  return `<span class="badge ${cls}">${esc(ca.message || ca.status)}</span>`;
}
// Advanced filters (selects) + status chip + character search. Search keys are
// name / CID / account (name or AID); see matchesCharacterQuery.
function filteredCharacters({ ignoreStatusChip = false } = {}) {
  return (state.characters ?? []).filter((c) => {
    if (!matchesCharacterQuery(c, state.charSearch)) return false;
    const f = state.filters;
    if (!ignoreStatusChip && !matchesStatusChip(c, f.status)) return false;
    if (f.web !== 'ALL' && webState(c) !== f.web) return false;
    if (f.control !== 'ALL' && controlMode(c).label !== f.control) return false;
    if (f.origin !== 'ALL' && c.characterOrigin !== f.origin) return false;
    if (f.role !== 'ALL' && c.characterRole !== f.role) return false;
    if (f.map !== 'ALL' && c.map !== f.map) return false;
    if (f.job !== 'ALL' && String(c.classId) !== f.job) return false;
    if (f.freshness !== 'ALL' && c.freshness !== f.freshness) return false;
    if (f.farmSource !== 'ALL' && c.farmTargetSource !== f.farmSource) return false;
    if (f.activity === 'MOVEMENT' && !c.lastMovement) return false;
    if (f.activity === 'COMBAT' && !c.lastCombat) return false;
    if (f.activity === 'ERROR_ONLY' && !c.lastErrorCode) return false;
    return true;
  });
}
const RESCUE_BUSY = new Set(['activating', 'starting', 'recovering', 'rescuing', 'pending']);
function rescueCell(c) {
  const ca = state.charActions[c.charId] ?? { status: 'idle' };
  const d = rescueDecision(c, { busy: RESCUE_BUSY.has(ca.status), isAvailable: rescueApi.isAvailable });
  const result = ca.rescue && ca.status !== 'idle'
    ? `<div class="rescue-result ${ca.status === 'confirmed' ? 'ok' : ca.status === 'failed' ? 'err' : ca.status === 'timeout' ? 'timeout' : 'run'}">${esc(ca.status === 'confirmed' ? `✔ ${ca.message}` : ca.status === 'failed' ? `✖ ${ca.message}` : ca.status === 'timeout' ? `⏱ ${ca.message}` : `… ${ca.message}`)}</div>${ca.status === 'pending' && ca.resultUrl ? `<button class="action" data-check-rescue="${c.charId}">核對原單</button>` : ''}`
    : '';
  if (!d.show) return result || '<span class="muted">—</span>';
  const btn = `<button class="action rescue${d.enabled ? '' : ' blocked'}" data-recover-char="${c.charId}"${d.enabled ? '' : ' disabled'}>救援</button>`;
  return `<div class="rescue-box">${btn}<div class="rescue-reason">${esc(d.reason)}</div>${result}</div>`;
}
function renderCharacters() {
  const all = state.characters ?? [];
  const maps = [...new Set(all.map((c) => c.map).filter(Boolean))].sort();
  const jobs = [...new Map(all.map((c) => [String(c.classId), jobName(c)])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh-Hant'));
  const opts = (list, cur) => list.map((v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(labelStatus(v))}</option>`).join('');
  const counts = statusChipCounts(filteredCharacters({ ignoreStatusChip: true }));
  const chipKeys = ['ALL', 'ABNORMAL', ...Object.keys(CHARACTER_STATUS).filter((k) => counts[k])];
  if (!chipKeys.includes(state.filters.status)) chipKeys.push(state.filters.status);
  const chipLabel = (k) => (k === 'ALL' ? '全部' : k === 'ABNORMAL' ? '需處理' : CHARACTER_STATUS[k]?.label ?? k);
  const chipTone = (k) => (k === 'ALL' ? '' : k === 'ABNORMAL' ? ' tone-bad' : ` ${TONE_CLASS[CHARACTER_STATUS[k]?.tone] ?? ''}`);
  const chips = `<div class="chips" role="group" aria-label="狀態篩選">${chipKeys.map((k) => `<button class="chip${chipTone(k)}" data-status-chip="${esc(k)}" aria-pressed="${state.filters.status === k}" title="${esc(CHARACTER_STATUS[k]?.desc ?? '')}">${esc(chipLabel(k))}<b>${counts[k] ?? 0}</b></button>`).join('')}</div>`;
  const abnormalCount = all.filter(isAbnormal).length;
  const summary = abnormalCount
    ? `<div class="attention"><b>${abnormalCount}</b> 個角色需要處理，已排在最上方。可救援者旁邊有「救援」按鈕與原因。</div>`
    : `<div class="attention ok">目前沒有需要處理的角色。</div>`;
  const shown = filteredCharacters();
  const filterBar = `<div class="toolbar char-search">
    <input id="charSearch" type="search" placeholder="搜尋角色名稱 / CID / 帳號" autocomplete="off" value="${esc(state.charSearch)}" />
    <button class="action" data-refresh-characters>重新整理</button>
    <span class="count">${shown.length} / ${all.length}</span>
  </div>
  ${chips}
  <details class="advanced"${Object.entries(state.filters).some(([k, v]) => k !== 'status' && v !== 'ALL') ? ' open' : ''}><summary>進階篩選</summary><div class="toolbar filters">
    <label>職業<select data-filter="job"><option value="ALL"${state.filters.job === 'ALL' ? ' selected' : ''}>全部職業</option>${jobs.map(([id, label]) => `<option value="${esc(id)}"${id === state.filters.job ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
    <label>資料新鮮度<select data-filter="freshness">${opts(['ALL', 'LIVE', 'STALE', 'OFFLINE', 'UNKNOWN'], state.filters.freshness)}</select></label>
    <label>Web<select data-filter="web">${opts(['ALL', 'ONLINE', 'OFFLINE'], state.filters.web)}</select></label>
    <label>控制模式<select data-filter="control">${opts(['ALL', ...CONTROL_MODES], state.filters.control)}</select></label>
    <label>掛機來源<select data-filter="farmSource">${opts(['ALL', 'PLAYER_OVERRIDE', 'DEFAULT_POLICY', 'UNCLASSIFIED'], state.filters.farmSource)}</select></label>
    <label>最近活動<select data-filter="activity">${opts(['ALL', 'MOVEMENT', 'COMBAT', 'ERROR_ONLY'], state.filters.activity)}</select></label>
    <label>角色來源<select data-filter="origin">${opts(['ALL', ...ORIGINS], state.filters.origin)}</select></label>
    <label>角色類型<select data-filter="role">${opts(['ALL', ...ROLES], state.filters.role)}</select></label>
    <label>地圖<select data-filter="map">${opts(['ALL', ...maps], state.filters.map)}</select></label>
    <button class="action" data-clear-character-filters>清除條件</button>
  </div></details>`;
  const rows = sortRows('characters', shown, (c, k) => {
    if (k === 'status') return 0; // handled by the abnormal-first secondary comparator
    if (k === 'health') return characterHealthRank(charHealthKey(c));
    if (k === 'account') return c.accountName || '';
    if (k === 'name') return c.name ?? '';
    if (k === 'job') return jobName(c);
    if (k === 'level') return c.baseLevel;
    if (k === 'map') return c.map ?? '';
    if (k === 'web') return Number(c.lastWebActivityAt ?? 0);
    if (k === 'control') return controlMode(c).label;
    if (k === 'origin') return ORIGIN_LABELS[c.characterOrigin] ?? '未分類';
    if (k === 'role') return ROLE_LABELS[c.characterRole] ?? '未分類';
    if (k === 'lastMovement') return Number(c.lastMovement?.at ?? 0);
    if (k === 'lastCombat') return Number(c.lastCombat?.at ?? 0);
    if (k === 'updatedAt') return Number(c.updatedAt ?? 0);
    return '';
  }, (a, b) => (state.sort.characters.key === 'status'
    ? compareCharactersAbnormalFirst(a, b) * state.sort.characters.dir
    : compareCharacterHealth(characterHealthRow(a), characterHealthRow(b), 1)));
  const body = rows.map((c) => {
    const expanded = state.expanded === c.charId;
    const wp = webPresence(c), cm = controlMode(c), st = characterStatus(c);
    const ca = state.charActions[c.charId] ?? { status: 'idle' };
    const agentBusy = RESCUE_BUSY.has(ca.status);
    const main = `<tr class="clickable${isAbnormal(c) ? ' abnormal' : ''}" data-char-row="${c.charId}">
      <td class="wrap status-cell"><div>${statusBadge(st, true)}${st.key !== cm.key ? `<div class="status-desc">控制模式：${esc(cm.label)}</div>` : ''}</div></td>
      <td class="wrap char-cell"><div><b>${esc(c.name)}</b><div class="muted">CID ${c.charId} · ${esc(c.accountName || '—')} (AID ${c.accountId})</div></div></td>
      <td><span>${esc(jobName(c))} <span class="muted">${c.baseLevel} / ${c.jobLevel}</span></span></td><td>${esc(c.map || '—')}</td>
      <td class="wrap rescue-cell">${rescueCell(c)}</td>
      <td title="${esc(wp.idle ? fmtAgo(wp.idle) : '')}">${esc(wp.label)}</td>
      <td>${esc(c.updatedAt ? fmtWhen(c.updatedAt) : '尚無資料')}</td>
      <td title="${esc(activityLabel(c, 'movement'))}">${esc(c.lastMovement?.at ? fmtWhen(c.lastMovement.at) : activityEmpty(c, 'movement'))}</td><td title="${esc(activityLabel(c, 'combat'))}">${esc(c.lastCombat?.at ? fmtWhen(c.lastCombat.at) : activityEmpty(c, 'combat'))}</td>
      <td>${esc(ORIGIN_LABELS[c.characterOrigin] ?? '未分類')} · ${esc(ROLE_LABELS[c.characterRole] ?? '未分類')}</td>
      <td><button class="action small" data-toggle aria-expanded="${expanded}">${expanded ? '收起' : '詳細'}</button></td>
    </tr>`;
    if (!expanded) return main;
    const detail = `<tr class="drawer"><td colspan="11"><div class="kv">
      <div class="row"><span>狀態說明</span><span>${esc(st.label)}：${esc(st.desc)}</span></div>
      <div class="row"><span>基本資料</span><span>AID ${c.accountId} · CID ${c.charId} · ${esc(jobName(c))} (#${c.classId})</span></div>
      <div class="row"><span>HP / SP</span><span>${c.maxHp ? `${c.hp} / ${c.maxHp}` : '—'} · ${c.maxSp ? `${c.sp} / ${c.maxSp}` : '—'}</span></div>
      <div class="row"><span>位置 / 回存點</span><span>${esc(c.map || '尚無資料')} ${c.x || c.y ? `/ ${c.x} / ${c.y}` : ''} · ${esc(c.saveMap || '尚無資料')} ${c.saveX || c.saveY ? `/ ${c.saveX} / ${c.saveY}` : ''}</span></div>
      <div class="row"><span>Zeny / 掛機目標</span><span>${Number.isFinite(c.zeny) ? c.zeny : '尚無資料'} · ${esc(c.farmTarget || '尚無資料')} · ${esc(labelStatus(c.farmTargetSource || 'UNCLASSIFIED'))}</span></div>
      <div class="row"><span>控制擁有者</span><span>${esc(labelStatus(c.controlOwner || '—'))}</span></div>
      <div class="row"><span>自動模式</span><span>${esc(labelStatus(c.agentMode || '—'))}</span></div>
      <div class="row"><span>執行階段 / 任務階段</span><span>${esc(labelStatus(c.runtimePhase || '—'))} / ${esc(labelStatus(c.taskPhase || '—'))}</span></div>
      <div class="row"><span>擁有權狀態</span><span>${esc(labelStatus(c.ownershipState || '—'))}</span></div>
      <div class="row"><span>角色在線狀態</span><span>${c.online ? '線上（遊戲中）' : '離線'}</span></div>
      <div class="row"><span>SERVER_AGENT 常駐</span><span>${c.resident ? '是' : '否'}</span></div>
      <div class="row"><span>資料新鮮度</span><span>${esc(freshnessLabel(c.freshness))} · ${Number.isFinite(c.liveAgeMs) ? fmtAgo(c.liveAgeMs) : '尚無資料'} · 更新於 ${esc(fmtWhen(c.updatedAt))}</span></div>
      <div class="row"><span>Admin 掛機 / 救援 / 偵錯</span>
        <span class="btn-row"><button class="action" data-agent-farm="${c.charId}"${agentBusy ? ' disabled' : ''}>啟動掛機</button>
        <button class="action" data-rescue-tools="${c.charId}"${agentBusy ? ' disabled' : ''}>救援工具</button>
        <button class="action" data-support-debug="${c.charId}">以此角色身分偵錯</button>
        ${agentBusy ? `<span class="muted">${esc(ca.status === 'recovering' || ca.status === 'rescuing' ? '救援中…' : ca.status === 'activating' ? '啟用中…' : '啟動掛機中…')}</span>` : ''}</span></div>
      <div class="row"><span>Admin 執行狀態</span><span>${agentStatusBadge(ca)}</span></div>
      <div class="row"><span>目前 automation mode</span><span>${esc(cm.label)}${c.agentMode ? ` · ${esc(c.agentMode)}` : ''}</span></div>
      <div class="row"><span>最後 command 結果</span><span>${ca.command ? `<span class="mono">${esc(ca.command)}</span>` : '<span class="muted">—</span>'}</span></div>
      <div class="row"><span>最近活動</span><span>移動：${esc(activityLabel(c, 'movement'))}<br />戰鬥：${esc(activityLabel(c, 'combat'))}</span></div>
      <div class="row"><span>最近攻擊 / 命中 / 擊殺 / 掉落 / 死亡</span><span>${[['lastAttack', '攻擊'], ['lastHit', '命中'], ['lastKill', '擊殺'], ['lastLoot', '掉落'], ['lastDeath', '死亡']].map(([key, label]) => `${label} ${c[key]?.occurredAt ? fmtWhen(c[key].occurredAt) : '尚無紀錄'}`).join(' · ')}</span></div>
      <div class="row"><span>最近恢復</span><span>未支援，目前沒有 canonical 恢復事件</span></div>
      <div class="row"><span>資料來源</span><span>職業：${esc(c.jobMappingSource)} · 活動：${c.activitySourceStatus === 'AVAILABLE' ? 'PA 事件紀錄' : '資料來源異常'}</span></div>
      <div class="row"><span>最近錯誤</span><span>${esc(c.lastErrorCode || '—')}</span></div>
      <div class="row"><span>Web 活動</span><span>${esc(wp.label)}${c.lastWebLoginAt ? ` · 登入 ${fmtAgo(Date.now() - c.lastWebLoginAt)}` : ''}</span></div>
      <div class="row"><span>Origin / Role 修改</span>
        <span class="btn-row"><select data-origin-edit>${ORIGINS.map((o) => `<option value="${o}"${o === c.characterOrigin ? ' selected' : ''}>${ORIGIN_LABELS[o]}</option>`).join('')}</select>
        <select data-role-edit>${ROLES.map((o) => `<option value="${o}"${o === c.characterRole ? ' selected' : ''}>${ROLE_LABELS[o]}</option>`).join('')}</select>
        <button class="action" data-save-meta="${c.charId}"${state.metaPending[c.charId] ? ' disabled' : ''}>${state.metaPending[c.charId] ? '結果確認中' : '儲存'}</button></span></div>
    </div></td></tr>`;
    return main + detail;
  }).join('');
  return `${summary}${filterBar}<div class="table-wrap cards"><table class="grid chars"><thead><tr>
    ${th('characters', 'status', '狀態')}${th('characters', 'name', '角色')}${th('characters', 'job', '職業 / 等級')}${th('characters', 'map', '地圖')}<th class="no-sort">救援</th>${th('characters', 'web', 'Web')}${th('characters', 'updatedAt', '最後更新')}${th('characters', 'lastMovement', '最後移動')}${th('characters', 'lastCombat', '最後戰鬥')}${th('characters', 'origin', '角色來源 / 類型')}<th class="no-sort">操作</th>
  </tr></thead><tbody>${body || '<tr><td colspan="11" class="empty">目前沒有符合條件的角色</td></tr>'}</tbody></table></div>`;
}

function renderConnectivity() {
  const rows = state.health?.by ?? {};
  const cell = (v) => (v === undefined ? '<span class="muted">—</span>' : dot(v));
  const body = ['DATABASE', 'LOGIN', 'CHAR', 'MAP', 'PERSISTENT_AGENT', 'DASHBOARD'].map((c) => {
    const e = rows[c];
    if (!e) return `<tr><td>${esc(c)}</td><td class="muted">—</td><td class="muted">—</td><td class="muted">—</td></tr>`;
    const network = c === 'PERSISTENT_AGENT' ? '<span class="muted">—</span>' : cell(e.networkHealth);
    return `<tr title="last check: ${esc(fmtWhen(state.status?.sampledAt))}"><td>${esc(c)}</td><td>${cell(e.processHealth)}</td><td>${network}</td><td>${cell(e.applicationHealth)}</td></tr>`;
  }).join('');
  return `<h3>Connectivity Matrix</h3><div class="table-wrap"><table class="grid matrix"><thead><tr><th>Component</th><th>Process</th><th>Network</th><th>Application</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function renderWeb() {
  let checks = [...(state.health?.web.checks ?? [])];
  if (state.webOnlyFailures) checks = checks.filter((c) => c.consecutiveFailures > 0);
  checks = sortRows('web', checks, (c, k) => (k === 'health' ? (c.consecutiveFailures > 0 ? (c.status === 'DOWN' ? 3 : 2) : 0) : k === 'name' ? c.name : k === 'latencyMs' ? Number(c.latencyMs ?? 0) : k === 'consecutiveFailures' ? c.consecutiveFailures ?? 0 : Number(c.lastSuccessAt ?? 0)));
  const body = checks.map((c) => `<tr class="${c.consecutiveFailures > 0 ? 'abnormal' : ''}"><td>${esc(c.name)}</td><td>${dot(c.status)} ${esc(c.status)}</td><td class="num">${c.httpStatus ?? '—'}</td><td class="num">${c.latencyMs ?? '—'} ms</td><td>${fmtWhen(c.lastSuccessAt)}</td><td>${fmtWhen(c.lastFailureAt)}</td><td class="num">${c.consecutiveFailures ?? 0}</td><td class="muted">${esc(c.lastError ?? '')}</td></tr>`).join('');
  const rm = state.health?.readModel ?? {};
  return `<h3>Web Experience</h3>
    <div class="toolbar"><label><input type="checkbox" id="webfail" ${state.webOnlyFailures ? 'checked' : ''}/> 只看異常</label><span class="count">read model: ${badge(rm.liveState ?? 'UNKNOWN')} ${Number.isFinite(rm.readModelAgeMs) ? fmtAgo(rm.readModelAgeMs) : ''}</span></div>
    <div class="table-wrap"><table class="grid"><thead><tr>
      ${th('web', 'name', 'Check')}${th('web', 'health', 'Health')}${th('web', 'httpStatus', 'HTTP', 'num')}${th('web', 'latencyMs', 'Latency', 'num')}${th('web', 'lastSuccessAt', 'Last success')}${th('web', 'lastFailureAt', 'Last failure')}${th('web', 'consecutiveFailures', 'Failures', 'num')}<th class="no-sort">Last error</th>
    </tr></thead><tbody>${body || '<tr><td colspan="8" class="empty">No checks</td></tr>'}</tbody></table></div>`;
}
function renderResources() {
  const host = state.status?.hostMetrics, procs = state.health?.procs ?? {};
  let rows = PROCESS_ROLES.map((role) => ({ role, p: procs[role] }));
  const q = state.search.trim().toLowerCase();
  if (q) rows = rows.filter((r) => r.role.includes(q) || String(r.p?.pid ?? '').includes(q));
  rows = sortRows('resources', rows, (r, k) => (k === 'health' ? (r.p ? 0 : 3) : k === 'name' ? r.role : Number(r.p?.[k] ?? 0)));
  const body = rows.map((r) => r.p
    ? `<tr><td>${dot('HEALTHY')}</td><td>${esc(r.role)}</td><td class="num">${r.p.pid}</td><td class="num">${r.p.cpuPercent}%</td><td class="num">${fmtBytes(r.p.workingSetBytes)}</td><td class="num">${fmtBytes(r.p.privateBytes)}</td><td class="num">${fmtBytes(r.p.workingSetPrivateBytes)}</td><td class="num">${fmtBytes(r.p.virtualBytes)}</td><td class="num">${r.p.threadCount}</td><td class="num">${r.p.handleCount}</td><td class="num">${fmtMs(r.p.uptimeMs)}</td></tr>`
    : `<tr class="abnormal"><td>${dot('DOWN')}</td><td>${esc(r.role)}</td><td colspan="9" class="muted">DOWN</td></tr>`).join('');
  return `<h3>Host</h3><div class="panel"><div class="kv">
      <div class="row"><span>CPU</span><span>${bar(host?.cpuPercent ?? 0)}</span></div>
      <div class="row"><span>RAM used</span><span>${host ? fmtBytes(host.memory.usedBytes) : '—'} ${bar(host?.memory?.usedPercent ?? 0)}</span></div>
      <div class="row"><span>RAM available</span><span>${host ? fmtBytes(host.memory.availableBytes) : '—'}</span></div>
      <div class="row"><span>RAM total</span><span>${host ? fmtBytes(host.memory.totalBytes) : '—'}</span></div>
    </div></div>
    <h3>Process metrics <span class="muted">(Working Set = 實體常駐；Private Bytes = 私人 commit)</span></h3>
    <div class="table-wrap"><table class="grid"><thead><tr>
      ${th('resources', 'health', 'Health')}${th('resources', 'name', 'Process')}${th('resources', 'pid', 'PID', 'num')}${th('resources', 'cpuPercent', 'CPU', 'num')}${th('resources', 'workingSetBytes', 'Working Set', 'num')}${th('resources', 'privateBytes', 'Private Bytes', 'num')}${th('resources', 'workingSetPrivateBytes', 'WS Private', 'num')}${th('resources', 'virtualBytes', 'Virtual', 'num')}${th('resources', 'threadCount', 'Threads', 'num')}${th('resources', 'handleCount', 'Handles', 'num')}${th('resources', 'uptimeMs', 'Uptime', 'num')}
    </tr></thead><tbody>${body}</tbody></table></div>`;
}
function renderEvents() {
  const events = [...state.events].sort((a, b) => b.at - a.at);
  const sev = state.eventsFilter?.sev ?? 'ALL', comp = state.eventsFilter?.comp ?? 'ALL', range = state.eventsFilter?.range ?? 'ALL';
  const span = range === '1h' ? 3600e3 : range === '24h' ? 86400e3 : null;
  const comps = ['ALL', ...new Set(events.map((e) => e.component))];
  const rows = events.filter((e) => (sev === 'ALL' || e.severity === sev) && (comp === 'ALL' || e.component === comp) && (!span || Date.now() - e.at <= span));
  const body = rows.map((e) => `<tr><td>${fmtWhen(e.at)}</td><td>${badge(e.severity)}</td><td>${esc(e.component)}</td><td>${esc(e.message)}</td></tr>`).join('');
  return `<h3>Events <span class="muted">(session-local; no server event store)</span></h3>
    <div class="toolbar">
      <label>Severity</label><select id="evsev">${['ALL', 'INFO', 'WARN', 'ERROR'].map((v) => `<option${v === sev ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <label>Component</label><select id="evcomp">${comps.map((v) => `<option${v === comp ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <label>Range</label><select id="evrange">${['ALL', '24h', '1h'].map((v) => `<option${v === range ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <span class="count">${rows.length} events</span>
    </div>
    ${rows.length ? `<div class="table-wrap"><table class="grid"><thead><tr><th>Time</th><th>Severity</th><th>Component</th><th>Message</th></tr></thead><tbody>${body}</tbody></table></div>` : '<div class="panel empty">目前沒有可靠事件（EMPTY STATE）。</div>'}`;
}

/* ---------- render ---------- */
function renderLoading() { el('view').innerHTML = `<div class="panel"><div class="skeleton" style="width:40%"></div><div class="skeleton" style="width:75%"></div><div class="skeleton" style="width:60%"></div><div class="skeleton" style="width:85%"></div></div>`; }
function renderError() {
  const e = state.error ?? {};
  el('view').innerHTML = `<div class="errorbox"><div>載入失敗 <span class="muted">HTTP ${esc(e.status ?? '—')}</span></div><div class="muted">${esc(e.message ?? '')}</div><button class="action" id="retry">Retry</button></div>`;
  el('retry')?.addEventListener('click', () => refresh(true));
}
function render() {
  if (state.loading === 'loading' && !state.status) return renderLoading();
  if (state.loading === 'error' && !state.status) return renderError();
  const views = { overview: renderOverview, servers: renderServers, characters: renderCharacters, connectivity: renderConnectivity, web: renderWeb, resources: renderResources, events: renderEvents };
  // Periodic refresh re-renders the view: keep focus/caret in the search box.
  const active = document.activeElement?.id ? { id: document.activeElement.id, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd } : null;
  el('view').innerHTML = (views[state.tab] ?? renderOverview)();
  labelTableCells();
  wireSortHandlers(); wireViewHandlers();
  const again = active && el(active.id);
  if (again && again.matches('input')) { again.focus(); try { again.setSelectionRange(active.start, active.end); } catch {} }
}
// Mobile card layout reads each cell's column name from data-label.
function labelTableCells() {
  document.querySelectorAll('#view table.grid').forEach((table) => {
    const heads = [...table.querySelectorAll('thead th')].map((h) => h.childNodes[0]?.textContent?.trim() ?? '');
    table.querySelectorAll('tbody tr').forEach((tr) => {
      if (tr.cells.length === 1) return;
      [...tr.cells].forEach((td, i) => { if (heads[i]) td.dataset.label = heads[i]; });
    });
  });
}
function wireViewHandlers() {
  document.querySelectorAll('[data-lifecycle]').forEach((b) => b.addEventListener('click', () => confirmLifecycle(b.dataset.lifecycle)));
  document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const id = Number(ev.target.closest('tr')?.dataset.charRow);
    state.expanded = state.expanded === id ? null : id; render();
  }));
  document.querySelectorAll('[data-char-row]').forEach((row) => row.addEventListener('click', (ev) => {
    if (ev.target.closest('button,select,option,input')) return;
    const id = Number(row.dataset.charRow);
    state.expanded = state.expanded === id ? null : id; render();
  }));
  document.querySelectorAll('[data-save-meta]').forEach((b) => b.addEventListener('click', async (ev) => {
    const row = ev.target.closest('tr'); const charId = Number(b.dataset.saveMeta);
    const characterOrigin = row.querySelector('[data-origin-edit]').value;
    const characterRole = row.querySelector('[data-role-edit]').value;
    await saveMetadata(charId, {characterOrigin, characterRole}, b);
  }));
  document.querySelectorAll('[data-agent-farm]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    runAdminFarm(Number(b.dataset.agentFarm));
  }));
  document.querySelectorAll('[data-support-debug]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    openSupportDebug(Number(b.dataset.supportDebug));
  }));
  document.querySelectorAll('[data-check-rescue]').forEach(b => b.addEventListener('click', ev => {ev.stopPropagation(); void checkRescue(Number(b.dataset.checkRescue));}));
  document.querySelectorAll('[data-recover-char]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    confirmRescue(Number(b.dataset.recoverChar));
  }));
  document.querySelectorAll('[data-rescue-tools]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    confirmRescue(Number(b.dataset.rescueTools), { manual: true });
  }));
  document.querySelectorAll('[data-filter]').forEach((s) => s.addEventListener('change', () => { state.filters[s.dataset.filter] = s.value; render(); }));
  document.querySelectorAll('[data-status-chip]').forEach((b) => b.addEventListener('click', () => { state.filters.status = b.dataset.statusChip; render(); }));
  document.querySelectorAll('[data-clear-character-filters]').forEach((b) => b.addEventListener('click', () => {
    for (const k of Object.keys(state.filters)) state.filters[k] = 'ALL';
    state.charSearch = ''; render();
  }));
  document.querySelectorAll('[data-refresh-characters]').forEach((b) => b.addEventListener('click', () => refreshCharacters()));
  const cs = el('charSearch'); if (cs) cs.addEventListener('input', () => { state.charSearch = cs.value; render(); });
  const adv = document.querySelector('details.advanced');
  if (adv) { if (state.advancedOpen) adv.open = true; adv.addEventListener('toggle', () => { state.advancedOpen = adv.open; }); }
  const wf = el('webfail'); if (wf) wf.addEventListener('change', () => { state.webOnlyFailures = wf.checked; render(); });
  const evs = el('evsev'), evc = el('evcomp'), evr = el('evrange');
  if (evs) evs.addEventListener('change', () => { state.eventsFilter = { ...(state.eventsFilter ?? {}), sev: evs.value }; render(); });
  if (evc) evc.addEventListener('change', () => { state.eventsFilter = { ...(state.eventsFilter ?? {}), comp: evc.value }; render(); });
  if (evr) evr.addEventListener('change', () => { state.eventsFilter = { ...(state.eventsFilter ?? {}), range: evr.value }; render(); });
}
async function saveMetadata(charId, patch, button) {
  if (state.metaPending[charId]) return;
  const key = `meta:${charId}`, scope = adminScope(), sameOwner = characterOwner(charId);
  const owns = () => scope.isCurrent() && actionScopes.get(key) === scope && sameOwner();
  actionScopes.set(key, scope); state.metaPending[charId] = true; button.disabled = true;
  try {
    const r = await api(`/api/admin/characters/${charId}/meta`, {method: 'POST', body: JSON.stringify(patch), signal: scope.signal, isCurrent: owns});
    if (!owns()) return;
    if (r.status >= 500 || r.ok && (!ORIGINS.includes(r.body?.characterOrigin) || !ROLES.includes(r.body?.characterRole))) throw Error('unknown_acceptance');
    delete state.metaPending[charId];
    if (r.ok) Object.assign(state.characters.find(c => c.charId === charId), {characterOrigin: r.body.characterOrigin, characterRole: r.body.characterRole});
    pushEvent(r.ok ? 'INFO' : 'ERROR', 'character-meta', r.ok ? `#${charId} → ${r.body.characterOrigin}/${r.body.characterRole}` : `#${charId} failed ${r.body?.error ?? r.status}`);
  } catch {if (owns()) pushEvent('WARN', 'character-meta', `#${charId} 儲存結果未定，請勿重複送出`);}
  finally {if (actionScopes.get(key) === scope) {if (owns()) {button.disabled = Boolean(state.metaPending[charId]); render();} actionScopes.delete(key);} scope.abort();}
}
function openSupportDebug(charId) {
  const scope = beginModal();
  const box = el('modal').querySelector('.box');
  box.innerHTML = `<h4>以此角色身分偵錯</h4>
    <label>原因 <input id="supportReason" maxlength="256" value="Synthetic Player scenario acceptance" /></label>
    <label>模式 <select id="supportMode"><option value="OBSERVE_ONLY">OBSERVE_ONLY</option><option value="PLAYER_ACTIONS">PLAYER_ACTIONS</option></select></label>
    <label>期限（分鐘） <input id="supportTtl" type="number" min="1" max="60" value="15" /></label>
    <div class="muted">支援 session 會顯示操作者、目標角色與剩餘時間，期限到期或撤銷後立即失效。</div>
    ${state.supportPending[charId] ? '<div class="muted">結果未定，請看伺服器狀態</div>' : ''}
    <div class="actions"><button class="action" data-cancel>取消</button><button class="action" data-confirm${state.supportPending[charId] ? ' disabled' : ''}>建立支援 session</button></div>`;
  el('modal').classList.add('on');
  box.querySelector('[data-cancel]').addEventListener('click', () => scope.close());
  box.querySelector('[data-confirm]').addEventListener('click', async () => {
    if (!scope.isCurrent() || state.supportPending[charId] || box.querySelector('[data-confirm]').disabled) return;
    state.supportPending[charId] = true;
    box.querySelector('[data-confirm]').disabled = true;
    try {
    const r = await api('/api/admin/support-sessions', { method: 'POST', signal: scope.signal, isCurrent: scope.isCurrent, body: JSON.stringify({
      effectiveCharId: charId,
      reason: box.querySelector('#supportReason').value,
      mode: box.querySelector('#supportMode').value,
      ttlMinutes: Number(box.querySelector('#supportTtl').value),
    }) });
    if (!scope.isCurrent()) return;
    if (r.status >= 500 || r.ok && !r.body?.supportSession?.supportSessionId) throw Error('unknown_acceptance');
    if (r.ok) {
      pushEvent('INFO', 'support-session', `#${charId} ${r.body?.supportSession?.supportSessionId ?? ''}`);
      window.location.href = '/';
    } else {
      delete state.supportPending[charId];
      pushEvent('ERROR', 'support-session', r.body?.error ?? `HTTP ${r.status}`);
      scope.close();
    }
    } catch {if (scope.isCurrent()) {pushEvent('WARN', 'support-session', '結果未定，請看伺服器狀態'); scope.close();}}
  });
}
function pushEvent(severity, component, message) { state.events.push({ at: Date.now(), severity, component, message }); if (state.events.length > 500) state.events.shift(); }

/* ---------- admin character agent controls ---------- */
// idle → activating → starting → confirmed / failed. While a character is
// activating/starting its buttons render disabled, so a double click cannot
// dispatch a second command; the server also holds a per-character lock.
function setCharAction(charId, patch) {
  const prev = state.charActions[charId] ?? {};
  state.charActions[charId] = {
    ...prev,
    ...patch,
    command: patch.command !== undefined ? patch.command : (prev.command ?? null),
    at: Date.now(),
  };
}
async function refreshCharacters() {
  const scope = beginRead('characters-view');
  try {
    if (!await loadCharacters(scope) || !scope.isCurrent()) return;
    if (state.status) state.health = computeHealth(state.status, state.characters);
    renderTop(); render();
  } catch (error) {if (scope.isCurrent()) {pushEvent('WARN', 'characters', error.message); render();}}
  finally {scope.finish();}
}
// 救援: the dialog first reads GET rescue-state (PA revision, canonical config,
// Kafra snapshot), lists the actions for this status (recommended first) with
// their input forms, and only sends after 確定執行. A 202 is "queued" only: the
// API layer polls the result GET and the cell shows pending → confirmed /
// failed / timeout. No automatic retry with a new requestId.
const RESCUE_SPEC_ACTIONS = new Set(['stopAfk', 'setGrindTarget', 'setSupplyRules', 'storageDeposit']);
async function confirmRescue(charId, { manual = false } = {}) {
  const character = (state.characters ?? []).find((c) => c.charId === charId);
  if (!character) return;
  const scope = beginModal();
  const box = el('modal').querySelector('.box');
  box.innerHTML = `<h4>救援「${esc(character.name)}」</h4><div class="muted">讀取救援前狀態（rescue-state）…</div>`;
  el('modal').classList.add('on');
  const rsResponse = await rescueApi.readState(charId, scope);
  if (!scope.isCurrent()) return;
  const rs = rsResponse.state;
  // Before the backend ships, only the existing routes stay usable.
  const isAvailable = (id) => rescueApi.isAvailable(id) && (rsResponse.deployed || !RESCUE_SPEC_ACTIONS.has(id));
  const ca = state.charActions[charId] ?? {};
  const view = { ...character, ...(rs?.agentMode ? { agentMode: rs.agentMode } : {}) };
  const decision = rescueDecision(view, { busy: RESCUE_BUSY.has(ca.status), isAvailable, manual });
  // Admission checks the backend would apply (SERVER_AGENT, fresh live revision, supply mode, Kafra snapshot).
  for (const a of decision.actions) {
    const blocker = !rsResponse.deployed ? null : rsResponse.ok ? rescueStateBlocker(a.id, rs) : RESCUE_SPEC_ACTIONS.has(a.id) ? 'rescue_state_unavailable' : null;
    if (blocker && a.enabled) Object.assign(a, { enabled: false, reason: rescueErrorText(blocker) });
  }
  const st = characterStatus(character);
  const stateNote = !rsResponse.deployed ? '後端救援 API 尚未部署：只開放既有的解除隔離／接管路由。'
    : !rsResponse.ok ? `無法讀取救援前狀態：${rescueErrorText(rsResponse.body?.error ?? `HTTP ${rsResponse.status}`)}`
      : `PA revision ${rs.revision ?? '—'} · 模式 ${rs.agentMode || '—'} · Live ${rs.live.fresh ? `新鮮（revision ${rs.live.revision ?? '—'}）` : '過期'}`;
  const firstEnabled = decision.actions.find((a) => a.enabled)?.id;
  const options = decision.actions.map((a) => `<label class="rescue-option${a.enabled ? '' : ' disabled'}">
      <input type="radio" name="rescueAction" value="${esc(a.id)}"${a.id === firstEnabled ? ' checked' : ''}${a.enabled ? '' : ' disabled'} />
      <span><b>${esc(a.label)}</b>${a.recommended ? ' <span class="badge tone-busy">建議</span>' : ''}<div class="status-desc">${esc(a.reason)}</div></span>
    </label><div class="rescue-fields" data-fields-for="${esc(a.id)}"${a.id === firstEnabled ? '' : ' hidden'}>${a.enabled ? rescueActionForm(a.id, character, rs, esc) : ''}</div>`).join('');
  box.innerHTML = `<h4>救援「${esc(character.name)}」</h4>
    <div class="kv one">
      <div class="row"><span>Char ID</span><span>${charId}</span></div>
      <div class="row"><span>目前狀態</span><span>${statusBadge(st)}</span></div>
      <div class="row"><span>狀態說明</span><span>${esc(st.desc)}</span></div>
      ${character.lastErrorCode ? `<div class="row"><span>最近錯誤</span><span>${esc(character.lastErrorCode)}</span></div>` : ''}
      <div class="row"><span>救援前狀態</span><span>${esc(stateNote)}</span></div>
    </div>
    ${decision.actions.length ? `<div class="rescue-options">${options}</div>` : `<p class="muted">${esc(decision.reason)}</p>`}
    <div class="rescue-error" hidden></div>
    <div class="actions"><button class="action" data-cancel>取消</button><button class="action danger" data-confirm${firstEnabled ? '' : ' disabled'}>確定執行</button></div>`;
  const selected = () => box.querySelector('input[name="rescueAction"]:checked')?.value;
  // Kafra quantity: max follows the checked item; value is reset on item switch and clamped otherwise.
  const syncKafraQuantity = (reset = false) => {
    const q = box.querySelector('[data-fields-for="storageDeposit"] [data-rescue-field="quantity"]');
    const item = box.querySelector('input[name="kafraItem"]:checked');
    if (!q || !item) return;
    const max = Number(item.dataset.max);
    q.max = String(max);
    const cur = Number(q.value);
    if (reset || !Number.isSafeInteger(cur) || cur < 1 || cur > max) q.value = String(max);
  };
  box.querySelectorAll('input[name="rescueAction"]').forEach((r) => r.addEventListener('change', () => {
    box.querySelectorAll('[data-fields-for]').forEach((f) => { f.hidden = f.dataset.fieldsFor !== selected(); });
    syncKafraQuantity();
  }));
  box.querySelectorAll('input[name="kafraItem"]').forEach((r) => r.addEventListener('change', () => syncKafraQuantity(true)));
  syncKafraQuantity(true);
  box.querySelector('[data-cancel]').addEventListener('click', () => scope.close());
  box.querySelector('[data-confirm]').addEventListener('click', async () => {
    if (!scope.isCurrent()) return;
    const actionId = selected();
    if (!actionId) return;
    const values = collectRescueValues(box, actionId, rs);
    const dry = buildRescueBody(actionId, { requestId: 'dry-run', state: rs, values });
    if (dry.error) { const e = box.querySelector('.rescue-error'); e.textContent = `${rescueErrorText(dry.error)}${dry.detail ? `：${dry.detail}` : ''}`; e.hidden = false; return; }
    scope.close();
    if (actionId === 'liftQuarantine') await runQuarantineRecovery(charId, rs);
    else await runRescue(charId, actionId, rs, values);
  });
}
async function runRescue(charId, actionId, rescueState, values = {}, confirmed = (final) => final.phase === 'confirmed', continuation = null) {
  if (actionScopes.has(charId) || !continuation && state.charActions[charId]?.status === 'pending') return;
  const scope = adminScope(), sameOwner = characterOwner(charId); actionScopes.set(charId, scope);
  const owns = () => scope.isCurrent() && actionScopes.get(charId) === scope && sameOwner();
  const label = rescueApi.action(actionId)?.label ?? actionId;
  let saved = continuation?.configRevision ?? null;
  setCharAction(charId, {status: 'rescuing', rescue: true, actionId, message: `${label}：${continuation ? '核對原單中' : '送出中'}…`, command: continuation?.commandId ?? null}); render();
  try {
    const final = continuation ? await rescueApi.readResult(actionId, charId, continuation, {signal: scope.signal, isCurrent: owns}) : await rescueApi.run(actionId, charId, {
      state: rescueState, values, signal: scope.signal, isCurrent: owns,
      onProgress: p => {
        if (!owns()) return;
        if (p.phase === 'saved') saved = p.configRevision;
        setCharAction(charId, {status: 'rescuing', message: `${label}：${RESCUE_PROGRESS_TEXT[p.phase]?.(p) ?? '處理中…'}`, ...(p.requestId ? {requestId: p.requestId} : {}), ...(p.resultUrl ? {resultUrl: p.resultUrl} : {}), ...(p.commandId ? {command: p.commandId, commandId: p.commandId} : {})}); render();
      },
    });
    if (!owns() || final.phase === 'cancelled') return;
    const identity = {requestId: final.requestId, commandId: final.commandId, command: final.commandId ?? null, resultUrl: final.resultUrl, configRevision: final.configRevision ?? saved};
    const savedNote = saved !== null ? `（設定已保存 configRevision ${saved}）` : '';
    if (confirmed(final)) setCharAction(charId, {...identity, status: 'confirmed', message: `救援成功：${label}（Native 已確認）`});
    else if (['pending', 'timeout', 'unknown'].includes(final.phase)) setCharAction(charId, {...identity, status: 'pending', message: `救援結果確認中：${label}${savedNote}，請核對原單，勿重新送出`});
    else setCharAction(charId, {...identity, status: 'failed', message: `救援失敗：${label}${savedNote}：${rescueErrorText(final.code ?? 'readback_mismatch')}${final.detail ? `：${final.detail}` : ''}`});
    pushEvent(final.phase === 'confirmed' ? 'INFO' : final.phase === 'failed' ? 'ERROR' : 'WARN', `rescue:${actionId}`, `#${charId} ${final.phase} req=${final.requestId ?? '—'} cmd=${final.commandId ?? '—'}`);
  } catch {if (owns()) setCharAction(charId, {status: 'pending', message: `${label}：結果確認中，請勿重複送出`});}
  finally {if (actionScopes.get(charId) === scope) {actionScopes.delete(charId); if (scope.isCurrent()) render();} scope.abort();}
}
async function checkRescue(charId) {
  const pending = state.charActions[charId];
  if (pending?.status === 'pending' && pending.resultUrl)
    await runRescue(charId, pending.actionId, null, {}, final => final.phase === 'confirmed', pending);
}
// Quarantine recovery: success only when the result GET says RECOVERED with ok.
async function runQuarantineRecovery(charId, rescueState = null) {
  await runRescue(charId, 'liftQuarantine', rescueState, {}, (final) => final.phase === 'confirmed' && final.state === 'RECOVERED');
}
async function runAdminFarm(charId) {
  if (actionScopes.has(charId) || RESCUE_BUSY.has(state.charActions[charId]?.status)) return;
  const scope = adminScope(), sameOwner = characterOwner(charId); actionScopes.set(charId, scope);
  const owns = () => scope.isCurrent() && actionScopes.get(charId) === scope && sameOwner();
  const options = {method: 'POST', signal: scope.signal, isCurrent: owns};
  setCharAction(charId, {status: 'activating', rescue: false, message: '啟用 SERVER_AGENT…'}); render();
  try {
    const activation = await api(`/api/admin/characters/${charId}/agent/autonomy`, options);
    if (!owns()) return;
    if (activation.status >= 500) throw Error('unknown_acceptance');
    if (!activation.ok || !activation.body?.ok) {
      const blocker = activation.body?.blocker ?? activation.body?.error ?? `HTTP ${activation.status}`;
      setCharAction(charId, {status: 'failed', message: blocker});
      pushEvent('ERROR', 'admin-farm', `#${charId} activation failed: ${blocker}`); return;
    }
    setCharAction(charId, {status: 'starting', message: '派送 start_farm…'}); render();
    const r = await api(`/api/admin/characters/${charId}/agent/farm`, options);
    if (!owns()) return;
    if (r.status >= 500) throw Error('unknown_acceptance');
    const body = r.body ?? {};
    if (r.ok && body.ok) setCharAction(charId, {status: 'confirmed', message: body.alreadyFarming ? '已在掛機' : '掛機已啟動', command: body.command?.commandId ?? null});
    else setCharAction(charId, {status: 'failed', message: body.blocker ?? body.error ?? `HTTP ${r.status}`});
    pushEvent(r.ok ? 'INFO' : 'ERROR', 'admin-farm', `#${charId} ${body.blocker ?? body.phase ?? body.error ?? r.status}`);
  } catch {if (owns()) setCharAction(charId, {status: 'pending', message: '掛機啟動結果確認中，請勿重複送出'});}
  finally {if (actionScopes.get(charId) === scope) {actionScopes.delete(charId); if (scope.isCurrent()) render();} scope.abort();}
}

/* ---------- lifecycle ---------- */
function confirmLifecycle(action) {
  const scope = beginModal();
  const online = Number.isFinite(state.health?.onlinePlayers) ? state.health.onlinePlayers : '—';
  const title = action === 'restart' ? 'Restart game server?' : action === 'stop' ? 'Stop game server?' : 'Start game server?';
  const box = el('modal').querySelector('.box');
  box.innerHTML = `<h4>${esc(title)}</h4><div class="muted">目前 onlinePlayers = ${esc(online)}</div>
    <div class="muted">${action === 'start' ? 'Start login/char/map via ro-stack.ps1.' : 'This stops login/char/map only. MariaDB and the Dashboard stay up.'}</div>
    <div class="actions"><button class="action" data-cancel>取消</button><button class="action danger" data-confirm>${esc(action.toUpperCase())}</button></div>`;
  el('modal').classList.add('on');
  box.querySelector('[data-cancel]').addEventListener('click', () => scope.close());
  box.querySelector('[data-confirm]').addEventListener('click', async () => {if (!scope.isCurrent()) return; scope.close(); await runLifecycle(action);});
}
async function runLifecycle(action) {
  if (state.busy || state.lifecyclePending) return;
  const scope = adminScope(); actionScopes.set('lifecycle', scope);
  state.lifecyclePending = action; state.busy = true; state.busyLabel = `${action.toUpperCase()}ING…`; render();
  try {
    const r = await api(`/api/admin/server/${action}`, {method: 'POST', signal: scope.signal, isCurrent: scope.isCurrent});
    if (!scope.isCurrent()) return;
    if (r.status >= 500) throw Error('unknown_acceptance');
    state.lifecyclePending = null;
    pushEvent(r.ok ? 'INFO' : 'ERROR', `lifecycle:${action}`, r.body?.state ?? (r.ok ? 'SUCCESS' : 'FAILED'));
  } catch {if (scope.isCurrent()) pushEvent('WARN', `lifecycle:${action}`, '結果未定，請看伺服器狀態');}
  finally {if (actionScopes.get('lifecycle') === scope) {actionScopes.delete('lifecycle'); state.busy = false; if (scope.isCurrent()) render();} scope.abort();}
}

/* ---------- data ---------- */
function beginRead(key) {
  readScopes.get(key)?.abort(); const scope = adminScope(); readScopes.set(key, scope);
  return {...scope, isCurrent: () => scope.isCurrent() && readScopes.get(key) === scope,
    finish() {if (readScopes.get(key) === scope) readScopes.delete(key); scope.abort();}};
}
async function readAdmin(key, path, adopt, origin) {
  const scope = beginRead(key), stop = () => scope.abort();
  origin?.signal.addEventListener('abort', stop, {once: true});
  const owns = () => scope.isCurrent() && (!origin || origin.isCurrent());
  try {
    const r = await api(path, {signal: scope.signal, isCurrent: owns});
    if (!owns()) return false;
    if (!r.ok) throw Object.assign(new Error(r.body?.error ?? `${key} failed`), {status: r.status});
    adopt(r.body); return true;
  } catch (error) {if (owns()) throw error; return false;}
  finally {origin?.signal.removeEventListener('abort', stop); scope.finish();}
}
async function loadStatus(origin) {return readAdmin('status', '/api/admin/server/status', body => {state.status = body;}, origin);}
async function loadInternalHealth(origin) {try {return await readAdmin('health', '/api/internal/health', body => {if (body) state.onlinePlayers = body.onlinePlayers;}, origin);} catch {return false;}}
async function loadCharacters(origin) {return readAdmin('characters', '/api/admin/characters', body => {state.characters = body?.characters ?? [];}, origin);}
async function refresh(force = false) {
  if (state.busy && !force) return;
  const scope = beginRead('refresh');
  if (!state.status) {state.loading = 'loading'; render();}
  try {
    const [status] = await Promise.all([loadStatus(scope), loadInternalHealth(scope), state.characters === null ? loadCharacters(scope) : Promise.resolve()]);
    if (!scope.isCurrent() || !status) return;
    state.health = computeHealth(state.status, state.characters);
    if (Number.isFinite(state.onlinePlayers)) state.health.onlinePlayers = state.onlinePlayers;
    state.loading = 'ok'; state.error = null; state.lastLoadedAt = Date.now();
    renderTop(); render();
  } catch (error) {
    if (!scope.isCurrent()) return;
    state.loading = 'error'; state.error = {status: error.status ?? '—', message: error.message};
    renderTop(); render();
  } finally {scope.finish();}
}

/* ---------- boot ---------- */
el('search').addEventListener('input', () => { state.search = el('search').value; render(); });
window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TABS.some(([k]) => k === t)) { selectTab(t); renderTabs(); renderTop(); render(); } });
if (!TABS.some(([k]) => k === state.tab)) state.tab = 'overview';
renderTabs(); renderLoading();
refresh(true);
// Status is loaded by the explicit Refresh action.
