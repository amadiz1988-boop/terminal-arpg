// G8L-211 諸神黃昏斷界接線的純邏輯：死亡封包扣住與放出、怪算誰的、出招時鏡頭怎麼停與怎麼接回（真的導演）、蓄力時一格只備一件、借用後製緩衝、素材登記與署名。
// 期望的出處＝g211-odin-strike prompt.txt R40 的條文與 Native persistent_agent_farm.cpp farm_monster_owned_by_other，寫在每一項。頁面整條在 test-g211-odin-strike-page.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as hunting from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import { installLazyPost } from '../ops/ro-stack/dashboard/odin-rbl-post-lazy.mjs';
import { REEL, createReel } from '../ops/ro-stack/dashboard/odin-strike-camera.mjs';
import { createDeathHold, createOwners } from '../ops/ro-stack/dashboard/odin-strike-link.mjs';
import { GRADE_FILES, INK_FILES, NEBULAE, NOTE_FILES, STRIKE_ART } from '../ops/ro-stack/dashboard/odin-strike-nebulae.mjs';
import { GRADES, POP } from '../ops/ro-stack/dashboard/odin-strike-ready.mjs';
import { STRIPS, createPrep, strips } from '../ops/ro-stack/dashboard/odin-strike-prep.mjs';
import { LOOKS, NOTE_SKINS } from '../ops/ro-stack/dashboard/odin-strike-notes.mjs';
import { cut } from '../ops/ro-stack/dashboard/odin-strike-notes-pen.mjs';
import { hunt, shotId, world } from './lib/odin-hunt-rules.mjs';
const { createHuntDirector } = hunting;

// ---- 死亡封包（R40-4「先到先扣住，等第 10 段才倒…一律立刻放出，不准留下打不死的殘影」）
const rig = () => { const waiting = new Set(), fed = [], hold = createDeathHold({ holding: id => waiting.has(id), feed: e => fed.push(e.id) }); return { waiting, fed, hold, die: id => hold.take({ e: 'out', id, why: 1 }) }; };
test('死亡：在等第 10 段的先扣住，段落一到就放、只放一次；不在這一刀裡的、不是死亡的，一律不攔', () => {
  const { waiting, fed, hold, die } = rig(); for (const id of [1, 2, 3]) waiting.add(id); assert.equal(die(1), false, '還沒出招：不扣'); hold.arm(); assert.deepEqual([die(1), die(2), die(9)], [true, true, false]); assert.equal(hold.take({ e: 'out', id: 3, why: 0 }), false, '走出視野不是死亡'); assert.equal(hold.take({ e: 'hp', id: 3, hp: 0 }), false); assert.deepEqual([fed, hold.size()], [[], 2]);
  hold.release(1); hold.release(1); hold.release(77); assert.deepEqual([fed, hold.size()], [[1], 1]); hold.arm(); assert.equal(hold.size(), 1, '新的一刀不會丟掉還扣著的');
});
test('數字排好之後：不在畫面上的沒有第 10 段可等，馬上放；全部放出之後這一刀不再扣、下一刀才又開始扣', () => {
  const { waiting, fed, hold, die } = rig(); hold.arm(); for (const id of [1, 2, 3, 4]) { waiting.add(id); die(id); } waiting.delete(2); waiting.delete(4); hold.sweep(); assert.deepEqual(fed, [2, 4]);
  hold.letGo(); assert.deepEqual([fed, hold.size()], [[2, 4, 1, 3], 0]); waiting.add(5); assert.equal(die(5), false, '放過就不再扣'); hold.arm(); assert.equal(die(5), true);
});
test('怪算誰的：先打到的人；正在打我的一定算我的；別人的不算進「打得到幾隻」（R32「別人正在打的」）', () => {
  const o = createOwners(() => 10), pc = id => o.note({ e: 'in', kd: 'pc', id }), hit = (s, t, dmg = 5, e = 'act') => o.note({ e, s, t, dmg }); pc(20); o.note({ e: 'in', kd: 'mob', id: 1 }); assert.equal(o.mine(1), true, '沒人打過'); hit(20, 1); assert.equal(o.mine(1), false, '別的玩家先打'); hit(10, 1); assert.equal(o.mine(1), false, '後打的不算'); hit(1, 10); assert.equal(o.mine(1), true, '牠反過來打我');
  hit(10, 2); hit(20, 2); assert.equal(o.mine(2), true, '我先打的'); hit(20, 3, 0); assert.equal(o.mine(3), true, '沒打中不算'); hit(20, 3, 9, 'skl'); assert.equal(o.mine(3), false, '技能也算'); hit(99, 4); assert.equal(o.mine(4), true, '怪打怪、不認得的人不算'); o.note({ e: 'out', id: 3, why: 1 }); assert.equal(o.mine(3), true, '同編號重生從頭算'); o.note({ e: 'out', id: 20, why: 0 }); hit(20, 5); assert.equal(o.mine(5), true, '那個人走了'); o.clear(); assert.equal(o.mine(1), true);
});

