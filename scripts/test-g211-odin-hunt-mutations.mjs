// G8L-211 狩獵沉浸正式版 第 1、2 包：導演（odin-hunt-director.mjs）、航線（odin-hunt-flight.mjs）與漫畫分格（odin-hunt-comic.mjs，第 2 包）的判斷，逐個在記憶體內變異（不寫檔：變異體從 data: URL 載入，
// LESSONS C8），必須被規則表殺掉（scripts/lib/odin-hunt-rules.mjs、odin-hunt-flight-rules.mjs、odin-hunt-comic-rules.mjs；公開入口 createHuntDirector、planDeparture 與匯出的純函式）。
// 一個判斷／比較／守衛一個變異：改條件或刪敘述（LESSONS M36）。變異表列在 REPORT 的「函式 → 判斷 → 變異」對照。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RULES } from './lib/odin-hunt-rules.mjs';
import { FLIGHT_RULES } from './lib/odin-hunt-flight-rules.mjs';
import { COMIC_RULES } from './lib/odin-hunt-comic-rules.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const DIRECTOR = read('odin-hunt-director.mjs'), FLIGHT = read('odin-hunt-flight.mjs'), COMIC = read('odin-hunt-comic.mjs');
const IMPORT = "from './odin-hunt-flight.mjs';", COMIC_IMPORT = "from './odin-hunt-comic.mjs';";
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
assert.equal(DIRECTOR.split(IMPORT).length, 2, 'the director imports the flight module once');
assert.equal(DIRECTOR.split(COMIC_IMPORT).length, 2, 'the director imports the comic module once');
// 導演的變異體載入未變異的航線與分格；航線、分格的變異體同時當成導演的航線、分格（導演的規則也跑，例如防暈由 pace 保證）。
const loadDirector = (director, flight = FLIGHT, comic = COMIC) =>
  import(url(director.replace(IMPORT, `from ${JSON.stringify(url(flight))};`).replace(COMIC_IMPORT, `from ${JSON.stringify(url(comic))};`)));
// 導演吃兩張表：第 1 包的 RULES 與第 2 包的 COMIC_RULES（後者第二個參數是導演實際載入的分格模組）。
const DIRECTOR_RULES = [...RULES, ...COMIC_RULES];
function verdict(mod, rules, comic) {
  for (const [name, rule] of rules) { try { rule(mod, comic); } catch (error) { return `${name}${error instanceof assert.AssertionError ? '' : ` (threw ${error?.name}: ${String(error?.message).slice(0, 80)})`}`; } }
  return null;
}

