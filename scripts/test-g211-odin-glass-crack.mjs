// G8L-211 擋風玻璃裂痕（odin-glass-crack.mjs；使用者 12/29：大招很強，擋風玻璃的邊緣也要碎裂、無限貼近真實）。規則（出處＝中控 12/29 第三輪工作單）：
// 1 沒在裂：和沒裝這一層一模一樣（顯示卡收到的每一個呼叫都相同），不編程式、不下載。
// 2 只有 start／shock／heal／stop 四個入口；裂開只花兩三步、之後一路維持到最後（使用者 12/29：「碎的時間維持到最後，在最後一刻再恢復就好」）；heal() 叫一次，0.47 秒從末端縮回撞擊點、帶星雲光，補完自己收掉、東西全還；stop() 馬上收。
// 3 玻璃的每一種畫法（舊、over、wet、dry、damp、direct）× 乾、雨：裂的時候每格剛好多一筆、收完回到原樣。
// 4 換了新的 WebGL 環境：重編、重抓，接著原來的時間演。5 圖抓不到、大小不對、著色器編不過＝不畫，說一次。6 畫面增強關、效能模式＝不下載、不畫。
// 7 和怪物噴到玻璃、海浪共用同一個掛點，互不影響。每條下面都有變異。畫面長怎樣：離線對照（REPORT）；手機、瀏覽器另外驗。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { installGlass } from '../ops/ro-stack/dashboard/odin-glass.mjs';
import { GAME_DAY, GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { seaManners, wearWash } from '../ops/ro-stack/dashboard/odin-sea-wash.mjs';
import * as CRACK from '../ops/ro-stack/dashboard/odin-glass-crack.mjs';

const { CRACKS, CRACK_FS, CRACK_VS, HEAL, KINDS, crackMesh, crackUrl, growth, pick } = CRACK, DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), SOURCE = readFileSync(join(DASH, 'odin-glass-crack.mjs'), 'utf8');
const NIGHT = GAME_EPOCH + (4100 + 23 / 24) * GAME_DAY, tick = () => new Promise(r => { setImmediate(r); });
// 假的顯示卡：記下每一次呼叫；live＝還沒還的東西；good＝著色器編得過、done＝編好了沒
function paper(size = [390, 844]) {
  const told = [], live = new Set(), set = { good: true, done: true }; let id = 0;
  const gl = new Proxy({ drawingBufferWidth: size[0], drawingBufferHeight: size[1], canvas: { width: size[0], height: size[1] }, getContextAttributes: () => ({ depth: true, antialias: false }) }, { get: (o, k) => (k in o ? o[k] : typeof k !== 'string' || /^[A-Z0-9_]+$/.test(k) ? k : (...a) => {
    told.push([k, ...a.map(x => (ArrayBuffer.isView(x) ? `${x.length}` : x))]);
    if (k === 'getExtension') return a[0] === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 'DONE' } : null; if (k === 'getParameter') return a[0] === 'VIEWPORT' ? [0, 0, ...size] : null; if (k === 'isEnabled') return false; if (k === 'getProgramParameter') return a[1] === 'DONE' ? set.done : set.good; if (k === 'getUniformLocation') return a[1]; if (k === 'getAttribLocation') return 0; if (k === 'getProgramInfoLog') return '編不過';
    if (/^create(Texture|Program|VertexArray|Buffer|Framebuffer)$/.test(k)) { const x = { k, id: ++id }; live.add(x); return x; } if (/^delete/.test(k)) live.delete(a[0]); return { id: 0 };
  }) });
  return { gl, told, live, set };
}
const picture = name => ({ width: CRACKS[name].size[0], height: CRACKS[name].size[1], close() {} });
const byUrl = url => picture(Object.keys(CRACKS).find(n => crackUrl(n) === url));
// 真的玻璃＋這一層。亂數固定，兩份玻璃才比得起來
function rig({ mod = CRACK, crack = true, plan = null, weather = 'rain', wet = weather === 'rain' ? 1 : 0, map = 'prontera', enabled = () => true, slow = () => false, get, sea = false, size } = {}) {
  let t = 1000, seed = 7; const G = paper(size), { gl, told, live } = G, asked = [], random = Math.random; const dice = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const PostProcess = { list: [], register(m) { this.list.push(m); }, clean() { for (const m of this.list) m.clean(); this.list = []; }, beforeRenderPass() {}, afterRenderPass() {}, prepare() { this.active = this.list.filter(m => m.isActive()); return 'fbo'; }, render(g) { for (const m of this.active) m.render(g, 'scene', null); } }, Damage = { render() {} };
  const glass = installGlass({ gl, PostProcess, Damage, createProgram: () => ({ p: 1, attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => k }) }), map: () => map, now: () => t, clock: () => NIGHT, plan: () => plan, enabled, standDown: slow });
  if (sea) wearWash({ gl, glass, PostProcess, now: () => t });
  if (crack) mod.wearCrack({ gl, glass, now: () => t, on: () => enabled() && !slow(), get: async url => { asked.push(url); return (get ?? byUrl)(url); } });
  glass.force({ weather, wet });
  const frame = (dt = 16) => { t += dt; told.length = 0; Math.random = dice; try { PostProcess.prepare(); Damage.render(); PostProcess.render(gl); } finally { Math.random = random; } return told.slice(); };
  const ready = async (n = 12) => { for (let i = 0; i < n; i++) { frame(); await tick(); } };
  return { ...G, glass, PostProcess, frame, ready, asked, live, now: () => t, skip: ms => { t += ms; } };
}
const cracks = calls => { let at = null, n = 0; for (const c of calls) { if (c[0] === 'drawArrays' && c[1] === 'TRIANGLES' && c[3] > 1500 && c[3] % 6 === 0 && at === 'uCrack') n++; if (c[0] === 'uniform1i' && c[1] === 'uCrack') at = 'uCrack'; if (c[0] === 'useProgram') at = null; } return n; };
const draws = calls => calls.filter(c => /^draw(Arrays|Elements)/.test(c[0])).length, PLANS = [null, 'over', 'wet', 'dry', 'damp', 'direct'], WEATHERS = ['rain', 'clear'];
const quiet = async (fn, said = []) => { const { warn } = console; console.warn = (...a) => said.push(a.join(' ')); try { await fn(); } finally { console.warn = warn; } return said; };

