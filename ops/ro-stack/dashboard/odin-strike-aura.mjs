// G8L-211 諸神黃昏斷界：主角身上的星雲（使用者 12/23 R49、R51，定案圖 ref/swirl.png）。就是這一輪等一下要被劈開的那一張，劈完換下一張。
// 腳下＝一整塊邊緣柔化的圓，平貼地面、慢慢轉；繞身＝原版帽子特效「環繞火焰」c_swirling_flame（編號 164）的六格形狀，裡面填同一張星雲、外面一圈柔光。只畫星雲圖，沒有線、點、框。
// 畫法照 Legacy：腳下同 Renderer/Effects/GroundAura.js（世界座標的平面、離鏡頭近一點才不會被地面吃掉）、繞身同 SpriteRenderer（永遠面向鏡頭的立牌）。不用它們的相加混色：白天的亮地面會把顏色洗掉。
// 每格最多三次小繪製、不配置任何東西；眼睛關了舞台不畫，這裡也就不跑。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
// ★ 數值。at 神力幾成換下一個樣子（同小跳 STEP.at，跟鼓對上）；foot 腳下半徑（格）、solid 腳下多濃、swirl 繞身多濃、tall 繞身多高（1＝原大 4 格）；creep 兩關之間先長到下一關的幾成；growMs 長大的快慢；
// load 神力幾成開始載圖；turnMs 腳下轉一圈多久；frameMs 繞身一格多久（原版每秒 8.6 格，放慢到 0.4 倍）；beat 心跳時亮幾成；pull 往鏡頭拉近幾格；wide 繞身寬高幾格、low 從腳下幾格開始；steep 地面高低最多跟幾格（懸崖邊不垂下去）；hero 主角算幾格高、near 主角佔畫面高度幾成開始淡、幾成就不畫繞身（沉浸的近鏡頭：不然會放大成半個畫面、蓋住臉）
export const AURA = Object.freeze({ at: Object.freeze([0.2, 0.4, 0.6, 0.8]), foot: Object.freeze([0.75, 1.25, 1.7, 2.07]), solid: Object.freeze([0.5, 0.85, 0.95, 1]), swirl: Object.freeze([0, 0, 0.5, 1]), tall: Object.freeze([0.6, 0.6, 0.62, 1]),
  creep: 0.35, growMs: 230, load: 0.1, turnMs: 56000, frameMs: 290, frames: 6, beat: 0.5, pull: Object.freeze([0.35, 1.2]), wide: 4, low: 0.69, steep: 1.2, retryMs: 30000, hero: 2.9, near: Object.freeze([0.35, 0.55]) });
const KEYS = ['foot', 'solid', 'swirl', 'tall'];
// 神力 → 現在該長成什麼樣子，寫進 out。過一關（和那一聲鼓同時）明顯長大一截，兩關之間慢慢長
export function auraAt(level, out = {}) {
  let i = 3; while (i >= 0 && !(level >= AURA.at[i] - 1e-6)) i--; if (i < 0) { out.foot = AURA.foot[0] * 0.6; out.solid = out.swirl = 0; out.tall = AURA.tall[0]; return out; }
  const q = i < 3 ? clamp((level - AURA.at[i]) / (AURA.at[i + 1] - AURA.at[i])) * AURA.creep : 0;
  for (const key of KEYS) { const list = AURA[key]; out[key] = list[i] && i < 3 ? mix(list[i], list[i + 1], q) : list[i]; } return out;
}

// 主角在這個鏡頭裡佔畫面多高 → 繞身與柔光剩幾成（1 遠的、0 近鏡頭不畫）。直接用投影算，不管鏡頭是誰在動；沒有漸變：鏡頭硬切的那一格就對
export function farAt(mv, pr, pos) {
  const a = pos[0] + 0.5, b = -pos[2], c = pos[1] + 0.5, x = mv[0] * a + mv[4] * b + mv[8] * c + mv[12], y = mv[1] * a + mv[5] * b + mv[9] * c + mv[13], z = mv[2] * a + mv[6] * b + mv[10] * c + mv[14], w = pr[3] * x + pr[7] * y + pr[11] * z + pr[15];
  const u = clamp((AURA.hero * Math.abs(pr[5] / w) / 2 - AURA.near[0]) / (AURA.near[1] - AURA.near[0])); return 1 - u * u * (3 - 2 * u);
}

