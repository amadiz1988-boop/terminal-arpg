// G8L-211 城鎮質感（使用者 12/25 看了別人重做的普隆德拉：「感覺好多做得比我們好」；看過對照圖：「新的很好，用新的就好了」）。總開關 lookOf（odin-gfx-glsl.mjs）：預設開、只在 LOOK_PACK.maps 那幾張城鎮；?look=old 退回舊畫面。別的地圖的地面、房屋用的是原本那一份著色器，文字不變。
// 疊在世界光影包（odin-gfx-world.mjs）上面：那幾張圖一起開光影包、角色受光、高清貼圖包。光影包載不到就照原本的畫。
// 撐不住時（odin-balance.mjs）：第 1 級收技能的光與別人身上的側光、第 2 級收地面凹凸、第 4 級整張圖退回舊畫面（odin-gfx.mjs retreat），下次進這張圖再試。
// 六件事，各自可以單獨開（?look=sun,stone 這樣寫）。能在主程式一秒算一次的就不進著色器：
//   sun   太陽低一點、直射和天光的差距拉開、影子帶藍：只換 uniform，每格 0
//   tone  同一套色調：天光、直射的顏色依時段偏（白天暖光冷影、黃昏橘紅對紫、夜裡深藍），角色吃到的環境色多一點：只換 uniform，每格 0
//   stone 地面的凹凸：載圖時把整張地面圖集算成一張「往哪邊斜、多凹」的小圖（一次），畫的時候多讀一次；離鏡頭遠就不讀
//   depth 遠近分開：遠處往這一刻的天空色淡一點（原廠霧那條路，藍天不是灰），不模糊、不多一趟
//   skill 技能的光照到地面與房屋：和角色亮邊同一份光（odin-gfx-actor.mjs flares），沒放技能時 0；泛光碰到亮的地方少加一點，不爆成一片白
//   lamp  夜燈：地上的光圈更暖更亮、燈頭光暈大一點：只換 uniform，每格 0
import { replaceOnce } from './odin-gfx-glsl.mjs';
export { covers, LOOK_PACK, lookOf, NONE, PARTS } from './odin-gfx-glsl.mjs';

export const LOOK = Object.freeze({
  // 太陽弧線（odin-gfx-world.mjs ARC）：正午過後走得快一點，下午影子就拉長；最高點不變（日照表照它算的）
  arc: Object.freeze({ turn: 0.25, snap: 0.08, rest: 0.3 }),
  // [直射, 天光] 幾倍；天光的顏色。day：太陽高於 25 度；dusk：貼著地平線；night：月光。中間連續內插
  day: Object.freeze({ sun: Object.freeze([1.1, 0.95, 0.68]), sky: Object.freeze([0.86, 0.94, 1.08]) }),
  dusk: Object.freeze({ sun: Object.freeze([1.14, 1.02, 0.56]), sky: Object.freeze([0.94, 0.86, 0.84]) }),
  night: Object.freeze({ sun: Object.freeze([0.8, 0.95, 1.1]), sky: Object.freeze([0.64, 0.74, 0.86]) }),
  model: 0.5, // 房屋吃到幾成（牆的明暗原本就夠，全吃會太黑）
  actor: Object.freeze({ air: 0.85, most: 0.14, floor: 0.72 }), // 角色吃到的環境色（odin-gfx-actor.mjs ACTOR 原本 0.6、0.07）；floor：最暗幾成（原本 0.6；地面明暗拉開了，影子裡、夜裡的角色和怪要看得清楚）
  stone: Object.freeze({ bump: 0.85, pit: 0.35, near: 16, far: 60, unit: 18, scale: 2 }), // 凹凸、縫的暗、多遠開始淡、多遠就不讀；放第幾格（odin-map-stacks.mjs 那一格是疊圖用的，一般貼圖那一面和主角身上的星雲輪流用，兩邊畫之前都要綁回自己的：odin-strike-aura.mjs）；圖集縮幾倍
  depth: Object.freeze({ mips: 3, clear: 14, blur: 45, low: 10, near: 24, far: 330, day: Object.freeze([0.5, 0.64, 0.92]), dusk: Object.freeze([0.86, 0.5, 0.42]), night: Object.freeze([0.1, 0.15, 0.34]) }),
  skill: Object.freeze({ radius: 11, day: 0.22, night: 0.42, spill: 0.75 }),
  // 別的城的亮暗收斂（12/25：裴揚帳篷死白、樹影裡的草太黑）。普隆德拉是使用者看過的樣子，不在名單裡＝0，一點都不動。maps：影子補幾成（石頭城的影子本來就看得清楚，伊斯魯得少補，暖陽才留得住）
  // sky、fill：地面的天光多幾成、被樹和房子擋住的地方多補幾成；wall、air：房屋的角落、整體天光；top：房屋吃到的光太多的部分收掉幾成；hue：補的光偏暖一點，不然草會發藍
  even: Object.freeze({ maps: Object.freeze({ izlude: 0.15, geffen: 1, payon: 1, pay_arche: 1 }), sky: 0.6, fill: 0.35, wall: 0.35, air: 0.28, top: 0.95, hue: Object.freeze([1.08, 1, 0.78]) }),
  lamp: Object.freeze({ ground: 1.6, color: Object.freeze([1.25, 0.88, 0.46]), halo: 1.5 }),
});

