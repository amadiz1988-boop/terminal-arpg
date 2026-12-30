// G8L-211 人站在水裡（使用者 12/29：「腳沒有在水裡，像在水上走」）：腳踩在水底，水淹到哪，身體就從哪裡沒進水裡。海邊、河湖池、大浪漫上岸的水與退了以後的積水共用這一份。
// 一個人一格本來就畫兩次（odin-sea.mjs EntityManager.render）：海面之前那一次只畫水面以下那一截（偏藍、變暗、隨水波晃），海面蓋上去之後那一次只畫水面以上，加上貼著腿、往外散的一圈細水痕。
// 淹多深寫在批次那一筆裡，切在哪裡由著色器算：不多畫、不另送參數；沒泡水的人一個點都不變。拍岸浪從腿邊經過時水線跟著上下，算式就是海面自己那一段（odin-sea-glsl.mjs SURF_GLSL）。
// 批次一筆的第 19 格，原廠只看「大於 0.5 嗎」（SpriteBatch.vs：怪與 NPC 的深度取法）：小於＝負的淹水碼、大於＝1＋淹水碼，原本的意思不變。碼＝整數部分÷64 格深、小數＝腿攪得多兇。
// 原廠對照：roBrowserLegacy 先畫人、再疊一層半透明的水（Renderer/MapRenderer.js:393、396），腳在水裡的樣子全靠那層水夠濁；我們的淺水很清，只靠它，看起來就是踩在水面上。
import { SURF_GLSL } from './odin-sea-glsl.mjs';
const NL = JSON.parse('"\\n"'), ROW = 24, LAYER = 3, NEAR = 17, CAP = 19;
// sole 鞋底在貼圖原點下面幾格；show 最多淹到身高幾成（躺著的人、矮的怪、水比人高的地方，都浮在水面上，不會整個不見）；lift、flat 浮著的人比水面近多少（格高：有浪的蓋得過小浪；河湖池、室內的水是平的，一點點就夠，離水 0.2 格的矮橋才擋得住人）；layer 原廠畫人從第幾層疊起（EntityRender.js:409）；fast 走多快算攪得最兇（格／秒）；ring 貼著腿那一圈多大；land 走路的動畫第幾張前腳踩下去，之後每幾張換一隻腳（量過六個職業：8 張裡第 2、6 張兩腳張最開）
export const WADE = Object.freeze({ sole: 0.17, grain: 64, show: 0.52, lift: 0.3, flat: 0.03, layer: 150, fast: 5, ring: 0.27, land: Object.freeze([2, 4]) });
export const codeOf = (deep, stir = 0) => (deep > 0 ? Math.max(1, Math.floor(deep * WADE.grain)) + Math.min(0.96, Math.max(0, stir)) : 0), tagged = (was, code) => (was > 0.5 ? 1 + code : -code);
const f3 = v => v.toFixed(3);
const VS = [
  'uniform vec4 uG211Wade[4]; uniform highp sampler2D uG211Shore; uniform highp sampler2D uG211Sky; flat out vec4 vG211Dip; flat out vec4 vG211Foam; out vec2 vG211At;', '#define uSurf uG211Wade[1]', ...SURF_GLSL, '#undef uSurf', 'float g211Sea = 0.0;',
  'void g211Wade(vec2 p) {',
  `  float w = aAngleDepthShadowCap.w > 0.5 ? aAngleDepthShadowCap.w - 1.0 : -aAngleDepthShadowCap.w; vG211Dip = vG211Foam = vec4(0.0); vG211At = p + vec2(0.0, ${f3(WADE.sole)}); if (w < 0.99) return;`,
  `  float d = floor(w) / ${f3(WADE.grain)}; if (aAngleDepthShadowCap.y > 0.0 && aAngleDepthShadowCap.y < 0.01) g211Sea = d + aAngleDepthShadowCap.y * 1000.0; vec2 at = aPositionZIndex.xy + 0.5; vec4 sh = uG211Wade[1].x > 0.0 ? textureLod(uG211Shore, at * uG211Wade[2].yz, 0.0) : vec4(0.0);`,
  '  if (sh.a > 0.1) { float off = (sh.g - 0.5) * 32.0; d += surf(surfRow(at), roll(sh, off), off, uG211Wade[2].x / uG211Wade[1].y + surfPhase(at)).x; }',
  '  vec3 am = textureLod(uG211Sky, vec2(0.5), 7.0).rgb; vG211Dip = vec4(d, fract(w), 1.0 / aOffsetSize.z, clamp(-uModelViewMat[1].z, 0.0, 1.0)); vG211Foam = vec4(vec3(0.80, 0.84, 0.85) * (am * am * 1.25 + uG211Wade[3].rgb * 0.75 + 0.04), 1.0 / aOffsetSize.w);',
  '}',
  // 水比人高：人畫在水底，水面以上那一截也被水面擋掉，平視時整個人不見。這種人同一張圖多記一筆（tag），深度整張都是視線穿過水面的那一點（同 odin-fresh-glsl.mjs 水下的柱子），畫面上的位置不動；水面以上的東西照樣擋得住他：視線進了水，後面就都在水下
  // 原廠那一筆照舊，兩筆疊起來＝每個點取近的那個深度。不能只改原廠那一筆：深度只在四個角算，中間直線帶過去，頭就跟著跑到前面，後面的人會蓋住前面的
  // v 這個點、c 這個人（原廠畫的時候抬高 0.2 格），都是鏡頭座標；h 鏡頭高出水面多少。鏡頭貼著水時最多拉近鏡頭高的兩成：拉太近，離鏡頭一格內的會被裁掉
  'void g211Lift(vec3 v, vec3 c) {',
  `  vec3 up = -uModelViewMat[1].xyz; float h = 0.2 - dot(c, up) - g211Sea, n = aPositionZIndex.w - ${f3(WADE.layer)}; if (g211Sea <= 0.0 || h <= 0.0) return;`,
  '  gl_Position.z = uProjectionMat[2].z * v.z - uProjectionMat[3].z * dot(v, up) / (max(h - uG211Wade[0].w, 0.8 * h) - n * 0.0005 * min(h, 1.0)) - n * 0.01 / max(uCameraZoom, 1.0);', '}'].join(NL); // n 第幾個畫的：後畫的水面高 0.0005 格（最多 0.06）。平視貼水時只差原廠那一層不夠，顯示晶片的捨入誤差就會讓前後反過來
