// G8L-289 世界樹的「時裝圖鑑」：這裡只登記入口。畫面（wardrobe-ui.mjs）和它的樣式按下卡片才載入，影片播的時候就會到。
import {registerServiceEntry} from './service-entry.mjs';
import {loadStyle} from './service-shell.mjs';
import {toWorldTree} from './service-back.mjs';

const program = () => Promise.all([import('./wardrobe-ui.mjs'), loadStyle('/wardrobe-ui.css')]);
// 整份內容在這裡接：網路慢時它會比圖鑑的程式先到，等程式到了再交過去，不會漏。
window.addEventListener('native:service', ({detail}) => { if (detail?.serviceKind === 'WARDROBE') void import('./wardrobe-session.mjs').then(({wardrobeOf}) => wardrobeOf(detail.cid)?.page(detail)).catch(() => {}); });
let page = null;
const close = () => { page?.dispose(); page = null; };
// 資料對不上時重開一次：回世界樹再按同一張卡片，和玩家自己做的一樣。
const reopen = () => { toWorldTree(); document.querySelector('.world-tree-portal [data-world-tree-service="wardrobe"]')?.click(); };
registerServiceEntry('WARDROBE', {preview: true, program, close, async mount({host, entry, pending = false, isCurrent}) {
  const [{openWardrobe}] = await program();
  if (!isCurrent()) return undefined;
  close();
  page = openWardrobe(host, {charId: Number(window.getServiceEntryIdentity?.()), onClose: toWorldTree, reopen});
  const activate = (_snapshot, confirmed = entry) => {
    const receipt = confirmed?.receipt;
    if (receipt?.serviceKind !== 'WARDROBE' || receipt.npcName !== 'G8L_HubWardrobe' || receipt.targetMap !== 'g8l_hub') throw Error('WARDROBE_ENTRY_NOT_READY');
    page?.arrived();
  };
  if (pending) return activate;
  return activate();
}});
