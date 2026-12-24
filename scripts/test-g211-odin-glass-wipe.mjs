// G8L-211 鏡頭玻璃層 G3「手指擦霧」（g211-gfx-glass PLAN.md §6；使用者 12/09 ①、12/17「把擋風玻璃上面的霧擦掉」）。
// 規則（一句話）：手指起點落在玻璃上有霧／水／沙的地方＝那根手指只擦、不轉鏡頭；擦過的地方露出清楚的畫面，霧畫完維持 8～12 秒再從擦痕邊緣長回（R2 ④，可以畫畫寫字）、
// 水滴依雨量 2～5 秒補回、沙剩 20%；霧天整片起霧（R2 ①，主角周圍的淡霧區起手照轉鏡頭）；放開一筆 1.5 秒內的下一筆起點在擦乾淨處也接著擦（連筆寫字）；
// 雨天手指兩側推出水珠、聚大往下流（R2 ③）；監聽全部 passive，搖桿、點地、點 UI、轉鏡頭（起點在乾淨處）、雙指縮放、一般視窗上下滑頁面收到的事件和沒有玻璃時一樣；
// 玻璃關＝不擦、成本 0。
// 期望值出處：PLAN §6（三項驗證：① passive／preventDefault＝0、② 搖桿軌跡與轉鏡頭開關相同、③ 點地／點 NPC 開關相同）、
// 使用者 12/09 ①（起點在霧／水上＝只擦、乾淨處＝轉鏡頭）、工作單 12/17（全螢幕與一般視窗都能擦、一般視窗上下滑不被擋、沙剩 20%）、
// R2 12/17 17:10（整片起霧、手指寬、推水聚滴、畫畫寫字 8～12 秒、連筆 1.5 秒、霧 R2 取代「4～6 秒」，雨維持 2～5 秒）。
// 霧「開始糊」＝擦痕值低於 0.165（fogGone 上緣 0.14＋0.05×髒污 G 平均 0.5）、「全回」＝低於 0.045（下緣 0.02＋0.025）；
// 水滴「補回」＝uLife（最後一筆後 1→0）降到 0 的時間（R5：不再跟擦痕淡出走，依雨量 2～5 秒）。
// R7（12/23 真實水珠）：水滴是一顆顆真的（odin-glass-water*.mjs）：擦到的拿掉、水推到兩側聚成真的水滴；怪貼著玻璃滑過也一樣帶走；規則一條都沒放寬，只有量測的對照組與錨點跟著換。
// node：純算式＋假 GL；瀏覽器：真 Chromium、真 odin-explore.mjs＋odin-glass.mjs＋Legacy PostProcess（SwiftShader WebGL2），接法照 app.js（wipe→claims、rub→rub）。
// 每條規則下面都有變異，各自要讓某一條變紅。
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = f => readFileSync(join(DASH, f), 'utf8');
const T = h => Date.parse(`2026-12-10T${h}:00+08:00`);
const RECT = { left: 0, top: 0, right: 393, bottom: 805, width: 393, height: 805 };
const FOG_BACK = 0.045, FOG_BLUR = 0.165;

// ---- node：在假 GL 上（mod＝odin-glass.mjs 模組，變異時換成改過的那份） ----
function rig(mod, { weather = 'fog', ms = T('12:00'), map = 'prontera', on = () => true, wet = null } = {}) {
  const u = {}, tex = new Set(), log = { storage: 0, sub: 0, dirt: null, wipe: null, inst: [] }, units = {}; let t = 1000, unit = 'TEXTURE0';
  const gl = new Proxy({ drawingBufferWidth: 393, drawingBufferHeight: 805, canvas: { getBoundingClientRect: () => RECT } }, {
    get(target, key) {
      if (key in target) return target[key]; // drawingBufferWidth／Height 測試裡會改（畫布變大小）
      if (key === 'getExtension') return () => null;
      if (typeof key === 'string' && /^[A-Z0-9_]+$/.test(key)) return key;
      if (typeof key === 'string' && key.startsWith('uniform')) return (loc, ...v) => { u[loc] = v; };
      if (key === 'createTexture') return () => { const x = {}; tex.add(x); return x; };
      if (key === 'deleteTexture') return x => { tex.delete(x); };
      if (key === 'texStorage2D') return () => { if (unit === 'TEXTURE4') log.storage++; }; // 只數擦痕圖那一格（水珠也有自己的貼圖）
      if (key === 'texSubImage2D') return (...a) => { if (unit === 'TEXTURE4') log.sub++; else if (a.at(-1) instanceof Uint8Array && a[4] === 144) log.trail = a.at(-1).slice(); else if (a.at(-1) instanceof Float32Array) log.drops = a.at(-1); }; // trail：水滴滑過的路徑圖（144×312）；drops：水滴的資料（每顆 x、y、半徑、拉長）
      if (key === 'drawArraysInstanced') return (_m, _f, _v, k) => { log.inst.push(k); };
      if (key === 'activeTexture') return k => { unit = k; };
      if (key === 'bindTexture') return (_, x) => { units[unit] = x; };
      if (key === 'drawArrays') return () => { log.dirt = units.TEXTURE3; log.wipe = units.TEXTURE4; }; // 一幀最後一次畫＝合成
      if (key === 'isEnabled') return () => false;
      if (key === 'getParameter') return () => null;
      return () => ({});
    },
  });
  const PostProcess = { list: [], register(m) { this.list.push(m); }, clean() { for (const m of this.list) m.clean(); this.list = []; }, beforeRenderPass() {}, afterRenderPass() {},
    prepare() { this.active = this.list.filter(m => m.isActive()); }, render(g) { for (const m of this.active) m.render(g, 'scene', null); } };
  const program = () => ({ attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => k }) });
  let mapName = map;
  const g = mod.installGlass({ gl, PostProcess, Damage: { render() {} }, createProgram: program, map: () => mapName, now: () => t, clock: () => ms, enabled: on });
  g.force({ ms, weather, wet });
  const frame = (dt = 16) => { t += dt; PostProcess.prepare(); PostProcess.render(gl); };
  frame(); frame();
  const base = tex.size; // 髒污貼圖（安裝時畫一次，一直留著）＋這一刻的玻璃目標
  return { g, u, tex, log, gl, frame, base, run: ms2 => { for (let e = 0; e < ms2; e += 16) frame(16); }, setMap: m => { mapName = m; } };
}
const drag = (s, id, pts) => { for (const [x, y] of pts) s.g.rub(id, x, y); s.frame(); s.g.rub(id, null); };
// 擦痕圖上一點：從蓋上到低於門檻要幾秒（15 Hz 淡出，同 installGlass）
const backAfter = (mod, value, below) => { let v = value, t = 0; const step = mod.GLASS.rub.fadeMs / 1000; while (v >= below) { v -= step / mod.GLASS.rub.fogS; t += step; } return t; };

