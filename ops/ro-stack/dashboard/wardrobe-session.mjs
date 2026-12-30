// G8L-289 時裝圖鑑：這一頁目前角色的那一份資料（wardrobe-model.mjs），背包、角色頁和圖鑑共用。
// 資料只從兩處來：狀態推送的 f.cw（app.js 轉過來）和進圖鑑時推來的整份快照（native:service）。沒有輪詢、不讀伺服器。
import {createWardrobeModel} from './wardrobe-model.mjs';
import {WARDROBE_KIND} from './wardrobe-contract.mjs';
import {costumeSlots} from './wardrobe-slots.generated.mjs';
import {ReasonText} from './reason-text.generated.mjs';

const listeners = new Set();
let model = null;
const changed = () => { for (const listener of listeners) listener(model); };

// 這個角色的那一份；換了角色就換一份新的（舊的不再等，也不再畫）。畫面一律用角色編號來拿。
export function wardrobeOf(charId) {
  const id = Number(charId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (model?.charId !== id) { model?.close(); model = createWardrobeModel({charId: id, slotsOf: costumeSlots, onChange: changed}); }
  return model;
}
export const currentWardrobe = () => model;
// listener(model)：有變就叫；回傳停止聽的函式。
export function watchWardrobe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export const wardrobeField = (charId, cw) => wardrobeOf(charId)?.field(cw);
// 給玩家看的原因；空的是被換掉或離開了，不用說。
export const wardrobeReason = answer => (answer.ok || answer.replaced ? '' : answer.text ?? (answer.reason ? ReasonText.text(answer.reason, 'wardrobe') : ''));

globalThis.addEventListener?.('native:service', ({detail}) => { if (detail?.serviceKind === WARDROBE_KIND) wardrobeOf(detail.cid)?.page(detail); });
// 背包的「登錄圖鑑」鈕：圖鑑開放（這個檔案被載入）才有。
if (typeof document !== 'undefined') void import('./wardrobe-bag.mjs').catch(() => {});
// 世界樹的卡片也是：伺服器對這個角色開放了才出現。
globalThis.document?.querySelector?.('.world-tree-portal > [data-world-tree-service="wardrobe"]')?.removeAttribute('hidden');
// 開放時從身上脫下的那幾件，登入後提醒一次。沒有的人（幾乎所有人、每一次）不載入這個檔案。
let noticed = null;
watchWardrobe(one => { const {off} = one.view(); if (off.length && noticed !== one.charId && typeof document !== 'undefined') { noticed = one.charId; void import('./wardrobe-notice.mjs').then(({openNotice}) => openNotice(one, off), () => { noticed = null; }); } });
