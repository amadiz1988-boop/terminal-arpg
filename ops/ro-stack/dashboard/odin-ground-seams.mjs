// G8L-211 地磚接縫（使用者 12/25：南門地面看得到一格一格的直線）。原廠排地面時常把接不起來的小塊、轉 90 度的小塊並在一起（南門 29% 的格子邊），貼圖放大後更明顯。
// 做法（中控 12/25 定）：地面照舊畫、著色器一個字都不動；畫完在接不起來的邊上另外鋪一條 SEAMS.wide 格寬的窄條，貼隔壁那一格的貼圖再往這邊接下去的樣子（12/29：原本一律照鏡子翻過來，近看像墨漬對摺），
// 接下去會跑出貼圖的：這張圖的作者有拿它自己左右（上下）相接，就從另一頭接；都不行才照鏡子翻，而且淡得快一點。不改鋪到隔壁那一側：乘上去最多亮一倍，暗的那側補不到亮的，會留下硬縫（12/29）。
// 線上完全是隔壁的顏色、往格子裡淡到 0，兩邊就接得起來。只鋪其中一側（兩側各鋪一半試過：蓋到的螢幕多一倍，草地反而比較糊）。貼圖本來就接得起來的邊、有高低差（崖邊、台階）的邊、側牆都不鋪。只鋪主角四周 SEAMS.far 格，全部一筆畫完。
// 窄條不再算一次光：只算「隔壁的顏色÷自己的顏色」，乘在已經畫好的地面上，光影、雨濕、霧自然和地面一樣（照地面那套全部重算試過，貴一半以上）。
// 頂點不存：背景執行緒開圖時算一份表（一格 32 位元組，南門 1.3 MB，留在主程式的記憶體），主角走動、鏡頭轉動時挑出看得到的那兩三百條，一條 44 位元組送一次；整張圖的頂點都存要 3 MB 以上的顯示記憶體。
// 只給新貼圖用（?tex=old 什麼都不做）。量過離線先畫好：南門有 16,301 種組合，要 106 MB（只畫接縫那一條也要 20 MB；整張地面貼圖現在 1.7 MB）。
import { seesBall } from './odin-map-chunks.mjs';

