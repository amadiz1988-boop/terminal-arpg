// G8L-211 怪群開得起來：每條規則故意改壞一次，對應的檢查必須紅（lib/swarm-ready-checks.mjs、技能光的新算法 lib/light-late-checks.mjs；兩種算法共用的程式，兩邊都要紅）。改壞的那份只在記憶體（registerHooks，同一個檔加 ?mutant=n 載成另一份），不寫產品檔。
// 錨點不是恰好一處＝工具錯誤，直接紅。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { LATE } from './lib/light-late-checks.mjs';
import { CHECKS as BASE, loadContext } from './lib/swarm-ready-checks.mjs';

const CHECKS = { ...BASE, ...LATE }, GFX = 'odin-gfx.mjs', LIGHT = 'odin-gfx-light.mjs', SWARM = 'odin-mob-swarm.mjs', CTX = 'odin-rbl-context.mjs', PART = { [GFX]: 'gfx', [LIGHT]: 'gfx', [SWARM]: 'swarm', [CTX]: 'context' }, DASH = '../ops/ro-stack/dashboard/';
const find = start => { const name = Object.keys(CHECKS).find(k => k.startsWith(start)); assert.ok(name, start); return name; }, both = name => [name, '新' + name];
const COUNT = find('技能光：換畫布'), SAME = find('技能光：補畫的筆'), OFFSCREEN = find('技能光：畫到自己離屏'), DYING = find('技能光：這一格剛演完'), NOW = find('技能光：沒更新光場'), SUPER = find('技能光：子類別'), FADE = find('技能光：每畫一次就往前'), THROWS = find('技能光：特效自己丟錯'),
  LEFT = find('技能光：用完不在'), CAPS = find('開關'), BALANCED = find('技能光：畫質平衡器'), IDLE = find('技能光：沒有會發光'), WIPE = find('技能光：小圖整張'), RENEW = find('換新繪圖環境：每個呼叫'), SKIN = find('換新繪圖環境：爆擊底圖'), GUARD = find('換新繪圖環境：字樣重載時'), DEAD = find('技能光：最後畫的那個特效'), FEWER = find('少送指令'), SWITCH = find('技能光：新舊算法'), BACK = find('技能光：小圖（貼圖'),
  [ONE_GO, REDRAW, SPRITES, WALL, TWICE, FEW, OWED, WIPE2] = ['場景畫到一半', '重畫的筆', '一次送一批的', '牆和角色', '同一個特效混色', '重畫時少送', '這一格場景畫完了', '小圖整張'].map(k => find('新技能光：' + k)); // 新算法自己的規則