// [名稱, 原文（檔內恰一次）, 變異]
const DIRECTOR_MUTANTS = [
  // 配額（規則 7）
  ['配額：不清舊的切（永遠不回補）', 'while (cuts.length && cuts[0] <= now - 10000) cuts.shift(); return cuts.length;', 'return cuts.length;'],
  ['配額：視窗變 5 秒', 'cuts[0] <= now - 10000', 'cuts[0] <= now - 5000'],
  ['配額：排鏡不看配額', 'const room = cutsIn10(tick) < HUNT.cutsPer10s;', 'const room = true;'],
  ['配額：世界的切也佔配額', 'function cut(now, world) { if (world) counts.forced++; else cuts.push(now);', 'function cut(now, world) { if (world) counts.forced++; cuts.push(now);'],
  ['配額：切沒有記帳', 'function cut(now, world) { if (world) counts.forced++; else cuts.push(now);', 'function cut(now, world) { if (world) counts.forced++;'],
  // 出手瞬間不切（規則 3）、最短鏡頭
  ['出手後 150 ms 也切', 'const quiet = now => now - lastAct >= HUNT.hitQuietMs || now < lastAct;', 'const quiet = () => true;'],
  ['最短鏡頭不守（要換就換）', '(hold >= take.min && (comicSoon(tick)', '(hold >= 0 && (comicSoon(tick)'],
  ['看不到主角就立刻切（不守子拍 0.8 秒）', 'tick - badSince >= 400 && age >= (lost ? HUNT.subBeatMs : take.th && !afar() ? take.min + slideMs : hold >= HUNT.subBeatMs || afar() ? HUNT.subBeatMs : HUNT.minShotMs);', 'tick - badSince >= 0;'],
  // 防暈
  ['防暈：離場速度不壓（最後一道）', 'cap: was && speedCap !== null ?', 'cap: false ?'],
  ['防暈：切之後仍拿切之前當基準（切變成滑）', 'cutAt = now; last = null; }', 'cutAt = now; }'],
  ['防暈：X1 拉遠不限', "if (now0.seg === 'X1') {", "if (now0.seg === 'X0') {"],
  ['防暈：速度貼限不冷卻', 'if (d.nearMs >= FLIGHT.nearCapMs - 800 || d.turnMs >= FLIGHT.nearCapMs - 800) {', 'if (d.turnMs >= FLIGHT.nearCapMs - 800) {'],
  ['防暈（r2）：轉向貼限不冷卻', 'if (d.nearMs >= FLIGHT.nearCapMs - 800 || d.turnMs >= FLIGHT.nearCapMs - 800) {', 'if (d.nearMs >= FLIGHT.nearCapMs - 800) {'],
  ['防暈（r2）：轉向貼限不記時', 'if (turned >= HUNT.turnDps * FLIGHT.nearCap) d.turnMs += dt; else d.turnMs = 0;', 'd.turnMs = 0;'],
  ['防暈（r2）：冷卻段不放慢', '(d.coolMs > 0 ? -s : s) * 0.8, 0.75, 1)', '(d.coolMs > 0 ? -s : s) * 0.8, 1, 1)'],
  // 出事回主機（規則 1）
  ['低血不回主機', 'const emergency = () => dead || hpLow() || attackers.size >= HUNT.swarm;', 'const emergency = () => dead || attackers.size >= HUNT.swarm;'],
  ['被圍不回主機', 'const emergency = () => dead || hpLow() || attackers.size >= HUNT.swarm;', 'const emergency = () => dead || hpLow();'],
  ['出事時離場不結束', "if (danger && !wasSafe) { if (dep) endDepart(tick, 'abort'); else start(choose(tick), tick, true); }", 'if (danger && !wasSafe && !dep) start(choose(tick), tick, true);'],
  ['出事期間照常排鏡', 'calm = !danger && tick >= safeUntil &&', 'calm ='],
  ['解除後立刻恢復排鏡', 'if (!danger && wasSafe) safeUntil = tick + HUNT.safeMs;', ''],
  ['出事回主機佔配額', "start(choose(now), now, how === 'abort');", 'start(choose(now), now, false);'],
  // 離場
  ['離場：不輪流（永遠甲）', 'n: departures, aspect: aspect()', 'n: 0, aspect: aspect()'],
  ['離場：不隔 35 秒', 'now - lastDepart >= HUNT.departGapMs && ', ''],
  ['離場：不看佔比', "share('X', now) + 30000 / HUNT.windowMs <= QUOTA.X + 0.05", 'true'],
  ['離場：連續瞬移也飛', '&& wings.filter(t => t > now - HUNT.wingWindowMs).length < HUNT.wingBurst;', ';'],
  ['離場：子畫面畫不動也飛', '!reduced() && pip() && shown', '!reduced() && shown'],
  ['離場：減少動態也飛', '!indoor() && !reduced() && pip()', '!indoor() && pip()'],
  ['離場：室內也飛', '!emergency() && !indoor() && !reduced()', '!emergency() && !reduced()'],
  ['離場：一開沉浸就飛', 'lastDepart = tick - HUNT.departGapMs + 12000;', 'lastDepart = -1e9;'],
  ['離場（camera-polish 4）：飛到下一段就切一刀', 'd.seg = main.seg;', 'if (d.seg && d.seg !== main.seg) cut(now, false); d.seg = main.seg;'],
  ['離場（r2）：飛行中不守視錐（只靠關鍵點）', "const fit = v => { if (v.eye[2] - h[2] < (v.seg === 'X1' ? 6 : 11)) return v;", 'const fit = v => { if (true) return v;'],
  ['離場（camera-polish 2）：飛行中不准抬頭（沒給陸地範圍）', '0.5, cave() ? null : (x, y) => x >= 0 && y >= 0 && x <= mw && y <= mh)', '0.5, null)'],
  ['離場（camera-polish 2）：排航線時不給地物高度', 'planDeparture)({ world: { size: size(), ground, walkable, tops },', 'planDeparture)({ world: { size: size(), ground, walkable },'],
  ['離場：還落後航線就算降落', 'if (d.u >= tr.end - 1e-3 && !behind) {', 'if (d.u >= tr.end - 1e-3) {'],
  ['離場：貼地時頭頂的樹冠也算擦身', '&& !(low && over > 3 && walkable(x, y))', ''],
  ['離場：落點硬切', "start(mk('N5b', 'F', 'B5', v.fov, {", "cut(now, false); start(mk('N5b', 'F', 'B5', v.fov, {"],
  ['離場（r2）：注視點不跟主角（回程看著他原本站的地方）', 'aim: v.aim.map((x, i) => x + d.delta[i] * v.fa) }; };', 'aim: v.aim.map((x, i) => x + d.delta[i] * v.follow) }; };'],
  // 子母畫面
  ['子畫面：主角很大也開', 'see.size < HUNT.pipOpen || (d.goneMs >= HUNT.pipLateMs && !home);', 'true;'],
  ['子畫面：不開', 'if (wantPip !== d.pip) {', 'if (false) {'],
  ['子畫面：停手就收', 'const wantPip = d.pip ? !stays :', 'const wantPip = d.pip ? !stays && now - lastHit < 4000 :'],
  ['子畫面（camera-polish）：擊殺不放大', 'counts.bigs++; dep.bigAt = tick;', 'counts.bigs++;'],
  ['子畫面（camera-polish）：放大不縮回', 'clamp(Math.min(t / HUNT.bigInMs, (HUNT.bigMs - t) / HUNT.bigOutMs), 0, 1)', 'clamp(t / HUNT.bigInMs, 0, 1)'],
  ['子畫面（camera-polish）：放大是跳的', 'return e * e * (3 - 2 * e); };', 'return e > 0 ? 1 : 0; };'],
  ['子畫面（camera-polish）：一段離場放大很多次', 'dep.pip && dep.bigAt === null && dep.badMs === 0', 'dep.pip && dep.badMs === 0'],
  ['子畫面（camera-polish）：放大時切主畫面', 'counts.bigs++; dep.bigAt = tick;', 'counts.bigs++; dep.bigAt = tick; cut(tick, false);'],
  ['子畫面（r2）：被擋著也放大', 'dep.pip && dep.bigAt === null && dep.badMs === 0', 'dep.pip && dep.bigAt === null'],
  ['子畫面（r2）：架機不看站不站得住、看不看得見', 'if (stand(eye) && sees(eye, up(a, 0.8), 1) && !shaded({ eye, aim: up(a, 1.2), fov: 40 })) { pick = [off, k]; break; }', ''],
  ['子畫面（r2）：架機只看站得住', 'if (stand(eye) && sees(eye, up(a, 0.8), 1) && !shaded({ eye, aim: up(a, 1.2), fov: 40 })) { pick = [off, k]; break; }', 'if (stand(eye)) { pick = [off, k]; break; }'],
  ['子畫面（r2）：被擋不換方位', 'if (d.badMs >= 500 && now - d.camAt >= HUNT.minShotMs) { pipPlace(d, now); counts.pipMoves++; }', ''],
  ['子畫面（r2）：換方位不守 2 秒', 'if (d.badMs >= 500 && now - d.camAt >= HUNT.minShotMs) {', 'if (d.badMs >= 500) {'],
  ['子畫面（r2）：被擋的不計時（永遠當看得見）', "d.badMs = sees(pipView().eye, up(h, 0.8), 1) && !shaded(pipView()) ? 0 : d.badMs + dt;", 'd.badMs = 0;'],
  ['子畫面（r2）：機位硬跟主角（他瞬移時跟著跳）', 'd.anchor[i] += chase(h[i] - d.anchor[i]); }', 'd.anchor[i] = h[i]; }'],
  ['子畫面（camera-polish）：放大了還是原來的大小', 'const k = 0.68 * big;', 'const k = 0;'],
  // POV
  ['POV：超過 2.4 秒不切', 'const povOver = Boolean(take.pov) && age >= HUNT.povMs;', 'const povOver = false;'],
  ['POV：不隔 50 秒', 'if (now - lastPov >= HUNT.povGapMs && flat(h, f) <= 6', 'if (flat(h, f) <= 6'],
  ['POV：主角很遠也用（空景）', 'if (now - lastPov >= HUNT.povGapMs && flat(h, f) <= 6', 'if (now - lastPov >= HUNT.povGapMs && flat(h, f) <= 60'],
  ['POV（camera-polish）：離上一刀不到 12 秒也進', ' && (!bridge || now - cutAt >= HUNT.povRestMs)', ''],
  ['POV（camera-polish）：退不出來也進', 'if (wayOut(t, h, now)) list.push(t);', 'list.push(t);'],
  ['POV：那隻怪不隱藏', 'if (t.pov) { hidden = t.pov; hide(hidden, true); lastPov = now; }', 'if (t.pov) { lastPov = now; }'],
  ['POV：結束不放回來', 'function unhide() { if (hidden !== null) { hide(hidden, false); hidden = null; veil = null; } }', 'function unhide() { hidden = null; veil = null; }'],
  // 對焦
  ['對焦（camera-polish 3）：越肩與反打開景深（拿一個人當糊掉的框）', "mk(id, 'B', key, 50, { needs:", "mk(id, 'B', key, 50, { dof: () => ({ mode: 2, a: 'hero', b: 'hero', rack: 0, strength: 0.8, dir: 'far', range: 0.3 }), needs:"],
  ['對焦：旁觀改遠焦', "strength: 0.9, dir: 'near', range: 0.22", "strength: 0.9, dir: 'far', range: 0.22"],
  ['對焦：旁觀不推焦', 'rack: s * s * (3 - 2 * s)', 'rack: 0'],
  ['對焦：全清楚沒寫 dir', "const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, dir: 'far', range: 0.16 });", 'const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, range: 0.16 });'],
  ['對焦：離場段開景深', 'optic.dof = dep || !take ? DEEP : focus(tick);', "optic.dof = !take ? { mode: 2, a: 'hero', b: 'hero', rack: 0, strength: 0.8, dir: 'near', range: 0.3 } : focus(tick);"],
  // 看得見、機位
  ['被擋不換機', 'const hid = !take?.pov && blocked();', 'const hid = false;'],
  ['被擋的機立刻又用', 'function avoid(now, h) { sour[take.rig] = now + 6000;', 'function avoid(now, h) { return; sour[take.rig] = now + 6000;'],
  ['低機位可以站在不可走格', "if (!t.pov && low(v.eye) && !stand(v.eye)) return 'stand';", ''],
  ['減少動態弧照轉', 'sweep = reduced() ? 0 : 20, th =', 'sweep = 20, th ='],
  ['高位鏡（r2）：主角在樹下也排', "if (over && canopy(p)) return 'roof';", ''],
  ['高位鏡（r2）：不分高低（樹冠規則沒人用）', "over = !t.pov && (v.eye[2] - p[2] > 6 || t.id === 'N6c');", 'over = false;'],
  ['高位鏡（r2）：POV 收尾的拉遠不驗', 'if (!valid(t, now)) return choose(now); t.glide = glidePlan(t, now); return t; };', 't.glide = glidePlan(t, now); return t; };'],
  ['巡迴弧（r2）：圓心不跟主角', "view: now => { const c = pos('hero') ?? h; return { eye: eyeAt(c, th(now)), aim: up(c, 0.9) }; },", 'view: now => ({ eye: eyeAt(h, th(now)), aim: up(h, 0.9) }),'],
  ['巡迴弧（r2）：換目標就打斷（沒有最短 4 秒）', 'len: 4400, min: 4000, th,', 'len: 4400, th,'],
  ['巡迴弧（r2）：低的高的不輪流', "- (t.key === 'B2' && t.id === lastArc ? 0.01 : 0)", '- 0'],
  // 開關、手指、瞬移
  ['手指不放手', 'if (on) { holdUntil = tick + HUNT.holdMs;', 'if (on) { holdUntil = 0;'],
  ['關著也寫', 'const dt = clamp(tick - lastTick, 0, 100), h = on ? pos(\'hero\') : null;', "const dt = clamp(tick - lastTick, 0, 100), h = pos('hero');"],
  ['瞬移不是世界的切', 'unhide(); dep = null; foe = null; struck = false; dead = false; attackers = new Map(); take = null; last = null; opening = 3;', 'unhide(); dep = null; foe = null; struck = false; dead = false; attackers = new Map(); opening = 3;'],
  // 舞台的純計算
  ['相機：zoom 不是距離的兩倍', 'zoom: 2 * dist + altitudeFrom', 'zoom: dist + altitudeFrom'],
  ['相機：不加 altitudeFrom', 'zoom: 2 * dist + altitudeFrom', 'zoom: 2 * dist'],
  ['相機：轉角反了', 'yaw: Math.atan2(-dx, dy) / DEG', 'yaw: Math.atan2(dx, dy) / DEG'],
  ['相機：俯仰反了', 'pitch: 180 + Math.asin(dz / dist) / DEG', 'pitch: 180 - Math.asin(dz / dist) / DEG'],
  ['子畫面：橫式也用直式版位', 'return aspect < 1 ? [0.57 - 0.4 * k,', 'return aspect < 9 ? [0.57 - 0.4 * k,'],
  ['量幀器：慢了照出 5 格', 'level: () => (mid > PIP.slowMs ? 2 : 1),', 'level: () => 1,'],
  ['量幀器：慢了一幀仍只畫一格（小格不到每秒 15 次）', 'clamp(Math.ceil((n * mid) / PIP.everyMs), 1, 2)', '1'],
  ['量幀器：偶發一幀長就降（看最大不看中位數）', 'mid = list.sort((a, b) => a - b)[list.length >> 1];', 'mid = Math.max(...list);'],
  ['投影：中心不移', '  projection[9] -= 1 - 2 * cy / height;\n', ''],
  // ---- 第 2 包：漫畫分格的接法（§5.6.5）
  ['分格：不看裝置給幾格（量幀器說不出也出）', '|| panels() < 2 ||', '||'],
  ['分格：交手不到 2 秒就裂開', ': struck && spent >= COMIC.fightMs && left >= COMIC.minLeftMs)', ': struck && left >= COMIC.minLeftMs)'],
  ['分格：預估快死了（<2 秒）也出', ': struck && spent >= COMIC.fightMs && left >= COMIC.minLeftMs)', ': struck && spent >= COMIC.fightMs)'],
  ['分格：兩段不隔 30 秒', '|| now - comicEnd < COMIC.gapMs) return false;', ') return false;'],
  ['分格：不守 120 秒 15%', ' && comicShare(now) + Math.min(COMIC.maxMs, left) / COMIC.windowMs <= COMIC.share;', ';'],
  ['分格：出事（低血、被圍）也出', 'if (comic || foe === null || emergency() || panels() < 2', 'if (comic || foe === null || panels() < 2'],
  ['分格：格數不看上限', 'const n = Math.min(panels(), 2 + (next', 'const n = Math.max(panels(), 2 + (next'],
  ['分格：擊殺不合回', '        comic?.seq.kill(tick);', '        void 0;'],
  ['分格：轉向、被擋不合回', 'if (comic && ((badSince !== null && tick - badSince >= 400) || comic.land !== aspect() > 1.2)) comic.seq.end(tick);', 'void 0;'],
  ['分格：被擋不等 400 ms', '((badSince !== null && tick - badSince >= 400) || comic.land', '(badSince !== null || comic.land'],
  ['分格：被擋不合回（只看轉向）', '((badSince !== null && tick - badSince >= 400) || comic.land', '(comic.land'],
  ['分格：別的鏡頭接手不收', 'if (comic) closeComic(now); // 別的鏡頭接手', 'void 0; //'],
  ['分格：每段不記帳（佔比、間隔都失效）', 'comicLog.push([comic.from, now]); while (comicLog.length > 8) comicLog.shift(); comicEnd = now; comic = null;', 'comic = null;'],
  ['分格：被打斷的那段不記帳', 'if (comic) closeComic(now); // 別的鏡頭接手', 'if (comic) comic = null; //'],
  ['分格：分格中照常切主畫面', 'const due = comic ? false : povOver', 'const due = povOver'],
  ['分格：小格只照腳下抬 0.25 格（近裁面裁掉地面）', "focus: 'deep', view: v && { eye: liftLow([...v.eye]),", "focus: 'deep', view: v && { eye: liftEye([...v.eye]),"],
  ['分格：小格開景深', "focus: 'deep', view: v && {", "focus: 'far', view: v && {"],
  // 主格不換鏡（camera-polish 4）：畫面只是被格子裁掉
  ['分格（camera-polish 4）：裂開時切一刀', 'held: [], heldRole: [] }; comics++;', 'held: [], heldRole: [] }; comics++; cut(now, false);'],
  ['分格（camera-polish 4）：主格的圖不往格子裡挪', 'if (cell) panelsOut.panels[0].place = cell.place;', 'if (cell) panelsOut.panels[0].place = [0.5, 0.5];'],
  ['分格（camera-polish 4）：鏡片不照格高收（人忽然變小）', '(cell?.tall ?? 1)) / crop', '1) / crop'],
  ['分格（camera-polish 4）：收完一幀就放回原大小', 'crop = cell ? crop : cutNow ? 1 : Math.min(1, crop + dt * 0.0012);', 'crop = cell ? crop : 1;'],
  ['分格（camera-polish 4）：塞不下也不縮小', '/ (box[3] - box[2])), 0.4, 1));', '/ (box[3] - box[2])), 1, 1));'],
  ['分格（camera-polish 4）：還在滑就裂開（主格一路動）', '&& settled(now) &&', '&&'],
  ['分格（camera-polish 4）：小格排不出來就一直抱著同一鏡', 'comicSoon(tick) && hold < HUNT.maxShotMs ?', 'comicSoon(tick) ?'],
  ['分格（camera-polish 4）：弧在轉、遠景也當主格', "const mainable = t => Boolean(t?.push) && t.key !== 'B5' && !t.pov;", 'const mainable = t => Boolean(t);'],
  ['分格（camera-polish 4）：快裂開時照常換鏡（排不到五格）', 'const comicSoon = now => comicTime(now, true) || comicTime(now);', 'const comicSoon = () => false;'],
  ['分格：小格不知道對象多高', ', tall: k => bulk(ids[k])[1] });', ' });'],
  ['分格：拿主角的身高去拍怪', 'tall: k => bulk(ids[k])[1]', "tall: () => bulk('hero')[1]"],
  ['分格：機位不看可走格', 'const v = roleView(role, c0, side), ok = Boolean(v) && walkable(Math.round(v.eye[0]), Math.round(v.eye[1])) &&', 'const v = roleView(role, c0, side), ok = Boolean(v) &&'],
  // ---- 第 2 包：第 1 包三項遺留
  ['遺留 1：高位鏡不看樹冠頂高', 'if (tall && !feet && tops(', 'if (false && tops('],
  ['遺留 1：樹下判斷不看頂高', "(!walkable(x, y) || tops(x, y) > p[2] - ground(x, y) + 2.5)", '!walkable(x, y)'],
  ['遺留 2：同一種弧不輪流', "- (t.key === 'B2' && t.id === lastArc ? 0.01 : 0)", ''],
  ['遺留 3：排航線不看近物', '0.92 * d.ease, near(now0.eye));', '0.92 * d.ease);'],
  ['遺留 3：限速不看近物', 'speedCap !== null ? near(was.eye) : Infinity', 'speedCap !== null ? Infinity : Infinity'],
  ['遺留 3：近物只看高過鏡頭的，貼地不看樹幹', '|| (low && !walkable(x, y))', ''],
  ['遺留 3：近物不扣半格', 'return best === Infinity ? Infinity : nearCap(best - 0.5);', 'return best === Infinity ? Infinity : nearCap(best);'],
];
const FLIGHT_MUTANTS = [
  ['滑軌（12/22）：轉向沒有硬上限', 'spring(c, clamp(track + clamp(left * RAIL.drift, -slow, slow) * h, -lim, lim), RAIL.wTurn, h, FLIGHT.turnDps);', 'spring(c, clamp(track + clamp(left * RAIL.drift, -slow, slow) * h, -9, 9), RAIL.wTurn, h, Infinity);'],
  ['滑軌（12/22）：只壓水平、俯仰不壓', 'pan(pitch, p, h, turn, slow);', 'pitch = chan(p);'],
  ['上限：不看高度', 'export const capAt = height => Math.min(FLIGHT.speedMax, FLIGHT.speedPerHeight * Math.max(0.5, height));', 'export const capAt = () => FLIGHT.speedMax;'],
  ['上限：沒有最高 24', 'export const capAt = height => Math.min(FLIGHT.speedMax, FLIGHT.speedPerHeight * Math.max(0.5, height));', 'export const capAt = height => FLIGHT.speedPerHeight * Math.max(0.5, height);'],
  ['步調：不壓速度', 'move > 0 ? (Math.min(flowCap(height, view, m), near) * share) / move : 1', '1'],
  ['步調（第 2 包）：不看近物', 'Math.min(flowCap(height, view, m), near) * share', 'flowCap(height, view, m) * share'],
  ['近物（第 2 包）：上限不看距離', 'export const nearCap = dist => FLIGHT.nearRad * Math.max(0.5, dist);', 'export const nearCap = () => FLIGHT.speedMax;'],
  ['步調：不壓轉向', 'turn > 0 ? (FLIGHT.turnDps * turnShare) / turn : 1', '1'],
  ['步調（r2）：冷卻段的轉向比例被忽略', 'turn > 0 ? (FLIGHT.turnDps * turnShare) / turn : 1', 'turn > 0 ? (FLIGHT.turnDps * 0.92) / turn : 1'],
  ['流速上限（r2）：抬平不放寬（原式）', 'return Math.min(FLIGHT.speedMax, capAt(height) / (Math.sin(dip) * slip));', 'return capAt(height);'],
  ['流速上限（r2）：沒有最高 24', 'return Math.min(FLIGHT.speedMax, capAt(height) / (Math.sin(dip) * slip));', 'return capAt(height) / (Math.sin(dip) * slip);'],
  ['流速上限（r2）：下緣俯角沒有 25° 的下限', 'clamp(pitch + (view.fov ?? 50) / 2, FLIGHT.dipMin, 90) * DEG', 'clamp(pitch + (view.fov ?? 50) / 2, 1, 90) * DEG'],
  ['流速上限（r2）：夾角沒有 25° 的下限', 'slip = Math.max(Math.sin(FLIGHT.dipMin * DEG), Math.sqrt(Math.max(0, 1 - c * c)));', 'slip = Math.max(0.01, Math.sqrt(Math.max(0, 1 - c * c)));'],
  ['流速上限（r2）：不看飛行方向（一律當往前飛）', 'let slip = 1;', 'let slip = Math.sin(dip); move = null; len *= 0;'],
  ['視錐（r2）：朝天的視線也當落地', 'if (d[2] >= 0) return null;', 'if (false) return null;'],
  ['視錐（r2）：不壓俯角', 'if (dip >= 80 || framed({ eye, aim, fov }, aspect, inside, z0, land)) return aim;', 'if (true) return aim;'],
  ['視錐（r2）：最多只壓到 60°', 'if (dip >= 80 || framed(', 'if (dip >= 60 || framed('],
  ['視錐（r2）：橫式出圖也不降高度', 'if (hh < 20 || framed({ eye: e, aim: a, fov }, aspect, fits, oz, land)) return', 'if (true) return'],
  ['天際線（camera-polish 2）：地圖邊很近也准抬頭', 'Boolean(land?.(view.eye[0] + (d[0] / l) * far, view.eye[1] + (d[1] / l) * far))', 'Boolean(land)'],
  ['天際線（camera-polish 2）：飛高了霧往外推，陸地沒跟著要求更遠', 'const far = SKYLINE.reach + Math.max(0, view.eye[2] - z0);', 'const far = SKYLINE.reach;'],
  ['天際線（camera-polish 2）：環繞時不抬頭', '(o?.fov ?? 50) * SKYLINE.dip, o); };', '35, o); };'],
  ['起飛（camera-polish 2）：不往後退（貼著他往上爬）', 'r2 = Math.max(d0 * 2.6, 26),', 'r2 = Math.max(d0 * 1.2, 8),'],
  ['起飛（camera-polish 2）：一直盯著他（俯角跟著變大）', 'dip = see <= sky ? see : Math.max(sky, see - fov * 0.26),', 'dip = see,'],
  ['起飛（camera-polish 2）：退的方向不看地圖邊', 'return n + (land(v[0], v[1]) ? 0 : 6) + Math.abs(off) / 45; };', 'return n + Math.abs(off) / 45; };'],
  ['起飛（camera-polish 2）：退的方向不看樹冠', 'if (crown(p[0], p[1], oz + h0 + (h2 - h0) * s - 1)) n++; }', '}'],
  ['起飛（camera-polish 2）：排時間不管每秒最多遠 35%', '{ dt: Math.max(1.6, grow(d0, r1)) }), at(r2, 1, h2, { dt: grow(r1, r2) })', '{ dt: 0.8 }), at(r2, 1, h2, { dt: 0.8 })'],
  ['山區（camera-polish 2）：高空只從主角腳下算高度', 'const floor = crest(p) + 10;', 'const floor = -Infinity;'],
  ['林間（camera-polish 2）：擋在路上的樹不讓', '[0, 3, -3, 6, -6, 9, -9].map(o => [o, bad(o)])', '[0].map(o => [o, bad(o)])'],
  ['林間（camera-polish 2）：只有樹冠也照原高度撞進去', 'Math.min(h, FLIGHT.under)', 'h'],
  ['乙（camera-polish 2）：探索機盯著腳下', 'high(far, 21, toward(far, P), 40 * SKYLINE.dip,', 'high(far, 21, toward(far, P), 30,'],
  ['乙（camera-polish 2）：下降朝地圖邊飛', 'for (const need of [true, false]) { const list = ways.filter(w => deep(w[0], w[1]) === need);', 'for (const need of [false, true]) { const list = ways.filter(w => deep(w[0], w[1]) === need);'],
  ['軌（r2）：注視點的跟隨量不獨立', 'fa = k => k.fa ?? fo(k);', 'fa = k => fo(k);'],
  ['回程（r2）：不看著主角', "{ follow, fa: 1, f: s ? 0.85 : undefined,", "{ follow, f: s ? 0.85 : undefined,"],
  ['回程（r2）：不挑空的走廊', 'const key = row => (room(row[0]) >= 150 ? 2 : 0) + row[2],', 'const key = row => (room(row[0]) >= 150 ? 2 : 0),'],
  ['回程（r2）：不看主角背後夠不夠深', 'const key = row => (room(row[0]) >= 150 ? 2 : 0) + row[2],', 'const key = row => row[2],'],
  ['乙（r2）：落點貼臉（4.6 格）', 'polar(hero, beta + 25 * wayB[1], 10.5), 3, wayB[1]);', 'polar(hero, beta + 25 * wayB[1], 4.6), 3, wayB[1]);'],
  ['甲（r2）：下降不照同一個旋向', 'th = a => th0 + spin * a;', 'th = a => th0 + spin * (a > down ? 2 * down - a : a);'],
  ['步調：不看俯仰', 'const turn = Math.max(Math.abs(turnTo(y0, y1)), Math.abs(p1 - p0)) / step;', 'const turn = Math.abs(turnTo(y0, y1)) / step;'],
  ['軌：定格點不停', 'if (keys[i].stop || n < 2) return [0, 0, 0];', 'if (n < 2) return [0, 0, 0];'],
  ['軌：鏡片不內插', 'fov: A.fov + (B.fov - A.fov) * ease,', 'fov: A.fov,'],
  ['軌：跟隨量不內插', 'follow: fo(A) + (fo(B) - fo(A)) * ease,', 'follow: fo(A),'],
  ['排時間：不看比例', 't += k.dt ?? Math.hypot(...move) / ((k.f ?? FLIGHT.cruise) *', 't += k.dt ?? Math.hypot(...move) / ((FLIGHT.cruise) *'],
  ['排時間：dt 被忽略', 't += k.dt ?? Math.hypot(...move) / (', 't += Math.hypot(...move) / ('],
  ['排時間：高度不是離地', 'cap = q => flowCap(q.e[2] - ground(q.e[0], q.e[1]),', 'cap = q => flowCap(q.e[2],'],
  ['輪流：永遠甲', "variant = n % 2 ? 'b' : 'a'", "variant = 'a'"],
  ['輪流：環繞方向不對調', 'spin = n % 4 < 2 ? 1 : -1', 'spin = 1'],
  ['路線點：方位不換', 'const prefer = (n * 135) % 360;', 'const prefer = 0;'],
  ['路線點：可以在地圖外', 'if (!inside(A[0], A[1])) return -1;', ''],
  ['路線點：整張圖是林子就不飛', '.filter(row => row[2] >= 0);', '.filter(row => row[2] > 0);'],
  ['地圖太小照飛', '    if (!way) return null;\n    const beta = way[0], total', '    const beta = way?.[0] ?? 0, total'],
  ['低空：樹林上空不拉高', 'const low = h < FLIGHT.lowClear && !o.land && blocked(x, y),', 'const low = false,'],
  ['回程：落點不跟主角', "K(land[0], land[1], landH, ...heroAim, { follow: 1, land: true, stop: true, f: 0.6, seg: 'LAND' })", "K(land[0], land[1], landH, ...heroAim, { follow: 0, land: true, stop: true, f: 0.6, seg: 'LAND' })"],
  ['起飛：不從現在的畫面接', "const start = { e: [...from.eye], a: [...from.aim], fov: from.fov, stop: true, seg: 'X1', follow: 1 };", "const start = { e: [hero[0], hero[1] - 8, hero[2] + 6], a: [...from.aim], fov: from.fov, stop: true, seg: 'X1', follow: 1 };"],
  ['乙（camera-polish 4）：從環繞接下降時掉頭', 'ahead = tangent(beta, sB), into', 'ahead = tangent(beta, -sB), into'],
  ['乙：停下來看的時候完全靜止', 'at(0.5, 1.8, 9.5, 0.8, { dt: 2 }), at(-1, 1.7, 9, 0.8, { dt: 2.4 })', 'at(0.5, 1.8, 9.5, 0.8, { dt: 2 }), at(0.5, 1.8, 9.5, 0.8, { dt: 2.4 })'],
];

