// G8L-211 海底洞窟（odin-undersea*.mjs；使用者看過 sky3、sky4 樣片）。純規則＋拿 Legacy 真的原文驗著色器錨點＋假 gl 走一次進圖、每格、離圖。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { groundVsFill, modelGlslFill } from './gen-odin-rbl-bundle.mjs';
import * as G from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { worldAnimated, worldGround, worldModels } from '../ops/ro-stack/dashboard/odin-gfx-world-glsl.mjs';
import { BUB, HALO, LIFEF, MOTE, SEE, SILT, underseaShaders } from '../ops/ro-stack/dashboard/odin-undersea-glsl.mjs';
import { KIND, LIFE, WHO, createLife, mixDepth, roofGrid, softShade } from '../ops/ro-stack/dashboard/odin-undersea-life.mjs';
import { SEE_SIZE, UNIT, createDrawer } from '../ops/ro-stack/dashboard/odin-undersea-draw.mjs';
import { readWater, waterUrl } from '../ops/ro-stack/dashboard/odin-water-pack.mjs';
import { LOOK, UNDERSEA, installUndersea, placesOf, shades, stepBack, underseaOn } from '../ops/ro-stack/dashboard/odin-undersea.mjs';
import { GFX } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { KNOBS } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import { createWaters, ownSky } from '../ops/ro-stack/dashboard/odin-water.mjs';
import { rig } from './lib/odin-gfx-test-rig.mjs';

const seeded = (seed = 7) => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
const store = (v = null) => ({ v, getItem() { return this.v; }, setItem(_, x) { this.v = x; } });

test('開關：預設關；?undersea=new 打開並記住；?undersea=old 退回', () => {
  const s = store(); assert.equal(underseaOn('', s), UNDERSEA.on); assert.equal(UNDERSEA.on, false); assert.equal(underseaOn('?undersea=new', s), true); assert.equal(underseaOn('', s), true, 'remembered'); assert.equal(underseaOn('?undersea=old', s), false); assert.equal(underseaOn('', s), false);
});

// ---- 生物 ----
test('排班：二十分鐘裡同時最多兩隻、同一種不連著來、抹香鯨在場時只有小魚群作伴、三層都有鯨魚、路線連續不跳', () => {
  for (const depth of [0, 0.5, 1]) {
    const life = createLife({ depth, random: seeded(11 + depth * 10) }), out = new Float32Array(48), who = new Set(), seen = []; let was = new Map();
    for (let t = 0; t < 1200; t += 0.05) {
      const crowd = life.frame(t, [100, 100], 0, out, { over: 1 }); assert.ok(crowd.length <= 2); const now = new Map(crowd.map(c => [c, [c.x, c.z, c.a]]));
      for (const [c, p] of now) { who.add(c.kind); if (!was.has(c)) { seen.push(c.kind); assert.ok(c.a < 0.01, 'fades in'); } else { const q = was.get(c); assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.3); assert.ok(Math.abs(p[2] - q[2]) < 0.05); } } was = now;
      if (crowd.some(c => c.kind === 'whale')) for (const c of crowd) assert.ok(c.kind === 'whale' || seen.at(-1) === 'whale' || c.K.many, c.kind);
      for (const v of out) assert.ok(Number.isFinite(v));
    }
    assert.ok(who.has('whale'), `depth ${depth}`); for (const k of who) assert.ok(k === 'whale' || WHO[depth * 2].list.includes(k)); assert.ok(seen.length > 25, `${seen.length}`); for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
  }
});
test('高塔：路上有東西比牠高就換路或游高；每一趟、每一刻都在塔頂上面；真的過不去就不派，過幾秒再試', () => {
  const towers = [[108, 100, 9], [90, 112, 14], [100, 88, 7], [120, 120, 20]], roof = (x, z, r) => Math.max(0, ...towers.filter(([a, b]) => Math.hypot(a - x, b - z) < 3 + r).map(q => q[2]));
  let trips = 0, lifted = 0; for (let n = 0; n < 120; n++) { const life = createLife({ depth: 0, random: seeded(n + 1), roof }), kind = ['manta', 'turtle', 'whale', 'school', 'jelly'][n % 5], c = life.send(kind, [100, 100], 0); if (!c) continue; trips++; if (c.lift > 0) lifted++; assert.ok(-c.y <= c.K.h[1] + LIFE.room);
    for (let t = 0; life.crowd.includes(c) && t < 60; t += 0.1) { life.frame(t, null, 0, new Float32Array(48)); const top = roof(c.x, c.z, 0); assert.ok(-c.y > top + 0.3, `${kind} ${-c.y} over ${top}`); } }
  assert.ok(trips > 90, `${trips}`); assert.ok(lifted > 0);
  const wall = createLife({ depth: 0, random: seeded(3), roof: () => 40 }); assert.equal(wall.send('manta', [0, 0], 0), null); for (let t = 0; t < 200; t += 0.1) assert.equal(wall.frame(t, [0, 0], 0, new Float32Array(48)).length, 0);
});
test('屋頂表：模型頂點最高的那一點蓋住它附近；沒有模型的地方＝地面', () => {
  const v = new Float32Array(18); v.set([10, -12, 10], 0); v.set([30, -3, 30], 9); const top = roofGrid({ width: 40, height: 40, vertices: v, ground: () => 1 });
  assert.equal(top(10, 10), 12); assert.equal(top(13, 10, 1), 12); assert.equal(top(30, 30), 3); assert.equal(top(22, 10), 1); assert.equal(top(-50, -50), -Infinity);
});
test('平衡器：第 1 級剩一隻（多的淡掉不是消失）、微粒減半；第 2 級生物、影子、光紋收掉；第 3 級整套退回', () => {
  assert.deepEqual([KNOBS.sealife, KNOBS.seacast, KNOBS.undersea], [[1, 0.5, 0, 0, 0], [1, 1, 0, 0, 0], [1, 1, 1, 0, 0]]);
  const life = createLife({ depth: 0, random: seeded(5) }), out = new Float32Array(48); life.send('manta', [0, 0], 0); life.send('turtle', [0, 0], 0); let t = 0; for (; t < 12; t += 0.05) life.frame(t, null, 0, out, { over: 0.9 }); const [, second] = life.crowd; assert.equal(second.a, 1); assert.ok(out[5] > 0.8);
  let last = 1; for (let i = 0; i < 80; i++) { t += 0.05; life.frame(t, null, 0, out, { over: 0, most: 1 }); if (life.crowd.includes(second)) { assert.ok(last - second.a < 0.06, 'fades'); last = second.a; } } assert.equal(life.crowd.length, 1); assert.equal(out[5], 0, 'no shadow'); for (let i = 0; i < 80; i++) { t += 0.05; life.frame(t, null, 0, out, { over: 0, most: 0 }); } assert.equal(life.crowd.length, 0, '第 2 級一隻都不留');
  const deep = createLife({ depth: 1, random: seeded(5) }); deep.send('squid', [0, 0], 0); for (t = 0; t < 10; t += 0.05) deep.frame(t, null, 0, out, { over: 0 }); assert.ok(out[5] < 0, '會發光的：影子濃度是負的'); assert.equal(KIND.squid.glow > 0, true);
  assert.equal(mixDepth([1, 3, 7], 0.25), 2); assert.deepEqual(mixDepth([[1, 2], [3, 4], [5, 6]], 1), [5, 6]);
});