export async function nodeChecks(mod) {
  const bad = [], ok = (c, m) => { if (!c) bad.push(m); };
  // N1 擦痕的形狀與霧長回的時間：中線 1、半徑處較低（邊緣先長回）、外面淡到 0；R2 ④：邊緣 8～12 秒才開始糊、中線 14 秒內長滿
  const m = mod.wipeMask(64, 128), cu = 32.5 / 64, cv = 64.5 / 128, r = 4 / 128;
  m.stroke(cu, cv, cu, cv, r, 0.5);
  const mid = m.at(cu, cv), rim = m.at(cu, cv + r), out = m.at(cu, cv + 1.8 * r);
  ok(mid === 1, `mask: the centre line is not fully wiped (${mid})`);
  ok(rim > 0.5 && rim < mid, `mask: the stroke's edge is not lower than its centre (${rim})`);
  ok(out === 0, `mask: outside the stroke is wiped (${out})`);
  const tMid = backAfter(mod, mid, FOG_BACK), tRim = backAfter(mod, rim, FOG_BLUR);
  ok(tRim >= 8 && tRim <= 12 && tRim < tMid && tMid <= 14, `fog back: edge blurs at ${tRim.toFixed(2)} s, centre back at ${tMid.toFixed(2)} s (want 8 ≤ edge ≤ 12, edge < centre ≤ 14)`);
  // 手指寬（R2 ②）：看得見的寬（擦痕值 > 0.14）在直式手機 393 寬上約 40～48 CSS px
  const wm = mod.wipeMask(393, 805); wm.stroke(0.5, 0.2, 0.5, 0.8, mod.GLASS.rub.r / 805, 393 / 805);
  let wide = 0; for (let x = 0; x < 393; x++) if (wm.at((x + 0.5) / 393, 0.5) > 0.14) wide++;
  ok(wide >= 40 && wide <= 48, `finger width: ${wide} px (want 40～48)`);
  // N2 claims 規則表（使用者 ①）：霧／沙只在邊緣那一圈、水滴滿畫面；擦過的地方＝乾淨（照轉鏡頭）；畫布外、晴天、玻璃關＝不搶
  const rows = [
    ['fog around the middle', { weather: 'fog' }, [196, 30], true], ['fog: the middle is blown clean (12/24)', { weather: 'fog' }, [196, 200], false], ['fog light zone around the hero (R2: turns)', { weather: 'fog' }, [196, 275], false],
    ['cloudy has no whole-pane fog', { weather: 'cloudy', wet: 0 }, [196, 120], false],
    ['fog edge', { weather: 'fog' }, [4, 400], true], ['fog inner edge band', { weather: 'fog' }, [90, 150], true], ['fog centre', { weather: 'fog' }, [196, 402], false], ['fog band beside the hero (PLAN §5: no fog around the hero)', { weather: 'fog' }, [90, 400], false],
    ['rain centre: turns (the user 12/24)', { weather: 'rain', ms: T('23:00') }, [196, 402], false], ['rain: a wide middle turns', { weather: 'storm', ms: T('23:00') }, [330, 330], false], ['rain edge', { weather: 'rain', ms: T('23:00') }, [20, 60], true], ['after rain, cloudy (wet) edge', { weather: 'cloudy', wet: 1, ms: T('23:00') }, [196, 30], true], ['after rain, cloudy (wet) middle', { weather: 'cloudy', wet: 1, ms: T('23:00') }, [196, 300], false],
    ['clear noon', { weather: 'clear', wet: 0 }, [4, 400], false], ['sand edge', { weather: 'sand', map: 'morocc' }, [4, 400], true], ['sand centre', { weather: 'sand', map: 'morocc' }, [196, 402], false],
    ['off canvas', { weather: 'rain' }, [-3, 400], false], ['below canvas', { weather: 'rain' }, [196, 810], false], ['glass off', { weather: 'rain', on: () => false }, [196, 402], false],
  ];
  for (const [name, o, [x, y], want] of rows) { const s = rig(mod, o); ok(s.g.claims(x, y) === want, `claims ${name}: ${!want}`); }
  // N3 一根手指：點一下（沒移超過 10 px）不擦、不建貼圖；拖過去＝建一張擦痕貼圖、合成拿到它；擦過的地方不搶（照轉鏡頭），別處照搶
  const s = rig(mod);
  drag(s, 1, [[4, 400], [10, 406]]);
  s.run(200);
  ok(s.log.storage === 0 && s.g.diagnostics().wipe === null, 'tap: it wiped');
  drag(s, 2, [[4, 300], [4, 500]]);
  ok(s.log.storage === 1 && s.tex.size === s.base + 1, `drag: no wipe texture (${s.log.storage}, ${s.tex.size - s.base})`);
  ok(s.u.uWipeOn?.[0] === 1, 'drag: the composite does not read the wipe');
  ok(s.u.uWiped?.[0] === 1, 'drag: the beads do not read the wipe');
  ok(s.g.claims(4, 400) === true, 'wiped just now: the next stroke there does not go on writing (R2 ④ 1.5 s)');
  ok(s.g.claims(196, 402) === false, 'writing: the hero\'s light zone is claimed (only wiped places go on writing)');
  ok(s.g.claims(4, 700) === true, 'not wiped: the finger does not wipe');
  s.run(1600);
  ok(s.g.claims(4, 400) === false, 'wiped 1.6 s ago: the finger still wipes there (should turn the camera)');
  s.run(6400);
  ok(s.g.claims(4, 400) === false, 'wiped 8 s ago: fog is back already (R2 ④ holds 8～12 s)');
  s.run(7000);
  ok(s.g.claims(4, 400) === true, 'wiped 15 s ago: the fog did not come back');
  ok(s.tex.size === s.base && s.g.diagnostics().wipe === null && s.u.uWipeOn?.[0] === 0, 'faded: the wipe texture is kept');
  ok(s.log.sub >= 2, `the mask is uploaded while it fades (${s.log.sub})`);
  // N4 雨天（使用者 12/24「擦乾淨的地方先不要再有雨水，不然沒辦法換視角」）：擦過立刻可以轉鏡頭（不算寫字）、旁邊 40 px 內也算、15 秒左右才濕回來；沒擦過的邊緣照擦
  for (const [name, o] of [['storm', { weather: 'storm', ms: T('23:00') }], ['still drops after rain', { weather: 'cloudy', wet: 1, ms: T('23:00') }]]) {
    const r2 = rig(mod, o); ok(r2.g.claims(8, 400) === true, `${name}: the wet edge is not wiped`); drag(r2, 20, [[8, 300], [8, 500]]);
    ok(r2.g.claims(8, 400) === false && r2.g.claims(40, 400) === false, `${name}: wiped, and the next stroke there still does not turn the camera`); ok(r2.g.claims(8, 700) === true, `${name}: a stroke far from the wiped place turns`);
    r2.run(14000); ok(r2.g.claims(8, 400) === false && r2.u.uLife?.[0] === 1, `${name}: wet again within 14 s`); r2.run(10000); ok(r2.g.claims(8, 400) === true, `${name}: still dry after 22 s`);
  }
  // N4c 霧天擦出來的字（使用者 12/17：維持 8～12 秒）：水珠跟著霧慢慢長回，不照雨天 5 秒補
  { const f = rig(mod); drag(f, 22, [[4, 300], [4, 500]]); f.run(6000); ok(f.u.uLife?.[0] === 1 && f.u.uBack?.[0] === 1, `fog: the beads come back into the writing after 6 s (life ${f.u.uLife?.[0]}, fog ${f.u.uBack?.[0]})`); }
  // N4b 推開的積水 4 秒內散掉；擦乾淨的那一道（水氣）留著，跟擦痕一起長回
  { const r3 = rig(mod, { weather: 'rain', ms: T('23:00') }); drag(r3, 21, [[4, 300], [4, 500]]); const now = () => [r3.u.uBack?.[0], r3.u.uBead?.[3], r3.u.uSoak?.[0]], was = now(); r3.run(4000);
    ok(was.every(v => v === 1) && String(now()) === '1,0,0', `mist/pushed water/film: right after ${was}, at 4 s ${now()} (want 1,1,1 then 1,0,0)`); }
  // N5 回收：換圖、玻璃關（變晴）時擦痕貼圖立刻還回去；擦著的手指也放掉（下一次移動才重新開始）
  const c = rig(mod);
  drag(c, 3, [[4, 300], [4, 500]]); c.setMap('prt_fild08'); c.frame();
  ok(c.tex.size === c.base && c.g.diagnostics().wipe === null, 'map change: the wipe texture is kept');
  let on = true; const d = rig(mod, { on: () => on });
  d.g.rub(4, 4, 300); d.g.rub(4, 4, 500); d.frame(); on = false; d.frame();
  ok(d.g.diagnostics().wipe === null && d.g.diagnostics().rubs === 0, 'glass off: the wipe or the finger is kept');
  // N6 沙：沙天邊緣有沙（不算霧）、合成拿到 uSand
  const sd = rig(mod, { weather: 'sand', map: 'morocc' });
  ok(sd.g.params().sand > 0.3 && sd.g.params().fog === 0 && sd.u.uSand?.[0] > 0.3, `sand: ${sd.g.params().sand} fog ${sd.g.params().fog}`);
  // N7 整片起霧（R2 ①）：霧天有、合成拿到 uMist；陰天、沙天沒有
  const fg = rig(mod), cl = rig(mod, { weather: 'cloudy', wet: 0 });
  ok(fg.g.params().mist > 0.5 && fg.u.uMist?.[0] > 0.5 && cl.g.params().mist === 0 && sd.g.params().mist === 0, `mist: fog ${fg.g.params().mist} sent ${fg.u.uMist?.[0]} cloudy ${cl.g.params().mist} sand ${sd.g.params().mist}`);
  // N7b 霧在哪裡（fogAt，手指按下時問的）：只在邊緣那一圈（橫放手機、離邊 0.27 的地方沒有），起霧的天氣也不蓋到中間那一圈（使用者 12/24）
  { const at = (p, u, v, asp) => mod.fogAt({ k: 1, ...p }, u, v, asp); ok(at({ fog: 1 }, 0.875, 0.3, 2.17) === 0 && at({ fog: 1 }, 0.97, 0.3, 2.17) > 0.5, `fogAt edge: ${at({ fog: 1 }, 0.875, 0.3, 2.17)} inside, ${at({ fog: 1 }, 0.97, 0.3, 2.17)} at the edge`); ok(at({ mist: 1 }, 0.5, 0.883, 0.49) === 0 && at({ mist: 1 }, 0.5, 0.99, 0.49) > 0.8, `fogAt mist: ${at({ mist: 1 }, 0.5, 0.883, 0.49)} on the ring, ${at({ mist: 1 }, 0.5, 0.99, 0.49)} outside`); }
  // N4c 濕玻璃：擦過的那條線旁邊 40 px 內也算擦過（手指按不準），再遠照擦
  { const nr = rig(mod, { weather: 'storm', ms: T('23:00') }); drag(nr, 23, [[100, 25], [300, 25]]); ok(nr.g.claims(200, 57) === false && nr.g.claims(20, 57) === true, `near a wiped line: ${nr.g.claims(200, 57)}, far from it ${nr.g.claims(20, 57)}`); }
  // N8 一幀收到好幾個點：每一段都蓋（不是只連到最後一點）：L 形一幀畫完，轉角前的橫段也擦到
  const l = rig(mod);
  l.g.rub(8, 30, 200); l.g.rub(8, 60, 200); l.g.rub(8, 120, 200); l.g.rub(8, 120, 330); l.frame(); l.g.rub(8, null); l.run(1600);
  ok(l.g.claims(70, 200) === false && l.g.claims(120, 300) === false, `one frame, many points: the first leg is not wiped (${l.g.claims(70, 200)}, ${l.g.claims(120, 300)})`);
  // N9 推水（R2 ③）：雨天擦一道，兩側有水珠、合成前送進水滴場；長大的往下流、會把下面的吃掉、幾秒內流走；霧天不推；換圖清掉
  const w = rig(mod, { weather: 'rain', ms: T('23:00') });
  drag(w, 9, [[40, 400], [120, 402], [200, 404], [280, 406], [360, 408]]);
  const nb = w.g.diagnostics().beads, drawn = w.log.inst.at(-1), own = w.g.diagnostics().water.n; ok(nb >= 4 && nb <= mod.GLASS.rub.push && drawn === own + nb, `rain push: ${nb} beads, drawn ${drawn} with ${own} drops`);
  const sim = mod.pushedDrops(), R = 18 / 805, asp = 393 / 805;
  for (let i = 0; i < 30; i++) sim.push(0.1 + i * 0.025, 0.7, 0.1 + (i + 1) * 0.025, 0.7, R, asp);
  sim.end(); const big = sim.list.filter(b => b.r >= 0.85 * R).length, y0 = Math.min(...sim.list.map(b => b.y));
  for (let k = 0; k < 60; k++) sim.step(1 / 60, asp);
  ok(big >= 4 && sim.list.some(b => b.top !== null && b.y < y0), `push: ${big} big drops, none flows down`);
  for (let k = 0; k < 600; k++) sim.step(1 / 60, asp);
  ok(sim.list.length === 0, `push: ${sim.list.length} drops left after 11 s`);
  const lone = mod.pushedDrops(); lone.push(0.5, 0.7, 0.5 + R / asp, 0.7, R, asp); lone.end(); // 短短一下：沒聚滿的水珠留在原地，4 秒後淡掉（被新雨蓋掉）
  const still = () => lone.list.filter(b => !b.go).length, tip = lone.list.filter(b => b.go && b.r >= 0.8 * R).length; // R4：末端堆一顆大水珠往下流
  const left = still(); for (let k = 0; k < 180; k++) lone.step(1 / 60, asp); const at3 = still(); for (let k = 0; k < 180; k++) lone.step(1 / 60, asp);
  ok(tip === 1, `push: no big drop piled at the stroke end (${tip})`);
  ok(left > 0 && at3 === left && still() === 0, `push: leftover drops ${left} → 3 s ${at3} → 6 s ${still()} (want kept, then gone after 4～5 s)`);
  const fb = rig(mod); drag(fb, 10, [[4, 300], [4, 500]]); ok(fb.g.diagnostics().beads === 0, 'fog: water pushed on a dry glass');
  // 往下流的大水滴身後是乾淨的路（R7「滑過的路徑清楚」）：雨停的濕玻璃先放 12 秒（只剩掛著的），擦一道，擦痕下面 60～220 px 擦乾淨的格子要變多
  { const p = rig(mod, { weather: 'cloudy', ms: T('23:00'), wet: 1 }), clean = () => { let k = 0; const m = p.log.trail; if (m) for (let y = 0; y < 312; y++) { const cy = 805 - (y + 0.5) / 312 * 805; if (cy > 260 && cy < 420) for (let x = 0; x < 144; x++) if (m[y * 144 + x] > 120) k++; } return k; };
    p.run(12000); const was = clean(); drag(p, 16, [[60, 200], [150, 202], [250, 204], [340, 206]]); let most = 0; for (let i = 0; i < 6; i++) { p.run(500); most = Math.max(most, clean()); }
    ok(most > was + 60, `pushed water flowing down leaves no clean path (${was} → ${most} cells)`); }
  w.setMap('prt_fild08'); w.frame(); ok(w.g.diagnostics().beads === 0, 'map change: pushed drops kept');
  // N15 怪、果凍貼著玻璃滑過（R7：同一層玻璃）：濕的時候那一條路上的水珠被帶走、路是乾淨的，旁邊的還在；乾玻璃沒有東西可以擦
  { const q = rig(mod, { weather: 'rain', ms: T('23:00') }), d1 = rig(mod, { weather: 'clear', ms: T('12:00'), wet: 0 }); let slide = false, asked = null; const layer = { live: () => true, draw() {}, at: () => false, rub() {}, clear() {}, lost() {}, step: (_t, env) => { asked = env.fog(0.5, 0.5); if (slide) for (let i = 0; i < 40; i++) env.clear(0.06, 0.8 - i * 0.01, 0.06, 0.79 - i * 0.01, 0.06); slide = false; } };
    const inPath = () => { let on1 = 0; for (let i = 0; i < q.g.diagnostics().water.n; i++) { const [x, y] = [q.log.drops[i * 4], q.log.drops[i * 4 + 1]]; if (Math.abs(x - 0.06 * 393 / 805) < 0.05 && y > 0.42 && y < 0.78) on1++; } return [on1, q.g.diagnostics().water.n]; };
    q.run(2000); q.g.over(layer); q.frame(); const was = inPath(), wet = asked; slide = true; q.frame(); const now = inPath(), mid1 = q.log.trail[Math.round(0.6 * 312) * 144 + Math.round(0.06 * 144)]; d1.g.over(layer); d1.frame();
    ok(wet > 0.05 && asked === 0, `something sliding down the glass is told there is water to wipe: ${wet}, on a dry glass ${asked}`); ok(was[0] >= 6 && now[0] <= 1 && now[1] > was[1] * 0.75 && mid1 > 200, `a body sliding down the wet glass: ${was[0]} → ${now[0]} drops on its way (${was[1]} → ${now[1]} in all), clean ${mid1}`); }
  // N11 放開的那一幀：收到的點先畫完才放掉手指（R2：原本會丟最後一段）
  const rl = rig(mod); rl.g.rub(12, 4, 300); rl.g.rub(12, 4, 500); rl.g.rub(12, null); rl.frame(); rl.run(1600);
  ok(rl.g.claims(4, 450) === false && rl.g.diagnostics().rubs === 0, `released in the same frame: the stroke was dropped (${rl.g.claims(4, 450)}, rubs ${rl.g.diagnostics().rubs})`);
  // N12 一幀超過 32 點：隔一點丟一點，轉角還在（不是只換掉最後一點、把路徑折成直線）
  const cp = rig(mod), lerp = (a, b, n) => Array.from({ length: n }, (_, i) => [a[0] + (b[0] - a[0]) * (i + 1) / n, a[1] + (b[1] - a[1]) * (i + 1) / n]);
  cp.g.rub(13, 30, 100); for (const pt of [...lerp([30, 100], [300, 100], 32), ...lerp([300, 100], [300, 250], 8), ...lerp([300, 250], [30, 250], 20)]) cp.g.rub(13, ...pt);
  cp.frame(); cp.g.rub(13, null); cp.run(1600);
  ok(cp.g.claims(100, 250) === false && cp.g.claims(300, 180) === false, `over 32 points in a frame: the path lost its corner (${cp.g.claims(100, 250)}, ${cp.g.claims(300, 180)})`);
  // N10 換 WebGL 環境（#911 contextRestored）：擦痕貼圖是 boot 之後建的、殼不重放：下一幀在新環境重建並整張重傳（這一幀沒有淡出也要傳）
  const cr = rig(mod); drag(cr, 11, [[4, 300], [4, 500]]); cr.frame(70); const st = cr.log.storage, sb = cr.log.sub;
  cr.g.contextRestored(); cr.frame(1);
  ok(cr.log.storage === st + 1 && cr.log.sub === sb + 1 && cr.u.uWipeOn?.[0] === 1, `context restored: wipe texture not rebuilt (storage +${cr.log.storage - st}, upload +${cr.log.sub - sb})`);
  // N14 畫布變大小（同比例，例如畫質換解析度）：只換目標，擦痕留著
  { const z = rig(mod); drag(z, 15, [[4, 300], [4, 500]]); z.run(1600); z.gl.drawingBufferWidth = 786; z.gl.drawingBufferHeight = 1610; z.frame(); ok(z.g.diagnostics().wipe !== null && z.g.claims(4, 400) === false, 'the canvas changed size: the wiped place is lost'); }
  // N13（使用者 12/22：擦完一直閃）：擦痕圖上傳的那幾幀，合成用的髒污圖和擦痕圖仍各在自己的位置，和沒上傳的幀一樣
  for (const [w2, o] of [['fog', {}], ['rain', { weather: 'rain', ms: T('23:00') }]]) {
    const fl = rig(mod, o), dirt = fl.log.dirt; drag(fl, 14, [[4, 300], [4, 500]]); const s0 = fl.log.sub, wipe = fl.log.wipe; let wrong = 0;
    for (let k = 0; k < 60; k++) { fl.frame(); if (fl.log.dirt !== dirt || fl.log.wipe !== wipe) wrong++; }
    ok(dirt && wipe && dirt !== wipe && fl.log.sub - s0 >= 10 && wrong === 0, `flicker ${w2}: ${wrong} of 60 frames drew with a texture in the wrong place (uploads ${fl.log.sub - s0})`);
  }
  return bad;
}

