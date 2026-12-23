// G8L-211 怪群開得起來：每條規則故意改壞一次，對應的檢查必須紅（lib/swarm-ready-checks.mjs）。改壞的那份只在記憶體（registerHooks，同一個檔加 ?mutant=n 載成另一份），不寫產品檔。
// 錨點不是恰好一處＝工具錯誤，直接紅。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { CHECKS, loadContext } from './lib/swarm-ready-checks.mjs';

const GFX = 'odin-gfx.mjs', SWARM = 'odin-mob-swarm.mjs', CTX = 'odin-rbl-context.mjs', PART = { [GFX]: 'gfx', [SWARM]: 'swarm', [CTX]: 'context' }, DASH = '../ops/ro-stack/dashboard/';
const find = start => { const name = Object.keys(CHECKS).find(k => k.startsWith(start)); assert.ok(name, start); return name; };
const COUNT = find('技能光：換畫布'), SAME = find('技能光：補畫的筆'), OFFSCREEN = find('技能光：畫到自己離屏'), DYING = find('技能光：這一格剛演完'), NOW = find('技能光：沒更新光場'), SUPER = find('技能光：子類別'), FADE = find('技能光：每畫一次就往前'), THROWS = find('技能光：特效自己丟錯'),
  LEFT = find('技能光：用完不在'), CAPS = find('開關'), BALANCED = find('技能光：畫質平衡器'), IDLE = find('技能光：沒有會發光'), WIPE = find('技能光：小圖整張'), RENEW = find('換新繪圖環境：每個呼叫'), SKIN = find('換新繪圖環境：爆擊底圖'), GUARD = find('換新繪圖環境：字樣重載時'), DEAD = find('技能光：最後畫的那個特效');

