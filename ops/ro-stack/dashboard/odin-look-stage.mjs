// G8L-211 全螢幕拖曳抬頭看天空：把 odin-look.mjs 接到 Legacy 的鏡頭上（瀏覽器專用；odin-hunt-stage.mjs 裝，一頁一次）。
// 左右轉、放手後的平滑、縮放、換圖歸零全部照原廠：玩家的角度就存在 Legacy 自己的 Camera.angle／angleFinal。這裡只包住它每幀的更新（Renderer/Camera.js:490 update）：
//   更新前：手指的上下加進 angleFinal[0]（原廠 :361、:403 同一條式子，範圍換成 odin-look.mjs 的）；
//   更新後：角度離開原廠俯視時，這一幀的 modelView 換成「壓低、靠近、往上看」的那一個。角度回到 230 就完全不插手＝原廠畫面。
//   畫完：把原廠自己的 zoom、俯仰還給它（end），所以縮放、存檔、空拍機、導演讀到的都是原廠的值。
// 狩獵沉浸：導演寫鏡頭的時候不插手；玩家真的拖了才從導演那一格接過來（take），導演過一陣子回來時從玩家的畫面接回去（give）。兩頭都不硬切。
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import CameraPreferences from './vendor/rbl/Preferences/Camera.js';
import Mouse from './vendor/rbl/__stubs__/Controls/MouseEventHandler.js';
import glMatrix from './vendor/rbl/Utils/gl-matrix.js';
import { DEEP } from './odin-drone.mjs';
import { createTurn } from './odin-stick-follow.mjs';
import { LOOK, createBlend, createLook, upLimit } from './odin-look.mjs';

const { mat3, mat4 } = glMatrix, DEG = Math.PI / 180, spot = [0, 0, 0];
const HEADS = ['life', 'emblem', 'display', 'dialog', 'cast', 'room']; // 頭上的 DOM（EntityRender.js:202-218）
const TAKE = [0.6, 1.4], GIVE = [2, 5]; // 接過來、接回去各要幾秒（差得越多越久）

