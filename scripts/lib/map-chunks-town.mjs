// G8L-211 FPS-8 測試用的合成小地圖（test-g211-map-chunks.mjs、test-g211-map-chunks-browser.mjs 共用，頁面裡也載這一份）：形狀和 Worker 送出的地圖資料一樣，
// 內容挑會出錯的：同一張貼圖的房子散在整張圖、順序打亂；半透明的面疊在一起（先後會影響顏色）；一片橫跨整張圖的大面；離地 40 格的樹（會擺）；後面的面用到前面的點。
export const rng = seed => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32; };
export const W = 128, H = 112, WAVE = 0.6, LEVEL = 1.5; // 格數、浪高、水面（y 往下為正）
export const hill = (x, z) => 5 * Math.sin(x / 19) * Math.cos(z / 23) - 1;
// 貼圖 [檔名, 寬, 高]：三種大小，疊起來是三疊；最後兩張是半透明的（透明度是 k／255，同 Loaders/Model.js:787）
export const SHEETS = [['tree.bmp', 64, 64], ['house.bmp', 64, 64], ['floor.bmp', 32, 32], ['lamp.bmp', 128, 64], ['wall.bmp', 64, 64], ['rock.bmp', 32, 32], ['sign.bmp', 64, 64], ['glass.tga', 64, 64], ['net.tga', 32, 32]];