const NL = JSON.parse('"\\n"');
export const SEAMS = Object.freeze({ wide: 0.11, far: 14, step: 0.5, layers: 8, words: 11 }); // wide：一條幾格寬；far：離主角幾格以內才鋪（最後 2 格淡掉）；step：兩格的邊差超過多少高度＝崖邊；layers：表疊幾層；words：送出去的一條幾個數
const PX = 1 / 258, u16 = x => Math.round(Math.min(1, Math.max(0, x)) * 65535);
// ground＝Legacy Loaders/Ground.js 讀好的那一份（tile.u1～v4 已換成圖集座標；角：1＝(x,y)、2＝(x+1,y)、3＝(x,y+1)、4＝(x+1,y+1)）
// 表：每層一格一個 32 位元，疊著放。0＝左 1、右 2、下 4、上 8（那一邊要鋪）、32 起每邊 3 位元（左右下上）：怎麼接（REACH）、16（這一格能融：貼圖沒有扭曲、三個角就能算出中間；不是地圖外的純黑地磚，同 odin-rbl-worker-loads.mjs markVoid）；
// 1～3＝角 1、2、3 的圖集座標（各 16＋16 位元）；4～7＝四個角的高度（float）
// 隔壁的貼圖怎麼接過來：0＝照鏡子、1＝直接接下去、2～5＝接下去但換到貼圖另一頭（u 加一張、u 減一張、v 加、v 減）
export const REACH = Object.freeze({ mirror: 0, on: 1, wrap: 2 });
const BACK = 0.35; // 換到貼圖另一頭接的（2～5）：作者拿它頭尾相接過，不代表兩頭的點真的對得上（12/29：gef_fild03 草地出現直縫）；交界線上仍用照鏡子的，往裡走到這條寬度的幾成才全部換成接下去的
export function groundSeams({ width: W, height: H, textures, tiles, surfaces }) {
  if (!tiles || !surfaces) return null; const cols = Math.round(Math.sqrt(textures.length)), rows = Math.ceil(Math.sqrt(textures.length)), N = W * H, out = new Uint32Array(N * SEAMS.layers), tall = new Float32Array(out.buffer);
  const hole = textures.map(n => /(^|[\\/])(backside|black)\.bmp\s*$/i.test(n)), top = i => tiles[surfaces[i].tile_up], flat = t => Math.abs(t.u1 + t.u4 - t.u2 - t.u3) * cols + Math.abs(t.v1 + t.v4 - t.v2 - t.v3) * rows < 0.01;
  const off = (a, b, n) => { const d = Math.abs(a - b) * n / (1 - 2 * PX); return Math.abs(d - Math.round(d)) > 0.008; }; // 差剛好一整張＝繞回來，也接得起來
  const near = (a, b, i, j) => a.texture === b.texture && !off(a[`u${i}`], b[`u${j}`], cols) && !off(a[`v${i}`], b[`v${j}`], rows);
  for (let i = 0; i < N; i++) { const t = top(i); if (!t) continue; out[i] = flat(t) && !hole[t.texture] ? 16 : 0; out[N + i] = u16(t.u1) | u16(t.v1) << 16; out[2 * N + i] = u16(t.u2) | u16(t.v2) << 16; out[3 * N + i] = u16(t.u3) | u16(t.v3) << 16; for (let k = 0; k < 4; k++) tall[(4 + k) * N + i] = surfaces[i].height[k]; }
  const loops = new Set(), local = (t, k) => [(t[`u${k}`] * cols - t.texture % cols - PX) / (1 - 2 * PX), (t[`v${k}`] * rows - Math.floor(t.texture / cols) - PX) / (1 - 2 * PX)]; // loops：作者拿它自己頭尾相接過的貼圖（那個方向可以接續）
  const reach = (t, from, far) => { let how = REACH.on; for (const [k, f] of [[from[0], far[0]], [from[1], far[1]]]) { const p = local(t, k), q = local(t, f); for (const n of [0, 1]) { const z = p[n] + (p[n] - q[n]) * SEAMS.wide; if (z > -0.004 && z < 1.004) continue; if (!loops.has(t.texture * 2 + n) || Math.abs(p[n] - Math.round(p[n])) > 0.008) return REACH.mirror; const w = REACH.wrap + n * 2 + (z > 1 ? 1 : 0); if (how !== REACH.on && how !== w) return REACH.mirror; how = w; } } return how; };
  const join = (i, j, [a, b], [c, d], mine, learn) => { // i 的角 a、b 貼著 j 的角 c、d；鋪在 i 這一側
    const s = top(i), t = top(j); if (learn && s?.texture !== t?.texture) return; const h = surfaces[i].height, g = surfaces[j].height; if (!s || !t || !(out[i] & out[j] & 16) || Math.abs(h[a - 1] - g[c - 1]) > SEAMS.step || Math.abs(h[b - 1] - g[d - 1]) > SEAMS.step) return;
    if (near(s, t, a, c) && near(s, t, b, d)) { if (learn) { if (Math.abs(s[`u${a}`] - t[`u${c}`]) * cols > 0.5) loops.add(s.texture * 2); if (Math.abs(s[`v${a}`] - t[`v${c}`]) * rows > 0.5) loops.add(s.texture * 2 + 1); } return; } if (learn) return;
    const how = reach(t, [c, d], [c === 1 && d === 3 ? 2 : 3, 4]); out[i] |= mine | how << 5 + 3 * Math.log2(mine);
  };
  for (const learn of [true, false]) for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { if (x + 1 < W) join(i, i + 1, [2, 4], [1, 3], 2, learn); if (y + 1 < H) join(i, i + W, [3, 4], [1, 2], 8, learn); }
  return out;
}