void test('G3 擦痕（node）：換 WebGL 環境重建擦痕貼圖；手指寬、霧維持 8～12 秒後從邊緣長回、水滴依雨量 2～5 秒補回；claims 規則表（整片起霧、淡霧區、連筆）；點一下不擦；一幀多點；推水；擦痕貼圖用完就還；沙不算霧', async () => {
  assert.deepEqual(await nodeChecks(await import('../ops/ro-stack/dashboard/odin-glass.mjs')), []);
});

// ---- 瀏覽器：真 odin-explore＋odin-glass＋Legacy PostProcess ----
const CW = 120, CH = 213, CX = 15, CY = 60, PW = 360, PH = 640, VW = 390, VH = 844, WET_Y = CY + PH - 70; // WET_Y：雨天擦的那一道（畫面中間被風吹乾淨、沒有水可擦，使用者 12/24，改在下緣量）； 畫布緩衝；畫布在頁面上的位置與大小（CSS px）；視窗
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;height:3000px">
<section class="window combat-window odin-eye-full" id="win" style="position:relative;width:${VW}px;height:${VH}px;margin:0">
<canvas style="position:absolute;left:${CX}px;top:${CY}px;width:${PW}px;height:${PH}px;pointer-events:none"></canvas>
<div class="console" id="log" style="position:absolute;inset:0"></div>
<style>html.odin-fs #log { touch-action: none; }</style><button id="npc" type="button" style="position:absolute;left:250px;top:70px;width:40px;height:40px">NPC</button></section><script type="module">
const out = window.__out = { ready: false };
try {
  const { installGlass } = await import('/odin-glass.mjs');
  const { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js');
  const { installLazyPost } = await import('/odin-rbl-post-lazy.mjs'); window.lazy = installLazyPost({ PostProcess }); // 同舞台（odin-rbl-stage.mjs）：#916 後製緩衝用到才建，在玻璃之前裝
  const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js');
  const canvas = document.querySelector('canvas'); const hi = location.search.includes('hi'); canvas.width = hi ? ${PW} : ${CW}; canvas.height = hi ? ${PH} : ${CH}; // hi：畫布緩衝＝CSS 尺寸（R6 量擦痕邊緣漸層寬度）
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  let t = 1000; window.glassOn = true;
  const glass = window.glass = installGlass({ gl, PostProcess, Damage: { render() {} }, createProgram: createShaderProgram, enabled: () => window.glassOn, map: () => 'prontera', now: () => t, clock: () => ${T('23:00')} });
  const scene = createShaderProgram(gl, '#version 300 es\\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }',
    '#version 300 es\\nprecision highp float; in vec2 vUv; out vec4 o; void main() { vec2 c = floor(vUv * vec2(12.0, 20.0)); float k = mod(c.x + c.y, 2.0); o = vec4(0.2 + 0.6 * k, 0.3 + 0.5 * vUv.y, 0.8 - 0.6 * vUv.x, 1.0); }');
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  window.frame = (dt = 16) => { t += dt; PostProcess.prepare(gl);
    gl.useProgram(scene); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
    PostProcess.render(gl); };
  window.pixels = () => { const px = new Uint8Array(canvas.width * canvas.height * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
  // 監聽 spy：odin-explore 在 #win 上掛的觸控／指標監聽，記下 passive；擦痕那幾支（原始碼有 rub）執行時呼叫的 preventDefault／stopPropagation 次數
  const win = document.getElementById('win'), add = win.addEventListener.bind(win); window.listeners = []; window.glassCalls = 0; let inRub = 0;
  for (const k of ['preventDefault', 'stopPropagation', 'stopImmediatePropagation']) { const f = Event.prototype[k]; Event.prototype[k] = function () { if (inRub) window.glassCalls++; return f.call(this); }; }
  win.addEventListener = (type, fn, opt) => { const rubs = ['rubStart(', 'rubEnd(', ' rub('].some(k => String(fn).includes(k)); window.listeners.push({ type, rubs, passive: opt === true ? false : Boolean(opt?.passive) });
    return add(type, rubs ? function (e) { inRub++; try { return fn.call(this, e); } finally { inRub--; } } : fn, opt); };
  const { createOdinExplore } = await import('/odin-explore.mjs');
  window.sent = []; window.looks = []; window.zooms = []; window.rubs = []; window.clicks = 0; window.ups = 0;
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => window.ups++, { capture: true, passive: true }); // R6：測試等手指真的放開了才往下（見 withPage 的 touch）
  document.getElementById('npc').addEventListener('click', () => window.clicks++);
  window.x = createOdinExplore({ win, charId: () => 7, viewerToken: () => 't', storage: null, camera: () => 0, commands: { subscribe() { return () => {}; } },
    post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); }, look: (px, py) => window.looks.push(px === null ? null : [px, py]), zoom: d => window.zooms.push(d),
    pick: (px, py) => ({ x: Math.round(px / 10), y: Math.round(py / 10) }), mark: () => {},
    wipe: (px, py) => glass.claims(px, py), rub: (id, px, py) => { window.rubs.push([id, px, py]); glass.rub(id, px, py); } });
  win.dataset.odinEye = 'open'; // 眼睛全開（odin-explore 看屬性變動）
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

async function withPage(served, fn, query = '') {
  const { chromium } = await import('playwright');
  const server = createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const f = resolve(DASH, '.' + decodeURIComponent(p));
    if (!f.startsWith(resolve(DASH)) || !/\.m?js$/.test(f)) { res.writeHead(404); res.end(); return; }
    try { const body = served[p.slice(1)] ?? readFileSync(f); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-features=RafAlignedTouchInput'] });
  try {
    const context = await browser.newContext({ viewport: { width: VW, height: VH }, hasTouch: true, isMobile: true });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.clock.install({ time: 0 });
    await page.goto(`http://127.0.0.1:${server.address().port}/${query}`);
    const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
    if (ready.error) throw new Error(ready.error);
    await page.addStyleTag({ content: 'html, body { overscroll-behavior: none; }' }); // 模擬手機的 Chrome 把橫滑當「上一頁」（瀏覽器行為，和玻璃無關）
    const cdp = await context.newCDPSession(page);
    // R6：監聽全 passive 時 Chrome 先回 CDP、主執行緒稍後才派送 pointer 事件；機器忙時上一個手勢的 pointerup 會晚到下一個手勢或測試推進的假時鐘之後
    // （例：「放開 − 按下」被算成 ≥ 600 ms 而不算點擊）。所以每次放開都等頁面收齊這幾根手指的 pointerup／pointercancel 才往下。真手機時鐘是真的，沒有這個問題
    let down = 0;
    const touch = async (type, pts) => {
      const was = type === 'touchEnd' ? await page.evaluate(() => window.ups) : 0;
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
      if (type !== 'touchEnd') { down = Math.max(down, pts.length); return; }
      for (let i = 0; i < 500 && await page.evaluate(n => window.ups < n, was + down); i++); // 每次一個來回（不靠頁面計時器：假時鐘不走）
      down = 0;
    };
    const r = await fn(page, touch);
    r.errors = errors; return r;
  } finally { await browser.close(); server.close(); }
}
// 點一下：按下 80 ms 放開（touch 放開時會等 pointerup 派送完）
async function tapAt(page, touch, at) { await touch('touchStart', [at]); await page.clock.runFor(80); await touch('touchEnd', []); }
// 一筆觸控：按下、每步 ~12 px、放開（每步之間讓頁面的計時器走 16 ms）
async function stroke(page, touch, pts) {
  await touch('touchStart', [pts[0]]);
  for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12)); for (let k = 1; k <= n; k++) { await touch('touchMove', [[a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]]); await page.clock.runFor(16); } }
  await touch('touchEnd', []); await page.clock.runFor(300);
}
const FOG_EDGE = [CX + 6, 330], CLEAN = [CX + PW / 2 + 40, CY + PH / 2 - 60], STICK = [70, 700], TAP = [200, 85]; // CLEAN：主角旁的淡霧區（R2：起手轉鏡頭）；TAP、#npc：上緣的霧上（中間 12/24 起沒有霧；純點一下照原本）
// 同一套手勢，玻璃開／關各跑一次：送出的移動指令、轉鏡頭、縮放、點 UI、一般視窗捲動、擦痕
async function gestures(page, touch, on) {
  await page.evaluate(v => { window.scrollTo(0, 0); window.glassOn = v; window.glass.force({ weather: 'fog', ms: Date.parse('2026-12-10T12:00:00+08:00') }); window.frame(); window.frame(); window.x.update({ allowed: true, dir: null, near: [] }); }, on);
  await page.clock.runFor(1000);
  const take = () => page.evaluate(() => { const r = { sent: window.sent.map(({ action, dir, x, y }) => ({ action, dir, x, y })), looks: window.looks.slice(), zooms: window.zooms.length, clicks: window.clicks, rubs: window.rubs.length };
    window.sent.length = 0; window.looks.length = 0; window.zooms.length = 0; window.clicks = 0; window.rubs.length = 0; return r; });
  const r = {};
  await page.evaluate(() => document.documentElement.classList.add('odin-fs'));
  await stroke(page, touch, [STICK, [STICK[0], STICK[1] - 40], [STICK[0] + 30, STICK[1] - 60]]); r.stick = await take(); // ② 搖桿軌跡
  await stroke(page, touch, [CLEAN, [CLEAN[0] + 60, CLEAN[1]], [CLEAN[0] + 90, CLEAN[1] + 20]]); r.clean = await take(); // ② 起點在乾淨處＝轉鏡頭
  await stroke(page, touch, [FOG_EDGE, [FOG_EDGE[0] + 4, FOG_EDGE[1] + 80], [FOG_EDGE[0], FOG_EDGE[1] + 160]]); r.fog = await take(); // ① 起點在霧上＝擦、不轉
  await touch('touchStart', [FOG_EDGE]); await touch('touchStart', [FOG_EDGE, [260, 520]]); // 雙指：第一指在霧上
  for (let k = 1; k <= 5; k++) { await touch('touchMove', [[FOG_EDGE[0], FOG_EDGE[1] - 12 * k], [260 + 12 * k, 520 + 12 * k]]); await page.clock.runFor(16); }
  await touch('touchEnd', []); await page.clock.runFor(300); r.pinch = await take();
  await tapAt(page, touch, TAP); await page.clock.runFor(700); r.tap = await take(); // ③ 點地
  await page.tap('#npc'); await page.clock.runFor(700); r.npc = await take(); // ③ 點 NPC／UI
  // R2 ④ 連筆：A 擦一道（跑幾幀蓋上擦痕），放開後馬上從 A 上起手＝接著擦、不轉；再過 1.6 秒從同一點起手＝擦乾淨處，轉鏡頭
  const frames = n => page.evaluate(k => { for (let i = 0; i < k; i++) window.frame(); }, n);
  await stroke(page, touch, [[CX + 40, CY + 120], [CX + 200, CY + 120]]); await frames(3); await take();
  await stroke(page, touch, [[CX + 120, CY + 120], [CX + 120, CY + 180]]); r.chain = await take(); await frames(100);
  await stroke(page, touch, [[CX + 120, CY + 120], [CX + 200, CY + 180]]); r.after = await take();
  return r;
}
// 一般視窗（不是全螢幕、搖桿沒出）：起點在霧上往上滑
async function windowSwipe(page, touch, on) {
  await page.evaluate(v => { window.scrollTo(0, 0); window.glassOn = v; window.glass.force({ weather: 'fog', ms: Date.parse('2026-12-10T12:00:00+08:00') }); window.frame(); window.frame();
    window.x.update({ allowed: false, dir: null, near: [] }); document.documentElement.classList.remove('odin-fs'); window.rubs.length = 0; }, on);
  await page.clock.runFor(300);
  const r = {};
  await stroke(page, touch, [[FOG_EDGE[0], 650], [FOG_EDGE[0], 450], [FOG_EDGE[0], 250]]); // 一般視窗：起點在霧上往上滑＝頁面往下捲，同時擦
  await page.waitForTimeout(400);
  r.scroll = await page.evaluate(() => { const y = window.scrollY; window.scrollTo(0, 0); return y; }); r.window = { rubs: await page.evaluate(() => window.rubs.length) };
  await page.waitForTimeout(300);
  return r;
}
// R6（#916 後製用到才建、沒效果時放掉）：玻璃關 700 幀＝後製緩衝與擦痕貼圖都放掉；再開照樣擦得開；天氣 霧→晴→雨→霧 換來換去，每次都擦得開
async function lazyRun(page) {
  const run = n => page.evaluate(k => { for (let i = 0; i < k; i++) window.frame(); }, n);
  const shot = async () => { await run(2); return page.evaluate(() => window.pixels()); };
  const set = (w, on) => page.evaluate(([w2, o]) => { window.glassOn = o; window.glass.force({ weather: w2, ms: Date.parse('2026-12-10T23:00:00+08:00'), wet: w2 === 'rain' ? 1 : 0 }); }, [w, on]);
  const state = () => page.evaluate(() => ({ live: window.lazy.live, wipe: window.glass.diagnostics().wipe, targets: window.glass.diagnostics().targets }));
  const rub = async pts => { await page.evaluate(p => window.glass.rub('lz', ...p), pts[0]); for (let k = 1; k <= 20; k++) await page.evaluate(([x, y]) => { window.glass.rub('lz', x, y); window.frame(); }, [pts[0][0] + (pts[1][0] - pts[0][0]) * k / 20, pts[0][1] + (pts[1][1] - pts[0][1]) * k / 20]); await page.evaluate(() => window.glass.rub('lz', null)); };
  const r = { steps: [] };
  await set('fog', true); await rub([[CX + 6, CY + 150], [CX + 6, CY + 450]]); await run(3); r.on = await state();
  await set('fog', false); await run(700); r.off = await state();
  for (const w of ['fog', 'clear', 'rain', 'fog']) {
    const pts = w === 'rain' ? [[CX + 30, WET_Y], [CX + PW - 30, WET_Y]] : [[CX + 6, CY + 150], [CX + 6, CY + 450]];
    await set(w, false); const off = await shot(); await set(w, true); const before = await shot();
    await rub(pts); r.steps.push({ w, pts, off, before, now: await shot(), ...(await state()) });
  }
  return r;
}
// 使用者 12/22「擦完一直閃」：擦痕在的時候，相鄰兩幀整張畫面的平均差（0～255），擦痕圖上傳的那一幀和下一幀減掉其他幀（雨滴自己會動，只看跟著上傳跳的部分）
async function flickerRun(page) {
  const steps = w => page.evaluate(([w2, x0, x1, y]) => {
    window.glassOn = false; window.glass.force({ weather: w2, ms: Date.parse('2026-12-10T23:00:00+08:00'), wet: w2 === 'rain' ? 1 : 0 }); window.frame(); window.frame(); window.glassOn = true; window.frame(); window.frame();
    for (let k = 0; k <= 20; k++) { window.glass.rub('fl', x0 + (x1 - x0) * k / 20, y); window.frame(); } window.glass.rub('fl', null);
    for (let k = 0; k < 48; k++) window.frame(100); // 4.8 秒：推開的水與微霧已回來，只剩擦痕在淡
    const proto = WebGL2RenderingContext.prototype, sub = proto.texSubImage2D; const size = window.glass.diagnostics().wipe; let ups = 0; proto.texSubImage2D = function (...a) { if (size && a[4] === size[0] && a[5] === size[1]) ups++; return sub.apply(this, a); }; // 只數擦痕圖（水滴的資料、滑過的路徑圖每幀都傳）
    const at = [[], []]; let was = window.pixels(), last = false;
    try { for (let k = 0; k < 24; k++) { ups = 0; window.frame(); const now = window.pixels(), up = ups > 0; let s = 0; for (let i = 0; i < now.length; i++) s += Math.abs(now[i] - was[i]);
      if (k) at[up || last ? 1 : 0].push(s / now.length); was = now; last = up; } } finally { proto.texSubImage2D = sub; }
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    return { up: at[1].length, rest: at[0].length, jump: mean(at[1]) - mean(at[0]), wipe: Boolean(window.glass.diagnostics().wipe) };
  }, [w, CX + 30, CX + PW - 30, WET_Y]);
  const r = {}; for (const w of ['fog', 'rain']) r[w] = await steps(w);
  return r;
}
// R6（R5 驗收「擦完當下邊緣漸層寬度」）：畫布緩衝＝CSS 尺寸（?hi）的雨夜，擦一道橫的（同 pixelRun 雨），只取中線上下 70 px 的列
const EDGE_Y = WET_Y, EDGE_ROWS = [0, 140]; // 緩衝列（從下往上）
async function edgeRun(page, weather = 'rain', wait = true) { // wait：再等 4 秒拍一張
  const shot = async () => { await page.evaluate(() => { window.frame(); window.frame(); }); return page.evaluate(([a, b, w]) => window.pixels().slice(a * w * 4, b * w * 4), [...EDGE_ROWS, PW]); };
  await page.evaluate(a => { window.glassOn = false; window.glass.force({ weather: a[1], ms: a[0], wet: a[1] === 'fog' ? 0 : 1 }); }, [Date.parse('2026-12-10T23:00:00+08:00'), weather]);
  const off = await shot(); await page.evaluate(() => { window.glassOn = true; }); const before = await shot();
  const pts = [[CX + 30, EDGE_Y], [CX + PW - 30, EDGE_Y]];
  await page.evaluate(p => window.glass.rub('e', ...p), pts[0]);
  for (let k = 1; k <= 20; k++) await page.evaluate(([x, y]) => { window.glass.rub('e', x, y); window.frame(); }, [pts[0][0] + (pts[1][0] - pts[0][0]) * k / 20, EDGE_Y]);
  await page.evaluate(() => window.glass.rub('e', null));
  const now = await shot(); if (!wait) return { off, before, now }; await page.evaluate(() => { for (let i = 0; i < 40; i++) window.frame(100); }); // 4 秒
  return { off, before, now, s4: await shot() };
}
// 中線 ±d px、緩衝欄 x0～x1 的平均 |a − b|
export function edgeBox(a, b, x0, x1, d = 8) {
  const W = PW, rows = EDGE_ROWS[1] - EDGE_ROWS[0]; let s = 0, n = 0;
  for (let y = 0; y < rows; y++) { if (Math.abs(CY + PH - (EDGE_ROWS[0] + y + 0.5) - EDGE_Y) >= d) continue;
    for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } }
  return s / n / 3;
}
// 離中線 d px（0～59）那兩列、x 在擦痕中段（左右各留 80 px）的平均 |a − b|
export function edgeProfile(a, b) {
  const W = PW, rows = EDGE_ROWS[1] - EDGE_ROWS[0], out = [];
  for (let d = 0; d < 60; d++) { let s = 0, n = 0;
    for (let y = 0; y < rows; y++) { const cy = CY + PH - (EDGE_ROWS[0] + y + 0.5); if (Math.floor(Math.abs(cy - EDGE_Y)) !== d) continue;
      for (let x = 80; x < W - 80; x++) { const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } }
    out.push(n ? s / n / 3 : 0); }
  return out;
}
// 擦痕外圈 d px（lo≤d<hi）、中線下方（side 1）或上方（−1）的平均 |a − b|（x 同 edgeProfile）
export function edgeSide(a, b, side, lo = 15, hi = 45) {
  const W = PW, rows = EDGE_ROWS[1] - EDGE_ROWS[0]; let s = 0, n = 0;
  for (let y = 0; y < rows; y++) { const off = CY + PH - (EDGE_ROWS[0] + y + 0.5) - EDGE_Y; if (Math.sign(off) !== side || Math.abs(off) < lo || Math.abs(off) >= hi) continue;
    for (let x = 80; x < W - 80; x++) { const i = (y * W + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } }
  return s / n / 3;
}
const RIDGE_TERM = 'sizeOf(asp), Math.max(params.rain, params.wet));', NO_RIDGE = 'sizeOf(asp), 0);';
const SAND_TERM = 'uSand * (1.0 - 0.8 * fogGone)';
export async function measure(served = {}) {
  const r = await withPage(served, async (page, touch) => {
    const on = await gestures(page, touch, true), off = await gestures(page, touch, false);
    Object.assign(on, await windowSwipe(page, touch, true)); Object.assign(off, await windowSwipe(page, touch, false));
    const listeners = await page.evaluate(() => window.listeners.filter(l => l.rubs)), glassCalls = await page.evaluate(() => window.glassCalls);
    return { on, off, listeners, glassCalls, px: await pixelRun(page, ['rain', 'fog']), lazy: await lazyRun(page), flicker: await flickerRun(page) };
  });
  r.edge = (await withPage(served, async page => ({ edge: await edgeRun(page) }), '?hi')).edge;
  // 推開的水：雨停的濕玻璃上量（沒有新雨滴，差別只來自手指推的那些）
  const pool = src => withPage(src, async page => ({ pool: (await edgeRun(page, 'cloudy', false)).now }), '?hi');
  r.pool = (await pool(served)).pool;
  // 沒有推開積水的玻璃：同一道擦痕，只是手指不把水推到兩側（原檔，不吃變異；雨落在哪裡兩邊相同）
  r.pool0 = (await pool({ 'odin-glass.mjs': read('odin-glass.mjs').replace(RIDGE_TERM, NO_RIDGE) })).pool;
  // 沙天擦痕和無沙玻璃（著色器只把沙那一項設 0；原檔，不吃變異）各開一頁、從第一幀跑同樣多幀：12/22 起反光會飄，兩邊要停在同一刻才比得出沙
  r.px.sand = (await withPage(served, async page => ({ px: await pixelRun(page, ['sand']) }))).px.sand;
  r.px.sand.g0 = (await withPage({ 'odin-glass-glsl.mjs': read('odin-glass-glsl.mjs').replace(SAND_TERM, '0.0') }, async page => ({ px: await pixelRun(page, ['sand']) }))).px.sand;
  return r;
}
async function pixelRun(page, kinds) {
  {
    // 真 WebGL 像素：雨夜擦一道橫的（畫布上 1/3 高），霧天擦左邊一道直的，沙天同樣（沙另跑一頁「只把沙那一項設 0」的同一份著色器當無沙玻璃：反光等擦不掉的玻璃層不算沙）；擦前、擦完當下、2 秒、8 秒、14.5 秒，和玻璃關比
    const px = {};
    for (const [w, ms, pts] of [['rain', '23:00', [[CX + 30, WET_Y], [CX + PW - 30, WET_Y]]], ['fog', '23:00', [[CX + 6, CY + 150], [CX + 6, CY + 450]]], ['sand', '23:00', [[CX + 6, CY + 150], [CX + 6, CY + 450]]]].filter(([w]) => kinds.includes(w))) {
      const at = Date.parse(`2026-12-10T${ms}:00+08:00`);
      const shot = async () => { await page.evaluate(() => { window.frame(); window.frame(); }); return page.evaluate(() => window.pixels()); };
      await page.evaluate(([w2, a]) => { window.glassOn = false; window.glass.force({ weather: w2, ms: a, wet: w2 === 'rain' ? 1 : 0 }); }, [w, at]);
      const off2 = await shot();
      await page.evaluate(() => { window.glassOn = true; });
      const before = await shot();
      await page.evaluate(p => { window.glass.rub('px', ...p[0]); }, pts);
      for (let k = 1; k <= 20; k++) { const [a, b] = pts; await page.evaluate(([x, y]) => { window.glass.rub('px', x, y); window.frame(); }, [a[0] + (b[0] - a[0]) * k / 20, a[1] + (b[1] - a[1]) * k / 20]); }
      await page.evaluate(() => window.glass.rub('px', null));
      const now = await shot(), run = ms2 => page.evaluate(n => { for (let i = 0; i < n; i++) window.frame(100); }, Math.round(ms2 / 100)); // 等待：0.1 秒一步（照經過的時間算，和一格一格走一樣，少畫很多幀）
      await run(2000); const s2 = await shot();
      await run(2000); const s4 = await shot();
      await run(4000); const s8 = await shot();
      await run(w === 'rain' ? 14500 : 6500); // 雨天擦過的地方約 15 秒才濕回來
      px[w] = { off: off2, before, now, s2, s4, s8, s14: await shot(), pts };
    }
    return px;
  }
}

// 區域平均差（0～255）：畫布緩衝座標（readPixels 從下往上），fn(x, y) 用 CSS 座標判斷
// 去掉整片均勻差之後的平均差：擦過的濕玻璃那層薄水痕（R2 ③，整片一樣亮一點）不算，只看還剩的水滴紋理
const texture = (a, b, fn) => { const m = [0, 0, 0]; let n = 0; const each = f => { for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const cx = CX + (x + 0.5) * PW / CW, cy = CY + PH - (y + 0.5) * PH / CH; if (fn(cx, cy)) f((y * CW + x) * 4); } };
  each(i => { for (let k = 0; k < 3; k++) m[k] += a[i + k] - b[i + k]; n++; }); let s = 0; each(i => { for (let k = 0; k < 3; k++) s += Math.abs(a[i + k] - b[i + k] - m[k] / n); }); return s / n / 3; };
