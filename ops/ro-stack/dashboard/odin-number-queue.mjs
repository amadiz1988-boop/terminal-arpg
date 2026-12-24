// G8L-211 尖峰攤平（g211-fps-actors；使用者 12/23）：傷害數字的貼圖不再在收到封包那一格一次全部建好。
// 原廠（Renderer/Effects/Damage.js add，到最新版都一樣）：封包一到就把這一招全部的數字各建一張貼圖，連 0.4 秒後第三下才要出現的也一起。一招三下打到 30 隻，那一格就要建九十張。
// 這裡：收到時只記著，之後每格建幾張，照出現的先後，通常在它要出現之前就備好了。輪到了還沒建好的，一格最多補 DUE 張（打在主角身上的先），那一格先不畫；等了 WAIT 格的一定建。
// 出現的時刻、飄的樣子、打擊聲都照原廠：聲音在畫之前就播（Damage.js render 的 soundFile），晚建的那一格也照播。斷界定格期間不收數字（odin-strike-stage.mjs freeze），不會排在這裡。
// 由 gen-odin-rbl-bundle.mjs NUMBER_QUEUE_SWAPS 接進 Damage.js，vendor 檔不動；貼圖本身照 odin-rbl-uploads.mjs numberTexture。這個檔不匯入別人。
export const LEAD = 4, DUE = 12, WAIT = 3; // LEAD：沒有急的時候一格先備幾張（一招九十張、第一下在 0.3 秒後：60 格的手機來得及全備好，30 格的來得及備好第一下）
let queue = [], sorted = true; // { damage：原廠的數字物件；make：建貼圖；late：輪到了還沒建，已經等幾格 }

export function laterNumber(damage, make) { queue.push({ damage, make, late: 0 }); sorted = false; return null; }
// 每格畫數字之前叫一次。tick：這一格的時刻；hero：主角（原廠 Session.Entity）
export function readyNumbers(tick, hero = null) {
  if (!queue.length) return;
  if (!sorted) { queue.sort((a, b) => a.damage.startTick - b.damage.startTick); sorted = true; } // 同一刻出現的照原廠先後（排序是穩定的）
  let due = 0, n = 0; while (due < queue.length && queue[due].damage.startTick <= tick) due++;
  if (due) {
    const now = queue.splice(0, due), left = [], first = q => (q.damage.entity === hero ? 0 : 1); now.sort((a, b) => first(a) - first(b));
    for (const q of now) { const d = q.damage; if (d.startTick + d.delay < tick) continue; if (n < DUE || q.late >= WAIT) { d.texture = q.make(); n++; } else { q.late++; left.push(q); } } // 整段沒畫到就過期的（切到背景回來）不用建
    if (left.length) { left.sort((a, b) => a.damage.startTick - b.damage.startTick); queue.unshift(...left); }
  }
  for (; n < LEAD && queue.length; n++) { const q = queue.shift(); q.damage.texture = q.make(); }
}
export function forgetNumbers() { queue = []; sorted = true; } // 換圖、離開（Damage.free）：數字都清掉了，還沒建的不用建
export const waitingNumbers = () => queue.length;
