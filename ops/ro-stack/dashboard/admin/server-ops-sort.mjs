import { RESCUE_ACTIONS } from './server-ops-rescue-api.mjs';

// Explicit sort ranks for the Server Ops admin tables.
//
// The Health column renders one of the existing character health keys
// (HEALTHY / DEGRADED / OFFLINE / DOWN, produced by `charHealthKey`). The sort
// must rank that SAME key explicitly — never the CSS class name, the rendered
// text, boolean truthiness or the current DOM order. Keeping the rank here as a
// pure module lets the browser and the test harness share one implementation.
//
// Ordering (rank ASC = best first):
//   HEALTHY(0) < DEGRADED(1) < DOWN(2) < OFFLINE(3) < UNKNOWN(4)
// HEALTHY therefore always forms one contiguous block; a missing/unknown key
// falls back to UNKNOWN instead of silently sorting as healthy.
export const CHARACTER_HEALTH_RANK = Object.freeze({
  HEALTHY: 0,
  DEGRADED: 1,
  DOWN: 2,
  OFFLINE: 3,
  UNKNOWN: 4,
});

export function characterHealthRank(healthKey) {
  const key = String(healthKey ?? '').toUpperCase();
  return Object.prototype.hasOwnProperty.call(CHARACTER_HEALTH_RANK, key)
    ? CHARACTER_HEALTH_RANK[key]
    : CHARACTER_HEALTH_RANK.UNKNOWN;
}

// Stable secondary sort for equal health ranks: char_id ascending, then name.
// This is what keeps same-health rows deterministic across re-renders.
export function compareCharacterHealth(left, right, direction = 1) {
  const rankDelta =
    (characterHealthRank(left?.health) - characterHealthRank(right?.health)) *
    (direction < 0 ? -1 : 1);
  if (rankDelta !== 0) return rankDelta;
  const leftId = Number(left?.charId);
  const rightId = Number(right?.charId);
  if (Number.isFinite(leftId) && Number.isFinite(rightId) && leftId !== rightId)
    return leftId - rightId;
  return String(left?.name ?? '').localeCompare(String(right?.name ?? ''), 'zh-Hant');
}

// ---------------------------------------------------------------------------
// Character status, abnormal-first ordering, filter/search and rescue decision
// (G8L-220). Pure helpers shared by server-ops.js and the node tests: no DOM,
// no fetch. Every rescue path maps to an EXISTING admin API; a state without a
// proper API returns a disabled decision carrying the reason and the API that
// would be needed, never an invented endpoint.

// tone → badge colour group; rank → abnormal-first order (lower = higher up).
export const STATUS_TONE_RANK = Object.freeze({ bad: 0, warn: 1, busy: 2, ok: 3, idle: 4, offline: 5 });