// 區域平均亮度差（有正負，0～255）：R5「帶內外亮度差」量法
const meanDiff = (a, b, fn) => { let s = 0, n = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const cx = CX + (x + 0.5) * PW / CW, cy = CY + PH - (y + 0.5) * PH / CH; if (!fn(cx, cy)) continue; const i = (y * CW + x) * 4; s += (a[i] + a[i + 1] + a[i + 2] - b[i] - b[i + 1] - b[i + 2]) / 3; n++; } return s / n; };
const region = (a, b, fn) => { let s = 0, n = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const cx = CX + (x + 0.5) * PW / CW, cy = CY + PH - (y + 0.5) * PH / CH; if (!fn(cx, cy)) continue; const i = (y * CW + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } return s / n / 3; };
// 擦痕裡看到的場景＝COMP_FS 的 4 個雙線性取樣（-1.5、+0.5 像素）＝以 (x-2..x+1, y-2..y+1) 的 4×4 平均（去原廠遮擋物網點）；邊緣照 CLAMP_TO_EDGE
const box4 = a => { const o = a.slice(), c = (v, n) => Math.min(n - 1, Math.max(0, v)); for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) for (let k = 0; k < 3; k++) { let t = 0; for (let j = -2; j <= 1; j++) for (let i = -2; i <= 1; i++) t += a[(c(y + j, CH) * CW + c(x + i, CW)) * 4 + k]; o[(y * CW + x) * 4 + k] = t / 16; } return o; };
const near = (pts, d) => (x, y) => { const [[ax, ay], [bx, by]] = pts, dx = bx - ax, dy = by - ay, s = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - ax - s * dx, y - ay - s * dy) < d; };
// 一塊裡面每個像素差多少，排起來正中間那個值（大部分地方是水珠之間的玻璃，水珠本身差很多也不影響）
const middle = (a, b, fn) => { const v = []; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const cx = CX + (x + 0.5) * PW / CW, cy = CY + PH - (y + 0.5) * PH / CH; if (!fn(cx, cy)) continue; const i = (y * CW + x) * 4; v.push((Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3); } return v.sort((p, q) => p - q)[v.length >> 1]; };
export function check(r) {
  const bad = [], ok = (c, m) => { if (!c) bad.push(m); };
  if (r.errors.length) bad.push(`page errors: ${r.errors[0]}`);
  const { on, off } = r;
  // ① 監聽：擦痕那幾支全部 passive、執行中 preventDefault／stopPropagation 0 次
  ok(r.listeners.length >= 4 && r.listeners.every(l => l.passive), `listeners: not all passive ${JSON.stringify(r.listeners)}`);
  ok(r.glassCalls === 0, `the glass's listeners prevented or stopped ${r.glassCalls} events`);
  // ② 搖桿軌跡、乾淨處轉鏡頭、雙指縮放：玻璃開／關完全相同
  ok(on.stick.sent.length > 0 && JSON.stringify(on.stick) === JSON.stringify(off.stick), `stick: on ${JSON.stringify(on.stick)} off ${JSON.stringify(off.stick)}`);
  ok(on.clean.looks.some(p => p !== null) && JSON.stringify(on.clean) === JSON.stringify(off.clean), `clean drag: on ${JSON.stringify(on.clean).slice(0, 200)} off ${JSON.stringify(off.clean).slice(0, 200)}`);
  ok(on.pinch.zooms > 0 && on.pinch.zooms === off.pinch.zooms, `pinch: zooms on ${on.pinch.zooms} off ${off.pinch.zooms}`);
  ok(on.pinch.rubs <= 2, `pinch: the first finger kept wiping (${on.pinch.rubs} rub calls; a pinch is not a wipe)`);
  // ③ 點地、點 NPC／UI：開／關相同
  const tapOf = x => JSON.stringify({ sent: x.sent, looks: x.looks, zooms: x.zooms, clicks: x.clicks }); // 點在霧上：玻璃收到按下／放開（不擦），移動指令與鏡頭照原本
  ok(on.tap.sent.length === 1 && tapOf(on.tap) === tapOf(off.tap), `tap: on ${JSON.stringify(on.tap)} off ${JSON.stringify(off.tap)}`);
  ok(on.npc.clicks === 1 && JSON.stringify(on.npc) === JSON.stringify(off.npc), `npc: on ${JSON.stringify(on.npc)} off ${JSON.stringify(off.npc)}`);
  // 使用者 ①：起點在霧上＝擦、不轉鏡頭；玻璃關＝照原廠轉
  ok(on.fog.rubs > 3 && !on.fog.looks.some(p => p !== null), `fog start, glass on: rubs ${on.fog.rubs} looks ${JSON.stringify(on.fog.looks)}`);
  ok(off.fog.rubs === 0 && off.fog.looks.some(p => p !== null), `fog start, glass off: rubs ${off.fog.rubs} turned ${off.fog.looks.length}`);
  // 一般視窗：往上滑頁面照捲（開／關相同），開著的時候同時擦
  // 捲動量含慣性（看事件之間的真實時間），開／關不會逐 px 相同：兩邊都要真的捲、差不超過三成（被擋住＝0）
  ok(on.scroll > 100 && off.scroll > 100 && Math.abs(on.scroll - off.scroll) < 0.3 * Math.max(on.scroll, off.scroll), `window scroll: on ${on.scroll} off ${off.scroll}`);
  ok(on.window.rubs > 3 && off.window.rubs === 0, `window wipe: on ${on.window.rubs} off ${off.window.rubs}`);
  ok(on.stick.rubs === 0 && on.tap.rubs <= 2 && on.clean.rubs === 0 && on.npc.rubs === 0, `rubs where it should not: stick ${on.stick.rubs} tap ${on.tap.rubs} (press＋let go only) clean ${on.clean.rubs}`);
  // R2 ④ 連筆：1.5 秒內從剛擦乾淨處起手＝接著擦、不轉；1.6 秒後＝轉鏡頭
  ok(on.chain.rubs > 3 && !on.chain.looks.some(p => p !== null), `chain: rubs ${on.chain.rubs} looks ${JSON.stringify(on.chain.looks)}`);
  ok(on.after.rubs === 0 && on.after.looks.some(p => p !== null), `after 1.6 s on the wiped place: rubs ${on.after.rubs}, turned ${on.after.looks.length}`);
  // 像素：擦完當下擦痕裡＝玻璃關的畫面（清楚；比的是做過 4×4 平均的玻璃關畫面，box4）、擦痕外照舊；霧 2 秒、8 秒還清楚（R2 ④ 維持 8～12 秒）；雨 8 秒水滴補回；14.5 秒全回；沙剩約 20%
  for (const w of ['rain', 'fog', 'sand']) {
    const p = r.px[w], band = near(p.pts, 12), soft = box4(p.off), was = region(p.before, p.off, band), now = region(p.now, soft, band), s2 = region(p.s2, soft, band), s8 = region(p.s8, soft, band), s14 = region(p.s14, p.off, band);
    const outside = (x, y) => !near(p.pts, 60)(x, y) && (w === 'rain' ? Math.abs(y - p.pts[0][1]) < 120 : x < CX + 20 && y > CY + 470);
    const keep = region(p.now, p.off, outside), keepWas = region(p.before, p.off, outside);
    ok(was > 3, `${w}: nothing on the glass to wipe (${was.toFixed(2)})`);
    if (w === 'sand') { const sWas = region(p.before, p.g0.before, band), sNow = region(p.now, p.g0.now, band); // 沙：和無沙玻璃（同一道擦痕）比
      ok(sWas > 3 && sNow > sWas * 0.1 && sNow < sWas * 0.35, `sand: about 20% left after the wipe (${(sNow / sWas).toFixed(2)} of ${sWas.toFixed(2)})`); }
    else if (w === 'rain') { const tex = texture(p.now, soft, band); // 雨：水滴紋理擦掉；擦過處留一層薄水痕（R2 ③），均勻、淡（< 三成）
      ok(tex < was * 0.12 && now < was * 0.3, `rain: the wiped band is not clear (texture ${tex.toFixed(2)}, film ${now.toFixed(2)} of ${was.toFixed(2)})`);
      ok(now > was * 0.1, `rain: no thin water film where it was wiped (R2 ③; ${now.toFixed(2)} of ${was.toFixed(2)})`);
      const film = middle(p.before, p.off, band); ok(film > 1, `rain: the wet glass has no haze between its drops (R2: unwiped wet glass is slightly blurred; the middle pixel differs by ${film.toFixed(2)})`); // R7：水珠一顆顆真的，之間只剩薄薄一層水氣（平均差從 20 多降到 11），所以看「中間那個像素」
      const at4 = region(p.s4, soft, band); ok(at4 < was * 0.2, `rain: wet again at 4 s (${at4.toFixed(2)} of ${was.toFixed(2)})`); }
    else ok(now < was * 0.12, `${w}: the wiped band is not clear (${now.toFixed(2)} of ${was.toFixed(2)})`);
    ok(keep > keepWas * 0.6, `${w}: outside the stroke was wiped too (${keep.toFixed(2)} of ${keepWas.toFixed(2)})`);
    if (w === 'fog') ok(s2 < was * 0.2 && s8 < was * 0.35, `fog: back too soon (2 s ${s2.toFixed(2)}, 8 s ${s8.toFixed(2)} of ${was.toFixed(2)})`);
    if (w === 'rain') ok(s8 < was * 0.1, `rain: wet again, or the water film stays, at 8 s (${s8.toFixed(2)} of ${was.toFixed(2)})`);
    ok(s14 > was * 0.75, `${w}: not back after ${w === 'rain' ? 22.5 : 14.5} s (${s14.toFixed(2)} of ${was.toFixed(2)})`);
  }
  // R5「擦完當下邊緣柔和、不是硬邊」（中控 R5 ②）：高解析雨夜，離中線的 |當下 − 玻璃關| 剖面，擦痕邊（14～30 px）相鄰一個像素最多跳多少（0～255）。
  // 實量：R5 過關的那版 4.9、R7 4.6、水氣的邊硬切（hazeHardEdge）6.9。R7 起不量「20%→80% 幾 px」：濕玻璃的水氣變薄，帶內外只差 7，量到的都是水珠
  { const pr = edgeProfile(r.edge.now, r.edge.off), step = Math.max(...pr.slice(15, 31).map((v, i) => Math.abs(v - pr[14 + i]))); ok(step < 6, `rain: the wiped band has a hard edge (${step.toFixed(1)} from one pixel to the next; want < 6)`); }
  // R5 ①「推開的積水聚成水珠、下緣多、上緣少（重力）」：擦完當下，外圈 15～45 px 和「沒有積水的同一道擦痕」比。R6 實量：下 3.57、上 1.23；拿掉積水（noRidge）＝0
  { const below = edgeSide(r.pool, r.pool0, 1), above = edgeSide(r.pool, r.pool0, -1);
    ok(below > 2 && below > 2 * above, `rain: no pushed water below the wiped band (below ${below.toFixed(2)}, above ${above.toFixed(2)}; want below > 2 and > 2× above)`); }
  // 使用者 12/24「擦乾淨的地方先不要再有雨水」取代 R5「邊緣霧 4 秒內咬回」：4 秒時擦痕靠右段（緩衝欄 290～330）還是乾淨的
  { const back = edgeBox(r.edge.s4, r.edge.off, 290, 330) / edgeBox(r.edge.before, r.edge.off, 290, 330);
    ok(back < 0.5, `rain: the wiped band is wet again at 4 s (${(100 * back).toFixed(0)}% of before; want < 50%)`); }
  for (const [w, f] of Object.entries(r.flicker)) ok(f.wipe && f.up >= 4 && f.rest >= 4 && Math.abs(f.jump) < 0.2, `flicker ${w}: the picture jumps ${f.jump.toFixed(3)} on the frames the wipe map is uploaded (${f.up} of ${f.up + f.rest}; want < 0.2, was 3.6 fog / 0.5 rain)`);
  // R6 #916：開著有一張後製緩衝＋擦痕貼圖；關 700 幀全放掉；換天氣後霧／雨照樣擦得開（晴天沒東西可擦，只看不報錯）
  const z = r.lazy;
  ok(z.on.live >= 1 && z.on.wipe && z.on.targets, `lazy post: glass on but no buffer/wipe ${JSON.stringify(z.on)}`);
  ok(z.off.live === 0 && !z.off.wipe && !z.off.targets, `lazy post: glass off 700 frames still holds ${JSON.stringify(z.off)}`);
  for (const st of z.steps.filter(s => s.w !== 'clear')) {
    const band = near(st.pts, 12), was = region(st.before, st.off, band), now = st.w === 'rain' ? texture(st.now, box4(st.off), band) : region(st.now, box4(st.off), band);
    ok(was > 3 && now < was * 0.12 && st.live >= 1, `lazy post: ${st.w} after off/on and weather change not wiped (${now.toFixed(2)} of ${was.toFixed(2)}, live ${st.live})`);
  }
  return bad;
}

