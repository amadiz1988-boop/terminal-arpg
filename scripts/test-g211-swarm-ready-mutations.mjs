// G8L-211 怪群開得起來：每條規則故意改壞一次，對應的檢查必須紅（lib/swarm-ready-checks.mjs）。改壞的那份只在記憶體（registerHooks，同一個檔加 ?mutant=n 載成另一份），不寫產品檔。
// 錨點不是恰好一處＝工具錯誤，直接紅。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { CHECKS, loadContext } from './lib/swarm-ready-checks.mjs';

const GFX = 'odin-gfx.mjs', SWARM = 'odin-mob-swarm.mjs', CTX = 'odin-rbl-context.mjs', PART = { [GFX]: 'gfx', [SWARM]: 'swarm', [CTX]: 'context' }, DASH = '../ops/ro-stack/dashboard/';
const find = start => { const name = Object.keys(CHECKS).find(k => k.startsWith(start)); assert.ok(name, start); return name; };
const COUNT = find('技能光：換畫布'), SAME = find('技能光：補畫的筆'), OFFSCREEN = find('技能光：畫到自己離屏'), DYING = find('技能光：這一格剛演完'), NOW = find('技能光：沒更新光場'), SUPER = find('技能光：子類別'), FADE = find('技能光：每畫一次就往前'), THROWS = find('技能光：特效自己丟錯'),
  LEFT = find('技能光：用完不在'), CAPS = find('開關'), CRAWL = find('畫面增強：穩定慢格'), DRAG = find('畫面增強：斷續卡頓'), PEEK = find('畫面增強：畫面看得見'), RAN = find('畫面增強：進圖後還沒順過'), BACK = find('畫面增強：先收的要還'), ONCE = find('畫面增強：一次偶發'), AWAY = find('畫面增強：切到背景'), MOBS = find('怪群上限：穩定慢格'), MOBS_AWAY = find('怪群上限：切到背景'), RENEW = find('換新繪圖環境：每個呼叫'), SKIN = find('換新繪圖環境：爆擊底圖'), GUARD = find('換新繪圖環境：字樣重載時'), DEAD = find('技能光：最後畫的那個特效');

