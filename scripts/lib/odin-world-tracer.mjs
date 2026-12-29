// G8L-211 世界光影烘焙（g211-bake-world）：瀏覽器端核心，由 scripts/bake-odin-world-light.mjs 送進無視窗 Chromium 執行。
// 讀圖照原廠：Legacy 自己的 Thread／MapLoader（Core/Thread.js:107、Loaders/MapLoader.js:280-382）＝遊戲畫的同一份網格與貼圖。
// 算光：路徑追蹤（WebGPU 計算著色器）。光可以相加，所以拆成幾份分開存，執行時各乘這一刻的顏色再加起來：
//   日照表（profile：一天 96 個時刻曬不曬得到＝影子跟著太陽走）、太陽反彈光（gather：一天 8 個時刻各一份）、天光、夜燈。
// 太陽每天走同一個大圓（odin-gfx-sky.mjs gameSun 固定走春分）：τ＝0 東邊地平線、0.5 南邊最高、1 西邊地平線；月亮差半天走同一條，夜裡也用同一張表。
// 借鏡：BVH 走訪 Aila & Laine 2009（一個節點放兩個子盒）、分箱 SAH Wald 2007、低差異取樣 Roberts R2；純算式、沒有搬別人的程式。
export const F = Object.freeze({ ALPHA: 1, GROUND: 2, LEAF: 4 }); // 材質旗標：有透空、地面（顏色查俯視圖）、植物（光會透過）

// ---- 讀圖 ----
export async function loadMap({ map, aliases, sway = [] }) {
  const L = p => import(`/dash/vendor/rbl/${p}`).then(m => m.default ?? m);
  const Thread = await L('Core/Thread.js'), Texture = await L('Utils/Texture.js'), WebGL = await L('Utils/WebGL.js');
  Thread.init(); Thread.send('SET_HOST', '/ro/client/rbl/'); Thread.send('CLIENT_FILES_ALIAS', aliases);
  const got = { anim: [] };
  await new Promise((ok, no) => {
    for (const k of ['MAP_WORLD', 'MAP_GROUND', 'MAP_MODELS']) Thread.hook(k, d => { got[k] = d; });
    Thread.hook('MAP_ANIMATED_MODEL', d => got.anim.push(d));
    Thread.send('LOAD_MAP', `${map}.rsw`, (s, e) => (s ? ok() : no(new Error(`LOAD_MAP ${map}: ${e}`))));
  });
  const ground = got.MAP_GROUND, models = got.MAP_MODELS ?? { buffer: new Float32Array(0), infos: [] }, world = got.MAP_WORLD;
  (await import('/dash/odin-rbl-worker-loads.mjs')).clientCut(ground.mesh); // 地面對角線和遊戲同一種切法
  const pixels = src => new Promise(ok => { if (!src) return ok(null); Texture.load(src, function (good) { ok(good ? { w: this.width, h: this.height, canvas: this, d: this.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, this.width, this.height).data } : null); }); });
  const name = f => String(f).replace(/^data[\\/]texture[\\/]/i, ''), leaf = new Set(sway), mats = [], blocks = []; let off = 0;
  const addTex = (img, flags) => { mats.push(off, img.w, img.h, flags); blocks.push(new Uint32Array(img.d.buffer.slice(img.d.byteOffset, img.d.byteOffset + img.d.byteLength))); off += img.w * img.h; return mats.length / 4 - 1; };
  const blank = { w: 1, h: 1, d: new Uint8ClampedArray([128, 128, 128, 255]) };
  for (const info of models.infos) { const img = await pixels(info.texture) ?? blank; let hole = false; for (let i = 3; i < img.d.length && !hole; i += 4) hole = img.d[i] < 128; info.leaf = leaf.has(name(info.filename)); addTex(img, (hole ? F.ALPHA : 0) | (info.leaf ? F.LEAF : 0)); }
  // 會動的模型（例：招牌會轉的商店）遊戲另外畫；這裡取第 0 格的姿勢當「擋光、反光的東西」，不替它排光影圖
  const extra = [];
  if (got.anim.length) {
    const FileManager = await L('Core/FileManager.js'), World = await L('Loaders/World.js'), Model = await L('Loaders/Model.js'), BS = String.fromCharCode(92); FileManager.remoteClient = '/ro/client/rbl/'; FileManager.filesAlias = aliases;
    const get = n => new Promise((ok, no) => FileManager.get(n, (d, e) => (d ? ok(d) : no(new Error(`${n} ${e}`))))), load = n => new Promise(ok => FileManager.load(n, d => ok(d))), file = `${map}.rsw`, w = new World(await get(`data${BS}${aliases[file] ?? file}`)), known = new Map();
    for (const f of new Set(got.anim.map(a => a.filename))) { const mo = new Model(await get(f)); for (const m of w.models) if (`data${BS}model${BS}${m.filename}` === f) mo.createInstance(m, ground.width, ground.height);
      const still = mo.compileAtFrame(0); for (const mesh of still.meshes) for (const [i, buffer] of Object.entries(mesh)) { if (!buffer.length) continue; const t = still.textures[i]; if (!known.has(t)) { const img = await pixels(await load(`data${BS}texture${BS}${t}`)) ?? blank; let hole = false; for (let i = 3; i < img.d.length && !hole; i += 4) hole = img.d[i] < 128; known.set(t, addTex(img, hole ? F.ALPHA : 0)); } extra.push({ buffer, mat: known.get(t) }); } }
  }
  const flat = await groundPlan({ ground, WebGL, pixels });
  ground.mat = addTex({ w: flat.n, h: flat.n, d: flat.albedo }, F.GROUND);
  const texels = new Uint32Array(off); { let o = 0; for (const b of blocks) { texels.set(b, o); o += b.length; } }
  const lon = world.light.longitude * Math.PI / 180, lat = world.light.latitude * Math.PI / 180, v = [0, Math.cos(lat), Math.sin(lat)]; // 太陽方向 MapRenderer.js:489-503
  const sun = [v[0] * Math.cos(lon) + v[2] * Math.sin(lon), v[1], -v[0] * Math.sin(lon) + v[2] * Math.cos(lon)].map(x => -x);
  return { map, ground, models, world, sun, mats: new Uint32Array(mats), texels, flat, size: [ground.width * 2, ground.height * 2], extra, anim: got.anim.map(a => a.filename), names: models.infos.map(i => name(i.filename)) };
}
// 地面俯視圖：原廠的顏色（貼圖圖集×染色，反彈光用）與原廠光照圖的明暗（對齊平均亮度用）。圖集照 Renderer/Map/Ground.js:initTextures 排。
async function groundPlan({ ground, WebGL, pixels }, n = 1024) {
  const c = document.createElement('canvas'); c.width = c.height = n; const gl = c.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  const count = ground.textures.length, cols = Math.round(Math.sqrt(count)), at = document.createElement('canvas'); at.width = WebGL.toPowerOfTwo(cols * 258); at.height = WebGL.toPowerOfTwo(Math.ceil(Math.sqrt(count)) * 258); const x = at.getContext('2d');
  for (let i = 0; i < count; i++) { const img = await pixels(ground.textures[i]); if (!img) continue; const px = (i % cols) * 258, py = Math.floor(i / cols) * 258; x.drawImage(img.canvas, px, py, 258, 258); x.drawImage(img.canvas, px + 1, py + 1, 256, 256); }
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, `#version 300 es\nprecision highp float;\n${s}`); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, 'in vec3 aPos; in vec3 aNrm; in vec2 aUv; in vec2 aLm; in vec2 aTile; uniform vec2 uSize; out vec2 vUv; out vec2 vLm; out vec2 vTile; void main(){ vUv = aUv; vLm = aLm; vTile = aTile; gl_Position = vec4(aPos.xz/uSize*2.0-1.0, abs(aNrm.y) < 0.0 ? 2.0 : 0.0, 1.0); }'));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, 'in vec2 vUv; in vec2 vLm; in vec2 vTile; uniform sampler2D uA, uT, uL; uniform float uMode; out vec4 o; void main(){ vec4 l = texture(uL, vLm); o = uMode < 0.5 ? vec4(texture(uA, vUv).rgb * (vTile == vec2(0.0) ? vec3(1.0) : texture(uT, vTile).rgb), 1.0) : l; }'));
  ['aPos', 'aNrm', 'aUv', 'aLm', 'aTile'].forEach((k, i) => gl.bindAttribLocation(p, i, k)); gl.linkProgram(p); gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, ground.mesh, gl.STATIC_DRAW); [[3, 0], [3, 12], [2, 24], [2, 32], [2, 40]].forEach(([s, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, s, gl.FLOAT, false, 48, o); });
  const tex = (u, w, h, d) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); if (d instanceof HTMLCanvasElement) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, d); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); for (const [k, q] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, q); };
  const lw = WebGL.toPowerOfTwo(Math.round(Math.sqrt(ground.lightmapSize)) * 8), lh = WebGL.toPowerOfTwo(Math.ceil(Math.sqrt(ground.lightmapSize)) * 8);
  tex(0, 0, 0, at); tex(1, ground.width, ground.height, ground.tileColor); tex(2, lw, lh, ground.lightmap); ['uA', 'uT', 'uL'].forEach((k, i) => gl.uniform1i(gl.getUniformLocation(p, k), i)); gl.uniform2f(gl.getUniformLocation(p, 'uSize'), ground.width * 2, ground.height * 2);
  const rt = gl.createTexture(); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, rt); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
  gl.viewport(0, 0, n, n); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
  const pass = mode => { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform1f(gl.getUniformLocation(p, 'uMode'), mode); gl.drawArrays(gl.TRIANGLES, 0, ground.mesh.length / 12); const d = new Uint8Array(n * n * 4); gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, d); return d; };
  const albedo = pass(0), legacy = pass(1); gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { n, albedo, legacy }; // 第 0 列＝世界 z 最小
}