void test('G3 擦痕（瀏覽器）：PLAN §6 三項驗證＋全螢幕／一般視窗都能擦、一般視窗照捲；淡霧區轉鏡頭、純點一下照原本、連筆；擦痕裡清楚、霧維持 8 秒、14.5 秒長回、雨天擦過約 15 秒才濕回來、沙剩 20%', { timeout: 400000 }, async t => {
  const r = await measure();
  for (const w of ['rain', 'fog', 'sand']) { const p = r.px[w], band = near(p.pts, 12), soft = box4(p.off); t.diagnostic(`${w}: before ${region(p.before, p.off, band).toFixed(2)} now ${region(p.now, soft, band).toFixed(2)} texture ${texture(p.now, soft, band).toFixed(2)}${w === 'sand' ? ` sandLeft ${(region(p.now, p.g0.now, band) / region(p.before, p.g0.before, band)).toFixed(2)}` : ''} 2s ${region(p.s2, soft, band).toFixed(2)} 4s Δ${(meanDiff(p.s4, p.before, band) - meanDiff(p.s4, p.before, (x, y) => near(p.pts, 45)(x, y) && !near(p.pts, 30)(x, y))).toFixed(2)} 8s ${region(p.s8, soft, band).toFixed(2)} 14.5s ${region(p.s14, p.off, band).toFixed(2)}`); }
  t.diagnostic(`flicker ${JSON.stringify(r.flicker)}`);
  t.diagnostic(`scroll ${r.on.scroll}/${r.off.scroll} rubs fog ${r.on.fog.rubs} window ${r.on.window.rubs} listeners ${r.listeners.length}`);
  assert.deepEqual(check(r), []);
});

