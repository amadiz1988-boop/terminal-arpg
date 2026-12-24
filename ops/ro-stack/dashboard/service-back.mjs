// 離開世界樹服務只有一條路：回到世界樹七張卡片（使用者 12/24）。× 、手機上一頁／左滑、開服務失敗的返回鍵都走這裡；頁面不重新載入、連線不動。
export const toWorldTree = () => document.querySelector('[data-tab="quests"]')?.click();

// 手機的上一頁：開服務時在歷史紀錄放一筆，按上一頁先關服務。用別的方式關掉時把那一筆退掉，首頁按上一頁就和沒開過服務一樣。
let leaveService = null, retiring = false; // retiring：退掉那一筆要等瀏覽器回報，這之間又開了服務就等回報後再放新的一筆
export function holdBack(leave) {
  leaveService = leave;
  if (!retiring && !globalThis.history?.state?.service) globalThis.history?.pushState({service: true}, '');
}
export function dropBack() {
  if (!leaveService) return;
  leaveService = null;
  if (globalThis.history?.state?.service && !retiring) { retiring = true; globalThis.history.back(); }
}
globalThis.window?.addEventListener('popstate', () => {
  if (retiring) { retiring = false; if (leaveService) holdBack(leaveService); return; }
  const leave = leaveService; leaveService = null;
  if (leave && leave() === false) holdBack(leave); // 過場播到一半不能離開：把那一筆放回去
});
