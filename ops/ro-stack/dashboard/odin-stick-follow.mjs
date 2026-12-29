// G8L-211 搖桿帶動鏡頭（docs/g211/stick-follow.md）：按住左或右，鏡頭就一直往那邊轉，人物走出大弧線，放開才停。這裡只有角度與時間的計算，不碰畫面、沒有計時器。
//   createGrip：拇指＋鏡頭現在的方向 → 走的世界方向（odin-explore.mjs 用）。
//   createTurn：拇指偏多少 → 鏡頭左右角的目標（odin-look-stage.mjs 用）。原廠的路：只改 Camera.angleFinal[1]，每格由原廠自己平滑追過去（vendor/rbl/Renderer/Camera.js update）。
// 角度：rAthena 方向 d（0 北、2 西、4 南、6 東，逆時針）在畫面正上方時，Legacy 的 Camera.angle[1]＝d×45（Camera.direction 同一條算式）。拇指也一樣：0 正上、90 正左、-90 正右。
export const FOLLOW = Object.freeze({
  wait: 0.1, ramp: 0.2, max: 55, // 按下幾秒後才轉；再幾秒加到全速（點一下不轉）；正左正右每秒幾度
  ease: 0.1, // 換轉速、換邊、放開都慢慢來：每 0.1 秒把差距縮成 0.37 倍，放開 0.3 秒就停好
  front: 22.5, back: 30, // 正上方、正下方左右各幾度內不轉
  slack: 3, // 鏡頭要過了兩個方向的中線幾度才換方向（停在中線上不來回換）
});
export const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
export const thumbDeg = (dx, dy) => Math.atan2(-dx, -dy) * 180 / Math.PI;
const smooth = k => { const c = Math.min(1, Math.max(0, k)); return c * c * (3 - 2 * c); };
// 拇指在 deg 時的轉速比例（-1～1，正＝往左）：正上方不轉，越偏越快，正左正右最快，斜後方慢，正下方不轉
const share = deg => { const a = Math.abs(deg); return Math.sign(deg) * smooth(a <= 90 ? (a - FOLLOW.front) / (90 - FOLLOW.front) : (180 - FOLLOW.back - a) / (90 - FOLLOW.back)); };

// pick：螢幕位移換方向的那一支（odin-explore.mjs stickDir：八個方向的寬度、邊緣不抖）。拇指和鏡頭各自防抖，所以鏡頭一直轉時方向是一格一格換。
export function createGrip(pick) {
  let thumb = null, cam = null; // 拇指在螢幕上的方向、鏡頭的方向（都是 0～7）
  return {
    reset() { thumb = cam = null; },
    read(dx, dy, yaw) {
      thumb = pick(dx, dy, 0, thumb);
      if (thumb === null) { cam = null; return null; }
      if (cam === null || Math.abs(wrap(cam * 45 - yaw)) > 22.5 + FOLLOW.slack) cam = ((Math.round(yaw / 45) % 8) + 8) % 8;
      return (thumb + cam) % 8;
    },
  };
}

export function createTurn({ max = FOLLOW.max } = {}) {
  // goal：拇指要的轉速（度／秒）；waited：按住幾秒了；v：現在的轉速；yours：這次按住期間鏡頭是玩家自己的；wrote：上次寫出去的角度
  let goal = 0, held = false, waited = 0, v = 0, yours = false, wrote = null;
  return {
    // 搖桿說的：deg 拇指的角度（null＝在中心死區）；on：還按著嗎（放開＝慢慢停，下次按下重新開始）
    aim(deg, on) {
      if (!on) { held = yours = false; return; }
      if (!held) { held = true; waited = 0; wrote = null; }
      goal = deg === null ? 0 : max * share(deg);
    },
    // 鏡頭被別人拿走（導演、空拍機、換地圖、歸零）：立刻停，這次按住期間不再轉
    cancel() { v = 0; yours = held; },
    // 現在放手的話鏡頭會停在哪。走的方向照它算：指令到伺服器、人物轉身要一點時間，等鏡頭真的轉過去才送，人物每換一次方向都會先歪一下
    rest: final => final + v * FOLLOW.ease,
    // 每格一次：dt 秒；final＝Camera.angleFinal[1]；finger：玩家的手指正在轉。回傳新的 angleFinal[1]，null＝不動
    frame(dt, final, finger = false) {
      if (held && (finger || (wrote !== null && Math.abs(wrap(final - wrote)) > 0.01))) yours = true;
      if (yours || finger) { v = 0; return null; }
      if (!held && v === 0) return null;
      const t = Math.min(0.25, Math.max(0, dt)), want = held ? goal * smooth((waited + t / 2 - FOLLOW.wait) / FOLLOW.ramp) : 0; // 分頁切走再回來不一口氣轉完
      const k = 1 - Math.exp(-t / FOLLOW.ease), x = final + want * t + (v - want) * FOLLOW.ease * k; // 這一格的積分，不是每格加一點：每秒幾格都轉得一樣快
      waited += t; v += (want - v) * k; if (want === 0 && Math.abs(v) < 0.05) v = 0;
      if (held) wrote = x;
      return x === final ? null : x;
    },
  };
}

// 設定（只存在這支裝置）。整體預設關；系統開了「減少動態效果」也是關。網址 ?follow=1 這一頁打開。改了發 window 事件 STICK_FOLLOW，搖桿立刻照新的。
export const STICK_FOLLOW = 'ghost-island.stick-follow.v1', DEFAULT_ON = false;
let here = null; // 這一頁裡玩家自己按過開關
export function followOn(view, base = DEFAULT_ON) {
  if (here !== null) return here;
  if (/[?&]follow=1(&|$)/.test(view.location?.search ?? '')) return true;
  let kept = null; try { kept = view.localStorage.getItem(STICK_FOLLOW); } catch { /* 無痕模式 */ }
  return kept === 'on' || (kept !== 'off' && base && view.matchMedia?.('(prefers-reduced-motion: reduce)').matches !== true);
}
export function followSet(view, on) {
  here = on === true; try { view.localStorage.setItem(STICK_FOLLOW, here ? 'on' : 'off'); } catch { /* 無痕模式：這一頁有效 */ }
  view.dispatchEvent(new view.CustomEvent(STICK_FOLLOW));
}
// 設定頁的開關（app.js 打開設定時才載）
export function followToggle(input, view = globalThis.window) {
  if (!input) return;
  input.checked = followOn(view); input.onchange = () => followSet(view, input.checked);
}