// 變異：node 的換 odin-glass.mjs（暫存目錄，同目錄的相依檔照抄）；瀏覽器的換頁面拿到的原始碼。原文必須剛好出現一次。
const NODE_MUTANTS = {
  uploadOnDirtUnit: ['odin-glass.mjs', 'g.activeTexture(g.TEXTURE4); const wt = wipeTexture(g); g.bindTexture', 'const wt = wipeTexture(g); g.activeTexture(g.TEXTURE4); g.bindTexture'], // 使用者 12/22 的閃爍
  wipeOff: ['odin-glass.mjs', '  wipe: true,', '  wipe: false,'],
  claimsIgnoresWiped: ['odin-glass.mjs', 'return wiped(x, y) ? Boolean(writing) && !water :', 'return false ? true :'],
  chainIgnored: ['odin-glass.mjs', 'return wiped(x, y) ? Boolean(writing) && !water :', 'return wiped(x, y) ? false :'],
  chainForever: ['odin-glass.mjs', 'now() - lastRub < GLASS.rub.chain', 'true'],
  claimsIgnoresFog: ['odin-glass.mjs', ': misted(x, y) > 0.1;', ': false;'],
  wetWrites: ['odin-glass.mjs', 'Boolean(writing) && !water', 'Boolean(writing)'],
  middleWipes: ['odin-glass.mjs', 'water ? !middle', 'water ? true'],
  nearIgnored: ['odin-glass.mjs', 'near: 40,', 'near: 0,'],
  middleMisted: ['odin-glass.mjs', ', rim(u, v)); //', ', 1); //'],
  fogEverywhere: ['odin-glass.mjs', ' * smooth(0.23, 0, ed) + (p?.mist', ' + (p?.mist'],
  fogNotSpareHero: ['odin-glass.mjs', ' * (p?.k ?? 0) * edge;', ' * (p?.k ?? 0);'],
  mistNotSpareHero: ['odin-glass.mjs', '(p?.mist ?? 0) * smooth(0.5, 0.8, edge)', '(p?.mist ?? 0)'],
  mistOff: ['odin-glass.mjs', 'mist: GLASS.mist * smooth(0.5, 1, W.fog)', 'mist: 0'],
  mistNotSent: ['odin-glass.mjs', 'g.uniform1f(c.uMist, p.mist);', ''],
  lastPointOnly: ['odin-glass.mjs', 'for (const to of r.to.splice(0))', 'for (const to of r.to.splice(0).slice(-1))'],
  noPush: ['odin-glass.mjs', ' if (water) (beads ??= pushedDrops()).push(...seg, R, asp);', ''],
  pushNotSent: ['odin-glass.mjs', 'if (beads) for (const b of beads.list) {', 'if (false) for (const b of beads.list) {'],
  pushNoPath: ['odin-glass.mjs', 'if (b.v > 0) rain.mark(', 'if (false) rain.mark('],
  pushNeverFlows: ['odin-glass.mjs', 'if (b.r >= 0.9 * R) { b.go = true; cur[k] = null; }', ''],
  pushNeverLeaves: ['odin-glass.mjs', 'if (!b.go && b.age > 4) b.a -= dt;', ''],
  pushOnDryGlass: ['odin-glass.mjs', 'water = Math.max(params.rain, params.wet) > 0.2;', 'water = true;'],
  wideFinger: ['odin-glass.mjs', 'r: 15,', 'r: 30,'],
  sandNotMisted: ['odin-glass.mjs', '((p?.fog ?? 0) + (p?.sand ?? 0))', '(p?.fog ?? 0)'],
  flatStroke: ['odin-glass.mjs', 'const k = d < 1 ? 1 - 0.1 * d * d : 0.9 * smooth(1.6, 1, d)', 'const k = d < 1 ? 1 : 0'],
  fogSlow: ['odin-glass.mjs', 'fogS: 14,', 'fogS: 18,'],
  fogFast: ['odin-glass.mjs', 'fogS: 14,', 'fogS: 8,'],
  rainBackLikeFog: ['odin-glass.mjs', 'water ? GLASS.rub.rainS : GLASS.rub.fogS', 'GLASS.rub.fogS'],
  tapWipes: ['odin-glass.mjs', 'Math.hypot(x - r.x, y - r.y) > GLASS.rub.slop', 'true'],
  noFade: ['odin-glass.mjs', '    if (mask && t - fadeAt >= GLASS.rub.fadeMs) {', '    if (false) {'],
  keepsTexture: ['odin-glass.mjs', '    if (mask && !mask.live()) { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = null; }', ''],
  mapKeepsWipe: ['odin-glass.mjs', 'envAt = -Infinity; dropWipe(); }', 'envAt = -Infinity; }'],
  freeKeepsWipe: ['odin-glass.mjs', 'const free = () => { freeT(); freeWater(); dropWipe();', 'const free = () => { freeT(); freeWater();'],
  noUpload: ['odin-glass.mjs', '    if (!mask || !bytes) return wipeTex;', '    if (!mask || !bytes || wipeTex) return wipeTex;'],
  wipeNotSent: ['odin-glass.mjs', 'g.uniform1f(c.uWipeOn, wt ? 1 : 0);', 'g.uniform1f(c.uWipeOn, 0);'],
  wipeNotToBeads: ['odin-glass-water-gl.mjs', 'g.uniform1f(u.uWiped, wipe ? 1 : 0);', 'g.uniform1f(u.uWiped, 0);'],
  resizeDropsWipe: ['odin-glass.mjs', 'if (T && (T.w !== w || T.h !== h)) freeT();', 'if (T && (T.w !== w || T.h !== h)) { freeT(); dropWipe(); }'],
  bodyKeepsDrops: ['odin-glass.mjs', 'if (rainAt !== null) { rain.wipe(ax, ay, bx, by, R, size);', 'if (rainAt !== null) {'],
  bodyNoPath: ['odin-glass.mjs', ' rain.mark(bx * size[0], by * size[1], R, size); }', ' }'],
  bodyNotAsked: ['odin-glass.mjs', 'params.dew > 0.2 ? 0.1 : 0)', '0)'],
  releaseDropsLast: ['odin-glass.mjs', 'if (r.moved) lastRub = now(); r.done = true; }', 'if (r.moved) lastRub = now(); rubs.delete(id); }'],
  noEndDrop: ['odin-glass.mjs', '      if (last) { const { x, y, ux, uy, R, asp } = last;', '      if (false) { const { x, y, ux, uy, R, asp } = last;'],
  capReplacesLast: ['odin-glass.mjs', 'r.to = r.to.filter((_, i) => i % 2);', 'r.to.pop();'],
  restoredKeepsWipe: ['odin-glass.mjs', 'T = lightIn = null; wipeTex = null; mask?.again(); }', 'T = lightIn = null; }'],
  restoredNoUpload: ['odin-glass.mjs', 'T = lightIn = null; wipeTex = null; mask?.again(); }', 'T = lightIn = null; wipeTex = null; }'],
  sandNotSent: ['odin-glass.mjs', 'g.uniform1f(c.uSand, p.sand);', ''],
  claimsAnyPoint: ['odin-glass.mjs', "if (!b || x < b.left || x > b.right || y < b.top || y > b.bottom) return false;", 'if (!b) return false;'],
};
const BROWSER_MUTANTS = {
  rubNotPassive: ['odin-explore.mjs', 'const passive = { passive: true };', 'const passive = { passive: false };'],
  rubPrevents: ['odin-explore.mjs', "  win?.addEventListener('touchmove', event => { for (const t of event.changedTouches)", "  win?.addEventListener('touchmove', event => { event.preventDefault(); for (const t of event.changedTouches)"],
  rubberTurns: ['odin-explore.mjs', 'if (!rubber) look(event.clientX, event.clientY);', 'look(event.clientX, event.clientY);'],
  claimedNoPinch: ['odin-explore.mjs', '    rubber = wipe(event.clientX, event.clientY); // the glass', '    if (wipe(event.clientX, event.clientY)) return; rubber = false; // the glass'],
  rubInStick: ['odin-explore.mjs', "&& !(shown && !room && stickArea(x, y, view.innerWidth, view.innerHeight)) && wipe(x, y)", '&& wipe(x, y)'],
  pinchKeepsRub: ['odin-explore.mjs', 'if (event.touches.length > 1) { for (const id of rubbing) rubEnd(id); return; }', ''],
  noTouchRub: ['odin-explore.mjs', "for (const t of event.changedTouches) rubStart(`t${t.identifier}`, t.clientX, t.clientY, event.target);", ''],
  rubFromUi: ['odin-explore.mjs', "if (target?.closest?.('.console')?.parentElement === win && ", 'if ('],
  fogNotWiped: ['odin-glass-glsl.mjs', 'dry = 1.0 - max(fogGone, path);', 'dry = 1.0 - path;'],
  dropsNotWiped: ['odin-glass.mjs', 'rain.wipe(...seg, R * Math.min(1, 1 / asp), sizeOf(asp), Math.max(params.rain, params.wet));', ''],
  beadsNotWiped: ['odin-glass-water-gl.mjs', 'gone = max(gone, smoothstep(0.25, 0.55, wv)', 'gone = max(gone, 0.0 * smoothstep(0.25, 0.55, wv)'],
  rubberTapLost: ['odin-explore.mjs', 'if (tap && !turning) look(lookX, lookY);', 'if (tap && !turning && !rubber) look(lookX, lookY);'],
  filmOff: ['odin-glass-glsl.mjs', ' + vec3(0.85, 0.92, 1.0) * (0.006 + 0.014 * dirt.g) * uSoak * smoothstep(0.1, 0.8, wv) * uK;', ';'],
  hazeHardEdge: ['odin-glass-glsl.mjs', 'float fogGone = smoothstep(0.02, 0.3, wv - 0.05 * dirt.g)', 'float fogGone = step(0.5, wv)'], // 意圖不變：濕玻璃水氣的邊硬切
  hazeNeverBack: ['odin-glass.mjs', 'const bite = 1 - smooth(1200, 3800, t - inkAt),', 'const bite = 1,'],
  noRidge: ['odin-glass.mjs', RIDGE_TERM, NO_RIDGE], // 意圖不變：推開的水不畫
  hazeOff: ['odin-glass.mjs', 'g.uniform1f(c.uFilm, film);', 'g.uniform1f(c.uFilm, 0);'],
  sandAllWiped: ['odin-glass-glsl.mjs', 'uSand * (1.0 - 0.8 * fogGone)', 'uSand * (1.0 - fogGone)'],
  offKeepsTargets: ['odin-glass.mjs', 'if (!on) free();', 'if (!on) {}'], // R6 #916：玻璃關了還抱著目標與擦痕貼圖（12/22 錨點同步「讓開」：關＝on 為假）
};
// GLASS_WIPE_MUTANTS＝逗號分隔的變異名：只跑這幾個（分段跑；沒設＝全部）
const picked = name => !process.env.GLASS_WIPE_MUTANTS || process.env.GLASS_WIPE_MUTANTS.split(',').includes(name);
void test('G3 擦痕：每個變異都讓某一條變紅', { timeout: 3000000 }, async t => {
  const survived = []; // 跑完全部才報（一次看到所有存活的）
  const files = ['odin-glass.mjs', 'odin-dof.mjs', 'odin-gfx-sky.mjs', 'odin-gfx-glsl.mjs', 'odin-gfx-rain.mjs', 'odin-glass-glsl.mjs', 'odin-glass-water.mjs', 'odin-glass-water-gl.mjs'];
  for (const [name, [file, from, to]] of Object.entries(NODE_MUTANTS)) {
    if (!picked(name)) continue;
    const src = read(file); assert.equal(src.split(from).length - 1, 1, `${name}: its text is in ${file} once`);
    const dir = mkdtempSync(join(tmpdir(), 'glass-wipe-'));
    try {
      for (const f of files) cpSync(join(DASH, f), join(dir, f));
      writeFileSync(join(dir, file), src.replace(from, () => to));
      const bad = await nodeChecks(await import(pathToFileURL(join(dir, 'odin-glass.mjs')).href));
      if (bad.length) t.diagnostic(`${name}: red (${bad.length}) ${bad[0]}`); else survived.push(name);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  for (const [name, [file, from, to]] of Object.entries(BROWSER_MUTANTS)) {
    if (!picked(name)) continue;
    const src = read(file); assert.equal(src.split(from).length - 1, 1, `${name}: its text is in ${file} once`);
    const bad = check(await measure({ [file]: src.replace(from, () => to) }));
    if (bad.length) t.diagnostic(`${name}: red (${bad.length}) ${bad.map(m => m.slice(0, 110)).join(' ‖ ')}`); else survived.push(name);
  }
  assert.deepEqual(survived, [], 'survived');
});
