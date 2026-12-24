// G8L-211 技能光的新算法（FPS-10：場景一口氣畫完，再把特效重畫進小圖；odin-gfx-light.mjs mode.late）。預設還是舊的（swarm-ready-checks.mjs），這裡守：新的那種自己的規則、兩種之間怎麼換、少送指令。
// 正常版 test-g211-swarm-ready.mjs、故意改壞 test-g211-swarm-ready-mutations.mjs 跑同一套；真的顯示卡上算得對不對：test-g211-odin-gfx-light.mjs。
// 原廠順序 PostProcess.js:41-88：問每個模組要不要跑（isActive）→ 場景（特效層在裡面）→ 場景畫完 → 要跑的才 render。
import assert from 'node:assert/strict';
import { CHECKS, LIGHT, PLAIN, kind, stage } from './swarm-ready-checks.mjs';

// 照上面的順序跑完一格。lit() 回這一格全部的紀錄，scene＝其中場景那一段、held＝場景剛畫完時還要不要用深度
function lateStage(gfx, options) {
  const s = stage(gfx, options), { r, gl, fx, log } = s, SCENE = { scene: true }; r.gfx.light.late = true;
  const once = () => { const M = r.mods()[0], on = M.isActive(); gl.bindFramebuffer(gl.FRAMEBUFFER, SCENE); gl.viewport(0, 0, 390, 844); log.length = 0; fx.render(gl, 'MV', 'PJ', 'FOG', 7, false); const scene = [...log], held = r.PostProcess.depthReaders.some(f => f()); if (on) M.render(gl, 'IN', null); return { log: [...log], scene, held, fresh: r.gfx.diagnostics().light.fresh }; };
  const ready = () => { for (let i = 0; !once().fresh; i++) assert.ok(i < 3, '光場隔幀更新'); assert.equal(once().fresh, false); };
  const lit = () => { const f = once(); assert.ok(f.fresh, '這格要更新光場'); return Object.assign(f.log, { scene: f.scene, held: f.held }); };
  const parts = list => { const late = list.slice(list.scene.length).filter(x => x.draw && x.id !== 0); return { main: list.scene.filter(x => x.draw), again: late.filter(x => x.block === 0), before: late.filter(x => x.block > 0) }; }; // 場景畫完之後重畫的：again 第①塊（場景怎麼變）、before 第②③塊（舊算法那張「之前」怎麼變）；id 0＝全畫面四邊形
  return { ...s, once, ready, lit, parts, SCENE };
}
const binds = list => list.filter(x => 'bind' in x), block = (list, k) => list.filter(x => x.block === k); // ②③哪塊先畫看上一筆停在哪（少換一次位置），所以分開比