// ---- 幾何：全部三角形（地面＋模型） ----
export function trianglesOf(scene) {
  const g = scene.ground.mesh, m = scene.models.buffer, ng = g.length / 36, nm = m.length / 27, n = ng + nm + (scene.extra ?? []).reduce((k, x) => k + x.buffer.length / 27, 0), pos = new Float32Array(n * 9), uv = new Float32Array(n * 6), mat = new Uint32Array(n);
  const [W, H] = scene.size;
  for (let t = 0; t < ng; t++) { mat[t] = scene.ground.mat; for (let k = 0; k < 3; k++) { const s = t * 36 + k * 12; pos.set(g.subarray(s, s + 3), t * 9 + k * 3); uv[t * 6 + k * 2] = g[s] / W; uv[t * 6 + k * 2 + 1] = g[s + 2] / H; } }
  scene.models.infos.forEach((info, i) => { for (let t = info.vertOffset / 3, e = t + info.vertCount / 3; t < e; t++) { mat[ng + t] = i; for (let k = 0; k < 3; k++) { const s = t * 27 + k * 9, d = ng + t; pos.set(m.subarray(s, s + 3), d * 9 + k * 3); uv[d * 6 + k * 2] = m[s + 6]; uv[d * 6 + k * 2 + 1] = m[s + 7]; } } });
  let at = ng + nm; for (const x of scene.extra ?? []) for (let t = 0; t < x.buffer.length / 27; t++, at++) { mat[at] = x.mat; for (let k = 0; k < 3; k++) { const o = t * 27 + k * 9; pos.set(x.buffer.subarray(o, o + 3), at * 9 + k * 3); uv[at * 6 + k * 2] = x.buffer[o + 6]; uv[at * 6 + k * 2 + 1] = x.buffer[o + 7]; } }
  return { n, ng, pos, uv, mat };
}
// 分箱 SAH 的 BVH；一個節點 16 個字（兩個子盒＋子節點編號／三角形數）
export function buildBvh(pos, maxLeaf = 4, BINS = 16) {
  const n = pos.length / 9, lo = new Float32Array(n * 3), hi = new Float32Array(n * 3), mid = new Float32Array(n * 3), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) { order[i] = i; for (let a = 0; a < 3; a++) { const p = pos[i * 9 + a], q = pos[i * 9 + 3 + a], r = pos[i * 9 + 6 + a]; lo[i * 3 + a] = Math.min(p, q, r); hi[i * 3 + a] = Math.max(p, q, r); mid[i * 3 + a] = (lo[i * 3 + a] + hi[i * 3 + a]) / 2; } }
  const buf = new ArrayBuffer(Math.max(1, n) * 64), F32 = new Float32Array(buf), U32 = new Uint32Array(buf); let used = 0, depth = 0;
  const area = b => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return x * y + y * z + z * x; }, empty = () => [1e30, 1e30, 1e30, -1e30, -1e30, -1e30];
  const grow = (b, i) => { for (let a = 0; a < 3; a++) { if (lo[i * 3 + a] < b[a]) b[a] = lo[i * 3 + a]; if (hi[i * 3 + a] > b[a + 3]) b[a + 3] = hi[i * 3 + a]; } }, join = (b, c) => { for (let a = 0; a < 3; a++) { b[a] = Math.min(b[a], c[a]); b[a + 3] = Math.max(b[a + 3], c[a + 3]); } };
  const build = (s, e, d) => {
    depth = Math.max(depth, d); const box = empty(), cb = empty();
    for (let k = s; k < e; k++) { const i = order[k]; grow(box, i); for (let a = 0; a < 3; a++) { const c = mid[i * 3 + a]; if (c < cb[a]) cb[a] = c; if (c > cb[a + 3]) cb[a + 3] = c; } }
    const cnt = e - s; if (cnt <= maxLeaf && d > 0) return { box, ref: s, cnt };
    let best = null;
    for (let a = 0; a < 3; a++) {
      const w = cb[a + 3] - cb[a]; if (!(w > 1e-6)) continue;
      const bins = Array.from({ length: BINS }, () => ({ b: empty(), c: 0 })), k1 = BINS * 0.9999 / w;
      for (let k = s; k < e; k++) { const i = order[k], x = bins[((mid[i * 3 + a] - cb[a]) * k1) | 0]; x.c++; grow(x.b, i); }
      const R = new Float64Array(BINS); { const b = empty(); let c = 0; for (let j = BINS - 1; j > 0; j--) { join(b, bins[j].b); c += bins[j].c; R[j] = c ? area(b) * c : 0; } }
      const b = empty(); let c = 0; for (let j = 0; j < BINS - 1; j++) { join(b, bins[j].b); c += bins[j].c; if (!c || c === cnt) continue; const cost = area(b) * c + R[j + 1]; if (!best || cost < best.cost) best = { cost, a, j, k1, o: cb[a] }; }
    }
    let m; if (best) { let i = s, j = e - 1; while (i <= j) { if (((mid[order[i] * 3 + best.a] - best.o) * best.k1 | 0) <= best.j) i++; else { const t = order[i]; order[i] = order[j]; order[j--] = t; } } m = i; } else m = (s + e) >> 1; // 中心全疊在一起：對半切
    const k = used++, l = build(s, m, d + 1), r = build(m, e, d + 1);
    [l, r].forEach((c, i) => { const o = k * 16 + i * 8; F32.set(c.box.slice(0, 3), o); U32[o + 3] = c.ref; F32.set(c.box.slice(3), o + 4); U32[o + 7] = c.cnt; });
    return { box, ref: k, cnt: 0 };
  };
  if (n > 1) build(0, n, 0);
  return { nodes: new Uint32Array(buf, 0, Math.max(1, used) * 16), order, depth };
}

