/* eslint-disable no-undef -- lastState 是 app.js 的共用變數（畫面目前的狀態） */
// G8L-289 圖鑑開放時，身上那幾件不能自動登錄的（A／B／C、有附魔的）已經放回背包：登入後說一次是哪幾件，可以當場登錄並穿回去。
// 名單由伺服器推來（f.cw.off）；關掉就告訴伺服器，換裝置、重新登入都不再出現。
import {wardrobeReason} from './wardrobe-session.mjs';
import {costumeSlots} from './wardrobe-slots.generated.mjs';
import {canRegister, confirmRegister, hasEnchant} from './wardrobe-bag.mjs';
import {costumeName, icon} from './wardrobe-ui.mjs';
import {serviceDialog, loadStyle} from './service-shell.mjs';

const make = (tag, className = '', text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
// 同一件有好幾個時，先用沒附魔、沒上鎖的。
const rowOf = id => (lastState?.inventory ?? []).filter(item => item.itemId === id && canRegister(item)).sort((a, b) => Number(hasEnchant(a)) - Number(hasEnchant(b)) || Number(a.fv ?? 0) - Number(b.fv ?? 0))[0];

export async function openNotice(model, off) {
  await loadStyle('/wardrobe-ui.css').catch(() => {});
  const scene = make('div', 'svc svc-quiet wear-bag'); document.querySelector('#game').append(scene);
  const end = () => { scene.remove(); void model.offSeen(); };
  const dialog = serviceDialog(scene, {title: '時裝放回背包了', okText: '關閉，其他的先放背包', className: 'wear-notice', onSubmit: end, onCancel: end});
  dialog.cancel.remove(); dialog.ok.className = 'svc-plain';
  dialog.body.append(make('p', '', '時裝圖鑑開放了，之後從圖鑑穿時裝。這幾件從身上脫下，放在背包：'));
  for (const id of off) {
    const row = make('div', 'wear-back'), name = costumeName(id), go = make('button', 'svc-key', '登錄並穿上'), side = make('div', 'wear-back-go'), said = make('small', '', '登錄後不能賣、不能拿回');
    go.type = 'button'; go.setAttribute('aria-label', `登錄並穿上「${name}」`); said.setAttribute('role', 'status');
    row.dataset.item = id; side.append(go, said); row.append(icon(id), make('b', '', name), side); dialog.body.append(row);
    const stop = text => { go.disabled = false; said.textContent = text || '登錄後不能賣、不能拿回'; };
    const wear = async () => {
      go.disabled = true; said.textContent = '';
      const worn = await model.wear(costumeSlots(id)[0], id);
      if (!worn.ok) { go.textContent = '穿上'; go.onclick = wear; return stop(`已登錄。${wardrobeReason(worn)}`); }
      go.textContent = '已穿上'; said.textContent = '已登錄到圖鑑';
      return undefined;
    };
    const register = async dropEnchant => {
      const item = rowOf(id); if (!item) return stop('背包裡找不到這件');
      go.disabled = true;
      const done = await model.register({itemId: id, inventoryIndex: item.inventoryIndex}, {dropEnchant});
      if (done.reason === 'COSTUME_ENCHANTED' && !dropEnchant) { stop(); return warn(); }
      return done.ok || done.reason === 'ALREADY_REGISTERED' ? wear() : stop(wardrobeReason(done));
    };
    const warn = () => confirmRegister(name, {enchanted: true, okText: '登錄並穿上', charId: model.charId, onOk: () => void register(true)});
    go.onclick = () => { const item = rowOf(id); if (item && hasEnchant(item)) warn(); else void register(false); };
  }
  dialog.ok.focus();
}