export const AURA_GLSL = {
  AURA_VS: `#version 300 es
precision highp float; uniform mat4 uMV, uPR; uniform vec3 uAt; uniform vec4 uSize; uniform float uKind, uH[49]; out vec2 vP;
void main() { vec4 v, d; // uSize：腳下＝半徑；立牌＝半寬、下緣、上緣；w 往鏡頭拉近幾格（只改深度）
  if (uKind < .5) { int c = gl_VertexID / 6, k = gl_VertexID % 6; ivec2 g = ivec2(c % 6, c / 6) + ivec2(k == 1 || k == 2 || k == 4 ? 1 : 0, k == 2 || k == 4 || k == 5 ? 1 : 0); // 6×6 格的網，每個點貼著地面的高低（uH＝比主角腳下高幾格）
    vP = vec2(g) / 3. - 1.; v = d = uMV * vec4(uAt + vec3(vP.x * uSize.x, -.03 - uH[g.y * 7 + g.x], vP.y * uSize.x), 1.); }
  else { vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vec4 mid = uMV * vec4(uAt, 1.); v = mid + vec4(vP.x * uSize.x, mix(uSize.y, uSize.z, vP.y * .5 + .5), 0., 0.);
    vec3 up = mat3(uMV) * vec3(0., -1., 0.), n = vec3(0., -up.z, up.y); float t = dot(mid.xyz, n) / dot(v.xyz, n); d = vec4(v.xyz * clamp(t, .5, 1.), 1.); } // 深度同原廠角色圖（SpriteRenderer.vs）：立在腳下的垂直面，才會在主角前面、又被站得更前面的怪擋住
  gl_Position = uPR * v; d = uPR * (d + vec4(0., 0., uSize.w, 0.)); gl_Position.z = d.z / d.w * gl_Position.w; }`,
  AURA_FS: `#version 300 es
precision highp float; in vec2 vP; out vec4 o; uniform sampler2D uNeb, uShape; uniform float uKind, uA, uLight, uTurn, uMix, uCut; uniform vec4 uCell; uniform vec3 uTone;
float cut(float a) { return mix(a, smoothstep(.45, .95, a), uCut); } // 負片的遮罩：半透明的邊不算，不然底下的亮地面會透出一圈白
float field(vec2 at, vec2 uv) { return texture(uShape, (at + clamp(uv, .012, .988)) / vec2(3., 2.)).r; } // 距離場：0.5＝形狀的邊
void main() { float c = cos(uTurn), s = sin(uTurn);
  if (uKind < .5) { float r = length(vP); if (r > 1.) discard; vec3 n = texture(uNeb, mat2(c, s, -s, c) * vP * .5 + .5).rgb; // 邊緣跟著星雲的明暗進退：不是完美的圓
    float e = clamp((1. - r) / .36 + (dot(n, vec3(.3, .59, .11)) - .3) * .5 * smoothstep(.5, .9, r), 0., 1.) * smoothstep(1., .93, r); o = vec4(n * uLight, cut(e * e * (3. - 2. * e)) * uA); return; }
  vec2 uv = vec2(vP.x, -vP.y) * .5 + .5; float d = mix(field(uCell.xy, uv), field(uCell.zw, uv), uMix), top = smoothstep(0., .06, uv.y) * uA; // 前後兩格的距離場混在一起＝形狀流過去，不是兩張疊影
  if (uKind < 1.5) { float g = smoothstep(.04, .56, d); o = vec4(uTone * uLight, g * g * .55 * top); return; }
  float w = max(fwidth(d), .012) * 1.2, a = smoothstep(.5 - w, .5 + w, d), rim = 1. - smoothstep(.5, .74, d); if (a < .004) discard;
  vec2 at = uv * .9 + vec2(c, s) * .22; vec3 n = texture(uNeb, at).rgb; float l = dot(textureLod(uNeb, at, 4.).rgb, vec3(.3, .59, .11)); // l＝附近一帶多亮：深色照樣加亮 1.75 倍；淺色的少加（整帶一起調，紋路的明暗還在），不然洗成一片白
  o = vec4(min(n * min(1.75, .55 / max(l, .05)) + uTone * (.2 + .34 * rim) * mix(1., .2, smoothstep(.3, .6, l)), 1.) * uLight, mix(a * (.76 + .18 * rim), a, uCut) * top); }`,
};

