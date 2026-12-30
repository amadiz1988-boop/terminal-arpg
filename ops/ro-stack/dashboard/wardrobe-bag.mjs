/* eslint-disable no-undef -- lastState 是 app.js 的共用變數（畫面目前的狀態） */
// G8L-289 背包裡的時裝：道具說明多一顆「登錄圖鑑」。登錄後道具會消失，所以先問一次；有附魔的一定再說清楚。
// 圖鑑開放時伺服器才會推 f.cw，這個檔案才會載入（wardrobe-session.mjs）；沒開放就沒有這顆鈕。
import {currentWardrobe, watchWardrobe, wardrobeReason} from './wardrobe-session.mjs';
import {costumeSlots} from './wardrobe-slots.generated.mjs';
import {serviceDialog, loadStyle} from './service-shell.mjs';

const quiet = new Set(); // 這次開頁不再問的角色
// 附魔、卡片或隨機能力：登錄後會不見（Native costume_wardrobe 用同一個條件擋）。
export const hasEnchant = item => [...(item?.cardIds ?? []), ...(Array.isArray(item?.o) ? item.o.flat() : [])].some(value => Number(value) > 0);
export const canRegister = item => Number.isInteger(item?.inventoryIndex) && !item.equipped && costumeSlots(item.itemId).length > 0;

function confirmRegister(name, {enchanted, onOk, charId}) {
  const scene = document.createElement('div'); scene.className = 'svc svc-quiet wear-bag';
  document.querySelector('#game').append(scene);
  // 道具說明會因為「點到外面」或 Esc 自己關掉；在這個確認框裡按的不算。
  scene.addEventListener('click', event => event.stopPropagation()); scene.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
  const end = () => scene.remove();
  const dialog = serviceDialog(scene, {title: '登錄到圖鑑', okText: enchanted ? '附魔不要了，登錄' : '登錄', cancelText: '取消', onCancel: end, onSubmit: () => { if (again?.checked) quiet.add(charId); end(); onOk(); }});
  const line = document.createElement('p'); line.textContent = `登錄「${name}」後，道具會消失，不能換回來。之後在時裝圖鑑隨時能穿。`; dialog.body.append(line);
  let again = null;
  if (enchanted) { const warn = document.createElement('p'); warn.className = 'wear-warn'; warn.textContent = '這件有附魔。登錄後附魔也會消失。'; dialog.body.append(warn); } else {
    const label = document.createElement('label'); again = document.createElement('input'); again.type = 'checkbox'; label.className = 'wear-again'; label.append(again, '這次先不再問'); dialog.body.append(label);
  }
  dialog.ok.focus();
}

let shown = null;
globalThis.paintWardrobeKey = item => {
  shown = item;
  const lock = document.querySelector('#cardArtPreviewLock'); if (!lock) return;
  let key = document.querySelector('#cardArtPreviewWardrobe');
  if (!key) { key = document.createElement('button'); key.type = 'button'; key.id = 'cardArtPreviewWardrobe'; lock.before(key); void loadStyle('/wardrobe-ui.css'); }
  const model = currentWardrobe(), view = model?.view(), costume = Boolean(view?.ready && costumeSlots(item?.itemId).length), offer = costume && canRegister(item);
  if (costume && !item.equipped) document.querySelector('#cardArtPreviewAction')?.classList.add('hidden'); // 圖鑑開放後，時裝只能從圖鑑穿
  key.classList.toggle('hidden', !offer); if (!offer) return;
  const label = text => { if (shown === item) key.textContent = text; };
  // 圖鑑的內容打開過才知道有哪些；不知道就照樣給按，伺服器會說已經有了，道具不會扣。
  const owned = view.open && view.has(item.itemId), locked = Boolean(Number(item.fv));
  key.disabled = owned || locked || view.waiting.has(item.itemId); label(owned ? '圖鑑已有' : locked ? '先解鎖才能登錄' : view.waiting.has(item.itemId) ? '登錄中' : '登錄圖鑑');
  const send = async (enchant) => {
    if (shown === item) key.disabled = true; label('登錄中');
    const result = await model.register({itemId: item.itemId, inventoryIndex: item.inventoryIndex}, {dropEnchant: enchant});
    if (result.ok) return label('已登錄');
    if (result.reason === 'COSTUME_ENCHANTED' && !enchant) { if (shown === item) key.disabled = false; label('登錄圖鑑'); return ask(true); }
    label(wardrobeReason(result) || '登錄圖鑑'); if (shown === item) key.disabled = false;
  };
  const ask = enchanted => confirmRegister(window.roAssetResolver?.resolveItemName?.(item) ?? item.name ?? '時裝', {enchanted, charId: model.charId, onOk: () => void send(enchanted)});
  key.onclick = () => { const enchanted = hasEnchant(item); if (!enchanted && quiet.has(model.charId)) void send(false); else ask(enchanted); };
};