// ---- 第 2 包：漫畫分格模組（版型、選版型、拍子、機位）
const COMIC_MUTANTS = [
  ['拍臉：高的也照矮怪的高度（拍到腳）', 'tall >= TALL ? tall * EYES - r.aim[2] : 0', '0'],
  ['拍臉：矮怪也抬', 'tall >= TALL ?', 'tall > 0 ?'],
  ['拍臉：過肩、仰看也抬', 'FACE.has(role) ? cast', 'r.aim ? cast'],
  ['拍臉：只抬視線、鏡頭不抬', 'base[2] + o[2] + lift];', 'base[2] + o[2] + (o === r.aim ? lift : 0)];'],
  ['選版型：不換另一個 kind', "for (const want of [kind, kind === 'a' ? 'b' : 'a'])", 'for (const want of [kind])'],
  ['選版型：角色排不出也照用', 'if (hit && hit[1].panels.every(p => can(p.role))) return hit[0];', 'if (hit) return hit[0];'],
  ['選版型：不分直橫', 'L.kind === want && L.land === land);', 'L.kind === want);'],
  ['拍子：連裂開都排不出也出', '  if (!crack) return null;\n', ''],
  ['拍子：預估很短也展開', 'if (left >= COMIC.fullLeftMs && n >= 3) beats.push', 'if (n >= 3) beats.push'],
  ['拍子：碎裂不等擊殺前 1.2 秒', 'now + left - COMIC.shatterLeadMs)', 'now)'],
  ['拍子：沒有最長 10 秒', 'const until = Math.min(now + COMIC.maxMs, now + left + COMIC.shatterMaxMs);', 'const until = now + left + COMIC.shatterMaxMs;'],
  ['拍子：估錯了不合回', '      if (killedAt === null && t >= until) this.end(t);\n', ''],
  ['拍子：擊殺後還照排碎裂', 'while (killedAt === null && beats.length', 'while (beats.length'],
  ['拍子：減少動態也變形', 'ms = reduced ? 0 : dur;', 'ms = dur;'],
  ['拍子：新格不從邊長出（原地放大）', 'const collapse = poly => poly.map(([x, y]) => (land ? [1, y] : [x, 1]));', 'const collapse = poly => poly;'],
  ['拍子：3 格碎裂不降成 2 格', 'n === 3 ? 2 : n', 'n'],
  ['拍子：三格碎裂的途中擊殺，正在收的那格丟了角色', "if (id !== 'solo') was = [...LAYOUTS[id].panels, ...was.slice(LAYOUTS[id].n)];", "if (id !== 'solo') was = LAYOUTS[id].panels;"],
];