// [改壞什麼, 檔, 原文, 換成, 必須紅的檢查]
const AGAIN = find('同一個參數'), ENDED = find('開機收尾');
const MUTANTS = [
  // 技能光
  ['每畫一個特效就補一筆（以前的寫法）', GFX, 'calls.push([f, this, args, this.initialAlpha]); nested = true;\n    try { return f.apply(this, args); } finally { nested = false; }', 'const out = f.apply(this, args); if (targets && glState.fb !== targets.before.fb) { const was = glState.fb; gl.bindFramebuffer(gl.FRAMEBUFFER, targets.before.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, was); } calls.push([f, this, args]); return out;', COUNT],
  ['沒有補畫', GFX, 'snap(fb, T.after); redraw(drawn, T.before);', 'snap(fb, T.after);', COUNT],
  ['連光也補（光全部被消掉）', GFX, '!(gl.isEnabled(gl.BLEND) && glState.blend[1] === gl.ONE)) draw.apply', 'true) draw.apply', SAME],
  ['只看混色因子、不看混色開沒開', GFX, '!(gl.isEnabled(gl.BLEND) && glState.blend[1] === gl.ONE)) draw.apply', 'glState.blend[1] !== gl.ONE) draw.apply', SAME],
  ['補畫用整張畫布的大小', GFX, 'gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, t.w, t.h);\n    const own', 'gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);\n    const own', SAME],
  ['順序反過來', GFX, 'for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); } } finally { DRAWS', 'for (const [f, self, args, fade] of list.reverse()) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); } } finally { DRAWS', SAME],
  ['沒記前置設定', GFX, "wrap(C, 'beforeRender', noted); ", '', SAME],
  ['沒記收尾設定', GFX, "wrap(C, 'afterRender', noted); ", '', SAME],
  ['drawElements 的沒補', GFX, 'if (i < 2 && glState.fb', 'if (i < 1 && glState.fb', SAME],
  ['離屏的也再畫一次', GFX, 'if (i < 2 && glState.fb === t.fb && !(', 'if (i < 2 && !(', OFFSCREEN],
  ['instanced 的也補', GFX, 'if (i < 2 && glState.fb', 'if (glState.fb', OFFSCREEN],
  ['演完的當場就放（補畫時貼圖已經沒了）', GFX, "wrap(C.prototype, 'free', later); ", '', DYING],
  ['類別的著色器當場就放', GFX, "wrap(C, 'free', later); }", '}', DYING],
  ['晚一步放的從來沒放', GFX, 'for (const [f, self, args] of late.splice(0)) f.apply(self, args); }', '}', DYING],
  ['放了沒清單（下一次再放一遍）', GFX, 'of late.splice(0)) f.apply', 'of late) f.apply', DYING],
  ['沒在記的時候也晚一步放', GFX, 'alive.delete(this); if (!calls) return f.apply(this, args); late.push', 'alive.delete(this); late.push', NOW],
  ['補畫前沒退回淡入值（氣功彈淡入快 1.5 倍）', GFX, 'if (fade !== undefined) self.initialAlpha = fade; ', '', FADE],
  ['沒有淡入值的也塞一個', GFX, 'if (fade !== undefined) self.initialAlpha = fade; ', 'self.initialAlpha = 0; ', FADE],
  ['super.render 也記一次', GFX, 'if (!calls || nested) return f.apply', 'if (!calls) return f.apply', SUPER],
  ['每加一個特效就多包一層', GFX, 'if (C && C !== Object && !known.has(C)) { known.add(C);', 'if (C && C !== Object) {', SUPER],
  ['丟錯之後還在記', GFX, 'try { r = fxRender.apply(this, arguments); } finally { drawn = calls; calls = null; }', 'r = fxRender.apply(this, arguments); drawn = calls; calls = null;', THROWS],
  ['丟錯之後顯示卡方法沒還', GFX, 'try { for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); } } finally { DRAWS.forEach((k, i) => { if (own[i]) Object.defineProperty(gl, k, own[i]); else delete gl[k]; }); }', 'for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); }', LEFT],
  ['還的時候存成 gl 自己的方法（換環境後全黑）', GFX, 'if (own[i]) Object.defineProperty(gl, k, own[i]); else delete gl[k];', 'const n = own[i]?.value; delete gl[k]; gl[k] = n ?? gl[k];', LEFT],
  ['刪掉的頂點緩衝沒記（以前的寫法：還原時綁已經刪掉的）', GFX, "wrapGl('deleteBuffer', b => { if (b && s.buffer === b) s.buffer = null; low.deleteBuffer(b); });", "wrapGl('deleteBuffer', b => { low.deleteBuffer(b); });", DEAD],
  ['還沒放完就先看要還原哪個', GFX, 'redraw(drawn, T.before);\n    } finally { for (const [f, self, args] of late.splice(0)) f.apply(self, args); }\n    const buffer = glState.buffer;', 'redraw(drawn, T.before); after.was = glState.buffer;\n    } finally { for (const [f, self, args] of late.splice(0)) f.apply(self, args); }\n    const buffer = after.was;', DEAD],
  ['一律解除綁定', GFX, 'gl.bindBuffer(gl.ARRAY_BUFFER, buffer);', 'gl.bindBuffer(gl.ARRAY_BUFFER, null);', DEAD],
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
  ['收到 0 還照做', GFX, 'on = want && amount() > 0 && lit;', 'on = want && lit;', BALANCED],
  ['沒有光也照跑（以前的寫法）', GFX, 'on = want && amount() > 0 && lit;', 'on = want && amount() > 0;', IDLE],
  ['一般混色的也當光', GFX, "'blendMode' in effect ? effect.blendMode === 2 : ", '', IDLE],
  ['不認得的當成沒有光', GFX, "effect.constructor.name !== 'EffectPrim'", 'false', IDLE],
  ['腳下那層也算', GFX, '!e.renderBeforeEntities && glows(e)', 'glows(e)', IDLE],
  ['演完的還算活著', GFX, 'if (e.needCleanUp) alive.delete(e); else if', 'if', IDLE],
  ['快照沒先清', GFX, 'gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.clear(gl.COLOR_BUFFER_BIT); ', 'gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); ', WIPE],
  ['模糊沒先清', GFX, 'g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.clear(g.COLOR_BUFFER_BIT); ', 'g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); ', WIPE],
  ['補畫前把底清掉', GFX, 'gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, t.w, t.h);\n    const own', 'gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(0, 0, t.w, t.h);\n    const own', WIPE],
  ['換圖沒清', GFX, 'alive.clear(); return fxFree', 'return fxFree', IDLE],
  ['光一沒就當格停（最後那張沒用完）', GFX, 'if (!half) lit = glowing();', 'lit = glowing();', IDLE],
  ['剛亮的那一格沒拍（合成到舊的光場）', GFX, 'half = on && !half;', 'half = !half;', IDLE],
  ['電腦也跟著開關', GFX, 'if (smooth) return true; ', '', IDLE],
  ['收到 0 就放掉、回來重配', GFX, 'if (!want) free(); return on;', 'if (!on) free(); return on;', BALANCED],
  ['特效沒了也不放', GFX, 'if (!want) free(); return on;', 'return on;', BALANCED],
  ['淡的時候照樣全亮', GFX, 'T ? GFX.spill * amount() : 0, T ? GFX.glow * amount() : 0', 'T ? GFX.spill : 0, T ? GFX.glow : 0', BALANCED],
];
registerHooks({ load(url, context, next) {
  const at = /[?&]mutant=(\d+)/.exec(url), out = next(url, context); if (!at) return out;
  const [name, , from, to] = MUTANTS[Number(at[1])], source = String(out.source);
  if (source.split(from).length !== 2) throw new Error(`MUTATION_TOOL_ERROR ${name}：錨點 ${source.split(from).length - 1} 處`);
  return { ...out, source: source.replace(from, () => to) };
} });
const real = { gfx: await import(`${DASH}${GFX}`), swarm: await import(`${DASH}${SWARM}`), context: await loadContext() };

test('每一種故意改壞都被抓到', { timeout: 600000 }, async () => {
  const alive = [];
  for (const [i, [name, file, , , check]] of MUTANTS.entries()) {
    const broken = await import(`${DASH}${file}?mutant=${i}`); let why = null;
    try { await CHECKS[check]({ ...real, [PART[file]]: broken }); } catch (error) { why = String(error.message).split('\n')[0]; }
    console.log(`${why === null ? '存活' : '抓到'}｜${name}｜${check.slice(0, 24)}｜${(why ?? '').slice(0, 110)}`); if (why === null) alive.push(name);
  }
  assert.deepEqual(alive, [], `${MUTANTS.length} 種`);
});