const clamp01 = x => Math.min(1, Math.max(0, x)), smooth = x => { const c = clamp01(x); return c * c * (3 - 2 * c); };
// 這一刻屬於白天、黃昏、夜裡各幾成：elev＝太陽真的仰角（度），night＝夜的程度
export const hourOf = (elev, night) => { const dusk = (1 - smooth((elev - 6) / 22)) * (1 - smooth((night - 0.45) / 0.5)); return { night: smooth((night - 0.45) / 0.5), dusk, day: 1 - dusk - smooth((night - 0.45) / 0.5) }; };
export const blend = (T, h) => T.day.map((c, i) => c * h.day + T.dusk[i] * h.dusk + T.night[i] * h.night);
export const tones = (h, k = 'sun') => blend({ day: LOOK.day[k], dusk: LOOK.dusk[k], night: LOOK.night[k] }, h);
// 光影包這一刻的光（odin-gfx-world.mjs step 的 now）→ 換成這個樣子的。clear：晴的程度（陰雨天照原本的，不加重明暗）
export function lookLight(now, look, { elev, night, clear = 1, even = 0, flat = 1 }) {
  const h = hourOf(elev, night), by = (c, m, k) => c.map((x, i) => x * (1 + (m[i] - 1) * k)), out = { ...now };
  if (look.tone) { const s = tones(h, 'sun'), a = tones(h, 'sky'), k = clear, w = k * LOOK.model; out.sun = by(now.sun, s, k); out.sky = by(now.sky, a, k); out.msun = by(now.msun, s, w); out.msky = by(now.msky, a, w); }
  if (look.lamp) out.lamp = now.lamp.map((c, i) => c * LOOK.lamp.ground * LOOK.lamp.color[i]);
  if (look.tone && even) { // 別的城的影子：天光補多少，直射就少多少（顏色不變），曬到的平地一樣亮
    const E = LOOK.even, k = clear * (1 - night), x = even * k, lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], more = (c, by) => c.map((v, i) => v + lum(c) * by * E.hue[i]);
    out.sun = out.sun.map(c => c * Math.max(0.6, 1 - lum(out.sky) * E.sky * x / Math.max(lum(out.sun) * flat, 1e-6))); out.sky = more(out.sky, E.sky * x); out.msky = more(out.msky, E.air * x); out.fill = E.fill * x; out.even = [E.wall * x, E.top * k];
  }
  return out;
}
// 遠處淡進去的顏色與距離（原廠霧）：back＝鏡頭拉遠多少格
export const farAir = (h, back) => ({ near: LOOK.depth.near + back, far: LOOK.depth.far + back, rgb: blend(LOOK.depth, h) });

