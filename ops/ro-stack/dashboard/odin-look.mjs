// G8L-211 全螢幕拖曳抬頭看天空（使用者 12/23）：角色視角的鏡頭怎麼從原廠俯視壓低、繞著角色再往上看。純計算，node 可測，不 import vendor。
// 原廠對照：roBrowserLegacy 平常只給 190～270（Renderer/Camera.js:29-30，永遠往下看）；它的第三人稱 175、第一人稱 90（:33-37）才看得到地平線以上，
//   那兩檔的拖曳就是左右、上下一起（:402-406），上下＝一個畫面高 300°、往上拖＝壓低／抬頭（:361、:403）→ 角度、方向、快慢照它。
//   不能整檔照用：第三人稱最多往上 5°、眼睛會鑽進地裡（繞著腳底轉、沒有任何碰撞，:535-546）；第一人稱把主角藏起來（:443-445），使用者要「角色是中心」。
// 借鏡：眼睛 0.8～1.4 格高、5～6 格遠、90° 鏡片的仰角構圖＝本專案使用者 12/17 看過的仰角環繞（odin-hunt-director.mjs UPSHOT）；
//   被擋就往角色收、立刻收慢慢放＝遊戲第三人稱鏡頭通用的彈簧臂（Unreal USpringArmComponent、Unity Cinemachine Collider）。
export const LOOK = Object.freeze({
  down: 230, perHeight: 300, lens: 15, // 最低（俯視）＝原廠 Camera.range（Camera.js:122）；拖一個畫面高＝300°（:361）；原廠鏡片（Renderer.js:125）
  wide: 0.9, side: 1.1, // 抬到頂時的鏡片：tan(半視角) 直向最多 0.9（84°），橫向以左右 95° 為限
  arm: 5.6, armWide: 3.5, // 抬到頂時離角色幾格；鏡片較窄（橫向）時多退一點，角色才不會太大
  tall: 1.3, head: 0.52, // 角色半身高（格，立牌全高約 2.6）；抬到頂時頭頂落在畫面下半的哪裡（0 正中、1 下緣）
  dip: 2, slope: 0.8, rush: 7, // 抬到頂時眼睛比角色胸口高幾度；一開始壓低的快慢（1＝和手指同步）；鏡頭靠近、鏡片變廣集中在前段（次方）
  lag: 0.35, // 走路時鏡頭慢半拍，抬到頂剩原廠的幾成（離得近，照原廠的慢法角色會跑到畫面邊）
  eye: 0.8, back: 14, level: 5, // 眼睛離地至少幾格；離角色比 back 遠時隔著房子看（同現在的俯視）；俯角大於 level 還算往下看
  slim: 1.5, thin: 3, bush: 2.6, // 擋住的東西多厚以內穿過去、多厚以內可以商量；可走格子上多矮的東西當成草叢
  room: 3, over: Object.freeze([5, 10, 15]), near: 1.9, // 角色後面至少要幾格才站得下；站不下時仰角試著多抬幾度；比 near 近就照原廠第一人稱把角色藏起來
  in: 0.09, out: 0.35, lift: 0.12, ahead: 0.25, // 被擋時收近、讓開後放遠、抬高的時間常數（秒）；先看幾秒後會不會被擋
});
const DEG = Math.PI / 180, clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), TOP = LOOK.down - 180, TELE = Math.tan((LOOK.lens / 2) * DEG);
const wideOf = aspect => Math.min(LOOK.wide, LOOK.side / Math.max(0.1, aspect));
const armOf = T => LOOK.arm + (LOOK.wide - T) * LOOK.armWide;
// 抬到頂的角度（Legacy 寫法：180 平視、小於 180 往上看）：頭頂落在下半的 LOOK.head
export function upLimit(aspect) { const T = wideOf(aspect); return 180 + LOOK.dip - Math.atan((LOOK.head + LOOK.tall / (armOf(T) * T)) * T) / DEG; }
// 構圖：俯仰 p、縮放 zoom（Legacy Camera.zoom；原廠距離＝zoom÷2）→ 還沒管地形房子之前，眼睛的仰角 e、距離 dist、鏡片 tan(半視角) T（最廣 T1）、角色那裡的框高 F、
// 繞著轉的那一點（角色胸口）離地 pivot、看的俯角 dip、角色最多可以比視線低幾度 drop。p＝230 時就是原廠那一格（e 50°、dist zoom÷2、15°、腳底在正中）。
export function boom(p, zoom, aspect) {
  const T1 = wideOf(aspect), end = upLimit(aspect) - 180, dip = clamp(p - 180, end, TOP), s = (dip - end) / (TOP - end), k = LOOK.slope * (TOP - end) / (TOP - LOOK.dip);
  const e = LOOK.dip + (TOP - LOOK.dip) * s ** k, T = 1 / (1 / T1 + (1 / TELE - 1 / T1) * s ** LOOK.rush);
  const F0 = zoom * TELE, F1 = 2 * armOf(T1) * T1 * Math.sqrt(zoom / 125), F = F1 * (F0 / F1) ** s, dist = F / (2 * T), pivot = LOOK.tall * (1 - s ** 4);
  return { s, dip, e, T, T1, F, dist, pivot, drop: LOOK.dip - end };
}
// 這一點站不站得下鏡頭（0 站得下）：2＝比視線高的地形（緩坡不算，鏡頭會跟著抬），1＝模型裡面、不可走格子的屋頂底下。
// 可走的格子：樹冠、屋簷底下站得下；矮的（草叢、花）人都走得過去，也算站得下。
// world：ground(x, y)、walkable(x, y)、cap(x, y)（那一格地物頂離地幾格，0＝沒有）、gap(x, y)（地物底離地幾格）
function shut(world, x, y, z, r) {
  const g = world.ground(x, y), c = world.cap(x, y);
  if (g + LOOK.eye > z + 0.6 + r * 0.15) return 2;
  if (!(c > 0 && z < g + c + 0.3)) return 0;
  return !world.walkable(x, y) || (c > LOOK.bush && z > g + world.gap(x, y) - 0.3) ? 1 : 0;
}
// 從角色往後（水平方向 (bx, by)、仰角 e）每半格看一次，在 far 格以內最遠能站到哪。細的（樹幹、路燈）穿過去、交給原廠淡化；粗一點的（柱子）停在前面，
// 除非貼著角色、前面站不下；厚的（房子、城牆、樹冠）和地形（崖、台階：原廠不淡化）一律停在前面。角色自己就站在模型裡（大片垂葉）：那一團不算。
export function reach(world, at, bx, by, e, pivot, far) {
  const rise = Math.tan(e * DEG), base = at[2] + pivot, hitAt = q => shut(world, at[0] + bx * q, at[1] + by * q, base + q * rise, q); let free = 0, run = 0, among = hitAt(0) === 1;
  const edge = () => { let lo = free, hi = free + 0.5; for (let i = 0; i < 5; i++) { const q = (lo + hi) / 2; if (hitAt(q)) hi = q; else lo = q; } return lo; }; // 牆邊準到 1/64 格：角色走動時鏡頭跟著滑，不是半格半格跳
  for (let r = 0.5; ; r += 0.5) {
    const q = Math.min(r, far), hit = hitAt(q); if (hit === 2) return edge(); among &&= hit && world.walkable(at[0] + bx * q, at[1] + by * q);
    if (hit && !among) run += 0.5; else if (run > LOOK.slim && free >= LOOK.room) return edge(); else { run = 0; free = q; }
    if (run > LOOK.thin || q >= far) return run ? edge() : free;
  }
}
// 這個角度鏡頭站哪裡：[退幾格, 仰角多抬幾度, 被什麼擋]。離得遠（同現在的俯視）就隔著房子看，靠原廠淡化；近了停在房子前面；前面站不下先抬高一點越過去（欄杆、矮牆）；
// 再不行，還在往下看就退到房子後上方，往上看就貼著角色。behind：上一刻就在房子後面（前面要寬敞一點才換回來，不來回跳）。
// 第三個值：0 沒擋、1 停在前面（這個距離不能再退）、2 退到後面
export function stand(world, at, bx, by, b, behind = false) {
  const far = b.dist * Math.cos(b.e * DEG), rise = Math.tan(b.e * DEG), open = r => !shut(world, at[0] + bx * r, at[1] + by * r, at[2] + b.pivot + r * rise, r);
  if (b.dist > LOOK.back && open(far)) return [far, 0, 0];
  const want = Math.min(far, LOOK.room + (behind ? 1.5 : 0)), front = reach(world, at, bx, by, b.e, b.pivot, far); if (front >= want) return [front, 0, front < far ? 1 : 0];
  for (const more of LOOK.over) { const r = reach(world, at, bx, by, b.e + more, b.pivot, far); if (r >= want) return [r, more, r < far ? 1 : 0]; }
  if (b.dip > LOOK.level) for (let r = far; r < far + 12; r++) if (open(r)) return [r, 0, 2];
  return [front, 0, 1];
}
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180, ease = (from, to, dt, tau) => to + (from - to) * Math.exp(-dt / tau);
// 有狀態的部分：鏡頭臂收放（off：比構圖要的多退幾格，負的＝被擋收近）、仰角多抬（more）、地面與草叢抬高（up）、抬高時跟著低頭（tip）。
// view(...) 回傳這一幀的畫面 { eye, yaw, pitch, fov, dist, at 繞著的那一點（角色腳下） }；pitch 是 Legacy 寫法。
export function createLook() {
  let off = null, more = 0, up = 0, tip = null, side = 0, was = null; // side：stand 的第三個值；was：上一幀的 [x, y, z, yaw]
  return {
    reset() { off = tip = was = null; more = up = side = 0; },
    // p、yaw、zoom：玩家要的（Legacy 自己平滑過的 Camera.angle／zoom）；slow：角色位置，原廠平滑過的；real：角色真的位置；dt 秒；world 沒有＝不管遮擋
    view(p, yaw, zoom, slow, aspect, world, dt, real = slow) {
      const b = boom(p, zoom, aspect), keep = LOOK.lag + (1 - LOOK.lag) * b.s ** 2, at = slow.map((v, i) => real[i] + (v - real[i]) * keep), bx = Math.sin(yaw * DEG), by = -Math.cos(yaw * DEG), far = b.dist * Math.cos(b.e * DEG), base = at[2] + b.pivot;
      if (world) {
        const now = stand(world, at, bx, by, b, side === 2); let [r, m, s] = now;
        if (was && dt > 0 && s < 2) { // 照現在走的、轉的快慢，看 ahead 秒後會不會被擋：會就先慢慢收，不等撞上才跳
          const k = LOOK.ahead / dt, y = (yaw + wrap(yaw - was[3]) * k) * DEG, next = stand(world, at.map((v, i) => v + (v - was[i]) * k), Math.sin(y), -Math.cos(y), b); if (next[2] === 1 && next[0] < r) { r = Math.max(next[0], Math.min(r, LOOK.room)); m = Math.max(m, next[1]); }
        }
        const to = r - far, first = off === null; off = first ? to : ease(off, to, dt, to < off ? LOOK.in : LOOK.out); more = first ? m : ease(more, m, dt, m > more ? LOOK.lift : LOOK.out);
        if (now[2] === 1 && far + off < now[0] + 2.5) off = Math.min(off, now[0] - far); side = now[2]; was = [...at, yaw]; // 牆就在鏡頭這邊：不准進去；鏡頭還在房子另一邊（剛從後面換到前面）：快快穿過去
      }
      const R = Math.max(0, far + (off ?? 0)), x = at[0] + bx * R, y = at[1] + by * R; let z = base + R * Math.tan((b.e + more) * DEG);
      if (world) {
        const soil = (i, j) => { const h = world.ground(x + i, y + j); return h < 1e5 ? h : -1e6; }, g = soil(0, 0), need = Math.max(0, g + LOOK.eye - z), cliff = Math.max(z, g + LOOK.eye) + 1, c = world.cap(x, y); // 地圖外沒有地
        let over = c > 0 && c <= LOOK.bush ? Math.max(need, g + c + 0.2 - z) : need; for (const [i, j] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) { const h = soil(i, j); if (h < cliff) over = Math.max(over, h + LOOK.eye - z); } // 旁邊的小台階、草叢：慢慢抬；高過鏡頭的是崖，不踩上去
        up = Math.max(need - 0.3, ease(up, over, dt, over > up ? LOOK.lift : LOOK.out)); z += up;
      }
      // 遠近和構圖要的不一樣時鏡片跟著補（角色大小不變），最廣到頂。看的方向就是玩家拖到的那個；眼睛被地形、矮牆抬高時才跟著低頭，角色不掉出畫面下緣
      const dist = Math.hypot(R, z - base), T = Math.min(b.F / (2 * Math.max(0.1, dist)), b.T1), e = Math.asin(clamp((z - base) / Math.max(LOOK.near, dist), -1, 1)) / DEG, lean = Math.max(0, e - b.drop - b.dip); tip = tip === null ? lean : ease(tip, lean, dt, LOOK.lift);
      return { eye: [x, y, z], yaw, pitch: 180 + b.dip + tip, fov: (2 * Math.atan(T)) / DEG, dist, at };
    },
  };
}
// 從畫面 a 接到畫面 b（b 每幀自己在動：玩家的手指、導演的滑軌）：第一幀照 a，和 b 的差額平滑補完，之後就是 b。
// 差額拆成相對角色胸口的量（看的方向、眼睛在哪個方位、多高的仰角、多遠、鏡片；遠近與鏡片用比例），所以是繞著角色過去，不從他身上穿過去、不掉到地裡；b 自己又跳了（導演硬切）就從現在的樣子重新接。
// 每個量都不超出「起點和現在的 b 之間」：玩家快速一甩時 b 自己跑得很快，差額直接加上去會衝過頭（掉到角色腳邊再彈回來）。
// 順序：先轉到那個方向、那個高度，再改遠近。接回導演時就是在近處轉好、再沿著看得到角色的那條線退出去——導演的位置看得到角色＝那條線上沒有崖和牆，中間不會撞上。
const smooth = u => u * u * u * (u * (u * 6 - 15) + 10), cot = fov => 1 / Math.tan((fov / 2) * DEG);
function parts(v, at) { const dx = v.eye[0] - at[0], dy = v.eye[1] - at[1], dz = v.eye[2] - at[2] - LOOK.tall, r = Math.hypot(dx, dy); return [v.yaw, wrap(Math.atan2(dx, -dy) / DEG - v.yaw), v.pitch, Math.atan2(dz, r) / DEG, Math.log(Math.max(0.3, Math.hypot(r, dz))), Math.log(cot(v.fov))]; }
export function createBlend() {
  let gap = null, old = null, t = 0, T = 1, now = null; // gap：還差多少；old：起點；now：上一幀畫出去的（null＝沒在接）
  return {
    on: () => now !== null,
    done: () => (now ? t / T : 1), // 接到幾成（時間）
    start(from) { now = from; gap = null; t = 0; T = 1; },
    stop() { gap = now = null; },
    // at：角色位置；[least, most]：最快、最慢幾秒（差得越多越久）；cut：b 這一幀自己硬切了
    step(to, at, dt, [least, most], cut = false) {
      if (!now) return to;
      const b = parts(to, at);
      if (!gap || cut) { old = parts(now, at); gap = old.map((x, i) => (i < 2 ? wrap(x - b[i]) : x - b[i])); t = 0; T = least + (most - least) * Math.min(1, Math.max(Math.abs(gap[0]) / 120, Math.abs(gap[2]) / 60, Math.abs(gap[4]) / 2)); }
      t += dt; const u = t / T; if (u >= 1) { gap = now = null; return to; }
      const turn = 1 - smooth(Math.min(1, u / 0.65)), reach = 1 - smooth(Math.max(0, (u - 0.35) / 0.65));
      const [yaw, side, pitch, e, d, c] = b.map((x, i) => { const v = x + gap[i] * (i < 4 ? turn : reach); return i < 2 ? v : clamp(v, Math.min(x, old[i]), Math.max(x, old[i])); }), D = Math.exp(d), R = D * Math.cos(e * DEG), a = (yaw + side) * DEG;
      return (now = { ...to, eye: [at[0] + Math.sin(a) * R, at[1] - Math.cos(a) * R, at[2] + LOOK.tall + D * Math.sin(e * DEG)], yaw, pitch, fov: (2 * Math.atan(Math.exp(-c))) / DEG });
    },
  };
}

