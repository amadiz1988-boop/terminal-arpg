// G8L-211 城鎮空拍機第 1 包：純計算（ops/ro-stack/dashboard/odin-drone.mjs）的規則表：[名稱, rule(mod)]，mod 可以是變異體（test-g211-odin-drone-mutations.mjs）。
// 期望值出處：g211-drone-cam PLAN §6 第 1 包驗收 1～9、7a、7b（門檻）、§2.2（r＝1.5、子步 0.5、floor）、§3.2（Cinemachine `(d/b)³+0.05`、緩衝 12 格）、
// §3.3（Hmax 式、vFov 45、far＝max(1000, 1.3·Hmax)）、§3.4（速度曲線）；近裁面 1（Legacy Renderer.js:321）；畫面投影用狩獵導演的 project（odin-hunt-director.mjs，
// 同 Legacy 的針孔投影，跟這裡的 forward 無關，獨立出處）；遠裁面用原廠 gl-matrix 的 mat4.perspective（vendor/rbl/Vendors/gl-matrix.js）。
import assert from 'node:assert/strict';
import { project } from '../../ops/ro-stack/dashboard/odin-hunt-director.mjs';

const W = 80, H = 80;
// 合併頂點（Loaders/MapLoader.js:539-604 的格式：每頂點 9 個 float、[x, −高, y]、GL 座標＝實體＋0.5）：一個實心長方體 [x0, x1]×[y0, y1]×[0, top]（實體座標）。
function box(out, x0, x1, y0, y1, top, bottom = 0) {
  const g = v => [v[0] + 0.5, v[1] + 0.5, v[2]], quad = (a, b, c, d) => { for (const v of [a, b, c, a, c, d].map(g)) out.push(v[0], -v[2], v[1], 0, 0, 0, 0, 0, 1); };
  quad([x0, y0, top], [x1, y0, top], [x1, y1, top], [x0, y1, top]); // 頂
  quad([x0, y0, bottom], [x0, y1, bottom], [x0, y1, top], [x0, y0, top]); quad([x1, y0, bottom], [x1, y1, bottom], [x1, y1, top], [x1, y0, top]); // 西、東牆
  quad([x0, y0, bottom], [x1, y0, bottom], [x1, y0, top], [x0, y0, top]); quad([x0, y1, bottom], [x1, y1, bottom], [x1, y1, top], [x0, y1, top]); // 南、北牆
  return out;
}
// 世界（同舞台給的那一份）：模型 → buildTop → dilate → pillarAt；ground 可換；box 預設整張圖內縮。
function worldOf(mod, models, { ground = () => 0, gridGround = null, frame = { x0: 2, y0: 2, x1: W - 3, y1: H - 3 }, aspect = 393 / 805, count = null } = {}) {
  const g = gridGround ?? new Float32Array(W * H).map((_, k) => ground(k % W, Math.floor(k / W)));
  const top = mod.buildTop(new Float32Array(models), W, H, g), topR = mod.dilate(top, W * mod.DRONE.per, H * mod.DRONE.per);
  const w = { ground, pillar: (x, y) => { if (count) count.n++; return mod.pillarAt(topR, W, H, x, y); }, topMax: mod.topMaxOf(top), box: frame, gMax: 0, top, topR };
  w.hTop = mod.hmax(frame, 0, aspect);
  return w;
}
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);
const SPEEDS = [1, 5, 20, 80, 200], DTS = [0.008, 0.016, 0.033, 0.05, 0.1];
const pose = o => ({ x: 10, y: 40, h: 3, yaw: 0, pitch: 200, vx: 0, vy: 0, vh: 0, ...o });