// ---- 光影圖排版（建築、樹） ----
// 原廠模型是一長串三角形，相鄰兩個通常是同一個四邊形：配成一塊 (w+1)×(h+1) 點的長方形，四個角剛好落在點的中心。
// 這樣雙線性取樣永遠碰不到隔壁那塊，不必留白邊（一般展開工具每塊要留 2～4 點，24 萬個小三角形光白邊就爆了）。
export function chartsOf(buffer, infos, { size = 2048, density = 0 } = {}) {
  const n = buffer.length / 27, P = (t, k) => [buffer[t * 27 + k * 9], buffer[t * 27 + k * 9 + 1], buffer[t * 27 + k * 9 + 2]], same = (a, b) => Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < 1e-3 && Math.abs(a[2] - b[2]) < 1e-3;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), nrm = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...x) || 1; return x.map(q => q / l); };
  const charts = []; // { t, k: 第一個三角形的 [o, s0, s1] 是哪幾個頂點, t2, k2: [o, s1, s0], lw, lh }
  infos.forEach((info, group) => {
    for (let t = info.vertOffset / 3, e = t + info.vertCount / 3; t < e; t++) {
      const A = [P(t, 0), P(t, 1), P(t, 2)]; let pair = null;
      if (t + 1 < e) { const B = [P(t + 1, 0), P(t + 1, 1), P(t + 1, 2)], hit = A.map(a => B.findIndex(b => same(a, b))), free = hit.indexOf(-1);
        if (free >= 0 && hit.filter(x => x >= 0).length === 2 && new Set(hit).size === 3) { const s0 = (free + 1) % 3, s1 = (free + 2) % 3, o2 = [0, 1, 2].find(k => k !== hit[s0] && k !== hit[s1]), na = nrm(...A), nb = nrm(...B), dot = Math.abs(na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2]); if (dot > 0.7) pair = { k: [free, s0, s1], k2: [o2, hit[s1], hit[s0]], B, o2 }; } }
      if (pair) { const [o, s0, s1] = pair.k.map(k => A[k]), q = pair.B[pair.o2]; charts.push({ t, k: pair.k, t2: t + 1, k2: pair.k2, lw: Math.max(dist(o, s0), dist(s1, q)), lh: Math.max(dist(o, s1), dist(s0, q)), group }); t++; continue; }
      const l = [dist(A[1], A[2]), dist(A[2], A[0]), dist(A[0], A[1])], o = l.indexOf(Math.max(...l)); // 單個三角形：最大的角放原點
      charts.push({ t, k: [o, (o + 1) % 3, (o + 2) % 3], t2: -1, k2: null, lw: l[(o + 2) % 3], lh: l[(o + 1) % 3], group });
    }
  });
  const spread = v => { v = (v | (v << 8)) & 0x00ff00ff; v = (v | (v << 4)) & 0x0f0f0f0f; v = (v | (v << 2)) & 0x33333333; return (v | (v << 1)) & 0x55555555; }; for (const c of charts) { const p = P(c.t, 0); c.m = spread(Math.max(0, p[0] / 2) | 0) | spread(Math.max(0, p[2] / 2) | 0) << 1; }
  // 最多一格 4 點：小面最後只留四個角（光存在頂點），大面的光影圖也夠細；小地圖以前會塞到一格 16 點，白算
  const plan = d => { // 層架排版：高的先放；放得下就回每塊的位置
    for (const c of charts) { const s = infos[c.group].leaf ? 0.6 : 1; c.w = Math.min(200, Math.max(1, Math.round(c.lw * d * s))); c.h = Math.min(200, Math.max(1, Math.round(c.lh * d * s))); }
    const list = [...charts].sort((a, b) => b.h - a.h || a.m - b.m); // 同高度照地圖位置排：畫面上相鄰的牆，在圖上也相鄰（顯示卡快取才吃得到）
    let x = 0, y = 0, row = 0; for (const c of list) { if (x + c.w + 1 > size) { x = 0; y += row; row = 0; } c.x = x; c.y = y; x += c.w + 1; row = Math.max(row, c.h + 1); } return y + row;
  };
  let lo = 0.5, hi = 4; if (density) { lo = density; plan(lo); } else for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (plan(m) <= size) lo = m; else hi = m; }
  const rows = plan(lo); if (rows > size) throw new Error(`光影圖放不下：${rows} > ${size}`);
  const uv = new Uint16Array(buffer.length / 9 * 2), put = (t, k, x, y) => { uv[(t * 3 + k) * 2] = x; uv[(t * 3 + k) * 2 + 1] = y; };
  for (const c of charts) { put(c.t, c.k[0], c.x, c.y); put(c.t, c.k[1], c.x + c.w, c.y); put(c.t, c.k[2], c.x, c.y + c.h); if (c.t2 >= 0) { put(c.t2, c.k2[0], c.x + c.w, c.y + c.h); put(c.t2, c.k2[1], c.x, c.y + c.h); put(c.t2, c.k2[2], c.x + c.w, c.y); } }
  return { charts, uv, size, rows, density: lo, tris: n, texels: charts.reduce((s, c) => s + (c.w + 1) * (c.h + 1), 0) };
}
// 平滑法線：原廠圓頂、水晶是一片一片的平面法線，強光下稜面很明顯。同一點上、夾角小於 60 度的面依面積平均（方正的牆角維持銳利）；
// side：每塊朝外的那一面。回每個頂點一個朝外的法線。
export function smoothNormals(buffer, charts, side, cosine = 0.5) {
  const nt = buffer.length / 27, face = new Float32Array(nt * 3), out = new Float32Array(nt * 9), sign = new Int8Array(nt).fill(1), map = new Map(), key = v => `${Math.round(buffer[v] * 50)},${Math.round(buffer[v + 1] * 50)},${Math.round(buffer[v + 2] * 50)}`;
  const cross = t => { const o = t * 27, a = buffer[o + 9] - buffer[o], b = buffer[o + 10] - buffer[o + 1], c = buffer[o + 11] - buffer[o + 2], d = buffer[o + 18] - buffer[o], e = buffer[o + 19] - buffer[o + 1], f = buffer[o + 20] - buffer[o + 2]; return [b * f - c * e, c * d - a * f, a * e - b * d]; };
  charts.forEach((c, i) => { const g = cross(c.t); sign[c.t] = side[i]; if (c.t2 >= 0) { const h = cross(c.t2); sign[c.t2] = g[0] * h[0] + g[1] * h[1] + g[2] * h[2] < 0 ? -side[i] : side[i]; } });
  for (let t = 0; t < nt; t++) { const g = cross(t); for (let a = 0; a < 3; a++) face[t * 3 + a] = g[a] * sign[t]; for (let k = 0; k < 3; k++) { const q = key(t * 27 + k * 9), l = map.get(q); if (l) l.push(t); else map.set(q, [t]); } }
  for (let t = 0; t < nt; t++) { const fx = face[t * 3], fy = face[t * 3 + 1], fz = face[t * 3 + 2], fl = Math.hypot(fx, fy, fz) || 1;
    for (let k = 0; k < 3; k++) { let x = 0, y = 0, z = 0; const l = map.get(key(t * 27 + k * 9)); if (l.length < 200) for (const u of l) { const a = face[u * 3], b = face[u * 3 + 1], c = face[u * 3 + 2], n = Math.hypot(a, b, c) || 1; if ((a * fx + b * fy + c * fz) / (n * fl) > cosine) { x += a; y += b; z += c; } } const n = Math.hypot(x, y, z); out.set(n > 1e-9 ? [x / n, y / n, z / n] : [fx / fl, fy / fl, fz / fl], t * 9 + k * 3); } }
  return out;
}
// 每塊的取樣點：位置、法線、面法線。side：每塊朝哪一面（+1／−1，先用光線量哪一面開闊）。smooth：smoothNormals 的結果（沒給就用原廠頂點法線）。回 Float32Array（每點 12 個：xyz、旗標；法線、0；面法線、0）
export function chartPoints(buffer, list, infos, side, center = false, smooth = null) {
  if (center === true) center = [0.33, 0.33]; // center：每塊只取一點（塊裡的位置）
  const count = center ? list.length : list.reduce((s, c) => s + (c.w + 1) * (c.h + 1), 0), out = new Float32Array(count * 12), at = new Uint32Array(center ? 0 : count); let n = 0;
  const V = (t, k, o) => { const s = t * 27 + k * 9 + o; return [buffer[s], buffer[s + 1], buffer[s + 2]]; };
  for (let ci = 0; ci < list.length; ci++) {
    const c = list[ci], A = c.k.map(k => V(c.t, k, 0)), SN = (t, k) => [smooth[t * 9 + k * 3], smooth[t * 9 + k * 3 + 1], smooth[t * 9 + k * 3 + 2]], NA = c.k.map(k => (smooth ? SN(c.t, k) : V(c.t, k, 3))), B = c.t2 >= 0 ? c.k2.map(k => V(c.t2, k, 0)) : null, NB = B ? c.k2.map(k => (smooth ? SN(c.t2, k) : V(c.t2, k, 3))) : null;
    const g = (p, q, r) => { const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]], x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(x[0], x[1], x[2]) || 1; return [x[0] / l, x[1] / l, x[2] / l]; };
    const ga = g(...A), gb0 = B ? g(...B) : ga, flipB = ga[0] * gb0[0] + ga[1] * gb0[1] + ga[2] * gb0[2] < 0 ? -1 : 1, gb = gb0.map(x => x * flipB), s = side ? side[ci] : 1;
    const mid = [0, 1, 2].map(a => (A[1][a] + A[2][a]) / 2), leaf = infos[c.group].leaf ? 1 : 0; // 對角線中點＝塊的中心
    for (let j = 0; j <= (center ? 0 : c.h); j++) for (let i = 0; i <= (center ? 0 : c.w); i++) {
      let u = center ? center[0] : i / c.w, v = center ? center[1] : j / c.h, X, N, G; if (!B && u + v > 1) { const k = (u + v - 1) / 2; u -= k; v -= k; } // 單個三角形的另一半：貼著斜邊
      if (u + v <= 1 || !B) { X = A; N = NA; G = ga; } else { u = 1 - u; v = 1 - v; X = B; N = NB; G = gb; } // B 的順序 [對角, s1, s0]
      const w = 1 - u - v, o = n * 12;
      let px = X[0][0] * w + X[1][0] * u + X[2][0] * v, py = X[0][1] * w + X[1][1] * u + X[2][1] * v, pz = X[0][2] * w + X[1][2] * u + X[2][2] * v;
      let nx = N[0][0] * w + N[1][0] * u + N[2][0] * v, ny = N[0][1] * w + N[1][1] * u + N[2][1] * v, nz = N[0][2] * w + N[1][2] * u + N[2][2] * v; const l = Math.hypot(nx, ny, nz), d = l > 0.1 ? (nx * G[0] + ny * G[1] + nz * G[2]) / l : 0;
      if (Math.abs(d) < 0.35) { nx = G[0] * s; ny = G[1] * s; nz = G[2] * s; } else { const q = (d < 0 ? -s : s) / l; nx *= q; ny *= q; nz *= q; } // 原廠法線方向不一定朝外：用幾何面決定正反
      const dx = mid[0] - px, dy = mid[1] - py, dz = mid[2] - pz, dl = Math.hypot(dx, dy, dz), k = dl > 1e-5 ? Math.min(0.04, dl * 0.2) / dl : 0; px += dx * k; py += dy * k; pz += dz * k; // 往塊中心縮一點：不要剛好落在別的面的接縫上
      out[o] = px; out[o + 1] = py; out[o + 2] = pz; out[o + 3] = leaf; out[o + 4] = nx; out[o + 5] = ny; out[o + 6] = nz; out[o + 7] = 0; out[o + 8] = G[0] * s; out[o + 9] = G[1] * s; out[o + 10] = G[2] * s; if (!center) at[n] = (c.y + j) * 65536 + c.x + i; n++;
    }
  }
  return { pts: out, at };
}
// 地面取樣格：每個點的高度與法線（俯視圖，第 0 列＝z 最小）；沒有地面的點 NaN
export function groundGrid(mesh, [W, H], res) {
  const y = new Float32Array(res * res).fill(NaN), nx = new Float32Array(res * res), nz = new Float32Array(res * res), kx = res / W, kz = res / H;
  for (let s = 0; s < mesh.length; s += 36) {
    const ax = mesh[s] * kx, az = mesh[s + 2] * kz, bx = mesh[s + 12] * kx, bz = mesh[s + 14] * kz, cx = mesh[s + 24] * kx, cz = mesh[s + 26] * kz, det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az); if (Math.abs(det) < 1e-6) continue; // 崖壁
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(res - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)), z0 = Math.max(0, Math.ceil(Math.min(az, bz, cz) - 0.5)), z1 = Math.min(res - 1, Math.floor(Math.max(az, bz, cz) - 0.5));
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) { const px = i + 0.5 - ax, pz = j + 0.5 - az, u = (px * (cz - az) - (cx - ax) * pz) / det, v = ((bx - ax) * pz - px * (bz - az)) / det; if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue; const w = 1 - u - v, k = j * res + i;
      y[k] = mesh[s + 1] * w + mesh[s + 13] * u + mesh[s + 25] * v; const a = mesh[s + 3] * w + mesh[s + 15] * u + mesh[s + 27] * v, b = mesh[s + 4] * w + mesh[s + 16] * u + mesh[s + 28] * v, c = mesh[s + 5] * w + mesh[s + 17] * u + mesh[s + 29] * v, q = (b > 0 ? -1 : 1) / (Math.hypot(a, b, c) || 1); nx[k] = a * q; nz[k] = c * q; }
  }
  return { y, nx, nz, res };
}

