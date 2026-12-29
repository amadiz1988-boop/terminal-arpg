// G8L-211 省力玻璃（FPS-L1 R4 第一刀，12/24；使用者 12/23：「從每一格的工作量砍一半以上…品質不能降太多」；中控 R4：玻璃在手機上多 5.75 毫秒，畫面不能變）。
// 規則（期望值出處＝工作單 R4 第 2 點 b～d）：
// 1 合成依天氣分版本：和場景顏色無關的先在 1/4 大小算成小圖，全畫面那一趟每點只讀「場景＋小圖」（濕 2 張、乾 2 張＋最外圈、都有 4 張）。
// 2 畫面不變：同一刻新舊逐點比，乾、濕、夜雨、霧、乾濕交接、太陽在前面的濕玻璃都幾乎一樣；手擦中、沙天走舊的那一支＝逐點相同。
// 3 浮塵、水珠一顆不少：浮塵那幾個小三角形用同一條精簡算式＋舊合成那一句加亮再畫一次（同一張畫布、多一筆）；水珠那幾筆不變。
// 4 遊戲裡先關著；網址 ?glass=new 打開（記在裝置上）、執行中 lean(true／false) 切換。
// 5 小圖和舊合成是同一份算式原文（不會各改各的）。
// 6 一趟版（工作單 R7，12/24；預設不開）：場景畫完直接在畫面上一趟畫完（合成＋水珠），中間不換畫布、不上傳；縮圖、模糊、光暈圖、乾玻璃的光圖用上一格的，
//   等這一格全部畫完（傷害數字也畫完）才更新；鏡頭硬切、還沒有圖的那一格當格先畫。每格上傳的水滴資料提到開始畫畫面那一趟之前。算式不動＝畫面靜止時和舊玻璃逐點相同。
// 7 疊上去版（工作單 R7b～R7f、中控 12/24 08:0x 定的那一版；預設不開）：玻璃不讀全尺寸的當下畫面。上傳、1/4 的疊合圖都在場景開始畫之前做；場景畫完只剩一筆（場景×留下幾成＋加的光）、
//   細水珠、不折射的水滴。水珠要看的小圖：主程式送來就用它（完全不讀畫面）；沒送就自己每 1/8 秒抄一次縮圖，排在全部畫完之後。direct＝不佔後製那一張，場景已經在畫布上，用混色疊。
// node：原文、假 GL 數每一格畫了哪幾筆；瀏覽器：真 Chromium（SwiftShader WebGL2）＋出貨的 odin-glass.mjs，同一份玻璃同一刻切新舊。每條下面都有變異。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { GAME_DAY, GAME_EPOCH, environment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import * as GLSL from '../ops/ro-stack/dashboard/odin-glass-glsl.mjs';
import * as WATER_GL from '../ops/ro-stack/dashboard/odin-glass-water-gl.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8');
const T = h => { const [a, b] = h.split(':').map(Number); return GAME_EPOCH + (4100 + (a + b / 60) / 24) * GAME_DAY; };
const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length - 1, 1, `${file}: the text is there once: ${from}`); return s.replace(from, () => to); };
async function load(file, source = read(file), more = {}) { // more：{ 檔名: 改過的原文 }，file 改成從旁邊載這幾個
  const dir = mkdtempSync(join(tmpdir(), 'glass-lean-')), f = join(dir, file), root = pathToFileURL(DASH).href;
  try { let text = source.replaceAll("from './", `from '${root}/`); for (const [name, body] of Object.entries(more)) { writeFileSync(join(dir, name), body.replaceAll("from './", `from '${root}/`)); text = text.replaceAll(`from '${root}/${name}'`, `from './${name}'`); }
    writeFileSync(f, text); return await import(pathToFileURL(f).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const PROJ = [5.24, 0, 0, 0, 0, 2.414, 0, 0, 0, 0, -1.002, -1, 0, 0, -2, 0]; // 直式、45° 鏡片（同 test-g211-odin-glass-motes.mjs）
function cam(deg, pitch = 0, E = [200, -8, 200]) {
  const a = deg * Math.PI / 180, p = pitch * Math.PI / 180, R = [Math.cos(a), 0, -Math.sin(a)], F = [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)], U = [Math.sin(a) * Math.sin(p), -Math.cos(p), Math.cos(a) * Math.sin(p)], dot = v => v.reduce((s, x, i) => s + x * E[i], 0);
  return [R[0], U[0], -F[0], 0, R[1], U[1], -F[1], 0, R[2], U[2], -F[2], 0, -dot(R), -dot(U), dot(F), 1];
}

// ---- 1、5 原文 ----
void test('省力玻璃（原文）：小圖和舊合成同一份算式、不讀場景；精簡合成每點讀 2／2＋最外圈／4 張圖', () => {
  const { COMP_FS, LAYER_FS, LITE_FS, MOTE_FS } = GLSL, comp = COMP_FS.split('\n'), layer = LAYER_FS.replaceAll('uPathOn', 'uTrailOn'), reads = s => (s.match(/\btexture(Lod)?\(/g) ?? []).length;
  for (const key of ['float tau = ', 'if (uFog + uFilm + uMist + uGlowOn > 0.001) {', 'float fogGone = ', 'float edge = smoothstep(', 'vec3 add = vec3(0.0);', 'if (uSheen > 0.0) {', 'else if (uFlare > 0.0) {', 'if (uFlare > 0.001) add += ']) {
    const line = comp.filter(l => l.includes(key)); assert.equal(line.length, 1, key); assert.ok(layer.includes(line[0]), `小圖用的是舊合成的同一行：${key}`);
  }
  for (const part of ['float m = (0.72 + 0.5 * dirt.g) * (1.0 - 0.6 * max(fogGone, path)) * mix(0.3, 1.0, edge) * uK;', '(1.0 - smoothstep(0.0, 0.05, ed)) * uPane * uK * edge', 'vec2 e2 = min(vUv, 1.0 - vUv) * asp; float ed = min(e2.x, e2.y);']) assert.ok(COMP_FS.includes(part) && layer.includes(part), part);
  assert.doesNotMatch(LAYER_FS, /texture\(uScene|texture\(uWipe|uTrailOn|in float vDust/, '小圖和場景、擦痕無關；參數不叫 uTrailOn（手機一鍵實測用它認合成那一支）');
  assert.equal(LAYER_FS.match(/layout\(location = \d\) out vec4/g)?.length, 4, '一趟畫四張');
  assert.deepEqual([reads(LITE_FS.wet), reads(LITE_FS.dry), reads(LITE_FS.all)], [2, 5, 7], '原文裡讀圖的地方：濕＝場景＋小圖；乾＝小圖＋場景（最外圈 3 次、其餘 1 次）；都有＝小圖 3 張＋場景');
  for (const fs of Object.values(LITE_FS)) assert.doesNotMatch(fs, /smoothstep|exp\(|uDirt|uTrail|uHaze/, '全畫面那一趟不再算霧、不讀髒污圖');
  { const dust = COMP_FS.slice(COMP_FS.indexOf('col += (1.0 - exp(-air'), COMP_FS.indexOf(';', COMP_FS.indexOf('col += (1.0 - exp(-air')) + 1); assert.ok(dust.length > 100 && MOTE_FS.includes(dust), '浮塵加亮的那一句就是舊合成的原文'); assert.ok(MOTE_FS.includes(LITE_FS.all.slice(LITE_FS.all.indexOf('vec3 c; if (L.a > 0.0)'), LITE_FS.all.indexOf('c = sqrt('))), '浮塵的底色和精簡合成讀同一個場景'); }
  for (const part of ['if (vDust > 0.0) air = vec3(3.0, 2.2, 1.3) * texture(uHaze, vUv).a * (1.0 - t1);', 'if (vDust > 0.0) air += 0.5 * sqrt(min(texture(uGlow, vUv).rgb * uGlowOn * m, 1.0));', 'air += (add - bare) * mix(0.3, 1.0, edge) * uK;']) assert.ok(COMP_FS.includes(part) && LAYER_FS.includes(part), `浮塵要的光暈強度：${part}`);
  assert.match(COMP_FS, /if \(uWipeOn > 0\.5\)/); assert.match(COMP_FS, /if \(uSand > 0\.001\)/); // 手擦、沙還在舊的那支
  { const o = GLSL.OVER_FS, lines = o.split(String.fromCharCode(10)); assert.ok(o.includes('if (uWipeOn > 0.5) {') && !o.includes('clamp(0.0, 0.0, 0.92)') && !o.includes('slope * c1 + 0.0;') && !lines.some(l => l.trim() === ''), 'OVER_FS: every piece it takes from COMP_FS was found (a missing one would silently become 0 or an empty line)'); }
  { const stage = readFileSync(new URL('../ops/ro-stack/dashboard/odin-glass-stage.mjs', import.meta.url), 'utf8'); assert.ok(stage.includes('plan = planChoice(), lean = leanChoice()') && stage.includes('lean: () => lean, plan: () => plan,'), 'the stage hands the ?glass=over / ?glass=wet choice to the pane, and reads it before the lean choice'); }
  // ↑ 疊合圖（疊上去版，規則 7）的著色器是從 COMP_FS 原文取段落拼的：COMP_FS 之後被改到、取不到時要在這裡紅
});

// ---- 假 GL：這一格畫了哪幾筆 ----
const NAMES = new Map([[GLSL.COMP_FS, 'comp'], [GLSL.DIRT_FS, 'dirt'], [GLSL.LAYER_FS, 'layer'], [GLSL.LITE_FS.wet, 'wet'], [GLSL.LITE_FS.dry, 'dry'], [GLSL.LITE_FS.all, 'all'], [GLSL.MOTE_FS, 'mote'], [WATER_GL.SMALL_FS, 'small'], [WATER_GL.BEAD_FS, 'bead'], [WATER_GL.DROP_FS, 'drop'], [WATER_GL.SHADE_FS, 'shade'], [WATER_GL.GLOW_FS, 'glow'], [WATER_GL.HAZE_FS, 'haze'], [GLSL.OVER_FS, 'over'], [GLSL.OVER_OUT_FS, 'overOut'], [GLSL.OVER_MIX_FS, 'overMix'], [GLSL.OVER_MOTE_FS, 'overMote'], [GLSL.RIM_FS, 'rim'], [GLSL.OVER_RIM_FS, 'overRim']]);
{ const [df, gf, hf] = WATER_GL.forScenery(WATER_GL.DROP_FS, WATER_GL.GLOW_FS, WATER_GL.HAZE_FS, WATER_GL.BEAD_VS, WATER_GL.DROP_VS, WATER_GL.SHADE_VS); NAMES.set(df, 'drop'); NAMES.set(gf, 'glow'); NAMES.set(hf, 'haze'); } // 讀小圖的那一組
function rig(mod, { at, weather, wet = 0, map = 'prontera', lean, fine, plan, air, deep = false, readers = null, blind = false, hits = false, yaw = 120 } = {}) { // blind：沒有鏡頭；hits：每格有傷害數字要畫
  let east = 0, t = 1000, id = 0, list = [], cur = null, calls = [], textures = 0, target = 'screen', tossed = [], reds = 0, bound = null, ups = [], port = null, func = null; const on = new Set(['BLEND']); const uni = {}, redBy = new Map(); // redBy：單色上傳按大小分（路徑圖、擦痕圖大小不同） // uni：每支程式每個參數最後送到的值（「程式名.參數名」）
  const base = { drawingBufferWidth: 390, drawingBufferHeight: 844, canvas: { width: 390, height: 844, getBoundingClientRect: () => ({ left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 }) },
    useProgram(p) { cur = p; }, uniform1f(at2, v) { uni[`${cur?.name}.${at2}`] = v; }, bindFramebuffer(_t, f) { target = f ? `fb${f.id}` : 'screen'; }, isEnabled: k => on.has(k), enable(k) { on.add(k); }, disable(k) { on.delete(k); }, viewport(...v) { port = v; }, bindTexture(_t, x) { bound = x; }, getExtension: () => null, getParameter: () => null, invalidateFramebuffer(_t, list2) { tossed.push([target, list2.length]); }, getContextAttributes: () => ({ depth: deep }), blendFunc(...f) { func = f; },
    drawArrays(_m, first, n) { calls.push([cur?.name ?? '?', first, n, target]); }, texSubImage2D(...a) { ups.push([a[6], bound?.id ?? 0, calls.length]); if (a[6] === 'RED') { reds++; redBy.set(`${a[4]}x${a[5]}`, (redBy.get(`${a[4]}x${a[5]}`) ?? 0) + 1); } }, drawArraysInstanced(_m, first, n, k) { calls.push([cur?.name ?? '?', first, n * k, target]); }, createTexture: () => ({ id: ++textures }) };
  const gl = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => ({ id: ++id })) });
  const Post = { sceneReaders: readers, register(m) { list.push(m); m.init(); }, clean() { list = []; }, beforeRenderPass(g, out) { g.bindFramebuffer('FRAMEBUFFER', out?.framebuffer ?? null); }, afterRenderPass(g) { g.bindFramebuffer('FRAMEBUFFER', null); }, render(g) { for (const m of list) if (m.isActive()) { took++; m.render(g, 'scene', null); } } };
  let took = 0; const program = (_g, _vs, fs) => { assert.ok(NAMES.has(fs), '認得這支程式'); return { name: NAMES.get(fs), attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => k }) }; };
  const Dmg = { render() { calls.push(['damage', 0, 0, target]); } };
  const g = mod.installGlass({ gl, PostProcess: Post, Damage: Dmg, createProgram: program, map: () => map, now: () => t, clock: () => T(at), camera: () => (blind ? null : cam(yaw, 0, [200 + east, -8, 200])), projection: () => PROJ, ...(lean ? { lean } : {}), ...(fine ? { fine } : {}), ...(plan ? { plan } : {}), ...(air ? { air } : {}) });
  g.force({ ms: T(at), weather, wet });
  const frame = (dt = 40, turn = 0, step = 0) => { t += dt; yaw += turn; east += step; calls = []; ups = []; if (hits) Dmg.render(); Post.render(gl); return calls; }; // turn：這一格鏡頭轉幾度；step：往東移幾格
  for (let i = 0; i < 5; i++) frame();
  return { g, frame, took: () => { const n = took; took = 0; return n; }, ups: () => ups, state: () => ({ target, blend: on.has('BLEND'), depth: on.has('DEPTH_TEST'), port, func }), textures: () => textures, tossed: () => tossed.splice(0), uni, reds: () => { const r = reds; reds = 0; return r; }, redBy: () => { const m = new Map(redBy); redBy.clear(); return m; } };
}
const names = calls => calls.map(c => c[0]);
function nodeChecks(mod) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); };
  const SUNNY = environment('prontera', T('17:30')).sun.az; // 面向太陽：晴天的光圖只有這時候才畫（使用者 12/24：太陽不在附近時玻璃乾淨）
  { const c = names(rig(mod, { at: '17:30', weather: 'clear', yaw: SUNNY + 180 }).frame()); ok(JSON.stringify(c) === JSON.stringify(['layer', 'dry']), `clear, the sun behind: no light map, no dust (${JSON.stringify(c)})`); }
  { // 乾玻璃：光圖 → 小圖 → 精簡合成 → 浮塵（同一張畫布、從第 6 個頂點起）
    const R = rig(mod, { at: '17:30', weather: 'clear', yaw: SUNNY }), c = R.frame(), D = R.g.diagnostics(), n0 = R.textures(); R.frame(); R.frame();
    ok(D.lean === 'dry' && D.motes > 0, `dry: ${JSON.stringify([D.lean, D.motes])}`);
    ok(JSON.stringify(names(c)) === JSON.stringify(['dirt', 'layer', 'dry', 'mote']) && c[3][1] === 6 && c[3][2] === 3 * D.motes && c[2][1] === 0 && c[2][2] === 6 && c[2][3] === 'screen' && c[3][3] === 'screen' && c[1][3] !== 'screen' && c[1][3] !== c[0][3], `dry: the draws are ${JSON.stringify(c)}`);
    ok(R.textures() === n0, `dry: the three small maps are made once, not every frame (${n0} → ${R.textures()})`);
    R.g.force({ ms: T('12:00'), weather: 'sand', wet: 0 }); for (let i = 0; i < 40; i++) R.frame(1000); const s = R.frame(), S = R.g.diagnostics(); // 沙天：整個畫面走舊的那支
    ok(S.sand > 0.001 && S.lean === null && !names(s).includes('layer') && s.some(x => x[0] === 'comp' && x[1] === 0 && x[2] === 6 + 3 * S.motes), `sand: ${JSON.stringify([S.sand, S.lean, s])}`);
  }
  { // 濕玻璃（白天下雨）：只有霧＝wet；水珠那幾筆照舊在合成後面
    const R = rig(mod, { at: '12:00', weather: 'rain', wet: 1 }), two = [R.frame(16, 0.5), R.frame(16, 0.5)], c = two.find(x => names(x).includes('small')) ?? two[0], D = R.g.diagnostics(), n = names(c); // 鏡頭在轉：兩格裡有一格重畫縮圖與模糊（第二刀起隔一格才做）
    ok(D.lean === 'wet' && n.includes('small') && n.includes('haze') && n.indexOf('layer') < n.indexOf('wet') && n.indexOf('wet') < n.indexOf('bead') && n.includes('drop') && !c.some(x => x[0] === 'comp' && x[1] === 0), `wet: ${JSON.stringify([D.lean, c])}`);
    // 手擦中：舊的那支（擦痕、擦開的地方直接看到場景都在它裡面）；擦痕淡完回到省力的
    R.g.rub(1, 100, 400); R.g.rub(1, 140, 400); R.g.rub(1, 180, 420); const w = R.frame(), W = R.g.diagnostics(); R.g.rub(1, null);
    ok(W.wipe && W.lean === null && !names(w).includes('layer') && w.some(x => x[0] === 'comp' && x[1] === 0), `wipe: ${JSON.stringify([W.wipe, W.lean, names(w)])}`);
    for (let i = 0; i < 40; i++) R.frame(1000); const after = R.g.diagnostics(); ok(!after.wipe && after.lean === 'wet', `wipe healed: ${JSON.stringify([after.wipe, after.lean])}`);
  }
  for (const weather of ['clear', 'cloudy']) { const R = rig(mod, { at: '12:00', weather, wet: 0.5 }); R.frame(); ok(R.g.diagnostics().lean === 'all', `half dry, ${weather}: ${R.g.diagnostics().lean}`); } // 乾濕交接：霧和反光都有（陰天沒有光暈圖，也要走「都有」那支）
  { // 退回舊玻璃：和以前同一組繪製（光圖、合成連浮塵一筆），不建小圖
    let on = false; const R = rig(mod, { at: '17:30', weather: 'clear', yaw: SUNNY, lean: () => on }), c = R.frame(), D = R.g.diagnostics();
    ok(D.lean === null && JSON.stringify(c.map(x => x.slice(0, 3))) === JSON.stringify([['dirt', 0, 6], ['comp', 0, 6 + 3 * D.motes]]), `old: ${JSON.stringify(c)}`);
    on = true; const c2 = R.frame(); ok(names(c2).includes('layer') && R.g.diagnostics().lean === 'dry', `back to lean on the next frame: ${JSON.stringify(names(c2))}`);
    const was = R.g.lean(), off = R.g.lean(false), c3 = R.frame(), back = R.g.lean(true), c4 = R.frame(); // 執行中切換
    ok(was === true && off === false && back === true && !names(c3).includes('layer') && c3.some(x => x[0] === 'comp' && x[1] === 0) && names(c4).includes('layer'), `lean(false) at run time: ${JSON.stringify([was, off, back, names(c3), names(c4)])}`);
  }
  { // 第二刀：縮圖（連縮圖鏈）與模糊隔一格才做；鏡頭沒動時約 0.1 秒一次；舊玻璃照舊每格
    const count = (R, n, dt, turn) => { let small = 0, haze = 0; for (let i = 0; i < n; i++) { const c = names(R.frame(dt, turn)); if (c.includes('small')) small++; if (c.includes('haze')) haze++; } return [small, haze]; };
    const R = rig(mod, { at: '12:00', weather: 'rain', wet: 1 }), moving = count(R, 20, 16, 0.5), still = count(R, 30, 16, 0), again = count(R, 10, 16, 0.5);
    ok(moving[0] === 10 && moving[1] === 10 && again[0] === 5 && again[1] === 5, `turning: the small map and the haze every other frame (${moving} of 20, then ${again} of 10)`);
    const slow = count(R, 12, 60, 0.5); ok(slow[0] === 12 && slow[1] === 12, `turning at 16 frames a second: every frame (${slow} of 12)`);
    ok(still[0] >= 3 && still[0] <= 6 && still[1] === still[0], `standing still: about every 0.1 s (${still} in 30 frames of 16 ms)`);
    const O = rig(mod, { at: '12:00', weather: 'rain', wet: 1, lean: () => false }), old = count(O, 12, 16, 0); ok(old[0] === 12 && old[1] === 12, `the old pane: every frame (${old} of 12)`);
  }
  { // 整張重畫的小畫布（縮圖、模糊、小圖四張）畫之前先丟掉舊內容；畫面那一張不丟（原廠的 beforeRenderPass 會清）；舊玻璃一次都不叫
    const R = rig(mod, { at: '12:00', weather: 'rain', wet: 1 }); R.tossed(); const c = R.frame(16, 0.5), c2 = [...c, ...R.frame(16, 0.5)], T2 = R.tossed(), small = new Set(c2.filter(x => ['small', 'haze', 'layer'].includes(x[0])).map(x => x[3]));
    ok(T2.length >= 3 && T2.every(([at]) => at !== 'screen' && small.has(at)) && T2.some(([, n]) => n === 4), `discard before the small targets are redrawn: ${JSON.stringify(T2)} of ${JSON.stringify([...small])}`);
    const O = rig(mod, { at: '12:00', weather: 'rain', wet: 1, lean: () => false }); O.tossed(); O.frame(); ok(O.tossed().length === 0, 'the old pane never discards');
  }
  { // 水滴的路徑圖（單色那張）每兩格才重傳一次（水滴照樣每格算）；舊玻璃每格；畫面很慢（每格 60 毫秒）每格傳；手擦中每格傳；換了 WebGL 環境的下一格一定傳
    const R = rig(mod, { at: '12:00', weather: 'rain', wet: 1 }); R.reds(); for (let i = 0; i < 40; i++) R.frame(17); const half = R.reds();
    const O = rig(mod, { at: '12:00', weather: 'rain', wet: 1, lean: () => false }); O.reds(); for (let i = 0; i < 40; i++) O.frame(17); const every = O.reds();
    ok(half >= 18 && half <= 22 && every >= 38, `the path map goes up every other frame: ${half} of 40 (the old pane ${every})`);
    { const E = rig(mod, { at: '12:00', weather: 'rain', wet: 1 }); E.reds(); let both = 0, smalls = 0, ups = 0; for (let i = 0; i < 20; i++) { const n = names(E.frame(17, 0.5)), up = E.reds() > 0; if (n.includes('small')) smalls++; if (up) ups++; if (n.includes('small') && up) both++; }
      ok(both === 0 && smalls === 10 && ups >= 9, `the path map goes up on the frames the small copy is not redrawn (so no frame does both): both ${both}, small ${smalls}, uploads ${ups} of 20`); }
    R.reds(); for (let i = 0; i < 20; i++) R.frame(60); const slow = R.reds(); ok(slow >= 19, `a slow screen sends it every frame: ${slow} of 20`);
    R.redBy(); R.frame(17); R.frame(17); const size = [...R.redBy().keys()]; ok(size.length === 1, `only the path map is single-channel when nothing is wiped: ${size}`);
    R.g.rub(1, 100, 400); R.g.rub(1, 140, 400); R.frame(17); R.redBy(); for (let i = 0; i < 10; i++) { R.g.rub(1, 150 + i * 6, 400 + i * 3); R.frame(17); } const wiping = R.redBy().get(size[0]) ?? 0; R.g.rub(1, null);
    ok(wiping >= 9, `while a finger wipes the path map goes up every frame: ${wiping} of 10`);
    const N = rig(mod, { at: '12:00', weather: 'rain', wet: 1 }); for (const pre of [1, 2]) { for (let i = 0; i < pre; i++) N.frame(17); N.g.contextRestored(); N.reds(); N.frame(17); const up = N.reds(); ok(up >= 1, `a new WebGL context: the path map goes up on the very next frame, odd or even (${pre}: ${up})`); }
  }
  { // 參數沒變就不重送；但新舊一切換要全部重送一次（舊的那條路直接改同幾支程式的參數）：省力 uFine＝1 → 退回舊的、改成 0.4 → 切回省力、改回 1，水滴那支最後拿到的要是 1
    let f = 1; const R = rig(mod, { at: '12:00', weather: 'rain', wet: 1, fine: () => f }); R.frame(17); const a = R.uni['drop.uFine'];
    R.g.lean(false); f = 0.4; R.frame(17); const b = R.uni['drop.uFine']; R.g.lean(true); f = 1; R.frame(17); const c = R.uni['drop.uFine'];
    ok(a === 1 && b === 0.4 && c === 1, `after old → lean the parameters are sent again: uFine ${a} → ${b} → ${c}`);
    const sends = () => { const u1 = R.uni; for (const k of Object.keys(u1)) delete u1[k]; R.frame(17); return Object.keys(u1).filter(k => /^(drop|bead|shade)\./.test(k)).length; }, lean1 = sends(); R.g.lean(false); R.frame(17); const old1 = sends(); R.g.lean(true);
    ok(lean1 * 3 < old1 && old1 >= 15, `the drops' unchanged parameters are not sent again: ${lean1} sets a frame against ${old1} on the old pane`);
  }
  { // 每一刀可以單獨關（樣品頁逐刀量用）；執行中 lean(false) 退回舊玻璃＝每一刀都關
    const one = (parts, runtimeOff = false) => { const R = rig(mod, { at: '12:00', weather: 'rain', wet: 1, lean: () => parts }); if (runtimeOff) R.g.lean(false); R.tossed(); R.reds(); let small = 0, layer = 0; for (let i = 0; i < 20; i++) { const n = names(R.frame(17, 0.5)); if (n.includes('small')) small++; if (n.includes('layer')) layer++; } return { small, layer, tossed: R.tossed().length, reds: R.reds() }; };
    const all = one(true), noSkip = one({ skip: false }), noToss = one({ toss: false }), fine = one({ coarse: false }), off = one(true, true);
    ok(all.small === 10 && all.layer === 20 && all.tossed > 30 && all.reds <= 11, `every part on: ${JSON.stringify(all)}`);
    ok(noSkip.small === 20 && noSkip.layer === 20 && noSkip.reds <= 11 && noSkip.tossed > 30, `only the skipping off: ${JSON.stringify(noSkip)}`); ok(noToss.tossed === 0 && noToss.small === 10, `only the discard off: ${JSON.stringify(noToss)}`);
    ok(fine.reds >= 19 && fine.small === 10, `only the coarse water off: ${JSON.stringify(fine)}`); ok(off.small === 20 && off.layer === 0 && off.tossed === 0 && off.reds >= 19, `lean(false) at run time turns every part off: ${JSON.stringify(off)}`);
  }
  { // 6 一趟版
    const wet = { at: '12:00', weather: 'rain', wet: 1 }, old = () => false, shape = c => { const n = names(c), last = c.map(x => x[3]).lastIndexOf('screen'); return { n, before: n.slice(0, c.findIndex(x => x[3] === 'screen')), after: n.slice(last + 1) }; };
    { // 只有上傳提前那一樣（'early'）：畫的東西和舊玻璃一筆不差；水滴資料在畫面那一趟開始之前傳、一格一次、同一張貼圖
      const E = rig(mod, { ...wet, lean: old, plan: () => 'early' }), O = rig(mod, { ...wet, lean: old }), data = [], path = [], same = [], was = [];
      for (let i = 0; i < 12; i++) { const a = E.frame(16, 0.5), b = O.frame(16, 0.5), plain = c => JSON.stringify(c.map(x => [x[0], x[1], x[2], x[3] === 'screen'])), top = a.findIndex(x => x[3] === 'screen'); same.push(plain(a) === plain(b)); const d = E.ups().filter(u => u[0] === 'RGBA'); data.push(d.length === 1 && d[0][2] <= top ? d[0][1] : -1); path.push(...E.ups().filter(u => u[0] === 'RED').map(u => (u[2] <= top ? u[1] : -1))); was.push(...O.ups().filter(u => u[0] === 'RGBA').map(u => [u[1], u[2] > 0])); }
      const once = l => l.length >= 9 && l.every(x => x > 0) && new Set(l).size === 1;
      ok(same.every(Boolean), `early: the same draws as the old pane (${same})`); ok(data.length === 12 && once(data), `early: the drop data goes up once a frame, before the screen pass starts, always into the same texture (${data})`); ok(once(path), `early: the path map too (${path})`);
      ok(was.length === 12 && new Set(was.map(x => x[0])).size === 1 && was.every(x => x[1]), `the old pane: one texture, sent in the middle of the last pass (${JSON.stringify(was)})`);
      const n0 = E.textures(); for (let i = 0; i < 6; i++) E.frame(16, 0.5); ok(E.textures() === n0, `early: no texture is made after the first few frames (${n0} → ${E.textures()})`);
    }
    { // 濕：畫面那一趟之前什麼都不畫、不傳；縮圖與模糊在最後、每格一次；傷害數字在它們前面
      const R = rig(mod, { ...wet, lean: old, plan: () => 'one', hits: true }); let fine = 0; const seen = [];
      for (let i = 0; i < 10; i++) { const c = R.frame(16, 0.5), s = shape(c), u = R.ups(); seen.push(s); if (s.before.length === 0 && s.n[0] === 'comp' && s.n.includes('bead') && s.n.includes('drop') && JSON.stringify(s.after) === JSON.stringify(['small', 'haze']) && s.n.indexOf('damage') > s.n.indexOf('drop') && u.length >= 1 && u.every(x => x[2] === 0)) fine++; }
      ok(fine === 10 && R.g.diagnostics().plan === 'one', `one, wet: every frame is uploads → the screen pass (comp, beads, drops, damage numbers) → small, haze (${fine} of 10: ${JSON.stringify(seen[9])})`);
      const S = R.state(); ok(S.target === 'screen' && S.blend && !S.depth && JSON.stringify(S.port) === '[0,0,390,844]', `one: after the late passes the screen is bound again, blending is back on, the viewport is the canvas (${JSON.stringify(S)})`);
      const turn = shape(R.frame(16, 40)), next = shape(R.frame(16, 0.5)); ok(JSON.stringify(turn.before) === JSON.stringify(['small', 'haze']) && turn.after.length === 0 && JSON.stringify(next.after) === JSON.stringify(['small', 'haze']) && next.before.length === 0, `one: a hard cut (40° in a frame) draws the small maps first, that frame only (${JSON.stringify([turn, next])})`);
      const walk = shape(R.frame(16, 0, 5)); ok(JSON.stringify(walk.before) === JSON.stringify(['small', 'haze']) && walk.after.length === 0, `one: so does a jump of five cells (${JSON.stringify(walk)})`);
      R.g.contextRestored(); const lost = shape(R.frame(16, 0.5)); ok(lost.n.filter(x => x === 'small').length === 1 && lost.before.includes('small') && lost.after.length === 0, `one: with no small map yet it is drawn first, once (${JSON.stringify(lost)})`);
      R.g.lean(false); const off = shape(R.frame(16, 0.5)); R.g.lean(true); const on2 = shape(R.frame(16, 0.5)); ok(off.before.includes('small') && off.after.length === 0 && R.ups().every(x => x[2] === 0) && on2.after.includes('small'), `one: lean(false) at run time is the old pane (${JSON.stringify([off, on2])})`);
    }
    { // 平衡器收掉薄霧（舊玻璃隔格縮）：一趟版也隔格
      const R = rig(mod, { ...wet, lean: old, plan: () => 'one', air: () => 0 }); let n = 0; for (let i = 0; i < 20; i++) if (names(R.frame(16, 0.5)).includes('small')) n++; ok(n === 10, `one, thin air: the small map every other frame as on the old pane (${n} of 20)`);
    }
    { // 乾：光圖也晚一格；硬切當格
      const R = rig(mod, { at: '17:30', weather: 'clear', yaw: SUNNY - 20, lean: old, plan: () => 'one' }), a = shape(R.frame(16, 0.5)), b = shape(R.frame(16, 40));
      ok(JSON.stringify(a.n.slice(0, 2)) === JSON.stringify(['comp', 'dirt']) && a.before.length === 0 && JSON.stringify(b.n.slice(0, 2)) === JSON.stringify(['dirt', 'comp']), `one, dry: the light map after the screen pass, first on a hard cut (${JSON.stringify([a.n, b.n])})`);
    }
    { // 太陽在前面的濕玻璃：光暈圖也在最後
      let yaw = -1; for (const y of [0, 60, 120, 180, 240, 300]) { const O = rig(mod, { at: '17:30', weather: 'clear', wet: 1, lean: old }); if (names(O.frame(16, y - 120)).includes('glow')) { yaw = y; break; } }
      const R = rig(mod, { at: '17:30', weather: 'clear', wet: 1, lean: old, plan: () => 'one' }); R.frame(16, yaw - 120); R.frame(16, 0.5); const s = shape(R.frame(16, 0.5));
      ok(yaw >= 0 && s.before.length === 0 && s.after.includes('glow') && s.after.includes('small') && s.n.filter(x => x === 'glow').length === 1, `one, sun in front: the halo map is drawn once, after the screen pass (yaw ${yaw}: ${JSON.stringify(s)})`);
    }
    { const R = rig(mod, { ...wet, lean: old, plan: () => 'one', blind: true }), s = shape(R.frame(16)); ok(s.before.includes('small') && s.after.length === 0, `one, no camera: the old order, nothing breaks (${JSON.stringify(s)})`); }
  }
  { // 7 疊上去版
    const wet = { at: '12:00', weather: 'rain', wet: 1 }, old = () => false, E = () => new Uint8Array(32 * 64 * 4).fill(120), shape = c => { const n = names(c), a = c.findIndex(x => x[3] === 'screen'), z = c.map(x => x[3]).lastIndexOf('screen'); return { n, before: a < 0 ? n : n.slice(0, a), on: a < 0 ? [] : n.slice(a, z + 1), after: a < 0 ? [] : n.slice(z + 1) }; };
    { // 主程式沒送小圖：第一格照舊（還沒有縮圖），之後每格＝（隔一格）疊合圖 → 畫面上一筆疊合＋細水珠＋水滴（折射照舊，讀的是手上那張小圖）；縮圖每 1/8 秒抄一次、排在最後；上傳都在最前面；舊的合成一次都不畫
      const R = rig(mod, { ...wet, lean: old, plan: () => 'over', hits: true }), seen = [], bad2 = []; let layers = 0, smalls = 0;
      for (let i = 0; i < 32; i++) { const c = R.frame(16, 0.5), s = shape(c), u = R.ups(); seen.push(s); if (s.before.includes('over')) layers++; if (s.after.includes('small')) smalls++;
        if (!(s.before.every(x => x === 'over') && s.before.length <= 1 && JSON.stringify(s.on.filter(x => x !== 'overMote')) === JSON.stringify(['overOut', 'bead', 'drop', 'damage']) && (s.after.length === 0 || JSON.stringify(s.after) === JSON.stringify(['small', 'haze'])) && u.length >= 1 && u.every(x => x[2] === 0))) bad2.push(i); }
      ok(bad2.length === 0 && R.g.diagnostics().over === true && R.g.diagnostics().plan === 'over', `over: every frame is uploads → (the 1/4 mix map) → one screen draw, beads, drops, damage numbers → (the small copy) (frames off: ${bad2.join()}; ${JSON.stringify(seen[bad2[0] ?? 31])})`);
      ok(layers === 16 && smalls >= 3 && smalls <= 5 && !seen.some(s => s.n.includes('comp') || s.n.includes('layer')), `over: the mix map every other frame (${layers} of 32), the small copy about 8 times a second (${smalls} in 0.5 s), never the old composite`);
      const S = R.state(); ok(S.target === 'screen' && S.blend && !S.depth, `over: blending and the screen binding are back after the frame (${JSON.stringify(S)})`);
      R.g.rub(1, 100, 400); R.g.rub(1, 140, 400); R.g.rub(1, 180, 420); let every = 0; for (let i = 0; i < 6; i++) { R.g.rub(1, 190 + i * 6, 420); if (shape(R.frame(16, 0.5)).before.includes('over')) every++; } R.g.rub(1, null);
      ok(every === 6 && R.g.diagnostics().wipe, `over: while a finger wipes the mix map is redrawn every frame (${every} of 6)`);
      R.g.lean(false); const off = shape(R.frame(16, 0.5)); R.g.lean(true); ok(off.n.includes('comp') && off.before.includes('small') && R.g.diagnostics().over === false, `over: lean(false) at run time is the old pane (${JSON.stringify(off.n)})`);
    }
    { // 主程式送小圖：完全不抄畫面（一次縮圖都不畫）；霧光跟著小圖更新。小圖 0.19 秒才來一次（比「自己抄」的 1/8 秒久）也不能去抄畫面
      const R = rig(mod, { ...wet, lean: old, plan: () => 'over' }); R.g.scenery(E(), 32, 64); R.frame(16, 0.5); let smalls = 0, hazes = 0, good = 0; for (let i = 0; i < 24; i++) { if (i % 12 === 0) R.g.scenery(E(), 32, 64); const s = shape(R.frame(16, 0.5)); if (s.n.includes('small')) smalls++; if (s.n.includes('haze')) hazes++; if (s.on[0] === 'overOut' && s.on.includes('drop')) good++; }
      ok(smalls === 0 && hazes === 2 && good === 24, `over with a scenery map from the page: the screen is never copied (small ${smalls}), the haze follows the map (${hazes} of 2 uploads), every frame is the overlay (${good} of 24)`);
      R.g.lean(false); const off = shape(R.frame(16, 0.5)); R.g.lean(true); ok(off.n.includes('comp') && off.n.includes('small') && R.g.diagnostics().over === false, `over with a scenery map: lean(false) at run time is still the old pane (${JSON.stringify(off.n)})`);
    }
    { // 乾玻璃：不需要縮圖，一開始就疊；有浮塵（中午有光暈）才每 1/8 秒抄一次給浮塵看後面暗不暗，沒有浮塵（夜裡）一次都不抄
      const count = (R, n) => { let small = 0, lay = 0; for (let i = 0; i < n; i++) { const s = shape(R.frame(16, 0.5)); if (s.n.includes('small')) small++; if (s.on[0] === 'overOut' && !s.n.includes('comp')) lay++; } return [small, lay, R.g.diagnostics().motes]; };
      const noon = count(rig(mod, { at: '12:00', weather: 'clear', lean: old, plan: () => 'over' }), 24), night = count(rig(mod, { at: '23:00', weather: 'clear', lean: old, plan: () => 'over' }), 24);
      ok(noon[1] === 24 && noon[2] > 0 && noon[0] >= 2 && noon[0] <= 4 && night[1] === 24 && night[2] === 0 && night[0] === 0, `over, dry: overlay from the first frame; the small copy only while there are motes (noon ${noon.join()}, night ${night.join()})`);
    }
    { // direct：不算後製（主程式不必先把場景畫到別張）；場景畫完用混色疊一筆。主程式沒送小圖就照舊
      const R = rig(mod, { ...wet, lean: old, plan: () => 'direct' }), none = shape(R.frame(16, 0.5)); ok(none.n.includes('comp') && R.g.diagnostics().over === false, `direct with no scenery map: the old pane (${JSON.stringify(none.n)})`);
      R.g.scenery(E(), 32, 64); R.frame(16, 0.5); R.took(); const a = shape(R.frame(16, 0.5)), b = shape(R.frame(16, 0.5)), asked = R.took(), on = [a.on, b.on].find(x => x.length) ?? [];
      ok([a, b].every(s => !s.n.includes('overOut') && !s.n.includes('small') && !s.n.includes('comp') && s.n.includes('overMix') && s.n.indexOf('overMix') < s.n.indexOf('bead') && s.n.includes('drop')) && R.g.diagnostics().over === true, `direct: one blended draw over the screen, then beads and drops (${JSON.stringify([a.n, b.n, on])})`);
      ok(asked === 0, `direct: the pane does not take the post-process buffer (${asked} of 2 frames asked for it)`);
    }
  }
  { // 8 給手機一鍵表與網址用的開關（R112）：'wet'＝只在濕或有霧時疊上去；use()＝執行中換畫法
    const wetScene = { at: '12:00', weather: 'rain', wet: 1 }, dryScene = { at: '23:00', weather: 'clear' }, last = (R, n = 6) => { let c = []; for (let i = 0; i < n; i++) c = names(R.frame(16, 0.5)); return c; }, old = () => false;
    const D = rig(mod, { ...dryScene, lean: old, plan: () => 'wet' }), d = last(D), W = rig(mod, { ...wetScene, lean: old, plan: () => 'wet' }), w = last(W);
    ok(d.includes('comp') && !d.includes('overOut') && D.g.diagnostics().over === false && D.g.diagnostics().plan === null, `plan 'wet' on dry glass is the old pane (${JSON.stringify(d)})`);
    ok(w.includes('overOut') && !w.includes('comp') && W.g.diagnostics().over === true && W.g.diagnostics().plan === 'over', `plan 'wet' on wet glass is the overlay (${JSON.stringify(w)})`);
    const U = rig(mod, { ...wetScene, lean: old }), seen = {}; for (const k of ['old', 'new', 'over', 'wet', 'old', null]) { const r = U.g.use(k), c = last(U), g = U.g.diagnostics(); seen[String(k)] = [r, c.includes('comp'), c.includes('layer'), c.includes('overOut'), g.over, g.lean !== null]; }
    ok(JSON.stringify(seen) === JSON.stringify({ old: ['old', true, false, false, false, false], new: ['new', false, true, false, false, true], over: ['over', false, false, true, true, false], wet: ['wet', false, false, true, true, false], null: [null, true, false, false, false, false] }), `use(): old, lean, overlay, wet-only, back to the installed choice (${JSON.stringify(seen)})`);
    const V = rig(mod, { ...dryScene, lean: old }); V.g.use('wet'); const v = last(V); V.g.lean(false); V.g.use('over'); const v2 = last(V); ok(v.includes('comp') && !v.includes('overOut') && v2.includes('overOut'), `use('wet') on dry glass stays old; use() clears an earlier lean(false) (${JSON.stringify([v, v2])})`);
    const st = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, x) => { m.set(k, x); } }; }, s2 = st(), none = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
    ok(mod.planChoice('', st()) === 'damp' && mod.planChoice('?glass=over', s2) === 'over' && mod.planChoice('', s2) === 'over' && mod.leanChoice('', s2) === false && mod.planChoice('?glass=wet', s2) === 'wet' && mod.planChoice('', s2) === 'wet', 'planChoice: default damp off a phone, ?glass=over and ?glass=wet stick, the lean choice stays off');
    ok(mod.leanChoice('?glass=new', s2) === true && mod.planChoice('?glass=new', s2) === null && mod.planChoice('', s2) === null && mod.planChoice('?glass=over', s2) === 'over' && mod.planChoice('?glass=old', s2) === null && mod.leanChoice('?glass=old', s2) === false && mod.planChoice('', s2) === null, 'planChoice: ?glass=new or ?glass=old clears it');
    ok(mod.planChoice('?glass=over', none) === 'over' && mod.planChoice('', none) === 'damp' && mod.planChoice('?glass=maybe', st()) === 'damp', 'planChoice: no storage follows the address only');
    const was = Object.getOwnPropertyDescriptor(globalThis, 'devicePixelRatio'), at = (dpr, q = '') => { Object.defineProperty(globalThis, 'devicePixelRatio', { value: dpr, configurable: true }); return mod.planChoice(q, st()); }, seenAt = [at(3), at(2), at(1), at(3, '?glass=damp'), at(3, '?glass=old')]; if (was) Object.defineProperty(globalThis, 'devicePixelRatio', was); else delete globalThis.devicePixelRatio;
    ok(JSON.stringify(seenAt) === JSON.stringify(['dry', 'dry', 'damp', 'damp', null]), `planChoice: a phone keeps the old pane in the rain (12/29 measured 3.1 -> 8.1 ms), a computer does not (${JSON.stringify(seenAt)})`);
  }
  { // 9 ?glass=dry（12/25 手機變熱）：乾玻璃、畫布有深度、這一格沒有人要場景的貼圖＝不佔後製、直接疊；最外圈四條邊先彎；其餘三種情況都照舊玻璃
    let asks = false; const on = { at: '17:30', weather: 'clear', yaw: SUNNY, lean: () => false, plan: () => 'dry', deep: true, readers: [() => asks] }, R = rig(mod, on); for (let i = 0; i < 12; i++) R.frame(16); R.took();
    const c = [R.frame(16), R.frame(16)].map(x => x.filter(k => k[3] === 'screen').map(k => k[0])), S = R.state(), D = R.g.diagnostics(), asked = R.took(); ok(asked === 0 && D.plan === 'direct' && D.over && D.motes > 0 && c.every(n => n.slice(0, 5).join() === 'rim,rim,rim,rim,overMix' && n.includes('overMote') && !n.includes('comp')), `dry: four edges bent, one blended draw, the dust, no post-process buffer (${asked}, ${JSON.stringify([D.plan, c])})`);
    ok(S.blend && String(S.func) === 'SRC_ALPHA,ONE_MINUS_SRC_ALPHA', `dry: Legacy's own blending is back for what comes after (${JSON.stringify(S)})`);
    asks = true; const a = names(R.frame(16)), d1 = R.g.diagnostics().plan; asks = false; const b = names(R.frame(16)), d2 = R.g.diagnostics().plan; ok(a.includes('comp') && !a.includes('rim') && d1 === null && !b.includes('comp') && d2 === 'direct', `dry: a frame somebody reads the scene is the old pane, the next one is not (${JSON.stringify([a, d1, b, d2])})`);
    R.g.force({ ms: T('12:00'), weather: 'rain', wet: 1 }); let old = []; for (let i = 0; i < 40; i++) old = names(R.frame(500)); ok(old.includes('comp') && old.includes('bead') && !old.includes('rim') && !old.includes('overMix') && R.g.diagnostics().plan === null, `dry: wet glass is the old pane (${JSON.stringify(old)})`); // 手機雨天
    R.g.use('damp');
    // 12/29 damp：濕玻璃也直接疊（原本走舊玻璃＝整張先畫到別張再合成，雨天整格顯示卡的一半以上）。後面的景每 1/8 秒抄一次，一定在玻璃疊上去之前抄；有人要場景的貼圖那一格改讀貼圖
    R.g.force({ ms: T('12:00'), weather: 'rain', wet: 1 }); for (let i = 0; i < 40; i++) R.frame(500); R.took(); const w = []; for (let i = 0; i < 32; i++) w.push(names(R.frame(16))); const wetAsked = R.took(), copies = w.filter(n => n.includes('small')), wd = R.g.diagnostics();
    ok(wetAsked === 0 && wd.plan === 'direct' && wd.over && w.every(n => n.includes('overMix') && n.includes('bead') && !n.includes('comp') && !n.includes('overOut')), `damp: wet glass is laid over the screen too (${wetAsked}, ${JSON.stringify([wd.plan, w.at(-1)])})`);
    ok(copies.length >= 3 && copies.length <= 5 && copies.every(n => n.indexOf('small') < n.indexOf('overMix')), `damp: the small copy is taken before the pane goes on, 8 times a second (${JSON.stringify(copies)})`);
    asks = true; const wa = names(R.frame(16)), wp = R.g.diagnostics().plan; asks = false; ok(wa.includes('overOut') && !wa.includes('comp') && wp === 'over', `damp: a frame somebody reads the scene comes from the texture (${JSON.stringify([wa, wp])})`);
    const flat = names(rig(mod, { ...on, deep: false }).frame(16)); ok(flat.includes('comp') && !flat.includes('rim'), `dry: a screen without depth cannot take the scene (${JSON.stringify(flat)})`);
    const m = new Map(), s3 = { getItem: k => m.get(k) ?? null, setItem: (k, x) => { m.set(k, x); } }; ok(mod.planChoice('?glass=dry', s3) === 'dry' && mod.planChoice('', s3) === 'dry' && mod.leanChoice('', s3) === false && mod.planChoice('?glass=old', s3) === null && mod.leanChoice('?glass=old', s3) === false && mod.planChoice('', s3) === null, 'planChoice: ?glass=dry sticks, ?glass=old clears it');
  }
  { // 10 ?glass=once（12/29 手機上直接疊反而慢）：乾、濕、有沒有人要場景都一樣，場景先進後製那一張，最後一趟畫中間＋四條彎邊（濕玻璃本來就沒有彎邊）；畫布不被抄
    for (const [say, at, weather, wet] of [['dry', '17:30', 'clear', 0], ['wet', '12:00', 'rain', 1]]) {
      const R = rig(mod, { at, weather, wet, yaw: SUNNY, lean: () => false, plan: () => 'once', deep: false }); for (let i = 0; i < 12; i++) R.frame(16); R.took();
      const f = Array.from({ length: 16 }, () => R.frame(16)), asked = R.took(), D = R.g.diagnostics(), seen = f.map(c => { const s = c.map(k => k[3]), a = s.indexOf('screen'), z = c.findLastIndex(k => k[3] === 'screen'); return [names(c.slice(a, z + 1)), s.slice(a, z + 1).every(x => x === 'screen')]; });
      ok(asked === 16 && D.over && D.plan === 'over' && seen.every(([n, one]) => one && n.filter(x => x.startsWith('over')).slice(0, 5).join() === (wet ? 'overOut' : 'overOut,overRim,overRim,overRim,overRim') && n[0] === 'overOut' && !n.includes('rim') && !n.includes('overMix') && !n.includes('comp')), `once, ${say}: the screen is drawn in one go, the pane with its bent edge first (${asked}, ${JSON.stringify([D.plan, seen[0]])})`);
    }
    const m = new Map(), s4 = { getItem: k => m.get(k) ?? null, setItem: (k, x) => { m.set(k, x); } }; ok(mod.planChoice('?glass=once', s4) === 'once' && mod.planChoice('', s4) === 'once' && mod.laid('once') === false && mod.laid('dry') && mod.laid('damp') && mod.planChoice('?glass=old', s4) === null, 'planChoice: ?glass=once sticks and asks for no depth on the screen');
  }
  // 開關：沒說＝舊玻璃；網址 ?glass=new 記在裝置上；?glass=old 取消；存不了就只照網址
  const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; }, s = store(), broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  ok(mod.leanChoice('', store()) === false && mod.leanChoice('?x=1&glass=new', s) === true && mod.leanChoice('', s) === true && mod.leanChoice('?glass=old', s) === false && mod.leanChoice('', s) === false, 'leanChoice: default old, ?glass=new sticks, ?glass=old clears');
  ok(mod.leanChoice('?glass=new', broken) === true && mod.leanChoice('', broken) === false && mod.leanChoice('?glass=maybe', store()) === false, 'leanChoice: no storage follows the address only');
  return bad;
}
void test('省力玻璃（node）：乾＝光圖→小圖→精簡合成→浮塵；濕＝小圖→精簡合成→水珠；沙天、手擦中走舊的那支；可以退回舊玻璃', async () => {
  assert.deepEqual(nodeChecks(await load('odin-glass.mjs')), []);
});
const NODE_MUTANTS = {
  '浮塵在省力玻璃不畫了': ['g.uniform4f(m.uAir, ...float4); g.drawArrays(g.TRIANGLES, 6, 3 * motes);', 'g.uniform4f(m.uAir, ...float4);'],
  '手擦中還走省力的': ['lite = !leanNow() || leanOff || mask || p.sand > 0.001 ? null', 'lite = !leanNow() || leanOff || p.sand > 0.001 ? null'],
  '沙天還走省力的': ['lite = !leanNow() || leanOff || mask || p.sand > 0.001 ? null', 'lite = !leanNow() || leanOff || mask ? null'],
  '退回開關沒作用': ['lite = !leanNow() || leanOff || mask || p.sand > 0.001 ? null', 'lite = leanOff || mask || p.sand > 0.001 ? null'],
  '執行中切換沒作用': ['lite = !leanNow() || leanOff || mask || p.sand > 0.001 ? null', 'lite = !leanNow() || mask || p.sand > 0.001 ? null'],
  '乾濕交接當成只有霧': ["glow || dry || p.flare * (1 - p.wet) > 0 ? 'all' : 'wet'", "glow ? 'all' : 'wet'"],
  '省力玻璃的浮塵還是整支舊合成': ['g.useProgram(P.mote); tm.uniform1i(m.uScene, 0);', 'g.useProgram(P.comp); tm.uniform1i(m.uScene, 0);'],
  '縮圖每格都做': ["keep = part('skip') ? (frames % 2 === 1 && t - smallAt < 50) || (still && t - smallAt < GLASS.slowMs) :", "keep = part('skip') ? false :"],
  '畫面很慢也隔格': ['(frames % 2 === 1 && t - smallAt < 50)', '(frames % 2 === 1)'],
  '鏡頭不動也隔格做': [' || (still && t - smallAt < GLASS.slowMs) :', ' :'],
  '模糊每格都做': ["drops.mist(g, lampC, part('skip') && !drops.fresh())", 'drops.mist(g, lampC)'],
  '舊玻璃也隔格': [': !(soft > 0) && frames % 2 === 1;', ': frames % 2 === 1;'],
  '小畫布重畫前不丟': ["const toss = g => { if (part('toss')) g.invalidateFramebuffer(g.FRAMEBUFFER, [g.COLOR_ATTACHMENT0]); };", 'const toss = () => {};'],
  '舊玻璃也丟': ["const toss = g => { if (part('toss')) g.invalidateFramebuffer", 'const toss = g => { if (true) g.invalidateFramebuffer'],
  '路徑圖還是每格傳': ['drops.path(g, rain, lazy)', 'drops.path(g, rain, false)'],
  '畫面很慢也隔格傳': ['frames % 2 === 0 && t - pathAt < 50, path', 'frames % 2 === 0, path'],
  '路徑圖和縮圖擠在同一格': ['frames % 2 === 0 && t - pathAt < 50, path', 'frames % 2 === 1 && t - pathAt < 50, path'],
  '手擦中也隔格傳': ["part('coarse') && !mask && !beads && frames", "part('coarse') && frames"],
  '執行中退回舊玻璃還照新的規則隔格': ['const L = !leanOff && leanNow(); return L === true', 'const L = lean(); return L === true'],
  '個別關不掉': ['(Boolean(L) && L[k] !== false)', 'Boolean(L)'],
  '切換新舊不重送': ['if (thrift !== thriftWas) { sent.clear(); thriftWas = thrift; }', 'thriftWas = thrift;'],
  '值沒變也重送': ['if (s[0] !== a) { s[0] = a; t.g.uniform1f(at, a); }', '{ s[0] = a; t.g.uniform1f(at, a); }'],
  '小圖每格重建': ['if (Lt && (Lt.w !== w || Lt.h !== h)) freeLayer();', 'freeLayer();'],
  '一趟版的小圖永遠不更新': ['if (lag && small && !keep) late.push(', 'if (false) late.push('],
  '一趟版在平衡器收掉薄霧時還是每格縮': ['if (lag && small && !keep) late.push(', 'if (lag && small) late.push('],
  '一趟版硬切也用上一格的': ['hold = one && !cameraLeap(view0, viewWas),', 'hold = one,'],
  '一趟版還是先縮圖': ['p.bokeh, keep || hold) : null', 'p.bokeh, keep) : null'],
  '剛好沒有圖的那一格縮兩次': ['const lag = hold && !(small && drops.fresh()),', 'const lag = hold,'],
  '轉很多不算硬切': ['view[10] * was[10] < 0.97 ||', 'view[10] * was[10] < -2 ||'],
  '移很遠不算硬切': ['eye(view, 2) - eye(was, 2)) > 2;', 'eye(view, 2) - eye(was, 2)) > 1e9;'],
  '沒有鏡頭就壞掉': ['return !view || view[2] * was[2]', 'return view[2] * was[2]'],
  '小圖在傷害數字前面更新': ['const r = render.call(this, g, ...rest);', 'const r = render.call(this, g, ...rest); if (after) { const f = after; after = null; f(); }'],
  '晚畫的那幾張畫完沒有綁回畫面': ['g.bindTexture(g.TEXTURE_2D, null); PostProcess.afterRenderPass(g); g.viewport(0, 0, W, H); if (b)', 'g.bindTexture(g.TEXTURE_2D, null); if (b)'],
  '晚畫的那幾張畫完混色沒開回來': ['g.viewport(0, 0, W, H); if (b) g.enable(g.BLEND);', 'g.viewport(0, 0, W, H);'],
  '晚畫的那幾張畫完深度被打開': ['if (b) g.enable(g.BLEND); if (d) g.enable(g.DEPTH_TEST); } : null;', 'if (b) g.enable(g.BLEND); g.enable(g.DEPTH_TEST); } : null;'],
  '乾玻璃的光圖沒有晚一格': ['if (lag && !anew) late.push(paint); else paint();', 'paint();'],
  '光暈圖沒有晚一格': ['max: GLOW_MAX }, lag || (ovm && !layerNow)) : null;', 'max: GLOW_MAX }, ovm && !layerNow) : null;'],
  '水滴資料沒有提早傳': ['if (first) drops.put(g);', ''],
  '提早傳了又傳一次': ['const wetOn = { loaded: first,', 'const wetOn = { loaded: false,'],
  '舊玻璃也變成一趟版': ["const mode = () => { const m = leanOff ? null : pick === null ? plan() : PLANS.has(pick) ? pick : null;", "const mode = () => { const m = 'one';"],
  '執行中退不回舊玻璃（一趟版）': ['const m = leanOff ? null : pick === null ? plan()', 'const m = pick === null ? plan()'],
  '只在濕時疊上去的選項乾的也疊': ["return m === 'wet' ? (dampNow ? 'over' : null) : m === 'dry'", "return m === 'wet' ? 'over' : m === 'dry'"],
  '濕不濕沒有每格更新': ['dampNow = wetish;', ''],
  '執行中換成省力玻璃沒作用': ["const leanNow = () => (pick === null ? lean() : pick === 'new');", 'const leanNow = () => lean();'],
  '執行中換成疊上去沒作用': ["pick === null ? plan() : PLANS.has(pick) ? pick : null;", 'plan();'],
  '執行中換回安裝時的選擇沒作用': ['use(kind = null) { pick = kind; leanOff = false; return pick; }', "use(kind = null) { pick = kind ?? pick; leanOff = false; return pick; }"],
  '只有上傳那一樣也當成一趟版': ["const one = mode() === 'one', first = early() || ovm,", 'const first = early() || ovm, one = early(),'],
  '疊上去版還是每格抄縮圖': ['if (ovm && !drops.scene() && t - smallAt >= 125 && (damp || motes)) late.push(', 'if (ovm && !drops.scene() && (damp || motes)) late.push('],
  '疊上去版的縮圖永遠不更新': ['if (ovm && !drops.scene() && t - smallAt >= 125 && (damp || motes)) late.push(', 'if (false) late.push('],
  '主程式送了小圖還抄畫面': ['if (ovm && !drops.scene() && t - smallAt >= 125 && (damp || motes)) late.push(', 'if (ovm && t - smallAt >= 125 && (damp || motes)) late.push('],
  '乾玻璃沒有浮塵也抄縮圖': ['if (ovm && !drops.scene() && t - smallAt >= 125 && (damp || motes)) late.push(', 'if (ovm && !drops.scene() && t - smallAt >= 125) late.push('],
  '乾玻璃進不了疊上去版': ['(scn || drops.held() || !wetish) &&', '(scn || drops.held()) &&'],
  '疊合圖每格都畫': ['layerNow = ovm && (frames % 2 === 0 || Boolean(mask) || !Ot);', 'layerNow = ovm;'],
  '手擦中疊合圖也隔格': ['layerNow = ovm && (frames % 2 === 0 || Boolean(mask) || !Ot);', 'layerNow = ovm && (frames % 2 === 0 || !Ot);'],
  '疊上去版還畫舊的合成': ['    if (ovm) { // 疊上去：', '    if (false) { // 疊上去：'],
  'direct 還是佔後製那一張': ["pass(gl, null, null, params, true); if (mode() === 'direct' && !over?.live()) return false;", 'pass(gl, null, null, params, true);'],
  'direct 沒有小圖也硬疊': ["&& (mode() === 'over' || scn || drops.scene() || !wetish || laid(pick ?? plan()))) {", ') {'],
  '乾玻璃不管有沒有人要場景都直接畫': ['direct = deep && !PostProcess.sceneReaders?.some(f => f());', 'direct = deep;'],
  '畫布沒有深度也直接畫': ['direct = deep && !PostProcess', 'direct = !PostProcess'],
  'damp 的濕玻璃又走舊玻璃': ["(direct ? 'direct' : dampNow ? 'over' : null)", "(direct && !dampNow ? 'direct' : null)"],
  '一次合成沒有彎邊': ["if (p.pane > 0.001 && ((pick ?? plan()) === 'once' || laid(pick ?? plan()))) {", 'if (false) {'],
  '一次合成沒接上': ["m === 'once' ? 'over' : m; }", 'm; }'],
  '手機雨天又直接疊': ["m === 'dry' ? (direct && !dampNow ? 'direct' : null)", "m === 'dry' ? (direct ? 'direct' : null)"],
  '手機預設回到 damp': [">= 2 ? 'dry' : 'damp'", ">= 2 ? 'damp' : 'damp'"],
  '濕玻璃把自己也抄進小圖': ["const under = damp && mode() === 'direct' &&", 'const under = false &&'],
  '最外圈沒有彎': ["if (p.pane > 0.001 && laid(pick ?? plan())) bend(g, feed);", ''],
  '直接畫完混色沒還原': ['g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA); g.disable(g.BLEND);', 'g.disable(g.BLEND);'],
  '疊上去版執行中退不回舊玻璃': ['const overPlan = () => { const m = mode();', 'const overPlan = () => { const m = plan();'],
  '疊上去版畫完混色沒開回來': ['if (bl) g.enable(g.BLEND); if (dp) g.enable(g.DEPTH_TEST);', 'if (dp) g.enable(g.DEPTH_TEST);'],
  '霧光沒有跟著小圖更新': ['(lag || (ovm && !drops.fresh()) ? drops.mist(g, lampC, true)', '(lag || ovm ? drops.mist(g, lampC, true)'],
  '網址的 old 不記': ["if (q === 'old' || q === 'new') store.setItem('g8l-glass', q); else", 'if (false) store.setItem(0, q); else'],
};
void test('省力玻璃（node）：每個變異都讓某一條變紅', async () => {
  { const gl2 = 'odin-glass-water-gl.mjs', bad = nodeChecks(await load('odin-glass.mjs', read('odin-glass.mjs'), { [gl2]: swap(gl2, 'if (wait && trail) return trail;', 'if (wait) return trail;') })); assert.notDeepEqual(bad, [], '還沒有路徑圖也先不傳'); assert.deepEqual(nodeChecks(await load('odin-glass.mjs', read('odin-glass.mjs'), { [gl2]: read(gl2) })), [], '從旁邊載沒改過的那一份照樣全過');
    for (const [name, from, to] of [['光暈圖不沿用上一張', 'if (keep && glow) return glow.tex;', ''], ['已經先傳了還再傳一次', 'if (!o.loaded) put(g);', 'put(g);']]) assert.notDeepEqual(nodeChecks(await load('odin-glass.mjs', read('odin-glass.mjs'), { [gl2]: swap(gl2, from, to) })), [], name); }
  for (const [name, [from, to]] of Object.entries(NODE_MUTANTS)) { const source = swap('odin-glass.mjs', from, to); let bad; try { bad = nodeChecks(await load('odin-glass.mjs', source)); } catch (e) { bad = [`threw: ${e.message}`]; } assert.notDeepEqual(bad, [], name); } // 改壞後直接丟錯也算擋住；接點找不到（swap 丟錯）不算，要先修接點
});