export const CHARACTER_STATUS = Object.freeze({
  QUARANTINED: { label: '隔離', tone: 'bad', abnormal: true, desc: 'SERVER_AGENT 偵測到異常並暫停此角色，需要安全恢復後才會再動作。' },
  SERVICE_FAILED: { label: '服務失敗', tone: 'bad', abnormal: true, desc: 'NPC 服務（倉庫、商店等）執行失敗，角色停在失敗狀態，需送出停止指令才會釋放。' },
  NPC_FAILED: { label: 'NPC 對話失敗', tone: 'bad', abnormal: true, desc: 'NPC 對話流程失敗，角色停在失敗狀態，需送出停止指令才會釋放。' },
  QUEST_FAILED: { label: '任務失敗', tone: 'bad', abnormal: true, desc: '自動任務流程失敗，角色停在失敗狀態，需送出停止指令才會釋放。' },
  ROUTE_FAILED: { label: '尋路失敗', tone: 'bad', abnormal: true, desc: '找不到前往目的地的路線，角色停在原地。' },
  DEAD: { label: '死亡', tone: 'bad', abnormal: true, desc: '角色已死亡，尚未回到存檔點。' },
  STALE: { label: '資料過期', tone: 'warn', abnormal: true, desc: 'Live 資料超過 15 秒沒有更新，畫面可能不是角色目前的狀態。' },
  NOT_ACTIVATED: { label: '未啟用自主代理', tone: 'warn', abnormal: true, desc: '此角色尚未交由 SERVER_AGENT 管理，不會自動行動。' },
  RECOVER: { label: '恢復中', tone: 'warn', abnormal: true, desc: '系統的自動恢復流程正在進行，完成後會回到待機或原工作。' },
  PLAYER: { label: '玩家控制', tone: 'ok', abnormal: false, desc: '玩家正在 Web 端操作此角色。' },
  FARM: { label: '指定掛機', tone: 'ok', abnormal: false, desc: '依指定的地圖與目標自動打怪。' },
  SUPPLY: { label: '補給中', tone: 'busy', abnormal: false, desc: '回城購買補給品或存放物品。' },
  RETURN: { label: '返回掛機地', tone: 'busy', abnormal: false, desc: '補給完成，正在走回掛機地圖。' },
  QUEST: { label: '任務中', tone: 'busy', abnormal: false, desc: '正在執行自動任務。' },
  SERVICE: { label: '服務互動中', tone: 'busy', abnormal: false, desc: '正在與 NPC 互動（倉庫、商店等）。' },
  MOVE: { label: '移動中', tone: 'busy', abnormal: false, desc: '正在前往目的地。' },
  IDLE: { label: '待機', tone: 'idle', abnormal: false, desc: 'SERVER_AGENT 常駐中，目前沒有指派工作。' },
  OFFLINE: { label: '離線', tone: 'offline', abnormal: false, desc: '角色不在線上，SERVER_AGENT 也沒有常駐。' },
  OTHER: { label: '其他模式', tone: 'busy', abnormal: false, desc: '未對照的代理模式，顯示原始代碼。' },
  UNKNOWN: { label: '未知', tone: 'warn', abnormal: false, desc: '沒有足夠資料判斷目前狀態。' },
});

const FAILED_MODES = ['SERVICE_FAILED', 'NPC_FAILED', 'QUEST_FAILED', 'ROUTE_FAILED'];
const up = (v) => String(v ?? '').toUpperCase();
const statusOf = (key, extra = {}) => ({ key, ...CHARACTER_STATUS[key], ...extra });

// Control mode = what the character is doing. Quarantine and failure modes are
// checked before ownership so a stuck character is never hidden as 玩家控制.
export function controlMode(c) {
  const owner = up(c?.controlOwner);
  const mode = up(c?.agentMode);
  const phase = `${c?.runtimePhase || ''} ${c?.taskPhase || ''} ${c?.runtimeState || ''}`.toUpperCase();
  const own = up(c?.ownershipState);
  if (own.includes('QUARANTIN') || phase.includes('QUARANTIN')) return statusOf('QUARANTINED');
  const failed = FAILED_MODES.find((m) => mode === m || phase.includes(m));
  if (failed) return statusOf(failed);
  if (mode === 'DEAD' || phase.includes('DEAD')) return statusOf('DEAD');
  if (owner === 'PLAYER' || owner === 'WEB') return statusOf('PLAYER');
  if (phase.includes('RECOVER') || mode.includes('RECOVER')) return statusOf('RECOVER');
  if (phase.includes('SUPPLY') || phase.includes('SUPPLIES')) return statusOf('SUPPLY');
  if (phase.includes('RETURN')) return statusOf('RETURN');
  if (phase.includes('QUEST') || mode.includes('QUEST')) return statusOf('QUEST');
  if (mode.includes('SERVICE_INTERACTION') || mode.includes('NPC_')) return statusOf('SERVICE');
  if (phase.includes('MOVE') || phase.includes('NAVIGAT') || mode.includes('NAVIGAT')) return statusOf('MOVE');
  if (mode.includes('IDLE')) return statusOf('IDLE');
  if (mode.includes('FARM') || phase.includes('FARM') || phase.includes('GRIND')) return statusOf('FARM');
  if (!c?.resident && !mode) return statusOf(owner === 'SERVER_AGENT' ? 'OFFLINE' : 'NOT_ACTIVATED');
  if (mode) return statusOf('OTHER', { label: mode });
  return statusOf('UNKNOWN');
}