// ---- 著色器 ----
const vendor = async (file, fill = s => s) => (await import(`data:text/javascript;base64,${Buffer.from(fill(readFileSync(new URL(`../ops/ro-stack/dashboard/vendor/rbl/Renderer/${file}`, import.meta.url), 'utf8'))).toString('base64')}`)).default;
const model = n => [`Effects/Shaders/GLSL/Models.${n}.raw.js`, s => modelGlslFill(`Renderer/Effects/Shaders/GLSL/Models.${n}.raw.js`, s)];
function samplers(source) { // 同 test-g211-odin-gfx-world.mjs：從 main 走得到的函式裡用到幾張貼圖
  const s = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''), size = new Map(), body = new Map(), words = t => new Set(t.split(/[^A-Za-z0-9_]+/)), seen = new Set(), go = ['main']; let text = '';
  for (const m of s.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?[iu]?sampler\w+\s+([^;]+);/g)) for (const n of m[1].split(',')) { const [, name, k] = /(\w+)\s*(?:\[\s*(\d+)\s*\])?/.exec(n.trim()); size.set(name, k ? Number(k) : 1); }
  for (const m of s.matchAll(/\b\w+\s+(\w+)\s*\([^(){};]*\)\s*\{/g)) { let d = 1, i = m.index + m[0].length; for (; d && i < s.length; i++) d += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0; body.set(m[1], (body.get(m[1]) ?? '') + s.slice(m.index + m[0].length, i)); }
  while (go.length) { const f = go.pop(); if (seen.has(f)) continue; seen.add(f); const b = body.get(f) ?? '', w = words(b); text += b; for (const n of body.keys()) if (w.has(n)) go.push(n); }
  const w = words(text); return [...size].reduce((n, [name, k]) => n + (w.has(name) ? k : 0), 0);
}
test('著色器：有光影包、沒有光影包都接得上每一個錨點；手機一支最多 16 張圖；沒水的時候走原廠那一行', async () => {
  const [gVs, gFs, mVs, mFs, aFs, sVs, sFs] = await Promise.all([vendor('Map/Ground.vs.raw.js', groundVsFill), vendor('Map/Ground.fs.raw.js'), vendor(...model('vs')), vendor(...model('fs')), vendor('Map/AnimatedModels.fs.raw.js'), vendor('SpriteBatch.vs.raw.js'), vendor('SpriteBatch.fs.raw.js')]);
  const plain = { ground: G.injectGround(gVs, gFs), models: { vs: G.injectModelsVs(mVs), fs: G.injectModels(mFs) }, anim: { vs: await vendor('Map/AnimatedModels.vs.raw.js'), fs: G.injectAnimated(aFs) } }, packed = { ground: worldGround(plain.ground), models: worldModels(plain.models), anim: worldAnimated({ vs: await vendor('Map/AnimatedModels.vs.raw.js'), fs: plain.anim.fs }) };
  const count = {}; for (const [set, S] of Object.entries({ plain, packed })) for (const kind of ['ground', 'models', 'anim']) {
    const p = S[kind], [v, f] = underseaShaders(kind, p.vs, p.fs), why = `${set} ${kind}`; assert.notEqual(f, p.fs, why); count[why] = samplers(f); assert.ok(count[why] <= 16, `${why}: ${count[why]}`);
    assert.match(f, /vec3 uwIn = fragColor\.rgb; if \(uwA\.x < 1\.0\) \{ fragColor\.rgb = /, `${why}：全在水裡時原廠調色不算`); assert.match(f, /if \(uFogUse && uwA\.x < 1\.0\)/, why); assert.match(f, /if \(uwA\.x > 0\.0\) \{ uwIn = [^}]* \* uwMul \+ (uwAdd|uwVeil\(\));[^}]*fragColor\.rgb = mix\(fragColor\.rgb, uwIn, uwA\.x\); \}\s*\}\s*$/, `${why}：水接在最後面，uwA.x＝0 整段跳過`); assert.equal(/vec3\(\([^()]+(?:\(\))?\)\.r \* 0\.\d+\), uwA\.x\)\)? (?:\*|:)/.test(f) || f.includes('? uwPack(g211World()) *'), set === 'packed', `${why}：光影包的藍色不和水色疊兩次`); assert.equal(f.split('uniform UW {').length, 2, why); assert.ok(!f.includes('undefined'));
    if (kind === 'ground') { assert.match(f, /uPosterize && uwA\.x < 0\.5/); assert.match(f, /float uwl = dot\(lightmap/); assert.match(v, /#define FLOOR/); assert.match(f, /in float uwSand;/); } else assert.ok(!v.includes('#define FLOOR'), why); assert.match(v, /if \(uwA\.x > 0\.0\) uwSoak\([^;]+; else \{ uwMul = vec3\(1\.0\); uwAdd = uwLamp = vec3\(0\.0\);/, `${why}：水和燈在頂點算`); assert.ok(!/(?<!: )g211Lights\((vG211Pos|vWorldPos)\)/.test(f), `${why}：水裡不逐點算燈`); if (kind !== 'ground') assert.match(f, /uwCoral\((uwBase|g211Base)/, why);
    if (kind === 'models') { assert.ok(v.includes('float lag = h * 0.75'), 'water weed'); assert.ok(!f.includes('texture(uG211Noise, xz'), 'cloud shade is a constant'); assert.ok(f.includes('0.294')); assert.ok(!f.includes('texelFetch(uG211Win')); }
  }
  assert.ok(count['packed models'] <= 14, JSON.stringify(count));
  const s = G.injectSpriteBatch(sVs, sFs, true, true), [sv, sf] = underseaShaders('sprite', s.vs, s.fs); assert.equal(sv, s.vs); assert.match(sf, /uwBody\(fragColor\.rgb/); assert.ok(samplers(sf) <= 16);
  assert.deepEqual(underseaShaders(null, 'v', 'void main() {}'), ['v', 'void main() {}']); assert.deepEqual(underseaShaders('ground', 'v', 'unknown'), ['v', 'unknown'], '原廠改版接不上：照原本的');
});

test('頭頂的影子：落得到畫面裡才算；看不到的那隻整段跳過', () => {
  const o = new Float32Array(48), m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], see = (x, y, z, lean = [0, 0]) => { o.set([x, z, 0.2, 0, y, 0.5]); return shades(o, 0, m, [0.5, 1], 10, lean); };
  assert.equal(see(0, 0, -20), true, '正前方'); assert.equal(see(0, 0, 30), false, '背後'); assert.equal(see(60, 0, -20), false, '右邊畫面外'); assert.equal(see(0, -60, -20), true, '身體在畫面上方，影子落進來'); assert.equal(see(60, -60, -20, [1, 0]), true, '斜斜的光把影子帶進來');
});

