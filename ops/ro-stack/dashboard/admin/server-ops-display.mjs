// Pure formatting and health projection shared by the admin page and its source fixtures.
import {controlMode} from './server-ops-sort.mjs';
const TONE_CLASS = { bad: 'tone-bad', warn: 'tone-warn', busy: 'tone-busy', ok: 'tone-ok', idle: 'tone-idle', offline: 'tone-offline' };
const HEALTH_RANK = { DOWN: 3, ERROR: 3, QUARANTINED: 3, FAILED: 3, DEGRADED: 2, STALE: 2, RECOVERING: 2, OFFLINE: 2, UNKNOWN: 1, HEALTHY: 0, LIVE: 0, ONLINE: 0, FRESH: 0, SUCCESS: 0 };

const STATUS_LABELS = {
  ALL: '全部', HEALTHY: '健康', LIVE: '即時', FRESH: '新鮮', ONLINE: '在線',
  DEGRADED: '降級', STALE: '資料過期', OFFLINE: '離線', UNKNOWN: '未知',
  DOWN: '停止', ERROR: '錯誤', FAILED: '失敗', QUARANTINED: '隔離',
  RECOVERING: '恢復中', SUCCESS: '成功', AVAILABLE: '可用', UNAVAILABLE: '不可用',
  MOVEMENT: '移動', COMBAT: '戰鬥', ERROR_ONLY: '錯誤',
  PLAYER_OVERRIDE: '玩家指定', DEFAULT_POLICY: '預設政策', UNCLASSIFIED: '未分類',
  PLAYER: '玩家', WEB: 'Web', SERVER_AGENT: '伺服器代理', AUTO_FARM: '自動掛機',
  PERSISTENT_IDLE: '持續待機', SUPPLY: '補給', RETURN_TO_FARM: '返回掛機地',
  NAVIGATION: '導航中', FARM: '掛機中', IDLE: '待機', RUNNING: '執行中',
  STOPPED: '已停止', RESIDENT: '常駐', ACTIVE: '啟用',
  YES: '是', NO: '否',
};
const EVENT_LABELS = {
  MAP_CHANGED: '地圖切換', MONSTER_TARGET: '鎖定怪物', MONSTER_ATTACK: '攻擊怪物',
  MONSTER_HIT: '命中怪物', MONSTER_KILL: '擊殺怪物', LOOT_ACQUIRED: '取得戰利品',
  PLAYER_DEATH: '角色死亡',
};
const labelStatus = (value) => STATUS_LABELS[String(value ?? '').toUpperCase()] ?? String(value ?? '—');
const labelEvent = (value) => EVENT_LABELS[String(value ?? '').toUpperCase()] ?? String(value ?? '事件');