// ---- 鏡頭（R40-3「運鏡中的鏡頭在出招時怎麼停、演完怎麼接回，選最不生硬的做法」）
const stub = () => { const seen = [], d = { on: () => true, frame(t) { seen.push(t); return { main: { eye: [t / 100, 0, 5], aim: [t / 100, 4, 0], fov: 30 }, pip: 'p', comic: 'c', cut: true }; }, fold: t => seen.push(['fold', t]), set: (on, t) => seen.push(['set', t]), map: (t, tp) => seen.push(['map', t, tp]), hold: t => seen.push(['hold', t]), event: (e, t) => seen.push(['event', t]), optics: () => 'o', diagnostics: t => ({ t, departing: false, comic: null }) }; return { seen, d }; };
test('沒出招：導演收到的時間、回傳的節目，和沒包一樣（同一個物件）', () => {
  const { seen, d } = stub(), reel = createReel({ now: () => 0 }), w = reel.wrap(d); let raw = null; const keep = d.frame; d.frame = t => (raw = keep(t)); for (const t of [1000, 1016, 9000]) assert.equal(w.frame(t), raw); w.event({}, 9001); w.hold(9002); w.map(9003, true); w.set(true, 9004); w.fold(9005); assert.deepEqual(seen, [1000, 1016, 9000, ['event', 9001], ['hold', 9002], ['map', 9003, true], ['set', 9004], ['fold', 9005]]); assert.deepEqual([w.optics(), w.diagnostics(9006).t, w.diagnostics().t], ['o', 9006, undefined]); assert.deepEqual([reel.busy(), reel.away(), reel.skipped()], [false, false, false]);
});
test('手指按下 0.45 秒內慢到停、停著不換鏡只跟主角、走的時候 1.4 秒內接回去；定格那幾秒不算進導演的時間', () => {
  let t = 5000, hero = [10, 10, 0]; const { seen, d } = stub(), reel = createReel({ now: () => t, hero: () => hero }), w = reel.wrap(d), x = [], run = ms => { for (let i = 0; i < ms; i += 16) { t += 16; const s = w.frame(t); x.push(s.main.eye[0]); } return w.frame(t); }, pace = () => x.at(-1) - x.at(-2);
  run(160); const full = pace(); assert.ok(Math.abs(full - 0.16) < 1e-9); reel.stop(); run(REEL.stopMs + 32); const speeds = x.slice(11).map((v, i) => v - x[10 + i]); assert.ok(speeds.every((v, i) => !i || v <= speeds[i - 1] + 1e-9), '越來越慢'); assert.ok(speeds[4] > full * 0.6 && speeds[14] < full * 0.6 && speeds[14] > 0, '慢慢減速，不是一按就定住'); const held = w.frame(t), calls = seen.length; run(3000); assert.deepEqual([seen.length, w.frame(t).main, w.frame(t).pip, w.frame(t).comic, w.frame(t).cut], [calls, held.main, null, null, false], '停著：不問導演、不換鏡、沒有小視窗與分格');
  hero = [16, 10, 0]; t += 16; assert.ok(w.frame(t).main.eye[0] - held.main.eye[0] < 1, '主角一步走遠，鏡頭慢慢跟，不是一下子到'); run(1600); assert.ok(Math.abs(w.frame(t).main.eye[0] - held.main.eye[0] - 6) < 0.05 && Math.abs(w.frame(t).main.aim[0] - held.main.aim[0] - 6) < 0.05, '主角走開，鏡頭平移跟上、角度不變'); const before = seen.filter(Number.isFinite).at(-1), at = w.frame(t).main.eye[0]; t += 7000; w.frame(t); assert.equal(seen.filter(Number.isFinite).at(-1), before, '定格 7 秒導演不知道');
  { const other = stub(), r2 = createReel({ now: () => t, hero: () => hero }), w2 = r2.wrap(other.d); w2.frame(t); r2.stop(); t += REEL.stopMs; w2.frame(t); w2.frame(t += 16); hero = [30, 10, 0]; for (let i = 0; i < 100; i++) w2.frame(t += 16); const far = w2.frame(t).main.eye[0]; w2.map(t, false); hero = [50, 80, 0]; const fresh = w2.frame(t += 16).main.eye[0]; assert.ok(far - fresh > 10, `換圖：停著時跟主角走的那一段不帶過去（${far} → ${fresh}）`); r2.go(); for (let i = 0; i < 100; i++) w2.frame(t += 16); hero = [90, 80, 0]; const was = w2.frame(t += 16).main.eye[0]; r2.stop(); t += REEL.stopMs; const next = w2.frame(t).main.eye[0]; assert.ok(Math.abs(next - was) < 1, `下一刀從現在的位置算，不是上一刀的（${was} → ${next}）`); t -= 3232 + REEL.stopMs; t -= 1616 + REEL.stopMs + 16; hero = [16, 10, 0]; }
  reel.go(); t += 16; const first = w.frame(t).main.eye[0]; assert.ok(Math.abs(first - at) < 0.1, `接回的第一幀沒有跳：${first - at}`); assert.ok(seen.filter(Number.isFinite).at(-1) - before < 5, '從停下來的那一刻接著走'); let last = first, most = 0; for (let i = 0; i < 100; i++) { t += 16; const v = w.frame(t).main.eye[0]; most = Math.max(most, Math.abs(v - last)); last = v; } assert.ok(most < full + 0.12, `接回途中一幀最多移 ${most}`); assert.equal(reel.state().pace, 1); const n = seen.length; w.frame(t + 16); assert.ok(Math.abs(seen[n] - (t + 16 - reel.state().behind)) < 1e-6);
});
test('可以斬了＝不離場、不分格、正在分格的合回一格；離場、分格、怪物的視角＝主畫面不是主角那一幕（圈先收起來）；定格後的第一幀不當成卡頓（只算一次）', () => {
  const { seen, d } = stub(); let diag = { departing: false, comic: null }; d.diagnostics = () => diag; const reel = createReel({ now: () => 0 }), w = reel.wrap(d); reel.ready(true); assert.equal(reel.busy(), true); w.frame(100); assert.deepEqual(seen[0], ['fold', 100]); reel.ready(false); assert.equal(reel.busy(), false); diag = { departing: true, comic: null }; assert.equal(reel.away(), true); diag = { departing: false, comic: '2a' }; assert.equal(reel.away(), true); for (const [shot, away] of [['N6', true], ['N6c', false], ['N4', false]]) { diag = { departing: false, comic: null, shot }; assert.equal(reel.away(), away, shot); } d.on = () => false; assert.equal(createReel().away(), false); reel.froze(); assert.deepEqual([reel.skipped(), reel.skipped()], [true, false]);
});
test('真的導演：出招前後畫面連續、中間一刀不剪、演完同一鏡接著滑', () => {
  const mobs = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, position: [100 + 4 * Math.cos(i), 100 + 4 * Math.sin(i), 0] })), hero = { position: [100, 100, 0] }; let t = 1e6;
  const reel = createReel({ now: () => t, hero: () => hero.position }), d = reel.wrap(createHuntDirector({ hero: () => hero, entity: id => mobs.find(m => m.id === id), selfId: () => 1, mobs: () => mobs, aspect: () => 0.46, pip: () => !reel.busy(), panels: () => (reel.busy() ? 0 : 5) }));
  d.set(true, t); const go = ms => { const out = []; for (let i = 0; i < ms; i += 16) { t += 16; if (i % 800 === 0) { d.event({ e: 'act', s: 1, t: 100, ty: 0, dmg: 5, at: t }, t); } out.push(d.frame(t)); } return out; }, jump = list => list.reduce((m, s, i) => (i ? Math.max(m, Math.hypot(...s.main.eye.map((v, k) => v - list[i - 1].main.eye[k]))) : m), 0);
  go(6000); const cuts = d.diagnostics(t).cuts, shot = d.diagnostics(t).shot, last = d.frame(t); reel.ready(true); reel.stop(); const slow = go(700), stopped = slow.at(-1); assert.ok(jump([last, ...slow]) < 0.6); t += 6900; reel.froze(); const after = go(1600); assert.deepEqual(after[0].main, stopped.main, '合上後的第一幀和定格那張同一個鏡位'); assert.equal(jump(after), 0, '跳數字時不動'); assert.equal(d.diagnostics(t).cuts, cuts, '從按下到數字跳完一刀都沒剪'); reel.ready(false); reel.go(); const back = go(700); assert.ok(jump([after.at(-1), ...back]) < 0.6, `接回去沒有跳 ${jump([after.at(-1), ...back])}`); assert.equal(d.diagnostics(t).shot.replace('G:', ''), shot.replace('G:', ''), '同一鏡接著演');
});

