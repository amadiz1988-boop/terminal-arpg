// G8L-294 大招「神王天威指滅」：四種手勢共用指滅、斷界輪替（odin-strike.mjs cast）。底片是影片（odin-finger-film.mjs），這裡把跟玩家有關的東西即時補上去：開頭負片與地面段用玩家當下的地圖、他自己的角色、收束時從外圈露出正在走的遊戲畫面。
// 傷害數字、中文總傷害、跳過、收據、死亡通知都沿用斷界的那一套（odin-strike.mjs），這裡只管畫面、玻璃裂痕的時刻與整支聲音。長相與時間照 12/29 定案的直式影片；格號一秒 30 格。
// 沒備好或開關關著＝照舊演斷界。寬畫布完整顯示直式底片，兩側補柔焦。
import { BLASTS, SIZE, createFilm, cropOf } from './odin-finger-film.mjs';
import { QUAKES, quakeAt } from './odin-strike-quake.mjs';

const f = n => n / 30;
// ★ 時刻（秒）。lift 負片定完開始往上拉、touch 指尖觸地（扣血）、wave 震波到腳下、ring 光環從外圈往中心收、shut 收完（玻璃這時才補）
export const AT = Object.freeze({ lift: f(22), join: f(36), sky: f(56), ground: f(372), dark: f(461), white: f(478), man: f(481), touch: f(475), wave: f(493), sum: f(535), open: f(588), ring: f(589), shut: f(628.6), end: f(659) });
// 接進斷界的時間表：sealAt＝觸地、sumAt＝總傷害、totalOf＝演完；open 什麼時候世界重新動起來（光環開始收的前一格，那時底片還蓋滿）；stun、pops、small 傷害數字晚多久開始、分散多久、縮成幾成
export const FINGER = Object.freeze({ still: 733, word: 0, hold: 0, cut: 1, shatter: 1, join: Math.round(AT.touch * 1000) - 735, roll: Math.round((AT.sum - AT.touch) * 1000), sum: 2000, heal: Math.round((AT.end - AT.sum) * 1000) - 2000, open: AT.open * 1000, shut: AT.shut * 1000, stun: 560, pops: 1350, small: 0.6 });
export const SOUND = Object.freeze({ url: '/ro/client/sky/finger-sound-71b9b0da9e10.m4a?v=71b9b0da9e10', bytes: 302614 });
export const fits = (w, h) => Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;
export function createFingerTurn(character) {
  let owner, next = true;
  return {
    wantsFinger() {
      const id = character();
      if (id !== owner) { owner = id; next = true; }
      return next;
    },
    complete(finger) { if (character() === owner && finger === next) next = !next; },
  };
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const table = rows => n => { let i = 1; while (i < rows.length - 1 && rows[i][0] < n) i++; const [a, b] = [rows[i - 1], rows[i]], k = clamp((n - a[0]) / (b[0] - a[0])); return a.slice(1).map((v, j) => v + (b[j + 1] - v) * k); };
// 下面三張表是從定案片量出來的（第幾格, 數值…）。拉高：離地倍率的自然對數、畫面轉幾度
export const liftAt = table([[21, 0, 0], [23, 0.03, 0.09], [25, 0.124, 0.38], [27, 0.285, 0.83], [29, 0.51, 1.45], [31, 0.802, 2.19], [33, 1.133, 3.06], [35, 1.476, 4.03], [37, 1.83, 5.08], [39, 2.198, 6.19], [41, 2.582, 7.34], [43, 2.982, 8.52], [45, 3.391, 9.71], [47, 3.779, 10.89], [49, 4.142, 12.04]]);
// 地平線：斜幾弧度、往下移多少（畫面高的幾成）、放大
export const horizonAt = table([[381, 0.3162, 0.13, 1.002], [396, 0.3179, 0.13, 1.004], [406, 0.3269, 0.13, 1.015], [411, 0.3296, 0.1254, 1.018], [416, 0.3318, 0.1096, 1.02], [421, 0.3336, 0.0877, 1.022], [426, 0.3355, 0.0651, 1.024], [431, 0.3377, 0.0467, 1.027], [436, 0.3405, 0.0277, 1.03], [441, 0.3434, 0.0099, 1.034], [446, 0.3455, 0.0003, 1.036], [461, 0.3473, 0, 1.038]]);
// 地面多亮：玩家的地圖乘多少（紅綠藍）、底片那塊空地要扣掉的底色（0～255）、角色乘多少
export const lightAt = table([[381, 0.52, 0.48, 0.45, 52, 45, 76, 0.9], [399, 0.52, 0.5, 0.5, 55, 49, 76, 0.9], [401, 0.54, 0.58, 0.53, 76, 69, 68, 0.9], [403, 0.66, 0.7, 0.52, 104, 100, 73, 1], [406, 0.28, 0.28, 0.16, 62, 55, 63, 0.85], [416, 0.27, 0.29, 0.16, 72, 63, 53, 0.8], [421, 0.15, 0.15, 0.11, 49, 39, 38, 0.75], [426, 0.1, 0.08, 0.05, 36, 25, 25, 0.7], [436, 0.08, 0.05, 0.03, 29, 17, 17, 0.62], [446, 0.07, 0.04, 0.02, 23, 13, 12, 0.6], [451, 0.05, 0.03, 0.01, 18, 10, 9, 0.45], [456, 0.02, 0.01, 0, 6, 3, 3, 0.14], [461, 0, 0, 0, 0, 0, 0, 0]]);
// 從雲底掉出來（372～381 格）：鏡頭由右上角放大 2.1 倍退回來。回 [畫面正中對到哪裡（橫、直）, 縮放]；曲線和離線算圖 mid.py veil 同一條
export const fallAt = n => { const e = 1 - (1 - clamp(((n - 98.8) / 30 - 8.98) / 0.42)) ** 2.6; return [0.42 + 0.08 * e, 0.36 + 0.14 * e, 1 / (2.1 - 1.1 * e)]; };
// 光環現在多大（畫面高為 1；上下壓扁 1.28）：外面露出玩家的地圖。還沒開始收＝大到蓋滿，收完＝-1
export const ringAt = q => { const p = (q - AT.ring) / (f(628.6) - AT.ring); return p >= 1 ? -1 : 0.8 * (1 - clamp(p) ** 1.9); };
const HEART = [530 / 1080, 1230 / 2340]; // 影片裡爆炸的正中（角色腳邊）

const NL = JSON.parse('"\\n"'); // 同 odin-glass-glsl.mjs：打包器會把字串裡的換行展開成真的行
// 一支程式畫三種底：uPart 0 開頭（負片的地圖往下掉）、1 只有影片、2 地面段。座標照離線算圖：q 以畫面正中為原點、畫面高為 1、往上為正
export const FINGER_FS = ['#version 300 es', 'precision highp float; in vec2 vP; out vec4 o; uniform vec2 uRes, uCrop; uniform sampler2D uFilm, uMap, uMan; uniform float uRaw, uPart, uHas, uPunch, uFade, uRing, uTall, uManK, uGrow;',
  'uniform vec3 uMove, uLift, uHorizon, uLight, uBase, uFall; uniform vec2 uFeet;',
  'float ss(float a, float b, float x) { return smoothstep(0.0, 1.0, (x - a) / (b - a)); } vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }',
  // 負片：越亮越黑、越暗越藍，邊緣發白（使用者定案的開頭）。gain：夜裡、暗的地圖先提到和定案那張一樣亮，才不會一片死藍、和影片接不起來
  'vec4 neg(vec2 s, float ln) { float d = exp(ln), a = uLift.z, c = cos(a), n = sin(a); vec2 p = vec2(s.x * uRes.x / uRes.y, s.y) * uPunch; p = vec2(c * p.x - n * p.y, n * p.x + c * p.y) * d; vec2 v = vec2(p.x * uRes.y / uRes.x, p.y) + 0.5, e = vec2(0.00204, 0.00094) * d * 0.9; float lod = 1.0 + ln * 1.443;',
  '  vec3 m = textureLod(uMap, vec2(v.x, 1.0 - v.y), lod).rgb; float gain = clamp(0.34 / max(dot(lin(textureLod(uMap, vec2(0.5), 12.0).rgb), vec3(0.3, 0.6, 0.1)), 0.01), 0.6, 8.0), Y = dot(lin(m), vec3(0.3, 0.6, 0.1)) * gain, w = pow(gain, 0.4) * dot(textureLod(uMap, vec2(v.x + e.x, 1.0 - v.y - e.y), lod).rgb - textureLod(uMap, vec2(v.x - e.x, 1.0 - v.y + e.y), lod).rgb, vec3(1.0));',
  '  vec3 g = mix(vec3(0.050, 0.060, 0.185), vec3(0.006, 0.008, 0.034), ss(0.02, 0.55, Y)) + vec3(0.10, 0.13, 0.34) * ss(0.0, 1.0, 1.0 - Y * 1.6) * 0.10 + vec3(0.42, 0.48, 0.95) * min(max(abs(w) - 0.16, 0.0) * 1.5, 0.9);',
  '  vec2 b = abs(v - 0.5); return vec4(pow(g, vec3(0.4545)), mix(1.0, ss(0.5, 0.26, b.x) * ss(0.5, 0.33, b.y), ss(0.03, 0.14, ln))); }',
  'vec3 sideFilm(vec2 uv, float edge, float side) { float b = mix(0.015, 0.10, smoothstep(0.0, 0.7, side)); vec2 p = vec2(edge + (0.5 - edge) * 2.0 * b, uv.y); vec2 d = vec2(b, b * 0.46);',
  '  return (textureLod(uFilm, p, 0.0).rgb * 2.0 + textureLod(uFilm, p - d, 0.0).rgb + textureLod(uFilm, p + d, 0.0).rgb + textureLod(uFilm, p + vec2(-d.x, d.y), 0.0).rgb + textureLod(uFilm, p + vec2(d.x, -d.y), 0.0).rgb) / 6.0; }',
  'void main() { vec2 at = vP / uRes, uv = 0.5 + (at - 0.5) * uCrop; float edge = clamp(uv.x, 0.0, 1.0), side = abs(uv.x - edge); vec2 fu = (vec2(edge, uv.y) - uMove.xy) / uMove.z; vec3 c = texture(uFilm, clamp(fu, 0.0, 1.0)).rgb; float k = 0.0;',
  '  if (uRaw > 0.5) c = textureLod(uMap, vec2(at.x, 1.0 - at.y), 0.0).rgb; else if (uPart < 0.5) { vec4 s = vec4(0.0); for (int i = 0; i < 6; i++) { vec4 v = neg(at - 0.5, mix(uLift.x, uLift.y, (float(i) + 0.5) / 6.0)); s += vec4(v.rgb * v.a, v.a); if (uLift.y - uLift.x < 0.002) { s *= 6.0; break; } } s /= 6.0; if (uHas < 0.5) c = s.rgb / max(s.a, 0.001); else c = mix(c, s.rgb / max(s.a, 0.001), s.a * uFade); }',
  '  else if (uPart > 1.5) { vec2 q = uFall.xy + (fu - 0.5) * uFall.z; float x = (q.x - 0.5) * 0.46154, y = q.y - 0.5, C = cos(uHorizon.x), S = sin(uHorizon.x), A = (x * C + y * S) / uHorizon.z, d = (y * C - x * S - uHorizon.y) / uHorizon.z - 0.185;',
  // 站在玩家腳邊、眼睛比人矮一點往地平線看：把俯視的地圖攤平在地上。0.082 角色多高、0.055 腳離地平線多遠（都是畫面高的幾成），超出地圖就鏡射
  '    float dep = max(d, 0.002), w = 0.082 * dep / 0.055; vec2 g = vec2((A + 0.02) / w, 0.537 * (1.0 / dep - 18.18)); vec2 u = uFeet + vec2(g.x * uTall * uRes.y / uRes.x, -g.y * uTall * 0.7); vec3 m = textureGrad(uMap, vec2(u.x, 1.0 - u.y), dFdx(u) * vec2(1.0, -1.0), dFdy(u) * vec2(1.0, -1.0)).rgb;',
  '    c = max(c + ss(0.0, 0.014, d) * uGrow * (m * uLight - uBase), 0.0); vec2 h = vec2((A + 0.02) / 0.082 / 1.9 + 0.5, ((0.055 - d) / 0.082 + 0.15) / 1.5); if (h.x > 0.0 && h.x < 1.0 && h.y > 0.0 && h.y < 1.0) { vec4 p = texture(uMan, h); c = c * (1.0 - p.a * uGrow) + p.rgb * uManK * uGrow; } }',
  '  if (side > 0.0 && uRaw < 0.5 && uHas > 0.5) { float fade = uPart < 0.5 ? 1.0 - uFade : 1.0; c = mix(c, sideFilm(uv, edge, side) * 0.8, smoothstep(0.0, 0.09, side) * fade); }',
  `  if (uRing < 0.8) { vec2 e = (fu + vec2(sign(uv.x - edge) * min(side, 0.16), 0.0) - vec2(${HEART[0].toFixed(5)}, ${HEART[1].toFixed(5)})) * vec2(0.46154, 1.28); k = ss(uRing - 0.015, uRing + 0.035, length(e)); }`, // 疊上去：影片＋後面的遊戲畫面 × k
  '  o = vec4(c * (1.0 - k), k); }'].join(NL);

// 整支聲音（已經混好、含玻璃聲）：解開放著，發動那一刻放；音量跟遊戲音效的設定，level 跳過時跟著畫面淡掉
export function createTrack({ context, volume, url = SOUND.url, get = u => fetch(u).then(r => { if (!r.ok) throw Error(`http-${r.status}`); return r.arrayBuffer(); }) }) {
  let buffer = null, state = 'idle', live = null; const stop = () => { if (!live) return; const { s, g } = live; live = null; try { s.stop(); } catch { /* 已經播完 */ } g.disconnect(); };
  return { get ready() { return state === 'ready' && context?.()?.state === 'running'; },
    load() { if (state !== 'idle' || !context?.()) return; state = 'loading'; Promise.resolve().then(() => get(url)).then(b => context().decodeAudioData(b)).then(b => { if (state === 'loading') { buffer = b; state = 'ready'; } }, error => { console.warn('[odin-finger] sound', error); if (state === 'loading') state = 'failed'; }); },
    start() {
      stop(); const c = context?.(); if (!buffer || c?.state !== 'running') return false;
      try { const s = c.createBufferSource(), g = c.createGain(); live = { s, g }; s.buffer = buffer; s.connect(g).connect(c.destination); this.level(1); s.onended = () => { if (live?.s === s) stop(); }; s.start(); return true; }
      catch { stop(); return false; }
    },
    level(k) { if (live) live.g.gain.value = Math.min(1, Math.max(0, volume())) * k; }, stop, free() { stop(); buffer = null; state = 'idle'; } };
}

// host：斷界給的 { gl, shade(程式, 值), prog()（這支的程式）, blit(貼圖)（貼滿現在的目標）, grab(貼圖, 寬, 高)（畫面複製進去）, own()（一張不超過 OWN_PX 的貼圖）}
// crack：擋風玻璃的裂痕（odin-glass-crack.mjs glass.crack；沒有就不裂）
export function createFinger({ gl, host, crack = null, context, volume, canvas = gl.canvas, make = createFilm, clock = () => performance.now() }) {
  if (!crack?.lend) crack = null; // 舞台檔還是舊的：不裂，其他照演
  let retryAt = null, retryDelay = 3000;
  let film = null, run = null; const track = createTrack({ context, volume });
  const drop = (...list) => { for (const t of list) if (t) gl.deleteTexture(t); }, ice = () => { if (run?.glass) { crack.lend(false); run.glass = null; } };
  const shown = q => (Math.abs(q - film.at) < 0.5 ? film.at + 0.004 : q); // 0.004：影片的時間會差一點點小數，少了它，地面段的第一格會露出影片裡示意用的草地。 影片現在給出來的是第幾秒：跟它對齊，手機慢了一兩格，地面、光環的邊也不會對不上
  const self = {
    load(sound = true) {
      if (film && !film.ready) {
        const { state, why } = film.diagnostics();
        if (state === 'failed') {
          // 只有暫時性網路或預熱中斷可重試。用既有暖機節拍，不開計時器或每幀重抓。
          if (run || !/^(TypeError|AbortError|NetworkError|TimeoutError|http-(408|429|5\d\d))$/.test(why)) return;
          if (retryDelay > 48000) return; // 3、12、48 秒各一次，避免持續下載。
          retryAt ??= clock() + retryDelay;
          if (clock() < retryAt || globalThis.document?.hidden || globalThis.navigator?.onLine === false) return;
          retryDelay *= 4;
          retryAt = null;
          film.stop(); film = null;
        }
      }
      film ??= make({ gl, canvas, blast: BLASTS.cathead });
      film.load();
      if (sound) track.load();
    },
    // 音效只在開場時嘗試播放，晚到不補播，避免音效下載卡住時一直看不到指滅。
    ready: () => Boolean(film?.ready), alive: () => film?.ready === true, played: () => run?.shown === true && self.alive(), live: () => run !== null,
    // map：放手那一幀的畫面（含怪和主角）；W、H 畫面 css px；man：主角 { x, y 腳, h 身高 }
    start({ map, W, H, man, seed, calm }) {
      const width = H * SIZE[0] / SIZE[1], wide = W > width;
      retryAt = null; retryDelay = 3000;
      const [sx, sy] = [man.x / W - 0.5, (man.y + 0.02 * H) / H - 0.5], [cx, cy] = cropOf(W, H), move = [clamp(sx * cx + 0.5 - HEART[0], -0.12, 0.12), clamp(sy * cy + 0.5 - HEART[1], -0.12, 0.12)]; // 爆炸的正中搬到主角腳邊；影片跟著放大一點才不會露邊
      const z = 1 + 2 * Math.max(Math.abs(move[0]) , Math.abs(move[1])); run = { map, plain: null, back: null, W, H, man, calm, crop: wide ? [W / width, 1] : [cx, cy], wide, aspect: H / W, move: wide ? [0, 0, 1] : [HEART[0] + move[0] - HEART[0] * z, HEART[1] + move[1] - HEART[1] * z, z], at: null, shut: false, waved: false, touched: false, key: '', glass: null };
      // 底片留在正中，寬畫布的角色疊圖移到片中的爆心。
      run.pose = wide ? { x: (HEART[0] - 0.5) * width + W / 2 - man.x, y: HEART[1] * H - 0.02 * H - man.y } : {};
      if (crack?.start('tall', seed, 14800)) run.glass = crack.lend(true); run.sounded = track.start();
    },
    // plain：同一個鏡頭、沒有人和怪的地圖；back：主角的背影
    ground(plain, back) { if (!run) { drop(plain, back); return; } run.stood = true; run.plain = plain; run.back = back; },
    bare: () => Boolean(run && !run.stood), // 只拿一次：地面段演完就還掉，不能再要一張（那一格會閃出地圖）
    // 畫一格（世界停著）。over 主角疊上去；回 false＝和上一格一樣，不用畫
    paint(q, over, always = false) {
      const r = run; if (q >= AT.lift - 0.06) film.sync(q); r.glass?.step(); if (!r.touched && q >= AT.touch) { r.touched = true; crack?.shock(); } if (!r.waved && q >= AT.wave) { r.waved = true; crack?.shock(); }
      // 拉高的前半秒只看時鐘（join 以前影片還被負片蓋著）：影片晚一點才開播，畫面照樣往上拉，不會停住
      const has = q >= AT.lift && film.upload(), v = has && q > AT.join ? shown(q) : q, shake = !r.wide && quakeAt(QUAKES.finger, q, { aspect: r.aspect, calm: r.calm }), key = `${v === q ? q : film.at}`; if (!always && !shake && key === r.key) return false; r.key = key;
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, screen = s => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (!s) gl.viewport(0, 0, W, H); else { const w = Math.round(W * s.scale), h = Math.round(H * s.scale); gl.viewport(Math.round((W - w) / 2 + s.x * W), Math.round((H - h) / 2 - s.y * W), w, h); } };
      if (r.map && v > AT.sky) { drop(r.map); r.map = null; } if (r.plain && v > AT.dark) { drop(r.plain, r.back); r.plain = r.back = null; }
      const part = v < AT.sky && r.map ? 0 : v >= AT.ground && v < AT.dark && r.plain ? 2 : 1, cracked = r.glass?.live() ?? false, own = cracked ? host.own() : null, still = q < AT.white; // 觸地頭兩三格「指滅」兩個字還在：只震玻璃
      if (own) { gl.bindFramebuffer(gl.FRAMEBUFFER, own.fb); gl.viewport(0, 0, own.w, own.h); } else screen(shake);
      self.base(q, v, part, has, r); if (v >= AT.man) over({ ...r.pose, k: smooth(AT.man, AT.man + 0.2, v) });
      if (own) { screen(still && q >= AT.touch ? null : shake); host.blit(own.tex); screen(shake); r.glass.draw(gl, { input: own.tex }); screen(null); } else if (shake) screen(null); if (has) r.shown = true; return true;
    },
    base(q, v, part, has, r) {
      const n = v * 30, { W, H, man } = r, blast = v >= AT.white, values = { uRes: [W, H], uCrop: r.crop, uRaw: q < 2 / 30 ? 1 : 0, uPart: part, uHas: has ? 1 : 0, uMove: blast ? r.move : [0, 0, 1], uRing: 1, uFilm: { unit: 0, tex: film.texture } };
      if (part === 0) { const [a, turn] = liftAt(n), [b] = liftAt(n + 1); Object.assign(values, { uMap: { unit: 1, tex: r.map }, uLift: [a, b, turn * Math.PI / 180], uPunch: 1 + 0.045 * Math.exp(-Math.max(q - 2 / 30, 0) * 9), uFade: 1 - smooth(2.6, 3.8, a) }); }
      if (part === 2) { const [red, green, blue, x, y, z, k] = lightAt(n); Object.assign(values, { uMap: { unit: 1, tex: r.plain }, uMan: { unit: 2, tex: r.back }, uHorizon: horizonAt(n), uLight: [red, green, blue], uBase: [x / 255, y / 255, z / 255], uManK: k, uFall: fallAt(n), uGrow: smooth(371, 375, n), uFeet: [man.x / W, man.y / H], uTall: man.h / H }); }
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(null); host.shade(host.prog(), values); gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    // 世界已經重新動起來、畫完了這一幀：影片疊上去，外圈露出遊戲畫面；最後是玻璃。over：主角
    ring(q, over, man = run.man) {
      const r = run; film.sync(q); r.glass?.step(); if (!r.shut && q >= AT.shut) { r.shut = true; crack?.heal(); }
      const v = film.upload() ? shown(q) : AT.shut; if (v < AT.shut) { const { W, H } = r; gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.SRC_ALPHA); gl.bindVertexArray(null); host.shade(host.prog(), { uRes: [W, H], uCrop: r.crop, uRaw: 0, uPart: 1, uHas: 1, uMove: r.move, uRing: ringAt(v), uFilm: { unit: 0, tex: film.texture } }); gl.drawArrays(gl.TRIANGLES, 0, 3); const radius = ringAt(v); if (radius > 0.03) over(r.wide ? { x: r.pose.x + r.man.x - man.x, y: r.pose.y + r.man.y - man.y, k: smooth(0.03, 0.14, radius) } : { k: 1 }); }
      if (r.glass?.live()) { const own = host.own(); host.grab(own.tex, own.w, own.h); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); r.glass.draw(gl, { input: own.tex }); }
    },
    // 玩家按跳過：影片停、玻璃交還給遊戲自己畫並開始補；補完了沒
    skip() { film.pause(); ice(); crack?.heal(); }, healed: () => !(crack?.diagnostics().set), level: k => { track.level(k); if (k <= 0) track.stop(); },
    stop() { if (!run) return; if (!run.shut) crack?.stop(); ice(); drop(run.map, run.plain, run.back); run = null; track.stop(); film?.rest(); },
    free(keepFilm = false) { self.stop(); if (keepFilm) { if (film?.ready) film.rest(true); } else { film?.stop(); film = null; } track.free(); }, lost() { run = null; crack?.lend(false); film?.stop(); film = null; track.stop(); },
    diagnostics: () => ({ film: film?.diagnostics() ?? null, sound: track.ready, live: run !== null, sounded: run?.sounded ?? null, glass: crack?.diagnostics() ?? null }),
  };
  return self;
}
export { SIZE };
