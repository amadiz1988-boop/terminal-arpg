// G8L-211 全螢幕拖曳抬頭看天空（使用者 12/23）：鏡頭怎麼站的規則，每條一支檢查。正常版（test-g211-look-sky.mjs）與故意改壞的版本（test-g211-look-sky-mutations.mjs）跑同一套。
// 期望值出處：
// - 最低（俯視）＝原廠那一格：Legacy 自己的 modelView 組法（vendor/rbl/Renderer/Camera.js:535-550）與投影（Renderer.js:321），這裡照抄一份當對照。
// - 天空、角色在下緣、不穿地、不鑽牆、放手停住、走路保持：工作單【要做】1～3。角色立牌全高約 2.6 格。
// - 角色走路時鏡頭慢半拍：Legacy 每毫秒追 0.6%（Camera.js:503-506）；走一格 150 毫秒（一般）、75 毫秒（最快）。
import assert from 'node:assert/strict';

const DEG = Math.PI / 180, ASPECTS = { 直式: 390 / 844, 小直式: 360 / 640, 桌機: 16 / 9, 橫式: 844 / 390 }, ZOOMS = [60, 125, 200], TALL = 2.6;
const near = (a, b, slack, what) => assert.ok(Math.abs(a - b) <= slack, `${what}：${a}，要 ${b}`);
const OPEN = { ground: () => 0, walkable: () => true, cap: () => 0, gap: () => 99 };
// 一間房子（格子 x0..x1 × y0..y1，高 h 格，實心到地、不能走）；別的都是平地。inside：眼睛進了牆面半格以上才算（原廠近裁面 1 格，Renderer.js:321：更近的牆本來就不畫）
const house = (x0, y0, x1, y1, h, more = {}) => { const at = (x, y) => Math.round(x) >= x0 && Math.round(x) <= x1 && Math.round(y) >= y0 && Math.round(y) <= y1; return { ...OPEN, walkable: (x, y) => !at(x, y), cap: (x, y) => (at(x, y) ? h : 0), gap: (x, y) => (at(x, y) ? 0 : 99), inside: ([x, y, z]) => x > x0 && x < x1 && y > y0 && y < y1 && z < h, ...more }; };
// 4×4 矩陣，直行存放，同原廠 gl-matrix 的 rotateX、rotateY、translate（vendor/rbl 只能在瀏覽器用，test-g211-rbl-vendor.mjs，所以自己寫）
const mul = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[(i & 3) + k * 4] * b[(i & 12) + k], 0)), chain = (...list) => list.reduce(mul), move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const tiltBy = d => { const c = Math.cos(d * DEG), s = Math.sin(d * DEG); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; }, turnBy = d => { const c = Math.cos(d * DEG), s = Math.sin(d * DEG); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
// Legacy 的 modelView（Camera.js:535-550：退 zoom÷2、轉俯仰、轉左右、移到角色腳下那格的中心）
const legacyView = (pitch, yaw, zoom, [x, y, z]) => chain(move(0, 0, -zoom / 2), tiltBy(pitch), turnBy(yaw), move(-x - 0.5, z, -y - 0.5)), viewOf = v => chain(tiltBy(v.pitch), turnBy(v.yaw), move(-(v.eye[0] + 0.5), v.eye[2], -(v.eye[1] + 0.5)));
// 世界的一點落在畫面哪裡（NDC：左右 −1～1、下 −1 上 1）與在鏡頭前面幾格
function lens(v, aspect) {
  const m = viewOf(v), f = 1 / Math.tan((v.fov / 2) * DEG);
  return ([x, y, z]) => { const p = [x + 0.5, -z, y + 0.5], c = [0, 1, 2].map(i => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]); return { x: ((f / aspect) * c[0]) / -c[2], y: (f * c[1]) / -c[2], far: -c[2] }; };
}
const HERO = [50, 50, 0], still = ({ createLook }, p, yaw, zoom, aspect, world = OPEN, at = HERO, seconds = 4) => { const rig = createLook(); let v; for (let i = 0; i <= seconds * 30; i++) v = rig.view(p, yaw, zoom, at, aspect, world, 1 / 30); return v; };
const angles = ({ upLimit }, aspect, step = 5) => { const list = []; for (let p = 229.5; p > upLimit(aspect); p -= step) list.push(p); return [...list, upLimit(aspect)]; };