// 主角四周的窄條：編號＝第幾格 × 4 ＋哪一邊（左 0、右 1、下 2、上 3）。先左右、後上下：兩條交會的角落，疊的先後每一格都一樣。sees(第幾格)：鏡頭看不看得到。放進 list，回幾條。多挑兩格：主角走到下一格才重挑
export function stripsNear(flags, W, H, x, z, list, sees = () => true, far = SEAMS.far) {
  let n = 0; const y0 = Math.max(0, Math.floor(z - far - 1)), y1 = Math.min(H - 1, Math.floor(z + far + 1));
  for (const first of [0, 2]) for (let y = y0; y <= y1; y++) {
    const half = Math.sqrt(Math.max(0, (far + 2) ** 2 - (y + 0.5 - z) ** 2)), x1 = Math.min(W - 1, Math.floor(x + half));
    for (let i = y * W + Math.max(0, Math.floor(x - half)), end = y * W + x1; i <= end; i++) if (flags[i] >> first & 3 && sees(i)) for (let s = first; s < first + 2; s++) if (flags[i] >> s & 1) list[n++] = i * 4 + s;
  }
  return n;
}
export const MOST = (2 * SEAMS.far + 6) ** 2 * 2; // 一次最多幾條（一格最多兩邊）
// 挑好的編號 → 送出去的樣子：編號（第 24 位起 3 位元＝怎麼接；上下的窄條再加 2 位元＝這一格左、右也有鋪）、自己的角 1～3、隔壁的角 1～3、四個角的高度
export function packStrips(table, W, H, list, n, out) {
  const N = W * H, near = [-1, 1, -W, W]; let k = 0;
  for (let e = 0; e < n; e++) { const i = list[e] >> 2, o = i + near[list[e] & 3]; out[k++] = list[e] | (table[i] >> 5 + 3 * (list[e] & 3) & 7) << 24 | (list[e] & 2 ? table[i] & 3 : 0) << 27; for (let l = 1; l < 4; l++) out[k++] = table[l * N + i]; for (let l = 1; l < 4; l++) out[k++] = table[l * N + o]; for (let l = 4; l < 8; l++) out[k++] = table[l * N + i]; }
  return k;
}