// uG211Wade：0 (1＝水下那一次 2＝水上那一次, 秒, 夜光多亮, 浮著的人比水面近多少)、1 海面的 uSurf（沒有沙灘＝0）、2 (拍岸浪的時鐘, 1／圖寬, 1／圖深, -)、3 太陽照在白沫上的光
// vG211Dip：淹多深、攪多兇、1／這張圖寬幾格、俯角的正弦；vG211At：離人的中線幾格、離鞋底幾格；g211Up：高出水線幾格（水線繞著腿，是一圈的前半：俯視時中間低、兩邊高）
const FS = [
  'uniform vec4 uG211Wade[4]; flat in vec4 vG211Dip; flat in vec4 vG211Foam; in vec2 vG211At; vec2 g211Tex; float g211Up;',
  'vec3 g211Glow(float h) { return vec3(0.01, 0.26 + 0.30 * h, 1.0) * (uG211Wade[0].z * h); }', // 同 odin-sea-glsl.mjs shine
  `float g211Lap(float x) { float t = uG211Wade[0].y; return ${f3(WADE.ring * 0.7)} * vG211Dip.w * exp(-x * x * 11.0) + 0.013 * sin(x * 8.0 + t * 3.1) + 0.007 * sin(x * 17.0 - t * 4.7); }`,
  'vec4 g211Ring(vec2 p) {', // 站著時水面上的一圈細水痕：斷成幾段長短不一的弧，慢慢轉、忽隱忽現，不是一個完整的圈，外面再幾圈越散越淡的；一走動就收掉（兩腳張開，圈會飄在腳旁邊），只剩貼著腿的那條。圖的邊緣收掉，不會切出一條直邊
  '  float s = max(vG211Dip.w, 0.12), t = uG211Wade[0].y, stir = vG211Dip.y, a = atan(p.y / s, p.x), r = length(vec2(p.x, p.y / s)) + 0.016 * sin(a * 3.0 + t * 2.3) + 0.006 * sin(a * 8.0 - t * 5.1 + p.x * 6.0), w = max(fwidth(r), 1e-4);',
  `  float o = r - ${f3(WADE.ring)}, hug = 1.0 - smoothstep(0.004 + 0.5 * w, 0.020 + 1.4 * w, abs(o)), c = 0.5 + 0.5 * cos(o * 34.0 - t * 4.0), far = o > 0.0 ? c * c * c * exp(-o * 9.0) * (1.0 - smoothstep(0.5, 1.6, w * 11.0)) : 0.0;`,
  '  vec2 e = min(vTextureCoord, 1.0 - vTextureCoord) / abs(vec2(vG211Dip.z, vG211Foam.w)); float gap = smoothstep(0.22, 0.85, 0.5 + 0.5 * sin(a * 2.0 + t * 1.1 + 1.5 * sin(a * 5.0 - t * 1.7))), k = max(hug * 0.42, far * 0.30) * (1.0 - min(stir * 2.5, 1.0)) * gap * smoothstep(0.0, 0.10, min(e.x, e.y));',
  '  return vec4(sqrt(min(vG211Foam.rgb * 0.75 + g211Glow(max(stir, 0.16) * (0.55 + 0.45 * hug)), 1.0)), k); }',
  'vec3 g211Soak(vec3 c) {', // 水下：吃掉紅光、變暗（蓋上去的海面會再暗一次），光紋一閃一閃；水上：剛離開水的那一截濕了發暗，水線上一條細亮邊（夜光海站著不動，水舔著腿也有一點點亮）。夜光照在腿上
  '  float t = uG211Wade[0].y, stir = vG211Dip.y; if (uG211Wade[0].x < 1.5) { float d = max(-g211Up, 0.0); c *= mix(vec3(1.0), vec3(0.62, 0.86, 0.96), min(d * 8.0, 1.0)) * exp(-vec3(1.00, 0.36, 0.26) * d) * (1.0 + 0.16 * sin(vG211At.y * 19.0 + vG211At.x * 8.0 - t * 3.7) * min(d * 4.0, 1.0)); return sqrt(c * c + g211Glow(stir) * 0.20); }',
  '  float wet = 1.0 - smoothstep(0.02, 0.26, g211Up + 0.04 * sin(vG211At.x * 23.0) + 0.02 * sin(vG211At.x * 51.0)); c *= mix(vec3(1.0), vec3(0.58, 0.63, 0.70), wet); c = sqrt(c * c + g211Glow(stir) * (0.045 * exp(-9.0 * g211Up)));',
  '  return mix(c, sqrt(min(vG211Foam.rgb + g211Glow(max(stir, 0.16)), 1.0)), (1.0 - smoothstep(0.004, 0.030, g211Up)) * (0.30 + 0.35 * stir) * (0.60 + 0.40 * sin(vG211At.x * 13.0 + t * 2.6 + 2.0 * sin(vG211At.x * 29.0)))); }'].join(NL);