export const CHECKS = {
  '最低就是原廠那一格：俯視 230 度時 16 個數字都和 Legacy 自己算的一樣，鏡片也是': ({ look }) => {
    for (const zoom of ZOOMS) for (const yaw of [0, 37, 180, 300]) for (const at of [HERO, [120.4, 33.7, 6.5]]) {
      const v = look.createLook().view(230, yaw, zoom, at, 390 / 844, OPEN, 0), want = legacyView(230, yaw, zoom, at), got = viewOf(v);
      for (let i = 0; i < 16; i++) near(got[i], want[i], 2e-3, `縮放 ${zoom}、轉 ${yaw}：第 ${i} 個`); near(v.fov, 15, 1e-6, '鏡片');
    }
  },
  '抬到頂真的看得到天空：畫面上緣高過地平線 45 度以上，角色的頭還在畫面下半': ({ look }) => {
    for (const [name, aspect] of Object.entries(ASPECTS)) for (const zoom of ZOOMS) {
      const top = look.upLimit(aspect), v = still(look, top, 20, zoom, aspect), head = lens(v, aspect)([HERO[0], HERO[1], TALL]), feet = lens(v, aspect)(HERO);
      assert.ok(180 - v.pitch >= 20, `${name}：往上看只有 ${180 - v.pitch} 度`); assert.ok(180 - v.pitch + v.fov / 2 >= 45, `${name}：上緣只到 ${180 - v.pitch + v.fov / 2} 度`); assert.ok(180 - v.pitch - v.fov / 2 < 0, `${name}：地平線要在畫面裡`);
      assert.ok(head.y < -0.2 && head.y > -0.8 && feet.y < head.y - 0.3, `${name} 縮放 ${zoom}：頭在 ${head.y}、腳在 ${feet.y}`); near(head.x, 0, 1e-3, '角色在左右正中');
    }
  },
  '看的方向就是手指拖到的；一路上角色的頭都在畫面裡、左右正中、胸口不出下緣': ({ look }) => {
    for (const [name, aspect] of Object.entries(ASPECTS)) for (const zoom of ZOOMS) for (const p of angles(look, aspect)) {
      const v = still(look, p, 140, zoom, aspect, OPEN, HERO, 0.1), at = lens(v, aspect), head = at([HERO[0], HERO[1], TALL]), chest = at([HERO[0], HERO[1], TALL / 2]);
      near(v.pitch, p, 1e-6, `${name} ${p}：俯仰`); near(v.yaw, 140, 1e-6, '左右'); near(head.x, 0, 1e-3, `${name} ${p}：左右`); assert.ok(head.y < 0.75 && head.y > -0.8 && chest.y > -1.05, `${name} 縮放 ${zoom}、${p}：頭在 ${head.y}、胸口在 ${chest.y}`);
    }
  },
  '從俯視拖到頂一路平順：每半度，角色在畫面上的大小變不到 2%、位置動不到 2%，眼睛只降不升': ({ look }) => {
    for (const [name, aspect] of Object.entries(ASPECTS)) {
      let was = null;
      for (const p of angles(look, aspect, 0.5)) {
        const v = still(look, p, 0, 125, aspect, OPEN, HERO, 0.1), at = lens(v, aspect), chest = at([HERO[0], HERO[1], TALL / 2]), size = 1 / (Math.tan((v.fov / 2) * DEG) * chest.far);
        if (was) { assert.ok(Math.abs(size / was.size - 1) < 0.02, `${name} ${p}：大小 ${size / was.size}`); assert.ok(Math.abs(chest.y - was.y) < 0.02, `${name} ${p}：位置 ${was.y} → ${chest.y}`); assert.ok(v.eye[2] <= was.z + 1e-9, `${name} ${p}：眼睛往上 ${was.z} → ${v.eye[2]}`); }
        was = { size, y: chest.y, z: v.eye[2] };
      }
    }
  },
  '不穿地：緩坡、陡坡、台階、起伏的地，站著、轉、走，眼睛每一格都在地面上方半格以上，停下來離腳下和身邊半格內的地都是 0.8 格；抬高時跟著低頭也不跳（一格不到 6 度）；旁邊是高崖不會跳到崖頂，甩到地圖外面也不會飛上天': ({ look }) => {
    const lands = { 緩坡: (x, y) => Math.max(0, 52 - y) * 0.25, 陡坡: (x, y) => Math.max(0, 48 - y) * 1.2, 台階: (x, y) => (y < 47 ? 2 : 0) + (y < 44 ? 2 : 0), 小台階: (x, y) => Math.floor((x + y) / 3) % 2 * 0.7, 起伏: (x, y) => 2 + 2 * Math.sin(x / 4) * Math.cos(y / 5), 山谷: (x, y) => Math.abs(x - 50) * 0.6 };
    for (const [name, ground] of Object.entries(lands)) for (const aspect of [ASPECTS.直式, ASPECTS.橫式]) for (const p of [200, 180, look.upLimit(aspect)]) {
      const world = { ...OPEN, ground }, rig = look.createLook(); let yaw = 0, x = 50, y = 50, v, was = null;
      for (let i = 0; i < 30 * 12; i++) { if (i < 120) yaw += 4; else if (i < 240) { x += 0.2; y -= i % 60 < 30 ? 0.2 : -0.2; } v = rig.view(p, yaw, 125, [x, y, ground(x, y)], aspect, world, 1 / 30); assert.ok(v.eye[2] >= ground(v.eye[0], v.eye[1]) + 0.49, `${name} ${p} 第 ${i} 格：眼睛離地 ${v.eye[2] - ground(v.eye[0], v.eye[1])}`); if (was !== null) assert.ok(Math.abs(v.pitch - was) < 6, `${name} ${p} 第 ${i} 格：俯仰 ${was} → ${v.pitch}`); was = v.pitch; }
      for (const [a, b] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) { const g = ground(v.eye[0] + a, v.eye[1] + b); assert.ok(v.eye[2] >= g + 0.75 || g > v.eye[2] + 0.5, `${name} ${p} 停下來：離地 ${v.eye[2] - g}`); }
    }
    for (const aspect of [ASPECTS.直式, ASPECTS.橫式]) { const v = still(look, look.upLimit(aspect), 0, 125, aspect, { ...OPEN, ground: (x, y) => (y < 47 ? 2 : 0) }), chest = lens(v, aspect)([50, 50, TALL / 2]); assert.ok(v.eye[2] > 2.7 && chest.y > -1.05, `背後高一階：眼睛 ${v.eye[2]}，角色胸口在 ${chest.y}（要跟著低頭，不讓他掉出下緣）`); }
    const edge = still(look, look.upLimit(390 / 844), 0, 125, 390 / 844, { ...OPEN, ground: x => (x > 50.4 ? 12 : 0) }); assert.ok(edge.eye[2] < 2, `崖邊：眼睛跳到 ${edge.eye[2]}`);
    const rim = { ...OPEN, ground: (x, y) => (y < 49 ? 1e6 : 0) }, rig = look.createLook(); for (let i = 0; i < 90; i++) { const v = rig.view(look.upLimit(390 / 844), i < 60 ? 180 : 0, 125, HERO, 390 / 844, rim, 1 / 60); assert.ok(v.eye[2] < 2, `地圖邊甩過去第 ${i} 格：眼睛飛到 ${v.eye[2]}`); }
  },
  '不鑽進房子：房子在背後，往上看時鏡頭停在角色和房子中間；轉一圈，每個角度第一格就不在房子裡，停下來也是': ({ look }) => {
    const chest = TALL / 2;
    for (const world of [house(44, 36, 56, 46, 12), house(44, 43, 56, 46, 12)]) for (const aspect of [ASPECTS.直式, ASPECTS.橫式]) for (const p of [220, 205, 200, 190, 180, 165, look.upLimit(aspect)]) for (let yaw = 0; yaw < 360; yaw += 15) {
      const first = look.createLook().view(p, yaw, 125, [50, 51, 0], aspect, world, 0), v = still(look, p, yaw, 125, aspect, world, [50, 51, 0]); for (const w of [first, v]) assert.ok(!world.inside(w.eye), `${p} 轉 ${yaw}：眼睛 ${w.eye.map(n => n.toFixed(1))} 在房子裡`);
      if (p <= 200) for (let k = 0.1; k < 1; k += 0.1) { const q = [50 + (v.eye[0] - 50) * k, 51 + (v.eye[1] - 51) * k, chest + (v.eye[2] - chest) * k]; assert.ok(!world.inside(q), `${p} 轉 ${yaw}：角色和鏡頭中間隔著房子`); }
    }
  },
  '擋住的東西：細柱子、草叢、樹冠底下站得過去；厚牆停在前面；背貼著牆往上看＝近到照原廠第一人稱藏主角；站不下又往下看就退到房子後上方': ({ look }) => {
    const { LOOK, reach, stand, boom, createLook } = look, go = (world, at = HERO, far = 6) => reach(world, at, 0, -1, 5, LOOK.tall, far);
    near(go(OPEN), 6, 1e-9, '沒東西'); near(go(house(48, 47, 52, 47, 9)), 6, 1e-9, '一格粗的柱子：穿過去（交給原廠淡化）');
    const wall = go(house(40, 40, 60, 46, 9), [50, 50.3, 0]); assert.ok(wall > 3.75 && wall <= 3.8, `厚牆（前緣在 3.8 格外）：停在 ${wall}`); assert.ok(go(house(40, 43, 60, 48, 9), HERO, 12) < 1.6, '前面站不下（1.5 格）的厚牆也不穿過去');
    near(go({ ...OPEN, cap: (x, y) => (y < 48 ? 2 : 0), gap: () => 0 }), 6, 1e-9, '走得過去的矮草'); near(go({ ...OPEN, cap: (x, y) => (y < 48 ? 9 : 0), gap: (x, y) => (y < 48 ? 5 : 99) }), 6, 1e-9, '樹冠離地 5 格，底下站得下');
    assert.ok(go({ ...OPEN, cap: (x, y) => (y < 47 ? 9 : 0), gap: () => 0.5 }) < 4, '垂到地上的樹葉站不下'); assert.ok(go({ ...OPEN, ground: (x, y) => (y < 47 ? 6 : 0) }) < 4, '崖'); assert.ok(go({ ...OPEN, ground: (x, y) => (y < 48.5 && y > 46.5 ? 4 : 0) }) < 1.6, '兩格厚的土牆也不穿過去（原廠淡化模型，不淡化地面）');
    near(go({ ...OPEN, cap: () => 9, gap: () => 0 }), 6, 1e-9, '角色自己就站在一大片垂葉裡：那一團不算');
    const back = house(40, 38, 60, 49, 12), up = still(look, look.upLimit(390 / 844), 0, 125, 390 / 844, back, [50, 50.4, 0]); assert.ok(up.dist < LOOK.near, `背貼牆：退了 ${up.dist} 格`);
    const free = still(look, look.upLimit(390 / 844), 180, 125, 390 / 844, back, [50, 50.4, 0]); assert.ok(free.dist > 5, `轉過來就有地方：${free.dist} 格`);
    const b = boom(200, 125, 390 / 844), [r, , how] = stand(back, [50, 50.4, 0], 0, -1, b); assert.ok(how === 2 && r > 13, `還在往下看：退到房子後面 ${r} 格`); assert.equal(back.inside(createLook().view(200, 0, 125, [50, 50.4, 0], 390 / 844, back, 0).eye), false, '不在房子裡');
    const fence = stand(house(40, 42, 60, 48, 1.8), HERO, 0, -1, boom(160, 125, 390 / 844)); assert.ok(fence[1] > 0 && fence[0] > 5, `背後一片矮台（高 1.8 格、6 格寬）：抬高 ${fence[1]} 度越過去，退 ${fence[0]} 格`);
  },
  '被擋馬上收、讓開慢慢放：牆轉到背後 0.3 秒內收好，離開後一秒才放回九成；從房子後面換到前面也是 0.3 秒內過去': ({ look }) => {
    const world = house(44, 36, 56, 46, 12), at = [50, 51, 0], aspect = 390 / 844, p = look.upLimit(aspect), rig = look.createLook(); let v; const far = still(look, p, 180, 125, aspect).dist, close = still(look, p, 0, 125, aspect, world, at).dist; assert.ok(close < far - 1, `量得到差別：${close}、${far}`);
    for (let i = 0; i < 60; i++) v = rig.view(p, 180, 125, at, aspect, world, 1 / 60); near(v.dist, far, 0.05, '背後空的');
    let n = 0; do { v = rig.view(p, 0, 125, at, aspect, world, 1 / 60); n++; } while (v.dist > close + 0.15 && n < 600); assert.ok(n <= 18, `收好用了 ${n / 60} 秒`);
    n = 0; do { const was = v.dist; v = rig.view(p, 180, 125, at, aspect, world, 1 / 60); assert.ok(v.dist - was < 0.25, `一格就放了 ${v.dist - was}`); n++; } while (v.dist < close + (far - close) * 0.9 && n < 600); assert.ok(n >= 40 && n <= 120, `放回去用了 ${n / 60} 秒`);
    const down = look.createLook(); for (let i = 0; i < 120; i++) v = down.view(200, 0, 125, [50, 48.5, 0], aspect, world, 1 / 60); assert.ok(v.dist > 13, `貼著牆往下看：在房子後面 ${v.dist}`); n = 0; do { v = down.view(200, 0, 125, [50, 51.2, 0], aspect, world, 1 / 60); n++; } while (v.dist > 5.6 && n < 600); assert.ok(n <= 18, `換到前面用了 ${n / 60} 秒`);
  },
  '走路、轉頭時先看 0.25 秒後會不會撞到：眼睛一格都不進房子；轉頭時牆還沒到背後就先收，一格（1/60 秒）最多收半格，不跳': ({ look }) => {
    const world = house(44, 36, 56, 46, 12), aspect = 390 / 844, p = look.upLimit(aspect), at = [50, 49.6, 0];
    for (const speed of [60, 120, 240]) { const rig = look.createLook(); for (let yaw = 180; yaw < 540; yaw += speed / 30) { const v = rig.view(p, yaw, 125, at, aspect, world, 1 / 30); assert.ok(!world.inside(v.eye), `每秒轉 ${speed} 度，轉到 ${yaw}：眼睛在房子裡`); } }
    for (const step of [1 / 4.5, 1 / 2.25]) { const rig = look.createLook(); for (let y = 75; y > 47; y -= step) { const v = rig.view(p, 0, 125, [50, y, 0], aspect, world, 1 / 30); assert.ok(!world.inside(v.eye), `每格走 ${step}：走到 ${y.toFixed(1)} 眼睛在房子裡`); } }
    for (const w of [world, house(51, 40, 53, 46, 12)]) for (const speed of [60, 120]) { const rig = look.createLook(); let was = Infinity; for (let yaw = 180; yaw < 540; yaw += speed / 60) { const { dist } = rig.view(p, yaw, 125, at, aspect, w, 1 / 60); assert.ok(was === Infinity || was - dist < 0.5, `每秒轉 ${speed} 度，轉到 ${yaw}：一格收了 ${was - dist}`); was = dist; } }
  },
  '站著不動＝畫面不動：房子四周每個位置、每個角度，兩秒後一動也不動（不在牆前牆後來回跳）': ({ look }) => {
    const world = house(46, 46, 54, 54, 6), aspect = 390 / 844;
    for (let k = 0; k < 24; k++) for (const p of [215, 205, 195, 185, 160]) for (const d of [6.3, 8, 11]) {
      const at = [50 + Math.sin(k) * d, 50 + Math.cos(k) * d, 0], yaw = k * 40, rig = look.createLook(); let v; for (let i = 0; i < 240; i++) v = rig.view(p, yaw, 125, at, aspect, world, 1 / 30);
      for (let i = 0; i < 30; i++) { const w = rig.view(p, yaw, 125, at, aspect, world, 1 / 30); near(Math.hypot(...w.eye.map((e, j) => e - v.eye[j])), 0, 2e-3, `位置 ${k}、${p}、${d}：還在動`); v = w; }
    }
  },
  '走路時角色不跑出畫面：八個方向、一般和最快的走法，抬到頂和半路，頭都在畫面裡': ({ look }) => {
    for (const aspect of [ASPECTS.直式, ASPECTS.橫式]) for (const ms of [150, 75]) for (let k = 0; k < 8; k++) for (const p of [look.upLimit(aspect), 175, 195]) {
      const rig = look.createLook(), hero = [50, 50, 0], slow = [50, 50, 0], dx = Math.sin(k * 45 * DEG) * (1000 / 30 / ms), dy = Math.cos(k * 45 * DEG) * (1000 / 30 / ms);
      for (let i = 0; i < 120; i++) { hero[0] += dx; hero[1] += dy; for (const j of [0, 1]) slow[j] += (hero[j] - slow[j]) * Math.min(1, (1000 / 30) * 0.006); const v = rig.view(p, 0, 125, slow, aspect, OPEN, 1 / 30, hero), head = lens(v, aspect)([hero[0], hero[1], TALL]); assert.ok(Math.abs(head.x) < 0.8 && head.y > -0.95 && head.y < 0.6 && head.far > 1.5, `${ms} 毫秒一格、往 ${k * 45}、${p}：頭在 ${head.x.toFixed(2)}、${head.y.toFixed(2)}`); }
    }
  },
  '接過來、接回去：第一格就是原來的畫面，最後就是要去的畫面，一路平順、繞著角色走，不從他身上穿過；差得越多越久': ({ look }) => {
    const at = [50, 50, 0], put = (a, r, z, pitch, fov) => ({ eye: [50 + Math.sin(a * DEG) * r, 50 - Math.cos(a * DEG) * r, z], yaw: a, pitch, fov }), away = v => Math.hypot(v.eye[0] - 50, v.eye[1] - 50, v.eye[2] - TALL / 2), turn = (a, b) => Math.abs((((b - a + 540) % 360) + 360) % 360 - 180);
    const from = put(200, 5.6, 1.5, 147, 84), to = put(20, 40, 48, 230, 15), blend = look.createBlend(); let t = 0, v = null, was = null; assert.equal(blend.on(), false); assert.equal(blend.step(to, at, 0.1, [1, 2]), to, '沒在接就照原樣');
    blend.start(from); assert.equal(blend.on(), true);
    while (blend.on()) {
      v = blend.step(to, at, was ? 1 / 60 : 0, [1.6, 3.6]); if (!was) for (const i of [0, 1, 2]) near(v.eye[i], from.eye[i], 1e-6, '第一格的眼睛');
      if (!was) { near(v.pitch, 147, 1e-6, '第一格的俯仰'); near(turn(v.yaw, 200), 0, 1e-6, '第一格的左右'); near(v.fov, 84, 1e-6, '第一格的鏡片'); }
      else { t += 1 / 60; assert.ok(turn(was.yaw, v.yaw) < 3 && Math.abs(v.pitch - was.pitch) < 1.5, `一格轉了 ${turn(was.yaw, v.yaw)}、俯仰 ${v.pitch - was.pitch}`); assert.ok(away(v) >= 5.5, `離角色只剩 ${away(v)} 格`); }
      was = v; assert.ok(t < 5, '接不完');
    }
    assert.equal(v, to, '接完就是要去的畫面'); near(t, 3.6, 0.05, '差半圈要 3.6 秒');
    const near1 = put(203, 5.8, 1.6, 150, 80); blend.start(from); t = 0; blend.step(near1, at, 0, [1.6, 3.6]); while (blend.on()) { blend.step(near1, at, 1 / 60, [1.6, 3.6]); t += 1 / 60; } assert.ok(t >= 1.6 && t < 1.9, `差一點點只要 ${t} 秒`);
    blend.start(put(350, 6, 2, 160, 80)); let turned = 0; was = null; const by = put(20, 9, 4, 190, 60); while (blend.on()) { v = blend.step(by, at, was ? 1 / 60 : 0, [1.6, 3.6]); if (was) turned += turn(was.yaw, v.yaw); was = v; } near(turned, 30, 0.1, '從 350 度到 20 度走近的那邊');
    // 要去的那邊自己硬切了：從現在的樣子重新接，不跟著跳
    blend.start(from); blend.step(to, at, 0, [1.6, 3.6]); for (let i = 0; i < 60; i++) v = blend.step(to, at, 1 / 60, [1.6, 3.6]); const jump = blend.step(put(110, 12, 6, 200, 40), at, 1 / 60, [1.6, 3.6], true); assert.ok(turn(v.yaw, jump.yaw) < 3 && Math.hypot(...jump.eye.map((e, i) => e - v.eye[i])) < 1, `硬切那格轉了 ${turn(v.yaw, jump.yaw)}`);
    blend.stop(); assert.equal(blend.on(), false);
  },
  '接回導演先轉再退：角色在土坑裡（半徑 6 格、外圈高 6 格），導演的位置看得到他，路上眼睛就不進地裡': ({ look }) => {
    const ground = (x, y) => { const r = Math.hypot(Math.round(x) - 50, Math.round(y) - 50); return r > 6 && r < 14 ? 6 : 0; }, aspect = 390 / 844, from = still(look, look.upLimit(aspect), 20, 125, aspect, { ...OPEN, ground });
    for (const [far, up, side] of [[10, 45, 60], [15, 45, 180], [35, 50, 300]]) { const a = side * DEG, R = far * Math.cos(up * DEG), to = { eye: [50 + Math.sin(a) * R, 50 - Math.cos(a) * R, TALL / 2 + far * Math.sin(up * DEG)], yaw: side, pitch: 180 + up, fov: 30 }, blend = look.createBlend(); blend.start(from);
      while (blend.on()) { const v = blend.step(to, HERO, 1 / 60, [2, 5]); assert.ok(v.eye[2] > ground(v.eye[0], v.eye[1]) + 0.4, `退到 ${far} 格、仰角 ${up}：眼睛離地 ${v.eye[2] - ground(v.eye[0], v.eye[1])}`); } }
  },
  '玩家從導演手上接過來，慢慢拖或快速一甩：鏡頭一路靠過來，不會衝過頭（比原來和要去的都更近、更低）再彈回去': ({ look }) => {
    const aspect = 390 / 844, top = look.upLimit(aspect), high = { eye: [60.7, 52, 10.4], yaw: 101, pitch: 221.6, fov: 31.8 }, low = { eye: [57.1, 51.6, 0.86], yaw: 95, pitch: 172, fov: 55 }; // 導演的高角度、仰拍
    for (const from of [high, low]) for (const sec of [0.15, 0.4, 1, 3]) { const rig = look.createLook(), blend = look.createBlend(); blend.start(from); let p = from.pitch; for (let i = 0; i < 180; i++) { p += (Math.max(top, from.pitch - 75 * Math.min(1, i / 60 / sec)) - p) * 0.24; const v = rig.view(p, from.yaw, 125, HERO, aspect, OPEN, 1 / 60), o = blend.on() ? blend.step(v, v.at, 1 / 60, [0.6, 1.4]) : v, d = Math.hypot(o.eye[0] - 50, o.eye[1] - 50, o.eye[2] - TALL / 2); assert.ok(d > 5.5 && o.eye[2] > Math.min(1.4, from.eye[2] - 0.05), `${sec} 秒甩到頂，第 ${i} 格：離角色 ${d}、離地 ${o.eye[2]}`); } assert.equal(blend.on(), false, '接完了'); }
  },
  '每格地物的頂與底：屋簷離地多高、貼地的鋪面不算、兩片疊著取最高和最低、地圖外不寫': ({ drone }) => {
    // 合併頂點的格式（原廠 MapLoader.js:601）：每點 9 個數，前三個是 [x, −高, y]
    const tri = (...pts) => pts.flatMap(([x, y, z]) => [x, -z, y, 0, 0, 0, 0, 0, 0]), quad = (x0, y0, x1, y1, z) => [...tri([x0, y0, z], [x1, y0, z], [x1, y1, z]), ...tri([x0, y0, z], [x1, y1, z], [x0, y1, z])];
    const W = 8, H = 6, ground = new Float32Array(W * H).fill(2), at = (x, y) => y * W + x, { cap, gap } = drone.coverOf(new Float32Array([...quad(1.1, 1.1, 2.9, 2.9, 7), ...quad(2.1, 2.1, 3.9, 2.9, 5), ...quad(5.1, 0.1, 6.9, 1.9, 2.4), ...quad(-3, -3, 0.9, 0.9, 6), ...tri([5, 4, 2], [6, 4, 2], [5.5, 4, 8])]), W, H, ground);
    assert.deepEqual([cap[at(1, 1)] / 4, gap[at(1, 1)] / 4], [5, 5], '屋頂：離地 5 格'); assert.deepEqual([cap[at(2, 2)] / 4, gap[at(2, 2)] / 4], [5, 3], '兩片：頂 5、底 3'); assert.deepEqual([cap[at(3, 2)] / 4, gap[at(3, 2)] / 4], [3, 3]);
    assert.deepEqual([cap[at(5, 0)], gap[at(5, 0)]], [0, 255], '鋪面（離地不到一格）不算'); assert.equal(cap[at(0, 0)] / 4, 4, '伸進地圖的那一角'); assert.deepEqual([cap[at(5, 4)] / 4, gap[at(5, 4)]], [6, 0], '直立的牆：從地面到 6 格高'); assert.equal(cap[at(4, 5)], 0); assert.equal(cap.length, W * H);
  },
};
