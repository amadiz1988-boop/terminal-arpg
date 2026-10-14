// G8L-193 farm blocker hint. Server projects the latest Native STORAGE_FULL /
// GOAL_BLOCKED fact as state.farmBlocker; this maps it to fixed player text.
// Native facts.message stays in the log line only; hint text is fixed here.
const NOTICES = Object.freeze({
  'GOAL_BLOCKED:STORAGE_FULL': Object.freeze({
    tone: 'stop',
    title: '倉庫已滿',
    body: '倉庫已滿，掛機已停止。請整理倉庫或背包後再重新開始掛機。',
  }),
  'GOAL_BLOCKED:STORAGE_FULL:OVERWEIGHT': Object.freeze({
    tone: 'stop',
    title: '倉庫已滿',
    body: '倉庫已滿且角色超重，掛機已停止。請整理倉庫或背包後再重新開始掛機。',
  }),
  'GOAL_BLOCKED:STORAGE_FULL:BAG_FULL': Object.freeze({
    tone: 'stop',
    title: '倉庫已滿',
    body: '倉庫已滿且背包已滿，掛機已停止。請整理倉庫或背包後再重新開始掛機。',
  }),
  'STORAGE_FULL:STORAGE_FULL': Object.freeze({
    tone: 'light',
    title: '倉庫已滿',
    body: '倉庫已滿，暫停存倉，角色繼續掛機。',
  }),
  'GOAL_BLOCKED:SUPPLY_RETRY_EXHAUSTED': Object.freeze({
    tone: 'stop',
    title: '補給失敗',
    body: '補給重試已用盡，掛機已停止。請檢查補給設定後再重新開始掛機。',
  }),
  'GOAL_BLOCKED:STORAGE_ITEM_REJECTED': Object.freeze({
    tone: 'stop',
    title: '物品無法存倉',
    body: '有物品無法存入倉庫，掛機已停止。請檢查背包物品後再重新開始掛機。',
  }),
});

// Native facts.cause (OVERWEIGHT / BAG_FULL) picks the exact text; without it
// the neutral text is used.
export function farmNoticeFor(blocker) {
  if (!blocker) return null;
  const key = `${blocker.eventType}:${blocker.reason}`;
  return (blocker.cause && NOTICES[`${key}:${blocker.cause}`]) || NOTICES[key] || null;
}

let dismissedEventId = 0;

// Hide the current hint once a restart is accepted; the next state poll
// clears it for good once Native starts a new farm session.
export function dismissFarmNotice(root, blocker) {
  dismissedEventId = Number(blocker?.eventId) || dismissedEventId;
  if (root) root.hidden = true;
}

// Start AFK, hiding the hint only when start() resolves true. A rejected start
// (e.g. 409 ownership_conflict) leaves the character stopped, so it stays.
export async function startWithFarmNotice(root, blocker, start) {
  const ok = await start();
  if (ok === true) dismissFarmNotice(root, blocker);
  return ok;
}

export function renderFarmNotice(root, blocker) {
  if (!root) return null;
  const notice = Number(blocker?.eventId) && Number(blocker.eventId) === dismissedEventId
    ? null
    : farmNoticeFor(blocker);
  root.hidden = !notice;
  if (!notice) return null;
  root.dataset.tone = notice.tone;
  root.querySelector('.farm-notice-title').textContent = notice.title;
  root.querySelector('.farm-notice-body').textContent = notice.body;
  return notice;
}

if (typeof window !== 'undefined')
  window.GhostFarmNotice = Object.freeze({
    render: renderFarmNotice,
    dismiss: dismissFarmNotice,
    start: startWithFarmNotice,
  });