// ---- 地面凹凸：圖集亮度當高低。每張地磚佔 258 點（邊 1 點；高清貼圖包放大一倍，uCell 說一格幾點），取樣不跨出自己那一格。rg＝往 u、v 哪邊高，b＝比四周低多少（石縫）
const NL = JSON.parse('"\\n"'); // 同 odin-gfx-glsl.mjs
export const STONE_BAKE_FS = ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uSize; uniform float uCell; // 圖集幾點、一格幾點',
  'float h(vec2 p, vec2 cell) { return dot(textureLod(uSrc, clamp(p, cell + 1.5 * uCell / 258.0, cell + 256.5 * uCell / 258.0) / uSize, 0.0).rgb, vec3(0.3, 0.5, 0.2)); }',
  'void main() { vec2 p = vUv * uSize, cell = floor(p / uCell) * uCell, g = vec2(0.0); float mean = 0.0, own = h(p, cell);',
  '  for (int i = 0; i < 16; i++) { float a = float(i) * 0.7853982 + (i > 7 ? 0.3926991 : 0.0), r = (i > 7 ? 5.0 : 2.0) * uCell / 258.0; vec2 d = vec2(cos(a), sin(a)); float v = h(p + d * r, cell); g += d * v; mean += v; }',
  '  o = vec4(clamp(g * 0.9, -1.0, 1.0) * 0.5 + 0.5, clamp((mean / 16.0 - own) * 5.0, 0.0, 1.0), 1.0); }'].join(NL);
// 地面片段（光影包那一版 worldGround 之後再加工；錨點不見回 null＝照原本的）。貼圖怎麼轉都對：用螢幕上相鄰兩點推出貼圖和世界的關係
const STONE = [
  'uniform sampler2D uG211Stone; uniform vec4 uG211StoneK; // (凹凸, 縫暗, 1／淡出那一段多長, 從多遠開始淡)',
  'vec2 g211Stone(vec3 p) { float w = gl_FragCoord.w, far = 1.0 / w, k = clamp(1.0 - (far - uG211StoneK.w) * uG211StoneK.z, 0.0, 1.0); vec2 a = dFdx(p.xz), b = dFdy(p.xz), u = dFdx(vTextureCoord), v = dFdy(vTextureCoord), s = -normalize(uG211SunD.xz + 1e-4);',
  '  float det = a.x * b.y - a.y * b.x; if (k <= 0.0 || abs(det) < 1e-9) return vec2(0.0); vec2 t = (u * (s.x * b.y - s.y * b.x) + v * (a.x * s.y - a.y * s.x)) * sign(det); t /= max(length(t), 1e-9);',
  '  vec3 r = textureLod(uG211Stone, vTextureCoord, 0.0).rgb; return vec2(dot(r.rg * 2.0 - 1.0, t) * uG211StoneK.x, r.b * uG211StoneK.y) * k; }', // (朝太陽那邊斜多少, 縫多深)。結尾不能是註解：後面還接著原本那一行
].join(NL);
const LIT = 'return (uG211Sun * (nl * vG211Nl.y) + i) * wet + g211L; }';
export function lookGround(fs, look) {
  if (!look.stone) return fs; const f = replaceOnce(fs, 'uniform vec4 uG211Pud;', `uniform vec4 uG211Pud;${NL}${STONE}`);
  return f && replaceOnce(f, LIT, 'vec2 st = g211Stone(vG211Pos); return (uG211Sun * (nl * vG211Nl.y * clamp(1.0 + st.x, 0.2, 1.9)) + i * (1.0 + 0.35 * st.x)) * ((1.0 - st.y) * wet) + g211L * (1.0 + 0.5 * st.x - st.y); }');
}
// 人物的影子（uG211Flat 1＝這張圖是新的樣子）：算「太陽占這裡的光幾成」時，把平地當成正對太陽：太陽越低扣得越多，黃昏金色的地上影子會發綠。乘上平地真正吃到幾成（同 g211Face）
export const lookRead = fs => replaceOnce(fs, 'return vec3(g211Shadow(vG211Pos, smoothstep(0.3, 0.8, k)), k, 1.0);', 'return vec3(g211Shadow(vG211Pos, smoothstep(0.3, 0.8, k)) * mix(1.0, max(0.0, uG211SunD.w - uG211SunD.y) / (1.0 + uG211SunD.w), uG211Flat), k, 1.0);')?.replace('uniform float uG211World;', 'uniform float uG211World; uniform float uG211Flat;').replace('left = max(left, vec3(0.0));', 'left = clamp(left * mix(vec3(1.0), max(vec3(1.0), 0.75 * all), uG211Flat), 0.0, 1.0); // 曬到的地方已經收到最亮的那一色：影子照收過的算') ?? fs;
// 遠處的房屋、樹：貼圖讀小一點的那幾層＝細節變少，近處照原樣。uG211Far＝(從多遠開始, 1／多長)，跟著主角離鏡頭多遠走，主角站的那一帶一定清楚
export const lookModels = fs => { const f = replaceOnce(fs, 'vec4 g8lTexture(vec2 uv) { int s =', 'uniform vec2 uG211Far; vec4 g8lTexture(vec2 uv) { float far = 2.4 * clamp((1.0 / gl_FragCoord.w - uG211Far.x) * uG211Far.y, 0.0, 1.0) - 1.0; int s ='); return f && f.replace(/texture\((uG8lStack\[\d\]), p\)/g, 'texture($1, p, far)'); };
// 主角離鏡頭幾格（沿著看的方向）
export const heroDepth = (m, p) => (p ? Math.max(0, -(m[2] * p[0] - m[6] * p[2] + m[10] * p[1] + m[14])) : 0);
// 技能泛光：原本越亮的地方加越多，疊在特效正中央就是一片白。亮的地方少加
export const softSpill = fs => replaceOnce(fs, 'o = vec4(c + (c * 1.15 + 0.03) * texture(uWide, vUv).rgb * uGain.x + texture(uGlow, vUv).rgb * uGain.y, 1.0);', 'vec3 add = (c * 1.15 + 0.03) * texture(uWide, vUv).rgb * uGain.x + texture(uGlow, vUv).rgb * uGain.y; float top = max(c.r, max(c.g, c.b)); o = vec4(c + add * (1.0 - 0.8 * top * top), 1.0);') ?? fs;