export const LATE = {
  '新技能光：場景畫到一半不換畫布（舊的一格兩次整張存出去再讀回來）；畫完再重畫，換畫布次數固定，不隨特效變多（1、30、300 個一樣）': ({ gfx }) => {
    const seen = [1, 30, 300].map(n => {
      const s = lateStage(gfx), Fx = kind([]); for (let i = 1; i <= n; i++) s.fx.add(new Fx(i));
      s.ready(); const f = s.lit(), { main, again } = s.parts(f); assert.deepEqual([main.length, again.length], [n, n], '每個都畫一次、重畫一次');
      assert.equal(binds(f.scene).length, 0, '場景中途換畫布 0 次'); return binds(f).length;
    });
    assert.equal(new Set(seen).size, 1, `換畫布 ${seen.join('／')}`); assert.ok(seen[0] <= 8, `一格最多 8 次綁畫布（搬深度 2、重畫 1、算亮度 1、模糊 4）：${seen[0]}`);
  },
  '新技能光：重畫的筆、參數、順序和主畫面一樣，特效的程式只多跑一次；煙、霧、不透明的在「場景」和「原來」兩邊一樣（相減就沒了），光（目的因子 ONE）只加在「場景」': ({ gfx }) => {
    const s = lateStage(gfx), events = [], A = kind(events, 'A'), B = kind(events, 'B'), N = [`SRC_ALPHA,${PLAIN},ZERO,${PLAIN}`, `SRC_ALPHA,${PLAIN},SRC_ALPHA,${PLAIN}`, `ZERO,${PLAIN},SRC_ALPHA,${PLAIN}`], ADD = 'SRC_ALPHA,ONE,ZERO,ONE', ALL = ['ONE,ZERO,ZERO,ZERO', 'ONE,ZERO,ONE,ZERO', 'ZERO,ZERO,ONE,ZERO'];
    for (const e of [new A(1), new A(2, { dst: LIGHT }), new A(3, { blend: false, dst: LIGHT }), new A(4, { how: 'drawElements' }), new B(5), new B(6, { how: 'drawElements', dst: LIGHT }), new B(7)]) s.fx.add(e);
    s.ready(); events.length = 0; const { main, again, before } = s.parts(s.lit());
    assert.deepEqual(main.map(x => x.id), [1, 2, 3, 4, 5, 6, 7]); assert.deepEqual(again.map(x => [x.id, x.draw, x.args]), main.map(x => [x.id, x.draw, x.args]), '同一組筆、同一個順序');
    assert.deepEqual(again.map(x => x.mix), [N[0], ADD, ALL[0], N[0], N[0], ADD, N[0]], '①顏色照場景、透明度＝原來的場景透過來多少'); assert.deepEqual([main[1].mix, main[2].mix], ['SRC_ALPHA,ONE,SRC_ALPHA,ONE', '不混'], '主畫面那次原樣');
    for (const k of [1, 2]) assert.deepEqual(block(before, k).map(x => [x.id, x.draw, x.mix]), [1, 3, 4, 5, 7].map(id => [id, main[id - 1].draw, (id === 3 ? ALL : N)[k]]), '②③沒有光那幾筆');
    for (const x of [...again, ...before]) assert.deepEqual([x.size, x.at], [[97, 211], again[0].at], '畫進同一張 1/4 小圖');
    const half = events.length / 2; assert.deepEqual(events.slice(half), events.slice(0, half), '前後設定（beforeRender／afterRender）也照同樣順序再叫一次');
  },
  '新技能光：一次送一批的（瀑布水珠）照舊一直算光；.str 的疊加層（目的因子 DST_ALPHA）在「場景」是往上加、在「原來」照透明度乘淡（舊算法那張快照的樣子）；畫到自己離屏畫布的不重畫': ({ gfx }) => {
    const s = lateStage(gfx), Fx = kind([]), Odd = class { render(g) { g.enable(g.BLEND); g.blendFunc('DST_ALPHA', 'ONE_MINUS_DST_ALPHA'); g.drawArrays(g.TRIANGLES, 5, 6); } free() {} };
    s.fx.add(new Fx(1, { how: 'drawArraysInstanced' })); s.fx.add(new Fx(2, { how: 'drawArraysInstanced', dst: LIGHT })); s.fx.add(new Fx(3, { dst: 'DST_ALPHA' })); s.fx.add(new Odd()); const Off = kind([], 'Off'); s.fx.add(new Off(4, { own: { offscreen: true } }));
    s.ready(); const { main, again, before } = s.parts(s.lit()); assert.deepEqual(main.map(x => x.id), [1, 2, 3, 5, 4], '主畫面各畫一次');
    assert.deepEqual(again.map(x => [x.id, x.mix]), [[1, `SRC_ALPHA,${PLAIN},ZERO,${PLAIN}`], [2, 'SRC_ALPHA,ONE,ZERO,ONE'], [3, 'SRC_ALPHA,ONE,ZERO,ONE'], [5, 'ONE,ZERO,ZERO,ZERO']], '場景沒有透明度：DST_ALPHA 就是 1');
    assert.deepEqual(block(before, 1).map(x => [x.id, x.mix]), [[3, 'SRC_ALPHA,DST_ALPHA,SRC_ALPHA,DST_ALPHA'], [5, 'DST_ALPHA,ONE_MINUS_DST_ALPHA,DST_ALPHA,ONE_MINUS_DST_ALPHA']]); assert.deepEqual(block(before, 2).map(x => [x.id, x.mix]), [[3, 'ZERO,DST_ALPHA,SRC_ALPHA,DST_ALPHA'], [5, 'ZERO,ONE_MINUS_DST_ALPHA,DST_ALPHA,ONE_MINUS_DST_ALPHA']]);
  },
  '新技能光：牆和角色擋得住光——場景的深度縮成 1/4 搬進小圖才重畫，格式跟著場景（16、24 位元）；要用的那一格深度先留著；搬深度和重畫是同一趟，中間不回頭綁場景（手機的分塊顯示卡會把小圖先存出去再讀回來）': ({ gfx }) => {
    const s = lateStage(gfx), Fx = kind([]), { gl, r } = s, seq = [], fbs = [], tests = []; s.fx.add(new Fx(2)); s.fx.add(new Fx(3)); s.fx.add(new Fx(1, { dst: LIGHT })); let bits = 'DEPTH_COMPONENT16'; r.PostProcess.depthFormat = fb => { fbs.push(fb); return bits; };
    gl.blitFramebuffer = (...a) => seq.push(['blit', ...a.slice(4)]); gl.renderbufferStorage = (t, f, w, h) => seq.push(['storage', f, w, h]); gl.invalidateFramebuffer = (t, list) => seq.push(['drop', s.at() === s.SCENE ? '場景' : '小圖', ...list]); const draw = gl.drawArrays; gl.drawArrays = (...a) => { if (a[1] === 1) seq.push(['draw', 1]); else if (a[1]) tests.push(gl.isEnabled(gl.DEPTH_TEST)); draw(...a); };
    s.ready(); gl.enable(gl.DEPTH_TEST); seq.length = tests.length = 0; const f = s.lit(); assert.equal(f.held, true, '場景剛畫完：深度還要用'); assert.deepEqual(tests, [true, true, true, false, false, false, false, true], '主畫面兩筆；第一筆畫①②③、第二筆停在③就倒著畫：第①塊看深度，②③不看（舊的那張「之前」沒有深度）');
    assert.deepEqual(seq, [['draw', 1], ['blit', 0, 0, 97, 211, 'DEPTH_BUFFER_BIT', 'NEAREST'], ['draw', 1], ['drop', '小圖', 'DEPTH_ATTACHMENT']], '深度搬到第①塊、重畫、小圖的深度用完就丟'); const turns = binds(f.slice(f.scene.length)).map(x => (x.bind === s.SCENE ? '場景' : '別張')); assert.deepEqual([turns[0], turns.lastIndexOf('場景')], ['場景', 0], '只在搬深度時讀場景一次，之後不再綁它'); assert.equal(s.once().held, false, '沿用的那一格不用');
    bits = 'DEPTH_COMPONENT24'; seq.length = 0; s.lit(); assert.deepEqual(seq.filter(e => e[0] === 'storage'), [['storage', 'DEPTH_COMPONENT24', 291, 211]], '場景換成 24 位元：小圖跟著換'); s.once(); seq.length = 0; s.lit(); assert.deepEqual(seq.filter(e => e[0] === 'storage'), [], '沒換就不重配');
    r.PostProcess.depthReaders.push(() => true); s.once(); seq.length = 0; s.lit(); assert.deepEqual(seq.filter(e => e[1] === '場景'), [], '場景的深度不歸這裡丟（景深等一下可能還要讀；下一格一開始就會清掉）'); assert.ok(fbs.length && fbs.every(fb => fb === s.SCENE), '問的是場景那張');
  },
  '新技能光：同一個特效混色只設一次、連畫好幾筆（.str 以外的都這樣寫）：每一筆都照特效要的混色算，不會用到上一塊換過的；開關也還回去': ({ gfx }) => {
    const s = lateStage(gfx), Many = class { constructor(on, d) { Object.assign(this, { on, d }); } render(g) { if (this.on) g.enable(g.BLEND); else g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, this.d); g.drawArrays(g.TRIANGLES, 5, 6); g.drawArraysInstanced(g.TRIANGLES, 6, 6, 9); g.drawElements(g.TRIANGLES, 7, 'SHORT', 0); } free() {} };
    s.fx.add(new Many(true, PLAIN)); s.fx.add(new Many(false, PLAIN)); s.ready(); const mix = `SRC_ALPHA,${PLAIN},ZERO,${PLAIN}`, all = 'ONE,ZERO,ZERO,ZERO', { again, before } = s.parts(s.lit());
    assert.deepEqual(again.map(x => [x.id, x.mix]), [[5, mix], [6, mix], [7, mix], [5, all], [6, all], [7, all]]); for (const k of [1, 2]) assert.deepEqual(block(before, k).map(x => x.id), [5, 7, 5, 7], '一次送一批的一直都算光');
  },
  '新技能光：重畫時少送指令——位置和混色沒變就不送、上一筆停在第③塊就倒著畫：四筆煙各換 9 次（照順序畫要 12 次）；畫完場景要的混色還回去': ({ gfx }) => {
    const s = lateStage(gfx), Fx = kind([]), { gl } = s, n = { view: 0, mix: 0 }; for (let i = 1; i <= 4; i++) s.fx.add(new Fx(i)); s.ready();
    const view = gl.viewport, mix = gl.blendFuncSeparate; gl.viewport = (...a) => { if (a[2] === 97 && a[3] === 211 && counting) n.view++; view(...a); }; gl.blendFuncSeparate = (...a) => { if (counting) n.mix++; mix(...a); }; let counting = false; const drop = gl.invalidateFramebuffer, blit = gl.blitFramebuffer; gl.blitFramebuffer = (...a) => { counting = true; blit?.(...a); }; gl.invalidateFramebuffer = (...a) => { counting = false; drop?.(...a); };
    const own = [gl.blendFunc, gl.blendFuncSeparate], f = s.lit(); assert.deepEqual(n, { view: 9, mix: 9 }); assert.deepEqual(s.parts(f).again.map(x => x.id), [1, 2, 3, 4]); assert.ok(gl.blendFunc === own[0] && gl.blendFuncSeparate === own[1], '重畫時只記著混色的那一層拿掉了'); assert.equal(s.once().log.find(x => x.id === 1).mix, `SRC_ALPHA,${PLAIN},SRC_ALPHA,${PLAIN}`, '下一格場景的混色原樣');
  },
  '新技能光：這一格場景畫完了、後製卻沒輪到（丟錯、換圖），下一格開頭就把該放的放掉，不會一直欠著': ({ gfx }) => {
    const s = lateStage(gfx), events = [], Fx = kind(events), M = s.r.mods()[0], part = () => { M.isActive(); s.gl.bindFramebuffer(s.gl.FRAMEBUFFER, s.SCENE); s.fx.render(s.gl, 'MV', 'PJ', 'FOG', 7, false); }; s.fx.add(new Fx(1)); s.ready(); events.length = 0;
    s.fx.add(new Fx(2, { last: true })); part(); assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2'], '還沒重畫，先不放'); M.isActive(); assert.deepEqual(events.filter(x => /2$/.test(x)), ['render 2', 'free 2']); assert.equal(s.r.PostProcess.depthReaders.some(f => f()), false);
    const gone = new Fx(5); s.fx.add(gone); s.ready(); events.length = 0; part(); gone.free(s.gl); assert.deepEqual(events.filter(x => /5$/.test(x)), ['render 5'], '場景畫完到重畫之間被收掉（實體離場）：也等重畫完'); M.render(s.gl, 'IN', null); assert.deepEqual(events.filter(x => /5$/.test(x)), ['render 5', 'render 5', 'free 5']); gone.needCleanUp = true; s.once();
    s.ready(); events.length = 0; s.fx.add(new Fx(3, { last: true })); part(); s.fx.free(s.gl); assert.equal(events.filter(x => x === 'free 3').length, 1, '換圖');
  },
  '技能光：小圖（貼圖、畫布、深度）開了又關都還回去，不會越積越多：技能演完、換圖、改尺寸；兩種算法都是六張，新的多一塊深度': ({ gfx }) => {
    for (const [on, depth] of [[stage, 0], [lateStage, 1]]) {
      const s = on(gfx), { gl, r } = s, live = { Texture: 0, Framebuffer: 0, Renderbuffer: 0 }, FULL = { Texture: 6, Framebuffer: 6, Renderbuffer: depth }, NONE = { ...live }, Fx = kind([]), M = r.mods()[0];
      for (const k of Object.keys(live)) { gl['create' + k] = () => { live[k]++; return { k }; }; gl['delete' + k] = x => { if (x) live[k]--; }; }
      for (let i = 0; i < 3; i++) for (const [name, end] of [['演完 4 秒後', e => { e.needCleanUp = true; r.advance(gfx.GFX.holdMs + 1); M.isActive(); }], ['換圖', e => { M.clean(gl); M.init(gl); e.needCleanUp = true; }]]) {
        const e = new Fx(1, { dst: LIGHT }); s.fx.add(e); s.ready(); assert.deepEqual(live, FULL, '亮著'); gl.canvas.width += 40; s.ready(); assert.deepEqual(live, FULL, '改尺寸：舊的還了才開新的'); end(e); assert.deepEqual(live, NONE, name + '都還回去');
      }
    }
  },
  '新技能光：小圖整張蓋掉之前先清（手機的分塊顯示卡沒清就要先把舊的整張讀回來）；重畫的那張從「什麼都還沒加」開始，不管頁面的清屏色': ({ gfx }) => {
    const s = lateStage(gfx), Fx = kind([]), seq = [], under = s.gl.bindFramebuffer; let at = null, cut = null; s.fx.add(new Fx(1)); s.fx.add(new Fx(2, { dst: LIGHT })); s.ready();
    s.gl.bindFramebuffer = (t, f) => { if (t !== s.gl.READ_FRAMEBUFFER) at = f; under(t, f); }; s.gl.clear = () => seq.push(['clear', at]); s.gl.clearBufferfv = (what, i, v) => seq.push(['fill', at, s.gl.isEnabled(s.gl.SCISSOR_TEST) ? cut : 'all', [...v]]); s.gl.scissor = (...a) => { cut = a.join(); }; const quad = s.gl.drawArrays; s.gl.drawArrays = (...a) => { seq.push(['draw', at]); assert.equal(s.gl.isEnabled(s.gl.SCISSOR_TEST), false, '畫的時候沒有剪裁框'); quad(...a); };
    s.lit(); const clears = seq.map((e, i) => (e[0] === 'clear' ? i : -1)).filter(i => i >= 0);
    assert.equal(clears.length, 5, '算亮度、四趟模糊各清一次'); for (const i of clears) assert.deepEqual(seq[i + 1], ['draw', seq[i][1]], '清完接著就把同一張整張蓋掉');
    const from = seq.findIndex(e => e[0] === 'fill'), at0 = seq[from][1]; assert.deepEqual([seq.filter(e => e[0] === 'fill').length, ...seq.slice(from, from + 3)], [2, ['fill', at0, 'all', [0, 0, 0, 1]], ['fill', at0, '194,0,97,211', [1, 1, 1, 1]], ['draw', at0]], '①②從全黑、透明度 1 開始（同舊算法那張快照的底），③從 1 開始（原來的場景全在）');
  },
  '技能光：新舊算法——預設舊的，網址 ?light=new／old 換、記在這支裝置上；執行中切換從下一格開始，那一格就亮、不閃，舊的小圖放掉': async ({ gfx }) => {
    const { lateChoice } = await import('../../ops/ro-stack/dashboard/odin-gfx-light.mjs' + (gfx.mutant ?? '')), memory = new Map(), store = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, v); } }, broken = { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } };
    assert.deepEqual(['', '?light=new', '', '?light=abc', '?light=old', ''].map(q => lateChoice(q, store)), [false, true, true, true, false, false]); assert.deepEqual([lateChoice('?light=new', broken), lateChoice('', broken)], [true, false], '不給存的時候照網址');
    const s = lateStage(gfx), { gl, r } = s, light = r.gfx.light, M = r.mods()[0], Fx = kind([]), middle = f => binds(f.scene).length; r.gfx.light.late = false; for (let i = 1; i <= 3; i++) s.fx.add(new Fx(i, { dst: LIGHT })); let dropped = 0; gl.deleteTexture = t => { if (t) dropped++; };
    s.ready(); let f = s.once(); assert.ok(f.fresh && middle(f) > 0, '舊的：場景中途拍'); assert.equal(r.gfx.diagnostics().light.late, false);
    light.late = true; f = s.once(); assert.deepEqual([f.fresh, middle(f), dropped, r.gfx.diagnostics().light.late], [true, 0, 6, true], '換成新的：這一格就亮（不沿用、也不閃一格黑）'); assert.deepEqual([1, 2, 3].map(() => s.once().fresh), [false, true, false], '之後照舊隔一格');
    M.isActive(); gl.bindFramebuffer(gl.FRAMEBUFFER, s.SCENE); light.late = false; s.log.length = 0; s.fx.render(gl, 'MV', 'PJ', 'FOG', 7, false); assert.equal(binds(s.log).length, 0, '一格的中間改：這一格照原來的跑完'); M.render(gl, 'IN', null); dropped = 0;
    f = s.once(); assert.ok(f.fresh && middle(f) > 0); assert.equal(dropped, 6);
  },
};
// 兩種算法都要守的，用上面那個舞台再跑一次
for (const start of ['技能光：這一格剛演完', '技能光：沒更新光場的那一格', '技能光：每畫一次就往前一步', '技能光：子類別用 super.render', '技能光：特效自己丟錯', '技能光：沒有會發光的特效', '技能光：用完不在 gl 上留', '技能光：畫質平衡器收到 0']) {
  const name = Object.keys(CHECKS).find(k => k.startsWith(start)); LATE['新' + name] = real => CHECKS[name]({ ...real, on: lateStage });
}