// [改壞什麼, 檔, 原文, 換成, 必須紅的檢查]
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
  ['沒在記的時候也晚一步放', GFX, 'const later = f => function (...args) { if (!calls) return f.apply(this, args); late.push', 'const later = f => function (...args) { late.push', NOW],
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
  ['字樣一套都沒重載（以前的寫法：原廠那圈還有版本判斷）', CTX, '  PacketVer.value = 20220821;\n', '', SKIN],
  ['字樣重載丟錯就整個停掉', CTX, "try { reloadDamage(gl); } catch (error) { console.error('damage glyphs not reloaded', error); }", 'reloadDamage(gl);', GUARD],
  ['字樣重載丟錯不留紀錄', CTX, "catch (error) { console.error('damage glyphs not reloaded', error); }", 'catch { /* */ }', GUARD],
  ['四套字型都重載（別套的檔我們沒有）', CTX, 'if (sets++ === 0) getFiles.apply(Client, args);', 'getFiles.apply(Client, args);', SKIN],
  ['版本沒還原', CTX, '    PacketVer.value = version;\n', '', SKIN],
  ['讀檔沒還原', CTX, '  } finally {\n    Client.getFiles = getFiles;\n', '  } finally {\n', SKIN],
  ['設定沒還原', CTX, '    Configs.set(key, was);\n    PacketVer.value = version;', '    Configs.set(key, !was);\n    PacketVer.value = version;', SKIN],
  ['gl 上留著的原生方法沒換掉（以前的寫法，全黑）', CTX, 'if (!now || (now.value && now.value === proto[name])) Object.defineProperty(first, name, d);', 'if (!now) Object.defineProperty(first, name, d);', RENEW],
  ['拆掉的沒裝回', CTX, 'if (!now || (now.value && now.value === proto[name])) Object.defineProperty(first, name, d);', 'if (now?.value && now.value === proto[name]) Object.defineProperty(first, name, d);', RENEW],
  ['連別人包的那層也蓋掉', CTX, 'if (!now || (now.value && now.value === proto[name])) Object.defineProperty(first, name, d);', 'Object.defineProperty(first, name, d);', RENEW],
  // 開關
  ['每次都問顯示卡', GFX, "wrapGl('isEnabled', c => (c in s.on ? s.on[c] : low.isEnabled(c)));", "wrapGl('isEnabled', c => low.isEnabled(c));", CAPS],
  ['打開沒記', GFX, "wrapGl('enable', c => { if (c in s.on) s.on[c] = true; low.enable(c); });", "wrapGl('enable', c => { low.enable(c); });", CAPS],
  ['關掉沒記', GFX, "wrapGl('disable', c => { if (c in s.on) s.on[c] = false; low.disable(c); });", "wrapGl('disable', c => { low.disable(c); });", CAPS],
  ['記了但沒真的打開', GFX, "wrapGl('enable', c => { if (c in s.on) s.on[c] = true; low.enable(c); });", "wrapGl('enable', c => { if (c in s.on) s.on[c] = true; else low.enable(c); });", CAPS],
  ['沒在記的也亂答', GFX, 'c => (c in s.on ? s.on[c] : low.isEnabled(c))', 'c => Boolean(s.on[c])', CAPS],
  ['換新環境時問到的是自己記的舊值', GFX, 'Boolean(low.isEnabled ? low.isEnabled(gl[k]) : gl.isEnabled?.(gl[k]))', 'Boolean(gl.isEnabled?.(gl[k]))', CAPS],
  // 畫面增強的降級
  ['超過 1 秒就當成切背景（以前的寫法）', GFX, 'if (away) { away = false; hold(); }', 'if (away || (last && t - last >= 1000)) { away = false; hold(); }', CRAWL],
  ['超過 1 秒的格不算進去', GFX, "if (mode === 'std' && last && t >= settle) {", "if (mode === 'std' && last && t - last < 1000 && t >= settle) {", CRAWL],
  ['沒有快的那條', GFX, 'if (early || t - windowFrom >= 5000) {', 'if (t - windowFrom >= 5000) {', CRAWL],
  ['快的那條要等兩個窗', GFX, 'if ((early || slowRun >= GFX.slowWindows)', 'if ((slowRun >= GFX.slowWindows)', CRAWL],
  ['降了之後不重新累計（一格降一級）', GFX, 'slowRun = stuck = drag = calm = 0; onLevel(level);', 'slowRun = drag = calm = 0; onLevel(level);', CRAWL],
  ['一格長的就降', GFX, '(stuck > ms && stuck >= GFX.stuckFor);', '(stuck >= GFX.stuckFor);', ONCE],
  ['長格的界線放到 0.1 秒', GFX, 'stuckMs: 500,', 'stuckMs: 100,', DRAG],
  ['中間順過也不歸零', GFX, 'stuck = ms >= GFX.stuckMs ? stuck + ms : 0;', 'stuck = ms >= GFX.stuckMs ? stuck + ms : stuck;', ONCE],
  ['斷續卡頓沒有快的那條（以前的寫法）', GFX, '(drag >= GFX.dragFor && ran >= GFX.ranFor && !repaid) || ', '', DRAG],
  ['停很久一次也整段算（拉下控制中心回來就被降）', GFX, 'drag + Math.min(ms, GFX.stuckMs)', 'drag + ms', PEEK],
  ['斷續那條：中間有順的格也不歸零', GFX, 'drag + Math.min(ms, GFX.stuckMs) : 0;', 'drag + Math.min(ms, GFX.stuckMs) : drag;', ONCE],
  ['斷續那條：剛好 45 毫秒也算慢', GFX, 'drag = ms > GFX.slowMs', 'drag = ms >= GFX.slowMs', ONCE],
  ['斷續那條：降了之後不重新累計（一格降一級）', GFX, 'slowRun = stuck = drag = calm = 0; onLevel(level);', 'slowRun = stuck = calm = 0; onLevel(level);', DRAG],
  ['hold 沒把斷續那條歸零', GFX, 'slowRun = stuck = drag = ran = calm = 0; };', 'slowRun = stuck = ran = calm = 0; };', RAN],
  ['沒聽切背景的事件', GFX, "doc?.addEventListener?.('visibilitychange', rest);", '', AWAY],
  ['切過一次背景就永遠不量', GFX, 'if (away) { away = false; hold(); }', 'if (away) hold();', AWAY],
  ['hold 沒把連續慢格歸零', GFX, 'slowRun = stuck = drag = ran = calm = 0; };', 'slowRun = drag = ran = calm = 0; };', AWAY],
  ['還在載圖也走快的那條', GFX, ' && ran >= GFX.ranFor', '', RAN],
  ['順過一次就永遠算順過（換圖不重看）', GFX, 'slowRun = stuck = drag = ran = calm = 0; };', 'slowRun = stuck = drag = calm = 0; };', RAN],
  ['斷斷續續加起來順 1 秒也算', GFX, 'ran = t - last > GFX.slowMs ? 0 : ran + t - last;', 'ran = t - last > GFX.slowMs ? ran : ran + t - last;', RAN],
  ['先收了不還（以前的寫法）', GFX, 'else if (owed && calm >= GFX.calmWindows) {', 'else if (false) {', BACK],
  ['順 5 秒就還', GFX, 'calmWindows: 2,', 'calmWindows: 1,', BACK],
  ['可以一直還（忙閒交替就一直來回切）', GFX, 'level--; owed--; repaid = true;', 'level--; owed--;', BACK],
  ['兩個窗降的也還', GFX, 'owed = early && !repaid ? owed + 1 : 0;', 'owed = !repaid ? owed + 1 : 0;', BACK],
  ['還到一半又慢，還欠著繼續還', GFX, 'owed = early && !repaid ? owed + 1 : 0;', 'owed = early && !repaid ? owed + 1 : owed;', BACK],
  ['還的時候沒通知設定頁', GFX, 'repaid = true; calm = 0; onLevel(level);', 'repaid = true; calm = 0;', BACK],
  ['還過以後快的那條照用', GFX, ' && ran >= GFX.ranFor && !repaid)', ' && ran >= GFX.ranFor)', BACK],
  ['中間有慢的窗也算連續順', GFX, 'calm = bad ? 0 : calm + 1;', 'calm = bad ? calm : calm + 1;', BACK],
  ['重新選標準沒有從頭來', GFX, 'level = startLevel(); owed = 0; repaid = false; hold();', 'level = startLevel(); hold();', BACK],
  // 怪群上限的降級
  ['超過 1 秒就重新計時（以前的寫法）', SWARM, 'if (last === null || t < last) {', 'if (last === null || t - last > 1000 || t < last) {', MOBS],
  ['沒聽切背景的事件（怪群）', SWARM, "doc?.addEventListener?.('visibilitychange', rest);", '', MOBS_AWAY],
  ['rest 什麼都沒做', SWARM, 'const rest = () => { last = null; };', 'const rest = () => {};', MOBS_AWAY],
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