test('圈正在縮＝導演先別切（沉浸八條之三、中控 12/23 裁定）：四分鐘裡每一次在縮圈途中換鏡，都是主角已經 0.4 秒不在畫面裡；空拍照樣換鏡；被擋住、角色有危險照樣切', () => {
  const film = (steady, ms = 240000) => { let w = null; w = world({ ...hunting, createHuntDirector: o => createHuntDirector({ ...o, steady: () => steady(w) }) }); w.pip = false; w.director.set(true, w.tick); w.run(ms, hunt(w, { smooth: true })); return w; }, shot = w => shotId(w.director.diagnostics(w.tick)), closing = tick => tick % 3000 < 2300; // 慢速：一圈 3 秒、縮圈到判定窗結束 2.3 秒；真的那一圈由 odin-strike-ready.mjs steady 給（另有測試）
  const count = ({ frames: F, aspect }) => { let all = 0, inside = 0, early = 0; const gone = i => { const at = hunting.project(F[i - 1].out.main, [F[i].hero[0], F[i].hero[1], F[i].hero[2] + 0.8], aspect); return Math.abs(at.sx) > 1 || Math.abs(at.sy) > 1; }; for (let i = 30; i < F.length; i++) { const was = shotId(F[i - 1].d); if (shotId(F[i].d) === was) continue; all++; if (!closing(F[i].at) || was === 'N6') continue; inside++; if (!Array.from({ length: 25 }, (_, k) => i - 1 - k).every(gone)) early++; } return { all, inside, early }; };
  const plain = count(film(() => false)), held = count(film(w => shot(w) !== 'N6' && closing(w.tick))); assert.ok(plain.early > 25, `沒有這一條時，縮圈途中常常換鏡：${plain.early}`); assert.equal(held.early, 0, '縮圈途中不換鏡（主角不見了例外）'); assert.ok(held.all > plain.all * 0.7, `空拍照樣換：${held.all}／${plain.all}`);
  const w = film(() => true, 20000), from = shot(w), at = w.tick; w.run(3000); assert.equal(shot(w), from); w.blocked = true; while (shot(w) === from && w.tick < at + 9000) w.run(16); assert.ok(w.tick - at - 3000 < 1500, `被擋住：${w.tick - at - 3000} 毫秒後換`); w.blocked = false; const { cuts } = w.director.diagnostics(w.tick); w.hp = 0.1; w.run(16); assert.equal(w.director.diagnostics(w.tick).cuts, cuts + 1, '出事回主機：同一格就切');
});
test('按中的那一刻不切鏡：縮圈時按住沒換的鏡頭，不會在按下去之後、鏡頭還在慢慢停的那 0.45 秒跳出來；整刀演完才照常換', () => {
  const press = keep => { let w = null, cuts = 0, later = 0, t = 0; const reel = createReel({ now: () => t, hero: () => w.hero.position }); let closing = true; reel.closes(() => closing); // 每 9.3 秒按中一次：前面 2.3 秒在縮圈，按下去鏡頭開始停，停 3 秒，再走
    w = world({ ...hunting, createHuntDirector: o => { const d = createHuntDirector({ ...o, steady: reel.steady, pip: () => false }); return reel.wrap(d); } }); w.director.set(true, w.tick); const play = hunt(w, { smooth: true }), run = ms => { for (const end = w.tick + ms; w.tick < end;) { t = w.tick + 16; w.run(16, play); } }, shots = () => { const d = w.director.diagnostics(w.tick); return `${d.cuts} ${shotId(d)}`; };
    for (let n = 0; n < 24; n++) { closing = false; run(1500 + n * 131); closing = true; run(2300); const was = shots(); closing = keep; reel.stop(); run(REEL.stopMs + 32); if (shots() !== was) cuts++; run(3000); reel.go(); closing = false; const from = shots(); run(4000); if (shots() !== from) later++; } return [cuts, later]; };
  const [loose] = press(false), [held, later] = press(true); assert.ok(loose >= 4, `按中就放開「先別切」：24 次有 ${loose} 次剛按下就換鏡`); assert.equal(held, 0); assert.ok(later >= 8, `演完照常換 ${later}`);
});
test('斷界的圈接到導演：reel.closes 給的函式每次現問；沒有斷界（沒接）就是沒在縮', () => {
  const reel = createReel(); assert.equal(reel.steady(), false); let v = true; reel.closes(() => v); assert.equal(reel.steady(), true); v = false; assert.equal(reel.steady(), false); const src = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'); assert.match(src('odin-hunt-stage.mjs'), /steady: \(\) => reel\.steady\(\)/); assert.match(src('odin-strike-stage.mjs'), /reel\.closes\(strike\.steady\)/);
});

