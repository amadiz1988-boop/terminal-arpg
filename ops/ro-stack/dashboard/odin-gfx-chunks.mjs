// G8L-211 地圖切塊（g211-bake-world 樣品）：原廠每格把整張地圖的地面和模型全部送去算（世界樹 97 萬個頂點），畫面外的也算。
// 這裡把模型三角形照位置分成一塊一塊（索引緩衝，原廠頂點緩衝不動），畫的時候只送看得到的塊；地面網格本來就是一列一列排的（Loaders/Ground.js:466-471），只送看得到的那幾列。
// 接法：原廠 Models.render／Ground.render 照呼叫，只在那段時間把 gl.drawArrays 換成「畫看得到的範圍」，做完還回原樣（同 odin-gfx.mjs redraw）。頂點編號（gl_VertexID）不變，風、窗、光影的頂點表照用。
export const CHUNK = 40; // 一塊幾格（世界單位）
// 視錐六個面（view、proj 是 Legacy 的欄優先矩陣）：回 [a, b, c, d]×6，a·x＋b·y＋c·z＋d ≥ 0＝在裡面
export function planesOf(view, proj) {
  const m = new Float64Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) m[c * 4 + r] += proj[k * 4 + r] * view[c * 4 + k];
  const row = r => [m[r], m[4 + r], m[8 + r], m[12 + r]], w = row(3); return [0, 1, 2].flatMap(r => { const a = row(r); return [w.map((x, i) => x + a[i]), w.map((x, i) => x - a[i])]; });
}
// 外框（[x0, y0, z0, x1, y1, z1]，每塊 6 個）碰不碰得到視錐：六個面各取最外的那個角
export function seen(planes, box, o = 0) { for (const [a, b, c, d] of planes) if (a * box[o + (a > 0 ? 3 : 0)] + b * box[o + (b > 0 ? 4 : 1)] + c * box[o + (c > 0 ? 5 : 2)] + d < 0) return false; return true; }
// 模型：每張貼圖那一段裡照塊排好。回 { index, start: 每段×每塊的起點（多一格收尾）, box, cells, groups }；sway：會被風吹歪的留一點邊
export function chunkModels(buffer, infos, size, cell = CHUNK, margin = 1.5) {
  const gx = Math.max(1, Math.ceil(size[0] / cell)), gz = Math.max(1, Math.ceil(size[1] / cell)), cells = gx * gz, n = buffer.length / 27, of = new Uint16Array(n), box = new Float32Array(cells * 6), index = new Uint32Array(n * 3), start = new Uint32Array(infos.length * (cells + 1));
  for (let c = 0; c < cells; c++) box.set([1e9, 1e9, 1e9, -1e9, -1e9, -1e9], c * 6);
  for (let t = 0; t < n; t++) { const o = t * 27, x = (buffer[o] + buffer[o + 9] + buffer[o + 18]) / 3, z = (buffer[o + 2] + buffer[o + 11] + buffer[o + 20]) / 3, c = Math.min(gz - 1, Math.max(0, Math.floor(z / cell))) * gx + Math.min(gx - 1, Math.max(0, Math.floor(x / cell))); of[t] = c;
    for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) { const p = buffer[o + v * 9 + a], q = c * 6 + a; if (p < box[q]) box[q] = p; if (p > box[q + 3]) box[q + 3] = p; } }
  for (let c = 0; c < cells; c++) for (let a = 0; a < 3; a++) { box[c * 6 + a] -= margin; box[c * 6 + 3 + a] += margin; }
  infos.forEach((info, i) => { const a = info.vertOffset / 3, b = a + info.vertCount / 3, s = i * (cells + 1), count = new Uint32Array(cells); for (let t = a; t < b; t++) count[of[t]]++; let k = a * 3; for (let c = 0; c < cells; c++) { start[s + c] = k; k += count[c] * 3; } start[s + cells] = k;
    const next = start.slice(s, s + cells); for (let t = a; t < b; t++) { let p = next[of[t]]; index[p++] = t * 3; index[p++] = t * 3 + 1; index[p++] = t * 3 + 2; next[of[t]] = p; } });
  return { index, start, box, cells, gx, gz, groups: infos.map(i => i.vertOffset) };
}
// 地面：每 rows 列一段（起點頂點、外框）。mesh 每點 12 個 float，格子照 z 由小到大
export function groundBands(mesh, [W, H], rows = 4) {
  const n = mesh.length / 12, bands = Math.max(1, Math.ceil(H / 2 / rows)), first = new Uint32Array(bands + 1).fill(n), box = new Float32Array(bands * 6); for (let b = 0; b < bands; b++) box.set([0, 1e9, 1e9, W, -1e9, -1e9], b * 6);
  let row = 0; for (let v = 0; v < n; v += 6) { let z = 1e9; for (let k = 0; k < 6; k++) z = Math.min(z, mesh[(v + k) * 12 + 2]); row = Math.max(row, Math.floor(z / 2 / rows)); const b = Math.min(bands - 1, row); if (first[b] === n) first[b] = v; for (let k = 0; k < 6; k++) { const y = mesh[(v + k) * 12 + 1], q = mesh[(v + k) * 12 + 2]; if (y < box[b * 6 + 1]) box[b * 6 + 1] = y; if (y > box[b * 6 + 4]) box[b * 6 + 4] = y; if (q < box[b * 6 + 2]) box[b * 6 + 2] = q; if (q > box[b * 6 + 5]) box[b * 6 + 5] = q; } }
  for (let b = bands - 1; b >= 0; b--) if (first[b] === n && b + 1 <= bands) first[b] = first[b + 1]; return { first, box, bands };
}
export function createChunks({ gl, glState }) {
  let models = null, ground = null, buffer = null; const multi = gl.getExtension('WEBGL_multi_draw'), counts = new Int32Array(1024), offsets = new Int32Array(1024), stats = { drawn: 0, total: 0, calls: 0 };
  // 這段時間 gl.drawArrays 改走 draw；結束還原（有自己的就還回去，沒有就刪掉，不留方法在 gl 上）
  const during = (draw, fn) => { const own = Object.getOwnPropertyDescriptor(gl, 'drawArrays'), raw = gl.drawArrays; gl.drawArrays = (mode, first, count) => draw(raw, mode, first, count); try { return fn(); } finally { if (own) Object.defineProperty(gl, 'drawArrays', own); else delete gl.drawArrays; } };
  return {
    stats, get cells() { return models; },
    free() { if (buffer) gl.deleteBuffer(buffer); models = ground = buffer = null; },
    setGround(mesh, size) { ground = groundBands(mesh, size); },
    setModels(data, size) { models = chunkModels(data.buffer, data.infos, size); buffer = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, models.index, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); models.count = models.index.length; models.index = null; },
    drawGround(view, proj, fn) {
      if (!ground) return fn(); const P = planesOf(view, proj); let a = -1, b = -1; for (let i = 0; i < ground.bands; i++) if (ground.box[i * 6 + 4] > -1e8 && seen(P, ground.box, i * 6)) { if (a < 0) a = i; b = i; }
      return during((raw, mode, first, count) => { if (first !== 0 || count !== ground.first[ground.bands]) return raw.call(gl, mode, first, count); if (a >= 0) raw.call(gl, mode, ground.first[a], ground.first[b + 1] - ground.first[a]); }, fn);
    },
    // ok(c)：這塊要不要畫（預設：碰得到視錐）
    drawModels(view, proj, fn, ok = null) {
      if (!models) return fn(); const M = models, P = ok ? null : planesOf(view, proj), on = new Uint8Array(M.cells); let any = 0; for (let c = 0; c < M.cells; c++) any += on[c] = (ok ? ok(c, M.box) : M.box[c * 6] < 1e8 && seen(P, M.box, c * 6)) ? 1 : 0;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer); stats.drawn = stats.calls = 0; stats.total = M.count;
      try { return during((raw, mode, first, count) => { let g = M.groups.indexOf(first); if (g < 0) return raw.call(gl, mode, first, count); let k = 0; // 原廠把同一張貼圖相鄰的幾段併成一筆（Models.js buildBatches）
        for (; g < M.groups.length && M.groups[g] < first + count; g++) { const s = g * (M.cells + 1); for (let c = 0; c < M.cells; c++) { if (!on[c]) continue; const a = M.start[s + c]; let b = M.start[s + c + 1]; while (c + 1 < M.cells && on[c + 1]) b = M.start[s + ++c + 1]; if (b > a && k < 1024) { offsets[k] = a * 4; counts[k++] = b - a; stats.drawn += b - a; } } }
        if (!k) return; stats.calls += multi ? 1 : k; if (multi && k > 1) multi.multiDrawElementsWEBGL(mode, counts, 0, gl.UNSIGNED_INT, offsets, 0, k); else for (let i = 0; i < k; i++) gl.drawElements(mode, counts[i], gl.UNSIGNED_INT, offsets[i]); }, fn); } finally { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); }
    },
  };
}
