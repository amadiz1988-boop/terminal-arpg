// G8L-211 搖桿帶動鏡頭（docs/cloud/stick-camera-follow.md）：推搖桿往哪走，鏡頭就慢慢轉向哪。這裡只有角度與時間的計算，不碰畫面、沒有計時器。
//   createLock：拇指 → 走的世界方向（odin-explore.mjs 用）。按下時記住鏡頭，之後鏡頭自己轉不會改變走的方向（不然同一個「左」一直變成新的方向，會繞圈）。
//   createTurn：走的方向 → 鏡頭左右角的目標（odin-look-stage.mjs 用）。原廠的路：只改 Camera.angleFinal[1]，每格由原廠自己平滑追過去（vendor/rbl/Renderer/Camera.js update）。
// 角度：rAthena 方向 d（0 北、2 西、4 南、6 東，逆時針）在畫面正上方時，Legacy 的 Camera.angle[1]＝d×45（Camera.direction 同一條算式）。
export const FOLLOW = Object.freeze({
  wait: 0.2, max: 90, gain: 300, // 停幾秒才轉；每秒最多幾度；每秒加減多少（90 度＝0.3 秒起步與收尾＋1 秒）
  still: 10, // 相差幾度內不轉
  front: 22.5, grip: 32.5, // 拇指在正上方幾度內＝畫面正前方；已經在走的方向和畫面差幾度內就不換（畫面斜斜停在兩個方向中間時不左右跳）
  flick: 60, flickMs: 200, // 這段時間內轉超過這麼多度＝突然大幅改變
});
export const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
const dirOf = yaw => ((Math.round(yaw / 45) % 8) + 8) % 8, apart = (a, b) => Math.abs(wrap((a - b) * 45)) / 45;

// pick：螢幕位移換方向的那一支（odin-explore.mjs stickDir：八個方向的寬度、邊緣不抖）。
export function createLock(pick) {
  let cam = null, trail = []; // cam：按下時鏡頭的方向；trail：最近 flickMs 內拇指的角度 [ms, 度]，加上更早的一筆
  const reset = () => { cam = null; trail = []; };
  return {
    reset,
    // (dx, dy)：離中心的螢幕位移；yaw：鏡頭現在的左右角；held：正在走的方向。回傳世界方向，中心死區＝null
    read(dx, dy, yaw, held, now) {
      if (pick(dx, dy, 0, null) === null) { reset(); return null; }
      const deg = Math.atan2(-dx, -dy) * 180 / Math.PI;
      while (trail.length > 1 && trail[1][0] <= now - FOLLOW.flickMs) trail.shift();
      if (cam === null || (trail.length && Math.abs(wrap(deg - trail[0][1])) > FOLLOW.flick)) { cam = dirOf(yaw); held = null; trail = []; }
      if (trail.length < 64) trail.push([now, deg]); else trail[63] = [now, deg];
      if (Math.abs(deg) <= FOLLOW.front) return (cam = held !== null && Math.abs(wrap(held * 45 - yaw)) <= FOLLOW.grip ? held : dirOf(yaw));
      return pick(dx, dy, cam, held);
    },
  };
}

export function createTurn(tune = {}) {
  const { wait, max, gain, still } = { ...FOLLOW, ...tune };
  // to：要面向的方向（null＝沒有）；waited：等了幾秒；v：現在每秒轉幾度；brake：先停下來再說；yours：這次按住期間鏡頭是玩家自己的；wrote：上次寫出去的角度
  let to = null, held = false, waited = 0, v = 0, brake = false, yours = false, wrote = null;
  const quiet = () => { v = 0; brake = false; };
  return {
    // 搖桿說的：dir 走的世界方向（null＝在中心死區）；on：還按著嗎（放開＝慢慢停，下次按下重新開始）
    aim(dir, on) {
      if (!on) { to = null; held = yours = false; wrote = null; brake = v !== 0; return; }
      if (!held) { held = true; wrote = null; }
      if (dir === to) return;
      if (to === null || dir === null || apart(dir, to) > 1) { waited = 0; brake = v !== 0; } else if (v === 0 && waited >= wait) waited = 0; // 大改：停下來重新等；小改：正在轉就接著轉過去
      to = dir;
    },
    // 鏡頭被別人拿走（導演、空拍機、換地圖、歸零）：立刻停，這次按住期間不再轉
    cancel() { quiet(); wrote = null; yours = held; },
    // 每格一次：dt 秒；yaw、final＝Camera.angle[1]、angleFinal[1]；finger：玩家的手指正在轉。回傳新的 angleFinal[1]，null＝不動
    frame(dt, yaw, final, finger = false) {
      if (held && !yours && (finger || (wrote !== null && Math.abs(wrap(final - wrote)) > 0.01))) { quiet(); yours = true; }
      if (held && wrote === null) wrote = final;
      if (yours || finger) { quiet(); return null; }
      let t = Math.min(0.25, Math.max(0, dt)); // 分頁切走再回來不一口氣轉完
      if (to !== null) { waited += t; if (!brake && v === 0) t = Math.min(t, waited - wait); }
      if (!brake && v === 0) {
        if (to === null || t <= 0) return null;
        if (apart(to, dirOf(yaw)) >= 3 || Math.abs(wrap(to * 45 - final)) <= still) return null; // 往畫面下方（左右 45 度內）走：人物面向玩家走過來，鏡頭不動
      }
      const n = Math.max(1, Math.ceil(t * 240)), h = t / n; let x = final; // 固定的小步：每秒幾格都轉得一樣快
      for (let i = 0; i < n; i++) {
        const err = brake || to === null ? 0 : wrap(to * 45 - x), want = Math.sign(err) * Math.min(max, Math.sqrt(2 * gain * Math.abs(err)));
        v += Math.max(-gain * h, Math.min(gain * h, want - v));
        if (brake || to === null) { x += v * h; if (Math.abs(v) < 1e-6) { quiet(); break; } continue; }
        if (Math.abs(err) <= Math.abs(v * h) + 0.02 && Math.abs(v) <= 4 * gain * h) { x += err; quiet(); break; }
        x += v * h;
      }
      if (held) wrote = x;
      return x;
    },
    state: () => ({ to, held, v, yours }),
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