// ---- 備料（R40-6「拆到蓄力七成之後的好幾格先備好」）
test('一格只做一件、照排的順序；做完接著做的插在前面；等輪到的下載也一格一個；要出招時剩下的一次做完；一件壞掉不擋後面', async () => {
  const p = createPrep(), log = []; p.add(() => log.push('a'), () => { log.push('b'); p.next(() => log.push('b1'), () => log.push('b2')); }, () => { throw new Error('壞'); }, () => log.push('c')); const turn = p.turn().then(() => log.push('下載')); const warn = console.warn; console.warn = () => {}; for (let i = 0; i < 4; i++) { const n = log.length; assert.equal(p.step(), true); assert.equal(log.length, n + 1); } assert.deepEqual(log, ['a', 'b', 'b1', 'b2']); p.step(); await Promise.resolve(); assert.equal(log.includes('下載'), false); p.finish(); console.warn = warn; await turn; assert.deepEqual(log, ['a', 'b', 'b1', 'b2', 'c', '下載']); assert.deepEqual([p.step(), p.left()], [false, 0]);
});
test('大圖切條上傳：拼起來剛好是整張、不重疊；字圖只取一個通道', () => {
  for (const [w, h, one] of [[1024, 1024, false], [1536, 1024, true], [64, 60, false], [10, 3, true]]) { const calls = [], state = {}; let made = null; const gl = new Proxy({}, { get: (_, k) => (k === 'createTexture' ? () => 'tex' : k === 'texStorage2D' ? (...a) => { made = a; } : k === 'pixelStorei' ? (n, v) => { state[n] = v; } : k === 'texSubImage2D' ? (...a) => calls.push({ y: a[3], rows: a[5], format: a[6], skip: state.UNPACK_SKIP_ROWS }) : typeof k === 'string' && k === k.toUpperCase() ? k : () => {}) });
    const { tex, jobs } = strips(gl, { width: w, height: h }, { one }); assert.equal(tex, 'tex'); assert.deepEqual(made.slice(2), [one ? 'R8' : 'RGBA8', w, h]); assert.ok(jobs.length <= STRIPS && (h < STRIPS || jobs.length > 1)); for (const job of jobs) { const n = calls.length; job(); assert.equal(calls.length, n + 1, '一件傳一條'); } let y = 0; for (const c of calls) { assert.deepEqual([c.y, c.skip, c.format], [y, y, one ? 'RED' : 'RGBA']); y += c.rows; } assert.equal(y, h); assert.equal(state.UNPACK_SKIP_ROWS, 0, '解包參數還原'); }
});
test('定格的畫面放在後製這一幀借過的那張：沒有效果在跑＝沒有；不新增全畫面緩衝', () => {
  let made = 0; const PostProcess = { fx: 0, createFramebuffer: () => ({ framebuffer: {}, texture: `t${++made}`, rbo: {} }), createFbo() {}, validateBuffers(gl) { this.a = this.createFbo(gl, 8, 8, this.a); this.b = this.createFbo(gl, 8, 8, this.b); }, recreateFbo() {}, clean() {}, restartModules() {}, prepare(gl) { this.validateBuffers(gl); if (this.fx) void this.a.framebuffer; } }, gl = { isTexture: () => true, isRenderbuffer: () => true, isFramebuffer: () => true, deleteTexture() {}, deleteRenderbuffer() {}, deleteFramebuffer() {} };
  const lazy = installLazyPost({ PostProcess }); PostProcess.prepare(gl); assert.equal(lazy.used(), null); PostProcess.fx = 1; PostProcess.prepare(gl); assert.equal(lazy.used(), 't1'); PostProcess.prepare(gl); assert.deepEqual([lazy.used(), made], ['t1', 1]);
});

