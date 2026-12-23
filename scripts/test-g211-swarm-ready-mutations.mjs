// G8L-211 怪群開得起來：每條規則故意改壞一次，對應的檢查必須紅（lib/swarm-ready-checks.mjs）。改壞的那份只在記憶體（registerHooks，同一個檔加 ?mutant=n 載成另一份），不寫產品檔。
// 錨點不是恰好一處＝工具錯誤，直接紅。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { CHECKS, loadContext } from './lib/swarm-ready-checks.mjs';

const GFX = 'odin-gfx.mjs', LIGHT = 'odin-gfx-light.mjs', SWARM = 'odin-mob-swarm.mjs', CTX = 'odin-rbl-context.mjs', PART = { [GFX]: 'gfx', [LIGHT]: 'gfx', [SWARM]: 'swarm', [CTX]: 'context' }, DASH = '../ops/ro-stack/dashboard/';
const find = start => { const name = Object.keys(CHECKS).find(k => k.startsWith(start)); assert.ok(name, start); return name; };
const COUNT = find('技能光：場景畫到一半'), SAME = find('技能光：重畫的筆'), SPRITES = find('技能光：一次送一批的'), WALL = find('技能光：牆和角色'), OWED = find('技能光：這一格場景畫完了'), TWICE = find('技能光：同一個特效混色只設一次'), DYING = find('技能光：這一格剛演完'), NOW = find('技能光：沒更新光場'), SUPER = find('技能光：子類別'), FADE = find('技能光：每畫一次就往前'), THROWS = find('技能光：特效自己丟錯'),
  LEFT = find('技能光：用完不在'), CAPS = find('開關'), BALANCED = find('技能光：畫質平衡器'), IDLE = find('技能光：沒有會發光'), WIPE = find('技能光：小圖整張'), BACK = find('技能光：小圖（貼圖'), RENEW = find('換新繪圖環境：每個呼叫'), SKIN = find('換新繪圖環境：爆擊底圖'), GUARD = find('換新繪圖環境：字樣重載時');

