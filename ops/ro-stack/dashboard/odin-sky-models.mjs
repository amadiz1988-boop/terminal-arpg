// G8L-211 天象互動要的樹蔭與燈柱：從這張圖的模型頂點算。頂點好幾 MB、建完表就放掉，所以在還在手上的那一刻算好，只留幾 KB 的結果。純函式。
export const SKY_MODELS = Object.freeze({
  tree: Object.freeze({ cell: 5, high: 3, least: 12, r: 3 }), // 會擺的葉子離地幾格以上算樹冠；五格一堆、一堆至少幾個三角形；樹蔭多大
  post: Object.freeze({ reach: 0.55, least: 12, bands: 8, over: 0.5, wide: 0.5 }), // 燈柱的輪廓：離燈心幾格內的頂點算它的、至少幾個、切幾段高、燈心上面再算幾格、最寬幾格
});
// 樹在哪：模型頂點還在手上的那一刻，把會擺的葉子按五格一堆算中心。回 [[x, z, 樹蔭半徑, 樹冠離地]]。models：{ vertices（每點 9 個數、前 3 個是世界座標）, infos }；ground(x, z)：地面的世界 y（往上是負）
export function treesFrom({ vertices, infos }, sway, ground) {
  const T = SKY_MODELS.tree, leaves = new Set(sway), heaps = new Map();
  for (const info of infos) {
    if (!leaves.has(String(info.filename ?? '').replace(/^data[\\/]texture[\\/]/i, ''))) continue;
    for (let v = info.keptFrom; v < info.keptFrom + info.kept; v += 3) {
      const x = vertices[v * 9], z = vertices[v * 9 + 2], up = ground(x, z) - vertices[v * 9 + 1]; if (!(up >= T.high)) continue;
      const key = Math.floor(x / T.cell) * 4096 + Math.floor(z / T.cell), h = heaps.get(key) ?? [0, 0, 0, 0]; h[0] += x; h[1] += z; h[2] += up; h[3]++; heaps.set(key, h);
    }
  }
  return [...heaps.values()].filter(h => h[3] >= T.least).map(([x, z, up, n]) => [x / n, z / n, T.r, up / n]);
}
// 燈柱長什麼樣：模型頂點還在手上的那一刻，把燈心附近的頂點按高度分段、每段記最寬。回 [{ x, z, high, wide: [每段半寬] }]；掛在牆上、沒有落地的不算（不然地上會有一塊沒有主體的影子）
export function postsFrom({ vertices, infos }, lights, ground) {
  const P = SKY_MODELS.post, cells = new Map(), all = lights.map(l => ({ x: l[0], z: l[2], base: ground(l[0], l[2]), high: 0, n: 0, low: Infinity, wide: new Float32Array(P.bands) })), key = (x, z) => Math.floor(x) * 4096 + Math.floor(z);
  for (const [i, p] of all.entries()) { p.high = p.base - lights[i][1] + P.over; if (p.high > 1 + P.over) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const k = key(p.x + a, p.z + b); if (cells.has(k)) cells.get(k).push(p); else cells.set(k, [p]); } }
  for (const info of infos) for (let v = info.keptFrom; v < info.keptFrom + info.kept; v++) {
    const x = vertices[v * 9], z = vertices[v * 9 + 2]; for (const p of cells.get(key(x, z)) ?? []) {
      const d = Math.hypot(x - p.x, z - p.z), up = p.base - vertices[v * 9 + 1]; if (d > P.reach || up > p.high || up < -0.5) continue;
      const k = Math.min(P.bands - 1, Math.floor(Math.max(0, up) / p.high * P.bands)); p.wide[k] = Math.max(p.wide[k], Math.min(P.wide, d)); p.low = Math.min(p.low, up); p.n++; }
  }
  return all.filter(p => p.n >= P.least && p.low < 0.5).map(({ x, z, high, wide }) => { // 柱子中間沒有頂點的那幾段：照上下兩段補
    for (let k = 1; k < P.bands; k++) if (!wide[k]) { let j = k; while (j < P.bands && !wide[j]) j++; wide[k] = j < P.bands ? Math.min(wide[k - 1], wide[j]) : 0; } return { x, z, high, wide };
  });
}
// 一張圖一次：{ map, trees, posts }。出錯就沒有光斑、沒有燈柱影子，不影響載圖
export function skyModels(map, models, scene, ground, wantTrees = true, wantPosts = true) {
  const tried = (want, f) => { try { return want ? f() : []; } catch { return []; } };
  return { map, trees: tried(wantTrees, () => treesFrom(models, scene.sway ?? [], ground)), posts: tried(wantPosts, () => postsFrom(models, scene.lights ?? [], ground)) };
}