// ---- 素材與署名（R40-8）
test('等級字兩套各四張：每一級都有、網址帶雜湊、一套不到 220 KB（每次集滿只載抽到的那一套）；最高的字也放得進主角頭上那一塊（高不超過寬的 0.68）', () => {
  assert.deepEqual(Object.keys(STRIKE_ART.grades), ['word', 'ink']); const seen = new Set(); for (const [set, files] of Object.entries(GRADE_FILES)) { assert.deepEqual(Object.keys(files), Object.keys(GRADES)); assert.ok(Object.values(files).reduce((s, f) => s + f.bytes, 0) < 220000); for (const [grade, f] of Object.entries(files)) { assert.match(f.sha256, /^[0-9a-f]{64}$/); seen.add(f.sha256); const art = STRIKE_ART.grades[set][grade]; assert.equal(art.url, `/ro/client/sky/strike-grade-${set}-${grade}.webp?v=${f.sha256.slice(0, 12)}`); assert.ok(Math.abs(art.ratio - f.h / f.w) < 1e-9 && art.ratio < 0.68); assert.ok(f.w >= POP[grade].wide * 390 * 2, '手機上不糊'); } } assert.equal(seen.size, 8);
});
test('節奏手勢外觀的圖集：一張、不到 100 KB、網址帶雜湊、放在天空照片的資料夾；大小和畫筆認得的一樣（切錯格整圈都會花掉）', () => {
  assert.deepEqual(Object.keys(STRIKE_ART.notes), Object.keys(NOTE_FILES)); const f = NOTE_FILES.notes; assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.bytes < 1e5); assert.equal(STRIKE_ART.notes.notes, `/ro/client/sky/strike-notes.webp?v=${f.sha256.slice(0, 12)}`); assert.deepEqual(cut([0, 0, f.w, f.h]), [0, 0, 1, 1]);
  for (const look of LOOKS) if (NOTE_SKINS[look].extra) assert.ok(NOTE_FILES[NOTE_SKINS[look].extra], `${look} 要的圖沒登記`);
});
test('28 個檔都登記了雜湊與大小、網址帶雜湊、放在天空照片的資料夾；總共不到 1.2 MB；身上星雲每一輪只要 25 KB 以下；13 張星雲的原圖都在設定頁那行署名裡', () => {
  const rows = [...NEBULAE.map(n => [n.name, n]), ...NEBULAE.map(n => [`${n.name}-a`, n.aura]), ...Object.entries(INK_FILES)]; assert.equal(new Set(rows.map(([, f]) => f.sha256)).size, 28); for (const [, f] of rows) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.bytes > 5000 && f.bytes < 120000); } assert.ok(rows.reduce((s, [, f]) => s + f.bytes, 0) < 1.2e6); for (const n of NEBULAE) assert.ok(n.aura.bytes < 25000, n.name);
  for (const n of STRIKE_ART.nebulae) assert.equal(n.url, `/ro/client/sky/strike-${n.name}.webp?v=${n.sha256.slice(0, 12)}`); for (const n of STRIKE_ART.nebulae) assert.equal(n.aura, `/ro/client/sky/strike-${n.name}-a.webp?v=${NEBULAE.find(q => q.name === n.name).aura.sha256.slice(0, 12)}`); assert.equal(STRIKE_ART.words, `/ro/client/sky/strike-name.webp?v=${INK_FILES.name.sha256.slice(0, 12)}`); assert.equal(STRIKE_ART.digits, `/ro/client/sky/strike-digits.webp?v=${INK_FILES.digits.sha256.slice(0, 12)}`);
  const line = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8').match(/<p id="skyCredits"[^>]*><small>([^<]+)</)[1], zh = { cathead: '貓頭星雲', cliffs: '宇宙懸崖', tarantula: '蜘蛛星雲', pillars: '創生之柱', lion: '獅子', trifid: '三裂星雲', yso: '年輕恆星' }; for (const from of new Set(NEBULAE.map(n => n.from))) assert.ok(line.includes(zh[from]), `${from} 沒署名：${line}`);
});
