// G8L-211 颱風的大浪打上岸（只有 odin-sea-event.mjs SHORES 那幾段平的岸）：水漫過石板往裡衝、慢下來、退回海裡，留一層水膜和白沫；腳邊炸開的水花、身上滴下來的水。
// 幾點打上來、漫到第幾格、斜幾度，都照 odin-sea-event.mjs surges（遊戲伺服器推人用的是同一份）。上半是算式（沒有 WebGL，scripts/test-g211-odin-sea-surge.mjs 驗），下半是著色器字串；由 odin-sea-crash.mjs createFury 起、odin-sea.mjs 畫。
// 沒有頂點緩衝：形狀全用 gl_VertexID 算，一格只送幾個數字。只有水在岸上的那九秒多才畫。
// 原廠對照：roBrowserLegacy 的水只有一個高度，不會漫上岸。
import { SURGE, frontAt, inland, late, wadeAt } from './odin-sea-event.mjs';
import { smooth } from './odin-sea-swell.mjs';
// 時間都是「水漫過岸邊幾秒後」。hold 一道水在原地流幾秒（乘 tall 的 0.6 次方）：一下子到頂，再直線變薄到沒有——Van der Meer 等 2010（ICCE 32，式 8、10 與圖 10）實測，最厚 0.133·V^0.5 公尺、流 4.4·V^0.3 秒；back 往海裡退：從這段時間的幾成開始～退完；keep 退完還剩幾成；
// nose 前緣後面幾格最厚、比後面多幾成（Van der Meer 等 2022 第 3 章：前緣到了以後 0.1～0.2 秒流最快）、除以多少最厚那一下才剛好是 wadeAt；fall 浪頭砸在岸邊那一下：多高、第幾秒、多久、往裡幾格；last 白沫與水膜收完；side 岸還沒完的那兩頭多鋪幾格收掉
export const FLOOD = Object.freeze({ hold: 5.9, back: [0.36, 1.05], keep: 0.12, nose: [0.9, 0.35, 1.17], fall: [2.4, 0.35, 0.30, 1.15], last: 11, side: 4, far: 45, spray: 5 });
export const holdOf = w => FLOOD.hold * w.tall ** 0.6; // far：離那段岸幾格以內的人看到的是同一道浪；spray：水到不了、但會被潑到的再往裡幾格
export const windowOf = (w, side) => { const over = Math.abs(side) - w.shore.half; return w.shore.free ? Number(over <= 0) : 1 - smooth(0, FLOOD.side, over); }; // 沿岸偏 side 格的地方，水漫得到幾成遠：碼頭的邊＝到這裡為止；岸還沒完＝慢慢收掉
export function deepAt(w, t, d, side = 0) { // 往裡 d 格、沿岸偏 side 格：水現在多深（格）。同著色器 deep（那邊再加前緣的參差與浪花的起伏）
  const { back, keep, nose, fall } = FLOOD, at = t - late(w, side), T = holdOf(w), g = d < 0 ? 0 : frontAt(w.reach * windowOf(w, side), at) * (1 - (1 - keep) * smooth(back[0] * T, back[1] * T, at)) - d; if (!(g > 0)) return 0;
  const r = g / nose[0], body = wadeAt(w.tall, d) / nose[2] * Math.min(1, Math.max(0, 1 - (at - d / SURGE.speed) / T)) * (1 + nose[1] * r * Math.exp(1 - r)), down = fall[0] * w.tall * Math.exp(-(((at - fall[1]) / fall[2]) ** 2) - (d / fall[3]) ** 2);
  return (body + down) * (1 - Math.exp(-2.6 * g));
}
// ---- 人身上的水花。一份（row）八個數：(x, 高出水面幾格, z, 幾秒前)、(哪一種＋多大, 亂數, 往哪邊 x, z)，每份在著色器裡變成十片，大的是撕開的水片（水絲圖裁的），小的是水珠：
// 0 身上滴下來；1 水撞上腿，兩邊往下游噴成扇形，高到腰（Van der Meer 等 2022 圖 16、17）；2 整個人倒下炸開；3 水繞過腿、繞過躺著的身體那一圈白沫（水面切在人身上的那條直線也靠它蓋住）；4 水到不了的地方，被風帶過來潑在身上
export const DRIPS = 48, BEADS = 10, KIND = Object.freeze({ drip: 0, skid: 1, fall: 2, wade: 3, spray: 4 }), LIVE = Object.freeze([1.1, 0.8, 1.1, 0.5, 0.7]); // DRIPS：同時最多幾份；LIVE 每一種幾秒
export function createFlood({ ground = () => 0, wet = () => {}, rand = Math.random } = {}) { // ground(x, z)：地面高出水面幾格；wet(人, 多濕)：被水碰到
  const drips = Array.from({ length: DRIPS }, () => ({ t0: -1e9, kind: 0 })), rows = new Float32Array(DRIPS * 8), uni = new Float32Array(16), spot = [0, 0]; let w = null, t0 = 0, now = 0, n = 0, turn = 0, next = 0, met = new WeakSet(), ring = new WeakMap(), lain = new WeakMap();
  const since = () => now - t0, drop = (kind, x, y, z, dir, k, wait = 0) => { const r = drips[turn++ % DRIPS]; r.t0 = now + wait; r.kind = kind; r.k = k; r.x = x; r.y = y; r.z = z; r.dx = dir[0]; r.dz = dir[1]; r.seed = rand(); };
  return { rows, uni, get on() { return w !== null && since() > 0; }, get w() { return w; }, get t() { return since(); }, get n() { return n; },
    start(surge, at) { w = surge; t0 = at; next = 0; met = new WeakSet(); ring = new WeakMap(); lain = new WeakMap(); }, stop() { w = null; },
    deep(x, z) { if (!w) return 0; const [d, side] = inland(w.shore, x, z); return deepAt(w, since(), d, side); }, // 那一點的水現在多深
    // 人身上的水花（odin-nature-body.mjs fx）：滑的時候腳邊、倒下、躺著、滴水。只有真的泡在水裡、或剛離開水才有
    fx(kind, e, dir, k) { if (kind === 'lie') return void lain.set(e, now); if (!(kind in KIND)) return; const x = e.position[0] + 0.5, z = e.position[1] + 0.5, y = ground(x, z); if (kind === 'drip') return drop(KIND.drip, x, y, z, dir, 0.3 + 0.6 * k); drop(KIND[kind], x, y + this.deep(x, z) * 0.8, z, dir, kind === 'fall' ? 0.95 : 0.35 + 0.5 * k); },
    // 每格一次。people(f)：畫面上的每個人；水的前緣經過誰腳邊，誰就濺一下；水到不了的那幾格，被風帶過來的水花潑到
    step(t, people = () => {}) {
      now = t; if (w && since() > FLOOD.last) w = null; if (w && since() > 0 && since() < holdOf(w) + 1) {
        const s = since(), { shore, reach } = w, { land } = shore; people(e => {
          if (!e.position) return; const x = e.position[0] + 0.5, z = e.position[1] + 0.5, [d, side] = inland(shore, x, z), far = reach * windowOf(w, side), at = s - late(w, side); if (d < 0 || far <= 0 || d > reach + FLOOD.spray) return;
          const h = deepAt(w, s, d, side), r = ring.get(e); if (h > 0.05 && !(r?.t > now)) { const go = r ? Math.hypot(x - r.x, z - r.z) : 0, y = ground(x, z); ring.set(e, { t: now + 0.12, x, z }); drop(KIND.wade, x, y + h, z, land, now - lain.get(e) < 0.3 ? 0.95 : 0.3); if (go > 0.15 && go < 2) drop(KIND.skid, x, y + h * 0.8, z, [(x - r.x) / go, (z - r.z) / go], 0.12); } // 在水裡走：每步小小一朵
          if (met.has(e) || s > 2.6) return; const dry = d > far * 0.97; if (dry ? at < 1.0 + (d - far) * 0.09 : frontAt(far, at) < d) return; met.add(e); const y = ground(x, z);
          if (dry) for (let i = 0; i < 3; i++) drop(KIND.spray, x, y, z, land, 0.6, i * 0.13); else for (const i of [0, 0.07]) drop(KIND.skid, x - land[0] * 0.25, y + 0.1, z - land[1] * 0.25, land, Math.max(0.5, 1 - d / reach), i); wet(e, dry ? 0.35 : 0.8);
        });
        if (s >= next && s < 1.15) { next = s + 0.11; const side = (rand() * 2 - 1) * shore.half * 0.95, d = Math.max(0.2, frontAt(reach, s - late(w, side)) - 0.5); spot[0] = shore.o[0] + shore.along[0] * side + land[0] * d; spot[1] = shore.o[1] + shore.along[1] * side + land[1] * d; drop(KIND.skid, spot[0], ground(spot[0], spot[1]) + 0.3, spot[1], land, 0.9 - 0.5 * s); } // 前緣一路往前噴水珠
      }
      n = 0; for (const r of drips) { const age = now - r.t0; if (age < 0 || age > LIVE[r.kind]) continue; rows.set([r.x, r.y, r.z, age, r.kind + Math.min(r.k, 0.99), r.seed, r.dx, r.dz], n++ * 8); }
      if (w) { const { o, land, along, half, free } = w.shore, y = ground(o[0] + land[0] * 2.5, o[1] + land[1] * 2.5); uni.set([o[0], o[1], land[0], land[1], along[0], along[1], half, Number(free), since(), w.reach, w.tall, late(w, 1), y, (Math.abs(o[0] * 0.37 + o[1] * 0.73 + w.at * 1e-4) % 1), 1, holdOf(w)]); }
    },
  };
}
const NL = JSON.parse('"\\n"'), num = x => (Number.isInteger(x) ? `${x}.0` : String(x)), COLS = 40, ROWS = 24;
export const FLOOD_POINTS = COLS * ROWS * 6, DRIP_POINTS = BEADS * 6;
// ---- 水片。uS：0 (岸邊中間 x, z, 往陸地 x, z)、1 (沿岸 x, z, 半寬, 兩頭是碼頭邊)、2 (漫過岸邊幾秒, 漫到第幾格, 多高, 沿岸每格晚幾秒)、3 (地面高出水面幾格, 亂數, 淡掉剩幾成, 一道水流幾秒)
// 網格：沿岸 COLS 欄、往裡 ROWS 排，排在前緣附近的最密（滾起來的那一道在那裡）。顏色和海面同一套（odin-sea-glsl.mjs TINT），泡沫用同一張圖
export const floodCode = top => {
  const { back, keep, nose, fall, side, last } = FLOOD;
  const vs = [...top, 'uniform vec4 uS[4]; out vec4 vA; out vec4 vB; out vec3 vN; out vec3 vP; flat out vec3 vFoam, vOld, vAmb;',
    `float front(float R, float t) { float s = ${num(SURGE.run / SURGE.speed)} * R; return t <= 0.0 ? 0.0 : t < s ? ${num(SURGE.speed)} * t : R - ${num(1 - SURGE.run)} * R * exp(-${num(SURGE.speed)} * (t - s) / max(${num(1 - SURGE.run)} * R, 1e-3)); }`, // 同 odin-sea-event.mjs frontAt
    'float reachOf(float s) { float w = uS[1].w > 0.5 ? 1.0 : 1.0 - smoothstep(0.0, ' + num(side) + ', abs(s) - uS[1].z); return uS[2].y * w * (1.0 + 0.07 * sin(s * 0.61 + uS[3].y * 6.3) + 0.05 * sin(s * 1.37 + uS[3].y * 11.0)); }', // 前緣沿岸有前有後，不是一條直線
    // x 水多深、y 離水體前緣幾格
    `vec2 deep(float d, float s) { float t = uS[2].x - s * uS[2].w, R = reachOf(s), g = front(R, t) * (1.0 - ${num(1 - keep)} * smoothstep(${num(back[0])} * uS[3].w, ${num(back[1])} * uS[3].w, t)) - d; if (g <= 0.0) return vec2(0.0, g); float e = max(d, 0.0), r = g / ${num(nose[0])}, q = (t - ${num(fall[1])}) / ${num(fall[2])}, body = ${num(SURGE.wade / nose[2])} * uS[2].z * exp(-e / ${num(SURGE.thin)}) * clamp(1.0 - (t - e / ${num(SURGE.speed)}) / uS[3].w, 0.0, 1.0), lump = ${num(nose[1])} * r * exp(1.0 - r), down = ${num(fall[0])} * uS[2].z * exp(-q * q - e * e / ${num(+(fall[3] ** 2).toFixed(4))});`,
    '  float n = textureLod(uGust, vec2(s, d - 0.85 * front(R, t)) * 0.085 + uS[3].y, 1.0).r - 0.5, m = textureLod(uGust, vec2(s, d - 0.85 * front(R, t)) * 0.21 - uS[3].y, 1.0).g - 0.5; return vec2((body * (1.0 + lump * (1.0 + 2.0 * n)) * (1.0 + 0.55 * n + 0.45 * m) + down * (1.0 + 0.5 * n)) * (1.0 - exp(-2.6 * g)), g); }', // 水面一坨一坨的，跟著水走；砸下來的浪頭只有大起伏，不會冒出一根根尖峰
    'void main() {',
    `  int k = gl_VertexID / 6, v = gl_VertexID % 6; vec2 e = vec2(v == 1 || v == 4 || v == 5 ? 1.0 : 0.0, v == 2 || v == 3 || v == 5 ? 1.0 : 0.0); float L = uS[1].z + ${num(side)} * (1.0 - uS[1].w), s = mix(-L, L, (float(k % ${COLS}) + e.x) / ${num(COLS)}), t = uS[2].x - s * uS[2].w, R = reachOf(s), F = front(R, t), q = (float(k / ${COLS}) + e.y) / ${num(ROWS)}, d = min(F + 0.45, F * 1.5) * (1.0 - pow(q, 1.6));`,
    `  float w = clamp((t / uS[3].w - ${num(back[0])}) / ${num(1 - back[0])}, 0.0, 1.0); vec2 h = deep(d, s); float dd = (deep(d + 0.12, s).x - deep(d - 0.12, s).x) / 0.24, ds = (deep(d, s + 0.2).x - deep(d, s - 0.2).x) / 0.4; vec2 p = uS[0].xy + uS[1].xy * s + uS[0].zw * (d - 0.15); vN = normalize(vec3(-dd * uS[0].z - ds * uS[1].x, 1.0, -dd * uS[0].w - ds * uS[1].y));`,
    '  vP = vec3(p.x, uLevel.x + uS[3].x + 0.05 + h.x, p.y); vA = vec4(s, d, t, h.x); vB = vec4(h.y, F - d, 0.85 * F - 0.55 * R * w * w, (uS[1].w > 0.5 ? smoothstep(0.0, 0.7, uS[1].z - abs(s)) : 1.0) * uS[3].z);', // vB.z：這裡的水到現在總共往裡走了幾格（退的時候越來越快）；vB.w：碼頭兩邊的水掉下去，收掉
    '  vAmb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; vAmb *= vAmb; vAmb = mix(vec3(dot(vAmb, vec3(0.3, 0.5, 0.2))), vAmb, 0.77); vec3 lit = uSunC.rgb * max(uSunD.y, 0.0); vFoam = vec3(0.80, 0.84, 0.85) * (vAmb * (1.25 + 1.55 * uStorm.x) + lit * 0.75); vOld = vec3(0.20, 0.52, 0.52) * (vAmb + lit * 0.4);', // 同 TINT
    '  gl_Position = uVP * vec4(vP.x, -vP.y, vP.z, 1.0);', '}'].join(NL);
  const fs = [...top, 'uniform vec4 uS[4]; in vec4 vA; in vec4 vB; in vec3 vN; in vec3 vP; flat in vec3 vFoam, vOld, vAmb; out vec4 color;', 'void main() {',
    '  float t = vA.z, T = uS[3].w, back = smoothstep(0.32 * T, 0.55 * T, t); vec2 q = vec2(vA.x, vA.y - vB.z - vA.w), sq = vec2(1.0, mix(1.0, 0.36, back)); vec3 g = texture(uGust, q * 0.12 + uS[3].y).rgb, V = uEye.xyz - vP; float D = length(V); V /= D;', // q：減掉水深＝順著坡面量，陡的地方花紋才不會拉成一條條；sq：往前衝時一團團、退的時候順著水流拉長
    '  vec2 a = texture(uFoam, q * sq * 0.21 + (g.rg - 0.5) * 0.10).ra, b = texture(uFoam, q * sq * 0.47 + 0.37 - (g.gb - 0.5) * 0.12).ra, m = texture(uMarble, q * sq.yx * vec2(0.13, 0.13) + g.br * 0.05).ra; float fn = a.x * 0.54 + b.x * 0.36 + b.y * 0.10, rag = (g.r - 0.5) * 1.1 + (a.x - 0.5) * 0.8;',
    `  float in1 = smoothstep(0.0, mix(0.22, 1.7, back), vB.x + rag) * (1.0 - smoothstep(0.88 * T, 1.04 * T, t)), lip = smoothstep(0.9, 2.2, vA.w), film = smoothstep(0.0, 0.6, vB.y + rag - 0.3) * (1.0 - smoothstep(T, ${num(last)}, t + g.b * 1.6)); in1 *= 1.0 - lip * (1.0 - smoothstep(0.10, 0.55, dot(vN, V)) * smoothstep(0.30, 0.62, fn));`, // lip：砸下來的浪頭（水深超過一格）撕成水絲、輪廓淡掉，不是一片布；in1 水體；film 退了以後還濕的那一片
    // 白沫幾成：前緣往後三公尺（四格）幾乎全白，再後面是一張張破網（論文圖 10 空拍）、退的時候變成一條條；水走了留在石板上慢慢破掉（實片 youtube RaEeQ7pNBUs 1:11 以後草地上的白沫至少 7 秒）
    '  float gap = max(vB.x + rag, 0.0), cov = in1 * (1.10 * exp(-gap * 0.28) * (1.0 - 0.75 * back) + 0.66 * exp(-0.22 * t) + 0.5 * exp(-vA.y * 0.45 - t * 0.7)), left = film * 0.66 * exp(-0.15 * max(t - 2.0, 0.0)) * (0.4 + 0.9 * g.g); cov = max(cov, left); float foam = clamp((fn - 1.0 + cov) * 2.3, 0.0, 1.0); foam = max(foam * (0.55 + 0.45 * foam), clamp((m.x + m.y * 0.5) * cov * 1.1 - 0.28, 0.0, 0.8) * max(in1, film * 0.8));',
    '  float e1 = texture(uFoam, q * sq * 0.21 + (g.rg - 0.5) * 0.10 + 0.016 * (V.xz * 0.6 + uSunD.xz * 0.4), 1.2).r, relief = clamp((a.x - e1) * 2.0, -0.6, 0.6) * (1.0 - 0.7 * smoothstep(0.62, 1.0, cov)) + (g.r - 0.5) * 0.9 * smoothstep(0.62, 1.0, cov);', // 團塊朝鏡頭的那一側暗、背面亮：白裡面要有厚薄。厚成一片的地方只留大塊的明暗，細的皺褶會像揉過的紙
    '  vec3 n = normalize(vN + vec3(b.x - 0.5, 0.0, a.x - 0.5) * (0.35 * in1 + 0.05)); float f1 = 1.0 - clamp(dot(n, V), 0.0, 1.0), f2 = f1 * f1, F = 0.03 + 0.75 * f2 * f2 * f1; vec3 R = reflect(-V, n); R.y = max(R.y, 0.02); vec3 refl = textureLod(uSkyR, 0.5 + 0.4762 * R.xz / (1.0 + R.y), 2.0 + 1.5 * in1).rgb; refl *= refl; refl = mix(refl, dot(refl, vec3(0.3, 0.5, 0.2)) * vec3(0.72, 0.86, 0.86), 0.7 * uStorm.x);',
    '  float slope = clamp(0.5 + 0.9 * dot(n.xz, normalize(V.xz + 1e-4)), 0.0, 1.0), body = in1 * (1.0 - exp(-vA.w * 3.4)) * 0.94; vec3 water = vOld * (0.62 + 0.55 * slope);', // 滾起來的那一面朝鏡頭：水薄、透青綠
    '  float al = max(body, film * (0.06 + 0.9 * F)); vec3 lin = mix(water * body, refl, F) * step(0.001, al), white = vFoam * (0.66 + 0.40 * fn + 0.55 * relief) * mix(0.72, 1.06, slope); float w = foam * 0.95; lin = lin * (1.0 - w) + white * w; al = (al + w * (1.0 - al)) * vB.w; if (al < 0.01) discard;',
    '  float fog = 1.0 - exp(-D * uAir.a); vec3 c = mix(sqrt(clamp(lin / max(w + (1.0 - w) * max(body, 0.001 + F), 0.001), 0.0, 1.0)), uAir.rgb, fog); color = vec4(c * al, al);', '}'].join(NL);
  return [vs, fs];
};
// ---- 人身上的水花。uD：createFlood rows；重力同海面 16.3 格／秒²，落到地上（水面下）就沒了。每份前幾片是撕開的水片：水絲圖照厚薄裁（同撞牆的水花），一點畫一個像素，越飛越散、越撕越碎；其餘是拉長的水珠
export const dripCode = top => [[...top, `uniform vec4 uD[${DRIPS * 2}]; out vec2 vQ; flat out vec4 vC; flat out vec4 vS;`, 'void main() {', '  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vC = vS = vec4(0.0);',
  `  int r = gl_VertexID / ${DRIP_POINTS}, j = gl_VertexID % ${DRIP_POINTS} / 6, v = gl_VertexID % 6; vec4 a = uD[2 * r], b = uD[2 * r + 1]; int kind = int(b.x); float k = fract(b.x), i = float(j) + 1.0, t = a.w, web = 0.0, fall = 1.0, size = 0.0, pull = 0.12, tail = 0.018; vec3 h = fract(i * vec3(0.618034, 0.754878, 0.569840) + b.y * vec3(1.0, 7.31, 13.7)), p = a.xyz, u = vec3(0.0); vec2 side = vec2(-b.w, b.z), E = normalize(uEye.xz - a.xz);`,
  '  if (kind == 0) { t -= h.x * 0.62; pull = 0.35; p += vec3((h.y - 0.5) * 0.85, 0.45 + 1.35 * h.z, (h.x - 0.5) * 0.5); }',
  '  else if (kind == 1) { u = vec3(b.zw * (0.3 + 3.2 * h.x) + side * (h.y - 0.5) * 5.0, 2.0 + 3.6 * h.z).xzy * (0.45 + 0.75 * k); if (j < 5) { web = 1.35 * min(1.0, 0.35 + 9.0 * t) - 1.6 * t; size = (0.11 + 0.13 * h.y) * (0.7 + 0.6 * k) * (0.7 + 2.2 * t); tail = 0.06; } }',
  '  else if (kind == 2) { float w = 6.2832 * h.x; u = vec3(cos(w) * (1.2 + 2.6 * h.y), 2.2 + 4.2 * h.z, sin(w) * (1.2 + 2.6 * h.y)) * k; if (j < 6) { web = 1.40 * min(1.0, 0.35 + 9.0 * t) - 1.2 * t; size = (0.15 + 0.16 * h.y) * (0.7 + 2.0 * t); tail = 0.055; } }',
  '  else if (kind == 3) { float s = (h.x - 0.5) * (k > 0.6 ? 2.1 : 0.75); p.xz += vec2(-E.y, E.x) * s + E * (0.04 + 0.40 * h.y) + b.zw * t * 0.4; p.y += 0.03; fall = 0.0; web = max((0.75 + 0.45 * h.y) * sin(6.2832 * t), 0.01); size = (0.13 + 0.17 * h.z) * (0.75 + t); pull = 0.3; }',
  '  else { p += vec3(b.z, 0.0, b.w) * -(0.5 + 0.9 * h.x) + vec3(side.x, 0.0, side.y) * (h.y - 0.5) * 1.3; p.y += 0.9 + 1.1 * h.z; u = vec3(b.zw * (2.4 + 2.6 * h.x), 1.4 * h.y - 0.4).xzy; k = 1.0; tail = 0.030; if (j < 1) { web = 0.95 - 1.3 * t; size = (0.05 + 0.04 * h.y) * (0.8 + 1.4 * t); tail = 0.08; } }',
  '  if (t < 0.0) return; p += u * t; p.y -= 8.15 * t * t * fall; u.y -= 16.3 * t * fall; if (fall > 0.5 && p.y < a.y - 0.05) return;',
  '  vec2 e = vec2(v == 1 || v == 4 || v == 5 ? 1.0 : -1.0, v == 2 || v == 3 || v == 5 ? 1.0 : -1.0); vec3 q = vec3(p.x, uLevel.x + p.y, p.z), q2 = q + u * tail; vec4 A = uVP * vec4(q.x, -q.y, q.z, 1.0), B = uVP * vec4(q2.x, -q2.y, q2.z, 1.0); if (A.w < 1.0 || B.w < 1.0) return;',
  '  float px = uPx.x * uPx.y * 0.5 / A.w, rad = web > 0.0 ? size : (0.012 + 0.018 * h.y * h.y) * (0.8 + 0.5 * k); size = max(rad * px, 0.9); vec2 res = 0.5 * uPx.x * vec2(length(vec3(uVP[0].y, uVP[1].y, uVP[2].y)) / length(vec3(uVP[0].x, uVP[1].x, uVP[2].x)), 1.0);', // res：半個畫面幾點寬、幾點高（參數裡只有高，寬從投影算）
  '  vec2 s0 = A.xy / A.w * res, s1 = B.xy / B.w * res, dir = s1 - s0; float len = length(dir); dir = len > 0.5 ? dir / len : vec2(0.0, 1.0); vec3 V = uEye.xyz - q; float D = length(V), half2 = 0.5 * len + size * (kind == 3 ? clamp(V.y / D, 0.3, 1.0) : 1.0); vec2 at = mix(s0, s1, 0.5) + dir * e.y * half2 + vec2(-dir.y, dir.x) * e.x * size; vec4 N = uVP * vec4(q.x + V.x / D * (pull + rad), -q.y - V.y / D * (pull + rad), q.z + V.z / D * (pull + rad), 1.0); gl_Position = vec4(at / res * A.w, N.z / N.w * A.w, A.w); vQ = e; vS = vec4(web, vec2(size, half2) / 256.0, h.x * 7.0 + b.y * 3.0);',
  '  vec3 am = textureLod(uSkyR, vec2(0.5), 7.0).rgb; am *= am; am = mix(vec3(dot(am, vec3(0.3, 0.5, 0.2))), am, 0.5); vC = vec4(sqrt(clamp((am * (1.45 + 1.55 * uStorm.x) + uSunC.rgb * max(uSunD.y, 0.0) * 0.7) * (web > 0.0 ? vec3(0.80, 0.85, 0.86) : vec3(0.90, 0.96, 0.98)), 0.0, 1.0)), min(1.0, rad * px / 0.9) * (kind == 3 ? 0.7 : 0.88) * smoothstep(1.0, 2.5, A.w));', '}'].join(NL),
['#version 300 es', 'precision mediump float; uniform sampler2D uGrain; in vec2 vQ; flat in vec4 vC; flat in vec4 vS; out vec4 color;', 'void main() {', '  float r = dot(vQ, vQ), a = (1.0 - smoothstep(0.55, 1.0, r)) * (0.60 + 0.40 * r), lit = 0.78 + 0.45 * (1.0 - smoothstep(0.1, 0.7, distance(vQ, vec2(-0.25, 0.40)))); if (r > 1.0) discard;',
  '  if (vS.x > 0.0) { vec2 g = textureLod(uGrain, vQ * vS.yz + vS.w, 0.0).ra; float d = (1.0 - r) * vS.x - 0.10 - g.x * 0.85; a = mix(0.55, 1.0, smoothstep(0.05, 0.40, d)) * smoothstep(0.0, 0.12, d) * smoothstep(0.10, 0.55, vS.x); lit = 0.72 + 0.26 * g.y + 0.08 * vQ.y + 0.16 * clamp(d, 0.0, 1.0); }', // 水絲圖：R＝厚到幾成時這一點有水，A＝從上面打光的明暗
  '  a *= vC.a; if (a < 0.02) discard; color = vec4(min(vC.rgb * lit, 1.0) * a, a);', '}'].join(NL)];
