// 整張地圖鋪滿時，一個畫面會看到幾棵樹（推估，不是實測）。400×400 格撒 439 棵，鏡頭放在 400 個地點、4 個方向，數碰得到視野的樹。
// 假設：一格＝這個場景的 1 米；樹冠當成球（中心高 5 米、半徑 5 米）；「聚成樹林」＝樹集中在三分之一的面積。用法：node tools/bigmap.mjs
const N = 439, W = 400, R = 5, H = 5; let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const even = Array.from({ length: N }, () => [rnd() * W, rnd() * W]), cells = Array.from({ length: 400 }, (_, i) => i).sort(() => rnd() - .5).slice(0, 133), clump = Array.from({ length: N }, () => { const c = cells[Math.floor(rnd() * cells.length)]; return [(c % 20 + rnd()) * 20, (Math.floor(c / 20) + rnd()) * 20]; });
const count = (trees, { back, down, fov, far, aspect = 629 / 1363 }) => {
  const a = down * Math.PI / 180, h = Math.tan(fov * Math.PI / 360), w = h * aspect, out = []; let near = 0, sum = 0;
  for (let k = 0; k < 400; k++) for (let q = 0; q < 4; q++) {
    const yaw = q * Math.PI / 2, px = 40 + rnd() * (W - 80), pz = 40 + rnd() * (W - 80), f = [Math.sin(yaw) * Math.cos(a), -Math.sin(a), Math.cos(yaw) * Math.cos(a)], r = [Math.cos(yaw), 0, -Math.sin(yaw)], u = [Math.sin(yaw) * Math.sin(a), Math.cos(a), Math.cos(yaw) * Math.sin(a)], e = [px - f[0] * back, 1 - f[1] * back, pz - f[2] * back]; let n = 0;
    for (const [x, z] of trees) { const d = [x - e[0], H - e[1], z - e[2]], on = v => d[0] * v[0] + d[1] * v[1] + d[2] * v[2], t = on(f); if (t > -R && t < far && Math.abs(on(r)) - Math.max(0, t) * w <= R * Math.hypot(1, w) && Math.abs(on(u)) - Math.max(0, t) * h <= R * Math.hypot(1, h)) { n++; if (Math.hypot(...d) < 40) near++; } } sum += n; out.push(n);
  } out.sort((a, b) => a - b); return `平均 ${(out.reduce((a, v) => a + v, 0) / out.length).toFixed(1)}　九成五的地點不超過 ${out[Math.floor(out.length * .95)]}　最多 ${out.at(-1)}　其中 40 米內佔 ${(near / sum * 100).toFixed(0)}%`;
};
for (const [n, c] of [['遊戲平常的鏡頭（離人 62.5 格、往下 50 度、視角 15 度）', { back: 62.5, down: 50, fov: 15, far: 1e9 }], ['貼近地面往前看（這個場景的鏡頭，看到 175 米）', { back: 5.6, down: 9, fov: 50, far: 175 }]]) console.log(`${n}\n  平均撒　　　${count(even, c)}\n  聚成樹林　　${count(clump, c)}`);