// 一條 3 個三角形：沿邊走 a、往格子裡走 b；裡面那條線會碰到格子的對角線（角 2～角 3，odin-rbl-worker-loads.mjs clientCut），在那裡切開，才會貼在地面上
export const STRIP_INDEX = Uint16Array.of(0, 1, 2, 0, 2, 3, 3, 2, 4);
export const STRIP_VS = ['#version 300 es', 'precision highp float; precision highp int;',
  'in uint aStrip; in uvec3 aOwn, aNext; in vec4 aHigh; uniform vec4 uG211Seam; uniform float uShare; uniform int uWidth; uniform vec2 uTile; uniform mat4 uModelViewMat, uProjectionMat; out vec2 vOwn, vNext; out float vMix; out vec2 vCut; out vec3 vBack; // uTile：一張貼圖在圖集裡多大；uG211Seam：主角 x、z、鋪多遠、一條多寬（格）；uShare：鋪幾成（平衡器收的時候慢慢淡，不閃）；uWidth：這張圖一排幾格',
  'const vec3 T[5] = vec3[5](vec3(0, 0, 0), vec3(0, 1, 0), vec3(1, 1, 1), vec3(1, 0, 0), vec3(1, 1, 0)); // a、b、a 要不要減掉寬度',
  'vec2 at(uvec3 t, vec2 p) { vec2 a = unpackUnorm2x16(t.x); return a + (unpackUnorm2x16(t.y) - a) * p.x + (unpackUnorm2x16(t.z) - a) * p.y; }',
  'void main() { int i = int(aStrip >> 2 & 0x3fffffu), s = int(aStrip & 3u), how = int(aStrip >> 24 & 7u); vec3 t = T[gl_VertexID];',
  '  vec2 p = vec2(t.y * uG211Seam.w, t.x - t.z * uG211Seam.w); if ((s & 1) == 1) p = 1.0 - p; if (s > 1) p = p.yx;',
  '  bool low = p.x + p.y <= 1.0; float h = low ? aHigh.x : aHigh.w; vec2 k = aHigh.yz - h, xz = vec2(i % uWidth, i / uWidth) + p;',
  '  gl_Position = uProjectionMat * (uModelViewMat * vec4(xz.x * 2.0, h + (low ? dot(k, p) : dot(k, 1.0 - p.yx)), xz.y * 2.0, 1.0)); gl_Position.z -= 4e-6 * gl_Position.w; // 往前一點點：和地面同一個平面，不靠繪圖設定去推（少換兩次設定）',
  `  vOwn = at(aOwn, p); vec2 q = s < 2 ? vec2(1.0 - p.x, p.y) : vec2(p.x, 1.0 - p.y); vBack = vec3(at(aNext, q), how == 0 ? -t.y : how > 1 ? t.y / ${BACK} : 1.0); if (how > 0) { q = p; if (s < 2) q.x += s == 0 ? 1.0 : -1.0; else q.y += s == 2 ? 1.0 : -1.0; }`,
  '  vNext = at(aNext, q); if (how > 1) vNext[(how - 2) / 2] += uTile[(how - 2) / 2] * (how % 2 == 0 ? 1.0 : -1.0); vCut = vec2((aStrip >> 27 & 1u) == 1u ? p.x / uG211Seam.w : 1.0, (aStrip >> 28 & 1u) == 1u ? (1.0 - p.x) / uG211Seam.w : 1.0);',
  '  vMix = uShare * (1.0 - t.y) * clamp((uG211Seam.z - distance(xz, uG211Seam.xy)) * 0.5, 0.0, 1.0); }',
].join(NL);
// 畫面上＝地面 × 這裡 × 2（混色 DST_COLOR、SRC_COLOR），所以 0.5＝不變；最多亮一倍。vCut：角落上左右那條已經鋪了，上下這條讓開；兩條都乘上去會變成小黑點
export const STRIP_FS = ['#version 300 es', 'precision mediump float; uniform highp sampler2D uDiffuse; in highp vec2 vOwn, vNext; in float vMix; in vec2 vCut; in highp vec3 vBack; out vec4 fragColor;',
  'void main() { vec4 a = texture(uDiffuse, vOwn), b = texture(uDiffuse, vNext); if (vBack.z >= 0.0 && vBack.z < 1.0) b = mix(texture(uDiffuse, vBack.xy), b, smoothstep(0.0, 1.0, vBack.z)); fragColor = vec4(0.5 + 0.5 * (b.a < 0.1 ? 0.0 : vMix * (1.0 + min(vBack.z, 0.0)) * clamp(min(vCut.x, vCut.y), 0.0, 1.0)) * (b.rgb / max(a.rgb, vec3(0.02)) - 1.0), 0.5); }',
].join(NL);

