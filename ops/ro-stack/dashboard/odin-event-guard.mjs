// G8L-211 單一事件丟錯：跳過那一個，舞台繼續（g211-fps-actors，中控 12/24）。以前任何一個事件讓原廠的處理函式丟錯，整個舞台就退出，玩家看到「地圖準備中」；
//   原廠自己的封包迴圈也是接住、印一行、處理下一包。已知的洞在 gen-odin-rbl-bundle.mjs CRASH_SWAPS 補了，這裡保的是還沒找到的。
// 跳過要乾淨：進場、離場做到一半的，把那個人（怪、地面技能、掉落物）整個拿掉，不留殘影；技能、傷害只會掛在還在畫面上的人身上，不會有孤兒數字。
// 真的壞掉照舊退出：進圖（舞台自己接，不經過這裡）、主角自己的進出場與位置丟錯，當下退；其他的 GUARD.withinMs 內滿 GUARD.most 個才退。
//   帶技能、狀態、特效編號的，同一個編號只算一次：一招範圍技打 30 隻就是 30 個同樣的錯，那是那一招的洞，不是舞台壞了。走路、進場這類沒有編號的，每個都算。
// 記一筆：同一種錯每次開頁只記一次，寫進既有的診斷日記（odin-hunt-diary.mjs，下次開頁送一次，不連線、不輪詢）。只有事件種類、編號、錯誤訊息，沒有名字與帳號。
export const GUARD = Object.freeze({ most: 20, withinMs: 5000 });
const HERO = new Set(['in', 'out', 'mv', 'stop', 'slide']), HALF = new Set(['in', 'out', 'unit', 'unitdel', 'item', 'itemdel']); // HERO：主角丟這幾種就是真的壞了；HALF：做到一半會留下東西的
const told = new Set(); // 這次開頁記過的
const numberOf = e => e.sk ?? e.type ?? e.ef ?? e.kind ?? null; // 技能、狀態、特效、地面技能

// self()：主角的編號；forget(編號)：把這個人連同身上的特效拿掉；note(文字)：記一筆
export function createEventGuard({ self, forget = () => {}, note = () => {}, now = () => performance.now() }) {
  let recent = [], skipped = 0; // recent：[什麼時候, 哪一種]
  return {
    // 交一個事件給 run。做得完：照它的回傳。丟錯：跳過、回 true（收下了）；再丟出去＝真的壞了，舞台退出。whole＝false：這一步丟錯不影響下一步（導演先看一眼、之後才交給原廠），不用拿掉人
    give(event, run, whole = true) {
      try { return run(event); } catch (error) {
        const n = numberOf(event), kind = `${event.e} ${n ?? ''}`.trim(), text = `${kind} ${String(error?.message ?? error)}`.replace(/[<>\s]+/g, ' ').slice(0, 120), at = now(); // 日記一欄最多 120 字、不收角括號（odin-hunt-diary.mjs WORDS.msg）
        if (!told.has(text)) { told.add(text); globalThis.console?.warn?.('Odin event skipped', kind, error); try { note(text); } catch { /* 記不成也不能擋住畫面 */ } }
        if (event.id === self() && HERO.has(event.e)) throw error;
        recent = recent.filter(r => at - r[0] < GUARD.withinMs); if (n === null || !recent.some(r => r[1] === kind)) recent.push([at, kind]); if (recent.length >= GUARD.most) throw error;
        skipped++; if (whole && HALF.has(event.e)) try { forget(event.id); } catch { /* 本來就沒有 */ } return true;
      }
    },
    counts: () => ({ skipped, kinds: told.size }),
  };
}