// level() 神力 0～1；art() 這一輪的星雲 { name, aura 小圖的網址, tone }；shape 形狀圖的網址；look() 'full'｜'still' 不轉不流動（減少動態）｜'feet' 只留腳下、不轉（省電、畫質降級）；lit() 心跳現在多亮 0～1；
// ground(x, y) 那個位置的地面高度，座標同角色的 position（沒有＝當平的）；program() 編好的程式（還沒好＝null）；bitmap(url)、texture(圖, 選項)：odin-strike.mjs 共用的載圖；turn()：輪到了才上傳（出招中不插隊）
export function createAura({ gl, program, bitmap, texture, turn, level, art, shape: shapeUrl, ground = null, look = () => 'full', lit = () => 0, now }) {
  const want = auraAt(0), show = auraAt(0), at = new Float32Array(3), H = new Float32Array(49), loc = {}; let P = null, vao = null, shape = null, neb = null, name = '', tone = [1, 1, 1], busy = false, retry = -Infinity, last = 0, spin = 0, flow = 0, glow = 0;
  async function load(a) { // 換一張：舊的淡光了才換（平常那時神力剛歸零，本來就看不到）
    if (busy || now() < retry) return; busy = true; const mine = {}; owner = mine;
    try {
      if (!shape && shapeUrl) { const img = await bitmap(shapeUrl); await turn(); if (owner === mine) shape = texture(img, { one: true }); img.close(); }
      const img = await bitmap(a.aura); await turn(); if (owner === mine) { if (neb) gl.deleteTexture(neb); neb = texture(img, { mip: true, wrap: gl.MIRRORED_REPEAT }); name = a.name; tone = a.tone ?? tone; } img.close();
    } catch (error) { retry = now() + AURA.retryMs; console.warn('[odin-strike] aura', error); } finally { if (owner === mine) busy = false; }
  }
  let owner = null; const was = [NaN, NaN, 0, 0]; // owner：還沒載完就被收掉，晚到的圖不要；was：上次量地面時的位置、半徑、高度
  function draw(kind, alpha, a, b, c, pull) { gl.uniform1f(loc.uKind, kind); gl.uniform1f(loc.uA, alpha); gl.uniform4f(loc.uSize, a, b, c, pull); if (kind) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); else gl.drawArrays(gl.TRIANGLES, 0, 216); }
  function drape([x, y, z], r) { // 腳下那片貼著地面：主角走動或長大時才重量
    if (!ground || (Math.abs(x - was[0]) < 0.02 && Math.abs(y - was[1]) < 0.02 && Math.abs(r - was[2]) < 0.02 && z === was[3])) return; was[0] = x; was[1] = y; was[2] = r; was[3] = z;
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) H[j * 7 + i] = clamp(ground(x + (i / 3 - 1) * r, y + (j / 3 - 1) * r) - z, -AURA.steep, AURA.steep) || 0;
  }
  function open(mv, pr, pos, mask) {
    const next = program(); if (!next) return false; if (next !== P) { P = next; for (const k of ['uMV', 'uPR', 'uAt', 'uSize', 'uKind', 'uA', 'uLight', 'uTurn', 'uMix', 'uCell', 'uTone', 'uNeb', 'uShape', 'uH', 'uCut']) loc[k] = gl.getUniformLocation(P.p, k); }
    vao ??= gl.createVertexArray(); at[0] = pos[0] + 0.5; at[1] = -pos[2]; at[2] = pos[1] + 0.5; const f = flow / AURA.frameMs % AURA.frames, i = Math.floor(f), j = (i + 1) % AURA.frames, u = f - i; // Legacy 的世界座標：x、−高度、y（SpriteRenderer.vs Project）
    gl.useProgram(P.p); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shape); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, neb); gl.depthMask(false);
    gl.uniformMatrix4fv(loc.uMV, false, mv); gl.uniformMatrix4fv(loc.uPR, false, pr); gl.uniform3fv(loc.uAt, at); gl.uniform1i(loc.uNeb, 0); gl.uniform1i(loc.uShape, 1); gl.uniform1f(loc.uLight, 1 + AURA.beat * glow); gl.uniform1f(loc.uTurn, spin * Math.PI * 2); gl.uniform3f(loc.uTone, tone[0], tone[1], tone[2]);
    gl.uniform4f(loc.uCell, i % 3, i < 3 ? 0 : 1, j % 3, j < 3 ? 0 : 1); gl.uniform1f(loc.uMix, u * u * (3 - 2 * u)); gl.uniform1f(loc.uCut, mask ? 1 : 0); return true;
  }
  function close() { gl.depthMask(true); gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null); }
  const seen = () => neb !== null && show.solid > 0.004, tall = () => AURA.wide * show.tall - AURA.low, swirling = () => shape !== null && show.swirl > 0.004;
  return {
    // 每格一次：往該有的樣子長過去。alive：主角在、沒倒地。沒畫的時候（定格、眼睛關著）時間不走，回來接著原來的樣子
    step(alive = true) {
      const t = now(), dt = clamp(t - last, 0, 60), kind = look(), a = art(), v = alive ? level() : 0; last = t; auraAt(v, want); if (kind === 'feet') want.swirl = 0;
      if (a && v >= AURA.load && (a.name !== name || !shape)) void load(a); if (a?.name !== name) want.solid = want.swirl = 0;
      if (!v && show.solid <= 0.004 && show.swirl <= 0.004) { show.solid = show.swirl = glow = 0; show.foot = want.foot; show.tall = want.tall; return; }
      const k = 1 - Math.exp(-dt / AURA.growMs); show.foot += (want.foot - show.foot) * k; show.solid += (want.solid - show.solid) * k; show.swirl += (want.swirl - show.swirl) * k; show.tall += (want.tall - show.tall) * k;
      const b = lit(); glow = b > glow ? b : glow + (b - glow) * k; if (kind === 'full') { spin = (spin + dt / AURA.turnMs) % 1; flow = (flow + dt) % (AURA.frameMs * AURA.frames); }
    },
    // 主角底下的：腳下那塊、繞身外面那圈柔光。混色由叫的人設好（SRC_ALPHA）；alpha 主角自己的不透明度（躲藏時一起淡）；mask：現在畫的是負片的遮罩（只看不透明度，柔光不算）
    under(mv, pr, pos, alpha = 1, mask = false) { if (!seen() || !(alpha > 0) || !open(mv, pr, pos, mask)) return; const far = farAt(mv, pr, pos); drape(pos, show.foot); gl.uniform1fv(loc.uH, H); draw(0, show.solid * alpha, show.foot, 0, 0, AURA.pull[0]); if (swirling() && !mask && far > 0.004) draw(1, show.swirl * alpha * far, AURA.wide / 2, -AURA.low, tall(), AURA.pull[1]); close(); },
    // 主角前面的：繞身（會擋到身體，使用者看過說可以）
    over(mv, pr, pos, alpha = 1, mask = false) { if (!seen() || !swirling() || !(alpha > 0)) return; const far = farAt(mv, pr, pos); if (far <= 0.004 || !open(mv, pr, pos, mask)) return; draw(2, show.swirl * alpha * far, AURA.wide / 2, -AURA.low, tall(), AURA.pull[1]); close(); },
    free() { owner = null; busy = false; for (const t of [shape, neb]) if (t) gl.deleteTexture(t); if (vao) gl.deleteVertexArray(vao); this.lost(); },
    lost() { owner = null; busy = false; shape = neb = vao = P = null; name = ''; retry = -Infinity; Object.assign(show, auraAt(0)); glow = 0; }, // WebGL 環境換過：舊的都沒了
    state: () => ({ name, seen: seen(), ...show, glow, spin, flow, bytes: (neb ? Math.round(256 * 256 * 4 * 4 / 3) : 0) + (shape ? 384 * 256 : 0) }),
  };
}