// Overall status shown on the character row: a bad control mode wins; stale
// live data comes next because every other field may be outdated.
export function characterStatus(c) {
  const cm = controlMode(c);
  if (cm.tone === 'bad') return cm;
  if (up(c?.freshness) === 'STALE') return statusOf('STALE');
  return cm;
}

export function isAbnormal(c) { return Boolean(characterStatus(c).abnormal); }

export function characterStatusRank(c) {
  const s = characterStatus(c);
  return STATUS_TONE_RANK[s.tone] ?? STATUS_TONE_RANK.warn;
}

// Default characters order: abnormal first (bad, then warn), then the rest by
// tone; ties by char_id so re-renders stay stable.
export function compareCharactersAbnormalFirst(left, right) {
  const delta = Number(isAbnormal(right)) - Number(isAbnormal(left)) ||
    characterStatusRank(left) - characterStatusRank(right);
  if (delta !== 0) return delta;
  return (Number(left?.charId) || 0) - (Number(right?.charId) || 0);
}

// Status chip filter: ALL, ABNORMAL, or one status key.
export function matchesStatusChip(c, chip) {
  if (!chip || chip === 'ALL') return true;
  if (chip === 'ABNORMAL') return isAbnormal(c);
  return characterStatus(c).key === chip;
}

// Search: name, CID, account name or AID (case-insensitive substring).
export function matchesCharacterQuery(c, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return true;
  return [c?.name, c?.charId, c?.accountName, c?.accountId]
    .some((v) => v !== undefined && v !== null && String(v).toLowerCase().includes(q));
}