export function altitude() {
  const cells = new Float32Array(W * H * 5);
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) cells.set([hill(x, z), hill(x + 1, z), hill(x, z + 1), hill(x + 1, z + 1), 0], (x + z * W) * 5);
  return { cells, width: W, height: H };
}
// 地面：一片 2×2 格，照原廠的角順序（Loaders/Ground.js compile；用的人再過一次 clientCut，和 Worker 一樣）；三成多一面往前的牆
export function ground(seed = 3) {
  const rnd = rng(seed), mesh = [], at = (x, z) => hill(x, z);
  for (let j = 0; j < H / 2; j++) for (let i = 0; i < W / 2; i++) {
    const x = i * 2, z = j * 2, c = (px, pz, y, u, v) => [px, y, pz, 0, -1, 0, u, v, u, v, (i + 0.5 + u) / (W / 2), (j + 0.5 + v) / (H / 2)], a = c(x, z, at(x, z), 0, 0), b = c(x + 2, z, at(x + 2, z), 1, 0), d = c(x + 2, z + 2, at(x + 2, z + 2), 1, 1), e = c(x, z + 2, at(x, z + 2), 0, 1);
    mesh.push(...a, ...b, ...d, ...d, ...e, ...a);
    if (rnd() < 0.3) { const low = c(x, z + 2, at(x, z + 2) + 2, 0, 1), far = c(x + 2, z + 2, at(x + 2, z + 2) + 2, 1, 1); mesh.push(...low, ...d, ...far, ...low, ...d, ...e); }
  }
  return new Float32Array(mesh);
}
export function water() {
  const mesh = []; for (let z = 0; z < H; z += 2) for (let x = 0; x < W; x += 2) if (hill(x + 1, z + 1) > LEVEL) { const c = (px, pz) => [px, LEVEL, pz, (px % 10) / 10, (pz % 10) / 10], a = c(x, z), d = c(x + 2, z + 2); mesh.push(...a, ...c(x + 2, z), ...d, ...d, ...c(x, z + 2), ...a); }
  return new Float32Array(mesh);
}
export function models(seed = 11) {
  const rnd = rng(seed), quad = (p, n, a, u0 = 0, u1 = 1) => { const v = (i, u, w) => [...p[i], ...n, u, w, a], [s, t] = [v(0, u0, 0), v(2, u1, 1)]; return [...s, ...v(1, u1, 0), ...t, ...t, ...v(3, u0, 1), ...s]; };
  const box = (x, z, w, h, a) => { const y = hill(x, z), q = (p, n) => quad(p, n, a); return [...q([[x, y, z], [x + w, y, z], [x + w, y - h, z], [x, y - h, z]], [0, 0, -1]), ...q([[x + w, y, z], [x + w, y, z + w], [x + w, y - h, z + w], [x + w, y - h, z]], [1, 0, 0]), ...q([[x, y - h, z], [x + w, y - h, z], [x + w, y - h, z + w], [x, y - h, z + w]], [0, -1, 0]), ...q([[x, y, z + w], [x, y, z], [x, y - h, z], [x, y - h, z + w]], [-1, 0, 0])]; };
  const spot = m => [m + rnd() * (W - 2 * m), m + rnd() * (H - 2 * m)], many = (n, f) => Array.from({ length: n }, f).flat();
  const tree = () => { const [x, z] = spot(6), h = 8 + rnd() * 32, y = hill(x, z); return [...quad([[x - 3, y, z], [x + 3, y, z], [x + 3, y - h, z], [x - 3, y - h, z]], [0, 0, -1], 1), ...quad([[x, y, z - 3], [x, y, z + 3], [x, y - h, z + 3], [x, y - h, z - 3]], [1, 0, 0], 1)]; };
  const pane = a => () => { const [x, z] = [40 + rnd() * 30, 40 + rnd() * 30], y = hill(x, z) - rnd() * 6; return quad([[x, y, z], [x + 8, y, z + 1], [x + 8, y - 6, z + 1], [x, y - 6, z]], [0, 0, -1], a); };
  const parts = [many(60, tree), many(50, () => box(...spot(5), 1 + rnd() * 5, 2 + rnd() * 12, 1)), [...quad([[0, -9, 0], [W, -9, 0], [W, -9, H], [0, -9, H]], [0, -1, 0], 1, 0, 0.98), ...many(20, () => box(...spot(5), 1, 1, 1))], many(12, () => box(...spot(5), 1, 6, 1)),
    many(40, () => box(...spot(5), 3, 2, 1)), many(25, () => box(...spot(5), 1.5, 1, 1)), many(6, () => box(10 + rnd() * 6, 10 + rnd() * 6, 1, 3, 1)), many(40, pane(128 / 255)), many(30, pane(200 / 255))];
  parts[0].push(...parts[0].slice(0, 54)); // 最後一棵用到最前面的點：底數不是第一個編號
  const buffer = new Float32Array(parts.flat()), infos = []; let at = 0;
  for (const [i, p] of parts.entries()) { infos.push({ filename: `data\\texture\\${SHEETS[i][0]}`, vertOffset: at / 9, vertCount: p.length / 9 }); at += p.length; }
  return { buffer, infos };
}
// 鏡頭：同 Renderer/Camera.js:536-546 的組法（角度 180 平視、大於 180 往下看）；place：畫面中心移到哪（小窗與漫畫分格）
export function camera(M, { at, pitch = 220, yaw = 0, dist = 30, fov = 40, aspect = 0.5, place = [0.5, 0.5] }) {
  const view = M.mat4.create(), proj = M.mat4.create(), D = Math.PI / 180;
  M.mat4.identity(view); M.mat4.translate(view, view, [0, 0, -dist]); M.mat4.rotateX(view, view, pitch * D); M.mat4.rotateY(view, view, yaw * D); M.mat4.translate(view, view, at.map(v => -v));
  M.mat4.perspective(fov, aspect, 1, 1000, proj); proj[8] -= 2 * place[0] - 1; proj[9] -= 1 - 2 * place[1];
  return { view, proj, focus: at };
}
// 會動的模型（形狀同 MapLoader.sendAnimatedModels）：不動的底座 → 一直轉的葉片（離軸心 3 格）→ 掛在葉片上會移、會縮放的小牌；另有一座只有一個轉角關鍵格、一座平放轉 40 度。每種幾個實例，有轉有縮放
export function animated(M, seed = 5) {
  const rnd = rng(seed), I = [1, 0, 0, 0, 1, 0, 0, 0, 1], q = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
  const plate = (x0, y0, x1, y1, z) => ({ vertices: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], tvertices: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1], faces: [[0, 1, 2], [0, 2, 3]].map(f => ({ vertidx: f, tvertidx: f, texid: 0, smoothGroup: 0 })) });
  const node = (name, parentname, more) => ({ name, parentname, is_only: false, textures: [0], pos: [0, 0, 0], rotangle: 0, rotaxis: [0, 0, 1], scale: [1, 1, 1], offset: [0, 0, 0], mat3: I, rotKeyframes: [], posKeyframes: [], scaleKeyFrames: [], ...plate(-1, -6, 1, 0, 0), ...more });
  const mill = [node('base', '', { textures: [1] }), node('wing', 'base', { pos: [0, -6, 0.5], offset: [0.5, 0, 0], ...plate(-0.4, 0, 0.4, 3, 0), rotKeyframes: [0, 1, 2, 3, 4].map(k => ({ frame: k * 500, q: q([0, 0, 1], k * Math.PI / 2) })) }),
    node('flag', 'wing', { textures: [1], pos: [0, 3, 0], ...plate(0, 0, 1, 1, 0), posKeyframes: [{ frame: 0, px: 0, py: 2, pz: 0 }, { frame: 1000, px: 2, py: 3, pz: 1 }, { frame: 2000, px: 0, py: 2, pz: 0 }], scaleKeyFrames: [{ Frame: 0, Scale: [1, 1, 1] }, { Frame: 1200, Scale: [2.5, 1, 1] }] })];
  const sign = [node('one', '', { rotKeyframes: [{ frame: 0, q: q([1, 0, 0], 0.7) }] }), node('two', 'one', { rotangle: 0.7, rotaxis: [0, 1, 0], pos: [2, 0, 0], ...plate(1, -2, 3, -1, 0) })];
  const place = n => Array.from({ length: n }, () => { const m = M.mat4.create(), x = 8 + rnd() * (W - 16), z = 8 + rnd() * (H - 16), s = 0.7 + rnd() * 1.6; M.mat4.identity(m); M.mat4.translate(m, m, [x, hill(x, z), z]); M.mat4.rotateY(m, m, rnd() * 6); M.mat4.scale(m, m, [s, s * (0.8 + rnd() * 0.6), s]); return Array.from(m); });
  const model = (filename, nodes, n) => ({ filename, animLen: 2400, frameRatePerSecond: 30, shadeType: 1, alpha: 1, textures: ['a.bmp', 'b.bmp'], instances: place(n), nodes, box: { center: [0.3, -3, 0], max: [1, 0, 0.5], min: [-1, -6, -0.5], offset: [0, 0, 0], range: [1, 3, 0.5] } });
  return [model('mill.rsm', mill, 14), model('sign.rsm', sign, 9)];
}
