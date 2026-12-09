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
    near(at(m, 62, 62) / 10, 8, 0.1, '斜著連的 5 根是一塊（8 連通），保留');
    near(at(m, 101, 101) / 10, 8, 0.1, '剛好 1 格²（4 根）保留（小於才清）');
    near(at(m, 120, 120) / 10, 1, 0.1, '矮的小東西（高出地面不到 2）不算細物');
    near(at(m, 72, 72) / 10, 9, 0.1, '同一根柱子取最高的三角形（不是先到的）');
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
    run(1500, 1); assert.equal(n, 1, '一直頂著邊：只 1 次');
    run(30, 0); assert.equal(n, 1, '停在邊上：不再出');
    run(600, -1); run(1500, 1); assert.equal(n, 2, '離開緩衝帶再回來：第 2 次');
    assert.equal(mod.step(pose({ x: w.box.x1 - 0.3, y: 40, h: 5 }), {}, 0.016, w).edge, true, '離邊 0.3 格（< 0.5）就算貼上');
    assert.equal(mod.step(pose({ x: 40, y: 40, h: w.hTop - 0.3 }), {}, 0.016, w).edge, true, '高度上限也算貼上');
    assert.equal(mod.step(pose({ x: 40, y: 40, h: 5 }), {}, 0.016, w).edge, false, '中間不算');
  }],
  ['撞牆清掉那一軸的速度：頂著牆 1 秒後往回推，0.1 秒內就離開牆（不先把存著的速度耗完）', mod => {
    const w = worldOf(mod, box([], 30, 30.5, 0, 79, 20));
    let p = pose({ x: 25, y: 40 });
    for (let i = 0; i < 60; i++) p = mod.step(p, { mx: 1 }, 0.016, w).pose;
    const x0 = p.x;
    for (let i = 0; i < 6; i++) p = mod.step(p, { mx: -1 }, 0.016, w).pose;
    assert.ok(x0 - p.x > 0.1, `往回推 0.1 秒只離開 ${(x0 - p.x).toFixed(3)} 格`);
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
  ['操作：拖曳一個畫面寬＝偏航 180°（往右拖偏航減，同 Legacy Camera.js:384 的正負）；往下拖抬頭；俯仰夾在 170～269', mod => {
    const w = worldOf(mod, []), drone = mod.createDrone({ world: () => w });
    drone.start([40, 40, 30], 10, 230, 0);
    drone.look(100, 100, 400); drone.look(500, 100, 400); drone.look(null);
    let t = 0; for (let i = 0; i < 200; i++) drone.frame(t += 16);
    near(drone.pose().yaw, 10 - 180, 0.5, '偏航');
    drone.look(0, 0, 400); drone.look(0, 4000, 400); for (let i = 0; i < 200; i++) drone.frame(t += 16);
    near(drone.pose().pitch, 170, 0.5, '俯仰下限');
    drone.look(0, 0, 400); drone.look(0, -8000, 400); drone.look(null); for (let i = 0; i < 200; i++) drone.frame(t += 16);
    near(drone.pose().pitch, 269, 0.5, '俯仰上限');
  }],
  ['操作：搖桿跟鏡頭朝向平移（偏航 0 往前＝+y、往右＝+x；偏航 90 往前＝−x）；放開會停', mod => {
    const w = worldOf(mod, []);
    for (const [yaw, mx, my, dx, dy] of [[0, 0, -1, 0, 1], [0, 1, 0, 1, 0], [90, 0, -1, -1, 0]]) {
      let p = pose({ x: 40, y: 40, h: 5, yaw });
      for (let i = 0; i < 30; i++) p = mod.step(p, { mx, my }, 0.016, w).pose;
      assert.ok(Math.sign(Math.round(p.x - 40)) === dx && Math.sign(Math.round(p.y - 40)) === dy, `偏航 ${yaw} 搖桿 (${mx}, ${my})：位移 ${(p.x - 40).toFixed(2)}, ${(p.y - 40).toFixed(2)}`);
      for (let i = 0; i < 200; i++) p = mod.step(p, {}, 0.016, w).pose;
      assert.ok(Math.hypot(p.vx, p.vy) < 0.01, '放開沒停');
    }
  }],
];
