// 離開世界樹服務只有一條路：回到世界樹七張卡片（使用者 12/24）。× 、手機上一頁／左滑、開服務失敗的返回鍵都走這裡；頁面不重新載入、連線不動。
export const toWorldTree = () => document.querySelector('[data-tab="quests"]')?.click();

// 手機的上一頁：開服務時在歷史紀錄放一筆，按上一頁先關服務。關掉後那一筆留著給下一次用（首頁多按一次上一頁沒有反應，不會離開遊戲）。
let leaveService = null;
export function holdBack(leave) {
  leaveService = leave;
  if (!globalThis.history?.state?.service) globalThis.history?.pushState({service: true}, '');
}
export const dropBack = () => { leaveService = null; };
globalThis.window?.addEventListener('popstate', () => {
  const leave = leaveService; leaveService = null;
  if (leave && leave() === false) holdBack(leave); // 過場播到一半不能離開：把那一筆放回去
});