// ---- 路徑追蹤 ----
const WGSL = /* wgsl */`
struct P { base: u32, count: u32, spp: u32, start: u32, sun: vec4f, size: vec4f, opt: vec4f, k: vec4f, top: vec4f };
@group(0) @binding(0) var<storage, read> nodes: array<vec4u>;
@group(0) @binding(1) var<storage, read> tris: array<vec4f>;
@group(0) @binding(2) var<storage, read> tuv: array<vec4f>;
@group(0) @binding(3) var<storage, read> mats: array<vec4u>;
@group(0) @binding(4) var<storage, read> texels: array<u32>;
@group(0) @binding(5) var<storage, read> lamps: array<vec4f>;
@group(0) @binding(6) var<storage, read> pts: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> outb: array<u32>;
@group(0) @binding(8) var<uniform> U: P;
struct Hit { t: f32, tri: u32, u: f32, v: f32 };
fn add(i: u32, v: f32) { outb[i] = bitcast<u32>(bitcast<f32>(outb[i]) + v); }
fn add3(i: u32, v: vec3f) { add(i, v.x); add(i + 1u, v.y); add(i + 2u, v.z); }
fn texelAt(tri: u32, u: f32, v: f32) -> vec4f {
  let a = tuv[tri * 2u]; let b = tuv[tri * 2u + 1u]; let uv = a.xy * (1.0 - u - v) + a.zw * u + b.xy * v; let m = mats[u32(b.z)];
  let x = u32(clamp(uv.x * f32(m.y), 0.0, f32(m.y) - 1.0)); let y = u32(clamp(uv.y * f32(m.z), 0.0, f32(m.z) - 1.0)); return unpack4x8unorm(texels[m.x + y * m.y + x]);
}
fn flagsOf(tri: u32) -> u32 { return mats[u32(tuv[tri * 2u + 1u].z)].w; }
fn leafTest(first: u32, cnt: u32, o: vec3f, d: vec3f, h: ptr<function, Hit>, any: bool) {
  for (var i = first; i < first + cnt; i++) {
    let A = tris[i * 3u].xyz; let e1 = tris[i * 3u + 1u].xyz; let e2 = tris[i * 3u + 2u].xyz;
    let p = cross(d, e2); let det = dot(e1, p); if (abs(det) < 1e-9) { continue; } let inv = 1.0 / det; let s = o - A; let u = dot(s, p) * inv; if (u < 0.0 || u > 1.0) { continue; }
    let q = cross(s, e1); let v = dot(d, q) * inv; if (v < 0.0 || u + v > 1.0) { continue; } let t = dot(e2, q) * inv; if (t <= 1e-3 || t >= (*h).t) { continue; }
    if ((flagsOf(i) & 1u) != 0u && texelAt(i, u, v).a < 0.5) { continue; } // 透空的貼圖：洞讓光過
    *h = Hit(t, i, u, v); if (any) { return; }
  }
}
fn trace(o: vec3f, d0: vec3f, tmax: f32, any: bool) -> Hit {
  let d = select(d0, vec3f(1e-7), abs(d0) < vec3f(1e-7)); let inv = 1.0 / d; var h = Hit(tmax, 0xffffffffu, 0.0, 0.0); var stack: array<u32, 40>; var sp = 0; var cur = 0u;
  loop {
    let a = nodes[cur * 4u]; let b = nodes[cur * 4u + 1u]; let c = nodes[cur * 4u + 2u]; let e = nodes[cur * 4u + 3u];
    let p0 = (bitcast<vec3f>(a.xyz) - o) * inv; let p1 = (bitcast<vec3f>(b.xyz) - o) * inv; let q0 = (bitcast<vec3f>(c.xyz) - o) * inv; let q1 = (bitcast<vec3f>(e.xyz) - o) * inv;
    let l0 = min(p0, p1); let l1 = max(p0, p1); let r0 = min(q0, q1); let r1 = max(q0, q1);
    let nA = max(max(l0.x, l0.y), max(l0.z, 0.0)); let fA = min(min(l1.x, l1.y), min(l1.z, h.t)); let nB = max(max(r0.x, r0.y), max(r0.z, 0.0)); let fB = min(min(r1.x, r1.y), min(r1.z, h.t));
    var hA = nA <= fA; var hB = nB <= fB;
    if (hA && b.w > 0u) { leafTest(a.w, b.w, o, d, &h, any); hA = false; if (any && h.tri != 0xffffffffu) { return h; } }
    if (hB && e.w > 0u) { leafTest(c.w, e.w, o, d, &h, any); hB = false; if (any && h.tri != 0xffffffffu) { return h; } }
    if (hA && hB) { let near = nA <= nB; stack[sp] = select(a.w, c.w, near); sp++; cur = select(c.w, a.w, near); }
    else if (hA) { cur = a.w; } else if (hB) { cur = c.w; } else { if (sp == 0) { break; } sp--; cur = stack[sp]; }
  }
  return h;
}
fn hash(x: u32) -> u32 { var s = x * 747796405u + 2891336453u; let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
var<private> seed: u32;
fn rnd() -> f32 { seed = hash(seed); return f32(seed >> 8u) / 16777216.0; }
fn basis(n: vec3f) -> mat3x3f { let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let b = n.x * n.y * a; return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n); }
fn cosine(n: vec3f, r: vec2f) -> vec3f { let q = sqrt(r.x); let a = 6.2831853 * r.y; return normalize(basis(n) * vec3f(q * cos(a), q * sin(a), sqrt(max(0.0, 1.0 - r.x)))); }
fn sunDir(r: vec2f) -> vec3f { let q = sqrt(r.x) * U.sun.w; let a = 6.2831853 * r.y; return normalize(basis(U.sun.xyz) * vec3f(q * cos(a), q * sin(a), 1.0)); }
fn arcDir(tau: f32) -> vec3f { let a = 3.14159265 * tau; return cos(a) * vec3f(1.0, 0.0, 0.0) + sin(a) * U.top.xyz; } // 太陽的大圓（top＝最高點的方向）
fn wide(l: vec3f) -> vec3f { let q = sqrt(rnd()) * U.sun.w; let a = 6.2831853 * rnd(); return normalize(basis(l) * vec3f(q * cos(a), q * sin(a), 1.0)); } // 太陽有大小：影子越遠越軟
fn sky(d: vec3f) -> f32 { return select(U.opt.y, 1.0, d.y < 0.0); } // y 向上是負；往下漏出地圖邊的給一點地面回光
fn clear(o: vec3f, d: vec3f, t: f32) -> f32 { return select(0.0, 1.0, trace(o, d, t, true).tri == 0xffffffffu); }
// 燈：每 8 格一區先分好哪些燈照得到（幾百盞窗光也不用每次全部問一遍）。分兩組：a＝夜裡才亮的（路燈、壁燈、窗），b＝原廠整天亮著的彩色光池（RSW 光源；rgb 的 w 是負的）。
struct Two { a: vec3f, b: vec3f };
// 衰減同遊戲 (1-d²/r²)²（odin-gfx-glsl.mjs g211Lights），加上朝向與遮擋；燈自己的模型（離燈心 lampSkip 以內）不擋
fn lampAt(p: vec3f, n: vec3f, leaf: bool, all: bool) -> Two {
  var s = Two(vec3f(0.0), vec3f(0.0)); let cnt = u32(U.opt.w); let gw = u32(U.k.w); let gh = u32(U.size.z); if (cnt == 0u) { return s; }
  let cx = min(gw - 1u, u32(max(0.0, p.x / 8.0))); let cz = min(gh - 1u, u32(max(0.0, p.z / 8.0))); let cell = lamps[cnt * 2u + cz * gw + cx]; let first = u32(cell.x); let list = cnt * 2u + gw * gh;
  var pick = 0xffffffffu; var sum = 0.0;
  for (var j = first; j < first + u32(cell.y); j++) {
    let i = u32(lamps[list + (j >> 2u)][j & 3u]); let L = lamps[i * 2u]; let v = L.xyz - p; let d2 = dot(v, v); let r = L.w; if (d2 >= r * r) { continue; } let a = 1.0 - d2 / (r * r); let w = a * a * abs(lamps[i * 2u + 1u].w);
    if (!all) { sum += w; if (rnd() * sum < w) { pick = i; } continue; }
    let c = oneLamp(i, p, n, leaf); if (lamps[i * 2u + 1u].w < 0.0) { s.b += c; } else { s.a += c; }
  }
  if (!all && pick != 0xffffffffu) { let L = lamps[pick * 2u]; let v = L.xyz - p; let a = 1.0 - dot(v, v) / (L.w * L.w); let c = oneLamp(pick, p, n, leaf) * sum / max(a * a * abs(lamps[pick * 2u + 1u].w), 1e-5); if (lamps[pick * 2u + 1u].w < 0.0) { s.b = c; } else { s.a = c; } }
  return s;
}
fn oneLamp(i: u32, p: vec3f, n: vec3f, leaf: bool) -> vec3f {
  let L = lamps[i * 2u]; let C = lamps[i * 2u + 1u]; let j = (vec3f(rnd(), rnd(), rnd()) - 0.5) * 0.7; let v = L.xyz + j - p; let d = length(v); let w = v / max(d, 1e-4); let a = max(0.0, 1.0 - d * d / (L.w * L.w));
  var nl = dot(n, w); nl = select(max(0.0, (nl + 0.25) / 1.25), 0.5 + 0.3 * abs(nl), leaf); if (nl <= 0.0 || a <= 0.0) { return vec3f(0.0); }
  return C.rgb * (a * a * nl * clear(p, w, max(0.01, d - U.k.x)));
}
@compute @workgroup_size(64) fn gather(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x; if (i >= U.count) { return; } let p0 = pts[i * 3u]; if (p0.w < 0.0) { return; }
  let leaf = p0.w > 0.5; let n0 = pts[i * 3u + 1u].xyz; let g0 = pts[i * 3u + 2u].xyz; let h0 = hash((U.base + i) * 9781u + 7u); let h1 = hash(h0 + 77u); let c = vec4f(f32(h0 & 0xffffu), f32(h0 >> 16u), f32(h1 & 0xffffu), f32(h1 >> 16u)) / 65536.0;
  var skyC = vec3f(0.0); var bounce: array<vec3f, 8>; var la = vec3f(0.0); var lb = vec3f(0.0); var near = 0.0; let eps = U.opt.x; let bmax = u32(U.opt.z);
  for (var s = 0u; s < U.spp; s++) {
    let k = f32(U.start + s); seed = hash(h1 ^ ((U.start + s) * 26699u)); let r = fract(c.xy + k * vec2f(0.7548776662, 0.5698402909)); let q = fract(c.zw + k * vec2f(0.7548776662, 0.5698402909));
    var n = n0; if (leaf && ((U.start + s) & 1u) == 1u) { n = -n0; } let o0 = p0.xyz + n * eps;
    if (((U.start + s) & 3u) == 0u) { let q = lampAt(o0, n, leaf, true); la += 4.0 * q.a; lb += 4.0 * q.b; } // 每 4 次取樣算一次（影子邊緣夠細）
    var o = o0; var d = cosine(n, r); if (!leaf) { let k = dot(d, g0); if (k < 0.0) { d -= 2.0 * k * g0; } } var T = vec3f(1.0); // 平滑法線可能讓光線鑽進自己這一面：翻回外面
    for (var b = 0u; b < bmax; b++) {
      let h = trace(o, d, 1e5, false); if (h.tri == 0xffffffffu) { skyC += T * sky(d); break; } if (b == 0u && h.t < 0.25) { near += 1.0; }
      let f = flagsOf(h.tri); let hl = (f & 4u) != 0u; var alb = texelAt(h.tri, h.u, h.v).rgb; alb = pow(alb, vec3f(U.k.y)); T *= alb * U.k.z;
      var gn = normalize(cross(tris[h.tri * 3u + 1u].xyz, tris[h.tri * 3u + 2u].xyz)); if (dot(gn, d) > 0.0) { gn = -gn; } let p = o + d * h.t + gn * eps;
      let j = (U.start + s) & 7u; let l = arcDir(0.03 + (f32(j) + rnd() - 0.5) * 0.1342857); let nl = select(dot(gn, l), 0.45 + 0.4 * abs(dot(gn, l)), hl); if (nl > 0.0) { let on = select(p, o + d * h.t + l * eps * 2.0, hl); bounce[j] += T * (nl * clear(on, l, 1e5) * 8.0); } // 8 個時刻輪流抽，各記各的
      { let q = lampAt(p, gn, hl, false); la += T * q.a; lb += T * q.b; }
      if (hl && rnd() < 0.5) { gn = -gn; } o = o + d * h.t + gn * eps; d = cosine(gn, vec2f(rnd(), rnd())); if (max(T.x, max(T.y, T.z)) < 0.02) { break; }
    }
  }
  let o = i * 36u; for (var j = 0u; j < 8u; j++) { add3(o + j * 3u, bounce[j]); } add3(o + 24u, skyC); add(o + 27u, near); add3(o + 28u, la); add3(o + 32u, lb);
}
// 日照表：τ 分 96 格，每格射 3 條（太陽圓面＋格內時間都抖一下），存「曬得到幾成」一個 byte
@compute @workgroup_size(64) fn profile(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x; if (i >= U.count) { return; } let p0 = pts[i * 3u]; if (p0.w < 0.0) { return; } let leaf = p0.w > 0.5; let n = pts[i * 3u + 1u].xyz; seed = hash((U.base + i) * 40503u + U.start * 977u);
  for (var j = U.start; j < U.start + U.spp; j++) { var c = 0.0; for (var r = 0u; r < 3u; r++) { let l = wide(arcDir((f32(j) + (f32(r) + rnd()) / 3.0) / 96.0)); let k = dot(n, l); if (k <= 0.0 && !leaf) { continue; } c += clear(p0.xyz + n * U.opt.x * select(1.0, sign(k), leaf), l, 1e5); }
    outb[i * 24u + (j >> 2u)] |= u32(c / 3.0 * 255.0 + 0.5) << ((j & 3u) * 8u); }
}
@compute @workgroup_size(64) fn sides(@builtin(global_invocation_id) g: vec3u) { // 每塊哪一面開闊：兩面各射一把，記「看得到天的比例」與平均距離
  let i = g.x; if (i >= U.count) { return; } let p = pts[i * 3u].xyz; let n = pts[i * 3u + 1u].xyz; seed = hash((U.base + i) * 131u + U.start); var a = vec4f(0.0);
  for (var s = 0u; s < U.spp; s++) { let r = vec2f(rnd(), rnd()); for (var k = 0; k < 2; k++) { let m = select(n, -n, k == 1); let d = cosine(m, r); let h = trace(p + m * U.opt.x, d, 60.0, false); let open = select(0.0, 1.0, h.tri == 0xffffffffu && d.y < 0.0); a[k] += open; a[k + 2] += min(h.t, 60.0) / 60.0; } }
  for (var k = 0u; k < 4u; k++) { add(i * 4u + k, a[k]); }
}
@compute @workgroup_size(64) fn outer(@builtin(global_invocation_id) g: vec3u) { // 每片哪一側是外面（sidesOf）：兩側各往外彈，最多 8 下，走得到天空的比例；牆裡的空心、貼在一起的縫走不出來。後兩格＝第一下就看到天
  let i = g.x; if (i >= U.count) { return; } let p = pts[i * 3u].xyz; let n = pts[i * 3u + 1u].xyz;
  for (var s = U.start; s < U.start + U.spp; s++) { seed = hash((U.base + i) * 131u + s * 7919u);
    for (var k = 0u; k < 2u; k++) { var m = select(n, -n, k == 1u); var o = p + m * U.opt.x;
      for (var b = 0u; b < 8u; b++) { let d = cosine(m, vec2f(rnd(), rnd())); let h = trace(o, d, 1e5, false);
        if (h.tri == 0xffffffffu) { if (d.y < 0.0) { add(i * 4u + k, 1.0); if (b == 0u) { add(i * 4u + 2u + k, 1.0); } } break; }
        var q = normalize(cross(tris[h.tri * 3u + 1u].xyz, tris[h.tri * 3u + 2u].xyz)); if (dot(q, d) > 0.0) { q = -q; } o = o + d * h.t + q * U.opt.x; m = q; } } }
}
`;