export const DRONE_RULES = [
  ['1 撞牆不穿：0.5 格厚的牆，速度 1～200 格／秒 × dt 8～100 ms 的每個組合，眼睛永遠在牆外 ≥ r（兩個方向）', mod => {
    const wall = worldOf(mod, box([], 30, 30.5, 0, 79, 20)), r = mod.DRONE.r;
    for (const v of SPEEDS) for (const dt of DTS) for (const dir of [1, -1]) {
      let p = pose({ x: dir > 0 ? 20 : 41 });
      for (let t = 0; t < 25 / v + 0.5; t += dt) {
        p = { ...p, ...mod.move(p, dir * v * dt, 0, 0, wall) };
        assert.ok(dir > 0 ? p.x <= 30 - r + 1e-9 : p.x >= 30.5 + r - 1e-9, `v=${v} dt=${dt} 方向 ${dir}：x=${p.x} 進了牆（或離牆 < r）`);
      }
      assert.ok(Math.abs(p.x - (dir > 0 ? 30 - r : 30.5 + r)) <= 1.1, `v=${v} dt=${dt}：該貼到牆邊（x=${p.x}；柱子 0.5 格、子步 ≤ 0.5 格的量化）`);
    }
  }],
  ['2 沿牆滑：斜 45° 撞牆（南北向與東西向的牆），貼牆後切向速度保留 ≥ 60%', mod => {
    for (const across of [false, true]) { // across：東西向的牆（擋 y，沿 x 滑）
      const wall = worldOf(mod, across ? box([], 0, 79, 30, 30.5, 20) : box([], 30, 30.5, 0, 79, 20)), along = across ? 'x' : 'y';
      for (const v of [5, 20, 80]) {
        let p = pose({ x: 10, y: 10 }), hit = false; const c = v / Math.SQRT2 * 0.016;
        for (let i = 0; i < 5000 && !hit; i++) { const m = mod.move(p, c, c, 0, wall); hit = across ? m.hitY : m.hitX; p = { ...p, ...m }; } // 先撞上
        assert.ok(hit, `v=${v}：撞不到牆`);
        const s0 = p[along]; let n = 0;
        for (; n < 10; n++) p = { ...p, ...mod.move(p, c, c, 0, wall) };
        assert.ok((p[along] - s0) / (c * n) >= 0.6, `v=${v} 沿 ${along}：切向只剩 ${((p[along] - s0) / (c * n) * 100).toFixed(1)}%`);
      }
    }
  }],
  ['3 不穿地：斜坡、台階、水面（地面＝max(地形, 水位)），任何搖桿與下降，h ≥ 地面 + 2 恆成立', mod => {
    const slope = (x, y) => 0.4 * x + 0.1 * y, stairs = x => Math.floor(x / 4) * 3, water = (x, y) => Math.max(slope(x, y) - 20, 5);
    for (const ground of [slope, stairs, water]) {
      const w = worldOf(mod, [], { ground }); let p = pose({ x: 5, y: 5, h: ground(5, 5) + 2 }); let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
      for (let i = 0; i < 1500; i++) {
        p = mod.step(p, { mx: rnd(), my: rnd(), lift: -1 }, 0.008 + Math.abs(rnd()) * 0.092, w).pose;
        assert.ok(p.h >= ground(p.x, p.y) + 2 - 1e-9, `第 ${i} 幀：h=${p.h} < 地面 ${ground(p.x, p.y)} + 2`);
      }
    }
    near(mod.floorAt(worldOf(mod, [], { ground: stairs }), 3, 40, 0), 3 + 2, 1e-9, '台階邊（中心 0、r 內的角 3）：地面取球腳下最高');
  }],
  ['4 屋頂：在屋頂上方一直往下，停在 top + r + 0.5（±0.1，柱高 0.1 格往上取整）', mod => {
    const w = worldOf(mod, box([], 30, 50, 30, 50, 20));
    let p = pose({ x: 40, y: 40, h: 60 });
    for (let i = 0; i < 600; i++) p = mod.step(p, { lift: -1 }, 0.016, w).pose;
    near(p.h, 20 + mod.DRONE.r + 0.5, 0.1, '停的高度');
    const odd = worldOf(mod, box([], 30, 50, 30, 50, 20.04)).pillar(40, 40);
    assert.ok(odd >= 20.04 && odd <= 20.1 + 1e-9, `屋頂 20.04 的柱高 ${odd}：往上取整到 0.1（不能比屋頂低）`);
  }],
  ['5 細物過濾：1 根柱子大的桿子（高 10）被清除；3×3 格的樹冠（離地 6～9）保留；過濾門檻 0 就全擋', mod => {
    const models = box(box([], 20.1, 20.3, 20.1, 20.3, 10), 40, 43, 40, 43, 9, 6);
    const w = worldOf(mod, models);
    assert.equal(w.pillar(20.2, 20.2), -Infinity, '桿子應被清除');
    near(w.pillar(41.5, 41.5), 9, 0.1, '樹冠應保留（柱高）');
    const P = mod.DRONE.per, kept = mod.thin(mod.buildTop(new Float32Array(models), W, H, null), W * P, H * P, new Float32Array(W * H), W, 0);
    assert.notEqual(kept[Math.floor(20.7 * P) * W * P + Math.floor(20.7 * P)], mod.EMPTY, '門檻 0：桿子留著');
    // 柱子 k 是實體 [k/2 − 0.5, k/2)：下面的小方塊都在柱子裡面（不壓線）。
    const cellBox = (out, k, top, n = 1) => box(out, k / 2 - 0.45, (k + n - 1) / 2 - 0.05, k / 2 - 0.45, (k + n - 1) / 2 - 0.05, top);
    const at = (t, i, j) => t[j * W * P + i];
    let m = []; for (let k = 60; k < 65; k++) cellBox(m, k, 8); // 斜著一根接一根的 5 根（8 連通一塊，4 連通各自 1 根）
    cellBox(m, 100, 8, 2); // 剛好 2×2 根（1 格²）
    cellBox(m, 120, 1); // 1 根、只高 1（不到 thinRise）：不是細物
    box(m, 70 / 2 - 0.45, 74 / 2 - 0.05, 70 / 2 - 0.45, 74 / 2 - 0.05, 4); box(m, 70 / 2 - 0.45, 74 / 2 - 0.05, 70 / 2 - 0.45, 74 / 2 - 0.05, 9); // 低的先、高的後
    m = worldOf(mod, m).top;
    // r2 改期望（使用者 12/09「旗幟、招牌等薄細物件不擋，只有建築、牆、樹擋」）：r1 這兩個保留，r2 清掉——斜著一根接一根的 5 根是短薄片（細桿、旗面），
    // 1 格² 的是招牌大小（門檻從 4 根改 16 根＝2×2 格）。8 連通、剛好等於門檻保留，改由下面的新夾具驗。
    assert.equal(at(m, 62, 62), mod.EMPTY, '斜著連的 5 根（短薄片）清掉');
    assert.equal(at(m, 101, 101), mod.EMPTY, '1 格²（4 根，招牌大小）清掉');
    near(at(m, 120, 120) / 10, 1, 0.1, '矮的小東西（高出地面不到 2）不算細物');
    near(at(m, 72, 72) / 10, 9, 0.1, '同一根柱子取最高的三角形（不是先到的）；剛好 16 根（4×4）保留（小於才清）');
  }],
  ['5 細物過濾 r2：旗面、招牌（面積 < 2×2 格）不擋；長的薄牆、斜角相連的兩塊（8 連通）照擋；動畫模型同規則', mod => {
    const P = mod.DRONE.per, cellBox = (out, k, top, n = 1) => box(out, k / 2 - 0.45, (k + n - 1) / 2 - 0.05, k / 2 - 0.45, (k + n - 1) / 2 - 0.05, top);
    const m = []; cellBox(m, 140, 8, 3); cellBox(m, 143, 8, 3); // 3×3 根兩塊只在角上相連：8 連通是一塊 18 根、外接 6×6、厚 3 → 保留；4 連通各 9 根 → 會被清
    box(m, 10.1, 10.3, 50, 52.5, 8); // 旗面：厚 0.2、長 2.5 格、高 8
    box(m, 15.1, 15.3, 50, 60, 8); // 薄牆：厚 0.2、長 10 格（1×21 根 ≥ 16）
    cellBox(m, 20, 8, 4); box(m, 30 / 2 - 0.45, 32 / 2 - 0.05, 30 / 2 - 0.45, 34 / 2 - 0.05, 8); // 剛好 4×4＝16 根（保留）、3×5＝15 根（清）
    box(m, 25.1, 25.9, 50, 53.4, 8); // 厚 0.8、長 3.4（招牌大小：2×7＝14 根 < 16）
    const t = worldOf(mod, m).top, at = (x, y) => t[Math.floor((y + 0.5) * P) * W * P + Math.floor((x + 0.5) * P)];
    near(t[141 * W * P + 141] / 10, 8, 0.1, '斜角相連兩塊（A）'); near(t[144 * W * P + 144] / 10, 8, 0.1, '斜角相連兩塊（B）');
    assert.equal(at(10.2, 51), mod.EMPTY, '旗面清掉'); assert.equal(at(25.5, 51.5), mod.EMPTY, '厚 0.8 長 3.4 清掉');
    near(at(15.2, 55) / 10, 8, 0.1, '長 10 格的薄牆照擋');
    near(t[21 * W * P + 21] / 10, 8, 0.1, '剛好 16 根保留（小於才清）'); assert.equal(t[32 * W * P + 31], mod.EMPTY, '15 根清掉');
    const T = x => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 10, 1];
    assert.deepEqual(mod.boxesOf({ min: [-0.15, -8, -1.25], max: [0.15, 0, 1.25] }, [T(5)]), [], '動畫旗幟（0.3×2.5）不擋');
    assert.equal(mod.boxesOf({ min: [-0.3, -8, -4], max: [0.3, 0, 4] }, [T(5)]).length, 1, '動畫的長薄牆（0.6×8，面積 4.8 ≥ 4 格²）照擋');
    assert.equal(mod.boxesOf({ min: [-1.05, -8, -1.05], max: [1.05, 0, 1.05] }, [T(5)]).length, 1, '2.1×2.1 的塔（窄邊 ≥ 1.5、面積 ≥ 4）照擋');
    assert.deepEqual(mod.boxesOf({ min: [-0.7, -8, -1.9], max: [0.7, 0, 1.9] }, [T(5)]), [], '1.4×3.8（窄且短）不擋');
  }],
  ['加寬：柱子往四個方向各加寬 r（查詢只讀 1 個值）', mod => {
    const w = worldOf(mod, box([], 40, 43, 40, 43, 9)), r = mod.DRONE.r;
    for (const [x, y] of [[41.5, 43 + r - 0.3], [41.5, 40 - r + 0.3], [43 + r - 0.3, 41.5], [40 - r + 0.3, 41.5]]) near(w.pillar(x, y), 9, 0.1, `(${x}, ${y}) 在 r 內`);
    for (const [x, y] of [[41.5, 43 + r + 0.6], [43 + r + 0.6, 41.5]]) assert.equal(w.pillar(x, y), -Infinity, `(${x}, ${y}) 在 r 外`);
  }],
  ['6 脫困：出生在牆內（h 低於屋頂），1 幀內升到合法高度', mod => {
    const w = worldOf(mod, box([], 30, 50, 30, 50, 20));
    const p = mod.step(pose({ x: 40, y: 40, h: 5 }), {}, 0.016, w).pose;
    assert.ok(p.h >= mod.floorAt(w, p.x, p.y, p.h) - 1e-9 && p.h >= 20 + mod.DRONE.r + 0.5 - 0.1, `h=${p.h}`);
    const moved = mod.step(pose({ x: 40, y: 40, h: 5, vx: 30 }), { mx: 1 }, 0.1, w).pose;
    assert.ok(moved.x > 40.5, `脫困那一幀就能飛（先升到屋頂上再移動）：x=${moved.x}`);
  }],
  ['7 軟邊界：往外速度＝(d/b)³+0.05 倍（d＝0、b/2；帶緣 d＝b 取 1 連續）；誤差 ≤ 1%', mod => {
    const b = mod.DRONE.buffer;
    near(mod.edgeScale(0, b), 0.05, 0.0005, 'd=0'); near(mod.edgeScale(b / 2, b), 0.175, 0.00175, 'd=b/2'); near(mod.edgeScale(b, b), 1, 0.01, 'd=b'); near(mod.edgeScale(2 * b, b), 1, 0, '帶外');
    // 用 step（公開入口）量：貼著 x1 緩衝帶的中間往外全速，速度 = 曲線速度 × 0.175；往內不壓。
    const w = worldOf(mod, []), x = w.box.x1 - b / 2, sh = mod.speedH(1), dt = 0.001, out = mod.step(pose({ x, h: 3, yaw: 0, vx: sh }), { mx: 1 }, dt, w).pose;
    near((out.x - x) / dt, sh * 0.175, sh * 0.175 * 0.01, '往外的位移（step）');
    const y = w.box.y1 - b / 2, north = mod.step(pose({ x: 40, y, h: 3, yaw: 0, vy: sh }), { my: -1 }, dt, w).pose;
    near((north.y - y) / dt, sh * 0.175, sh * 0.175 * 0.01, '北邊往外的位移（step）');
    const inward = mod.step(pose({ x, h: 3, yaw: 0, vx: -sh }), { mx: -1 }, dt, w).pose;
    near((inward.x - x) / dt, -sh, sh * 0.01, '往內不壓');
    const h0 = w.hTop - 0.05 * w.hTop, vh = mod.speedV(h0 - 0), up = mod.step(pose({ x: 40, h: h0, vh }), { lift: 1 }, dt, w).pose;
    near((up.h - h0) / dt, vh * mod.edgeScale(0.05 * w.hTop, 0.1 * w.hTop), vh * 0.01, '高度上限的緩衝帶（最上面 10%）');
  }],
  ['7 軟邊界：任何速度與 dt，位置永遠不出框（四邊與高度上限）', mod => {
    const w = worldOf(mod, []);
    for (const [mx, my] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1]]) for (const dt of DTS) {
      let p = pose({ x: 40, y: 40, h: 300, vx: mx * 500, vy: -my * 500 });
      for (let i = 0; i < 400; i++) {
        p = mod.step(p, { mx, my, lift: 1 }, dt, w).pose;
        assert.ok(p.x >= w.box.x0 && p.x <= w.box.x1 && p.y >= w.box.y0 && p.y <= w.box.y1 && p.h <= w.hTop + 1e-9, `出框：${JSON.stringify([p.x, p.y, p.h])}`);
      }
    }
  }],
  ['7 貼邊字卡：貼上邊界只顯示 1 次；離開緩衝帶再回來才再 1 次（假時鐘）', mod => {
    const w = worldOf(mod, []), drone = mod.createDrone({ world: () => w, aspect: () => 393 / 805 });
    drone.start([40, 40, 5], 0, 200, 1000); let t = 1000, n = 0;
    const run = (frames, x) => { drone.stick(x, 0); for (let i = 0; i < frames; i++) { t += 16; if (drone.frame(t).notice) n++; } };
    run(4000, 1); assert.equal(n, 1, '一直頂著邊：只 1 次'); // r3：電影檔低空 2 格/秒，r1 的 1500 幀（24 秒）到不了邊
    run(30, 0); assert.equal(n, 1, '停在邊上：不再出');
    run(1500, -1); run(4000, 1); assert.equal(n, 2, '離開緩衝帶再回來：第 2 次');
    assert.equal(mod.step(pose({ x: w.box.x1 - 0.3, y: 40, h: 5 }), {}, 0.016, w).edge, true, '離邊 0.3 格（< 0.5）就算貼上');
    assert.equal(mod.step(pose({ x: 40, y: 40, h: w.hTop - 0.3 }), {}, 0.016, w).edge, true, '高度上限也算貼上');
    assert.equal(mod.step(pose({ x: 40, y: 40, h: 5 }), {}, 0.016, w).edge, false, '中間不算');
  }],
  ['撞牆清掉那一軸的速度：頂著牆（r3 電影檔推 3 秒才貼上）後往回推，0.1 秒內就離開牆（不先把存著的速度耗完）', mod => {
    const w = worldOf(mod, box([], 30, 30.5, 0, 79, 20));
    let p = pose({ x: 27.5, y: 40 }); // r3：電影檔低空 2 格/秒，從 25 出發 1 秒碰不到牆（牆面擴 r 後在 28.5）；往回推 0.1 秒只會走約 0.013 格，門檻改「有離開」（沒清速度會被存著的往牆速度釘住＝0）
    for (let i = 0; i < 180; i++) p = mod.step(p, { mx: 1 }, 0.016, w).pose;
    const x0 = p.x;
    assert.ok(x0 > 28.3, `沒撞上牆 ${x0}`); // 牆 30、擴 r 1.5、柱子 0.5 格一根
    for (let i = 0; i < 6; i++) p = mod.step(p, { mx: -1 }, 0.016, w).pose;
    assert.ok(x0 - p.x > 0.005, `往回推 0.1 秒只離開 ${(x0 - p.x).toFixed(3)} 格`);
  }],
  ['7a dt 上限：dt＝0.5 s 的結果等於 dt＝0.1 s', mod => {
    const w = worldOf(mod, box([], 30, 30.5, 0, 79, 20));
    const p = pose({ x: 25, vx: 30, vy: 10 }), a = mod.step(p, { mx: 1, my: -1, lift: 1 }, 0.5, w), b = mod.step(p, { mx: 1, my: -1, lift: 1 }, 0.1, w);
    assert.deepEqual(a, b);
  }],
  ['7a 高空略過：高度 ≥ 柱子最高 + r + 0.5 時不讀柱子（計數 0）；低於它而在建物旁時會讀', mod => {
    const count = { n: 0 }, w = worldOf(mod, box([], 30, 50, 30, 50, 20), { count }), skip = w.topMax + mod.DRONE.r + mod.DRONE.roof;
    count.n = 0; mod.step(pose({ x: 40, y: 40, h: skip + 0.1 }), { mx: 1 }, 0.016, w); assert.equal(count.n, 0, '高空讀了柱子');
    count.n = 0; mod.step(pose({ x: 40, y: 40, h: skip - 0.1 }), { mx: 1 }, 0.016, w); assert.ok(count.n > 0, '低空沒讀柱子');
  }],
  ['動畫模型盒子（鐘塔、風車；不在合併頂點裡）：實例矩陣轉世界外接盒（實體＝GL－0.5、高＝−y）；細桿與扁平的濾掉；盒子外擴 r 內取最高頂', mod => {
    const T = (x, z, m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]) => [...m, x, 0, z, 1];
    const R90 = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0]; // 繞 y 轉 90°：盒子 4×2 → 2×4
    const tall = { min: [-2, -10, -1], max: [2, 0, 1] }, got = mod.boxesOf(tall, [T(20.5, 30.5), T(40.5, 10.5, R90)]);
    assert.deepEqual(got, [[18, 29, 22, 31, 10], [39, 8, 41, 12, 10]], `外接盒：${JSON.stringify(got)}`);
    assert.deepEqual(mod.boxesOf({ min: [-0.2, -10, -0.2], max: [0.2, 0, 0.2] }, [T(5, 5)]), [], '0.4×0.4 的桿子要濾掉（同細物過濾）');
    assert.deepEqual(mod.boxesOf({ min: [-3, -1, -3], max: [3, 0, 3] }, [T(5, 5)]), [], '高 1 的扁平物要濾掉');
    assert.deepEqual(mod.boxesOf(tall, [T(NaN, 5), T(5, 5, [Infinity, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])]), [], '矩陣壞掉（NaN、無限大）就不算');
    const boxes = [[18, 29, 22, 31, 10], [20, 29, 30, 31, 15]], r = mod.DRONE.r;
    assert.equal(mod.boxTop(boxes, 18.2, 30), 10); assert.equal(mod.boxTop(boxes, 21, 30), 15, '重疊取最高'); assert.equal(mod.boxTop([...boxes].reverse(), 21, 30), 15, '重疊取最高（順序無關）');
    assert.equal(mod.boxTop(boxes, 18 - r, 30), 10, '外擴 r 的邊上算');
    assert.equal(mod.boxTop(boxes, 18 - r - 0.01, 30), -Infinity, '外擴 r 以外不算'); assert.equal(mod.boxTop(boxes, 25, 31 + r + 0.01), -Infinity);
    assert.equal(mod.boxTop(boxes, 25, 29 - r), 15); assert.equal(mod.boxTop(boxes, 30 + r, 30), 15);
    const many = [...boxes, [33, 33, 47, 47, 20]], at = mod.boxIndex(many); for (let x = 10; x < 52; x += 0.7) for (let y = 20; y < 52; y += 0.7) assert.equal(at(x, y), mod.boxTop(many, x, y), `分桶與逐一比要一樣 ${x},${y}`);
  }],
  ['不露白快算：和逐條視線判的一樣（2,000 個隨機角度）', mod => {
    const rect = { x0: 0, y0: 0, x1: 200, y1: 160, ground: (x, y) => ((x * 7 + y * 3) % 40) - 5 }; let n = 7, yes = 0; const r = () => (n = (n * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 2000; k++) { const e = [r() * 220 - 10, r() * 160, 5 + r() * 70], y = r() * 400 - 200, p = 185 + r() * 85, want = mod.TOP.every(([a, b]) => mod.seen(e, mod.ray(y, p, a, b, 0.46), 0, rect)); yes += want; assert.equal(mod.clearView(e, y, p, 0.46, rect), want, `${e} ${y} ${p}`); }
    assert.ok(yes > 100 && yes < 1900, `兩種都要量到：${yes}`);
  }],
  ['7b 半徑涵蓋近裁面：393×805、412×915、1280×720 都滿足 r ≥ 近裁面角距 + 0.1（近裁面 1，Renderer.js:321）', mod => {
    for (const [w, h] of [[393, 805], [412, 915], [1280, 720]]) {
      const tV = Math.tan(mod.DRONE.fov / 2 * Math.PI / 180), corner = Math.hypot(1, tV, tV * w / h);
      near(mod.cornerDist(w / h), corner, 1e-9, `${w}×${h} 角距`);
      assert.ok(mod.DRONE.r >= corner + 0.1, `${w}×${h}：r=${mod.DRONE.r} < ${corner} + 0.1`);
    }
  }],
  ['8 鳥瞰：Hmax、往正下看（俯仰 269）、任何偏航，飛行框四角都在視錐內；三種畫面；遠裁面 ≥ 1.3·Hmax', mod => {
    const frame = { x0: 20, y0: 30, x1: 320, y1: 410 }, gMax = 12;
    for (const [w, h] of [[393, 805], [412, 915], [1280, 720]]) {
      const aspect = w / h, top = mod.hmax(frame, gMax, aspect), eye = [(frame.x0 + frame.x1) / 2, (frame.y0 + frame.y1) / 2, top];
      for (let yaw = 0; yaw < 360; yaw += 15) {
        const f = mod.forward(yaw, 269), view = { eye, aim: eye.map((v, i) => v + f[i] * 10), fov: mod.DRONE.fov };
        for (const [x, y] of [[frame.x0, frame.y0], [frame.x1, frame.y0], [frame.x0, frame.y1], [frame.x1, frame.y1]]) for (const gz of [0, gMax]) {
          const at = project(view, [x, y, gz], aspect);
          assert.ok(Math.abs(at.sx) <= 1 && Math.abs(at.sy) <= 1, `${w}×${h} 偏航 ${yaw}：角 (${x}, ${y}) 在畫面外 ${at.sx.toFixed(3)}, ${at.sy.toFixed(3)}`);
        }
      }
      assert.ok(mod.farOf(top) >= 1.3 * top && mod.farOf(top) >= 1000, `遠裁面 ${mod.farOf(top)}`);
    }
  }],
  ['8 遠裁面：farClip 後的矩陣＝原廠 mat4.perspective 直接用新遠裁面算的', async mod => {
    const { default: glMatrix } = await import('../../ops/ro-stack/dashboard/vendor/rbl/Utils/gl-matrix.js');
    for (const far of [1000, 1720, 3000]) {
      const a = glMatrix.mat4.perspective(45, 0.488, 1, 1000, new Float32Array(16)), b = glMatrix.mat4.perspective(45, 0.488, 1, far, new Float32Array(16));
      mod.farClip(a, 1, far); for (let i = 0; i < 16; i++) near(a[i], b[i], 1e-5, `far ${far} [${i}]`);
    }
  }],
  ['8 遠裁面跟著高度上限：大框（Hmax 上千格）時 frame 給的 far＝1.3·Hmax', mod => {
    const frame = { x0: 0, y0: 0, x1: 1000, y1: 1000 }, w = worldOf(mod, [], { frame }), aspect = 393 / 805;
    const drone = mod.createDrone({ world: () => ({ ...w, hTop: undefined }), aspect: () => aspect });
    drone.start([40, 40, 5], 0, 230, 0);
    const top = mod.hmax(frame, 0, aspect);
    near(drone.frame(16).far, 1.3 * top, 1e-6, 'far'); assert.ok(1.3 * top > 1000);
  }],
  ['9 景深：空拍機輸出的景深模式只會是全清楚（mode 0、strength 0），鏡片 45', mod => {
    const w = worldOf(mod, []), drone = mod.createDrone({ world: () => w });
    drone.start([40, 40, 5], 0, 200, 0);
    for (let t = 16; t < 2000; t += 16) {
      drone.stick(Math.sin(t), Math.cos(t)); const out = drone.frame(t), o = drone.optics();
      assert.equal(o.dof.mode, 0); assert.equal(o.dof.strength, 0); assert.equal(out.view.fov, 45); assert.equal(o.fov, 45);
    }
  }],
  ['速度曲線：水平 clamp(8 + 0.08·離地, 8, 80)、垂直 clamp(6 + 0.05·離地, 6, 60)（PLAN §3.4）', mod => {
    for (const [agl, h, v] of [[0, 8, 6], [100, 16, 11], [900, 80, 51], [2000, 80, 60]]) { near(mod.speedH(agl), h, 1e-9, `水平 ${agl}`); near(mod.speedV(agl), v, 1e-9, `垂直 ${agl}`); }
  }],
  ['飛行框：可走格外接矩形外擴 6 格 ∩ 地圖內縮 2 格（PLAN §3.1）；Hmax 照式子', mod => {
    assert.deepEqual(mod.bounds([10, 20, 300, 380], 312, 392), { x0: 4, y0: 14, x1: 306, y1: 386 });
    assert.deepEqual(mod.bounds([1, 1, 310, 390], 312, 392), { x0: 2, y0: 2, x1: 309, y1: 389 });
    const frame = { x0: 0, y0: 0, x1: 300, y1: 400 }, tV = Math.tan(22.5 * Math.PI / 180);
    near(mod.hmax(frame, 10, 0.5), 10 + 1.1 * 250 / (tV * 0.5), 1e-6, 'Hmax 直式'); near(mod.hmax(frame, 10, 2), 10 + 1.1 * 250 / tV, 1e-6, 'Hmax 橫式');
  }],
  ['操作：拖曳一個畫面寬＝偏航 135°（R3 ×1.5；r3 電影檔，r1 是 180°；往右拖偏航減，同 Legacy Camera.js:384 的正負）；往上拖抬頭（使用者 12/23：上下拖＝抬頭／低頭，三種視角同方向；同 Legacy :361 的正負，原本是往下拖抬頭）；俯仰夾在 150～269（drone-easy R2 6：可抬頭 30° 看天空；r3 是 185、r1 是 170）', mod => {
    const w = worldOf(mod, []), drone = mod.createDrone({ world: () => w });
    drone.start([40, 40, 30], 10, 230, 0);
    drone.look(100, 100, 400); drone.look(500, 100, 400); drone.look(null);
    let t = 0; for (let i = 0; i < 600; i++) drone.frame(t += 16); // r3：偏航 ≤ 20°/s、俯仰 ≤ 12°/s，r1 的 200 幀（3.2 秒）轉不完
    near(drone.pose().yaw, 10 - 135, 0.5, '偏航');
    drone.look(0, 0, 400); drone.look(0, -4000, 400); for (let i = 0; i < 600; i++) drone.frame(t += 16);
    near(drone.pose().pitch, 150, 0.5, '俯仰下限');
    drone.look(0, 0, 400); drone.look(0, 8000, 400); drone.look(null); for (let i = 0; i < 800; i++) drone.frame(t += 16);
    near(drone.pose().pitch, 269, 0.5, '俯仰上限');
  }],
  ['操作：搖桿跟鏡頭朝向平移（偏航 0 往前＝+y、往右＝+x；偏航 90 往前＝−x）；放開會停', mod => {
    const w = worldOf(mod, []);
    for (const [yaw, mx, my, dx, dy] of [[0, 0, -1, 0, 1], [0, 1, 0, 1, 0], [90, 0, -1, -1, 0]]) {
      let p = pose({ x: 40, y: 40, h: 5, yaw });
      for (let i = 0; i < 120; i++) p = mod.step(p, { mx, my }, 0.016, w).pose; // r3：電影檔低空 2 格/秒、時間常數 0.7 s，r1 的 30 幀只走 0.3 格（四捨五入成 0）
      assert.ok(Math.sign(Math.round(p.x - 40)) === dx && Math.sign(Math.round(p.y - 40)) === dy, `偏航 ${yaw} 搖桿 (${mx}, ${my})：位移 ${(p.x - 40).toFixed(2)}, ${(p.y - 40).toFixed(2)}`);
      for (let i = 0; i < 500; i++) p = mod.step(p, {}, 0.016, w).pose; // r3：放桿滑停 1.0 s（r1 0.25 s）
      assert.ok(Math.hypot(p.vx, p.vy) < 0.01, '放開沒停');
    }
  }],

  // ---- r2（12/09 使用者：「不要晃動機身…正常空拍機都有穩定鏡頭的裝置」「畫面大半是天空／地圖外空白」「為什麼都只有正面朝北」；中控 ①②③）
  // 門檻出處（REPORT「穩定度門檻」）：畫面逐幀偏差 2 px（直式 768×1344、vFov 45：焦距 1622 px、1° ≈ 28.3 px）；角加速度上限 160°/s²（兩軸合 226 → 1.8 px）；空白 < 2%（中控 ②）；上升約 8 秒（中控 ①）；自動轉向 ≤ 20°/s（g211-drone-auto PLAN §4.1）。
  ['r2 雲台 roll＝0：任何偏航、俯仰，畫面右向量水平（z＝0）；畫面中心視線＝forward', mod => {
    for (let yaw = -720; yaw <= 720; yaw += 37) for (const pitch of [170, 180, 200, 235, 269]) {
      const c = mod.ray(yaw, pitch, 0, 0, 0.57), r = mod.ray(yaw, pitch, 1, 0, 0.57), f = mod.forward(yaw, pitch);
      near(r[2] - c[2], 0, 1e-12, `偏航 ${yaw} 俯仰 ${pitch} 右向量傾斜`);
      for (let i = 0; i < 3; i++) near(c[i], f[i], 1e-12, `中心視線 ${i}`);
    }
  }],
  ['r2 follow3（鏡頭位置追機身；drone-easy 一維 follow 隨轉向限速一起拿掉）：大 dt 不越過、第一幀速度＝a·dt、直線、不過衝、會到', mod => {
    for (const dt of [0.05, 0.1]) { // 大 dt（掉幀、切回分頁；dt 上限 0.1）：指數收尾一步就會越過，要停在目標
      let q = [0, 0, 0], w3 = [0, 0, 0]; for (let i = 0; i < 100; i++) { [q, w3] = mod.follow3(q, [3, 4, 0], w3, 0.1, Infinity, 400, dt); assert.ok(q[0] <= 3 + 1e-12 && q[1] <= 4 + 1e-12, `三維 dt ${dt}：越過到 ${q.join(",")}`); }
    }
    const [p, v] = mod.follow3([0, 0, 0], [30, 40, 0], [0, 0, 0], 1, Infinity, 20, 1 / 60);
    near(Math.hypot(...v), 20 / 60, 1e-9, '三維：第一幀速度＝a·dt'); near(p[1] / p[0], 4 / 3, 1e-9, '三維：直線（兩軸同比例）');
    let q = [0, 0, 0], w = [0, 0, 0];
    for (let i = 0; i < 1200; i++) { const prev3 = w; [q, w] = mod.follow3(q, [30, 40, 0], w, 1, Infinity, 20, 1 / 60); assert.ok(Math.hypot(w[0] - prev3[0], w[1] - prev3[1], w[2] - prev3[2]) <= 20 / 60 + 1e-9, '三維速度變化'); assert.ok(q[0] <= 30 + 1e-9 && q[1] <= 40 + 1e-9, '三維過衝'); }
    near(q[0], 30, 1e-6, '三維到了 x'); near(q[1], 40, 1e-6, '三維到了 y');
  }],
  ['r2 雲台平滑＋不露白：硬切搖桿、每 3 秒瞬間大拖曳、上升下降、撞牆、飛到四邊 → 位置逐幀偏差 ≤ 2 px、空白 < 2%（實際 0）、不穿牆（drone-easy R2 4：拖曳要立刻跟手，轉向逐幀偏差不再設上限）', mod => {
    for (const [yaw, sx, sy] of [[0, 1, -1], [90, -1, 1], [200, 1, 1], [300, -0.4, -1]]) {
      const { w, d, rect } = mapDrone(mod, { eye: [60, 60, 10], yaw });
      const rows = []; let t = 1000;
      for (let i = 0; i < 1800; i++) {
        const s = i / 60;
        d.stick(Math.floor(s) % 2 ? sx : -sx * 0.3, Math.floor(s / 2) % 2 ? sy : -sy * 0.5); d.lift(s < 5 ? 1 : s < 9 ? -1 : s > 20 ? 0.6 : 0);
        if (i % 180 === 0) { d.look(0, 0, 384); d.look(i % 360 ? 300 : -250, i % 540 ? 80 : -120, 384); d.look(null); }
        t += 16 + (i % 3); const out = d.frame(t), p = d.pose();
        rows.push({ t, yaw: p.yaw, pitch: p.pitch, eye: out.view.eye });
        const bl = mod.blankFrac(out.view.eye, p.yaw, p.pitch, 384 / 672, rect, 0, 12, 21);
        assert.ok(bl < 0.02, `偏航 ${yaw} 第 ${i} 幀：空白 ${bl}`);
        assert.ok(out.view.eye[2] >= mod.floorAt(w, out.view.eye[0], out.view.eye[1], out.view.eye[2]) - 1e-6, `第 ${i} 幀鏡頭進了建物／地面`);
      }
      const m = smooth(rows);
      assert.ok(m.px <= 2, `偏航 ${yaw}：位置逐幀偏差最大 ${m.px.toFixed(2)} px`);
    }
    const { rect } = mapDrone(mod, {}), eye = [80, 150, 60]; // drone-easy：城中低空平視看到的是天空罩（seen），不算空白；改用高空近北邊驗斷言抓得到
    assert.equal(mod.blankFrac([80, 100, 10], 0, 180, 384 / 672, rect, 0), 0, '城中低空平視：空白 0（天空罩）');
    assert.ok(mod.blankFrac(eye, 0, 180, 384 / 672, rect, 0) >= 0.4, '高空近邊平視時空白 ≥ 40%（斷言本身會抓到地圖外）');
    assert.equal(mod.blankFrac(eye, 0, mod.pitchFloor(eye, 0, 384 / 672, rect, 0), 384 / 672, rect, 0), 0, '俯仰下限上：空白 0');
    assert.ok(mod.blankFrac(eye, 0, mod.pitchFloor(eye, 0, 384 / 672, rect, 0) - 3, 384 / 672, rect, 0) > 0, '下限再抬 3°：開始露白（下限是最小的）');
    assert.equal(mod.blankFrac([2, 2, 10], 225, 269, 384 / 672, rect, 0) > 0, true, '地圖角落正下方：腳印出圖（飛行框必須內縮）');
    assert.ok(mod.blankFrac([80, 190, 10], 0, 230, 384 / 672, rect, 0) > 0, '北邊、朝北：看到北邊界外');
    const narrow = { x0: 0, y0: 25, x1: 160, y1: 32 }; // 朝南貼著南界、背後也窄：正下方時下緣兩角落在背後界外
    assert.equal(mod.pitchFloor([80, 30, 10], 180, 384 / 672, narrow, 0), mod.DRONE.pitchMax, '四角都要看（下面兩角出界就沒有合法俯仰）');
    assert.ok(mod.blankFrac([80, 30, 10], 180, 266, 384 / 672, narrow, 0) > 0, '只看上兩角會選到的 266：下緣露白');
  }],
  ['r2 上升（中控 ①）：離地 2 一直按上升，約 8 秒（6.5～9.5）到這一點上限的 90%；越高越快', mod => {
    const { d } = mapDrone(mod, { eye: [80, 100, 2] }); let t = 1000, prev = 2, v0 = null, vEnd = 0, t90 = null;
    d.lift(1);
    for (let i = 0; i < 900; i++) { t += 1000 / 60; d.frame(t); const h = d.pose().h, v = (h - prev) * 60; prev = h; if (i === 60) v0 = v; if (i < 360) vEnd = v; if (t90 === null && h >= 0.9 * MAP_TOP_AT(mod, 80, 100)) t90 = (i + 1) / 60; }
    assert.ok(t90 !== null && t90 >= 6.5 && t90 <= 9.5, `到 90% 用了 ${t90} 秒`);
    assert.ok(vEnd > 4 * v0, `越高越快：1 秒時 ${v0?.toFixed(1)}、6 秒時 ${vEnd.toFixed(1)} 格/秒`);
  }],
  ['r2 局部上限（中控 ②）：貼近地圖邊上不去，而不是升高後被往內推（不瞬移）；高度上限壓到正下方腳印放得進地圖', mod => {
    const { d, w } = mapDrone(mod, { eye: [8, 100, 4] }); let t = 1000, x0 = null;
    d.lift(1);
    for (let i = 0; i < 600; i++) { t += 1000 / 60; d.frame(t); const p = d.pose(); if (i === 30) x0 = p.x; if (i > 30) near(p.x, x0, 1e-6, `第 ${i} 幀 x 被推`); }
    near(d.pose().h, MAP_TOP_AT(mod, 8, 100), 0.6, '停在這一點的局部上限');
    const k = mod.footK(384 / 672), half = Math.min(w.map.W - 2, w.map.H - 2) / 2;
    assert.ok(MAP_TOP_AT(mod, w.map.W / 2, w.map.H / 2) <= (half - mod.DRONE.edgePad) / k + 1e-6, '全圖上限：正下方腳印放得進地圖');
  }],
  ['r2 貼邊自動轉回城內：朝外飛到邊後放手，偏航往城中心轉（≤ 8°/s，GUIDE §9.1），25 秒內夾角 ≤ 60°；在城中間不轉', mod => {
    const { d } = mapDrone(mod, { eye: [140, 100, 20], yaw: -90 }); let t = 1000, prevYaw = -90; // 偏航 −90＝朝東（+x）
    d.stick(0, -1);
    for (let i = 0; i < 1500; i++) { if (i === 300) d.stick(0, 0); t += 1000 / 60; d.frame(t); const y = d.pose().yaw; assert.ok(Math.abs(y - prevYaw) * 60 <= mod.DRONE.autoTurn + 1e-6, `轉速 ${Math.abs(y - prevYaw) * 60}`); prevYaw = y; }
    const p = d.pose(), cx = 80, cy = 100, inward = Math.atan2(-(cx - p.x), cy - p.y) * 180 / Math.PI, off = Math.abs(((p.yaw - inward + 540) % 360) - 180);
    assert.ok(off <= 60, `25 秒後還差 ${off.toFixed(1)}°`);
    assert.ok(d.diagnostics().autoTurn > 0, '有自動轉');
    const mid = mapDrone(mod, { eye: [80, 100, 20], yaw: 33 }); t = 1000;
    for (let i = 0; i < 120; i++) mid.d.frame(t += 16);
    near(mid.d.pose().yaw, 33, 1e-9, '城中間：不自動轉'); assert.equal(mid.d.diagnostics().autoTurn, 0);
  }],
  ['r2 360° 自由轉向：連續往右拖 8 個畫面寬（電影檔 R3 一個畫面寬 135°），偏航跟到 −1080（8×135°；不夾、不回捲）；轉到 135° 後搖桿往前＝朝 135° 那個方向飛', mod => {
    const { d } = mapDrone(mod, { eye: [80, 100, 30], yaw: 0, pitch: 230 }); let t = 1000;
    d.look(0, 300, 400); for (let k = 1; k <= 320; k++) { d.look(k * 10, 300, 400); d.frame(t += 1000 / 60); }
    d.look(null); for (let i = 0; i < 2400; i++) d.frame(t += 1000 / 60); // 偏航 ≤ 30°/s：1080° 要 36 秒以上
    near(d.pose().yaw, -1080, 0.01, '三圈');
    const e = mapDrone(mod, { eye: [80, 100, 30], yaw: 135, pitch: 230 }); t = 1000;
    const a = e.d.pose(); e.d.stick(0, -1); for (let i = 0; i < 240; i++) e.d.frame(t += 1000 / 60);
    const b = e.d.pose(), f = mod.forward(135, 180), dx = b.x - a.x, dy = b.y - a.y;
    near((dx * f[0] + dy * f[1]) / Math.hypot(dx, dy), 1, 1e-6, '往前＝朝偏航方向');
  }],
  ['drone-easy 高度自動（R2 2，DJI APAS 越過）：離地 5 朝 15 高的長牆全推，提前爬升越過、不撞停（每 0.5 秒都有前進）、鏡頭速度逐幀變化 ≤ a·dt、不進牆，越過後降回離地 5；中途放手就懸停（不自己升降）；從建物裡進場鏡頭也過碰撞；放手停住後鏡頭貼上機身；繞建物轉角時鏡頭切彎也不進建物', mod => {
    const { d, w } = mapDrone(mod, { eye: [30, 60, 5], yaw: 0, pitch: 210, walls: true }); let t = 1000, prevV = 0, prevY = null, maxDv = 0, cap = 0, y05 = 60, peak = 0, hover = null;
    d.stick(0, -1);
    for (let i = 0; i < 900; i++) {
      if (hover === null && d.pose().body.y > 74) { d.stick(0, 0); for (let k = 0; k < 30; k++) d.frame(t += 1000 / 60); hover = d.pose().body.h; for (let k = 0; k < 90; k++) d.frame(t += 1000 / 60); near(d.pose().body.h, hover, 0.05, '牆頂附近放手：0.5 秒煞停後懸停（高度不自己變）'); d.stick(0, -1); prevY = null; prevV = 0; }
      t += 1000 / 60; const e = d.frame(t).view.eye, p = d.pose();
      if (prevY !== null) { const v = (p.y - prevY) * 60; maxDv = Math.max(maxDv, Math.abs(v - prevV)); prevV = v; }
      prevY = p.y; cap = Math.max(cap, mod.speedCine(Math.max(0, p.h), p.pitch) / mod.DRONE.camRamp / 60); peak = Math.max(peak, p.body.h);
      assert.ok(e[2] >= mod.floorAt(w, e[0], e[1], e[2]) - 1e-6, `第 ${i} 幀鏡頭進牆 ${e.map(v => v.toFixed(2))}`);
      if (i % 30 === 29 && p.body.y < 75) { assert.ok(p.body.y > y05 + 0.05, `第 ${i} 幀：0.5 秒沒前進（撞停），y ${p.body.y.toFixed(2)}`); y05 = p.body.y; }
    }
    assert.ok(maxDv <= cap * 1.0001, `鏡頭速度逐幀變化 ${maxDv} > ${cap}`);
    assert.ok(peak >= 15 + mod.DRONE.r, `有越過牆頂（最高 ${peak.toFixed(2)}）`); assert.ok(d.pose().body.y > 80, `越過牆（y ${d.pose().body.y.toFixed(1)}）`);
    near(d.pose().body.h, 5, 0.3, '越過後降回原離地高度');
    d.stick(0, 0); for (let i = 0; i < 120; i++) d.frame(t += 1000 / 60);
    const p = d.pose(); near(p.y, p.body.y, 1e-3, '停下後鏡頭＝機身');
    // 快速接近高牆（離地 20 約 7 格/秒、牆高 60）：2 秒預看內爬不上去，要把搖桿等比放慢——水平仍一直前進（每 0.5 秒 ≥ 0.5 格，實測最少 1.59；不放慢會頂到牆、水平 0）、最後越過
    const tall = mapDrone(mod, { eye: [80, 40, 20], yaw: 0, pitch: 210, walls: true, wallTop: 60 }); let a = tall.d.pose().body; t = 1000; tall.d.stick(0, -1);
    for (let i = 1; i <= 1800 && tall.d.pose().body.y < 74; i++) {
      t += 1000 / 60; tall.d.frame(t); const b = tall.d.pose().body;
      if (i % 30 === 0) { const go = Math.hypot(b.x - a.x, b.y - a.y); assert.ok(go >= 0.5, `高牆第 ${i} 幀：0.5 秒水平只走 ${go.toFixed(3)}（撞停）`); a = b; }
    }
    assert.ok(tall.d.pose().body.y >= 74, `高牆：30 秒內越過（y ${tall.d.pose().body.y.toFixed(1)}、h ${tall.d.pose().body.h.toFixed(1)}）`);
    const inside = mapDrone(mod, { eye: [50, 50, 5], house: true }), e0 = inside.d.frame(1016).view.eye; // 從 Legacy 鏡頭進場時眼睛在建物裡（高 15）：第一幀機身脫困，鏡頭也要一起過碰撞
    assert.ok(e0[2] >= mod.floorAt(inside.w, e0[0], e0[1], e0[2]) - 1e-6, `進場第一幀鏡頭在建物裡 ${e0.map(v => v.toFixed(2))}`);
    // 轉角：機身沿建物南面往東，過了東南角立刻往北；鏡頭落後 0.5 秒、會切對角線，碰撞要擋住它
    const c = mapDrone(mod, { eye: [30, 37.5, 5], yaw: 0, pitch: 210, house: true }); t = 1000; let cut = 0; // 離南牆只 1 格（擴 r 後的邊在 38.5）
    for (let i = 0; i < 2700; i++) {
      const b = c.d.pose().body; c.d.stick(b.x < 63 ? 1 : 0, b.x < 63 ? 0 : -1); t += 1000 / 60; const out = c.d.frame(t), e = out.view.eye;
      assert.ok(e[2] >= mod.floorAt(c.w, e[0], e[1], e[2]) - 1e-6, `轉角第 ${i} 幀鏡頭進了建物 ${e.map(v => v.toFixed(2))}`);
      const body = c.d.pose().body; if (Math.hypot(e[0] - body.x, e[1] - body.y) > 0.25) cut++; // drone-easy camTime 0.2 s：落後約 0.4 格（原 0.5 門檻）；r3：電影檔低空 2 格/秒，穩態落後約 1 格（r1 速度 8 格/秒時落後 4 格）
    }
    assert.ok(c.d.pose().body.y > 60, '機身有繞過轉角'); assert.ok(cut > 30, '鏡頭有落後機身（不然沒驗到切彎）');
  }],
  ['r2 不露白的硬夾與目標夾：進場時是平視（下限以上），第一幀就壓到下限；抬頭到底再往回拖 10°，0.3 秒內就往下（沒有死區）；貼邊但朝城內 30° 不自動轉', mod => {
    const { d, rect } = mapDrone(mod, { eye: [80, 100, 10], yaw: 0, pitch: 180 }); let t = 1000;
    d.frame(t += 16); const p0 = d.pose();
    assert.ok(p0.pitch >= mod.pitchFloor([p0.x, p0.y, p0.h], p0.yaw, 384 / 672, rect, 0) - 1e-9, `第一幀俯仰 ${p0.pitch} 在下限上方（露白）`);
    const hi = mapDrone(mod, { eye: [80, 150, 60], yaw: 0, pitch: 180 }); hi.d.frame(1016); const p1 = hi.d.pose(); // drone-easy：城中低空平視不再露白，改在高空近北邊驗
    assert.ok(p1.pitch >= mod.pitchFloor([p1.x, p1.y, p1.h], p1.yaw, 384 / 672, rect, 0) - 1e-9, `高空近邊第一幀俯仰 ${p1.pitch} 在下限上方（露白）`);
    for (let i = 0; i < 120; i++) d.frame(t += 1000 / 60);
    d.look(0, 0, 384); d.look(0, -3000, 384); for (let i = 0; i < 60; i++) d.frame(t += 1000 / 60); // 往上拖＝抬頭，拖到底
    const before = d.pose().pitch; d.look(0, (10 / 180) * 384 - 3000, 384); for (let i = 0; i < 18; i++) d.frame(t += 1000 / 60); d.look(null);
    assert.ok(d.pose().pitch > before + 1, `往回拖 10°，0.3 秒後俯仰 ${d.pose().pitch} 還在 ${before}（死區）`);
    const e = mapDrone(mod, { eye: [150, 100, 20], yaw: 90 + 30 }); t = 1000; // 東邊、朝城內（偏航 90＝朝西）偏 30°
    for (let i = 0; i < 120; i++) e.d.frame(t += 1000 / 60);
    near(e.d.pose().yaw, 120, 1e-9, '朝城內 30°：不自動轉'); assert.equal(e.d.diagnostics().autoTurn, 0);
  }],
  ['r2 俯仰預判：高空貼著地圖角、快速拖曳轉 180° 朝向角落，不露白下限一路漲，俯仰提前壓低：空白 < 2%（drone-easy：拖曳立刻跟手，轉向逐幀偏差不再設上限）', mod => {
    for (const [eye, yaw] of [[[25, 25, 30], 45 + 180], [[135, 175, 25], 45], [[30, 170, 20], 135]]) {
      const { d, rect } = mapDrone(mod, { eye, yaw, pitch: 225 }); let t = 1000; const rows = [];
      for (let i = 0; i < 30; i++) d.frame(t += 1000 / 60);
      d.look(0, 0, 384); d.look(-384, 0, 384); d.look(null); // 一個畫面寬＝180°（往左拖偏航加）
      for (let i = 0; i < 300; i++) {
        t += 1000 / 60; const out = d.frame(t), p = d.pose(); rows.push({ t, yaw: p.yaw, pitch: p.pitch, eye: out.view.eye });
        const bl = mod.blankFrac(out.view.eye, p.yaw, p.pitch, 384 / 672, rect, 0, 12, 21); assert.ok(bl < 0.02, `${eye.join(",")} 第 ${i} 幀空白 ${bl}`);
      }
    }
  }],
  // ---- r3（12/09 22:45 中控：常數照 g211-drone-cine GUIDE §3、§9.1 電影檔）
  ['r3 電影檔速度：0.18 × 斜距（斜距＝離地 ÷ sin 俯角；drone-easy 俯角最少算 20°，原 5°：抬頭不暴衝），夾 3～24 格/s（R3 ×1.5）；step 全推的穩態速度就是它', mod => {
    for (const [agl, pitch, v] of [[10, 225, 3], [60, 220, 0.18 * 60 / Math.sin(40 * Math.PI / 180)], [30, 250, 0.18 * 30 / Math.sin(70 * Math.PI / 180)], [200, 269, 24], [30, 180, 0.18 * 30 / Math.sin(20 * Math.PI / 180)], [30, 150, 0.18 * 30 / Math.sin(20 * Math.PI / 180)], [0, 230, 3]]) near(mod.speedCine(agl, pitch), v, 1e-9, `離地 ${agl} 俯仰 ${pitch}`);
    const w = worldOf(mod, []); let p = pose({ x: 10, y: 10, h: 60, pitch: 220 });
    for (let i = 0; i < 600; i++) p = mod.step(p, { my: -1 }, 1 / 60, w).pose;
    near(Math.hypot(p.vx, p.vy), mod.speedCine(60, 220), 0.05, '全推穩態速度');
  }],
  ['r3 搖桿曲線（DJI EXP 0.35）：推一半＝0.5·0.65＋0.125·0.35＝0.369 倍速度；推到底 1 倍；推桿到速時間常數 tau、放桿 brakeTau（drone-easy 0.4／0.08 s；r3 是 0.7／1.0）', mod => {
    near(mod.expo(0.5), 0.36875, 1e-12, '0.5'); near(mod.expo(1), 1, 1e-12, '1'); near(mod.expo(-1), -1, 1e-12, '−1');
    const w = worldOf(mod, []); let p = pose({ x: 10, y: 10, h: 60, pitch: 220 }); const sh = mod.speedCine(60, 220);
    for (let i = 0; i < 600; i++) p = mod.step(p, { my: -0.5 }, 1 / 60, w).pose;
    near(Math.hypot(p.vx, p.vy), sh * 0.36875, 0.02, '推一半');
    for (let i = 0; i < 600; i++) p = mod.step(p, { my: -1 }, 1 / 60, w).pose;
    const v0 = Math.hypot(p.vx, p.vy); for (let i = 0; i < 42; i++) p = mod.step(p, {}, 1 / 60, w).pose;
    near(Math.hypot(p.vx, p.vy) / v0, Math.exp(-0.7 / mod.DRONE.brakeTau), 0.01, '放桿 0.7 秒後剩 e^(−0.7)');
  }],
  ['drone-easy 拖曳跟手（R2 4；r3 的偏航 30°/s、俯仰 18°/s、角加速度上限拿掉）：拖 5／15／30／60°，畫面 50% ≤ 80 ms、95% ≤ 200 ms、不過衝；猛拖 2000 px 0.3 秒內到 95%', mod => {
    const w = worldOf(mod, []);
    for (const deg of [5, 15, 30, 60, 2000 / 400 * mod.DRONE.yawPerWidth]) {
      const d = mod.createDrone({ world: () => w }); d.start([40, 40, 30], 0, 220, 0); let t = 0, t50 = null, t95 = null;
      d.frame(t); d.look(0, 0, 400); d.look(-(deg / mod.DRONE.yawPerWidth) * 400, 0, 400);
      for (let i = 1; i <= 60; i++) { d.frame(t += 1000 / 60); const y = d.pose().yaw; assert.ok(y <= deg + 1e-9, `${deg}°：過衝到 ${y}`); if (t50 === null && y >= deg / 2) t50 = t; if (t95 === null && y >= deg * 0.95) t95 = t; }
      assert.ok(t50 !== null && t50 <= 80 + 1e-9, `${deg}°：50% 用了 ${t50} ms`); assert.ok(t95 !== null && t95 <= (deg > 60 ? 300 : 200) + 1e-9, `${deg}°：95% 用了 ${t95} ms`);
    }
  }],
  ['r3 軟邊界西／南邊（step）：緩衝帶中間往外全速，位移＝速度 × 0.175', mod => {
    const b = mod.DRONE.buffer, w = worldOf(mod, []), dt = 0.001, v = 5;
    const x = w.box.x0 + b / 2, west = mod.step(pose({ x, y: 40, h: 3, yaw: 0, vx: -v }), { mx: -1 }, dt, w).pose;
    near((west.x - x) / dt, -v * 0.175, v * 0.175 * 0.02, '西邊');
    const y = w.box.y0 + b / 2, south = mod.step(pose({ x: 40, y, h: 3, yaw: 0, vy: -v }), { my: 1 }, dt, w).pose;
    near((south.y - y) / dt, -v * 0.175, v * 0.175 * 0.02, '南邊');
  }],
  ['r3 全圖上限（中控 ②）：城中心一直上升，停在「正下方腳印放得進地圖」的高度', mod => {
    const { d } = mapDrone(mod, { eye: [80, 100, 4] }); let t = 1000; d.lift(1);
    for (let i = 0; i < 1800; i++) d.frame(t += 1000 / 60);
    near(d.pose().h, MAP_TOP_AT(mod, 80, 100), 0.6, '中心上限');
  }],
  ['r3 平視低空繞建物轉角（drone-easy：俯角最少算 20°，離地 5 是 2.6 格/秒，原 10 格/秒；跑 40 秒）：鏡頭落後機身（> 0.25 格）切對角線，也不進建物', mod => {
    const P = mod.DRONE.per, MW = 120, MH = 120, top = mod.buildTop(new Float32Array(box([], 40, 60, 40, 60, 15)), MW, MH, new Float32Array(MW * MH)), topR = mod.dilate(top, MW * P, MH * P);
    const w = { ground: () => 0, pillar: (x, y) => mod.pillarAt(topR, MW, MH, x, y), topMax: mod.topMaxOf(top), box: mod.bounds([0, 0, MW - 1, MH - 1], MW, MH), gMax: 0 };
    const d = mod.createDrone({ world: () => w, aspect: () => 384 / 672 }); d.start([10, 38.4, 5], 0, 185, 1000); let t = 1000, cut = 0; // 貼著擴 r 後的南牆（38.5）；放桿滑停 1 s，轉角會繞大圈
    for (let i = 0; i < 2400; i++) {
      const b = d.pose().body; d.stick(b.x < 62 ? 1 : 0, b.x < 62 ? 0 : -1); t += 1000 / 60; const e = d.frame(t).view.eye;
      assert.ok(e[2] >= mod.floorAt(w, e[0], e[1], e[2]) - 1e-6, `第 ${i} 幀鏡頭進了建物 ${e.map(v => v.toFixed(2))}`);
      const body = d.pose().body; if (Math.hypot(e[0] - body.x, e[1] - body.y) > 0.25) cut++; // drone-easy camTime 0.2 s：穩態落後約 0.5 格（r3 1 s 時 > 3 格）
    }
    assert.ok(d.pose().body.y > 60, '機身有繞過轉角'); assert.ok(cut > 30, `鏡頭有落後機身 ${cut}`);
  }],
  ['r3 平滑輸入不製造 jerk（GUIDE §3）：鏡頭位置追機身（follow3）在緩入緩出的輸入下 jerk ≤ 12 格/s³（drone-easy：偏航一維 follow 已拿掉，視線改 aimTau 一階平滑）', mod => {
    let p = [0, 0, 0], w = [0, 0, 0], prevA = null, worst = 0;
    for (let i = 0; i < 12 * 60; i++) {
      const s = Math.min(i / 60, 10), d = 150 * (s / 10 - Math.sin(2 * Math.PI * s / 10) / (2 * Math.PI)); // 0→150 格，緩入緩出（峰值 30 格/秒：快速上升時鏡頭追機身的速度）
      const prev = w; [p, w] = mod.follow3(p, [d, d * 0.5, 0], w, mod.DRONE.camTime, Infinity, 16 / mod.DRONE.camRamp, 1 / 60);
      const a = Math.hypot(...w.map((c, k) => (c - prev[k]) * 60)); if (prevA !== null && i > 1) worst = Math.max(worst, Math.abs(a - prevA) * 60); prevA = a;
    }
    assert.ok(worst <= 12, `鏡頭位置 jerk ${worst.toFixed(2)} 格/s³（輸入本身峰值 5.9；兩段 min 的交接折角會到 300 以上）`);
  }],
  ['r3 貼邊升到局部上限後，正下方（俯仰 269）轉一圈：任何偏航畫面都不露白（腳印係數要含水平視角）', mod => {
    for (const eye of [[8, 100, 4], [80, 6, 4], [8, 8, 4], [150, 190, 4], [50, 100, 4], [40, 40, 4]]) { // 後兩個離邊遠、上限高：腳印係數差 15% 會出圖
      const { d, rect } = mapDrone(mod, { eye, pitch: 269 }); let t = 1000; d.lift(1);
      for (let i = 0; i < 900; i++) d.frame(t += 1000 / 60);
      const p = d.pose();
      for (let yaw = 0; yaw < 360; yaw += 15) assert.equal(mod.blankFrac([p.x, p.y, p.h], yaw, 269, 384 / 672, rect, 0), 0, `${eye.join(",")} 升到 ${p.h.toFixed(1)}、偏航 ${yaw}：露白`);
    }
  }],
  ['drone-easy 視線一階平滑（aimTau 0.04 s）：拖 30° 立刻放開，之後每幀偏航＝目標 −（目標 − 上一幀）·e^(−dt/aimTau)', mod => {
    const w = worldOf(mod, []), d = mod.createDrone({ world: () => w }); d.start([40, 40, 30], 0, 220, 0);
    d.look(0, 0, 400); d.look(-(30 / mod.DRONE.yawPerWidth) * 400, 0, 400); d.look(null);
    let t = 0, x = 0;
    for (let i = 0; i < 60; i++) { d.frame(t += 16); if (i) x = 30 - (30 - x) * Math.exp(-0.016 / mod.DRONE.aimTau); near(d.pose().yaw, x, 1e-9, `第 ${i} 幀`); }
  }],
  ['drone-easy 放手就停（R2 3）：全推 3 秒後放開，0.5 秒內速度 < 5%；不急煞（第一幀速度還有 ≥ 70%）、放手後視線不漂（偏航、俯仰不變）', mod => {
    const w = worldOf(mod, []), d = mod.createDrone({ world: () => w }); d.start([40, 20, 15], 0, 200, 0); let t = 0;
    const speed = () => { const a = d.pose(); d.frame(t += 1000 / 60); const b = d.pose(); return Math.hypot(b.x - a.x, b.y - a.y) * 60; };
    d.frame(t); d.stick(0, -1); let v0 = 0; for (let i = 0; i < 180; i++) v0 = speed();
    d.stick(0, 0); const aim = [d.pose().yaw, d.pose().pitch], v1 = speed(); assert.ok(v1 >= 0.7 * v0, `放手第一幀剩 ${(v1 / v0).toFixed(2)}（急煞）`);
    let stop = null; for (let i = 2; i <= 60; i++) if (stop === null && speed() < 0.05 * v0) stop = i * 1000 / 60;
    assert.ok(stop !== null && stop <= 500, `停住用了 ${stop} ms`); near(d.pose().yaw, aim[0], 1e-9, '偏航漂'); near(d.pose().pitch, aim[1], 1e-9, '俯仰漂');
  }],
  ['drone-easy 按升降＝玩家定高度（R2 2「升降鈕保留、按了就是玩家要的高度」）：離地 5 按上升 1 秒放開，之後推桿在平地上飛 5 秒，離地高度維持放開那一刻（±0.3）', mod => {
    const { d } = mapDrone(mod, { eye: [80, 60, 5], yaw: 0, pitch: 210 }); let t = 1000;
    d.lift(1); for (let i = 0; i < 60; i++) d.frame(t += 1000 / 60); d.lift(0); d.frame(t += 1000 / 60);
    const h0 = d.pose().body.h; assert.ok(h0 > 6, `有升上去（${h0.toFixed(2)}）`);
    d.stick(0, -1); for (let i = 0; i < 300; i++) d.frame(t += 1000 / 60);
    near(d.pose().body.h, h0, 0.3, '推桿飛行時維持玩家定的高度');
  }],
  ['drone-easy 回正（體感的回正鍵）：level() 讓俯仰回 home（平視下 20°）、偏航不動；關著時不動', mod => {
    const w = worldOf(mod, []), d = mod.createDrone({ world: () => w }); d.level(); d.start([40, 40, 15], 33, 160, 0); let t = 0;
    d.level(); for (let i = 0; i < 60; i++) d.frame(t += 1000 / 60);
    near(d.pose().pitch, mod.DRONE.home, 0.01, '俯仰'); near(d.pose().yaw, 33, 1e-9, '偏航');
  }],
  ['drone-easy 天空（R2 6）：城中低空能抬頭 ≥ 25°（下限 ≤ 155）而且不露白；高過 −haze° 的視線改看同方位 −haze° 那條（天空罩上半是天、下半是霧色）', mod => {
    const { rect } = mapDrone(mod, {}), eye = [80, 100, 6];
    for (const yaw of [0, 90, 180, 270]) assert.ok(mod.pitchFloor(eye, yaw, 384 / 672, rect, 0) <= 155, `偏航 ${yaw}：下限 ${mod.pitchFloor(eye, yaw, 384 / 672, rect, 0)}`);
    assert.equal(mod.blankFrac(eye, 0, 150, 384 / 672, rect, 0), 0, '抬頭 30°：空白 0');
    const h = mod.DRONE.haze * Math.PI / 180, up = [0, Math.cos(0.5), Math.sin(0.5)], cut = [0, Math.cos(h), -Math.sin(h)];
    assert.equal(mod.seen(eye, up, 0, rect), mod.seen(eye, cut, 0, rect), '往上看＝看 −haze° 那條');
    assert.ok(mod.blankFrac([80, 196, 60], 0, 180, 384 / 672, rect, 0) > 0, '高空貼北邊朝北平視：露白（斷言抓得到）');
    assert.equal(mod.seen(eye, [0, 0, 1], 0, rect), false, '正上方（沒有方位）不能當成地面算');
    const fog = [80, 17.5, 6], at = deg => [0, -Math.cos(deg * Math.PI / 180), -Math.sin(deg * Math.PI / 180)]; // 離南邊 17 格、離地 6：朝南水平下 15° 的視線落到圖外（22.4 格）、下 25° 的落在圖內（12.9 格）
    assert.equal(mod.seen(fog, at(10), 0, rect), mod.seen(fog, at(mod.DRONE.haze), 0, rect), '霧帶 haze 度以內看同方位 −haze°');
    assert.ok(mod.pitchFloor(fog, 180, 384 / 672, rect, 0) > 155, `近南邊朝南：下限 ${mod.pitchFloor(fog, 180, 384 / 672, rect, 0)} 要壓（霧帶寬 ≤ haze，haze 25 時這裡就放行）`);
  }],
];
// r2 的地圖世界：160×200 格、平地；walls 時 y 70～72 一道東西向的長牆（高 wallTop，預設 15）。地圖 rect 給了＝畫面不露白、飛行框依高度內縮。
function mapDrone(mod, { eye = [80, 100, 10], yaw = 0, pitch = 220, walls = false, wallTop = 15, house = false } = {}) {
  const MW = 160, MH = 200, P = mod.DRONE.per, models = walls ? box([], 0, 159, 70, 72, wallTop) : house ? box([], 40, 60, 40, 60, 15) : [];
  const top = mod.buildTop(new Float32Array(models), MW, MH, new Float32Array(MW * MH)), topR = mod.dilate(top, MW * P, MH * P);
  const w = { ground: () => 0, pillar: (x, y) => mod.pillarAt(topR, MW, MH, x, y), topMax: mod.topMaxOf(top), box: mod.bounds([0, 0, MW - 1, MH - 1], MW, MH), gMax: 0, gMin: 0, map: { W: MW, H: MH } };
  const d = mod.createDrone({ world: () => w, aspect: () => 384 / 672 });
  d.start(eye, yaw, pitch, 1000);
  const I = mod.DRONE.blankInset;
  return { d, w, rect: { x0: I, y0: I, x1: MW - 1 - I, y1: MH - 1 - I } };
}
// 這一點的局部上限（同控制器的式子，獨立寫一次）：min(全圖上限, (到地圖邊的距離 − edgePad) ÷ footK)。
function MAP_TOP_AT(mod, x, y) {
  const I = mod.DRONE.blankInset, k = mod.footK(384 / 672), x1 = 159 - I, y1 = 199 - I, half = Math.min(x1 - I, y1 - I) / 2;
  const top = Math.min(mod.hmax(mod.bounds([0, 0, 159, 199], 160, 200), 0, 384 / 672), (half - mod.DRONE.edgePad - 1) / k);
  return Math.min(top, (Math.min(x - I, x1 - x, y - I, y1 - y) - mod.DRONE.edgePad) / k);
}
// 逐幀平滑度（換成 60 fps 一幀在直式 768×1344 畫面上的偏差 px）：角加速度 α（°/s²，用實際 dt）→ α·(1/60)²×28.3；
// 位置加速度 a（格/s²）→ a·(1/60)²÷max(2, 高)×1622。2 px 以內看不出頓挫（REPORT「穩定度門檻」）。
export function smooth(rows) {
  let turn = 0, px = 0;
  for (let i = 2; i < rows.length; i++) {
    const [a, b, c] = [rows[i - 2], rows[i - 1], rows[i]], d1 = (b.t - a.t) / 1000, d2 = (c.t - b.t) / 1000, dm = (d1 + d2) / 2;
    turn = Math.max(turn, (Math.hypot((c.yaw - b.yaw) / d2 - (b.yaw - a.yaw) / d1, (c.pitch - b.pitch) / d2 - (b.pitch - a.pitch) / d1) / dm / 3600) * 28.3);
    const acc = Math.hypot(...[0, 1, 2].map(k => (c.eye[k] - b.eye[k]) / d2 - (b.eye[k] - a.eye[k]) / d1)) / dm;
    px = Math.max(px, (acc / 3600 / Math.max(2, c.eye[2])) * 1622);
  }
  return { turn, px };
}