const TOP = [
  '    g211Tex = vTextureCoord; g211Up = 1.0; vec4 g211Mark = vec4(0.0);', '    if (vG211Dip.x > 0.0) {', '        vec2 p = vG211At - vec2(0.0, vG211Dip.x); g211Up = p.y + g211Lap(p.x);',
  '        if (uG211Wade[0].x > 1.5) { if (p.y < 0.35) g211Mark = g211Ring(p); }',
  '        else { if (g211Up > 0.02) discard; float t = uG211Wade[0].y; g211Tex.x += (0.026 * sin(vG211At.y * 15.0 + t * 4.1) + 0.016 * sin(vG211At.y * 29.0 - t * 6.3)) * min(-g211Up * 5.0, 1.0) * vG211Dip.z; if (g211Tex.x < 0.0 || g211Tex.x > 1.0) discard; }',
  '    }', '#define vTextureCoord g211Tex'].join(NL);
const MARK = ['if (g211Mark.a > 0.08 && (g211Up < 0.0 || textureSample.a < 0.5)) { fragColor = vec4(g211Mark.rgb, g211Mark.a * vColor.a); return; }', '    if (g211Up < 0.0 && uG211Wade[0].x > 1.5) discard;', '    '].join(NL);
const put = (src, at, to) => { if (src === null) return null; const i = src.indexOf(at); return i < 0 || src.indexOf(at, i + 1) >= 0 ? null : src.slice(0, i) + to + src.slice(i + at.length); };
// 人物那一支（原廠 SpriteBatch，畫面增強改過也認得）；錨點不見就不改
export function injectWade(vs, fs) {
  const main = 'void main(void) {', v = put(put(vs, main, `${VS}${NL}${main}`), 'vTextureCoord = aTextureCoord;', `g211Wade(position.xy); g211Lift(viewPosition.xyz, viewCenter.xyz);${NL}    vTextureCoord = aTextureCoord;`);
  const f = put(put(put(fs, main, `${FS}${NL}${main}${NL}${TOP}`), 'if ( textureSample.a == 0.0 )', `${MARK}if ( textureSample.a == 0.0 )`), 'if (uFogUse) {', `if (vG211Dip.x > 0.0) fragColor.rgb = g211Soak(fragColor.rgb);${NL}    if (uFogUse) {`);
  return v && f ? [v, f] : null;
}
// units：海面的岸邊表、天空倒影小圖在第幾格；splash(x, z, 往哪走 x, z, 哪一隻腳 ±1, 多兇, 水多深, 主人的位置)：走路時每一步，前腳踩下去那一刻的水花
export function createWade({ gl, glState, SpriteBatch = null, units, splash = () => {} }) {
  const U = new Float32Array(16), list = [], gait = new WeakMap(); let prog = null, at = null, low = false, rank = 0;
  function again(q, i) { // 第 i 筆照同一張貼圖再記一筆，回傳新的在第幾格
    let r = q.runCount - 1; while (q.runs[r].start > i) r--; const s = q.runs[r]; SpriteBatch.record(SpriteBatch.MAIN, s.texture, s.palette, s.textSizeX, s.textSizeY, s.blendOne, s.depthTest, s.depthMask, s.noCorrection);
    const to = SpriteBatch.offset; q.data.copyWithin(to, i * ROW, (i + 1) * ROW); return to;
  }
  function tag(q, from, w) { // 剛寫進批次的那幾筆（一個人可能好幾張圖：身體、頭）用同一個深度
    const D = q.data; let top = 0; if (q.count < from) from = 0; for (let o = from * ROW; o < q.count * ROW; o += ROW) top = Math.max(top, Math.abs(D[o + 7]) / 2 - D[o + 5] - 0.5 + WADE.sole);
    const sunk = Math.min(w.deep, top * WADE.show), code = codeOf(sunk, w.stir), over = low || w.deep <= sunk ? 0 : w.deep - Math.floor(code) / WADE.grain; for (let o = from * ROW + CAP; o < q.count * ROW; o += ROW) D[o] = tagged(D[o], code);
    if (over > 0 && q.runs) for (let i = from, end = q.count; i < end; i++) { const o = again(q, i); q.data[o + LAYER] = WADE.layer + Math.min(++rank, 120); q.data[o + NEAR] = Math.min(over, 9) / 1000; } // 多記的那一筆都在同一個水面上：前後照畫的先後（原廠遠的先畫、一個人由裡往外畫）；水面比水線高幾格，寫在原廠畫人用不到的遠近微調那一格（÷1000，比一層還小）；碼捨去的零頭也算在裡面，不然每個人的水面高低差一點，後面的人會蓋住前面的
  }
  function draw(w, args) { // 原廠的圓影只在水下那一次畫：它落在水底，不貼在水面。關的是原廠類別上的開關（Entity.js:785，同 odin-gfx.mjs），不是這個人自己的：自己的一關，人形影子（odin-gfx.mjs castsShadow）就當他不投影，一踩進水影子整個不見
    const { e, own } = w, q = SpriteBatch?.active ? SpriteBatch.g8lMain : null, from = q ? q.count : 0, kind = Object.getPrototypeOf(e), hide = !low && !e.hideShadow; if (hide) kind.hideShadow = true;
    try { own.apply(e, args); } finally { if (hide) kind.hideShadow = false; } if (q) tag(q, from, w);
  }
  const end = () => { for (const w of list) w.e.renderEntity = w.own; list.length = 0; };
  const tell = mode => { if (!at) return; const was = glState.program; low = mode === 1; rank = 0; U[0] = mode; gl.useProgram(prog); gl.uniform4fv(at, U); gl.useProgram(was); };
  return {
    shaders: injectWade,
    compiled(p) { const was = glState.program; prog = p; at = gl.getUniformLocation(p, 'uG211Wade'); gl.useProgram(p); for (const [name, unit] of [['uG211Shore', units.shore], ['uG211Sky', units.sky]]) gl.uniform1i(gl.getUniformLocation(p, name), unit); gl.useProgram(was); }, // 不同種貼圖不能都停在第 0 格
    get ready() { return at !== null; },
    // 這一格誰泡在水裡（people：[人, 多深] 排成一條）。secs 秒；glow 夜光；lift 見 WADE；surf、clock、size：拍岸浪；lit 太陽的光
    begin(people, { secs, glow = 0, lift = WADE.lift, surf = null, clock = 0, size = [1, 1], lit = [0, 0, 0] }) {
      U[1] = secs % 3600; U[2] = glow; U[3] = lift; U.fill(0, 4, 8); if (surf) U.set(surf, 4); U[8] = clock; U[9] = 1 / size[0]; U[10] = 1 / size[1]; U.set(lit, 12); end(); // 上一格畫到一半出錯、沒收尾：先還原，不會一層包一層
      for (let i = 0; i < people.length; i += 2) {
        const e = people[i], deep = people[i + 1], [x, z] = e.position; let g = gait.get(e); const first = !g; if (first) gait.set(e, g = { x, z, t: -Infinity, stir: 0, foot: NaN, dx: 0, dz: 0 }); const dt = secs - g.t, foot = Math.floor(((e.walk?._motionPhase ?? NaN) - WADE.land[0]) / WADE.land[1]); // 走到第幾張：原廠 EntityRender.js calcAnimation 記在 walk 上
        if (dt > 0) { const go = Math.hypot(x - g.x, z - g.z), v = dt < 0.5 && go < 4 ? Math.min(1, go / dt / WADE.fast) : e.ACTION && e.action === e.ACTION.WALK ? 1 : 0; g.stir += (v - g.stir) * Math.min(1, dt / (v > g.stir ? 0.08 : 0.35)); if (go > 0.01) { g.dx = (x - g.x) / go; g.dz = (z - g.z) / go; } g.x = x; g.z = z; g.t = secs; if (dt < 0.5 && v > 0.4 && foot > g.foot) splash(x + 0.5, z + 0.5, g.dx, g.dz, foot & 1 ? 1 : -1, v, deep, e.position); g.foot = foot; }
        if (first || typeof e.renderEntity !== 'function') continue; // 第一次在水裡看到的那一格先不動：人形影子（odin-actor-shadow.mjs watch）要先包好原廠那一支，不然一出現就在水裡的人永遠沒有影子
        const w = { e, deep, stir: g.stir, own: e.renderEntity }; list.push(w); e.renderEntity = (...a) => draw(w, a);
      }
    },
    below() { tell(1); }, above() { tell(2); }, // 接下來畫的是水面以下、以上那一截
    end,
  };
}
