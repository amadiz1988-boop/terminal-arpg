// G8L-211 金色波利：Legacy 畫面裡的那一隻（odin-gold-link.mjs 在 Native 推了 gold 欄位之後才載、才裝；Legacy 的物件由舞台給，odin-rbl-stage.mjs gold(install)）。
// 牠不是伺服器的怪，地圖上沒有這個單位，只有這一頁畫得出來：一個沒有封包的 Legacy Entity，和守護靈同一種做法（odin-rbl-stage.mjs spawnGuardian）。
// 種類是寵物（TYPE_PET）：斷界的名單、怪物血條、傷害數字、貼玻璃、受擊音效都只看 TYPE_MOB，所以打不死、不鎖定、不跳傷害；伺服器更不知道牠，自動狩獵不會走過去、也不擋路。
// 圖與動作全部是原廠 poring（走路＝跳、受擊＝痛的臉）；壓扁彈回、變大變小用原廠每隻都有的 xSize／ySize（DB/Effects/EffectTable.js:9458 Mini）。
// 位置記的是「離鏡頭中心幾格」：主角一直在走，牠跟著跳，所以不會被甩出畫面；鏡頭切走、那裡被按鈕擋住、走不到，就換一格。
import { GOLD, along, createFingers, createRun, createTrail, hilly, land, leap, nextCell, onFace, roomy, toGround, veiled } from './odin-gold-play.mjs';
import { dressGold, installGoldGlow, loadGoldPoring } from './odin-gold-poring.mjs';
import { createGoldShow } from './odin-gold-show.mjs';
import { createGoldSound } from './odin-gold-sound.mjs';
import { projectAt } from './odin-strike-stage.mjs';

const GID = 'g8l-gold-poring', JOB = 1002, SPR = 'data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/poring.spr'; // 몬스터/poring（原始位元組，同 Legacy）
const DIR = [[1, 2, 3], [0, 0, 4], [7, 6, 5]]; // 同 Renderer/Entity/EntityWalk.js:19
const LIFT = 0.2; // 原廠畫精靈時往上抬這麼多（Renderer/Entity/EntityRender.js SPRITE_LIFT）：光和裂紋要疊得剛好
const SURPRISE = 0, SWEAT = 5; // 表情泡泡在 emotion.spr 的第幾個（DB/Emotions.js ET_SURPRISE、ET_SWEAT）
const STOP = Object.freeze({ punch: 45, slash: 60, end: 85 }), CUT_MS = 300; // 打中頓一小格；最後一刀的慢動作
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), unit = (x, y) => { const d = Math.hypot(x, y); return d < 1e-3 ? [0, 1, 0] : [x / d, y / d, d]; };