// [改壞什麼, 檔, 原文, 換成, 必須紅的檢查]
const AGAIN = find('同一個參數'), ENDED = find('開機收尾');
const MUTANTS = [
  // 技能光
  ['場景中途就重畫（以前的寫法：整張存出去再讀回來）', LIGHT, 'shot = { fb, calls, test, mask }; return r;', 'shot = { fb, calls, test, mask }; const was = glState.fb; gl.bindFramebuffer(gl.FRAMEBUFFER, targets?.light.fb ?? null); gl.bindFramebuffer(gl.FRAMEBUFFER, was); return r;', COUNT],
  ['沒有重畫', LIGHT, 'redraw(shot, T.light);', '', COUNT],
  ['光也畫進「原來」（光全部不見）', LIGHT, 'if (i < 2 && d !== gl.ONE)', 'if (i < 2)', SAME],
  ['只看混色因子、不看混色開沒開', LIGHT, '= blend ? glState.blend : opaque;', '= glState.blend;', SAME],
  ['煙沒畫進「原來」（普隆德拉煙囪一大團白）', LIGHT, 'if (i < 2 && d !== gl.ONE)', 'if (false)', SAME],
  ['畫完一筆沒把混色還回去', LIGHT, 'gl.blendFuncSeparate(s0, d0, sa0, da0); if (!blend) gl.disable(gl.BLEND);', '', TWICE],
  ['三塊疊在一起', LIGHT, 'gl.viewport(at * w, 0, w, t.h);', 'gl.viewport(0, 0, w, t.h);', SAME],
  ['順序反過來', LIGHT, 'for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); }', 'for (const [f, self, args, fade] of list.reverse()) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); }', SAME],
  ['沒記前置設定', LIGHT, "wrap(C, 'beforeRender', noted); ", '', SAME],
  ['沒記收尾設定', LIGHT, "wrap(C, 'afterRender', noted); ", '', SAME],
  ['瀑布水珠不算光', LIGHT, 'if (i < 2 && d !== gl.ONE)', 'if (d !== gl.ONE)', SPRITES],
  ['.str 疊加層少那一份（復活、光榮…變暗）', LIGHT, 'put(2, gl.ZERO, d, sa, da);', 'put(2, gl.ZERO, solid(d), sa, da);', SPRITES],
  ['場景那塊也照透明度算', LIGHT, 'solid = f => (f === gl.DST_ALPHA ? gl.ONE : ', 'solid = f => (', SPRITES],
  ['來源因子的透明度沒換成場景的', LIGHT, 'put(0, solid(s), solid(d)', 'put(0, s, solid(d)', SPRITES],
  ['透明度沒照以前的走', LIGHT, 'put(1, s, d, sa, da);', 'put(1, s, d, gl.ZERO, gl.ONE);', SPRITES],
  ['離屏的也再畫一次', LIGHT, 'if (glState.fb !== t.fb) return;', '', SPRITES],
  ['光穿牆（沒搬深度）', LIGHT, 'gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, w, t.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);', '', WALL],
  ['「原來」那兩塊也看深度', LIGHT, 'if (deep) gl.disable(gl.DEPTH_TEST); ', '', WALL],
  ['看深度的開關沒還回去', LIGHT, ' if (deep) gl.enable(gl.DEPTH_TEST);', '', WALL],
  ['深度格式固定 16（搬不過去）', LIGHT, 'PostProcess.depthFormat?.(fb) ?? gl.DEPTH_COMPONENT16', 'gl.DEPTH_COMPONENT16', WALL],
  ['每次都重配深度', LIGHT, 'if (t.format !== format) {', 'if (true) {', WALL],
  ['沒說還要用深度（場景畫完就被丟）', LIGHT, '.push(() => shot !== null);', '.push(() => false);', WALL],
  ['搬完深度又綁回場景（小圖拆成兩趟：先存出去再讀回來）', LIGHT, 'gl.DEPTH_BUFFER_BIT, gl.NEAREST);', 'gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);', WALL],
  ['小圖的深度留著', LIGHT, 'if (glState.fb === t.fb) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);', '', WALL],
  ['演完的當場就放（重畫時貼圖已經沒了）', LIGHT, "wrap(C.prototype, 'free', later); ", '', DYING],
  ['類別的著色器當場就放', LIGHT, "wrap(C, 'free', later); }", '}', DYING],
  ['晚一步放的從來沒放', LIGHT, 'for (const [f, self, args] of late.splice(0)) f.apply(self, args);', '', DYING],
  ['放了沒清單（下一次再放一遍）', LIGHT, 'of late.splice(0)) f.apply', 'of late) f.apply', DYING],
  ['場景一畫完就放（重畫之前）', LIGHT, 'if (!calls && !shot) return f.apply(this, args);', 'if (!calls) return f.apply(this, args);', OWED],
  ['沒輪到後製就一直欠著', LIGHT, 'isActive: () => { if (shot) settle(); ', 'isActive: () => { ', OWED],
  ['換圖時欠的沒放', LIGHT, 'alive.clear(); settle(); return fxFree', 'alive.clear(); return fxFree', OWED],
  ['沒在記的時候也晚一步放', LIGHT, 'if (!calls && !shot) return f.apply(this, args); late.push', 'late.push', NOW],
  ['重畫前沒退回淡入值（氣功彈淡入快 1.5 倍）', LIGHT, 'if (fade !== undefined) self.initialAlpha = fade; ', '', FADE],
  ['沒有淡入值的也塞一個', LIGHT, 'if (fade !== undefined) self.initialAlpha = fade; ', 'self.initialAlpha = 0; ', FADE],
  ['super.render 也記一次', LIGHT, 'if (!calls || nested) return f.apply', 'if (!calls) return f.apply', SUPER],
  ['每加一個特效就多包一層', LIGHT, 'if (C && C !== Object && !known.has(C)) { known.add(C);', 'if (C && C !== Object) {', SUPER],
  ['丟錯之後還在記', LIGHT, 'finally { calls = null; if (!shot) settle(); }', 'finally { if (!shot) settle(); }', THROWS],
  ['丟錯之後該放的沒放', LIGHT, 'finally { calls = null; if (!shot) settle(); }', 'finally { calls = null; }', THROWS],
  ['重畫完顯示卡方法沒還', LIGHT, 'DRAWS.forEach((k, i) => { if (own[i]) gl[k] = own[i]; else delete gl[k]; });', '', LEFT],
  ['還的時候存成 gl 自己的方法（換環境後全黑）', LIGHT, 'if (own[i]) gl[k] = own[i]; else delete gl[k];', 'delete gl[k]; gl[k] = own[i] ?? gl[k];', LEFT],
  ['刪掉的頂點緩衝沒記', GFX, "wrapGl('deleteBuffer', b => { if (b && s.buffer === b) s.buffer = null; low.deleteBuffer(b); });", "wrapGl('deleteBuffer', b => { low.deleteBuffer(b); });", CAPS],
  // 換新繪圖環境
  // 開機收尾不刪屬性、同值不重送（g211-fps-main）
  ['收尾用刪的', CTX, 'Object.defineProperty(first, name, native(name));', 'delete first[name];', ENDED],
  ['換新環境認不得原生的方法', CTX, 'now.value === real.value', 'false', ENDED],
  ['換新環境認不得原生的取值', CTX, 'now.get === real.get', 'false', ENDED],
  ['一樣的值照送', CTX, 'if (k[0] === a && (n < 2', 'if (n < 0 && (n < 2', AGAIN],
  ['第二個數沒比', CTX, '(n < 2 || k[1] === b) && ', '', AGAIN],
  ['陣列最後一個數沒比', CTX, 'for (let i = 0; i < n; i++) if (k[i] !== v[i])', 'for (let i = 0; i < n - 1; i++) if (k[i] !== v[i])', AGAIN],
  ['真假值每次都送', CTX, 'a = +a; if', 'if', AGAIN],
  ['換新環境不重送（全黑）', CTX, 'low[name] = to; age++;', 'low[name] = to;', AGAIN],
  ['長的陣列也記', CTX, 'if (n > 16) { at.odinAge = -1; return true; } ', '', AGAIN],
  ['同一個參數兩個位置各記各的', CTX, 'p?.uniform?.[name] ?? ', '', AGAIN],
  ['陣列參數的位置各記各的', CTX, 'p?.uniform?.[`${name}[0]`] ?? ', '', AGAIN],
  ['字樣一套都沒重載（以前的寫法：原廠那圈還有版本判斷）', CTX, '  PacketVer.value = 20220821;\n', '', SKIN],
  ['字樣重載丟錯就整個停掉', CTX, "try { reloadDamage(gl); } catch (error) { console.error('damage glyphs not reloaded', error); }", 'reloadDamage(gl);', GUARD],
  ['字樣重載丟錯不留紀錄', CTX, "catch (error) { console.error('damage glyphs not reloaded', error); }", 'catch { /* */ }', GUARD],
  ['四套字型都重載（別套的檔我們沒有）', CTX, 'if (sets++ === 0) getFiles.apply(Client, args);', 'getFiles.apply(Client, args);', SKIN],
  ['版本沒還原', CTX, '    PacketVer.value = version;\n', '', SKIN],
  ['讀檔沒還原', CTX, '  } finally {\n    Client.getFiles = getFiles;\n', '  } finally {\n', SKIN],
  ['設定沒還原', CTX, '    Configs.set(key, was);\n    PacketVer.value = version;', '    Configs.set(key, !was);\n    PacketVer.value = version;', SKIN],
  ['gl 上留著的原生方法沒換掉（以前的寫法，全黑）', CTX, 'if (!now || (d.get ? now.get === real.get : now.value === real.value)) Object.defineProperty(first, name, d);', 'if (!now) Object.defineProperty(first, name, d);', RENEW],
  ['被人刪掉的沒裝回', CTX, 'if (!now || (d.get ? now.get === real.get : now.value === real.value)) Object.defineProperty(first, name, d);', 'if (now && (d.get ? now.get === real.get : now.value === real.value)) Object.defineProperty(first, name, d);', ENDED],
  ['連別人包的那層也蓋掉', CTX, 'if (!now || (d.get ? now.get === real.get : now.value === real.value)) Object.defineProperty(first, name, d);', 'Object.defineProperty(first, name, d);', RENEW],
  // 開關
  ['每次都問顯示卡', GFX, "wrapGl('isEnabled', c => (c in s.on ? s.on[c] : low.isEnabled(c)));", "wrapGl('isEnabled', c => low.isEnabled(c));", CAPS],
  ['打開沒記', GFX, "wrapGl('enable', c => { if (c in s.on) s.on[c] = true; low.enable(c); });", "wrapGl('enable', c => { low.enable(c); });", CAPS],
  ['關掉沒記', GFX, "wrapGl('disable', c => { if (c in s.on) s.on[c] = false; low.disable(c); });", "wrapGl('disable', c => { low.disable(c); });", CAPS],
  ['記了但沒真的打開', GFX, "wrapGl('enable', c => { if (c in s.on) s.on[c] = true; low.enable(c); });", "wrapGl('enable', c => { if (c in s.on) s.on[c] = true; else low.enable(c); });", CAPS],
  ['沒在記的也亂答', GFX, 'c => (c in s.on ? s.on[c] : low.isEnabled(c))', 'c => Boolean(s.on[c])', CAPS],
  ['換新環境時問到的是自己記的舊值', GFX, 'Boolean(low.isEnabled ? low.isEnabled(gl[k]) : gl.isEnabled?.(gl[k]))', 'Boolean(gl.isEnabled?.(gl[k]))', CAPS],
  // 畫質平衡器
  ['收到 0 還照做', LIGHT, 'on = want && amount() > 0 && lit;', 'on = want && lit;', BALANCED],
  ['沒有光也照跑（以前的寫法）', LIGHT, 'on = want && amount() > 0 && lit;', 'on = want && amount() > 0;', IDLE],
  ['一般混色的也當光', LIGHT, "'blendMode' in effect ? effect.blendMode === 2 : ", '', IDLE],
  ['不認得的當成沒有光', LIGHT, "effect.constructor.name !== 'EffectPrim'", 'false', IDLE],
  ['腳下那層也算', LIGHT, '!e.renderBeforeEntities && glows(e)', 'glows(e)', IDLE],
  ['演完的還算活著', LIGHT, 'if (e.needCleanUp) alive.delete(e); else if', 'if', IDLE],
  ['小圖的深度沒還', LIGHT, ' if (t.depth) gl.deleteRenderbuffer(t.depth);', '', BACK],
  ['小圖的畫布沒還', LIGHT, 'gl.deleteFramebuffer(t.fb); if (t.depth)', 'if (t.depth)', BACK],
  ['改尺寸時舊的沒還', LIGHT, 'const was = glState.fb; free();', 'const was = glState.fb;', BACK],
  ['換圖時沒還', LIGHT, 'clean(g) { settle(); free();', 'clean(g) { settle();', BACK],
  ['小圖沒先清', LIGHT, 'g.bindFramebuffer(g.FRAMEBUFFER, t.fb); g.clear(g.COLOR_BUFFER_BIT); ', 'g.bindFramebuffer(g.FRAMEBUFFER, t.fb); ', WIPE],
  ['重畫沒從全黑開始', LIGHT, 'gl.clearBufferfv(gl.COLOR, 0, DARK);', '', WIPE],
  ['第三塊沒從 1 開始', LIGHT, 'gl.clearBufferfv(gl.COLOR, 0, FULL);', '', WIPE],
  ['剪裁框沒關（只畫得到第三塊）', LIGHT, ' gl.disable(gl.SCISSOR_TEST);', '', WIPE],
  ['換圖沒清', LIGHT, 'alive.clear(); settle(); return fxFree', 'settle(); return fxFree', IDLE],
  ['光一沒就當格停（最後那張沒用完）', LIGHT, 'if (!half) lit = glowing();', 'lit = glowing();', IDLE],
  ['剛亮的那一格沒拍（合成到舊的光場）', LIGHT, 'half = on && !half;', 'half = !half;', IDLE],
  ['電腦也跟著開關', LIGHT, 'if (smooth) return true; ', '', IDLE],
  ['收到 0 就放掉、回來重配', LIGHT, 'if (!want) free(); return on;', 'if (!on) free(); return on;', BALANCED],
  ['特效沒了也不放', LIGHT, 'if (!want) free(); return on;', 'return on;', BALANCED],
  ['淡的時候照樣全亮', LIGHT, 'T ? gain.spill * amount() : 0, T ? gain.glow * amount() : 0', 'T ? gain.spill : 0, T ? gain.glow : 0', BALANCED],
];
// 技能光自己一個檔（odin-gfx-light.mjs），由 odin-gfx.mjs 載入：改壞它時，那一份 odin-gfx.mjs 要跟著載改壞的
registerHooks({ resolve(to, context, next) {
  const out = next(to, context), at = /[?&]mutant=(\d+)/.exec(context.parentURL ?? ''); return at && MUTANTS[Number(at[1])][1] === LIGHT && to === './' + LIGHT ? { ...out, url: `${out.url}?mutant=${at[1]}` } : out;
}, load(url, context, next) {
  const at = /[?&]mutant=(\d+)/.exec(url), out = next(url, context); if (!at || !url.includes('/' + MUTANTS[Number(at[1])][1])) return out;
  const [name, , from, to] = MUTANTS[Number(at[1])], source = String(out.source);
  if (source.split(from).length !== 2) throw new Error(`MUTATION_TOOL_ERROR ${name}：錨點 ${source.split(from).length - 1} 處`);
  return { ...out, source: source.replace(from, () => to) };
} });
const real = { gfx: await import(`${DASH}${GFX}`), swarm: await import(`${DASH}${SWARM}`), context: await loadContext() };

test('每一種故意改壞都被抓到', { timeout: 600000 }, async () => {
  const alive = [];
  for (const [i, [name, file, , , check]] of MUTANTS.entries()) {
    const broken = await import(`${DASH}${file === LIGHT ? GFX : file}?mutant=${i}`); let why = null;
    try { await CHECKS[check]({ ...real, [PART[file]]: broken }); } catch (error) { why = String(error.message).split('\n')[0]; }
    console.log(`${why === null ? '存活' : '抓到'}｜${name}｜${check.slice(0, 24)}｜${(why ?? '').slice(0, 110)}`); if (why === null) alive.push(name);
  }
  assert.deepEqual(alive, [], `${MUTANTS.length} 種`);
});