// ---- 進圖、每格、離圖（假 gl 記帳）----
const block = 4 * 4 * 2, sheet = (name, n = 1) => ({ name, w: 4, h: 4, n, levels: 1, block: 0, ch: 2, repeat: 1, aniso: 1 });
function packOf(data, sheets) { const h = Buffer.from(JSON.stringify({ v: 1, data, sheets })), at = Math.ceil((4 + h.length) / 16) * 16, b = Buffer.alloc(at + sheets.reduce((n, s) => n + block * s.n, 0), 1); b.writeUInt32LE(h.length); h.copy(b, 4); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
const ENTRY = { depth: 1, lamps: [[0, -20, 0, 80, 0.1, 0.2, 0.2]], racks: [[25, -5, 25]], vents: [[10, 0, 10], [-10, 0, 5]] };
const PACKS = () => [packOf({ iz_dun05: ENTRY }, [sheet('slope'), sheet('life')]), packOf(null, [sheet('caustic', 2)])];
function ledger() { // 建了幾個、刪了幾個；綁定查得到
  const live = new Map(), calls = [], programs = [], make = k => () => { const o = { k }; live.set(o, k); return o; }, drop = o => { live.delete(o); }, on = new Set(['BLEND', 'DEPTH_TEST']);
  const base = { canvas: { width: 390, height: 844 }, getExtension: () => null, getParameter: k => (k === 'VIEWPORT' ? [0, 0, 390, 844] : k === 'BLEND_SRC_RGB' ? 'SRC_ALPHA' : k === 'BLEND_DST_RGB' ? 'ONE_MINUS_SRC_ALPHA' : k === 'DEPTH_WRITEMASK' ? true : null), isEnabled: k => on.has(k), getUniformBlockIndex: p => (p.ub ? 0 : 0xffffffff), isProgram: p => live.has(p), getAttribLocation: () => 0, getUniformLocation: () => ({}) };
  for (const k of ['Texture', 'Buffer', 'Framebuffer', 'VertexArray']) { base[`create${k}`] = make(k); base[`delete${k}`] = drop; } base.deleteProgram = drop;
  const gl = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : (...a) => { calls.push([k, ...a]); }), set: (o, k, v) => { o[k] = v; return true; } });
  const WebGL = { createShaderProgram: (g, v, f) => { const p = { k: 'Program', ub: f.includes('uwA') || v.includes('uwA'), uniform: new Proxy({}, { get: (_, n) => (typeof n === 'string' && !n.endsWith('[0]') && (n !== 'uwCau' || p.reads) ? { n, p } : undefined) }) }; p.dome = f.includes('uSkyA'); p.reads = f.includes('uniform sampler2DArray uwCau') || f.includes('uniform highp sampler2DArray uwCau'); programs.push(p); live.set(p, 'Program'); return p; } };
  return { gl, WebGL, live, calls, programs, kinds: () => [...live.values()].sort().join() };
}
const until = async (ok, n = 200) => { for (; n-- && !ok();) await new Promise(r => setTimeout(r, 1)); assert.ok(ok(), 'in time'); };
function game({ packs = PACKS, amount = { sealife: 1, seacast: 1, undersea: 1 }, night = () => 0, ...theirs } = {}) {
  const L = ledger(), log = [], me = { objecttype: 0, position: [50, 50, 0], direction: 0 }, light = { diffuse: [0.5, 0.5, 0.5], ambient: [0.3, 0.3, 0.3], env: new Float32Array([0.6, 0.6, 0.6]) }, fog = { use: false, exist: false, near: 1, far: 2 }, fogs = [], urls = [], TYPE = { HEAL: 1, SP: 2, MISS: 4, CRIT: 8 };
  const o = { Sky: { render: () => log.push('sky') }, Water: { render: () => log.push('water') }, EffectManager: { spam: p => log.push(`spam ${p.effectId}`), remove() {} }, MapEffects: { add() {} }, Damage: { TYPE, render: (...a) => { log.push('damage'); fogs.push(a[3].use); }, add: () => log.push('hit') }, Models: { init: () => log.push('models'), render: () => L.calls.push(['房子']) }, EntityManager: { forEach: f => f(me) }, Altitude: { width: 100, height: 100, getCellHeight: () => 0 }, MapRenderer: { light }, ...theirs };
  const sea = installUndersea({ gl: L.gl, WebGL: L.WebGL, ...o, hero: () => me, amount: k => amount[k], night, random: seeded(3), fetchPack: async (entry, astc) => { urls.push(waterUrl(entry, astc)); const p = packs(); return readWater(p[entry.file === 'undersea' ? 0 : 1]); } });
  let t = 1000; const mv = Float32Array.from([1, 0, 0, 0, 0, 0.7, 0.7, 0, 0, -0.7, 0.7, 0, -50, 20, -60, 1]), pr = Float32Array.from([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0]);
  const frame = () => { t += 16; fog.use = false; sea.step({ modelView: mv, projection: pr, fog, env: {}, state: { sky: true }, level: 1, t }); o.Sky.render(L.gl, mv, pr, fog, t); o.Models.render(L.gl, mv, pr); o.Water.render(L.gl, mv, pr, fog, light, t); o.Damage.render(L.gl, mv, pr, fog, t); };
  return { ...L, ...o, sea, log, light, fog, fogs, urls, frame, amount, me, mv, advance: ms => { t += ms; } };
}
test('進圖 → 每格 → 第 3 級慢慢淡回原廠 → 離圖：東西全部放掉、燈光與霧還原；陸地上什麼都不多做', async () => {
  const g = game(), dry = g.kinds(); assert.equal(dry, 'Buffer', '平常只有那一塊 448 位元組的參數'); g.frame(); assert.deepEqual(g.log.splice(0), ['sky', 'water', 'damage']); assert.equal(g.light.diffuse[0], 0.5); assert.equal(g.sea.wind(0.3), 0.3);
  g.sea.enter('iz_dun05'); assert.equal(g.sea.busy(), true); g.frame(); assert.deepEqual(g.log.splice(0), ['sky', 'water', 'damage'], '素材還沒到：照原廠'); await until(() => !g.sea.busy()); assert.equal(g.sea.diagnostics().error, null); assert.equal(g.urls.length, 2);
  for (const p of g.programs.filter(p => p.reads)) assert.ok(g.calls.some(c => c[0] === 'uniform1i' && c[1].p === p && c[1].n === 'uwCau' && c[2] === UNIT.caustic), '讀光紋的每一支（玻璃那支沒有參數塊）都要指好格子，不然讀到別人的圖');
  g.calls.length = 0; g.advance(100); g.frame(); assert.deepEqual(g.log.splice(0), ['damage'], '天空、水面換成自己的'); assert.equal(g.fogs.at(-1), false, '數字不進水'); assert.equal(ownSky, true); assert.equal(g.fog.exist, true); assert.notEqual(g.light.diffuse[0], 0.5); assert.equal(g.sea.wind(0.3), LOOK.wind); assert.equal(g.sea.flat, true);
  const sky = () => { const at = g.calls.findIndex(c => c[0] === '房子'), dome = g.calls.findIndex(c => c[0] === 'useProgram' && c[1] === g.programs.find(p => p.dome)); assert.ok(dome >= 0 && dome < at); assert.deepEqual(g.calls.slice(0, dome).findLast(c => c[0] === 'viewport'), ['viewport', 0, 0, 244, 528], '天空只算縮小的那張（一半大、四周多 1/4）'); assert.ok(g.calls.slice(dome, at).filter(c => c[0] === 'drawArrays').length >= 2, '房子之前就把天空貼好：房子邊緣半透明，底下沒有顏色會露黑線'); assert.deepEqual(g.calls.slice(0, at).findLast(c => c[0] === 'viewport').slice(1), [0, 0, 390, 844], '畫面大小還回去'); }; sky();
  const drawn = () => { g.calls.length = 0; g.frame(); return g.calls.some(c => c[0] === 'useProgram' && c[1] === g.programs.find(p => p.dome)); }, turn = a => { const c = Math.cos(a), s = Math.sin(a); g.mv.set([c, 0, -s, 0, 0.7 * s, 0.7, 0.7 * c, 0, 0.7 * s, -0.7, 0.7 * c], 0); }; // 天空一秒算 10 次；中間只挪著貼
  assert.equal(drawn(), false, '還沒到下一次：不重算'); turn(0.02); assert.equal(drawn(), false, '轉一點點：四周多畫的那圈夠用'); assert.ok(g.calls.some(c => c[0] === 'uniformMatrix3fv' && Math.abs(c[3][6] - 0.5) > 1e-4), '照鏡頭對位'); turn(0.6); assert.equal(drawn(), true, '轉出那一圈：當格重算'); turn(0); g.frame(); g.log.length = 0;
  const ub = g.calls.find(c => c[0] === 'bufferSubData' && c[1] === 'UNIFORM_BUFFER')[3]; assert.equal(ub.length * 4, UNDERSEA.bytes); assert.equal(ub[0], 1); assert.equal(ub[61], [1, 5, 9].some(i => ub[64 + i * 4 + 1]) ? 1 : 0, '頭頂沒有生物：影子整段不算'); assert.ok(ub.every(Number.isFinite)); assert.equal(g.calls.some(c => /^(getParameter|isEnabled|getUniformBlockIndex|readPixels|copyTex|compile)/.test(c[0])), false);
  g.EffectManager.spam({ effectId: 109 }); g.EffectManager.spam({ effectId: 44 }); assert.deepEqual(g.log.splice(0), ['spam 44']); g.Damage.add(10, g.me, 0, null, 8); g.frame(); assert.equal(g.sea.diagnostics().pops >= 1, true, '打中冒泡');
  const o = { mapLights: ['town'], night: 0, t: 100, fires: GFX.torch }, lit = g.sea.lamps(o); assert.equal(lit.mapLights.length, 2); assert.equal(lit.night, 1); assert.deepEqual(lit.mapLights.map(l => g.sea.keeps(l)), [true, false], '火把架沒有烘進光影包：照樣即時算');
  g.amount.undersea = 0; let last = g.light.diffuse[0]; for (let i = 0; i < 40; i++) { g.frame(); const d = g.light.diffuse[0], u = g.calls.findLast(c => c[0] === 'bufferSubData' && c[1] === 'UNIFORM_BUFFER')[3][0]; assert.ok(Math.abs(d - last) < 0.02 && d >= last && u > 0 && u <= 1, `淡出第 ${i} 格`); last = d; } assert.equal(ownSky, false, '淡的時候原廠天空墊在底下'); g.log.length = 0; g.frame(); assert.deepEqual(g.log.splice(0), ['sky', 'water', 'damage']); assert.equal(g.fog.exist, true); const mid = g.sea.lamps(o); assert.ok(mid.night > 0 && mid.night < 1 && mid.fires.gain > LOOK.hand.gain && mid.fires.gain < GFX.torch.gain);
  for (let i = 0; i < 160; i++) g.frame(); g.log.length = 0; g.frame(); assert.deepEqual(g.log.splice(0), ['sky', 'water', 'damage']); assert.equal(g.light.diffuse[0], 0.5); assert.equal(g.light.env[0], Math.fround(0.6)); assert.equal(g.fog.exist, false); assert.equal(ownSky, false); assert.equal(g.sea.lamps(o), o);
  g.amount.undersea = 1; g.frame(); g.calls.length = 0; g.advance(84); g.frame(); sky(); assert.ok(g.sea.diagnostics().part < 0.05, '回來也用淡的'); for (let i = 0; i < 170; i++) g.frame(); assert.equal(g.sea.diagnostics().part, 1); g.sea.leave(); assert.equal(g.kinds(), dry, '離開地圖 0 件'); assert.deepEqual([...g.light.diffuse, g.fog.near], [0.5, 0.5, 0.5, 1]); assert.equal(ownSky, false); assert.equal(g.sea.diagnostics().bound, 0);
});
// ---- 原廠的氣泡（地圖特效 109）只能有一份：跑真的 EffectManager、Map/Effects 和特效表那一列；只有畫圖的 StrEffect 和其他相依是空殼 ----
const RBL = new URL('../ops/ro-stack/dashboard/vendor/rbl/', import.meta.url).href; let turn = 0;
async function vendorEffects(me) {
  const tag = `?bubbles=${++turn}`, rows = /\n\t109: \[[\s\S]*?\n\t\],/.exec(readFileSync(new URL('DB/Effects/EffectTable.js', RBL), 'utf8'))[0], real = ['Renderer/EffectManager.js', 'Renderer/Map/Effects.js', 'Utils/gl-matrix.js', 'Vendors/gl-matrix.js'];
  const stub = { 'DB/Effects/EffectTable.js': `export default { ${rows} 44: [{ type: 'STR', file: 'smoke' }] };`, 'Renderer/Renderer.js': 'export default { tick: 1000 };', 'Engine/SessionStorage.js': 'export default {};',
    'Renderer/Effects/StrEffect.js': 'export default class StrEffect { static ready = true; static beforeRender() {} static afterRender() {} constructor(file, pos, tick) { this.file = file; this.born = tick; this.ready = true; } render(gl, tick) { if (tick > this.born + 500) this.needCleanUp = true; else gl.drawn.push(this.file); } free() {} }' };
  const leaf = 'export default { effect: true, get: () => null, add() {}, setTimeout() {} }; export const motionEffectForPacket = 0, SkillUnitEnd = 0, SkillUnitFallback = 0, screenAngle = 0, screenSector = 0, screenSide = 0, SPIN_SLOT = 0;';
  const hook = registerHooks({
    resolve(spec, ctx, next) { if (!ctx.parentURL?.endsWith(tag)) return next(spec, ctx); return { url: new URL(spec, ctx.parentURL).href.split('?')[0] + tag, shortCircuit: true }; },
    load(url, ctx, next) { if (!url.startsWith(RBL) || !url.endsWith(tag)) return next(url, ctx); const path = url.slice(RBL.length, -tag.length); return { format: 'module', source: real.includes(path) ? readFileSync(new URL(path, RBL), 'utf8') : stub[path] ?? leaf, shortCircuit: true }; } });
  try { const [E, M, R, S] = await Promise.all(['Renderer/EffectManager.js', 'Renderer/Map/Effects.js', 'Renderer/Renderer.js', 'Engine/SessionStorage.js'].map(p => import(RBL + p + tag))); S.default.Entity = me; return { EffectManager: E.default, MapEffects: M.default, Renderer: R.default }; } finally { hook.deregister(); }
}
test('原廠的氣泡和自己的不同時在：先冒出來的那批在換成自己的那一格收掉；退回原廠、離開再進來，原廠的照常出現而且一口只有一份', async () => {
  const me = { objecttype: 0, position: [50, 50, 0], direction: 0 }, { EffectManager, MapEffects, Renderer } = await vendorEffects(me);
  const g = game({ EffectManager, MapEffects, EntityManager: { forEach: f => f(me) } }), mouths = () => [{ id: 109, name: 'near', pos: [52, 50, 0] }, { id: 109, name: 'far', pos: [90, 90, 0] }, { id: 44, name: 'smoke', pos: [48, 50, 0] }], enter = () => { const list = mouths(); g.sea.enter('iz_dun05'); list.forEach(MapEffects.add); return list[0]; };
  const run = (n = 1) => { const seen = []; // 照原廠一格的順序：每格的水 → 地圖特效 → 畫特效；回看到的 [氣泡, 別的特效] 有哪幾種
    for (; n--;) { g.frame(); Renderer.tick += 16; MapEffects.spam(me.position, Renderer.tick); const gl = { drawn: [] }; EffectManager.render(gl, null, null, null, Renderer.tick, false); seen.push([gl.drawn.filter(f => f.includes('bubble')).length, gl.drawn.filter(f => f.includes('smoke')).length].join()); } return [...new Set(seen)]; };
  const first = enter(); assert.equal(g.sea.busy(), true); assert.deepEqual(run(120), ['1,1'], '素材還沒到：照原廠，播完一輪自己重播');
  await until(() => !g.sea.busy()); assert.deepEqual(run(300), ['0,1'], '換成自己的：先冒出來的也收掉，別的特效不動');
  me.position = [88, 88, 0]; assert.deepEqual(run(60), ['0,0'], '走到另一口旁邊也不冒'); me.position = [50, 50, 0]; run();
  g.amount.undersea = 0; assert.deepEqual(run(400), ['1,1'], '平衡器退回原廠：一開始淡就照常冒，一口一份'); g.amount.undersea = 1; const back = run(400); assert.deepEqual(back, ['1,1', '0,1'], '再回來：淡完那一格收掉');
  g.sea.lost(); assert.deepEqual(run(40), ['1,1'], '顯示環境換新、素材重抓：先照原廠'); await until(() => !g.sea.busy()); assert.deepEqual(run(40), ['0,1']);
  MapEffects.free(); g.sea.leave(); EffectManager.free({}); assert.deepEqual(run(3), ['0,0'], '離圖：不會生到別張圖'); first.isVisible = '上一趟'; enter(); assert.deepEqual(run(120), ['1,1'], '再進來：和第一次一樣'); await until(() => !g.sea.busy()); assert.deepEqual(run(60), ['0,1']);
  g.amount.undersea = 0; assert.deepEqual(run(400), ['1,1']); assert.equal(first.isVisible, '上一趟', '上一趟的氣泡口已經放掉，不留著越積越多');
});
// ---- 看得清楚（12/29 正式機：主角只剩舊版 26% 的亮度，融進背景）----
// 遊戲是 15 度長鏡頭，離角色 45～60 格；水色是在 9 格定案的。照真距離算，角色、地面、附近的燈全被水吃掉
const long = (g, back) => { const s = Math.SQRT1_2, E = [g.me.position[0] + 0.5, -s * back, g.me.position[1] + 0.5 - s * back]; g.mv.set([1, 0, 0, 0, 0, -s, -s, 0, 0, s, -s, 0, -E[0], s * (E[1] - E[2]), s * (E[1] + E[2]), 1]); }; // 從斜上方 45 度看著他，離 back 格
const sent = g => g.calls.findLast(c => c[0] === 'bufferSubData' && c[1] === 'UNIFORM_BUFFER')[3].slice(), dive = async (g, map = 'iz_dun05') => { g.sea.enter(map); await until(() => !g.sea.busy()); g.frame(); };
test('長鏡頭：多退的那一段不算水，附近的燈與氣泡口照樣找得到；貼近看照真距離', async () => {
  const g = game(); long(g, 55); await dive(g); assert.ok(Math.abs(sent(g)[3] - (55 - LOOK.near)) < 1, `離 55 格只算 ${LOOK.near} 格水`);
  const d = g.sea.diagnostics(); assert.deepEqual([d.near, d.vents], [2, 2], '燈、氣泡口照角色附近找，不是照鏡頭附近'); long(g, 5); g.frame(); assert.equal(sent(g)[3], 0); g.me.position = null; g.frame(); assert.equal(sent(g)[3], 0, '還沒有角色');
});
test('長鏡頭：地面補光，晚上少暗一半；貼近看照樣片', async () => {
  const lit = async (night, back) => { const g = game({ night: () => night }); long(g, back); await dive(g); return g.light.diffuse[0]; }, dim = mixDepth(LOOK.nightDim, ENTRY.depth), near = await lit(0, 5), same = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ${b}`);
  same(near, LOOK.diffuse[0] * mixDepth(LOOK.day, ENTRY.depth)); same(await lit(1, 5) / near, dim); same(await lit(0, 55) / near, 1 + LOOK.far); same(await lit(1, 55) / near, (1 + LOOK.far) * (1 + dim) / 2);
});
test('空拍機飛開、角色出了畫面：照真距離，路上不跳', () => {
  const pr = [2, 0, 0, 0, 0, 1], at = (x, y, z) => { const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x - 0.5, y + 1, -z - 0.5, 1]; return stepBack(m, pr, [0, 0, 0], 9); }; // 角色在鏡頭前 z 格、偏右 x 格、偏上 y 格
  assert.equal(at(0, 0, 60), 51); assert.equal(at(0, 0, 9), 0); assert.equal(at(0, 0, -20), 0, '在背後'); assert.equal(at(40, 0, 60), 0, '出了畫面'); assert.equal(at(18, 0, 60), 51, '偏一邊還在畫面裡');
  let last = at(0, 0, 60); for (let x = 0; x <= 40; x += 0.25) { const v = at(x, 0, 60); assert.ok(v <= last + 1e-9 && last - v < 2, `${x}`); last = v; } assert.equal(stepBack([], pr, null, 9), 0);
});
test('長鏡頭：大魚游到鏡頭和角色中間就整隻淡掉（影子照樣掃過）；旁邊的、角色後面的照畫；貼近看不變', async () => {
  const g = game(), seen = (kind, x, y, z) => { const c = g.sea.life().crowd[0]; Object.assign(c, { kind, K: { ...KIND[kind], v: 0, vs: null }, x, y, z, w: 0, from: c.age - 100, end: c.age + 100 }); g.calls.length = 0; g.frame(); assert.equal(c.a, 1, '影子用的濃淡不變'); return +(g.calls.find(k => k[0] === 'uniform4f' && k[1].n === 'uM')?.[2] ?? 0).toFixed(2); };
  long(g, 55); await dive(g); g.sea.life().send('turtle', [50.5, 50.5], 0); assert.equal(g.sea.life().crowd.length, 1);
  assert.equal(seen('whale', 50.5, -22, 29.5), 0, '正好擋住'); assert.equal(seen('turtle', 62, -8, 50.5), 1, '旁邊'); assert.equal(seen('turtle', 50.5, -1, 60), 1, '後面'); const half = seen('turtle', 52.7, -6, 45.5); assert.ok(half > 0 && half < 1, `慢慢淡 ${half}`); assert.equal(seen('whale', 75, -29, 50.5), 0, '比潛水的人還靠鏡頭');
  long(g, 9); assert.equal(seen('manta', 50.5, -10, 50.5), 1, '貼近看：游在頭頂上方的照畫');
});
test('長鏡頭：每一支算水的程式都扣掉多退的那一段', async () => {
  for (const [k, v] of Object.entries({ MOTE, BUB, HALO, SILT })) { assert.match(v, /uwGap\(d\)/, k); assert.doesNotMatch(v, /exp\(-uwK\.rgb \* d\b/, `${k}：不能照真距離`); } assert.match(LIFEF, /float d = uwGap\(gl_FragCoord\.z \/ gl_FragCoord\.w\)/);
  const [gVs, gFs, mVs, mFs, sVs, sFs] = await Promise.all([vendor('Map/Ground.vs.raw.js', groundVsFill), vendor('Map/Ground.fs.raw.js'), vendor(...model('vs')), vendor(...model('fs')), vendor('SpriteBatch.vs.raw.js'), vendor('SpriteBatch.fs.raw.js')]), g = G.injectGround(gVs, gFs), [f, b] = [underseaShaders('ground', g.vs, g.fs), underseaShaders('models', G.injectModelsVs(mVs), G.injectModels(mFs))];
  for (const [k, [v, x]] of Object.entries({ 地面: f, 房子: b })) { assert.match(v, /float d = uwWet\(0\.5 \* \(gl_Position\.z \+ gl_Position\.w\)\);/, k); assert.equal(x.includes('uwQ.z'), k === '地面', k); if (k === '地面') assert.match(x, /gl_FragCoord\.w - uwA\.w - 6\.0\) \* uwQ\.z/, '遠處變糊也要扣，不然貼圖整片糊到最糊'); }
  assert.ok(b[0].includes(`if (abs(vG211Cls.x - 1.0) > 0.5) uwMul *= 1.0 - ${(1 - 1 / (1 + LOOK.far)).toFixed(3)} * uwA.x * min(uwA.w * 0.1111, 1.0);`), '長鏡頭補的光只給地面，石頭剛好除回去（珊瑚不減）'); assert.doesNotMatch(f[0], /uwMul \*=/);
  const s = G.injectSpriteBatch(sVs, sFs, true, true); assert.match(underseaShaders('sprite', s.vs, s.fs)[1], /uwWet\(gl_FragCoord\.z \/ gl_FragCoord\.w\), 0\.0\), uwA\.x\)/, '人物'); assert.match(underseaShaders(null, 'v', sFs.replaceAll('uIndexAtlas', 'x').replaceAll('uUsePal', 'x').replaceAll('vSource', 'x'))[1], /uwFade\(fragColor\.rgb, uwWet\(/, '特效');
});
test('長鏡頭：比角色高的牆頂至少隔 6 格水，不會一塊特別亮；角色那裡與更遠照算；貼近看不變', () => {
  assert.ok(BUB.includes('float x = uwGap(d), y = min(x, 9.0); return max(x, min(uwA.w * 0.1111, 1.0) * (6.0 + y * y * 0.037));') && LOOK.near === 9, '下面照同一條算式算'); const wet = (d, gap) => { const x = Math.max(d - gap, 0), y = Math.min(x, 9); return Math.max(x, Math.min(gap * 0.1111, 1) * (6 + y * y * 0.037)); };
  for (const d of [0, 1, 4, 9, 30]) assert.equal(wet(d, 0), d); for (const x of [9, 12, 40]) assert.ok(Math.abs(wet(46 + x, 46) - x) < 0.02, `${x}`); assert.equal(wet(20, 46), 6);
  const lit = d => { const E = Math.exp(-LOOK.absorb[1] * d); return (1 + LOOK.sub[1] * E / (1 + d * d / LOOK.subR ** 2)) * E; }; assert.ok(lit(0) / lit(9) > 1.9 && lit(wet(20, 46)) / lit(wet(55, 46)) < 1.3, '牆頂與地面的亮度差'); let last = 0; for (let d = 0; d < 80; d += 0.25) { const w = wet(d, 46); assert.ok(w >= last - 1e-9 && w - last < 0.3 + 6 * (d === 0)); last = w; }
});
test('人物看得清楚：三層樓都不低於原廠被火把照滿時的 85%、比身後的水亮三倍以上；白天晚上一樣亮，只有四周跟著暗', async () => {
  const [sVs, sFs] = await Promise.all([vendor('SpriteBatch.vs.raw.js'), vendor('SpriteBatch.fs.raw.js')]), s = G.injectSpriteBatch(sVs, sFs, true, true), body = underseaShaders('sprite', s.vs, s.fs)[1];
  // 下面照著色器同一條算式算；這三句改了，算式要跟著改
  assert.ok(body.includes('c = mix(vec3(l), c, 0.80) * uwS.rgb * (1.0 + uwS.a * s); return c / (1.0 + 0.70 * max(0.0, max(c.r, max(c.g, c.b)) - 0.72)) + vec3(0.010, 0.040, 0.052) * smoothstep(0.6, 3.0, d);')); assert.ok(body.includes('mix(vec3(1.0), uwOver(uwHere(gl_FragCoord.z / gl_FragCoord.w)), 0.2)'), '鯨魚的影子落在人身上只暗一點點'); assert.ok(SEE.includes('exp(-x * uwK * (who ? 0.5 : 1.0))'));
  const lum = c => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, torch = 1.35, d = LOOK.near / 2, glow = [0.10, 0.30, 0.36]; // torch：原廠那邊火把最多把角色照到 1.35 倍（odin-gfx-actor.mjs shade）
  for (const depth of [0, 0.5, 1]) { const k = mixDepth(LOOK.sprite, depth), far = LOOK.horizon.map(v => v * mixDepth(LOOK.lift, depth)), ratio = c => { const p = c.map(v => v / 255 / torch * LOOK.actor), l = p[0] * 0.3 + p[1] * 0.5 + p[2] * 0.2, q = p.map((v, i) => (l + (v - l) * 0.8) * k[i]), over = 1 + 0.7 * Math.max(0, Math.max(...q) - 0.72);
      const out = q.map((v, i) => { const E = Math.exp(-LOOK.absorb[i] * d); return (v / over + [0.010, 0.040, 0.052][i]) * (1 + LOOK.sub[i] * glow[i] * E / (1 + d * d / LOOK.subR ** 2)) * E + far[i] * (1 - Math.exp(-LOOK.scatter * d)); }); assert.ok(lum(out) > 3 * lum(far), `深 ${depth}：${c} 融進水裡`); return lum(out) / lum(c.map(v => v / 255)); };
    const all = { 頭髮: [230, 166, 110], 身體: [175, 118, 98], 皮膚: [235, 190, 160], 白衣: [235, 235, 235] }, got = Object.entries(all).map(([n, c]) => [n, +ratio(c).toFixed(2)]); assert.ok(got.every(([, r]) => r >= 0.8) && got.reduce((n, [, r]) => n + r, 0) / got.length >= 0.85, `深 ${depth}：${got.join('｜')}`); }
  const [day, dark] = [game(), game({ night: () => 1 })]; await dive(day); await dive(dark); const [a, b] = [sent(day), sent(dark)]; assert.deepEqual(a.slice(28, 32), b.slice(28, 32), '夜色不乘在人物上'); const deep = ENTRY.depth; assert.ok(Math.abs(b[9] / a[9] - mixDepth(LOOK.nightDim, deep)) < 1e-3, '四周的水只暗一次');
});
test('人物亮度的接線：在水裡用水裡的數字，陸地上照原廠；淡進淡出時跟著淡', async () => {
  const g = game(); assert.equal(g.sea.feel(0.3), 0.3, '沒有水'); await dive(g); assert.equal(g.sea.feel(0.3), LOOK.actor, '腳下再暗也一樣'); g.amount.undersea = 0; for (let i = 0; i < 60; i++) g.frame(); const f = g.sea.feel(0.3); assert.ok(f > 0.3 && f < LOOK.actor, `${f}`); g.sea.leave(); assert.equal(g.sea.feel(0.3), 0.3);
  const shade = water => { const hero = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 }, r = rig({ io: { hero: () => hero, water } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); r.gfx.forceWeather('clear'); r.frame(); r.frame(); return r.Ground.getShadowFactor(10, 20); }, wet = { shaders: (_, v, x) => [v, x], enter() {}, leave() {}, ahead() {}, lost() {}, compiled() {} };
  const dry = shade(null); assert.ok(dry < 0.9, `${dry}`); assert.equal(shade({ ...wet, now: { kind: 'sea' } }), dry, '海面不管人物'); assert.ok(Math.abs(shade({ ...wet, now: { kind: 'undersea', feel: () => LOOK.actor } }) - LOOK.actor) < 1 / 64);
});
test('玻璃層中間挖空的八角形：裡面本來就什麼都不加（差不到 1/255），八片剛好蓋滿四周', () => {
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, R = 0.6494, [, gone, edge] = [0, LOOK.glass[1], LOOK.edge[2]];
  for (let i = 0; i < 360; i++) { const a = i * Math.PI / 180, x = R * Math.cos(a), y = R * Math.sin(a), m = smooth(0.78, 1.42, Math.hypot(x, y * 0.94) + 0.10) * edge, rr = Math.hypot(x * 0.86 - 0.22, y * 0.80 + 0.30); assert.equal(m, 0); assert.ok(edge * 0.052 * Math.exp(-(((rr - 1.12) / 0.035) ** 2)) * 255 < 0.5); assert.ok(gone * smooth(0.55, 1.35, R * Math.cos(Math.PI / 8)) * 255 < 1); }
  assert.ok(2 * Math.cos(Math.PI / 8) > Math.SQRT2, '外圈蓋得到四個角');
});
test('素材沒有或壞掉：照原廠，不卡在載入；載到一半離開：收乾淨；換了新的 WebGL 環境：參數先補回來再重載', async () => {
  const bad = game({ packs: () => [new ArrayBuffer(8), new ArrayBuffer(8)] }); bad.sea.enter('iz_dun03'); await until(() => !bad.sea.busy()); assert.ok(bad.sea.diagnostics().error); bad.frame(); assert.deepEqual(bad.log, ['sky', 'water', 'damage']); assert.equal(bad.kinds(), 'Buffer');
  const quick = game(); quick.sea.ahead('iz_dun05'); quick.sea.enter('iz_dun05'); assert.equal(quick.urls.length, 2, '先抓的那一份直接用'); await new Promise(r => setTimeout(r, 2)); quick.sea.leave(); await new Promise(r => setTimeout(r, 60)); assert.equal(quick.kinds(), 'Buffer'); assert.equal(quick.sea.busy(), false);
  const g = game(); g.sea.enter('iz_dun05'); await until(() => !g.sea.busy()); g.frame(); g.calls.length = 0; g.live.clear(); g.sea.lost(); assert.ok(g.calls.some(c => c[0] === 'bindBufferBase'), '人物的著色器少了它整個畫不出來'); assert.equal(g.sea.busy(), true); await until(() => !g.sea.busy()); g.log.length = 0; g.frame(); assert.deepEqual(g.log, ['damage']);
});
test('地面光紋：4 樓看得出網狀，5、6 樓和原來一樣；糊幾級、多亮、多密都照樓層', () => {
  assert.deepEqual([0, 0.5, 1].map(d => ['caustic', 'causticScale', 'causticBlur'].map(k => mixDepth(LOOK[k], d))), [[0.35, 0.13, 0], [0.10, 0.075, 3], [0.10, 0.075, 3]]);
  const f = readFileSync(new URL('../ops/ro-stack/dashboard/odin-undersea-glsl.mjs', import.meta.url), 'utf8'), js = readFileSync(new URL('../ops/ro-stack/dashboard/odin-undersea.mjs', import.meta.url), 'utf8');
  assert.match(f, /uwI\.w, uwI\.x\), uwI\.y\)\.ra/); assert.match(js, /put\(32, slice % 32, at\(S\.causticBlur\), c - slice, at\(S\.causticScale\)\)/); assert.match(js, /at\(S\.caustic\) \* amount\('seacast'\)/);
});

// ---- 地面的影子邊（中控 12/29：原廠地圖檔自帶的影子邊是一條直線，玩家看起來像畫錯）----
const tiles = (width, height, f, ring = 0) => { const s = new Uint8Array(width * height * 64); for (let y = 0; y < height * 8; y++) for (let x = 0; x < width * 8; x++) s[x + y * width * 8] = x % 8 % 7 && y % 8 % 7 ? f(x >> 3, y >> 3) : ring; return { width, height, shadowMap: s }; }; // 一塊地磚 8×8 點，最外圈是隔壁的
test('影子邊：直直的一條柔成漸層，整片亮、整片暗的地方一點不變；每塊地磚最外圈不算；沒有地磚的洞口不多一圈光；沒有影子資料就當全亮', () => {
  const edge = [105, 105, 105, 105, 105, 105, 105, 124, 180, 236, 255, 255, 255, 255, 255, 255]; // 原廠一步從 105 跳到 255；柔過以後一塊地磚（2 格）最多走三成八
  const across = softShade(tiles(16, 12, x => (x < 8 ? 105 : 255))), along = softShade(tiles(12, 16, (_, y) => (y < 8 ? 105 : 255), 77)); assert.deepEqual([across.w, across.h, along.w, along.h], [16, 12, 12, 16]);
  for (let y = 0; y < 12; y++) assert.deepEqual([...across.data.subarray(y * 16, y * 16 + 16)], edge, `直的邊，第 ${y} 排`); for (let x = 0; x < 12; x++) assert.deepEqual(edge.map((_, y) => along.data[x + y * 12]), edge, `橫的邊，第 ${x} 行`);
  const hole = tiles(12, 8, (x, y) => (x > 4 && x < 8 && y > 2 && y < 6 ? 255 : 120)), tileColor = new Uint8Array(12 * 8 * 4).fill(255); for (let y = 3; y < 6; y++) for (let x = 5; x < 8; x++) tileColor.fill(0, (x + y * 12) * 4, (x + y * 12) * 4 + 4); // 原廠把沒有地磚的格子填成全亮
  const round = softShade({ ...hole, tileColor }).data; for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) if (!(x > 6 && x < 8 && y > 4 && y < 6)) assert.equal(round[x + y * 12], 120, `洞口 ${x},${y}`); assert.ok(Math.max(...softShade(hole).data) > 200, '真的是亮地磚就照樣柔');
  assert.deepEqual(softShade({}), { w: 1, h: 1, data: Uint8Array.of(255) });
});
test('影子邊：在頂點讀，片段一張圖都不多讀；側牆、沒在水裡、有光影包的時候照原本的', async () => {
  const [gVs, gFs] = await Promise.all([vendor('Map/Ground.vs.raw.js', groundVsFill), vendor('Map/Ground.fs.raw.js')]), plain = G.injectGround(gVs, gFs);
  for (const [why, p] of [['沒有光影包', plain], ['有光影包', worldGround(plain)]]) {
    const [v, f] = underseaShaders('ground', p.vs, p.fs), set = v.indexOf('uwShade = uwA.x > 0.0 && vTileColorCoord != vec2(0.0) ? textureLod(uwSoft, vTileColorCoord, 0.0).r : -1.0;'), use = /if \(uwShade >= 0\.0( && uG211World < 0\.5)?\) lightmap\.a = mix\(lightmap\.a, uwShade, uwA\.x\);/.exec(f);
    assert.ok(set > v.indexOf('vTileColorCoord = aTileColorCoord') && set > 0, `${why}：座標算好之後才讀`); assert.ok(use && use.index > f.indexOf('vec4 lightmap = ') && use.index < f.indexOf('g211Shade(lightmap.a)'), `${why}：乘上去之前換掉`); assert.equal(Boolean(use[1]), why === '有光影包'); assert.ok(!f.includes('uwSoft'), why);
  }
});
test('影子邊：進圖上傳一次，之後每格一個呼叫都不多；離圖放掉；換了新的 WebGL 環境會補回來', async () => {
  const ground = tiles(10, 6, x => (x < 5 ? 105 : 255)), g = game(), want = [...softShade(ground).data], ups = () => g.calls.map((c, i) => [c, i]).filter(([c]) => c[0] === 'texImage2D' && c[3] === 'R8');
  g.sea.enter('iz_dun05', ground); await until(() => !g.sea.busy()); const [[up, i], ...more] = ups(); assert.equal(more.length, 0); assert.deepEqual([up[4], up[5], [...up[9]]], [10, 6, want]);
  assert.deepEqual([g.calls[i - 1], g.calls[i + 1]], [['pixelStorei', 'UNPACK_ALIGNMENT', 1], ['pixelStorei', 'UNPACK_ALIGNMENT', 4]], '寬不是 4 的倍數，一排一排要緊接著'); assert.equal(g.calls.slice(0, i).findLast(c => c[0] === 'activeTexture')[1], `TEXTURE0${UNIT.soft}`);
  const p = g.WebGL.createShaderProgram(g.gl, 'uwA', ''); g.sea.compiled(p, 'ground'); assert.ok(g.calls.some(c => c[0] === 'uniform1i' && c[1].p === p && c[1].n === 'uwSoft' && c[2] === UNIT.soft), '地面的程式知道去哪一格讀');
  g.frame(); g.calls.length = 0; g.frame(); assert.ok(g.calls.length > 0 && !g.calls.some(c => c[1] === `TEXTURE0${UNIT.soft}` || c[3] === 'R8'));
  g.live.clear(); g.sea.lost(); await until(() => !g.sea.busy()); assert.deepEqual(ups().map(([c]) => [...c[9]]), [want], '新的環境：再傳一次'); assert.ok(g.kinds().includes('Texture')); g.sea.leave(); assert.ok(!g.kinds().includes('Texture'), '離圖：貼圖全部放掉');
  const got = [], water = createWaters([{ covers: () => true, enter: (...a) => got.push(a), leave() {} }]), r = rig({ io: { water } }), data = tiles(2, 2, () => 255); r.Ground.init(r.gl, data); assert.equal(got.length, 1); assert.equal(got[0][1], data, '原廠地面檔原封不動傳到');
  assert.ok(![UNIT.caustic, UNIT.see].includes(UNIT.soft));
});

test('有光影包的圖：珊瑚、水草照樣算會擺的（光影包自己的清單沒有那兩張）', () => {
  const src = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx.mjs', import.meta.url), 'utf8'), line = /const own = water\?\.now\?\.scene; if \(own[^;]+;/.exec(src)?.[0]; assert.ok(line);
  const merge = new Function('scene', 'water', `${line} return scene;`), mine = UNDERSEA.scene;
  const pack = { sway: ['a.bmp'], building: ['b.bmp'] }; assert.deepEqual(merge(pack, { now: { scene: mine } }), { sway: ['a.bmp', ...mine.sway], building: ['b.bmp'] }); assert.equal(merge(pack, null), pack, '陸地上不動'); assert.equal(merge(mine, { now: { scene: mine } }), mine);
});

test('素材包與位置：短了就不收；RSW 座標換成世界座標；貼圖格不撞', () => {
  const [a] = PACKS(), p = readWater(a); assert.deepEqual(Object.keys(p.sheets), ['slope', 'life']); assert.deepEqual(p.data.iz_dun05, ENTRY); assert.throws(() => readWater(a.slice(0, a.byteLength - 1)), /bytes/); assert.match(waterUrl(UNDERSEA.pack, true), /gfx-bake\/undersea\.bin\?v=[0-9a-f]{12}$/); assert.match(waterUrl(UNDERSEA.pack, false), /undersea-pc\.bin\?v=[0-9a-f]{12}$/);
  const { all, vents } = placesOf(ENTRY, 100, 100); assert.deepEqual(all[0].p, [55, -2.9, 55]); assert.equal(all[0].rack, true); assert.deepEqual(all[1].p, [50, -4, 50]); assert.equal(vents.length, 2); assert.notEqual(UNIT.see, UNIT.caustic); assert.deepEqual([...SEE_SIZE], [180, 132]); assert.equal(typeof createDrawer, 'function');
});