const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dot = (s) => `<span class="dot ${esc(s)}" title="${esc(s)}"></span>`;
const badge = (s) => `<span class="badge ${esc(s)}" title="${esc(s)}">${esc(labelStatus(s))}</span>`;
function fmtBytes(n) {
  if (!Number.isFinite(Number(n)) || Number(n) <= 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let v = Number(n), i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(1)} ${u[i]}`;
}
function fmtMs(ms) {
  const v = Number(ms); if (!Number.isFinite(v) || v <= 0) return '—';
  const s = Math.floor(v / 1000);
  if (s < 60) return `${s}s`; if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
function fmtWhen(ts) { return ts ? new Date(ts).toLocaleTimeString() : '—'; }
function fmtAgo(ms) {
  const s = Math.floor(Number(ms) / 1000);
  if (!Number.isFinite(s) || s < 0) return '—';
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  return `${Math.floor(s / 86400)} 天前`;
}
function bar(percent, warn = 70, crit = 90) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  return `<span class="${p >= crit ? 'bar crit' : p >= warn ? 'bar warn' : 'bar'}"><i style="width:${p}%"></i></span> <span class="muted">${p}%</span>`;
}

function jobName(character) {
  if (character && typeof character === 'object' && character.jobName) return character.jobName;
  const classId = typeof character === 'object' ? character?.classId : character;
  // The server resolves job names (job-name-resolver.mjs); an unmapped class stays visible as its id.
  return `未支援職業 (#${classId})`;
}

function freshnessLabel(value) {
  return ({ LIVE: '即時', STALE: '資料過期', OFFLINE: '目前離線', UNKNOWN: '新鮮度未知' })[String(value ?? '').toUpperCase()] ?? '新鮮度未知';
}
function activityEmpty(c, kind) {
  if (c.activitySourceStatus === 'UNAVAILABLE') return '資料來源異常';
  return kind === 'movement' ? '尚無地圖轉移紀錄' : '尚無戰鬥紀錄';
}
function activityWhen(activity, empty) {
  if (!activity?.at) return empty;
  return fmtWhen(activity.at);
}
function activityLabel(c, kind) {
  const activity = kind === 'movement' ? c.lastMovement : c.lastCombat;
  if (!activity) return activityEmpty(c, kind);
  if (kind === 'movement') {
    const from = activity.fromMap || '—', to = activity.toMap || '—';
    return `${activityWhen(activity, '—')} · ${from} → ${to}${activity.gap ? ' · 座標未提供' : ''}`;
  }
  const target = activity.targetName || (activity.targetMobId ? `怪物 #${activity.targetMobId}` : '目標未提供');
  const damage = Number.isFinite(Number(activity.damage)) ? ` · 傷害 ${Number(activity.damage)}` : '';
  return `${activityWhen(activity, '—')} · ${labelEvent(activity.eventType)} · ${target}${damage}`;
}

// Web presence from the low-frequency heartbeat; an unexpired session is NOT presence.
function webPresence(c) {
  const t = Number(c.lastWebActivityAt) || 0;
  if (!t) return { state: 'UNKNOWN', label: '—' };
  const idle = Date.now() - t;
  return idle <= 60_000 ? { state: 'ONLINE', label: '● Web 在線', idle } : { state: 'OFFLINE', label: `Web 離線 · ${fmtAgo(idle)}`, idle };
}
// controlMode()/characterStatus() live in server-ops-sort.mjs so the tests and
// the page share one status table (Chinese label + explanation + tone).
function statusBadge(s, withDesc = false) {
  return `<span class="badge ${TONE_CLASS[s.tone] ?? 'tone-warn'}" title="${esc(s.desc)}">${esc(s.label)}</span>${withDesc ? `<div class="status-desc">${esc(s.desc)}</div>` : ''}`;
}


function computeHealth(status, chars) {
  const by = Object.fromEntries((status?.connectivity ?? []).map((c) => [c.component, c]));
  const web = status?.webExperience ?? { checks: [], readModel: {} };
  const webWorst = (web.checks ?? []).map((c) => (c.consecutiveFailures > 0 ? (c.status === 'DOWN' ? 'DOWN' : 'DEGRADED') : 'HEALTHY')).reduce((a, v) => (HEALTH_RANK[v] > HEALTH_RANK[a] ? v : a), 'HEALTHY');
  const lights = [
    ['Database', by.DATABASE?.applicationHealth ?? 'UNKNOWN'], ['Login', by.LOGIN?.applicationHealth ?? 'UNKNOWN'],
    ['Char', by.CHAR?.applicationHealth ?? 'UNKNOWN'], ['Map', by.MAP?.applicationHealth ?? 'UNKNOWN'],
    ['Persistent Agent', by.PERSISTENT_AGENT?.applicationHealth ?? 'UNKNOWN'], ['Dashboard', by.DASHBOARD?.applicationHealth ?? 'UNKNOWN'],
    ['Web Experience', webWorst],
  ];
  const overall = lights.some(([, v]) => v === 'DOWN') ? 'DOWN' : lights.some(([, v]) => v === 'DEGRADED') ? 'DEGRADED' : status?.overallHealth === 'HEALTHY' ? 'HEALTHY' : 'UNKNOWN';
  return { lights, overall, by, web, procs: status?.processes ?? {}, readModel: web.readModel ?? {}, chars: chars ?? [], status };
}
function computeAlerts(h) {
  const out = [];
  const rm = h.readModel ?? {};
  if (rm.liveState && rm.liveState !== 'LIVE') out.push({ sev: rm.liveState === 'OFFLINE' ? 'ERROR' : 'WARN', text: `Read model ${rm.liveState}${Number.isFinite(rm.readModelAgeMs) ? ` (${fmtAgo(rm.readModelAgeMs)})` : ''}` });
  for (const c of h.web.checks ?? []) if (c.consecutiveFailures > 0) out.push({ sev: c.status === 'DOWN' ? 'ERROR' : 'WARN', text: `Web experience: ${c.name} ×${c.consecutiveFailures}${c.lastError ? ` (${c.lastError})` : ''}` });
  for (const [n, v] of h.lights) if (v === 'DOWN') out.push({ sev: 'ERROR', text: `${n} DOWN` });
  for (const [n, v] of h.lights) if (v === 'DEGRADED') out.push({ sev: 'WARN', text: `${n} DEGRADED` });
  if (h.status?.snapshotStatus && h.status.snapshotStatus !== 'FRESH') out.push({ sev: 'WARN', text: `Metrics sampler ${h.status.snapshotStatus}` });
  const stalled = (h.chars ?? []).filter((c) => Number.isFinite(c.liveAgeMs) && c.liveAgeMs > 60_000).length;
  if (stalled > 0) out.push({ sev: 'WARN', text: `${stalled} character(s) with stale live data (>60s)` });
  const quarantined = (h.chars ?? []).filter((c) => controlMode(c).key === 'QUARANTINED').length;
  if (quarantined > 0) out.push({ sev: 'ERROR', text: `${quarantined} quarantined character(s)` });
  const mp = h.procs?.map;
  if (mp && Number(mp.privateBytes) > 900 * 1024 * 1024) out.push({ sev: 'WARN', text: `map-server private bytes high (${fmtBytes(mp.privateBytes)})` });
  return out;
}


export {TONE_CLASS, HEALTH_RANK, esc, dot, badge, fmtBytes, fmtMs, fmtWhen, fmtAgo, bar, jobName, freshnessLabel, activityEmpty, activityLabel, webPresence, statusBadge, labelStatus, labelEvent, computeHealth, computeAlerts};
