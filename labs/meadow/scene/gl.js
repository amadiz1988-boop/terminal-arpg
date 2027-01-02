// WebGL2 薄層：著色器轉換、網格、畫面緩衝。不用任何套件。
/** 頂點階段查影子（草、葉片）：Windows 的驅動在頂點階段不能用比較式影子貼圖，讀原始深度自己比 */
export const DEEP = () => SHADOW.replace('uniform highp sampler2DShadow uShade0, uShade1, uShadeMan', 'uniform highp sampler2D uDeep0, uDeep1, uDeepMan').replace(/uShade/g, 'uDeep').replace(/#define WIDE.*\n/, '#define WIDE(s, p, e) TAP(s, p, e)\n').replace(/#define TAP.*\n/, '#define ONE(s, p, x, y) step((p).z, textureLod(s, (p).xy + vec2(x, y), 0.0).r)\n#define TAP(s, p, e) ((ONE(s, p, 0.0, 0.0) * 2.0 + ONE(s, p, e, e * 0.4) + ONE(s, p, -e * 0.4, e) + ONE(s, p, -e, -e * 0.4) + ONE(s, p, e * 0.4, -e)) / 6.0)\n');
/** three 風格的 GLSL → WebGL2。陰影：foot＝整片吃腳下那一點的影子（頂點算一次），false＝每個像素自己查 */
/** 畫影子貼圖時用：不查影子 */
export const NONE = 'float shadeAt(vec3 at) { return 1.0; }';
/** 地面專用：景物的影子先算好鋪在地上（一張小圖），讀一次就好；小圖沒蓋到的地方照舊現算 */
export const LAID = () => SHADOW.replace('/** 會走動的角色', `uniform sampler2D uPlot; uniform vec3 uPlotAt; uniform vec4 uPlotIn; // 小圖的角落（x、z）和一米佔幾分之一；算好的範圍（x、z 從哪到哪）
float laid(vec3 at) { return at.x > uPlotIn.x && at.z > uPlotIn.y && at.x < uPlotIn.z && at.z < uPlotIn.w ? textureLod(uPlot, (at.xz - uPlotAt.xy) * uPlotAt.z, 0.0).r : sceneShade(at); }
/** 會走動的角色`).replace('float s = sceneShade(at);', 'float s = laid(at);');
/** 角色小影子圖的邊長（格） */
export const MAN = 80;
export const SHADOW = `
uniform highp sampler2DShadow uShade0, uShade1, uShadeMan; uniform mat4 uSun0, uSun1, uSunMan; uniform vec2 uTexel; uniform vec4 uSplit;
#define TAP(s, p, e) ((textureLod(s, p, 0.0) * 2.0 + textureLod(s, p + vec3(e, e * 0.4, 0.0), 0.0) + textureLod(s, p + vec3(-e * 0.4, e, 0.0), 0.0) + textureLod(s, p + vec3(-e, -e * 0.4, 0.0), 0.0) + textureLod(s, p + vec3(e * 0.4, -e, 0.0), 0.0)) / 6.0)
// 遠的那張一格約 6 公分，邊緣要柔：六點，位置和輕重是照原本九點的模糊形狀擬合出來的（最小平方）
#define WIDE(s, p, e) (textureLod(s, p + vec3(0.053, -0.037, 0.0) * (e), 0.0) * 0.253 + textureLod(s, p + vec3(-1.000, -0.363, 0.0) * (e), 0.0) * 0.126 + textureLod(s, p + vec3(-0.515, 1.047, 0.0) * (e), 0.0) * 0.162 + textureLod(s, p + vec3(-1.281, -1.315, 0.0) * (e), 0.0) * 0.127 + textureLod(s, p + vec3(1.133, -1.252, 0.0) * (e), 0.0) * 0.170 + textureLod(s, p + vec3(1.195, 1.004, 0.0) * (e), 0.0) * 0.162)
float sceneShade(vec3 at) {
    vec3 p = (uSun0 * vec4(at, 1.0)).xyz; vec2 q = abs(p.xy - 0.5);
    // 照離鏡頭的深度換張，交界淡接（原作也是這樣，所以遠處樹影是圓順的）
    float s = 1.0, k = uTexel.x > 0.0 && max(q.x, q.y) < 0.49 && p.z < 1.0 ? 1.0 - smoothstep(0.62, 0.92, dot(vec4(at, 1.0), uSplit)) : 0.0;
    if (k > 0.0) s = TAP(uShade0, p, uTexel.x);
    if (k >= 1.0) return s;
    p = (uSun1 * vec4(at, 1.0)).xyz; q = abs(p.xy - 0.5); float rim = max(q.x, q.y);
    return mix(rim > 0.495 || p.z > 1.0 ? 1.0 : mix(WIDE(uShade1, p, uTexel.y * 1.5), 1.0, smoothstep(0.44, 0.495, rim)), s, k);
}
/** 會走動的角色自己一張小影子圖，每格都新；景物那張隔一陣子才重畫 */
float shadeAt(vec3 at) {
    float s = sceneShade(at); vec3 p = (uSunMan * vec4(at, 1.0)).xyz; vec2 q = abs(p.xy - 0.5);
    if (max(q.x, q.y) < 0.46 && p.z < 1.0) { float e = 1.5 / ${MAN.toFixed(1)}; s = min(s, WIDE(uShadeMan, p, e)); }
    return s;
}
`;
export function convert(src, vertex, { foot = false, defs = '', ext = '', shadow = foot ? DEEP() : SHADOW } = {}) {
  let s = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '').replace(/#include <(common|lights_pars_begin|tonemapping_fragment|colorspace_fragment)>/g, '').replace(/\b(cast|sample|filter|input|output|partition|active|half|fixed|resource|patch|common|class|union|enum|typedef|template|this|goto|inline|noinline|public|static|extern|external|interface|long|short|double|unsigned|superp|namespace|using|asm|subroutine)\b/g, '$1_'); // WebGL2 的保留字，原作拿來當變數名
  const place = 'transpose(mat3(viewMatrix)) * (mvPosition.xyz + transformedNormal * 0.03) + cameraPosition';
  if (vertex) s = s.replace('#include <shadowmap_pars_vertex>', foot ? shadow + 'varying float vShade;' : 'varying vec3 vShadowAt;').replace(/#include <shadowmap_vertex>/g, foot ? `vShade = shadeAt(${place});` : `vShadowAt = ${place};`);
  else s = s.replace('#include <shadowmap_pars_fragment>', foot ? 'varying float vShade;' : shadow + 'varying vec3 vShadowAt;').replace('#include <shadowmask_pars_fragment>', foot ? 'float getShadowMask() { return vShade; }' : 'float getShadowMask() { return shadeAt(vShadowAt); }');
  const own = n => vertex && new RegExp(`\\b${n}\\b`).test(s) && !new RegExp(`attribute \\w+ ${n}\\b`).test(s) ? `in vec3 ${n};\n` : '';
  const head = `#version 300 es\n${vertex ? ext : ''}precision highp float; precision highp int; precision highp sampler2D;\nuniform mat4 viewMatrix, projectionMatrix; uniform vec3 cameraPosition, uStand; /* 算遠近用的站位，見 main.js 的 stand */\n${own('position')}${own('normal')}${vertex ? '' : 'layout(location = 0) out vec4 fragColor;\n'}${defs}\n${/\buWave\b/.test(s) && !/uWave = /.test(s) ? 'const float uWave = 1000.0;\n' : ''}`;
  s = s.replace(/\battribute\b/g, 'in').replace(/\bvarying\b/g, vertex ? 'out' : 'in').replace(/\btexture2D\b/g, 'texture').replace(/\bgl_FragColor\b/g, 'fragColor'); return head + s;
}
export function glOf(canvas, gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' })) {
  if (!gl) throw new Error('這台裝置沒有 WebGL2');
  gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'); gl.getExtension('OES_texture_float_linear'); const aniso = gl.getExtension('EXT_texture_filter_anisotropic'), U = {}, units = new Map(), stats = { by: {},  draws: 0, tris: 0 };
  const shader = (type, text, name) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); s.src = text; s.label = name; return s; };
  const raw = gl.createSampler(); for (const [a, b] of [[gl.TEXTURE_COMPARE_MODE, gl.NONE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.samplerParameteri(raw, a, b);
  const pending = [];
  /** 先全部送編譯，最後一起檢查（不逐支等） */
  function program(name, vs, fs, opt = {}) { const p = gl.createProgram(), a = shader(gl.VERTEX_SHADER, convert(vs, true, opt), name), b = shader(gl.FRAGMENT_SHADER, convert(fs, false, opt), name); gl.attachShader(p, a); gl.attachShader(p, b); gl.linkProgram(p); const P = { p, name, a, b, from: [name, vs, fs, opt] }; pending.push(P); return P; }
  function ready() {
    const bad = []; for (const P of pending.splice(0)) {
      if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) { const log = [P.a, P.b].map(s => gl.getShaderInfoLog(s)).join('') + gl.getProgramInfoLog(P.p), n = +(/ERROR: \d+:(\d+)/.exec(log) ?? [])[1], src = (gl.getShaderInfoLog(P.a) ? P.a : P.b).src.split('\n'); bad.push(`${P.name}: ${log}\n${src.slice(max0(n - 2), n + 1).join('\n').slice(0, 500)}`); continue; }
      P.attr = {}; for (let i = 0; i < gl.getProgramParameter(P.p, gl.ACTIVE_ATTRIBUTES); i++) { const a = gl.getActiveAttrib(P.p, i); P.attr[a.name] = gl.getAttribLocation(P.p, a.name); }
      P.uni = []; for (let i = 0; i < gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(P.p, i); if (!u.name.startsWith('gl_')) P.uni.push({ n: u.name.replace('[0]', ''), t: u.type, l: gl.getUniformLocation(P.p, u.name) }); }
    }
    if (bad.length) throw new Error(bad.join('\n\n'));
  }
  /** 畫到一半只換一個向量 */
  function give(P, name, v) { const u = P.uni.find(q => q.n === name); if (u) gl.uniform4fv(u.l, v); }
  const max0 = v => Math.max(0, v || 0);
  function use(P) {
    gl.useProgram(P.p);
    for (const { n, t, l } of P.uni) { const v = U[n]; if (v === undefined) throw new Error(`${P.name} 少了 ${n}`); if (t === gl.FLOAT) v.length ? gl.uniform1fv(l, v) : gl.uniform1f(l, v); else if (t === gl.FLOAT_VEC2) gl.uniform2fv(l, v); else if (t === gl.FLOAT_VEC3) gl.uniform3fv(l, v); else if (t === gl.FLOAT_VEC4) gl.uniform4fv(l, v); else if (t === gl.FLOAT_MAT4) gl.uniformMatrix4fv(l, false, v); else if (t === gl.INT) gl.uniform1i(l, v); else { if (!units.has(n)) units.set(n, units.size); const k = units.get(n); gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(t === gl.SAMPLER_2D_ARRAY ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, v); if (n.startsWith('uDeep')) gl.bindSampler(k, raw); gl.uniform1i(l, k); } }
  }
  const buffer = (data, kind = gl.ARRAY_BUFFER, how = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindVertexArray(null); gl.bindBuffer(kind, b); gl.bufferData(kind, data, how); return b; };
  /** parts：[{ buf, stride, div, at: { 名字: [幾個數, 位移, 型別?, 正規化?] } }]；ix：索引陣列 */
  function mesh(parts, ix, how) { const ib = buffer(ix, gl.ELEMENT_ARRAY_BUFFER, how); return { parts, ib, n: ix.length, type: ix instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, vao: new Map() }; }
  function wire(P, m) {
    let v = m.vao.get(P);
    if (!v) { v = gl.createVertexArray(); gl.bindVertexArray(v); for (const q of m.parts) { gl.bindBuffer(gl.ARRAY_BUFFER, q.buf); for (const [name, [size, off, type = gl.FLOAT, unit = false]] of Object.entries(q.at)) { const l = P.attr[name]; if (l === undefined || l < 0) continue; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, type, unit, q.stride, off); gl.vertexAttribDivisor(l, q.div ?? 0); } } gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); m.vao.set(P, v); } gl.bindVertexArray(v);
  }
  function draw(P, m, count = 1, from = 0, n = m.n) {
    if (!count) return; wire(P, m); gl.drawElementsInstanced(gl.TRIANGLES, n, m.type, from, count); stats.draws++; stats.tris += n / 3 * count; if (stats.check) { stats.by[P.name] = (stats.by[P.name] ?? 0) + n / 3 * count; const e = gl.getError(); if (e) throw new Error(`${P.name} 畫不出來 ${e}`); }
  }
  /** 一次呼叫畫好幾種形狀（同一份頂點、索引裡的不同段）：著色器用第幾段（WHICH）分辨。不支援的退回一段一段畫 */
  const many = gl.getExtension('WEBGL_multi_draw'), WHICH = many ? { ext: '#extension GL_ANGLE_multi_draw : require\n', defs: '#define WHICH gl_DrawID' } : { ext: '', defs: 'uniform vec4 uWhich;\n#define WHICH int(uWhich.x)' };
  function drawAll(P, m, ns, froms, counts) {
    let tris = 0; for (let i = 0; i < ns.length; i++) tris += ns[i] / 3 * counts[i]; if (!tris) return;
    if (many) { wire(P, m); many.multiDrawElementsInstancedWEBGL(gl.TRIANGLES, ns, 0, m.type, froms, 0, counts, 0, ns.length); stats.draws++; stats.tris += tris; } else for (let i = 0; i < ns.length; i++) if (counts[i]) { give(P, 'uWhich', [i, 0, 0, 0]); draw(P, m, counts[i], froms[i], ns[i]); }
  }
  const tri = mesh([{ buf: buffer(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0])), stride: 12, at: { position: [3, 0] } }], new Uint16Array([0, 1, 2]));
  /** 放數字的貼圖（不是拿來看的）：頂點程式照編號去讀。kind：U32＝每格 4 個整數、F32＝每格 4 個小數、ONE＝每格 1 個小數 */
  const U32 = { inner: gl.RGBA32UI, form: gl.RGBA_INTEGER, type: gl.UNSIGNED_INT, b: 16 }, F32 = { inner: gl.RGBA32F, form: gl.RGBA, type: gl.FLOAT, b: 16 }, ONE = { inner: gl.R32F, form: gl.RED, type: gl.FLOAT, b: 4 };
  function table(w, h, k, data) { const tex = plane(w, h, k, false), T = { tex, w, h, set(d, rows = h) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, rows, k.form, k.type, d); } }; bytes += w * h * k.b; if (data) T.set(data); return T; }
  let bytes = 0;
  /** 顯示晶片直接能讀的壓縮貼圖（ASTC）。沒有支援就是 null，改用原本的圖片 */
  const astc = gl.getExtension('WEBGL_compressed_texture_astc');
  /** 檔案開頭 4 格：一塊幾格、幾層、寬高是 2 的幾次方；後面從大到小一層接一層 */
  function pour(b) { const [k, n, x, y] = b; let at = 4; for (let i = 0; i < n; i++) { const w = Math.max(1, 1 << x >> i), h = Math.max(1, 1 << y >> i), size = Math.ceil(w / k) * Math.ceil(h / k) * 16; gl.compressedTexImage2D(gl.TEXTURE_2D, i, astc[`COMPRESSED_RGBA_ASTC_${k}x${k}_KHR`], w, h, 0, b.subarray(at, at + size)); at += size; } return at - 4; }
  function texture(src, { flip = false, repeat = false, mip = true, aniso: q = 0 } = {}) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (src.packed) bytes += pour(src.packed); else { gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); if (mip) gl.generateMipmap(gl.TEXTURE_2D); bytes += src.width * src.height * 4 * (mip ? 4 / 3 : 1); }
    const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (q && aniso) gl.texParameteri(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, q); return t;
  }
  const HALF = { inner: gl.RGBA16F, form: gl.RGBA, type: gl.HALF_FLOAT, b: 8 }, SLIM = { inner: gl.R11F_G11F_B10F, form: gl.RGB, type: gl.UNSIGNED_INT_10F_11F_11F_REV, b: 4 }, // SLIM：沒有透明度，只有一半大
    BYTE = { inner: gl.RGBA8, form: gl.RGBA, type: gl.UNSIGNED_BYTE, b: 4 }, SINGLE = { inner: gl.R8, form: gl.RED, type: gl.UNSIGNED_BYTE, b: 1 }, DEPTH = { inner: gl.DEPTH_COMPONENT24, form: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, b: 4 };
  function plane(w, h, k, linear = true) { const t = gl.createTexture(), f = linear ? gl.LINEAR : gl.NEAREST; gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, k.inner, w, h); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); return t; }
  /** 畫面緩衝。samples＞0 時先畫在多重取樣，再收成貼圖 */
  function target(w, h, { kind = HALF, depth = false, samples = 0 } = {}) {
    const T = { w, h, tex: plane(w, h, kind), fb: gl.createFramebuffer(), size: w * h * kind.b }; gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, T.tex, 0);
    if (depth) { T.depth = plane(w, h, DEPTH, false); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, T.depth, 0); T.size += w * h * 4; }
    if (samples) { T.ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, T.ms); T.rb = [kind.inner, DEPTH.inner].map((f, i) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, f, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, i ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r); return r; }); T.size += w * h * samples * (kind.b + 4); }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER); if (ok !== gl.FRAMEBUFFER_COMPLETE) throw new Error('畫面緩衝開不起來 ' + ok); return T;
  }
  /** 一疊同樣大的小圖，每張都能單獨畫；用螢幕的明暗刻度存，暗處才夠細 */
  function stack(w, n) { const tex = gl.createTexture(), at = gl.TEXTURE_2D_ARRAY; gl.bindTexture(at, tex); gl.texStorage3D(at, 1, gl.SRGB8_ALPHA8, w, w, n); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(at, a, b);
    return { tex, w, h: w, size: w * w * 4 * n, each: Array.from({ length: n }, (_, i) => { const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, i); return { fb, w, h: w }; }) }; }
  function drop(T) { if (!T) return; for (const t of [T.tex, T.depth]) if (t) gl.deleteTexture(t); for (const f of [T.fb, T.ms]) if (f) gl.deleteFramebuffer(f); for (const r of T.rb ?? []) gl.deleteRenderbuffer(r); }
  const SHADE = { inner: gl.DEPTH_COMPONENT16, form: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT, b: 2 }; // 影子範圍深約 95 米，16 位元一階 1.5 公釐，夠用
  function shadowMap(n) { const t = plane(n, n, SHADE), fb = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); return { w: n, h: n, tex: t, fb, size: n * n * SHADE.b }; }
  const into = (T, ms = false) => { gl.bindFramebuffer(gl.FRAMEBUFFER, T ? (ms ? T.ms : T.fb) : null); T ? gl.viewport(0, 0, T.w, T.h) : gl.viewport(0, 0, canvas.width, canvas.height); };
  /** 多重取樣 → 貼圖（顏色與深度），用完的樣本丟掉 */
  function resolve(T) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.fb); gl.blitFramebuffer(0, 0, T.w, T.h, 0, 0, T.w, T.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); if (T.depth) gl.blitFramebuffer(0, 0, T.w, T.h, 0, 0, T.w, T.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]); }
  const pass = (P, T) => { into(T); use(P); draw(P, tri); };
  return { gl, U, stats, astc, table, U32, F32, ONE, program, ready, use, give, buffer, mesh, draw, drawAll, WHICH, texture, target, stack, drop, shadowMap, into, resolve, pass, tri, HALF, SLIM, BYTE, SINGLE, get texBytes() { return bytes; } };
}
// 4×4 矩陣（直行排列）
export const mul4 = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
export const lens = (fov, aspect, n, f) => { const t = 1 / Math.tan(fov * Math.PI / 360); return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); };
export const box = (r, n, f) => new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
/** 由右、上、後三個方向與位置做成看的矩陣 */
export const viewOf = (x, y, z, e) => { const d = v => -(v[0] * e[0] + v[1] * e[1] + v[2] * e[2]); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1]); };