// 圖集 → 凹凸小圖：圖集換了才算一次（載圖那一刻）。atlas＝{ tex, w, h }，每次上傳都是新的物件
export function createStone({ gl, WebGL, glState, vs }) {
  let tex = null, of = null, p = null;
  return {
    get tex() { return tex; },
    ready(atlas) {
      if (!atlas || atlas === of) { if (tex) { gl.activeTexture(gl.TEXTURE0 + LOOK.stone.unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.activeTexture(gl.TEXTURE0); } return tex; } of = atlas; /* 每格綁回自己那張：主角身上的星雲也用第 18 格（odin-strike-aura.mjs），以前星雲一出現，地面讀到它的亂數，每塊地磚各亮各的（使用者 12/30 斐揚）。已經綁著的 trackGlState 不送 */ const k = LOOK.stone.scale * atlas.cell / 258, w = Math.ceil(atlas.w / k), h = Math.ceil(atlas.h / k); p ??= WebGL.createShaderProgram.call(WebGL, gl, vs, STONE_BAKE_FS);
      if (tex) gl.deleteTexture(tex); tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + LOOK.stone.unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const fb = gl.createFramebuffer(), was = { fb: glState.fb, vp: [...glState.viewport], p: glState.program, b: glState.buffer, blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST) };
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
      gl.useProgram(p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlas.tex); gl.uniform1i(p.uniform.uSrc, 0); gl.uniform2f(p.uniform.uSize, atlas.w, atlas.h); gl.uniform1f(p.uniform.uCell, atlas.cell);
      const v = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.deleteVertexArray(v); gl.deleteBuffer(b);
      gl.bindFramebuffer(gl.FRAMEBUFFER, was.fb); gl.deleteFramebuffer(fb); gl.viewport(...was.vp); if (was.blend) gl.enable(gl.BLEND); if (was.depth) gl.enable(gl.DEPTH_TEST); gl.bindBuffer(gl.ARRAY_BUFFER, was.b); gl.useProgram(was.p); return tex;
    },
    leave() { if (tex) gl.deleteTexture(tex); tex = of = null; }, // 離開城鎮：小圖放掉（約 1 MB），編好的留著
    lost() { tex = of = p = null; },
  };
}