// 備料（處理器）：場景 → 顯示卡直接吃的緩衝（格式見 FORMAT.md 第二節）；燈每 8 格一區先分好
export function buffersOf(scene, lamps = []) {
  const T = trianglesOf(scene), bvh = buildBvh(T.pos), tri = new Float32Array(T.n * 12), tuv = new Float32Array(T.n * 8);
  for (let k = 0; k < T.n; k++) { const i = bvh.order[k], p = i * 9, o = k * 12; for (let a = 0; a < 3; a++) { tri[o + a] = T.pos[p + a]; tri[o + 4 + a] = T.pos[p + 3 + a] - T.pos[p + a]; tri[o + 8 + a] = T.pos[p + 6 + a] - T.pos[p + a]; } tuv.set(T.uv.subarray(i * 6, i * 6 + 6), k * 8); tuv[k * 8 + 6] = T.mat[i]; }
  const gw = Math.ceil(scene.size[0] / 8), gh = Math.ceil(scene.size[1] / 8), cells = Array.from({ length: gw * gh }, () => []); lamps.forEach((l, i) => { for (let z = Math.max(0, Math.floor((l[2] - l[3]) / 8)); z <= Math.min(gh - 1, Math.floor((l[2] + l[3]) / 8)); z++) for (let x = Math.max(0, Math.floor((l[0] - l[3]) / 8)); x <= Math.min(gw - 1, Math.floor((l[0] + l[3]) / 8)); x++) cells[z * gw + x].push(i); });
  const total = cells.reduce((k, c) => k + c.length, 0), lampData = new Float32Array(lamps.length * 8 + gw * gh * 4 + Math.max(4, Math.ceil(total / 4) * 4)); lamps.forEach((l, i) => lampData.set([l[0], l[1], l[2], l[3], l[4], l[5], l[6], (l[4] + l[5] + l[6]) / 3 * (l[7] ? -1 : 1)], i * 8)); // 第 8 格＝1：整天亮的那一組
  { let o = 0; cells.forEach((c, i) => { lampData.set([o, c.length], lamps.length * 8 + i * 4); for (const k of c) lampData[lamps.length * 8 + gw * gh * 4 + o++] = k; }); }
  return { nodes: bvh.nodes, tris: tri, tuv, mats: scene.mats, texels: scene.texels, lamps: lampData, meta: { size: scene.size, sun: scene.sun, lamps: lamps.length, gw, gh, tris: T.n, depth: bvh.depth } };
}
export const createTracer = (scene, { lamps = [], ...opt } = {}) => openTracer(buffersOf(scene, lamps), opt);
// 算光：只吃緩衝，不需要原廠程式
export async function openTracer(buffers, { coneDeg = 1.2, bounces = 4, albedoPow = 1.6, albedoGain = 1, lampSkip = 1.1, top = [0, -0.905, -0.4254] } = {}) { // top：太陽最高點的方向（gameSun 正午）
  const { meta } = buffers, adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }); if (!adapter) throw new Error('沒有 WebGPU');
  const lim = adapter.limits, device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize, maxBufferSize: lim.maxBufferSize, maxStorageBuffersPerShaderStage: 8 } }); let lost = null; device.lost.then(i => { lost = i.message || i.reason; });
  const S = GPUBufferUsage, make = (data, usage = S.STORAGE) => { const b = device.createBuffer({ size: Math.max(16, data.byteLength + 3 & ~3), usage: usage | S.COPY_DST }); device.queue.writeBuffer(b, 0, data); return b; };
  const fixed = ['nodes', 'tris', 'tuv', 'mats', 'texels', 'lamps'].map(k => make(buffers[k])), ubo = device.createBuffer({ size: 96, usage: S.UNIFORM | S.COPY_DST });
  device.pushErrorScope('validation'); const module = device.createShaderModule({ code: WGSL }), info = await module.getCompilationInfo(), bad = info.messages.filter(m => m.type === 'error'); if (bad.length) throw new Error(bad.map(m => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  const layout = device.createBindGroupLayout({ entries: Array.from({ length: 9 }, (_, i) => ({ binding: i, visibility: GPUShaderStage.COMPUTE, buffer: { type: i === 8 ? 'uniform' : i === 7 ? 'storage' : 'read-only-storage' } })) }), pl = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipe = {}; for (const k of ['gather', 'sides', 'profile', 'outer']) pipe[k] = await device.createComputePipelineAsync({ layout: pl, compute: { module, entryPoint: k } }); const err = await device.popErrorScope(); if (err) throw new Error(err.message);
  // 一批點（≤ 一塊緩衝）跑 spp 次取樣，回平均；每次派工很短（目標 60 ms）：這張顯示卡大家共用，而且 Windows 對超過 2 秒的工作會重設驅動
  const learned = {}; // 每種工作上一次學到的每次派工取樣數
  const WORDS = { gather: 36, sides: 4, profile: 24, outer: 4 }; // 每點幾個 32 位元字：gather＝反彈 8×RGB、天光 RGB、貼近比例、夜裡的燈 RGB、（空）、整天亮的彩色光 RGB、（空）
  async function run(kind, pts, { spp, start = 0, base = 0, onStep = null } = {}) {
    const W = WORDS[kind] * 4; let per = learned[kind] ?? 1;
    const count = pts.length / 12, pb = make(pts), ob = device.createBuffer({ size: count * W, usage: S.STORAGE | S.COPY_SRC }), rb = device.createBuffer({ size: count * W, usage: S.MAP_READ | S.COPY_DST }), group = device.createBindGroup({ layout, entries: [...fixed, pb, ob, ubo].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    for (let s = 0; s < spp;) {
      const n = Math.min(per, spp - s), u = new ArrayBuffer(96); new Uint32Array(u, 0, 4).set([base, count, n, start + s]); new Float32Array(u, 16).set([...meta.sun, Math.tan(coneDeg * Math.PI / 180), ...meta.size, meta.gh, 0, 0.02, 0.3, bounces, meta.lamps, lampSkip, albedoPow, albedoGain, meta.gw, ...top, 0]);
      device.queue.writeBuffer(ubo, 0, u); const t = performance.now(), e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(pipe[kind]); p.setBindGroup(0, group); p.dispatchWorkgroups(Math.ceil(count / 64)); p.end(); device.queue.submit([e.finish()]); await device.queue.onSubmittedWorkDone(); if (lost) throw new Error(`顯示卡斷線：${lost}`);
      const ms = performance.now() - t; s += n; per = learned[kind] = Math.max(1, Math.min(32, Math.round(n * Math.min(2, 60 / Math.max(1, ms))))); onStep?.(s, ms);
    }
    const e = device.createCommandEncoder(); e.copyBufferToBuffer(ob, 0, rb, 0, count * W); device.queue.submit([e.finish()]); await rb.mapAsync(GPUMapMode.READ); const raw = rb.getMappedRange().slice(0); rb.unmap(); for (const b of [pb, ob, rb]) b.destroy(); if (kind === 'profile') return new Uint8Array(raw); const out = new Float32Array(raw); for (let i = 0; i < out.length; i++) out[i] /= spp; return out;
  }
  return { run, tris: meta.tris, bvh: { depth: meta.depth, nodes: buffers.nodes.length / 16 }, close: () => device.destroy() };
}

// 每一片牆哪一側是外面（光要算在那一側）。以前只看塊中心一點、第一下看到多少天，那一點剛好被擋就選錯邊（普隆德拉 3.3% 的牆面積算到牆裡，畫面上是一整片黑）。
// 現在每片 5 點、每點兩側各 32 條，往外彈最多 8 下、走得到天空才算外面：①兩側差超過 5%：走得出去那側。②差不多（旗子、招牌、葉片兩側都是外面；或整片被蓋住、兩側都走不出去）：第一下看到比較多天的那側。③還是一樣：原廠法線指的那側（普隆德拉 97.8%、洞穴 99.98% 和①一致），沒有法線就照面的繞向。平躺、原廠朝上的面例外，一律算上面：鏡頭永遠在上方；世界樹的蓮葉是一疊只差 0.1 格的薄片，下層的上面走不出去，以前就算到背面（12/29：一整塊直線邊的黑）。
const PICK = [[0.33, 0.33], [0.12, 0.12], [0.76, 0.12], [0.12, 0.76], [0.55, 0.3]], PROOF = [[0.22, 0.22], [0.6, 0.2], [0.2, 0.6], [0.45, 0.45]];
async function outerOf(tr, buffer, charts, infos, spots, base) {
  const n = charts.length, sum = new Float64Array(n * 4);
  for (let q = 0; q < spots.length; q++) { const p = chartPoints(buffer, charts, infos, null, spots[q]).pts; for (let o = 0; o < n; o += 65536) { const a = await tr.run('outer', p.subarray(o * 12, Math.min(n, o + 65536) * 12), { spp: 32, base: base + o + q * 1000003 }); for (let i = 0; i < a.length; i++) sum[o * 4 + i] += a[i] / spots.length; } }
  return sum;
}
const across = (buffer, c) => { const v = (t, k, a) => [0, 1, 2].map(j => buffer[t * 27 + k * 9 + a + j]), P = c.k.map(k => v(c.t, k, 0)), N = c.k.map(k => v(c.t, k, 3)), x = P[1].map((q, j) => q - P[0][j]), y = P[2].map((q, j) => q - P[0][j]), g = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]; return { area: Math.hypot(...g) / 2 * (c.t2 >= 0 ? 2 : 1), up: (N[0][1] + N[1][1] + N[2][1]) / 3 < -0.98, along: [0, 1, 2].reduce((t, j) => t + (N[0][j] + N[1][j] + N[2][j]) * g[j], 0) }; }; // 面積；原廠法線和面的繞向同不同邊
export async function sidesOf(tr, buffer, charts, infos) {
  const A = await outerOf(tr, buffer, charts, infos, PICK, 0); return Int8Array.from(charts, (c, i) => { const [f, b, f0, b0] = A.subarray(i * 4, i * 4 + 4), o = across(buffer, c); return o.up ? (o.along < 0 ? -1 : 1) : Math.abs(f - b) > 0.05 ? (f > b ? 1 : -1) : Math.abs(f0 - b0) > 0.03 ? (f0 > b0 ? 1 : -1) : o.along < 0 ? -1 : 1; });
}
// 自動檢查：換 4 個沒參與判斷的點、換一串亂數再彈一次。選的那側走不出去、另一側走得出去＝算到牆裡。回佔全部牆面積幾 %；超過 LIMIT 備料就要停
export const SIDE_LIMIT = 0.5;
export async function wrongSides(tr, buffer, charts, infos, side) {
  const V = await outerOf(tr, buffer, charts, infos, PROOF, 7e8); let all = 0, bad = 0; const worst = []; charts.forEach((c, i) => { const { area, up } = across(buffer, c), mine = V[i * 4 + (side[i] > 0 ? 0 : 1)], other = V[i * 4 + (side[i] > 0 ? 1 : 0)]; all += area; if (!up && mine < 0.02 && other > 0.1) { bad += area; worst.push([area, i]); } });
  return { percent: all ? 100 * bad / all : 0, count: worst.length, worst: worst.sort((a, b) => b[0] - a[0]).slice(0, 5).map(([a, i]) => ({ chart: i, area: +a.toFixed(1), at: [0, 1, 2].map(j => +buffer[charts[i].t * 27 + j].toFixed(1)) })) };
}

// ---- 匯出：把一張地圖變成「顯示卡直接吃」的緩衝（雲端用，cloud/bake.py 讀） ----
// 受光面＝模型全部頂點＋地面的崖壁（崖壁不能用俯視圖：同一個 xz 疊了整面牆，所以和建築一起排進光影圖）。
export function wallsOf(mesh) { const list = []; for (let s = 0; s < mesh.length; s += 36) { const ax = mesh[s], az = mesh[s + 2], det = (mesh[s + 12] - ax) * (mesh[s + 26] - az) - (mesh[s + 24] - ax) * (mesh[s + 14] - az); if (Math.abs(det) < 1e-6) list.push(s / 36); } return list; }
export function cellsOf(mesh, gw, gh) { // 每個地面格四角（(0,0)(1,0)(0,1)(1,1)）的高度＋法線；沒有地面＝NaN。照位置認角（兩種對角線切法都對）
  const out = new Float32Array(gw * gh * 16).fill(NaN);
  for (let s = 0; s + 72 <= mesh.length; s += 36) { const det = (mesh[s + 12] - mesh[s]) * (mesh[s + 26] - mesh[s + 2]) - (mesh[s + 24] - mesh[s]) * (mesh[s + 14] - mesh[s + 2]); if (Math.abs(det) < 1e-6) continue; const o = (Math.round(mesh[s + 2] / 2) * gw + Math.round(mesh[s] / 2)) * 16; for (let v = 0; v < 6; v++) { const q = s + v * 12, c = (mesh[q] > mesh[s] ? 1 : 0) + (mesh[q + 2] > mesh[s + 2] ? 2 : 0); out[o + c] = mesh[q + 1]; out.set(mesh.subarray(q + 3, q + 6), o + 4 + c * 3); } s += 36; }
  return out;
}
export function packMap(scene, { atlas = 2048 } = {}) {
  const T = trianglesOf(scene), bvh = buildBvh(T.pos), tris = new Float32Array(T.n * 12), tuv = new Float32Array(T.n * 8);
  for (let k = 0; k < T.n; k++) { const i = bvh.order[k], p = i * 9, o = k * 12; for (let a = 0; a < 3; a++) { tris[o + a] = T.pos[p + a]; tris[o + 4 + a] = T.pos[p + 3 + a] - T.pos[p + a]; tris[o + 8 + a] = T.pos[p + 6 + a] - T.pos[p + a]; } tuv.set(T.uv.subarray(i * 6, i * 6 + 6), k * 8); tuv[k * 8 + 6] = T.mat[i]; }
  const g = scene.ground.mesh, m = scene.models.buffer, walls = wallsOf(g), nm = m.length / 9, all = new Float32Array(m.length + walls.length * 27); all.set(m);
  walls.forEach((t, i) => { for (let k = 0; k < 3; k++) { const q = t * 36 + k * 12, o = m.length + i * 27 + k * 9; all.set(g.subarray(q, q + 8), o); all[o + 8] = 1; } });
  const infos = [...scene.models.infos, { vertOffset: nm, vertCount: walls.length * 3, leaf: false }], C = chartsOf(all, infos, { size: atlas }), charts = new Int32Array(C.charts.length * 13);
  C.charts.forEach((c, i) => charts.set([c.t, ...c.k, c.t2, ...(c.k2 ?? [0, 0, 0]), c.x, c.y, c.w, c.h, infos[c.group].leaf ? 1 : 0], i * 13));
  const n = all.length / 9, rpos = new Float32Array(n * 3), rnrm = new Int16Array(n * 3); for (let v = 0; v < n; v++) for (let a = 0; a < 3; a++) { rpos[v * 3 + a] = all[v * 9 + a]; rnrm[v * 3 + a] = Math.round(Math.max(-1, Math.min(1, all[v * 9 + 3 + a])) * 32767); }
  return { arrays: { nodes: bvh.nodes, tris, tuv, mats: scene.mats, texels: scene.texels, cells: cellsOf(g, scene.ground.width, scene.ground.height), rpos, rnrm, charts, uv2: C.uv, legacy: scene.flat.legacy, walls: new Uint32Array(walls) },
    meta: { v: 1, map: scene.map, size: scene.size, sun: scene.sun, ambient: [...scene.world.light.ambient], diffuse: [...scene.world.light.diffuse], tris: T.n, modelVerts: nm, groundVerts: g.length / 12, atlas: { size: C.size, rows: C.rows, density: C.density, charts: C.charts.length, texels: C.texels }, flat: scene.flat.n, bvhDepth: bvh.depth, names: scene.names, animated: scene.anim.length, crc: crcOf(m) } };
}
// 頂點順序的指紋：遊戲載圖後比一次，對不上（原廠檔換了）就不用新光影、照舊
export function crcOf(buffer) { const u = new Uint32Array(buffer.buffer, buffer.byteOffset, buffer.length); let h = 2166136261; for (let i = 0; i < u.length; i += 101) h = Math.imul(h ^ u[i], 16777619) >>> 0; return h; }

// 貼圖上標好會亮的框（glow：貼圖名 → [左, 上, 右, 下, 種類]，百分比）→ 世界座標的光源：框的中心在三角形裡就算一盞，往外 0.4 格。windows：暖黃；magic：取框裡貼圖自己的顏色。
export function glowLights(scene, glow, side, charts) {
  const m = scene.models.buffer, out = [], face = new Int8Array(m.length / 27).fill(1), S = String.fromCharCode(92), ko = t => ([...t].every(c => c.charCodeAt(0) < 256) ? new TextDecoder('euc-kr').decode(Uint8Array.from(t, c => c.charCodeAt(0))) : t), nameOf = i => ko(scene.names[i]).replaceAll(S, '/').toLowerCase(); // 原廠載入器把韓文檔名讀成 latin1，標記表是正常韓文；已經轉過的不會再轉
  charts.forEach((c, i) => { face[c.t] = side[i]; if (c.t2 >= 0) face[c.t2] = side[i]; });
  scene.models.infos.forEach((info, i) => { const list = glow[nameOf(i)]; if (!list) return; const [o, w, h] = [scene.mats[i * 4], scene.mats[i * 4 + 1], scene.mats[i * 4 + 2]];
    const color = b => { let r = 0, g = 0, l = 0; for (let y = Math.floor(b[1] / 100 * h); y < b[3] / 100 * h; y++) for (let x = Math.floor(b[0] / 100 * w); x < b[2] / 100 * w; x++) { const p = scene.texels[o + y * w + x]; r += p & 255; g += p >> 8 & 255; l += p >> 16 & 255; } const k = Math.max(r, g, l, 1); return [r / k, g / k, l / k]; };
    const boxes = list.map(b => ({ u: (b[0] + b[2]) / 200, v: (b[1] + b[3]) / 200, area: (b[2] - b[0]) * (b[3] - b[1]) / 1e4, kind: b[4], c: b[4] === 'magic' ? color(b).map(x => x * x * 0.55) : [1, 0.62, 0.3] }));
    for (let t = info.vertOffset / 3, e = t + info.vertCount / 3; t < e; t++) { const q = k => m.subarray((t * 3 + k) * 9, (t * 3 + k) * 9 + 9), A = q(0), B = q(1), C = q(2), d = (B[6] - A[6]) * (C[7] - A[7]) - (C[6] - A[6]) * (B[7] - A[7]); if (Math.abs(d) < 1e-7) continue;
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], nl = Math.hypot(...n), size = nl / 2 / (Math.abs(d) / 2); // 貼圖整張在世界裡多大
      for (const b of boxes) { const s = ((b.u - A[6]) * (C[7] - A[7]) - (C[6] - A[6]) * (b.v - A[7])) / d, r = ((B[6] - A[6]) * (b.v - A[7]) - (b.u - A[6]) * (B[7] - A[7])) / d; if (s < 0 || r < 0 || s + r > 1) continue;
        const area = b.area * size; if (area < 0.15) continue; const k = face[t] / (nl || 1) * 0.4, P = [0, 1, 2].map(a => A[a] + u[a] * s + v[a] * r + n[a] * k), big = Math.min(1.5, Math.sqrt(area)); out.push([...P, 4.5 + 2.5 * big, ...b.c.map(x => x * (0.35 + 0.35 * big)), 0]); } } });
  const keep = []; for (const l of out) if (!keep.some(k => (k[0] - l[0]) ** 2 + (k[1] - l[1]) ** 2 + (k[2] - l[2]) ** 2 < 0.8)) keep.push(l); return crowd(keep); // 兩面重疊的窗只算一盞
}
// 窗很多的房子（夢羅克一棟十幾扇）：每扇窗自己照樣亮，但照到街上的光疊起來會變一整片橘。8 格內超過 5 扇就把光收短（半徑往 4.5 格縮）、亮度小減：牆邊照樣暖，街心退成月光藍。
// 量過的地面燈光中位數：夢羅克 0.50→0.11，普隆德拉 0.12、吉芬 0.08→0.06，世界樹不變。[x, y, z, 半徑, r, g, b, 組]
export const crowd = (lights, most = 5, reach = 8, short = 4.5) => lights.map(l => { const n = lights.reduce((t, k) => t + ((k[0] - l[0]) ** 2 + (k[1] - l[1]) ** 2 + (k[2] - l[2]) ** 2 < reach * reach ? 1 : 0), 0), s = Math.min(1, most / n); return s === 1 ? l : [...l.slice(0, 3), short + (l[3] - short) * s, ...l.slice(4, 7).map(c => c * Math.sqrt(s)), ...l.slice(7)]; });
