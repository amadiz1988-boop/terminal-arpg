// 大招的鏡頭震動：整個演出層（影片、玩家的地圖、角色、玻璃）一起位移＋略放大，字和按鈕不動。畫在最後一道，裡面的東西彼此不會錯開。
// 細抖照原廠 Camera.setQuake（Legacy Renderer/Camera.js:212、:233）：每一步換一次方向、大小隨機 ±25%；原廠只有這一種、沒有衰減，大爆炸不夠重，所以加一條會衰減的低頻大擺。
// 單位：位移＝畫面寬的幾成。at 第幾秒、amp 大擺、jit 細抖、dur 幾秒停、dir 第一下往哪（攻擊從右上往左下，畫面就先往左下頂）。
export const QUAKES = Object.freeze({ finger: Object.freeze([
  Object.freeze({ at: 341 / 30, amp: 0.018, jit: 0.004, dur: 0.6, dir: [-0.8, 1] }), // 戳穿大氣層
  Object.freeze({ at: 475 / 30, amp: 0.019, jit: 0.004, dur: 0.5, dir: [-0.6, 1] }), // 觸地：前奏。接著 0.3 秒是白光，太重也看不到
  Object.freeze({ at: 484 / 30, amp: 0.045, jit: 0.008, dur: 1.467, dir: [-0.4, 1] }), // 白光退掉、雲炸開：最猛的一下，上下為主
  Object.freeze({ at: 493 / 30, amp: 0.006, jit: 0.001, dur: 0.6, dir: [0.4, -1] }), // 震波掃到玩家腳下（玻璃第二次裂的同一刻）；方向順著主震當時那一擺，反過來會互相抵消
]), rift: Object.freeze([ // 斷界：at 從畫面劈開那一刻起算。晚三格：劈開前一格是黑白反轉，馬上震的話沒有不動的畫面可比，看不出被震開。比指滅重，因為前面砸字已經震到畫面寬的 4 %
  Object.freeze({ at: 0.05, amp: 0.075, jit: 0.012, dur: 1.2, dir: [-0.35, 1] }),
]) });
const STEP = 1 / 30, HZ = [4.4, 5.2], rnd = n => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); }; // 固定亂數：每次演都一樣；步長固定，60 格和 120 格的手機震得一樣快
// q＝大招第幾秒。回傳 { x, y, scale }：x、y 往右、往下（× 畫面寬），scale 從畫面正中放大，保證露不出黑邊。aspect＝高÷寬。calm＝減少動態，減半。沒在震回傳 null，最後那道就不用多畫
export function quakeAt(list, q, { aspect = 1560 / 720, calm = false } = {}) {
  let x = 0, y = 0, room = 0;
  for (const s of list) {
    const u = q - s.at + 1e-6; if (u < 0 || u >= s.dur) continue;
    const e = (1 - u / s.dur) ** 2 * (calm ? 0.5 : 1), n = Math.floor(u / STEP), w = i => Math.cos(2 * Math.PI * HZ[i] * u), j = i => (n % 2 ? -1 : 1) * (0.75 + 0.5 * rnd(n * 2 + i + s.at));
    x += e * (s.amp * s.dir[0] * w(0) + s.jit * Math.sign(s.dir[0]) * j(0)); y += e * (s.amp * s.dir[1] * w(1) + s.jit * Math.sign(s.dir[1]) * j(1));
    room += e * Math.max(2 * (s.amp * Math.abs(s.dir[0]) + 1.25 * s.jit), 2 * (s.amp * Math.abs(s.dir[1]) + 1.25 * s.jit) / aspect); // 放大跟著平滑的衰減走，不跟著抖
  }
  return room ? { x, y, scale: 1 + room } : null;
}