// ---- 規則：每條收一個模組（原版或變異過的），不對就丟錯 ----
const RULES = {
  async idle(mod) { // 1
    for (const plan of PLANS) for (const weather of WEATHERS) { const a = rig({ mod, plan, weather }), b = rig({ crack: false, plan, weather }); for (let i = 0; i < 14; i++) assert.deepEqual(a.frame(), b.frame(), `${plan} ${weather} 第 ${i} 格`); await tick(); assert.deepEqual(a.asked, []); assert.equal(a.live.size, b.live.size); }
  },
  async plans(mod) { // 2、3
    for (const plan of PLANS) for (const weather of WEATHERS) {
      const name = `${plan} ${weather}`, R = rig({ mod, plan, weather }), was = rig({ crack: false, plan, weather }); let busy = false; was.glass.over({ live: () => busy, plain: () => true, lone: () => true, step() {}, draw() {}, rub() {}, at: () => false, clear() {}, lost() {} }); for (let i = 0; i < 6; i++) { R.frame(); was.frame(); } // was＝掛一個什麼都不畫的層，同樣幾格說自己有東西
      assert.equal(R.glass.crack.start('tall', 0, 300), true); for (let i = 0; i < 12; i++) { assert.equal(cracks(R.frame()), i && R.told.some(c => c[0] === 'viewport' && c[1] === -2) ? 1 : 0, `${name}：還沒開始裂，只有暖機那一次`); was.frame(); await tick(); }
      assert.equal(R.glass.crack.diagnostics().ready, true, name); assert.equal(R.glass.crack.diagnostics().live, false); R.skip(200); was.skip(200); busy = true;
      const on = () => { was.frame(); const c = R.frame(); assert.equal(cracks(c), 1, `${name}：一格一筆`); return c; }; let c = on(); assert.ok(c.some(x => x[0] === 'bindTexture' && x[2] === 'scene'), `${name}：看得到後面的景`); assert.deepEqual(c.findLast(x => x[0] === 'blendFunc').slice(1), ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA'], `${name}：混色還原`);
      R.glass.crack.shock(); on(); R.glass.crack.shock(); on(); R.skip(9000); was.skip(9000); on(); R.glass.crack.heal(); on(); R.skip(HEAL); was.skip(HEAL); busy = false; was.frame(); was.frame(); R.frame(); c = R.frame(); assert.equal(cracks(c), 0, `${name}：補完就不畫`); assert.equal(R.glass.crack.diagnostics().set, null);
      const sum = X => { let n = 0; for (let i = 0; i < 80; i++) { const d = X.frame(); if (i >= 40) n += draws(d); } return n; }, [now, before] = [sum(R), sum(was)]; assert.ok(Math.abs(now - before) <= 2, `${name}：回到原樣（40 格 ${now} 筆，原本 ${before}）`); assert.equal(R.live.size, was.live.size, `${name}：東西都還了`);
    }
  },
  async cost(mod) { // 裂的時候每一格只比沒裂多一筆：玻璃不退回舊畫法、不多畫厚度圖、小圖照舊隔格（sea：照遊戲，海浪那一層包在外面）
    for (const sea of [false, true]) for (const plan of [null, 'over', 'wet', 'dry', 'damp', 'once']) for (const weather of WEATHERS) {
      const o = { mod, plan, weather, sea }, R = rig(o), off = rig({ ...o, crack: false }), extra = []; R.glass.crack.start('tall', 0); for (let i = 0; i < 12; i++) { R.frame(); off.frame(); await tick(); } for (let i = 0; i < 20; i++) { const c = R.frame(); assert.equal(cracks(c), 1); extra.push(draws(c) - draws(off.frame())); }
      assert.deepEqual(extra, extra.map(() => 1), `${plan} ${weather}${sea ? ' 有海浪層' : ''}：每格多一筆`);
    }
  },
  async heals(mod) { // 2
    for (const [size, kind] of [[[390, 844], 'tall'], [[844, 390], 'wide']]) {
      const R = rig({ mod, size }), sent = name => R.told.slice(R.told.findIndex(c => c[1] === 'uCrack')).find(c => c[1] === name)?.slice(2), look = ms => (cracks(R.frame(ms)) ? sent('uGrow') : null);
      R.glass.crack.start(kind, 0); await R.ready(); R.glass.crack.shock(); R.glass.crack.shock(); for (const ms of [500, 4000, 9000]) { assert.deepEqual(look(ms), [1, 1], `${kind}：一路維持`); assert.deepEqual(sent('uHeal'), [0]); }
      R.glass.crack.heal(); assert.ok(look(16)[0] > 0.99, '不會突然不見'); let was = 1; for (let i = 0; i < 6; i++) { const [a, b] = look(HEAL / 8); assert.equal(a, b); assert.ok(a < was, `${kind}：一路縮回`); was = a; R.glass.crack.heal(); } // 重複叫不會重來
      assert.deepEqual(sent('uHeal').map(x => x > 0.5), [true], '尖端亮著星雲光'); assert.equal(look(HEAL / 3), null, '0.47 秒補完'); assert.equal(R.glass.crack.diagnostics().set, null);
      R.glass.crack.heal(); assert.equal(look(16), null, '沒在裂時叫：沒事'); R.glass.crack.start(kind, 0); await R.ready(); R.glass.crack.shock(); assert.deepEqual(look(500), [1, 0], '下一次大招從頭來'); R.glass.crack.heal(); look(HEAL / 2); R.glass.crack.stop(); assert.equal(look(1), null, '補到一半取消：馬上收');
    }
  },
  async restore(mod) { // 4
    const R = rig({ mod }); R.glass.crack.start('tall', 1); await R.ready(); R.glass.crack.shock(); R.skip(500); assert.equal(cracks(R.frame()), 1); const grow = () => R.told.slice(R.told.findIndex(c => c[1] === 'uCrack')).find(c => c[1] === 'uGrow').slice(2); assert.deepEqual(grow(), [1, 0]);
    R.live.clear(); R.glass.contextRestored(); assert.equal(cracks(R.frame()), 0, '新環境：東西還沒好，不准拿舊的畫'); await R.ready(); assert.equal(cracks(R.frame()), 1, '自己回來'); assert.deepEqual(grow(), [1, 0], '接著原來的時間'); assert.equal(R.asked.length, 2); R.glass.crack.stop(); assert.equal(cracks(R.frame()), 0);
  },
  async absent(mod) { // 5
    const control = rig({ crack: false }); control.frame(); control.frame();
    for (const get of [() => { throw new Error('404'); }, () => ({ width: 1, height: 1, close() {} })]) { const R = rig({ mod, get }); R.frame(); R.frame(); const said = await quiet(async () => { R.glass.crack.start('tall', 0); await R.ready(); R.glass.crack.shock(); R.glass.crack.heal(); await R.ready(); }); assert.equal(cracks(R.frame()), 0); assert.equal(said.length, 1, '說一次'); assert.equal(R.glass.crack.diagnostics().set, null); for (let i = 0; i < 24; i++) control.frame(); assert.equal(R.live.size, control.live.size, '編好的程式也還掉'); }
    const R = rig({ mod }); R.set.good = false; const said = await quiet(async () => { R.glass.crack.start('tall', 0); await R.ready(); }); assert.equal(said.length, 1); assert.equal(cracks(R.frame()), 0);
    const L = rig({ mod }); L.set.done = false; L.glass.crack.start('tall', 0); await L.ready(); assert.equal(cracks(L.frame()), 0, '還在編：不等、不畫'); L.set.done = true; await L.ready(4); assert.equal(cracks(L.frame()), 1, '晚一點好：從現在該有的樣子畫起');
  },
  async off(mod) { // 6
    for (const o of [{ enabled: () => false }, { slow: () => true }]) { const R = rig({ mod, ...o }); assert.equal(R.glass.crack.start('tall', 0), false); await R.ready(); assert.deepEqual(R.asked, []); assert.equal(cracks(R.frame()), 0); }
    let on = true; const R = rig({ mod, enabled: () => on }); R.glass.crack.start('tall', 0); await R.ready(); assert.equal(cracks(R.frame()), 1); on = false; R.frame(); assert.equal(R.glass.crack.diagnostics().set, null, '演到一半關掉：收掉'); on = true; assert.equal(cracks(R.frame()), 0);
    const M = rig({ mod }); M.glass.crack.start('tall', 0); await M.ready(); M.PostProcess.clean(); assert.equal(M.glass.crack.diagnostics().set, null, '換圖：收掉'); const D = rig({ mod }); D.glass.crack.start('tall', 0); await D.ready(); D.skip(CRACK_LIFE); D.frame(); assert.equal(D.glass.crack.diagnostics().set, null, '大招斷掉沒人收：自己收');
  },
  async shares(mod) { // 7
    const R = rig({ mod, sea: true }); let drawn = 0, rubbed = 0, cleared = 0, lost = 0, stuck = true; const splat = { live: () => stuck, step() {}, draw: () => drawn++, rub: () => rubbed++, at: () => true, clear: m => { if (m) cleared++; }, lost: () => lost++ }; R.glass.over(splat); R.frame(); R.frame(); assert.ok(drawn > 0, '怪黏在玻璃上照畫');
    R.glass.crack.start('tall', 0); await R.ready(); drawn = 0; assert.equal(cracks(R.frame()), 1); assert.equal(drawn, 1); R.glass.crack.stop(); drawn = 0; assert.equal(cracks(R.frame()), 0); assert.equal(drawn, 1, '裂痕收了，怪還在'); R.PostProcess.clean(); R.glass.contextRestored(); assert.equal(cleared, 1); assert.equal(lost, 1); stuck = false; R.glass.over(null); R.frame(); R.frame();
    const sea = seaManners({ Session: { Entity: null }, Camera: { setQuake() {} }, Renderer: { tick: 0 }, balance: { shows: [] } }), W = rig({ mod, sea: true }); for (let i = 0; i < 4; i++) { W.frame(); sea.quiet(); } W.glass.crack.start('tall', 0); await W.ready(); sea.splash({ from: null, soon: true }); W.frame(); sea.splash({ from: [0, 1], sheet: { sheet: 's', grain: 'g' } }); for (let i = 0; i < 30; i++) assert.equal(cracks(W.frame(33)), 1, `大浪打上來第 ${i} 格：玻璃還是整片畫，裂痕在`);
  },
};
const CRACK_LIFE = 30100;
for (const [name, rule] of Object.entries(RULES)) void test(`裂痕規則 ${name}`, () => rule(CRACK));

void test('時間軸：手指壓近停在四成、觸地裂滿、震波到才有第二片；每段兩三步、之後不動；直接觸地也行', () => {
  const S = 1000 / 30, run = { at: 0, touch: null, shock: null }, at = (r, t) => growth({ ...run, ...r }, t);
  assert.deepEqual([-1, 0, S + 1, 2 * S + 1, 900].map(t => at({}, t)[0]), [0, 0.18, 0.34, 0.40, 0.40]); assert.deepEqual([1000, 1000 + S + 1, 9000].map(t => at({ touch: 1000 }, t)), [[0.75, 0], [1, 0], [1, 0]]); assert.deepEqual([1599, 1600, 1601 + S, 1601 + 2 * S].map(t => at({ touch: 1000, shock: 1600 }, t)[1]), [0, 0.35, 0.80, 1]);
});
void test('套別與種子：照畫面直橫、四直兩橫、橫的才左右鏡像；網址帶內容指紋；方格表和圖對得起來', async () => {
  assert.deepEqual([0, 1, 2, 3, 4, -1, NaN].map(n => pick('tall', n).name), ['tall-2', 'tall-8', 'tall-3', 'tall-7', 'tall-2', 'tall-8', 'tall-2']); assert.ok([...Array(20).keys()].every(n => !pick('tall', n).flip), '直的鏡像會碰到傷害數字'); assert.deepEqual([0, 1, 2, 3].map(n => { const p = pick('wide', n); return [p.name, p.flip]; }), [['wide-5', false], ['wide-9', false], ['wide-5', true], ['wide-9', true]]);
  for (const [size, name] of [[[390, 844], 'tall-2'], [[844, 390], 'wide-5']]) { const R = rig({ size }); R.glass.crack.start(undefined, 0); assert.equal(R.glass.crack.diagnostics().set, name); }
  for (const [kind, { size: [W, H], sets, first }] of Object.entries(KINDS)) for (const name of sets) for (const flip of [false, true]) {
    const c = CRACKS[name], { out, count } = crackMesh({ kind, name, flip }); assert.equal(count, c.tiles * 6); assert.equal(out.length, count * 5); assert.match(c.sha256, /^[0-9a-f]{64}$/); assert.equal(crackUrl(name), `/ro/client/sky/crack-${name}.webp?v=${c.sha256.slice(0, 12)}`); assert.ok(c.tiles * 256 / W / H < 0.19, `${name} 蓋住的面積`); let one = 0;
    for (let i = 0; i < out.length; i += 5) { const [x, y, u, v, wave] = out.subarray(i, i + 5), X = flip ? W - x : x; assert.ok(X >= 0 && X <= W + 16 && y >= 0 && y <= H + 16 && u >= 1 && u <= c.size[0] / 2 - 1 && v >= 1 && v <= c.size[1] - 1); if (wave === 0) { one++; assert.ok(X >= W * first[0] && y <= H * first[1] + 16); } } assert.ok(one > count * 0.25 && one < count * 0.8, `${name} 兩波都有`);
    // 不准蓋到的地方（設計像素）：直式傷害數字與總傷害字、左下搖桿、右下按鈕（下緣中間那一片在兩者之間）；橫式中間與下面四成。方格 16 一格，邊上的那一格可以碰到線
    if (!flip || KINDS[kind].mirror) for (const [a, b, x1, y1] of kind === 'tall' ? [[0, 320, 662, 1045], [150, 1045, 662, 1150], [0, 1300, 285, 1560], [590, 1300, 720, 1560]] : [[300, 110, 1260, 720], [0, 430, 1560, 720]]) for (let i = 0; i < out.length; i += 30) { const x = Math.min(out[i], out[i + 5]) + 8, y = out[i + 1] + 8; assert.ok(!(x > a + 24 && x < x1 - 24 && y > b + 24 && y < y1 - 24), `${name} ${flip} 有一格在 ${x},${y}`); }
  }
});
void test('著色器：沒有漏字、讀圖次數、反著寫的 smoothstep 一個都沒有；接線：舞台裝上、關著的條件三樣都看', () => {
  assert.ok(!/undefined|NaN/.test(CRACK_VS + CRACK_FS)); assert.equal(CRACK_FS.match(/texture\(/g).length, 3); assert.equal(CRACK_FS.match(/texture\(uScene/g).length, 1); for (const m of (CRACK_VS + CRACK_FS).matchAll(/smoothstep\((-?[\d.]+), (-?[\d.]+)/g)) assert.ok(Number(m[1]) < Number(m[2]), m[0]);
  const stage = readFileSync(join(DASH, 'odin-glass-stage.mjs'), 'utf8'); assert.ok(stage.includes('return wearCrack({ gl, glass: made, on: () => Boolean(enabled()) && Number(strength()) > 0 && !GraphicsSettings.performanceMode });')); assert.doesNotMatch(SOURCE, /setInterval|setTimeout|requestAnimationFrame|readPixels/);
});

// ---- 變異：改壞一處，對應的那條一定要紅 ----
const MUTANTS = [
  ['idle', "if (!run) return; if (healed(", "if (!run) { if (!G) build(); return; } if (healed("],
  ['plans', "live: () => crack.live() || Boolean(other?.live())", "live: () => Boolean(other?.live())"],
  ['plans', "g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);", "g.disable(g.BLEND);"],
  ['plans', "if (G.tex) gl.deleteTexture(G.tex);", ""],
  ['cost', "lone: () => !other?.live(), ", ""],
  ['heals', "if (run) run.heal ??= now();", "if (run) run.heal = now();"],
  ['heals', "if (run) run.heal ??= now();", "stop();"],
  ['heals', "run.heal ??= now();", "run.heal ??= run.at;"],
  ['heals', "if (healed(run, now()) >= 1 ||", "if ("],
  ['heals', "z > 0 ? Math.min(1, (1 - z) * 6) : 0", "0"],
  ['heals', ".map(g => g * (1 - healed(r, t)))", ""],
  ['restore', "lost: () => { G = null;", "lost: () => {"],
  ['restore', "run.picture = null; run.asked = false; }", "run.picture = null; }"],
  ['absent', "if (img.width !== w || img.height !== h)", "if (false)"],
  ['absent', "error => { if (run === r) fail(error); }", "() => {}"],
  ['off', "stop(); if (!on()) return false;", "stop();"],
  ['off', "|| now() - run.at > LIFE", ""],
  ['off', "if (moved || !on()) stop();", "if (moved) stop();"],
  ['shares', "glass.over = layer => { other = layer; };", ""],
  ['shares', "draw(g, o) { other?.draw(g, o);", "draw(g, o) {"],
];
void test('變異：每一條改壞都抓得到', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'glass-crack-')); try { for (const [i, [rule, from, to]] of MUTANTS.entries()) { assert.equal(SOURCE.split(from).length - 1, 1, `原文剛好一處：${from}`); const f = join(dir, `m${i}.mjs`); writeFileSync(f, SOURCE.replace(from, () => to)); const mod = await import(pathToFileURL(f).href); await quiet(() => assert.rejects(async () => RULES[rule](mod), undefined, `${rule}：${from} → ${to || '（拿掉）'}`)); } } finally { rmSync(dir, { recursive: true, force: true }); }
});