// [改壞什麼, 檔, 原文, 換成, 必須紅的檢查（幾條就要每條都紅）]
const AGAIN = find('同一個參數'), ENDED = find('開機收尾');
const MUTANTS = [
  // 技能光（舊算法：場景中途拍前後兩張）
  ['每畫一個特效就補一筆（以前的寫法）', LIGHT, 'calls.push([f, this, args, this.initialAlpha]); nested = true;\n    try { return f.apply(this, args); } finally { nested = false; }', 'const out = f.apply(this, args); if (targets && glState.fb !== targets.glow.fb) { const was = glState.fb; gl.bindFramebuffer(gl.FRAMEBUFFER, targets.glow.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, was); } calls.push([f, this, args]); return out;', COUNT],
  ['沒有補畫', LIGHT, 'replay(list, (f, i, a) =>', '[].map((f, i, a) =>', COUNT],
  ['連光也補（光全部被消掉）', LIGHT, '!(gl.isEnabled(gl.BLEND) && glState.blend[1] === gl.ONE)) f.apply', 'true) f.apply', SAME],
  ['只看混色因子、不看混色開沒開', LIGHT, '!(gl.isEnabled(gl.BLEND) && glState.blend[1] === gl.ONE)) f.apply', 'glState.blend[1] !== gl.ONE) f.apply', SAME],
  ['補畫用整張畫布的大小', LIGHT, 'gl.bindFramebuffer(gl.FRAMEBUFFER, before.fb); gl.viewport(0, 0, before.w, before.h);', 'gl.bindFramebuffer(gl.FRAMEBUFFER, before.fb);', SAME],
  ['drawElements 的沒補', LIGHT, 'if (i < 2 && glState.fb === before.fb', 'if (i < 1 && glState.fb === before.fb', SAME],
  ['離屏的也再畫一次', LIGHT, 'if (i < 2 && glState.fb === before.fb && !(', 'if (i < 2 && !(', OFFSCREEN],
  ['instanced 的也補', LIGHT, 'if (i < 2 && glState.fb === before.fb', 'if (glState.fb === before.fb', OFFSCREEN],
  ['丟錯之後還在記', LIGHT, 'try { r = paint(); } finally { list = calls; calls = null; }', 'r = paint(); list = calls; calls = null;', THROWS],
  ['丟錯之後該放的沒放', LIGHT, '} finally { settle(); }\n    const buffer', '} finally { /* */ }\n    const buffer', THROWS],
  ['刪掉的頂點緩衝沒記（以前的寫法：還原時綁已經刪掉的）', GFX, "wrapGl('deleteBuffer', b => { if (b && s.buffer === b) s.buffer = null; low.deleteBuffer(b); });", "wrapGl('deleteBuffer', b => { low.deleteBuffer(b); });", DEAD],
  ['還沒放完就先看要還原哪個', LIGHT, '    } finally { settle(); }\n    const buffer = glState.buffer;', '      after.was = glState.buffer; } finally { settle(); }\n    const buffer = after.was;', DEAD],
  ['一律解除綁定', LIGHT, 'gl.bindBuffer(gl.ARRAY_BUFFER, buffer);', 'gl.bindBuffer(gl.ARRAY_BUFFER, null);', DEAD],
  ['快照沒先清', LIGHT, 'gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.clear(gl.COLOR_BUFFER_BIT); ', 'gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); ', WIPE],
  ['補畫前把底清掉', LIGHT, 'gl.bindFramebuffer(gl.FRAMEBUFFER, before.fb); gl.viewport(', 'gl.bindFramebuffer(gl.FRAMEBUFFER, before.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(', WIPE],
  // 技能光（兩種算法共用的）
  ['順序反過來', LIGHT, 'for (const [f, self, args, fade] of list) {', 'for (const [f, self, args, fade] of list.reverse()) {', [SAME, REDRAW]],
  ['沒記前置設定', LIGHT, "wrap(C, 'beforeRender', noted); ", '', [SAME, REDRAW]],
  ['沒記收尾設定', LIGHT, "wrap(C, 'afterRender', noted); ", '', [SAME, REDRAW]],
  ['演完的當場就放（再畫時貼圖已經沒了）', LIGHT, "wrap(C.prototype, 'free', later); ", '', both(DYING)],
  ['類別的著色器當場就放', LIGHT, "wrap(C, 'free', later); }", '}', both(DYING)],
  ['晚一步放的從來沒放', LIGHT, 'for (const [f, self, args] of owed.splice(0)) f.apply(self, args);', '', both(DYING)],
  ['放了沒清單（下一次再放一遍）', LIGHT, 'of owed.splice(0)) f.apply', 'of owed) f.apply', both(DYING)],
  ['沒在記的時候也晚一步放', LIGHT, 'if (!calls && !shot) return f.apply(this, args); owed.push', 'owed.push', both(NOW)],
  ['再畫前沒退回淡入值（氣功彈淡入快 1.5 倍）', LIGHT, 'if (fade !== undefined) self.initialAlpha = fade; ', '', both(FADE)],
  ['沒有淡入值的也塞一個', LIGHT, 'if (fade !== undefined) self.initialAlpha = fade; ', 'self.initialAlpha = 0; ', both(FADE)],
  ['super.render 也記一次', LIGHT, 'if (!calls || nested) return f.apply', 'if (!calls) return f.apply', both(SUPER)],
  ['每加一個特效就多包一層', LIGHT, 'if (C && C !== Object && !known.has(C)) { known.add(C);', 'if (C && C !== Object) {', both(SUPER)],
  ['再畫完顯示卡方法沒還', LIGHT, 'DRAWS.forEach((k, i) => { gl[k] = own[i]; });', '', both(LEFT)],
  ['還成原生的（換環境後全黑）', LIGHT, 'DRAWS.forEach((k, i) => { gl[k] = own[i]; });', 'DRAWS.forEach(k => { gl[k] = Object.getPrototypeOf(gl)[k]; });', both(LEFT)],
  ['小圖的畫布沒還', LIGHT, 'gl.deleteFramebuffer(t.fb); if (t.depth)', 'if (t.depth)', BACK],
  ['改尺寸時舊的沒還', LIGHT, 'const was = glState.fb; free();', 'const was = glState.fb;', BACK],
  ['換圖時沒還', LIGHT, 'clean(g) { settle(); free();', 'clean(g) { settle();', BACK],
  ['模糊沒先清', LIGHT, 'g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.clear(g.COLOR_BUFFER_BIT); ', 'g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); ', [WIPE, WIPE2]],
  ['算亮度沒先清（舊）', LIGHT, 'gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);\n    gl.useProgram(emitP)', 'gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);\n    gl.useProgram(emitP)', WIPE],
  // 技能光（新算法，FPS-10）
  ['場景中途就重畫（以前的寫法：整張存出去再讀回來）', LIGHT, 'shot = { fb, calls, test, mask }; return r;', 'shot = { fb, calls, test, mask }; const was = glState.fb; gl.bindFramebuffer(gl.FRAMEBUFFER, targets?.light.fb ?? null); gl.bindFramebuffer(gl.FRAMEBUFFER, was); return r;', ONE_GO],
  ['沒有重畫', LIGHT, 'redraw(shot, T.light);', '', ONE_GO],
  ['光也畫進「原來」（光全部不見）', LIGHT, 'under = i < 2 && D !== gl.ONE', 'under = i < 2', REDRAW],
  ['煙沒畫進「原來」（普隆德拉煙囪一大團白）', LIGHT, 'under = i < 2 && D !== gl.ONE', 'under = false', REDRAW],
  ['只看混色因子、不看混色開沒開（新）', LIGHT, 'D = mixed ? d : gl.ZERO', 'D = d', REDRAW],
  ['三塊疊在一起', LIGHT, 'gl.viewport(at * w, 0, w, t.h);', 'gl.viewport(0, 0, w, t.h);', REDRAW],
  ['瀑布水珠不算光', LIGHT, 'under = i < 2 && D !== gl.ONE', 'under = D !== gl.ONE', SPRITES],
  ['.str 疊加層少那一份（復活、光榮…變暗）', LIGHT, 'if (!back) put(f, args, 2, gl.ZERO, D, SA, DA);', 'if (!back) put(f, args, 2, gl.ZERO, solid(D), SA, DA);', SPRITES],
  ['倒著畫的那次少一份', LIGHT, 'if (back) put(f, args, 2, gl.ZERO, D, SA, DA);', 'if (back) put(f, args, 2, gl.ZERO, solid(D), SA, DA);', SPRITES],
  ['場景那塊也照透明度算', LIGHT, 'solid = f => (f === gl.DST_ALPHA ? gl.ONE : ', 'solid = f => (', SPRITES],
  ['來源因子的透明度沒換成場景的', LIGHT, 'if (back) put(f, args, 0, solid(S),', 'if (back) put(f, args, 0, S,', SPRITES],
  ['透明度沒照以前的走', LIGHT, 'put(f, args, 1, S, D, SA, DA);', 'put(f, args, 1, S, D, gl.ZERO, gl.ONE);', SPRITES],
  ['離屏的也再畫一次（新）', LIGHT, 'if (glState.fb !== t.fb) return;', '', SPRITES],
  ['光穿牆（沒搬深度）', LIGHT, 'gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, w, t.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);', '', WALL],
  ['「原來」那兩塊也看深度', LIGHT, 'if (deep) gl.disable(gl.DEPTH_TEST); ', '', WALL],
  ['看深度的開關沒還回去', LIGHT, ' if (deep) gl.enable(gl.DEPTH_TEST);', '', WALL],
  ['深度格式固定 16（搬不過去）', LIGHT, 'PostProcess.depthFormat?.(fb) ?? gl.DEPTH_COMPONENT16', 'gl.DEPTH_COMPONENT16', WALL],
  ['每次都重配深度', LIGHT, 'if (t.format !== format) {', 'if (true) {', WALL],
  ['沒說還要用深度（場景畫完就被丟）', LIGHT, '.push(() => shot !== null);', '.push(() => false);', WALL],
  ['搬完深度又綁回場景（小圖拆成兩趟：先存出去再讀回來）', LIGHT, 'gl.DEPTH_BUFFER_BIT, gl.NEAREST);', 'gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);', WALL],
  ['小圖的深度留著', LIGHT, 'if (glState.fb === t.fb) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);', '', WALL],
  ['用到上一塊換過的混色', LIGHT, 'const mixed = gl.isEnabled(gl.BLEND), S =', '[s, d, sa, da] = glState.blend; const mixed = gl.isEnabled(gl.BLEND), S =', TWICE],
  ['沒開混色的畫完沒關回去', LIGHT, ' if (!mixed) gl.disable(gl.BLEND);', '', TWICE],
  ['位置沒變照送', LIGHT, 'if (v[0] !== at * w || v[1] !== 0 || v[2] !== w || v[3] !== t.h) gl.viewport', 'gl.viewport', FEW],
  ['混色沒變照送', LIGHT, 'if (m[0] !== a || m[1] !== b || m[2] !== c || m[3] !== e) blendFuncSeparate', 'blendFuncSeparate', FEW],
  ['每一筆都從第①塊開始', LIGHT, 'back = under && glState.viewport[0] === 2 * w', 'back = false', FEW],
  ['重畫完混色的那一層沒拿掉（之後場景的混色都送不出去）', LIGHT, 'Object.assign(gl, { blendFunc, blendFuncSeparate });', '', FEW],
  ['場景一畫完就放（重畫之前）', LIGHT, 'if (!calls && !shot) return f.apply(this, args);', 'if (!calls) return f.apply(this, args);', OWED],
  ['沒輪到後製就一直欠著', LIGHT, 'if (shot) settle(); if (mode.late', 'if (mode.late', OWED],
  ['換圖時欠的沒放', LIGHT, 'alive.clear(); settle(); return fxFree', 'alive.clear(); return fxFree', OWED],
  ['丟錯之後還在記（新）', LIGHT, 'finally { calls = null; if (!shot) settle(); }', 'finally { if (!shot) settle(); }', '新' + THROWS],
  ['丟錯之後該放的沒放（新）', LIGHT, 'finally { calls = null; if (!shot) settle(); }', 'finally { calls = null; }', '新' + THROWS],
  ['小圖的深度沒還', LIGHT, ' if (t.depth) gl.deleteRenderbuffer(t.depth);', '', BACK],
  ['重畫沒從全黑開始', LIGHT, 'gl.clearBufferfv(gl.COLOR, 0, DARK);', '', WIPE2],
  ['第三塊沒從 1 開始', LIGHT, 'gl.clearBufferfv(gl.COLOR, 0, FULL);', '', WIPE2],
  ['剪裁框沒關（只畫得到第三塊）', LIGHT, ' gl.disable(gl.SCISSOR_TEST);', '', WIPE2],
  ['算亮度沒先清（新）', LIGHT, 'gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);\n    gl.useProgram(lateP)', 'gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);\n    gl.useProgram(lateP)', WIPE2],
  // 新舊怎麼換
  ['預設就開新的（手機還沒量贏）', LIGHT, "return q === 'new';", "return q !== 'old';", SWITCH],
  ['網址換了沒記住', LIGHT, "store.setItem('g8l-light', q); else", '; else', SWITCH],
  ['執行中切了沒換', LIGHT, 'if (mode.late !== now) {', 'if (false) {', SWITCH],
  ['切了小圖沒重配', LIGHT, 'now = mode.late; free(); half = true;', 'now = mode.late; half = true;', SWITCH],
  ['切了要等一格才亮', LIGHT, 'now = mode.late; free(); half = true;', 'now = mode.late; free();', SWITCH],
  ['一格的中間就換', LIGHT, 'if (!now) return midway(fb, paint);', 'if (!mode.late) return midway(fb, paint);', SWITCH],
  // 少送指令（FPS-10）
  ['深度遮罩照舊每次送', GFX, 'gl.depthMask = m => { s.depthMask = m; late = true; };', 'gl.depthMask = m => { s.depthMask = sent = m; low.depthMask(m); };', FEWER],
  ...[["drawArrays', (mode, first, n) => { "], ["drawElements', (mode, n, type, at) => { "], ["drawArraysInstanced', (mode, first, n, k) => { "], ["drawElementsInstanced', (mode, n, type, at, k) => { "], ["clearBufferfi', (what, i, depth, stencil) => { "]].map(([k]) => [k.split("'")[0] + ' 前沒送深度遮罩', GFX, k + 'flush(); ', k, FEWER]),
  ['清深度前沒送', GFX, 'if (bits & gl.DEPTH_BUFFER_BIT) flush(); ', '', FEWER],
  ['單清深度前沒送', GFX, 'if (what === gl.DEPTH) flush(); ', '', FEWER],
  ['只清顏色也送', GFX, 'if (bits & gl.DEPTH_BUFFER_BIT) flush(); ', 'flush(); ', FEWER],
  ['換了環境，舊的記錄沒作廢（各模組重建時漏送）', GFX, 'if (f === fn) forget();', '', FEWER],
  ...[['深度遮罩送過的', 'sent = at = bare = null;', 'at = bare = null;'], ['貼圖單元', 'sent = at = bare = null;', 'sent = bare = null;'], ['綁哪組頂點', 'sent = at = bare = null;', 'sent = at = null;'], ['欠著的深度遮罩', 'late = mixed = false;', 'mixed = false;'], ['混色', 'late = mixed = false;', 'late = false;'], ['開了哪幾欄', 'late = mixed = false; attr.length = 0;', 'late = mixed = false;'], ['綁了哪些貼圖', ' s.tex2d?.clear();', '']].map(([what, from, to]) => ['換了環境，舊的沒作廢：' + what, GFX, from, to, FEWER]),
  ['重查時欠著的深度遮罩不見了', GFX, 'const reread = () => { flush();', 'const reread = () => { late = false;', FEWER],
  ['綁著別組頂點時也照平常那份省（開）', GFX, 'if (bare) { if (attr[i] === true) return; attr[i] = true; }', 'if (attr[i] === true) return; attr[i] = true;', FEWER],
  ['綁著別組頂點時也照平常那份省（關）', GFX, 'if (bare) { if (attr[i] === false) return; attr[i] = false; }', 'if (attr[i] === false) return; attr[i] = false;', FEWER],
  ['換組頂點沒記', GFX, 's.vao = v; bare = !v;', 's.vao = v;', FEWER],
  ['貼圖不分單元', GFX, 'if (s.tex2d.get(at) === tex) return;', 'if ([...s.tex2d.values()].includes(tex)) return;', FEWER],
  ['別種貼圖也當 2D 記', GFX, 'if (t === gl.TEXTURE_2D) { if (s.tex2d', 'if (true) { if (s.tex2d', FEWER],
  ['刪掉的貼圖記成沒綁（其實可能還綁著別張）', GFX, 's.tex2d.delete(u); low.deleteTexture', 's.tex2d.set(u, null); low.deleteTexture', FEWER],
  ['貼圖單元照送', GFX, 'if (at === u) return; ', '', FEWER],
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
  ['收到 0 還照做', LIGHT, 'on = want && amount() > 0 && lit;', 'on = want && lit;', both(BALANCED)],
  ['沒有光也照跑（以前的寫法）', LIGHT, 'on = want && amount() > 0 && lit;', 'on = want && amount() > 0;', both(IDLE)],
  ['一般混色的也當光', LIGHT, "'blendMode' in effect ? effect.blendMode === 2 : ", '', both(IDLE)],
  ['不認得的當成沒有光', LIGHT, "effect.constructor.name !== 'EffectPrim'", 'false', both(IDLE)],
  ['腳下那層也算', LIGHT, '!e.renderBeforeEntities && glows(e)', 'glows(e)', both(IDLE)],
  ['演完的還算活著', LIGHT, 'if (e.needCleanUp) alive.delete(e); else if', 'if', both(IDLE)],
  ['換圖沒清', LIGHT, 'alive.clear(); settle(); return fxFree', 'settle(); return fxFree', both(IDLE)],
  ['光一沒就當格停（最後那張沒用完）', LIGHT, 'if (!half) lit = glowing();', 'lit = glowing();', both(IDLE)],
  ['剛亮的那一格沒拍（合成到舊的光場）', LIGHT, 'half = on && !half;', 'half = !half;', both(IDLE)],
  ['電腦也跟著開關', LIGHT, 'if (smooth) return true; ', '', both(IDLE)],
  ['收到 0 就放掉、回來重配', LIGHT, 'if (!want) free(); return on;', 'if (!on) free(); return on;', both(BALANCED)],
  ['特效沒了也不放', LIGHT, 'if (!want) free(); return on;', 'return on;', both(BALANCED)],
  ['淡的時候照樣全亮', LIGHT, 'T ? gain.spill * amount() : 0, T ? gain.glow * amount() : 0', 'T ? gain.spill : 0, T ? gain.glow : 0', both(BALANCED)],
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
    const query = `?mutant=${i}`, broken = await import(`${DASH}${file === LIGHT ? GFX : file}${query}`);
    for (const rule of [check].flat()) { // mutant：規則自己要再載 odin-gfx-light.mjs 時，載同一份改壞的
      let why = null; try { await CHECKS[rule]({ ...real, [PART[file]]: file === LIGHT ? { ...broken, mutant: query } : broken }); } catch (error) { why = String(error.message).split('\n')[0]; }
      console.log(`${why === null ? '存活' : '抓到'}｜${name}｜${rule.slice(0, 24)}｜${(why ?? '').slice(0, 110)}`); if (why === null) alive.push(`${name}（${rule.slice(0, 20)}）`);
    }
  }
  assert.deepEqual(alive, [], `${MUTANTS.length} 種`);
});