// options：win 眼睛的視窗；blocked() 現在該收起來（視窗蓋住、斷界、過場、補給…）；striking() 斷界正在演（每格問，要快）；balance() 打之前上方顯示幾枚；first(id) 第一下＝送指令；
// land(n) 一枚代幣落進代幣列；ended(how) 這一隻演完了；quality() 'std'｜'eco'；calm() 減少動態；audioContext()；serverNow() 伺服器時刻；set 哪一組音效
export function installStageGold(L, options) {
  const { Renderer, MapRenderer, EntityManager, Entity, SpriteRenderer, Camera, Damage, Session, Altitude, SoundManager, AudioPreferences, reel, Thread, Sprite, MemoryManager, WebGL } = L;
  const { win, blocked, striking = () => false, calm = () => false, quality = () => 'std', rnd = Math.random, now = () => performance.now(), serverNow = () => Date.now() } = options;
  const doc = win.ownerDocument, view = doc.defaultView;
  let area = null, measured = -Infinity;
  const size = () => { const t = now(); if (!area || t - measured > 8) { const r = Renderer.canvas.getBoundingClientRect(); area = { w: r.width, h: r.height, left: r.left, top: r.top }; measured = t; } return area; };
  const at = (x, y, z = Altitude.getCellHeight(x, y)) => { const b = size(); return projectAt([x, y, z], b.w, b.h, Camera.modelView, Camera.projection); };
  const eye = () => [-Camera.position[0], -Camera.position[1]]; // 鏡頭對著哪一格（Camera.update 之後）
  const lens = () => { const m = Camera.modelView, e = j => -(m[j * 4] * m[12] + m[j * 4 + 1] * m[13] + m[j * 4 + 2] * m[14]); return [e(0) - 0.5, e(2) - 0.5, -e(1)]; }; // 鏡頭自己在哪（世界座標）：modelView 反推，座標換法同 odin-strike-stage.mjs projectAt
  const clear = (X, Y) => !hilly(lens(), [X, Y, Altitude.getCellHeight(X, Y) + 0.5], (x, y) => Altitude.getCellHeight(x, y)); // 看過去沒有土坡擋著

  const sound = createGoldSound({ context: options.audioContext, volume: () => (AudioPreferences.Sound.play ? SoundManager.volume : 0), set: options.set, onPlay: options.onSound });
  let landing = 0, landedAt = -Infinity;
  const show = createGoldShow({ doc, win, calm, few: () => quality() !== 'std', now, rnd,
    land(n, i) { options.land(n); if (i < 0) return; const t = now(); landing = t - landedAt > 700 ? 0 : landing + 1; landedAt = t; sound.play('token', Math.min(1.9, 1 + landing * 0.07)); }, // 一枚接一枚落進去：一聲比一聲高
    total: (n, tier) => sound.play(tier >= 2 ? 'jackpot' : 'total'), glass: () => sound.play('glass', 0.94 + rnd() * 0.12), done() { reel.go('gold'); if (!next && !run) sound.unload(); options.ended?.('done'); } });
  const glow = installGoldGlow({ gl: () => Renderer.gl, createProgram: (g, v, f) => WebGL.createShaderProgram.call(WebGL, g, v, f), SpriteRenderer, Damage, at: e => at(e.position[0], e.position[1], e.position[2] + LIFT), size, now, clock: () => show.clock() });

  // ---- 這一隻 ----
  let key = null, loading = null, tries = 3, quiet = true, asked = -Infinity; // 金色精靈放在 Legacy 的快取裡，30 秒沒用就會被清掉（Core/MemoryManager.js _rememberTime）：每次出現前確認還在。tries：載不到最多再試幾次（每隻重算）；quiet：聲音還沒解開；asked：什麼時候說來了一隻
  let next = null, gold = null, run = null, entity = null, fate = null; // next 等著出現；gold、run 這一隻與牠的一生；fate 最後怎麼演 { kind, t, … }
  let play = 0, last = 0, checked = -Infinity, stopped = true, lost = 0, hold = 0, freeze = 0, hurt = 0, blown = -Infinity, tried = -Infinity, wet = false, dressed = false, slit = null, peeked = -Infinity; // peeked：上次看有沒有被擋住；dressed：已經是金色的（還不是就不給看）；slit：最近那一刀的方向
  const body = { x: 0, y: 0, fx: 0, fy: 0, tx: 0, ty: 0, t: 0, ms: 1, high: 0, rest: 0, dash: 0, home: [0, 0], ox: 0, oy: 0, vx: 0, vy: 0, up: 0, uv: 0, s: 0, sv: 0, grow: 0, alpha: 0 }; // 這一跳從哪到哪、多久、多高；歇多久、連跳幾次；打的時候待在哪；被打飛多遠；離地；壓扁（正＝扁、負＝瘦高）；大小；透明
  const trail = createTrail(), last2 = { x: 0, y: 0 }, crowd = [], others = [];
  const ready = () => key !== null && !loading && MemoryManager.exist(key);
  function prepare() { // 先載好、先編好：第一隻出現時不會卡一下。沒有牠的時候解開的聲音不留（檔案在瀏覽器快取裡，下一隻來再解）
    if (loading || tries <= 0) return; tries--; if (!key || !MemoryManager.exist(key)) key = null;
    quiet = true; void sound.load().then(() => { quiet = false; if (!next && !run) sound.unload(); });
    loading = Promise.resolve(key ?? loadGoldPoring({ Thread, Sprite, MemoryManager, gl: Renderer.gl }, SPR)).catch(error => { console.warn('[gold] poring.spr', error); return null; }).then(k => { key = k; loading = null; try { glow.prepare(); } catch (error) { console.warn('[gold] shader', error); } });
  }
  function make() {
    const e = new Entity(); e.set({ objecttype: Entity.TYPE_PET, GID, job: JOB, PosDir: [Math.round(body.x), Math.round(body.y), 0], name: '', hp: -1, maxhp: -1, speed: 150 });
    for (const side of ['x1', 'y1', 'x2', 'y2']) Object.defineProperty(e.boundingRect, side, { get: () => NaN, set() {}, configurable: true }); // 滑鼠選不到牠（同守護靈 unpickable）
    e.effectColor[3] = 0; EntityManager.add(e); return e;
  }
  const act = (name, repeat = true) => { const a = entity.ACTION[name]; if (entity.action !== a) entity.setAction({ action: a, frame: 0, repeat, play: true }); };
  const emote = frame => entity?.attachments.add({ frame, file: 'emotion', play: true, yOffset: -34, depth: 5 }); // 同 Engine/MapEngine/Entity.js:535 onEntityEmotion；原廠的高度是給人的，牠矮

  // ---- 站哪裡 ----
  const rects = els => { const b = size(); return els.flatMap(el => { const r = el?.getClientRects()[0]; return r ? [{ x0: r.left - b.left, y0: r.top - b.top, x1: r.right - b.left, y1: r.bottom - b.top }] : []; }); };
  let avoid = [], box = null, hero = null;
  function survey() { // 換位置之前看一次版面（不是每格）
    const b = size(); box = { x0: Math.max(0, -b.left), y0: Math.max(0, -b.top), x1: Math.min(b.w, view.innerWidth - b.left), y1: Math.min(b.h, view.innerHeight - b.top) };
    avoid = rects([...win.querySelectorAll('.odin-minimap, .odin-fs-bar:not([hidden]), .odin-hunt-pip:not([hidden]), .log-titlebar'), doc.getElementById('chatDockToggle')]); crew();
  }
  function crew() { // 主角與其他怪現在在畫面的哪裡
    const e = Session.Entity, seen = (m, tall) => { const p = at(m.position[0], m.position[1], m.position[2]); if (p.front) others.push({ x: p.x, y: p.y, cell: p.cell, tall }); return p; };
    others.length = crowd.length = 0; hero = null; if (e?.position) { const p = seen(e, 2.6); if (p.front) hero = { x: p.x, y: p.y, h: p.cell * 2.9 }; }
    const [cx, cy] = eye(); EntityManager.forEach(m => { if (m.objecttype === Entity.TYPE_MOB && !m.remove_tick && m.action !== m.ACTION.DIE && crowd.length < 40) { crowd.push([m.position[0] - cx, m.position[1] - cy]); seen(m, 1.1); } });
  }
  const ours = (x, y) => { const el = doc.elementFromPoint(x, y); return el?.closest('.console')?.parentElement === win; }; // 這一點摸得到遊戲畫面（沒有按鈕、選單、聊天蓋著）
  const overFace = (X, Y) => { const p = at(X, Y, Altitude.getCellHeight(X, Y) + 0.9); return p.front && onFace(p.x, p.y - p.cell * 0.5, hero); }; // 跳到最高的時候會不會從主角臉前面過
  let care = 2, from = null, snug = false, top = false; function fits(x, y) { // x, y：離鏡頭中心幾格。care：2 前面沒有東西擋住、跳過去也不從臉前面過；1 站定時不擋臉就好；0 看得到、點得到就好（特寫鏡頭沒幾塊地）；-1 到處都被別的怪擋著：站著，畫到最前面；-2 連土坡擋著也認了。snug：放寬到 0 以下才站得下；top：畫到最前面，之後竄的地方只要還在別人後面就一直留在前面
    const [cx, cy] = eye(), X = cx + x, Y = cy + y; if (!(Altitude.getCellType(Math.round(X), Math.round(Y)) & Altitude.TYPE.WALKABLE)) return false;
    const p = at(X, Y); if (!roomy(p, box, avoid, care > 0 ? hero : null, care > 0 ? 1 : 0.6) || (care > -2 && !clear(X, Y)) || ((care === 2 || care === 0) && veiled(p, others)) || (care === 2 && (overFace(X, Y) || (from && overFace(cx + (from[0] + x) / 2, cy + (from[1] + y) / 2))))) return false; const b = size(), px = b.left + p.x, py = b.top + p.y - p.cell * 0.5; return ours(px, py) && ours(px - 20, py) && ours(px + 20, py);
  }
  const pick = (from, reach, tries) => nextCell({ from, reach, fit: fits, crowd, tries, rnd });
  function scan([x0, y0]) { // 附近每一格都看過，挑最近的：近拍時能站的只有一兩格，用抽的抽不到
    let best = null, least = Infinity; for (let y = -13; y <= 13; y++) for (let x = -13; x <= 13; x++) { const d = Math.hypot(x - x0, y - y0); if (d < least && fits(x, y)) { least = d; best = [x, y]; } } return best;
  }
  const place = (near, reach = [1.6, 4.6], rest = true) => { survey(); from = near; for (care of rest ? [2, 0, -1, -2] : [1, 0, -1, -2]) { const to = care > 0 ? (near && pick(near, reach)) ?? pick([0, 0], [1, 5], 60) ?? pick([0, 0], [1.5, 13], 60) : scan(near ?? [0, 0]); if (to) { const [cx, cy] = eye(); snug = care < 1; top = care < 0 || (top && veiled(at(cx + to[0], cy + to[1]), others)); return to; } } return null; }; // rest：要在那裡歇腳（竄過去的途中被擋一下沒關係）。先在附近找，再找鏡頭對著的那一帶，都沒有才放寬
  function hop(to, ms, high) { leap(body, to, ms, high); const [dx, dy] = unit(to[0] - body.x, to[1] - body.y), i = v => (v > 0.38 ? 2 : v < -0.38 ? 0 : 1); if (Math.hypot(to[0] - body.x, to[1] - body.y) > 0.6) entity.direction = DIR[i(dx)][i(dy)]; act('WALK'); }
  const facing = () => { entity.direction = (8 - Camera.direction + (body.s < 0 ? 1 : 0)) % 8; }; // 臉朝鏡頭：痛的表情才看得到

  // ---- 每一格 ----
  function appear() {
    const spot = place(null); if (!spot) return; // 這一鏡站不下：下一格再找
    gold = next; next = null; run = createRun(); play = lost = hurt = 0; wet = false; last = now(); fate = slit = null; stopped = false; trail.clear(); fingers.clear();
    land(body, spot); body.rest = 420; body.dash = 2; entity = make(); pop(); listen(true); reel.ready(true, 'gold');
  }
  function pop() { // 從地上蹦出來：金光一閃、短短一聲
    Object.assign(body, { ox: 0, oy: 0, vx: 0, vy: 0, up: 0, uv: 6.4, s: -0.5, sv: 0, grow: 0.25 }); sound.play('show'); const [cx, cy] = eye(), p = at(cx + body.x, cy + body.y), b = size(); if (p.front) show.spark(b.left + p.x, b.top + p.y - p.cell * 0.4, 0, -1, 0.7);
  }
  function step(t) {
    const dt = clamp((t - last) / 1000, 0, 0.1); last = t;
    if (!run) { if (!next) return; if (next.until <= serverNow()) { next = null; options.ended?.('late'); return; } if (!ready()) { if (t - checked > 800) { checked = t; prepare(); } return; } if (quiet && t - asked < 1500) return; // 精靈沒載到：隔 0.8 秒再載（一隻最多三次）。聲音最多等 1.5 秒：網路慢時先出來，不讓牠在等的時候過期
      if (t - checked < 200) return; checked = t; if (blocked()) return; appear(); return; }
    if (!fate && (t - checked > 200 || striking())) { checked = t; const was = stopped; stopped = striking() || blocked(); if (stopped && !was) { fingers.clear(); body.alpha = 0; } else if (was && !stopped) { const spot = place(null); if (spot) { land(body, spot); body.rest = 300; pop(); } else stopped = true; } }
    if (!entity || EntityManager.get(GID) !== entity) { glow.on(null); entity = make(); act('IDLE'); } // 瞬移、同一張圖重進：Legacy 清掉所有實體（EntityManager.free）
    if (!ready()) prepare(); dressed = ready() && dressGold(entity, key); if (dressed && glow.target() !== entity) glow.on(entity); glow.front(run.phase() !== 'find' || fate !== null || top);
    if (stopped) { entity.effectColor[3] = 0; if (run.phase() === 'find' && gold.until <= serverNow()) finish('late'); return; }
    if (!fate) { if (dressed && lost <= 0.12) play += dt * 1000; const out = run.tick(play); if (out) after(out); fingers.step(t); if (!fate && run.phase() === 'find' && gold.until <= serverNow()) after({ gone: 'late' }); }
    move(dt, t); if (!entity) return; put();
  }
  function move(dt, t) {
    const heat = run.heat(), phase = run.phase(); body.t += dt * 1000;
    if (fate) { if (ending(dt, t)) return; }
    else {
      body.alpha = Math.min(1, body.alpha + dt * 9); body.grow = Math.min(1, body.grow + dt * 4.2);
      if (body.t >= body.ms) { // 落地：歇一下再跳。打的時候原地一直跳，越打跳得越急
        body.x = body.tx; body.y = body.ty; body.rest -= dt * 1000; const [cx, cy] = eye(), walking = Math.hypot(cx - last2.x, cy - last2.y) > dt * 0.8;
        if (phase === 'find') {
          if (body.rest > 0 && !top && t - peeked > 200) { peeked = t; crew(); const q = entity.position; if (veiled(at(q[0], q[1], q[2]), others)) body.rest = body.dash = 0; } // 歇著的時候鏡頭或怪動了、把牠擋住：不歇了，竄去看得到的地方
          if (body.rest <= 0) { const to = place([body.x, body.y], undefined, body.dash === 0); if (to) { const d = Math.hypot(to[0] - body.x, to[1] - body.y); hop(to, calm() ? 620 : 250 + 45 * d, 0.55 + 0.1 * d); } if (body.dash > 0) { body.dash--; body.rest = 0; } else { body.dash = 1 + Math.floor(rnd() * 3); body.rest = 380 + rnd() * 520; } }
          else if (walking) hop([body.x, body.y], 330, 0.3); else { act('IDLE'); facing(); } // 主角在走：小步跟著跳，不在地上滑
        } else if (t > hurt) { const a = rnd() * 6.28, r = 0.12 + 0.3 * heat; hop([body.home[0] + Math.cos(a) * r, body.home[1] + Math.sin(a) * r], 330 - 150 * heat, 0.32 + 0.4 * heat); facing(); }
      }
      const spot = entity.position, p = at(spot[0], spot[1], spot[2]), b = size(), away = !p.front || p.cell > b.h * 0.42 || p.x < -p.cell * 0.35 || p.x > b.w + p.cell * 0.35 || p.y < 0 || p.y > b.h + p.cell; // 鏡頭切走、轉開了（大半身在畫面外），或貼著牠穿過去（會變超大一隻）：當格就換
      const hit = phase !== 'find', edge = { x0: box.x0 - 12, y0: box.y0 - 12, x1: box.x1 + 12, y1: box.y1 + 12 }, seen = (q, X, Y) => roomy(q, edge, [], null, hit ? 0.45 : snug ? 0.5 : 1) && (hit || snug || clear(X, Y)); lost = away ? 1 : seen(p, spot[0], spot[1]) ? 0 : lost + dt; // 打的時候快出畫面了才換，而且只挪到最近的地方：玩家的手指還在那裡
      const [cx, cy] = eye(), X = cx + body.tx, Y = cy + body.ty, bound = !away && body.t < body.ms && seen(at(X, Y), X, Y); // 正跳往看得見的地方：讓牠跳完（一直重下指令的話，每次都從頭跳，永遠到不了）
      if (away) body.alpha = 0; if (lost > 0.12 && !bound && t - tried > 120) { tried = t; const from2 = along(body), to = place(from2, hit ? [0.6, 2.6] : [1, 7], !hit); if (to) { lost = 0; body.home = to; if (!away) hop(to, 200 + 25 * Math.hypot(to[0] - from2[0], to[1] - from2[1]), 1); else { land(body, to); body.alpha = 0; pop(); } } }
      last2.x = eye()[0]; last2.y = eye()[1];
    }
    // 彈簧：壓扁彈回、被打飛再彈回來、離地落下
    for (let n = 2; n > 0; n--) { const h = dt / 2; body.sv += (-520 * body.s - 15 * body.sv) * h; body.s = clamp(body.s + body.sv * h, -0.55, 1.4); body.vx += (-70 * body.ox - 13 * body.vx) * h; body.vy += (-70 * body.oy - 13 * body.vy) * h; body.ox += body.vx * h; body.oy += body.vy * h; body.uv -= 24 * h; body.up = Math.max(0, body.up + body.uv * h); if (body.up === 0 && body.uv < 0) { if (body.uv < -3) body.s += 0.16; body.uv = 0; } }
    const look = glow.look; look.flash *= Math.exp(-dt * 11); look.scar = Math.max(0, look.scar - dt / 0.8);
    if (!fate) { look.crack = phase === 'wait' ? 1 : clamp((heat - 0.32) / 0.6, 0, 1) ** 1.2; look.dim = phase === 'find' ? 1 : (1 + 0.7 * heat) * (0.22 + 0.78 * run.left(play)); if (hurt && t > hurt) { hurt = 0; act('WALK'); } }
  }
  function put() { // 在 cull 之前再放一次（這時相機已經是這一格的）：跟著鏡頭走才不會慢一格地抖
    if (!entity || !run) return; const k = clamp(body.t / body.ms, 0, 1), [cx, cy] = eye(), shake = calm() || fate?.popped ? 0 : run.phase() === 'wait' || fate?.kind === 'punch' ? 0.05 : run.heat() > 0.7 ? 0.02 : 0;
    const x = cx + body.fx + (body.tx - body.fx) * k + body.ox + (rnd() - 0.5) * shake * 2, y = cy + body.fy + (body.ty - body.fy) * k + body.oy + (rnd() - 0.5) * shake * 2;
    entity.position[0] = x; entity.position[1] = y; entity.position[2] = Altitude.getCellHeight(x, y) + body.high * 4 * k * (1 - k) + body.up; const wide = 1 + body.s; entity.xSize = 5 * body.grow * wide; entity.ySize = 5 * body.grow / wide; entity.effectColor[3] = stopped || !dressed ? 0 : body.alpha;
  }
  const center = () => { const b = size(), seen = glow.box(); if (seen) return { x: b.left + seen.x, y: b.top + seen.y, cell: seen.cell }; const p = at(entity.position[0], entity.position[1], entity.position[2]); return { x: b.left + p.x, y: b.top + p.y - p.cell * 0.5, cell: p.cell }; };
  const stage = () => { const b = size(); return { x0: Math.max(0, b.left), y0: Math.max(0, b.top), x1: Math.min(view.innerWidth, b.left + b.w), y1: Math.min(view.innerHeight, b.top + b.h) }; };

  // ---- 挨打 ----
  const pitch = () => 1 + 0.05 * run.count(); // 音高隨連擊往上走
  function shove(dx, dy, cells, lift) { // 被打飛：畫面上的方向 → 地上的方向。貼地的鏡頭下往畫面上方推一點就是地上好幾格：最遠只到 cells 格，玩家的下一下才點得到
    const c = center(), [cx, cy] = eye(), g = toGround((x, y) => at(cx + x, cy + y), [body.x, body.y], dx * c.cell * cells, dy * c.cell * cells), k = 19.5 * Math.min(1, cells / Math.max(1e-6, Math.hypot(g[0], g[1]))); body.vx += g[0] * k; body.vy += g[1] * k; body.uv = Math.max(body.uv, lift);
  }
  const fingers = createFingers({
    near: (x, y) => trail.near(now(), x, y),
    punch(x, y) {
      const out = run.blow('punch', play); if (!out) return; const c = center(), [dx, dy, far] = unit(c.x - x, c.y - y), side = far > 9 && Math.abs(dx) > Math.abs(dy) * 1.2;
      body.s = side ? -0.36 : 0.62; body.sv = 0; shove(far > 9 ? dx : 0, far > 9 ? dy : 0.4, 0.42, 2.6); glow.look.flash = 0.5; show.spark(far > 9 ? c.x - dx * c.cell * 0.4 : x, far > 9 ? c.y - dy * c.cell * 0.4 : y, far > 9 ? dx : 0, far > 9 ? dy : -1, run.heat()); sound.play('punch', pitch()); wince(out, STOP.punch);
    },
    slash(a, b, power) {
      const out = run.blow('slash', play, power); if (!out) return; const c = center(), [dx, dy] = unit(b.x - a.x, b.y - a.y), off = clamp(((a.x - c.x) * -dy + (a.y - c.y) * dx) / c.cell, -0.28, 0.28);
      const mx = c.x - dy * off * c.cell, my = c.y + dx * off * c.cell, reach = Math.max(80, c.cell * 1.7); show.cut(mx - dx * reach, my - dy * reach, mx + dx * reach * 1.15, my + dy * reach * 1.15); Object.assign(glow.look, { scar: 1, nx: -dy, ny: dx, off, flash: 0.45 });
      body.s = Math.abs(dx) > Math.abs(dy) ? 0.34 : -0.3; body.sv = 0; shove(dx, dy, 0.95, 4.4); show.spark(mx, my, dx, dy, run.heat()); sound.play('slash', pitch()); wince(out, STOP.slash, { nx: -dy, ny: dx, off });
    },
  });
  function wince(out, ms, cut) { // 每一下都有的：停在當下的位置、頓一小格（連打得快就頓得短，才跟得上手）、痛的臉
    const t = now(), k = clamp(body.t / body.ms, 0, 1); body.up = Math.min(1.1, body.up + body.high * 4 * k * (1 - k)); land(body, along(body));
    if (!calm()) freeze = ms * clamp((t - blown) / 220, 0.25, 1); blown = t; hurt = t + 210 + 140 * run.heat(); act('HURT', false); facing(); slit = cut ?? slit; after(out);
  }
  function after(out) {
    if (out.first) { body.home = [body.x, body.y]; reel.stop('gold'); show.begin(options.balance()); emote(SURPRISE); options.first(gold.id); }
    if (run.count() >= GOLD.blows / 2 && !wet) { wet = true; emote(SWEAT); }
    if (out.drop > 0 && !out.over) { const c = center(); show.drop(out.drop, c.x, c.y); }
    if (out.over) fate = { kind: out.over, t: 0, out }; else if (out.gone) { fate = { kind: 'gone', t: 0 }; sound.play('away'); listen(false); show.release(); options.ended?.(out.gone); }
    if (fate && out.over) { listen(false); if (out.over === 'slash') { freeze = calm() ? 0 : STOP.end; show.slow(CUT_MS); } }
  }
  function ending(dt) { // 回 true＝已經拿掉
    const f = fate; f.t += dt * 1000; const c = center(), burst = kind => show.burst({ kind, n: f.out.total, rest: f.out.drop, x: c.x, y: c.y, box: stage() });
    if (f.popped) { const age = f.t - f.popped; body.alpha = clamp((950 - age) / 350, 0, 1); glow.look.dim = body.alpha * 0.5; if (age < 950) return false; finish(); return true; } // 原廠的死亡動作：金色的果凍碎塊掉下來、淡掉
    if (f.kind === 'gone') { body.alpha = clamp(1 - f.t / 520, 0, 1); if (body.t >= body.ms) { body.x = body.tx; body.y = body.ty; hop([body.x + (rnd() < 0.5 ? -1.6 : 1.6), body.y + rnd() * 1.6 - 0.8], 230, 0.8); } if (f.t < 520) return false; finish(); return true; } // 溜走：慌張跳兩下、淡掉
    if (f.kind === 'slash') { const two = glow.split(slit.nx, slit.ny, slit.off); sound.play('split'); burst(two ? 'slash' : 'punch'); finish(); return true; } // 沿著最後一刀切成兩片（glow 自己畫），金幣和代幣從中間噴出來
    // 打爆：先被壓到最扁，再像氣球一樣鼓起來爆開；時間到＝自己鼓起來
    const flat = f.kind === 'time' || calm() ? 0 : 130, k = (f.t - flat) / 260; glow.look.crack = 1;
    if (f.t < flat) { body.s = 1.25; body.sv = 0; } else if (k < 1) { body.s = 0.09 * Math.sin(k * 30); body.sv = 0; body.grow = 1 + 0.85 * k * k; glow.look.flash = 0.1 + 0.6 * k * k; glow.look.dim = 1 + k; } else { sound.play('pop'); if (!calm()) { freeze = STOP.end; Camera.setQuake?.(Renderer.tick, 170, 0.12, 0.04, 0.02); } burst('punch'); f.popped = f.t; Object.assign(body, { grow: 1.25, s: 0 }); glow.look.plain = true; entity.setAction({ action: entity.ACTION.DIE, frame: 1, repeat: false, play: true }); } return false;
  }
  function finish(how) { // 這一隻收掉（最後的代幣、數字還在 show 裡演）
    glow.on(null); if (entity) { entity.effectColor[3] = 0; EntityManager.remove(GID); } entity = run = fate = null; stopped = true; fingers.clear(); trail.clear(); listen(false); reel.ready(false, 'gold'); if (!show.live()) { reel.go('gold'); if (!next) sound.unload(); } if (how) options.ended?.(how);
  }

  // ---- 手指：起點在牠身上才拿，其他照舊往下傳（轉鏡頭、擦玻璃、斷界、捲頁面） ----
  const mine = (x, y, target) => { if (!run || stopped || fate || target?.closest?.('.console')?.parentElement !== win) return false; const b = size(); return trail.near(now(), x - b.left, y - b.top); };
  const takes = e => mine(e.clientX, e.clientY, e.target), eat = e => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
  let heard = false, clicked = -Infinity;
  const hands = {
    pointerdown(e) { if (!(e.isTrusted || e.odinTest) || e.button > 0 || !takes(e)) return; const b = size(); fingers.down(e.pointerId, e.clientX - b.left, e.clientY - b.top, now()); body.s += 0.1; eat(e); },
    pointermove(e) { if (!fingers.has(e.pointerId)) return; const b = size(); for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) if (fingers.has(e.pointerId)) fingers.move(e.pointerId, q.clientX - b.left, q.clientY - b.top); eat(e); },
    pointerup(e) { if (fingers.up(e.pointerId)) { clicked = now(); eat(e); } },
    pointercancel(e) { if ((e.isTrusted || e.odinTest) && fingers.up(e.pointerId)) eat(e); },
    touchstart(e) { if ([...e.changedTouches].some(t => mine(t.clientX, t.clientY, t.target))) eat(e); }, // 不捲頁面、不放大、不擦玻璃；瀏覽器也不會把這根手指拿走
    click(e) { if (now() - clicked < 60) eat(e); },
  };
  function listen(on) { if (on === heard) return; heard = on; win.style.userSelect = on ? 'none' : ''; for (const [type, fn] of Object.entries(hands)) view[on ? 'addEventListener' : 'removeEventListener'](type, fn, { capture: true, passive: false }); }

  // ---- 接進 Legacy 的每一格 ----
  const scene = MapRenderer.onRender, { cull } = EntityManager; // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .call(this) 呼叫
  function goldRender(tick, gl) {
    if (!next && !run) return scene.call(this, tick, gl); const t = now(); if (t < hold && !striking()) return undefined; // 頓一小格：這幾十毫秒不畫，畫面停在打中的那一格
    try { step(t); } catch (error) { console.error('[gold]', error); drop(); }
    const out = scene.call(this, tick, gl); if (run && !stopped && !fate) { const c = center(), b = size(); trail.push(t, c.x - b.left, c.y - b.top, c.cell); }
    if (freeze) { hold = now() + freeze; freeze = 0; reel.froze(); } return out;
  }
  EntityManager.cull = function () { if (run && entity) put(); cull.call(this); };
  function hook() { MapRenderer.onRender = goldRender; const i = Renderer.renderCallbacks.indexOf(scene); if (i >= 0) Renderer.renderCallbacks[i] = goldRender; } // 換圖時 Legacy 會照屬性重新登記；現在這張圖已經登記的那個要自己換
  function drop() { next = null; if (run) finish(); show.settle(); }

  return {
    prepare, takes, drop,
    appear(one) { next = one; checked = -Infinity; asked = now(); tries = 3; hook(); prepare(); }, // 伺服器說來了一隻 { id, until }
    answer(n) { const out = run?.answer(n, play); if (out) after(out); }, // 伺服器抽好幾枚了
    leave(text) { if (run?.leave()) after({ gone: 'refused' }); if (text) say(text); }, say,
    phase: () => (run ? run.phase() : next ? 'next' : null),
    write: n => show.write(n),
    contextRestored() { key = null; glow.clear(); }, // 瀏覽器收回 WebGL：貼圖沒了，下一格重新載、重新上色
    diagnostics: () => ({ phase: run?.phase() ?? null, count: run?.count() ?? 0, waiting: next !== null, stopped, ready: ready(), play: Math.round(play), body: entity ? { ...center(), alpha: entity.effectColor[3], spot: [body.x, body.y], up: body.up, lost, top } : null, flying: show.flying(), show: show.live(), bar: Boolean(show.bar()) }),
  };
  function say(text) { const s = stage(); show.say(text, (s.x0 + s.x1) / 2, s.y0 + (s.y1 - s.y0) * 0.3); }
}