// 原本穿在身上、登入時被脫下的（f.cw 的 off）：提醒一次，按一下就登錄並穿上。不要的就留在背包，同一件不再問。
// 有附魔或上鎖的不在這裡問，留在背包由玩家自己決定。
let offering = false;
async function offerTakenOff(model) {
  const off = model?.view().off ?? []; if (offering || !off.length) return;
  const key = `wardrobe-off-${model.charId}`, told = new Set(JSON.parse(localStorage.getItem(key) ?? '[]'));
  const bag = typeof lastState !== 'undefined' && Number(lastState?.character?.charId) === model.charId ? lastState.inventory ?? [] : [];
  const rows = [...new Map(off.map(([slot, id]) => [id, slot])).keys()].filter(id => !told.has(id))
    .map(id => bag.find(item => item.itemId === id && canRegister(item) && !Number(item.fv) && !hasEnchant(item))).filter(Boolean);
  if (!rows.length) return;
  offering = true;
  const {costumeName} = await import('./wardrobe-ui.mjs'); await loadStyle('/wardrobe-ui.css');
  const scene = document.createElement('div'); scene.className = 'svc svc-quiet wear-bag'; document.querySelector('#game').append(scene);
  const end = () => { scene.remove(); offering = false; }, line = (text, className = '') => { const p = document.createElement('p'); p.className = className; p.textContent = text; return p; };
  const wearAll = async () => {
    dialog.ok.disabled = dialog.cancel.disabled = true; dialog.ok.textContent = '處理中'; let bad = '';
    while (rows.length && !bad) {
      const item = rows[0], made = await model.register(item);
      if (!made.ok && made.reason !== 'ALREADY_REGISTERED') { bad = wardrobeReason(made) || '沒有完成，請再試一次'; break; }
      const worn = await model.wear(costumeSlots(item.itemId)[0], item.itemId);
      if (!worn.ok) bad = `「${costumeName(item.itemId)}」已登錄，但沒穿上：${wardrobeReason(worn) || '請到時裝圖鑑穿'}`;
      rows.shift();
    }
    if (!bad) return end();
    note.textContent = bad; dialog.ok.disabled = dialog.cancel.disabled = false; dialog.ok.textContent = rows.length ? '再試一次' : '知道了'; dialog.cancel.hidden = !rows.length;
  };
  const dialog = serviceDialog(scene, {title: '時裝改從圖鑑穿', okText: '登錄並穿上', cancelText: '先放背包', onSubmit: () => { if (rows.length) void wearAll(); else end(); return false; },
    onCancel: () => { localStorage.setItem(key, JSON.stringify([...told, ...rows.map(item => item.itemId)])); end(); }});
  const list = document.createElement('div'); list.className = 'wear-taken';
  for (const {itemId} of rows) { const cell = document.createElement('span'), image = document.createElement('img'); image.className = 'wear-icon'; image.alt = ''; image.src = window.roAssetResolver?.resolveItemIcon?.(itemId) ?? ''; cell.append(image, costumeName(itemId)); list.append(cell); }
  const note = line('登錄後不能賣，也不能換回道具。', 'wear-warn');
  dialog.body.append(line('你原本穿著的時裝先放回背包了：'), list, note);
}
watchWardrobe(model => void offerTakenOff(model)); void offerTakenOff(currentWardrobe());