const directorBase = await loadDirector(DIRECTOR), flightBase = await import(url(FLIGHT)), comicBase = await import(url(COMIC));
void test('未變異：三張規則表全過（否則下面的「被殺」沒有意義）', () => { assert.equal(verdict(directorBase, DIRECTOR_RULES, comicBase), null); assert.equal(verdict(flightBase, FLIGHT_RULES), null); });
for (const [name, from, to] of DIRECTOR_MUTANTS) void test(`mutant killed: 導演：${name}`, { timeout: 120000 }, async () => {
  assert.equal(DIRECTOR.split(from).length, 2, `anchor must be in odin-hunt-director.mjs exactly once: ${from}`);
  const killer = verdict(await loadDirector(DIRECTOR.replace(from, () => to)), DIRECTOR_RULES, comicBase);
  assert.ok(killer, `SURVIVED: ${name}`);
});
for (const [name, from, to] of FLIGHT_MUTANTS) void test(`mutant killed: 航線：${name}`, { timeout: 120000 }, async () => {
  assert.equal(FLIGHT.split(from).length, 2, `anchor must be in odin-hunt-flight.mjs exactly once: ${from}`);
  const mutant = FLIGHT.replace(from, () => to);
  const killer = verdict(await import(url(mutant)), FLIGHT_RULES) ?? verdict(await loadDirector(DIRECTOR, mutant), DIRECTOR_RULES, comicBase);
  assert.ok(killer, `SURVIVED: ${name}`);
});
for (const [name, from, to] of COMIC_MUTANTS) void test(`mutant killed: 分格：${name}`, { timeout: 120000 }, async () => {
  assert.equal(COMIC.split(from).length, 2, `anchor must be in odin-hunt-comic.mjs exactly once: ${from}`);
  const mutant = COMIC.replace(from, () => to), mod = await import(url(mutant));
  const killer = verdict(mod, COMIC_RULES.slice(1, 3), mod) ?? verdict(await loadDirector(DIRECTOR, FLIGHT, mutant), DIRECTOR_RULES, mod);
  assert.ok(killer, `SURVIVED: ${name}`);
});