// project(fov)：舞台的投影；world()：{ ground, walkable, cap, gap } 或 null；solo(on)：玩家的低視角開始／結束
export function installLook({ project, world, solo }) {
  const rig = createLook(), blend = createBlend(), turn = createTurn(); // turn：搖桿帶動鏡頭（odin-stick-follow.mjs）
  let on = false, owned = false, theirs = false, held = false, headed = false, hidden = false; // owned：這一幀的鏡頭是導演或空拍機寫的；theirs：畫面還停在導演的鏡頭上；held：導演放手中
  let raw = null, last = 0, dt = 0, lift = 0; // raw：原廠自己的 { zoom, pitch }，畫的時候換成實際的；lift：接的路上被地面抬高幾格
  const aspect = () => Renderer.width / Math.max(1, Renderer.height), hero = () => Session.Entity?.position ?? [0, 0, 0];
  const bound = p => Math.min(LOOK.down, Math.max(upLimit(aspect()), p)); // 建築室內也一樣：原廠室內圖的角度限制要 indoorrswtable.txt，網頁版沒載（DB.init 不跑）
  const giveBack = () => { if (raw) { Camera.zoom = raw.zoom; Camera.angle[0] = raw.pitch; raw = null; } };
  // 離鏡頭太近就把主角藏起來：原廠第一人稱同一個開關（Camera.js:443-445）
  const hide = v => { if (v !== hidden && Session.Entity) { hidden = v; Session.Entity.hideEntity = v; } };
  // 現在畫面上的鏡頭（從 modelView 反推，不管是誰寫的）
  function drawn() {
    const m = Camera.modelView, at = i => -(m[i] * m[12] + m[i + 1] * m[13] + m[i + 2] * m[14]);
    return { eye: [at(0) - 0.5, at(8) - 0.5, -at(4)], yaw: Math.atan2(m[2], -m[10]) / DEG, pitch: 180 + Math.asin(Math.min(1, Math.max(-1, -m[6]))) / DEG, fov: Renderer.vFov };
  }
  // 接的路上不鑽地：最少離地 0.25 格（導演自己的下限）；過了坎，抬高的那段慢慢放掉，不一格掉下去
  const above = eye => { const g = world()?.ground(eye[0], eye[1]) ?? -Infinity, need = g < 1e5 ? Math.max(0, g + 0.25 - eye[2]) : 0; lift = Math.max(need, lift * Math.exp(-dt / 0.2)); return [eye[0], eye[1], eye[2] + lift]; };
  function stop() { if (!on) return; on = false; rig.reset(); hide(false); if (!owned) project(LOOK.lens); solo(false); }
  // 在鏡頭後面的人：原廠的名字、血條用 1÷w 投影，w 是負的就倒映到畫面上（EntityDisplay.js:417；原廠鏡頭永遠在所有人前面，沒這回事）→ 移到畫面外
  function heads() {
    if (headed || !Session.Entity) return; headed = true;
    for (const k of HEADS) {
      const proto = Object.getPrototypeOf(Session.Entity[k]), render = proto.render;
      proto.render = function (m, ...rest) { if (m[15] >= 1) return render.call(this, m, ...rest); const el = this.canvas ?? this.node?.ui?.[0]; if (el) el.style.left = '-9999px'; };
    }
  }
  // 鏡頭還給主角：導演、空拍機把原廠鏡頭記的位置寫成它們看的那一點，不換回來的話會從那裡慢慢追回主角（Camera.js:503-506）
  function home() { const h = hero(); theirs = held = false; Camera.position[0] = -h[0]; Camera.position[1] = -h[1]; Camera.position[2] = h[2]; }
  // 玩家從導演手上接過鏡頭：繞著的人換回主角、縮放換回玩家自己的，角度從導演那一格起算；畫面從那一格滑過來
  function take() {
    const v = drawn(); rig.reset(); blend.start(v); Camera.setTarget(Session.Entity); home();
    Camera.angle[1] = Camera.angleFinal[1] = v.yaw; Camera.angle[0] = Camera.angleFinal[0] = bound(v.pitch); Camera.zoom = Camera.zoomFinal = CameraPreferences.zoom || 125;
  }
  // 把畫面 v 寫成這一幀的 modelView（同 Camera.js:536-550 的組法，差別是眼睛自己給、不繞著腳底）
  function draw(v, at) {
    const m = Camera.modelView, [x, y, z] = above(v.eye);
    mat4.identity(m); mat4.rotateX(m, m, v.pitch * DEG); mat4.rotateY(m, m, v.yaw * DEG);
    spot[0] = -(x + 0.5); spot[1] = z; spot[2] = -(y + 0.5); mat4.translate(m, m, spot);
    mat4.toInverseMat3(m, Camera.normalMat); mat3.transpose(Camera.normalMat, Camera.normalMat);
    Camera.focus[0] = at[0] + 0.5; Camera.focus[1] = -(at[2] + LOOK.tall); Camera.focus[2] = at[1] + 0.5; // 遮蔽淡化看的是主角（OccluderFade.js:197）
    raw = { zoom: Camera.zoom, pitch: Camera.angle[0] };
    Camera.zoom = 2 * Math.max(1, Math.hypot(x - at[0], y - at[1], z - at[2] - LOOK.tall)) + Camera.altitudeFrom; Camera.angle[0] = v.pitch;
    project(v.fov);
  }
  const update = Camera.update; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .call(this)
  Camera.update = function (tick) {
    giveBack();
    const a = this.action, dx = Mouse.screen.x - a.x, dy = Mouse.screen.y - a.y, drag = !owned && a.active && a.x !== -1 && a.y !== -1;
    if (drag && theirs && (dx || dy)) take();
    if (drag && !theirs) this.angleFinal[0] = bound(this.angleFinal[0] + (dy / Mouse.screen.height) * LOOK.perHeight);
    // 搖桿帶動鏡頭：和手指拖曳寫同一個角度（angleFinal[1]），平滑由原廠做；導演、空拍機的鏡頭不碰
    if (owned || theirs || held) turn.cancel();
    else {
      const yaw = turn.frame((tick - this.lastTick) / 1000, this.angleFinal[1], drag);
      if (yaw !== null) { const lap = yaw > 270 ? -360 : yaw < -270 ? 360 : 0; this.angleFinal[1] = yaw + lap; this.angle[1] += lap; } // 原廠 update 把 angle 收在一圈內、angleFinal 不收：兩個一起退一圈，不倒轉
    }
    update.call(this, tick);
    if (owned || theirs) return;
    if (Math.min(this.angle[0] + 0.05, this.angleFinal[0]) >= LOOK.down && !blend.on()) { stop(); return; }
    if (!on) { on = true; solo(true); }
    const v = rig.view(this.angle[0], this.angle[1], this.zoom, [-this.position[0], -this.position[1], this.position[2]], aspect(), world(), dt, hero()), out = blend.on() ? blend.step(v, v.at, dt, TAKE) : v; // position：原廠平滑過的主角位置（Camera.js:503-506）
    hide(!blend.on() && v.dist < LOOK.near + (hidden ? 0.7 : 0)); draw(out, v.at);
  };
  // 地面圈、影子、水花把深度往鏡頭推 0.02 ÷ 仰角（MagicTarget.vs、odin-gfx-glsl SHADOW_VS、odin-gfx-rain）：平視是除以零、往上看會推反 → 仰角取絕對值、最少當 10 度
  Camera.getLatitude = () => Math.max(10, Math.abs(Camera.angle[0] - 180));
  return {
    on: () => on || (theirs && blend.on()), drawn,
    finger: () => Camera.action.active,
    heading: () => (owned || theirs || held ? null : turn.rest(Camera.angleFinal[1])), follow: (deg, on) => turn.aim(deg, on), // 鏡頭會停在的左右角（不是玩家的＝null）；搖桿上拇指的角度
    // 每幀畫之前：by＝這一幀的鏡頭是誰的（'theirs' 導演或空拍機寫｜'held' 導演開著但放手中｜'' 玩家自己的）。導演放手後第一次回來：從現在的畫面接過去
    begin(tick, by) {
      dt = last ? Math.min(0.1, Math.max(0, (tick - last) / 1000)) : 0; last = tick; heads(); owned = by === 'theirs';
      if (owned) { if (held) blend.start(drawn()); theirs = true; held = false; stop(); } else if (by === 'held') held = true; else if (theirs) home();
    },
    end: giveBack,
    // 導演這一幀要的畫面 { eye, aim, fov } → 實際寫出去的。pace：斷界出招時鏡頭要停住，跟著它的鐘走
    give(view, cut, pace = 1) {
      if (!blend.on()) return view;
      const d = view.aim.map((v, i) => v - view.eye[i]), far = Math.hypot(...d) || 1, h = hero();
      const v = blend.step({ eye: view.eye, yaw: Math.atan2(-d[0], d[1]) / DEG, pitch: 180 + Math.asin(-d[2] / far) / DEG, fov: view.fov }, h, dt * pace, GIVE, cut), y = v.yaw * DEG, p = (v.pitch - 180) * DEG, eye = above(v.eye);
      return { eye, aim: [eye[0] - Math.sin(y) * Math.cos(p) * far, eye[1] + Math.cos(y) * Math.cos(p) * far, eye[2] - Math.sin(p) * far], fov: v.fov };
    },
    // 接回去的景深：路上全清楚，最後三成慢慢帶進來（FOCUS-RULES R10：移動中不准近焦）；不是在接回就全清楚
    focus: d => { const k = owned && blend.on() ? Math.max(0, (blend.done() - 0.7) / 0.3) : 0; return d.mode && k > 0 ? { ...d, strength: d.strength * k } : DEEP; },
    reset() { turn.cancel(); giveBack(); blend.stop(); owned = theirs = held = false; lift = 0; stop(); },
    // 進空拍機之前玩家正抬著頭：那個角度的畫面（滑回來的終點）
    at: ({ angle, zoom }, h) => createLook().view(angle[0], angle[1], zoom, h, aspect(), world(), 0),
    // 主角在畫布上的 uv（y 往上；擋風玻璃讓開主角用），不在我們手上時 null（舞台用正中）。接手、接回的路上從正中滑過去、滑回正中，不一格跳
    uv() {
      const k = on ? (blend.on() ? blend.done() : 1) : theirs && blend.on() ? 1 - blend.done() : 0; if (!k) return null;
      const h = hero(), m = Camera.modelView, q = Camera.projection, p = [h[0] + 0.5, -(h[2] + LOOK.tall), h[1] + 0.5], [x, y, z] = [0, 1, 2].map(i => m[i] * p[0] + m[i + 4] * p[1] + m[i + 8] * p[2] + m[i + 12]);
      return z < 0 ? [q[0] * x + q[8] * z, q[5] * y + q[9] * z].map(v => (0.5 * k * Math.min(1, Math.max(-1, v / -z))) + 0.5) : null;
    },
  };
}