// 建築室內的地圖：原廠鏡頭在這些圖不給左右轉（vendor/rbl/Renderer/Camera.js:374、:394）。抄自客戶端 data.grf 的 data/indoorrswtable.txt（146 張）；
// 網頁不跑 DB.init，那張表沒載，DB.isIndoor 一律是 false。只給搖桿帶動鏡頭用，不填回 DB：填了手指轉鏡頭、縮放、洞穴判斷都會跟著變。
const ROOMS = new Set('1@4mag 1@ecl 1@gef_in 1@sthc 1@thts 1@vrcas 1@vrgen 2@vrclo air_evt airplane airplane_01 airport alberta_in alde_alche aldeba_in ama_in01 ama_in02 arena_room auction_01 auction_02 ayo_in01 ayo_in02 ba_in01 bat_room bra_in01 cmd_in01 cmd_in02 conch_in d_mond01 dew_in01 dic_in01 ecl_in01 ecl_in02 ecl_in03 ecl_in04 ecl_tdun04 ein_in01 gef_tower geffen_in gon_in har_in01 hu_in01 icas_in in_orcs01 itemmall iz_ng01 izlude_in jalbe_in jawaii_in job3_guil01 job3_guil02 job4_bio job4_mag kh_mansion kh_rossi kh_school kh_vila lasa_in01 lhz_airport lhz_cu_evt lhz_cube lhz_in01 lhz_in02 lhz_in03 lhz_que01 lou_in01 lou_in02 ma_in01 ma_zif01 ma_zif02 ma_zif03 ma_zif04 ma_zif05 ma_zif06 ma_zif07 ma_zif08 ma_zif09 mal_in01 mal_in02 man_in01 mbase_in memohall mid_campin moc_castle moc_para01 monk_in morocc_in mosk_in nakhyang nameless_in new_1-2_evt nif_in paramk payon_in01 payon_in02 payon_in03 prt_are_in prt_cas prt_cas_evt prt_cas_q prt_castle prt_ch_evt prt_church prt_elib prt_evt_in prt_in prt_in_evt prt_pri00 pub_cat que_avan01 que_ba que_bingo que_dan02 que_god01 que_god02 que_house_s que_job01 que_ng que_rachel que_sign01 que_thor ra_in01 ra_temin rebel_in s_atelier sec_in01 spl_in01 spl_in02 sword_1-1 sword_2-1 sword_3-1 thana_step um_in un_bk_q un_bunker un_myst ve_in ve_in02 x_prt_in xmas_in y_airport yuno_in01 yuno_in03 yuno_in04 yuno_in05 yuno_pre'.split(' '));
export const indoorMap = name => ROOMS.has(name);
