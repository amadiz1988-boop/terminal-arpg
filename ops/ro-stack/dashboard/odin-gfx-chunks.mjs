// G8L-211 地圖切塊（g211-bake-world 樣品）：原廠每格把整張地圖的地面和模型全部送去算（世界樹 97 萬個頂點），畫面外的也算。
// 這裡把三角形照位置分成一塊一塊（索引緩衝，原廠頂點緩衝不動），畫的時候只送看得到的塊。頂點編號（gl_VertexID）不變，風、窗、光影的頂點表照用。
// 接法：原廠 Models.render／Ground.render 照呼叫，只在那段時間把 gl.drawArrays 換成「畫看得到的範圍」，做完還回原樣（同 odin-gfx.mjs redraw）。
export const CHUNK = 24, GAP = 2000; // 一塊幾格（世界單位）；兩段看得到的中間隔不到幾個索引就一起畫。世界樹四個鏡位實測：房屋頂點 72.3 萬 → 17.5～28.2 萬，段數 101～133（原廠本來就 108 次），再小的塊或不併會多出一倍的繪製次數
// 視錐六個面（view、proj 是 Legacy 的欄優先矩陣）：回 [a, b, c, d]×6，a·x＋b·y＋c·z＋d ≥ 0＝在裡面
export function planesOf(view, proj) {
  const m = new Float64Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) m[c * 4 + r] += proj[k * 4 + r] * view[c * 4 + k];
  const row = r => [m[r], m[4 + r], m[8 + r], m[12 + r]], w = row(3); return [0, 1, 2].flatMap(r => { const a = row(r); return [w.map((x, i) => x + a[i]), w.map((x, i) => x - a[i])]; });
}
// 外框（[x0, y0, z0, x1, y1, z1]，每塊 6 個）碰不碰得到這幾個面圍起來的範圍：每個面取最外的那個角
export function seen(planes, box, o = 0) { for (const [a, b, c, d] of planes) if (a * box[o + (a > 0 ? 3 : 0)] + b * box[o + (b > 0 ? 4 : 1)] + c * box[o + (c > 0 ? 5 : 2)] + d < 0) return false; return true; }
// 每張貼圖那一段裡照塊排好（貼圖的先後不變）。stride：一個頂點幾個 float（前三個是位置：模型 9、地面 12）；margin：會被風吹歪的留一點邊。
// 回 { index, runs: [塊, 起, 訖]…（只列有東西的）, first: 每段在 runs 的起點（多一格收尾）, box, cells, at: 頂點起點 → 第幾段, ends }
export function chunksOf(buffer, infos, size, stride = 9, margin = 1.5, cell = CHUNK) {
  const S = stride, gx = Math.max(1, Math.ceil(size[0] / cell)), gz = Math.max(1, Math.ceil(size[1] / cell)), cells = gx * gz, n = Math.floor(buffer.length / S / 3), of = new Uint32Array(n), box = new Float32Array(cells * 6), index = new Uint32Array(n * 3), first = new Uint32Array(infos.length + 1), runs = [], clamp = (x, m) => Math.min(m - 1, Math.max(0, Math.floor(x / 3 / cell)));
  for (let c = 0; c < cells; c++) box.set([1e9, 1e9, 1e9, -1e9, -1e9, -1e9], c * 6);
  for (let t = 0; t < n; t++) { const o = t * S * 3, c = of[t] = clamp(buffer[o + 2] + buffer[o + S + 2] + buffer[o + S * 2 + 2], gz) * gx + clamp(buffer[o] + buffer[o + S] + buffer[o + S * 2], gx);
    for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) { const p = buffer[o + v * S + a], q = c * 6 + a; if (p < box[q]) box[q] = p; if (p > box[q + 3]) box[q + 3] = p; } }
  for (let c = 0; c < cells; c++) for (let a = 0; a < 3; a++) { box[c * 6 + a] -= margin; box[c * 6 + 3 + a] += margin; }
  infos.forEach((info, i) => { const a = info.vertOffset / 3, b = a + info.vertCount / 3, next = new Uint32Array(cells); for (let t = a; t < b; t++) next[of[t]]++; let k = a * 3; for (let c = 0; c < cells; c++) { const m = next[c] * 3; next[c] = k; if (m) runs.push(c, k, k + m); k += m; } first[i + 1] = runs.length / 3;
    for (let t = a; t < b; t++) { let p = next[of[t]]; index[p++] = t * 3; index[p++] = t * 3 + 1; index[p++] = t * 3 + 2; next[of[t]] = p; } });
  return { index, runs: Uint32Array.from(runs), first, box, cells, at: new Map(infos.map((x, i) => [x.vertOffset, i])), ends: infos.map(x => x.vertOffset + x.vertCount) };
}
// 這次要畫的段：第 g 段起、到頂點 end 為止（原廠把同一張貼圖相鄰的幾段併成一筆，Models.js buildBatches）。回畫幾段；offsets（位元組）、counts 就地填好
export function rangesOf(M, on, g, end, offsets, counts, gap = GAP) {
  let k = 0, last = -1; for (; g < M.ends.length && M.ends[g] <= end; g++) for (let r = M.first[g] * 3, e = M.first[g + 1] * 3; r < e; r += 3) { if (!on[M.runs[r]]) continue; const a = M.runs[r + 1], b = M.runs[r + 2]; if (last >= 0 && a - last <= gap || k === offsets.length) counts[k - 1] = b - offsets[k - 1] / 4; else { offsets[k] = a * 4; counts[k++] = b - a; } last = b; }
  return k;
}
export function createChunks({ gl }) {
  const sets = { ground: null, models: null }, multi = gl.getExtension('WEBGL_multi_draw'), counts = new Int32Array(256), offsets = new Int32Array(256), stats = {};
  const drop = k => { if (sets[k]) gl.deleteBuffer(sets[k].buffer); sets[k] = null; };
  const set = (k, ...a) => { drop(k); const M = chunksOf(...a), buffer = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, M.index, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); sets[k] = { ...M, index: null, buffer, on: new Uint8Array(M.cells) }; stats[k] = { all: M.index.length, drawn: 0, calls: 0 }; };
  // 這段時間 gl.drawArrays 改畫看得到的塊；結束還原（有自己的就還回去，沒有就刪掉，不留方法在 gl 上）
  const draw = (k, planes, fn) => {
    const M = sets[k]; if (!M) return fn(); const on = M.on, s = stats[k], own = Object.getOwnPropertyDescriptor(gl, 'drawArrays'), raw = gl.drawArrays; s.drawn = s.calls = 0; for (let c = 0; c < M.cells; c++) on[c] = M.box[c * 6] < 1e8 && seen(planes, M.box, c * 6) ? 1 : 0;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, M.buffer);
    gl.drawArrays = (mode, first, count) => { const g = M.at.get(first); if (g === undefined) return raw.call(gl, mode, first, count); const n = rangesOf(M, on, g, first + count, offsets, counts); s.calls += n; for (let i = 0; i < n; i++) s.drawn += counts[i];
      if (multi && n > 1) multi.multiDrawElementsWEBGL(mode, counts, 0, gl.UNSIGNED_INT, offsets, 0, n); else for (let i = 0; i < n; i++) gl.drawElements(mode, counts[i], gl.UNSIGNED_INT, offsets[i]); };
    try { return fn(); } finally { if (own) Object.defineProperty(gl, 'drawArrays', own); else delete gl.drawArrays; gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); }
  };
  return {
    stats, draw, free() { drop('ground'); drop('models'); },
    setGround: (mesh, size) => set('ground', mesh, [{ vertOffset: 0, vertCount: mesh.length / 12 }], size, 12, 0), setModels: (data, size) => set('models', data.buffer, data.infos, size),
    drawGround: (view, proj, fn) => draw('ground', planesOf(view, proj), fn), drawModels: (view, proj, fn) => draw('models', planesOf(view, proj), fn),
  };
}