export function statusChipCounts(list) {
  const counts = { ALL: 0, ABNORMAL: 0 };
  for (const c of list ?? []) {
    counts.ALL += 1;
    if (isAbnormal(c)) counts.ABNORMAL += 1;
    const key = characterStatus(c).key;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

// Rescue options per status. Endpoints live in server-ops-rescue-api.mjs; this
// table only says WHICH actions make sense for a status (first = recommended).
export const RESCUE_PLAN = Object.freeze({
  QUARANTINED: ['liftQuarantine'],
  SERVICE_FAILED: ['stopAfk', 'storageDeposit', 'setSupplyRules'],
  NPC_FAILED: ['stopAfk'],
  QUEST_FAILED: ['stopAfk'],
  ROUTE_FAILED: ['setGrindTarget', 'stopAfk'],
  NOT_ACTIVATED: ['activateAgent'],
});
// Opened from a character's detail drawer (救援工具): any SERVER_AGENT character.
export const RESCUE_TOOLS_PLAN = Object.freeze(['stopAfk', 'setGrindTarget', 'setSupplyRules', 'storageDeposit']);
const EXCLUSIVE_PLANS = new Set(['QUARANTINED', 'NOT_ACTIVATED']);
const NO_ACTION_REASON = Object.freeze({
  DEAD: '角色死亡：目前沒有復活／回存檔點的救援動作。',
  STALE: 'Live 資料過期屬於 map-server／Persistent Agent 層問題，沒有單一角色救援動作；請先到「伺服器」頁檢查。',
  RECOVER: '系統自動恢復進行中，請等待完成後再判斷。',
});
export const RESCUE_API_PENDING_REASON = '後端救援 API 尚未部署';

// Rescue decision for one character.
//   busy        – a rescue for this character is already running in this page
//   isAvailable – (actionId) => boolean, from the rescue API layer
//   manual      – opened from 救援工具 (any character), not only abnormal ones
// → { show, enabled, reason, recommended, actions: [{ id, label, enabled, reason, recommended }] }
export function rescueDecision(c, { busy = false, isAvailable = () => false, manual = false } = {}) {
  const status = characterStatus(c);
  const result = { show: false, enabled: false, reason: '', recommended: null, actions: [] };
  if (!status.abnormal && !manual) return result;
  result.show = true;
  let plan = [...(RESCUE_PLAN[status.key] ?? [])];
  if (manual && !EXCLUSIVE_PLANS.has(status.key))
    plan = [...plan, ...RESCUE_TOOLS_PLAN.filter((id) => !plan.includes(id))];
  if (!plan.length) {
    result.reason = NO_ACTION_REASON[status.key] ?? '此狀態沒有對應的救援動作。';
    return result;
  }
  let block = null;
  if (status.key === 'QUARANTINED') {
    const both = up(c?.ownershipState) === 'QUARANTINED' && up(c?.runtimeState) === 'QUARANTINED';
    if (!both) block = '隔離狀態不完整（擁有權與執行狀態不一致），解除隔離會被後端拒絕；請先檢查權威狀態。';
    else if (c?.online) block = '角色目前在遊戲中（char.online=1），後端只接受離線角色解除隔離。';
  } else if (status.key === 'NOT_ACTIVATED' && c?.online) {
    block = '角色目前在遊戲中（char.online=1），後端只接受離線角色交由 SERVER_AGENT 接管。';
  }
  const mode = up(c?.agentMode);
  const idle = mode === 'PERSISTENT_IDLE';
  // Backend gates: storage needs PERSISTENT_IDLE (Kafra snapshot), supply-rules needs PERSISTENT_IDLE or AUTO_FARM.
  const supplyMode = idle || mode === 'AUTO_FARM';
  result.actions = plan.map((id, index) => {
    const label = RESCUE_ACTIONS[id]?.label ?? id;
    const available = isAvailable(id);
    const needsIdle = (id === 'storageDeposit' && !idle) || (id === 'setSupplyRules' && !supplyMode);
    const reason = block ?? (busy ? '救援執行中，請等待結果。'
      : !available ? RESCUE_API_PENDING_REASON
        : needsIdle ? (id === 'storageDeposit' ? '存倉前需先「停止掛機」回到待機（PERSISTENT_IDLE）。' : '修改補給需先「停止掛機」回到待機或掛機中（SUPPLY_REQUIRES_SAFE_STOP）。')
          : RESCUE_ACTIONS[id]?.desc ?? '');
    return { id, label, enabled: !block && !busy && available && !needsIdle, reason, recommended: index === 0 && status.abnormal };
  });
  result.recommended = status.abnormal ? plan[0] : null;
  result.enabled = result.actions.some((a) => a.enabled);
  const first = result.actions.find((a) => a.enabled);
  if (block) result.reason = block;
  else if (busy) result.reason = '救援執行中，請等待結果。';
  else if (!status.abnormal) result.reason = '救援工具：可對此角色送出管理員救援動作。';
  else if (first) result.reason = `${status.label}：建議「${result.actions[0].label}」${first.id !== plan[0] ? `（目前可用：${first.label}）` : ''}`;
  else result.reason = `${status.label}：建議「${result.actions[0].label}」，${result.actions[0].reason}`;
  return result;
}

// Backend error codes → operator-readable Chinese (spec 錯誤回應 + existing routes).
export const RESCUE_ERROR_TEXT = Object.freeze({
  NOT_QUARANTINED: '角色已不在隔離狀態',
  RECOVERY_PRECONDITION_BLOCKED: '解除隔離前提不符（需離線、HP>0、有效最後地圖且由 SERVER_AGENT 管理）',
  RECOVERY_NATIVE_COMMAND_PENDING: '仍有 Native 指令執行中，隔離與既有指令保持不變',
  COMMAND_ADMISSION_FAILED: '指令未被接受（狀態已變更或已有恢復指令排隊）',
  stale_revision: '角色狀態已變更（revision 不符），請重新開啟救援視窗讀取最新狀態',
  CONFIG_REVISION_CONFLICT: '補給設定已被其他人修改，請重新開啟救援視窗',
  idempotency_conflict: '同一 requestId 的指令內容不符',
  operation_in_progress: '此角色已有操作執行中',
  SERVER_AGENT_REQUIRED: '角色不是由 SERVER_AGENT 管理',
  agent_position_unavailable: '無法取得角色權威位置',
  KAFRA_SELECTION_STALE: '倉庫或背包內容已變更，請重新開啟救援視窗',
  KAFRA_SERVICE_UNAVAILABLE: 'Kafra 倉庫服務不可用',
  KAFRA_NO_STORABLE_ITEM: '背包沒有可存倉物品（後端 storable 全為 false 或未提供）',
  KAFRA_ITEM_NOT_STORABLE: '此物品不可存倉（後端 storable=false 或未提供）',
  CAPABILITY_NOT_NATIVE: 'Native 尚未啟用此能力',
  BACKUP_FAILED: '操作前備份失敗，未送出指令',
  AUDIT_FAILED: '稽核寫入失敗，未送出指令',
  rescue_unavailable: '救援服務暫時無法使用',
  RESCUE_RESULT_UNKNOWN: '操作已受理但結果未知，已阻擋自動重執行，請查核權威狀態',
  SUPPLY_REQUIRES_SAFE_STOP: '修改補給前需先停止掛機（只接受 PERSISTENT_IDLE 或 AUTO_FARM）',
  SUPPLY_POLICY_UNAVAILABLE: '補給設定無法轉成 Native 補給政策',
  CONFIG_EXECUTOR_UNAVAILABLE: '此補給設定沒有可用的執行器',
  farm_activation_settling: '掛機啟動指令尚未結束，請稍後再停止',
  KAFRA_READBACK_STALE: 'Kafra 倉庫快照過期，請重新開啟救援視窗',
  KAFRA_SCHEMA_UNAVAILABLE: 'Kafra 倉庫資料表不可用',
  KAFRA_OWNER_UNAVAILABLE: '角色不是由 SERVER_AGENT 管理，無法讀取倉庫',
  invalid_request_id: 'requestId 格式不正確',
  invalid_char_id: '角色 ID 不正確',
  invalid_payload: '送出的內容不符規格',
  origin_denied: '來源被拒絕',
  support_admin_boundary: '支援 session 不可操作管理功能',
  admin_auth_required: '需要管理者身分',
  character_not_found: '找不到角色',
  command_not_found: '找不到指令',
  method_not_allowed: 'HTTP 方法不符',
  invalid_transition: 'Native 拒絕：目前狀態不允許此轉換',
  readback_mismatch: 'Native 已回覆但權威 readback 不相符',
  confirmation_timeout: '時限內未確認，未自動重試，請稍後重新整理檢查權威狀態',
  missing_command_id: '後端回應缺少 commandId',
  rescue_state_unavailable: '無法讀取救援前狀態（rescue-state）',
  rescue_api_not_deployed: '後端救援 API 尚未部署',
  invalid_map_id: '地圖 ID 格式不正確',
  invalid_item: '請選擇要存倉的物品',
  invalid_quantity: '數量不正確',
  invalid_supply: '補給設定格式不正確',
  network_error: '網路錯誤',
  recovery_unavailable: '恢復服務暫時無法使用',
  character_online: '角色在遊戲中，需先離線',
  agent_quarantined: '角色已被隔離，請改用解除隔離',
  resident_not_confirmed: '90 秒內未確認 SERVER_AGENT 常駐',
  agent_state_unsupported: '代理狀態不支援此操作',
  task_already_active: '角色已有工作執行中',
  farm_target_unresolved: '尚未設定掛機目標',
  not_resident: 'SERVER_AGENT 尚未常駐',
  rollout_not_allowlisted: '角色不在自主代理開放名單',
});
export function rescueErrorText(code) {
  const key = String(code ?? '');
  return RESCUE_ERROR_TEXT[key] ? `${RESCUE_ERROR_TEXT[key]}（${key}）` : (key || '未知錯誤');
}
