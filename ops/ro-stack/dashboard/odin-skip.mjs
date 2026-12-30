// G8L-211 大招的「跳過」（使用者 12/29：「看過，我覺得可以跳過，但是那個 skip 就是做在比較不明顯的右下角」）。每個大招共用：斷界（odin-strike.mjs）用這份，指滅的遊戲版也用這份。
// 分三塊：看過沒有（seenStore）、右下角那顆鈕（createSkip）、按下去之後怎麼收（createEnding）。畫什麼、停什麼聲音由大招自己給。沒有計時器：大招每畫一格叫一次 step，畫面停了鈕也不會自己冒出來。
// 跳過不是取消：傷害照伺服器的時刻落下，只是不看了。斷線、換圖、倒地才是取消，走大招自己的收法。
import { shownStore } from './odin-strike-gesture.mjs';

export const SKIP = Object.freeze({ afterMs: 1000, inMs: 350, outMs: 400, alpha: 0.6, z: 43 }); // 開演後多久才出現、多久淡入；按下後多久淡完；多透明；疊在哪一層（等級字 42、43 之上，視窗之下）
export const seenStore = storage => shownStore(storage, 'roUltimateSeen'); // 看過完整版的大招，存在這支裝置；讀不到＝當沒看過

// id 哪個大招；press() 玩家按了（回 false＝現在還不能跳，鈕留著）；edge() 畫面的右、下緣離視窗邊多遠 { right, bottom }（css px）；mount() 掛在哪
export function createSkip({ id, doc, press, edge = () => ({ right: 10, bottom: 10 }), mount, store = seenStore() }) {
  let root = null; const hide = () => { root?.remove(); root = null; };
  function show() { // 看得到的只有小小一塊玻璃，按得到的範圍是整顆鈕。不用 backdrop-filter：畫面每格都在變，iPhone 會每格重算一次模糊
    const { right, bottom } = edge(), chip = doc.createElement('span'); root = doc.createElement('button'); root.type = 'button'; root.className = 'odin-skip'; chip.textContent = '跳過';
    root.style.cssText = `position:fixed;z-index:${SKIP.z};right:max(${Math.round(right)}px,calc(env(safe-area-inset-right) + 6px));bottom:max(${Math.round(bottom)}px,calc(env(safe-area-inset-bottom) + 6px));display:grid;place-items:center;min-width:64px;min-height:44px;margin:0;padding:0;border:0;background:none;box-shadow:none;opacity:${SKIP.alpha};cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent`;
    chip.style.cssText = 'padding:3px 11px;border:1px solid rgb(255 255 255 / 30%);border-radius:999px;background:rgb(12 20 38 / 58%);color:#fff;font:600 12px/1.5 "Microsoft JhengHei","PingFang TC","Noto Sans TC",sans-serif;letter-spacing:.12em'; // 玻璃與字照 game-glass.css（--glass-icon-fill、--glass-font）
    root.append(chip); root.onclick = () => { if (press() !== false) hide(); }; (mount?.() ?? doc.body).append(root); root.animate?.([{ opacity: 0, offset: 0 }], { duration: SKIP.inMs, easing: 'ease-out' });
  }
  return { step(ms) { if (!root && ms >= SKIP.afterMs && store.has(id)) show(); }, hide, shown: () => root !== null, watched() { store.add(id); } }; // step：開演後第幾毫秒；watched：從頭到尾演完一次
}

// 按了跳過、畫面淡完之後，可不可以跳總傷害。healed 擋風玻璃補好了（斷界沒有裂痕，一直是 true）；refused 伺服器不准；due 等到沒跳過時也會放棄的那一刻；data 傷害資料到了；landed 傷害已經落下（伺服器說的、時刻到了、死亡通知到齊，任一個）
export const settled = ({ healed, refused, due, data, landed }) => Boolean(healed && (refused || due || (data && landed)));

// 按下去之後怎麼收。建立＝按下的那一刻：aim() 馬上叫（還沒挑目標的招在這裡挑、送出）。之後每格叫 step()：fade(k) k 從 1 到 0，畫面、整支聲音檔、音樂都吃這一個數字；
// 淡完而且 rest() 說自己在收的也收完了（擋風玻璃補裂痕約 0.47 秒、伺服器的結果）才 over()（演總傷害）。step 回 true＝收完了
export function createEnding({ now, aim, fade, rest = () => true, over }) {
  const from = now(); let done = false; aim?.();
  return { step() {
    if (done) return true; const x = Math.min(1, (now() - from) / SKIP.outMs), k = 1 - x * x * (3 - 2 * x); fade(k); if (x < 1 || !rest()) return false;
    done = true; over(); return true;
  } };
}