// program(vs, fs)：編著色器。where()：主角在哪 [x, z]（格＝地面的格，人走的格的兩倍大），沒有＝不鋪
export function createSeams({ gl, glState, uni, program, where }) {
  let p = null, table = null, tall = null, size = [1, 1], W = 0, H = 0, at = '', n = 0, vao = null, buf = null; const list = new Uint32Array(MOST), out = new Uint32Array(MOST * SEAMS.words);
  function setup() {
    p ??= program(STRIP_VS, STRIP_FS); buf = gl.createBuffer(); vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); const { aStrip, aOwn, aNext, aHigh } = p.attribute, step = SEAMS.words * 4;
    gl.vertexAttribIPointer(aStrip, 1, gl.UNSIGNED_INT, step, 0); gl.vertexAttribIPointer(aOwn, 3, gl.UNSIGNED_INT, step, 4); gl.vertexAttribIPointer(aNext, 3, gl.UNSIGNED_INT, step, 16); gl.vertexAttribPointer(aHigh, 4, gl.FLOAT, false, step, 28); for (const a of [aStrip, aOwn, aNext, aHigh]) { gl.enableVertexAttribArray(a); gl.vertexAttribDivisor(a, 1); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, STRIP_INDEX, gl.STATIC_DRAW); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  return {
    on: true, // 手機測試頁 ?ab=seam 交替開關
    get strips() { return n; }, again() { at = ''; if (buf) setup(); }, // again：換了新的 WebGL 環境（切去別的 App 再回來），頂點表跟著舊環境沒了，重建、重送；程式由 odin-rbl-context.mjs 重放
    onMap(ground, packed) { // 每張圖一次。packed：這張圖的地面真的用了新貼圖包；沒有＝不做，畫面照舊
      const s = ground?.seams; table = tall = null; at = ''; n = 0; if (ground) ground.seams = null; if (!packed || !s) return; W = ground.width; H = ground.height; const many = ground.textures.length; size = [Math.round(Math.sqrt(many)), Math.ceil(Math.sqrt(many))].map(k => (1 - 2 * PX) / k); if (!s.subarray(0, W * H).some(v => v & 15)) return; table = s; tall = new Float32Array(s.buffer, s.byteOffset + W * H * 16, W * H); if (!buf) setup();
    },
    // 地面畫完接著鋪，一筆。view、proj＝畫地面那兩個矩陣；share：平衡器給幾成（第 1 級＝0，不鋪）；atlas＝地面那張貼圖
    draw(view, proj, share, atlas) {
      const me = table && atlas && this.on && share > 0 ? where() : null; if (!me) return;
      const key = [Math.floor(me[0]), Math.floor(me[1]), view[2] * 16, view[6] * 16, view[10] * 16, view[14] / 4, proj[0] * 8, proj[5] * 8].map(Math.round).join(); // 主角走到下一格、鏡頭轉過 4 度或前後 4 格才重挑（下面每格放寬 6 就是留給這段）
      if (key !== at) { at = key; const sees = seesBall(view, proj); n = stripsNear(table, W, H, me[0], me[1], list, i => sees((i % W) * 2 + 1, tall[i], Math.floor(i / W) * 2 + 1, 6)); if (n) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, out, gl.DYNAMIC_DRAW, 0, packStrips(table, W, H, list, n, out)); gl.bindBuffer(gl.ARRAY_BUFFER, null); } }
      if (!n) return; const blend = gl.isEnabled(gl.BLEND), mask = glState.depthMask, func = [...glState.blend], was = glState.program;
      gl.useProgram(p); gl.uniformMatrix4fv(uni(p, 'uModelViewMat'), false, view); gl.uniformMatrix4fv(uni(p, 'uProjectionMat'), false, proj); gl.uniform4f(uni(p, 'uG211Seam'), me[0], me[1], SEAMS.far, SEAMS.wide); gl.uniform1i(uni(p, 'uWidth'), W); gl.uniform2f(uni(p, 'uTile'), ...size); gl.uniform1f(uni(p, 'uShare'), share); gl.uniform1i(uni(p, 'uDiffuse'), 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE); gl.depthMask(false); // 不寫深度：兩條在角落疊到時會互相搶前後，出現斜紋（12/25 拍到）
      gl.bindVertexArray(vao); gl.drawElementsInstanced(gl.TRIANGLES, STRIP_INDEX.length, gl.UNSIGNED_SHORT, 0, n); gl.bindVertexArray(null);
      gl.blendFuncSeparate(...func); gl.depthMask(mask); if (!blend) gl.disable(gl.BLEND); gl.useProgram(was);
    },
  };
}