// ---- 2、3 瀏覽器：同一份玻璃、同一刻，舊的畫一次、新的畫一次 ----
const ORIGIN = 'http://lean.test', CW = 584, CH = 1264; // 手機直式的一半（小圖 146×316，和水滴路徑圖 144×312 一樣粗；手機上小圖是它的兩倍細，差只會更小）
const CASES = { 乾中午: ['noon', 'clear', 0, 0], 乾黃昏迎光: ['dusk', 'clear', 0, 1], 乾夜晚有燈: ['night', 'clear', 0, 0], 白天下雨: ['noon', 'rain', 1, 0], 夜雨有燈: ['night', 'rain', 1, 0], 霧: ['morning', 'fog', 0, 0], 雨後迎光: ['dusk', 'clear', 1, 1], 乾濕交接: ['noon', 'clear', 0.5, 0], 沙天: ['noon', 'sand', 0, 0], 手擦: ['noon', 'rain', 1, 0] };
async function measure(served = {}, cases = Object.keys(CASES)) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 700 } }), errors = [];
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (/INVALID_|error/i.test(m.text())) errors.push(m.text().slice(0, 200)); });
    await page.route(`${ORIGIN}/**`, route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (!file) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,"><canvas></canvas>' });
      try { return route.fulfill({ contentType: 'text/javascript', body: served[file] ?? read(file) }); } catch (e) { errors.push(String(e)); return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ CW, CH, PROJ, VIEWS, MS, LAMPS, CASES, cases }) => {
      const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js'), { installGlass } = await import('/odin-glass.mjs');
      const canvas = document.querySelector('canvas'); canvas.width = CW; canvas.height = CH; canvas.style.cssText = `position:fixed;left:0;top:0;width:${CW}px;height:${CH}px`;
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }), S = { t: 1000, ms: MS.noon, lean: true, plan: null, view: VIEWS[0], lamps: [], night: 1 };
      let tex = null; const mods = [], Post = { register(m) { mods.push(m); }, clean() {}, beforeRenderPass(g, o) { g.bindFramebuffer(g.FRAMEBUFFER, o?.framebuffer ?? null); g.viewport(0, 0, o?.width ?? CW, o?.height ?? CH); }, afterRenderPass() {}, render(g) { for (const m of mods) if (m.isActive()) m.render(g, tex, null); } };
      const glass = installGlass({ gl, PostProcess: Post, Damage: { render() {} }, createProgram: createShaderProgram, map: () => 'prt_fild08', now: () => S.t, clock: () => S.ms, camera: () => S.view, projection: () => PROJ, lamps: () => S.lamps, lean: () => S.lean, plan: () => S.plan });
      const vs = '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }';
      // 場景：上面天空（亮、有漸層）、下面地面（暗、有條紋）、中間一條 2 px 棋盤格（細節）、幾盞很亮的燈；uNight 整體壓暗
      const scene = createShaderProgram(gl, vs, '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform float uNight; void main() { vec2 c = floor(gl_FragCoord.xy / 2.0); vec3 sky = mix(vec3(0.5, 0.68, 0.95), vec3(0.97, 0.95, 0.9), vUv.x), ground = mix(vec3(0.07, 0.1, 0.05), vec3(0.46, 0.4, 0.28), fract(vUv.x * 7.0 + vUv.y * 3.0)); vec3 col = vUv.y > 0.62 ? sky : ground; if (abs(vUv.x - 0.5) < 0.06 || vUv.y < 0.04 || vUv.x > 0.95) col = vec3(0.1 + 0.8 * mod(c.x + c.y, 2.0)); col *= uNight; float lamp = max(0.0, 1.0 - length((vUv - vec2(0.3, 0.45)) * vec2(1.0, 2.2)) * 28.0) + max(0.0, 1.0 - length((vUv - vec2(0.72, 0.3)) * vec2(1.0, 2.2)) * 22.0); o = vec4(mix(col, vec3(1.0, 0.86, 0.5), min(1.0, lamp * 3.0) * (1.0 - uNight) * 1.4), 1.0); }');
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      tex = gl.createTexture(); const fb = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindTexture(gl.TEXTURE_2D, null);
      const frame = (dt = 0, onCanvas = false) => { S.t += dt; gl.bindFramebuffer(gl.FRAMEBUFFER, onCanvas ? null : fb); // onCanvas：場景直接畫在畫布上（疊上去版 direct）
         gl.viewport(0, 0, CW, CH); gl.disable(gl.BLEND); gl.useProgram(scene); gl.uniform1f(scene.uniform.uNight, S.night); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); Post.render(gl); };
      const px = () => { const a = new Uint8Array(CW * CH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
      const out = {};
      for (const name of cases) {
        const [ms, weather, wet, v] = CASES[name]; S.ms = MS[ms]; S.view = VIEWS[v]; S.night = ms === 'night' ? 0.25 : 1; S.lamps = ms === 'night' ? LAMPS : []; S.lean = true; glass.force({ ms: MS[ms], weather, wet });
        for (let i = 0; i < 30; i++) frame(200); // 6 秒：水珠長出來、滑一陣子
        if (name === '手擦') { glass.rub(7, 60, 200); glass.rub(7, 120, 260); glass.rub(7, 200, 300); frame(16); glass.rub(7, null); frame(16); }
        S.lean = false; frame(0); const A = px(), was = glass.diagnostics().lean; S.lean = true; frame(0); const B = px(), D = glass.diagnostics();
        // 舊對舊（中間夾一次新的）：量法本身的底。有浮塵時不是 0——浮塵的位移每畫一次漂一點點（鏡頭矩陣一份 32 位元、一份 64 位元相減，主線本來就這樣），三角形邊上幾個點會變
        S.lean = false; frame(0); const A2 = px(); let again = 0; for (let i = 0; i < A.length; i++) if (A[i] !== A2[i]) again++;
        const over = [0, 0, 0, 0]; let sum = 0, top = 0; for (let i = 0; i < A.length; i += 4) { const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])); sum += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]); top = Math.max(top, d); [2, 4, 8, 16].forEach((k, j) => { if (d >= k) over[j]++; }); }
        // 一趟版（規則 6）：畫面靜止時和舊玻璃同一刻逐點相同（用的是上一格的小圖，內容一樣）；場景整個變暗之後，畫兩格就和舊玻璃一樣（第一格的小圖還是舊的，那一格畫完才更新）
        const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n / a.length * 100; }, was2 = S.night;
        S.plan = 'one'; frame(0); frame(0); const C = px(), ran = glass.diagnostics().plan; S.night = was2 * 0.5; frame(0); const C1 = px(); frame(0); const C2 = px(); S.plan = null; frame(0); const A3 = px(); S.night = was2;
        const one = { ran, still: differ(A2, C), lagged: differ(A3, C1), caught: differ(A3, C2) };
        // 疊上去版（規則 7）：和舊玻璃同一刻比平均差（不會逐點相同：霧拉成直線、最外圈不折射、疊合圖 1/4 大）；direct（場景已在畫布上、用混色疊）和 over（讀場景貼圖）給同一張小圖時應該幾乎一樣
        const far = (a, b) => { let s = 0, n = 0, si = 0, ni = 0; for (let i = 0; i < a.length; i += 4) { const x = (i / 4 % CW + 0.5) / CW, y = (Math.floor(i / 4 / CW) + 0.5) / CH, e = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); s += e; if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 16) n++;
          if (Math.abs(x - 0.5) > 0.08 && x > 0.1 && x < 0.9 && y > 0.1 && y < 0.92) { si += e; ni++; } } return [s / (a.length / 4 * 3), n / (a.length / 4) * 100, si / (ni * 3)]; }; // [整張平均差, ≥16 階 %, 中間（不含最外圈與那幾條 2 px 棋盤格）的平均差]
        S.plan = 'over'; for (let i = 0; i < 12; i++) frame(16); const V = px(), vran = glass.diagnostics().over; S.plan = null; frame(0); const A4 = px();
        const E = new Uint8Array(32 * 64 * 4); for (let i = 0; i < E.length; i += 4) { const up = i / 4 / 32 / 64 > 0.62; E[i] = up ? 180 : 70; E[i + 1] = up ? 200 : 64; E[i + 2] = up ? 235 : 42; }
        glass.scenery(E, 32, 64); S.plan = 'over'; frame(0); frame(0); const V2 = px(); S.plan = 'direct'; frame(0, true); frame(0, true); const V3 = px(), dran = glass.diagnostics().over === true && glass.diagnostics().plan === 'direct'; S.plan = null; glass.scenery(null); frame(0);
        const lay = { ran: vran, old: far(A4, V), direct: far(V2, V3), dran, err: gl.getError() };
        out[name] = { one, lay, mean: sum / (CW * CH * 3), top, over: over.map(n => n / (CW * CH) * 100), lean: [was, D.lean], again: again / A.length * 100, motes: D.motes, water: D.water?.n ?? 0, wipe: Boolean(D.wipe), err: gl.getError() };
      }
      return out;
    }, { CW, CH, PROJ, VIEWS: [cam(120, 25), cam(250, 8)], MS: { noon: T('12:00'), dusk: T('17:30'), night: T('23:00'), morning: T('07:00') }, LAMPS: [[203, 0, 204, 8, 2.6, 1.6, 0.6], [196, 0, 207, 8, 2.2, 1.4, 0.5]], CASES, cases });
    return { out, errors };
  } finally { await browser.close(); }
}
// 門檻：[平均差（階）, 差 ≥2 階的點 %, ≥8 階 %, ≥16 階 %]。乾玻璃幾乎逐點相同；有霧的那幾種，差都在水滴滑過那一圈的邊上（小圖比路徑圖粗）
// 12/24 實測（這張 584×1264、最外圈故意放 2 px 棋盤格的場景）：乾 0.01～0.12／≥8 階 0.06%；濕 0.16～0.34／≥8 階 0.05～0.78%。手機大小（1170×2532、真顯示卡）量到的是乾 0.01～0.07、濕 0.11～0.18／≥8 階 0.01～0.07%
const LIMIT = { 乾中午: [0.25, 8, 0.2, 0.04], 乾黃昏迎光: [0.25, 7, 0.2, 0.04], 乾夜晚有燈: [0.1, 1, 0.05, 0.02], 白天下雨: [0.6, 10, 1.2, 0.25], 夜雨有燈: [0.4, 5, 0.3, 0.05], 霧: [0.7, 10, 1.4, 0.4], 雨後迎光: [0.7, 11, 1.6, 0.25], 乾濕交接: [0.5, 7, 0.8, 0.2] };
const WANT = { 乾中午: 'dry', 乾黃昏迎光: 'dry', 乾夜晚有燈: 'dry', 白天下雨: 'wet', 夜雨有燈: 'wet', 霧: null, 雨後迎光: 'all', 乾濕交接: 'all' };
function browserChecks({ out, errors }) {
  const bad = errors.map(e => `page: ${e}`), ok = (v, m) => { if (!v) bad.push(m); };
  for (const [name, r] of Object.entries(out)) {
    ok(r.one.ran === 'one' && r.one.still < 0.06 && r.one.caught < 0.06 && (!/雨|霧|交接/.test(name) || r.one.lagged > 1), `${name}: the one-pass pane against the old one at the same moment differs on ${r.one.still.toFixed(4)}% of the values when nothing moves, ${r.one.lagged.toFixed(2)}% on the first frame after the scene changes, ${r.one.caught.toFixed(4)}% on the second`);
    // 疊上去版（規則 7）。12/24 實測：中間（不含最外圈與 2 px 棋盤格）乾 0.01～0.21 階、濕 0.44～0.96 階；整張 1.4～9.0 階（最外圈不折射＋棋盤格上的霧是直線近似）；direct 對 over 0.001 階（SwiftShader）；真顯示卡（Intel Arc，12/24）0.07～0.18 階、差 ≥16 階的點 0%——混色在顯示卡上的進位差，所以門檻放 0.5；混色寫錯時是 51
    { const L = r.lay, lim = /雨|霧|交接|手擦/.test(name) ? 1.6 : 0.6; ok(L.ran === true && L.err === 0 && L.old[2] < lim && L.old[0] < 12, `${name}: the overlay pane against the old one at the same moment: mean ${L.old[0].toFixed(2)} levels over the picture (limit 12), ${L.old[2].toFixed(2)} in the middle (limit ${lim}); ran ${L.ran}, GL ${L.err}`);
      ok(L.dran && L.direct[0] < 0.5 && L.direct[1] < 0.01, `${name}: direct (blended over a scene already on the canvas) against over with the same scenery map: mean ${L.direct[0].toFixed(3)}, ≥16 on ${L.direct[1].toFixed(3)}% (ran ${L.dran})`); }
    ok(r.err === 0 && r.again < 0.02 && r.lean[0] === null, `${name}: GL error ${r.err}, the old pane drawn twice differs on ${r.again.toFixed(4)}% of the values, the old pane ran ${r.lean[0]}`);
    if (name === '沙天' || name === '手擦') { ok(r.lean[1] === null && r.mean < 0.001 && r.over[0] < 0.01, `${name}: the old shader on both sides, the same picture (${JSON.stringify(r)})`); if (name === '手擦') ok(r.wipe && r.water > 20, `${name}: there is a wipe and water (${JSON.stringify(r)})`); continue; }
    const L = LIMIT[name]; ok(WANT[name] === null ? r.lean[1] === 'wet' || r.lean[1] === 'all' : r.lean[1] === WANT[name], `${name}: ran ${r.lean[1]}`);
    ok(r.mean > 0 && r.mean < L[0] && r.over[0] < L[1] && r.over[2] < L[2] && r.over[3] < L[3], `${name}: mean ${r.mean.toFixed(4)}, ≥2 ${r.over[0].toFixed(3)}%, ≥8 ${r.over[2].toFixed(3)}%, ≥16 ${r.over[3].toFixed(3)}%, top ${r.top} (limits ${L})`);
    if (/雨|霧|交接/.test(name)) ok(r.water > 20, `${name}: there is water on the pane (${r.water})`);
  }
  ok(out.乾黃昏迎光 === undefined || out.乾黃昏迎光.motes > 0, 'dry dusk, facing the sun: dust motes in the halo'); ok(out.乾中午 === undefined || out.乾中午.motes === 0, 'dry noon, looking down: no halo, no dust');
  return bad;
}
void test('省力玻璃（真 WebGL）：同一刻新舊逐點比——乾、濕、夜雨、霧、雨後迎光、乾濕交接幾乎一樣；沙天、手擦中逐點相同', { timeout: 900000 }, async () => {
  const r = await measure(); console.log(Object.entries(r.out).map(([k, v]) => `${k}｜一趟版對舊玻璃：靜止 ${v.one.still.toFixed(4)}%、場景變了的第一格 ${v.one.lagged.toFixed(2)}%、第二格 ${v.one.caught.toFixed(4)}% 的值不同｜疊上去版對舊玻璃：平均 ${v.lay.old[0].toFixed(2)} 階（中間 ${v.lay.old[2].toFixed(2)}）、≥16 階 ${v.lay.old[1].toFixed(2)}%；direct 對 over（同一張小圖）：平均 ${v.lay.direct[0].toFixed(3)} 階、≥16 階 ${v.lay.direct[1].toFixed(3)}%（${v.lay.ran}／${v.lay.dran}／GL ${v.lay.err}）`).join('\n')); console.log(Object.entries(r.out).map(([k, v]) => `${k}｜${v.lean[1] ?? '舊'}｜平均 ${v.mean.toFixed(4)}｜≥2 ${v.over[0].toFixed(3)}%｜≥8 ${v.over[2].toFixed(3)}%｜≥16 ${v.over[3].toFixed(3)}%｜最大 ${v.top}｜水滴 ${v.water}｜浮塵 ${v.motes}`).join('\n'));
  assert.deepEqual(browserChecks(r), []);
});
const GL = 'odin-glass-glsl.mjs';
const BROWSER_MUTANTS = { // [檔, 原文, 換成, 用哪幾種天氣量]
  '小圖漏了散過來的光': [GL, 'O = texture(uHaze, vUv).rgb * (1.0 - t1);', 'O = vec3(0.0);', ['白天下雨']],
  '小圖的霧不管水滴滑過的路': [GL, "].join(NL).replaceAll('uTrailOn', 'uPathOn');", "].join(NL).replaceAll('uTrailOn', 'uPathOn').replace('dry = 1.0 - max(fogGone, path)', 'dry = 1.0');", ['白天下雨']],
  '乾玻璃的反光加太多': [GL, "const LITE_ADD = 'c += A * (1.0 - 0.5 * clamp(c, 0.0, 1.0));'", "const LITE_ADD = 'c += A;'", ['乾黃昏迎光']],
  '浮塵的底色和旁邊不一樣': [GL, "' if (uFogOn > 0.5) c = sqrt(c * c * L.rgb + texture(uO, vUv).rgb); vec3 A = texture(uA, vUv).rgb; ' + LITE_ADD,", "' vec3 A = texture(uA, vUv).rgb; ' + LITE_ADD,", ['雨後迎光', '夜雨有燈', '乾濕交接']],
  '最外圈不折射': [GL, " * 0.014; c = vec3(texture(uScene, vUv + bo * 1.2).r,", " * 0.0; c = vec3(texture(uScene, vUv + bo * 1.2).r,", ['乾中午']],
  '光暈沒有扣掉直射光': [GL, "O = 1.0 - G + O * V * G; M *= V * G; '", "O = 1.0 - G + O * V * G; '", ['雨後迎光']],
  '都有的那支少了反光': ['odin-glass.mjs', "? 'all' : 'wet';", "? 'wet' : 'wet';", ['乾濕交接']],
  '一趟版的小圖一直是舊的': ['odin-glass.mjs', 'if (lag && small && !keep) late.push(', 'if (false) late.push(', ['白天下雨']],
  '疊上去版的乾玻璃多了舊版沒有的光暈': ['odin-glass.mjs', 'small = ovm ? (damp ? held : null) :', 'small = ovm ? held :', ['乾黃昏迎光']],
  'direct 的混色寫成一般的半透明': ['odin-glass.mjs', 'g.blendFunc(g.ONE, g.SRC_ALPHA); };', 'g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA); };', ['白天下雨']],
  '疊合圖漏了霧裡散過來的光': [GL, 'O = H - H * t1; ', 'O = vec3(0.0); ', ['霧', '夜雨有燈']],
  '一趟版沒有慢一格（先畫小圖）': ['odin-glass.mjs', 'p.bokeh, keep || hold) : null', 'p.bokeh, keep) : null', ['白天下雨']],
};
void test('省力玻璃（真 WebGL）：每個變異都讓某一條變紅', { timeout: 900000 }, async () => {
  for (const [name, [file, from, to, cases]] of Object.entries(BROWSER_MUTANTS)) { const bad = browserChecks(await measure({ [file]: swap(file, from, to) }, cases)); console.log(`${name}: ${bad.length ? `red (${bad.length}) ${bad[0].slice(0, 200)}` : 'SURVIVED'}`); assert.notDeepEqual(bad, [], name); }
});
