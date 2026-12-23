// G8L-211 怪物噴到擋風玻璃：接到 Legacy 的真物件。L＝舞台給的那包（odin-rbl-stage.mjs strike(install)：glass 也在裡面）；自己不 import vendor。
// 斷界只有一個入口 splatAfterStrike()（odin-strike-link.mjs 一行）：聽斷界說出來的每一拍，不碰它的節拍與畫面。
// 狩獵沉浸共用同一份：怪死掉的那一刻看鏡頭是不是近景（看得到主角的臉、怪在他和鏡頭之間）才噴，兩次至少 20 秒；不改運鏡規則。
// 沒在演、關著、沒東西：每隻怪死掉多一個判斷、每幀多一個 live()；貼圖 0 張、聲音 0 支。出錯＝自己退場（glass.over(null)），畫面照常。
// 原廠對照：誰倒下了包 Legacy 自己的 Entity.remove(DEAD)（Engine/MapEngine/Entity.js:293 onEntityVanish → Renderer/Entity/Entity.js:480）；震動用 Camera.setQuake（Renderer/Camera.js:212，
// 振幅給到十分之一）；暈眩星星＝原版 status-stun（Renderer/Entity/EntityState.js:231）；聲音全部是 RO 客戶端原音（data/wav），網址照 Core/FileManager.js:248-262 的規則。
import { SPLAT, closeKill, createHuntTurn, createSplats, planHunt, planSteps, rng } from './odin-glass-splat.mjs';
import { createSplatLayer } from './odin-glass-splat-gl.mjs';
import { atOnce, cellSteps, faceOf, gelOf, juiceOf, mayStick, mobPicture } from './odin-glass-splat-mob.mjs';

const DEAD = 1, ARMED_MS = 20000, FALLEN = 80, LOOKS = 48; // Legacy VT.DEAD；定格後幾毫秒內倒下的才算這一刀的；最多記幾隻、幾種怪的顏色與圖
const STUN = 'data/sprite/\xc0\xcc\xc6\xd1\xc6\xae/status-stun', WAV = '/ro/client/rbl/data/wav/'; // 이팩트／status-stun（latin1 路徑，同 EntityAttachments）；同 odin-rbl-stage.mjs ASSET_ROOT
// [檔名, 從第幾秒取, 取幾秒, 快慢, 音量]。jelly 果凍「啵」、mob 小怪「啪嘰」（拳頭聲的頭＋波利爆開的前半）、rub 果凍滑動很輕的摩擦、squeak 小怪滑動「吱」一小聲、fall 剝落「啵」
export const SPLAT_SOUNDS = Object.freeze({
  jelly: [['poring_damage.wav', 0, 0.25, 1.12, 0.48]], mob: [['_hit_fist3.wav', 0, 0.11, 0.85, 0.58], ['poring_die.wav', 0, 0.44, 0.92, 0.74]],
  rub: [['anacondaq_move.wav', 0, 0.5, 1, 0.22]], squeak: [['spore_move2.wav', 0, 0.35, 0.86, 0.065]], fall: [['poring_move.wav', 0, 0.1, 0.72, 0.66]],
});

// context()：頁面已解鎖的 AudioContext；volume()：遊戲音效音量（關掉＝0）。檔案在手指開始劃的時候才抓，清空後放掉
export function createSplatSound({ context, volume, get = url => fetch(url).then(r => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.arrayBuffer(); }), now = () => performance.now() }) {
  const clips = new Map();
  const load = file => {
    if (!clips.has(file)) clips.set(file, get(WAV + encodeURIComponent(file)).then(b => context().decodeAudioData(b)).catch(error => { console.warn('[odin-glass-splat] sound', file, error); return null; }));
    return clips.get(file);
  };
  return {
    load() { if (context?.() && volume() > 0) for (const list of Object.values(SPLAT_SOUNDS)) for (const [file] of list) void load(file); },
    unload() { clips.clear(); },
    play(kind, k = 1, speed = 1) {
      const c = context?.(), v = Math.min(1, volume()) * k, asked = now(); if (!c || c.state !== 'running' || !(v > 0)) return;
      for (const [file, from, take, rate, gain] of SPLAT_SOUNDS[kind]) void load(file).then(buffer => {
        if (!buffer || c.state !== 'running' || now() - asked > 120) return; // 太晚才載到：寧可不響
        const s = c.createBufferSource(), g = c.createGain(), t = c.currentTime, len = take / (rate * speed), top = gain * v; s.buffer = buffer; s.playbackRate.value = rate * speed;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(top, t + 0.005); g.gain.setValueAtTime(top, t + Math.max(0.005, len - 0.034)); g.gain.linearRampToValueAtTime(0, t + len);
        s.connect(g).connect(c.destination); s.onended = () => g.disconnect(); s.start(t, from, take);
      });
    },
  };
}

// options：enabled() 另可單獨關；calm() 減少動態（只淡入一隻或兩小團再淡出）；few() 省電（一塊＋幾滴）；avoid() 要避開的按鈕框（client px）；slash()：玩家這一刀手指走過的點 [[clientX, clientY]…]（沒有＝斜角隨機）；mine(entity) 是不是我在打的；audioContext()；seed 亂數
export function installStageSplat(L, { enabled = () => SPLAT.on, calm = () => false, few = () => false, avoid = () => [], slash = () => [], mine = () => true, audioContext = null, seed = Date.now(), now = () => performance.now() } = {}) {
  const { Renderer, Camera, Entity, EntityManager, Session, Client, SoundManager, AudioPreferences, glass, reel } = L, gl = Renderer.gl, rnd = rng(seed), looks = new Map(), fallen = [];
  let last = null, eye = null, armed = -Infinity, broken = false, strikes = 0, hunts = 0, jumps = 0; const turn = createHuntTurn(rnd), heard = { rub: -Infinity, squeak: -Infinity };
  const sound = createSplatSound({ context: audioContext, volume: () => (AudioPreferences.Sound.play ? SoundManager.volume : 0), now });
  const splats = createSplats({ rnd, on: {
    hit(s) { // 小團音高一點；震動極輕：原廠預設 1、0.2、0.24
      const mob = s.kind === 'mob'; if (mob) sound.play('mob'); else sound.play('jelly', Math.min(1, 0.45 + 12 * s.R), 1 + Math.max(0, 0.03 - s.R) * 14);
      if (!calm()) Camera.setQuake(Renderer.tick, mob ? 170 : 90, mob ? 0.16 : 0.05, mob ? 0.05 : 0.015, 0.02);
    },
    slide(s) { const kind = s.kind === 'mob' ? 'squeak' : 'rub', t = now(); if (t - heard[kind] < (kind === 'rub' ? 500 : 1100)) return; heard[kind] = t; sound.play(kind); },
    fall() { sound.play('fall'); },
  } });
  const layer = createSplatLayer({ gl, splats, now, onIdle: () => { sound.unload(); looks.clear(); } }); // 清空之後什麼都不留（下次再切）
  // 這一層出任何錯：記一筆、整層退場，遊戲畫面照常
  const safe = fn => (...a) => {
    if (broken) return undefined;
    try { return fn(...a); } catch (error) {
      broken = true; console.warn('[odin-glass-splat]', error); glass.over(null); gl.disable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.activeTexture(gl.TEXTURE0);
      try { layer.clear(); } catch { /* 已經壞了 */ } return undefined;
    }
  };
  glass.over({ live: () => !broken && layer.live(), step: safe((t, env) => { follow(); layer.step(t, env); }), draw: safe((g, o) => layer.draw(g, o)), rub: safe((...a) => layer.rub(...a)), at: safe((...a) => layer.at(...a)),
    clear: safe(moved => { layer.clear(); if (moved) fallen.length = 0; }), lost: safe(() => layer.lost()) }); // moved：換圖，倒下的也忘記
  if (enabled()) layer.prepare(); // 開眼載圖的時候就先編好，第一次噴不會卡一下

  // ---- 怪長什麼樣、在畫面哪裡 ----
  // 一種怪的果汁色與撞暈的那格（同種只算一次；圖還沒載好＝null）、可不可以貼（只有可愛的種族，小王與首領不貼）
  function* lookSteps({ _job: job, files }) {
    if (looks.has(job)) return; const spr = files.body.spr && Client.loadFile(files.body.spr), act = files.body.act && Client.loadFile(files.body.act); if (!spr || !act) return;
    const pic = mobPicture(spr, act); yield; if (pic) pic.face = faceOf(pic); yield; const back = pic && mobPicture(spr, act, 4); yield; if (back) back.face = faceOf(back); const col = pic && juiceOf(pic); yield; const v = pic && { job, col, gel: gelOf(pic, col), back, w: pic.w, h: pic.h, pic, flat: () => mayStick(L.race?.(job), files.body.spr) };
    looks.set(job, v); if (looks.size > LOOKS) looks.delete(looks.keys().next().value);
  }
  const look = entity => { atOnce(lookSteps(entity)); return looks.get(entity._job) ?? null; };
  // 世界座標 → 畫面（同 SpriteBatch.vs Project：x+0.5、−高、y+0.5）。x 乘寬高比、y 往上、cell 一格有多高：都以畫布高為 1；sx、sy −1～1；z 離鏡頭幾格（負的＝在背後）
  function at(p) {
    const m = Camera.modelView, q = Camera.projection, v = [p[0] + 0.5, -p[2], p[1] + 0.5], e = [0, 1, 2].map(i => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2] + m[12 + i]), W = q[3] * e[0] + q[7] * e[1] + q[11] * e[2] + q[15];
    const sx = (q[0] * e[0] + q[4] * e[1] + q[8] * e[2] + q[12]) / W, sy = (q[1] * e[0] + q[5] * e[1] + q[9] * e[2] + q[13]) / W; return { sx, sy, z: W, cell: Math.abs(q[5] / W) / 2, x: (sx + 1) / 2 * Renderer.width / Renderer.height, y: (sy + 1) / 2 };
  }
  // 倒下的怪現在從哪裡來。畫面裡（seen）＝牠倒下的地方；畫面外、在背後（沉浸鏡頭斬完已經切到別的角度）＝夾到畫面邊緣外一點，從那個方向飛進來
  function where(p) {
    const v = at(p); if (v.z > 0 && Math.abs(v.sx) < 1.1 && Math.abs(v.sy) < 1.1) return { ...v, seen: true };
    const back = v.z > 0 ? 1 : -1, sx = v.sx * back, sy = v.sy * back, m = Math.max(Math.abs(sx), Math.abs(sy)) / 1.15, [x, y] = m > 1e-3 && Number.isFinite(m) ? [sx / m, sy / m] : [0, -1.15];
    return { ...v, seen: false, x: (x + 1) / 2 * Renderer.width / Renderer.height, y: (y + 1) / 2 };
  }
  const page = () => { const box = Renderer.canvas.getBoundingClientRect(), k = 1 / Math.max(1, box.height); return { x: v => (v - box.left) * k, y: v => 1 - (v - box.top) * k }; }; // 頁面座標（client px）→ 畫面
  // 玩家這一刀劃過這裡的方向：離那個點最近的一小段（弧線＝當地的切線）；沒有手勢（鍵盤出招）＝隨機斜角
  function slashAt(x, y) {
    const pts = slash(), P = page(); let best = Infinity, ang = rnd.in(0.35, 1.2) * rnd.sign();
    for (let i = 1; i < pts.length; i++) { const [ax, ay, bx, by] = [P.x(pts[i - 1][0]), P.y(pts[i - 1][1]), P.x(pts[i][0]), P.y(pts[i][1])], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy; if (!(L2 > 0)) continue; const k = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / L2)), d = Math.hypot(x - ax - dx * k, y - ay - dy * k); if (d < best) { best = d; ang = Math.atan2(dy, dx); } }
    return ang;
  }
  function view() { // 落點要避開的：主角整個人、按鈕
    const asp = Renderer.width / Renderer.height, hero = Session.Entity?.position ? at(Session.Entity.position) : { x: asp / 2, y: 0.5, z: 1, cell: 0.03 }, P = page(), here = hero.z > 0; // 主角在鏡頭背後：不必留白
    return { asp, hero: here ? [hero.x, hero.y + hero.cell] : [asp / 2, -9], body: here ? [Math.max(0.06, hero.cell * 0.62), hero.cell * 1.2, hero.cell * 1.3] : [0, 0, 0], avoid: avoid().map(r => [P.x(r.left), P.y(r.bottom), P.x(r.right), P.y(r.top)]) };
  }
  // 起飛時看起來多大（跟撞上時比）：圖的一個像素在那裡有多高＝格高 ÷ 35（Legacy 精靈 35 像素一格）
  const start = (v, q) => ({ x: v.x, y: v.y + (v.seen ? v.cell * 0.5 : 0), k: Math.min(0.8, Math.max(0.06, v.cell / 35 * v.h / (2 * (q.hh ?? q.R)))) });
  function launch(list, asp, here = false) { // here：只屬於這個鏡頭（狩獵近景），從現在的位置飛
    splats.calm(calm()); if (calm()) list = list.slice(0, list[0]?.kind === 'mob' ? 1 : 2).map(q => ({ ...q, at: 0 }));
    for (const q of list) { const v = q.victim, from = () => start({ ...where(v.p), h: v.h }, q), s = splats.add(q, { from: here ? from() : from, col: v.col, gel: v.gel, asp }); if (!s || q.kind !== 'mob') continue; if (q.star) stars(); layer.dress(s, cellSteps(q.piece.pic, q.piece, v.col, rnd)); s.body = v.entity; }
  }
  function stars() { // 暈眩星星：用到才跟客戶端要；這次還沒載到就沒有星星
    const spr = Client.loadFile(`${STUN}.spr`), act = Client.loadFile(`${STUN}.act`); if (!spr?.frames || !act?.actions) return;
    const l = act.actions[0].animations[0].layers.find(x => x.index >= 0); if (l) layer.star(cellSteps(mobPicture(spr, { actions: [{ animations: [{ layers: [{ ...l, pos: [0, 0] }] }] }] })));
  }
  function follow() { // 沉浸鏡頭切走（眼睛一幀跳 6 格以上；滑軌、走路都遠比這慢）：黏著的再留一下下。飛過來的那隻：地上的屍體收掉，不會有兩隻
    const m = Camera.modelView, e = [0, 1, 2].map(i => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]));
    if (eye && reel.directing() && Math.hypot(e[0] - eye[0], e[1] - eye[1], e[2] - eye[2]) > 6) { jumps++; splats.cut(overFace()); } eye = e;
    for (const s of splats.list) if (s.body && s.wait <= 0 && s.mesh) { if (s.body.effectColor) s.body.effectColor[3] = 0; s.body = null; }
  }
  function overFace() { // 主角的臉（腳往上約 2 格，半徑 0.6 格；Legacy 精靈 35 像素一格）被哪幾塊擋住
    const h = Session.Entity?.position && at(Session.Entity.position); if (!h || !(h.z > 0)) return () => false; const r = h.cell * 0.6, y = h.y + h.cell * 2; return s => Math.hypot(s.x - h.x, s.y - y) < (s.soft?.reach ?? Math.max(s.hw, s.hh)) * 1.05 + r;
  }
  // 狩獵沉浸：近景擊殺那一下。人物約 2.4 格高（Legacy 精靈 35 像素一格）；主角擺著施法的姿勢（物理技能用攻擊姿勢，Engine/MapEngine/Entity.js:1790 SkillInfo.ActionType）＝法術打死的，牠保持完整。
  // 擊殺那一格只記下來，看清楚是什麼怪、切開、找位置留給後面幾格；等的時候鏡頭切走就算了
  function hunted(entity) {
    if (splats.live() || !reel.directing() || reel.busy() || reel.away() || calm() || !turn.ready(now() / 1000) || !mine(entity)) return; const hero = Session.Entity, h = at(hero.position), p = [...entity.position], m = where(p); if (!closeKill({ hero: { ...h, size: h.cell * 2.4 }, mob: m, face: (Camera.direction + hero.direction + 8) % 8 })) return;
    const shot = jumps, v = view(), whole = hero.action === hero.ACTION.SKILL; sound.load(); // 飛過來要 0.3 秒，聲音來得及
    layer.later((function* () {
      yield* lookSteps(entity); const l = looks.get(entity._job), t = now() / 1000; if (!l || shot !== jumps || !turn.ready(t)) return; const flat = l.flat(), kind = turn.next(t, flat); hunts++; yield;
      launch(planHunt(kind, { ...l, ...m, p, id: entity.GID, entity, flat, ang: rnd() * Math.PI, whole }, { ...v, from: [m.x, m.y] }, rnd).list, v.asp, true);
    })());
  }
  // 總傷害演完：從這一刀倒下的怪裡挑（畫面裡的先，畫面外的也算），一次貼 3～5 塊、和上一次不一樣；可以貼的不夠就用小果凍補。有怪倒下就一定有東西貼上來。一段一段做，擠在同一格手機會頓；做到一半鏡頭切走＝照新的畫面重排
  function* ending(fell) {
    let v, plan, shot; do { shot = jumps; v = view(); plan = yield* planSteps(fell.map(f => ({ ...f.l, ...where(f.p), p: f.p, id: f.id, entity: f.entity, ang: f.ang, flat: f.l.flat() })), v, rnd, last, few()); } while (shot !== jumps);
    last = plan; launch(last.list, v.asp); strikes++; return { mobs: last.mobs, jelly: last.jelly };
  }
  const died = safe(entity => {
    if (!enabled()) return; if (now() - armed > ARMED_MS) { hunted(entity); return; } const l = look(entity); if (!l) return;
    const p = [...entity.position], v = at(p); fallen.push({ p, l, id: entity.GID, entity, ang: slashAt(v.x, v.y + v.cell * 0.5) }); if (fallen.length > FALLEN) fallen.shift();
  });
  const { remove } = Entity.prototype; // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .call(this) 呼叫
  Entity.prototype.remove = function (type, ...rest) { const r = remove.call(this, type, ...rest); if (type === DEAD && this.objecttype === Entity.TYPE_MOB) died(this); return r; };

  return {
    ready: safe(() => { if (enabled()) { layer.prepare(); sound.load(); stars(); } }), // 手指開始劃：要聲音與星星（到噴出來還有五秒以上）
    fade: safe(() => splats.fade(0.25)),
    // 新的一刀定格：上一次的全清掉，從這裡開始記誰倒下；趁定格把場上每種怪先看好、聲音要回來（清玻璃時一起放掉了），倒下與貼上那一刻就不用等
    arm: safe(() => { layer.clear(); sound.load(); fallen.length = 0; armed = now(); const kinds = new Map(); EntityManager.forEach(e => { if (e.objecttype === Entity.TYPE_MOB) kinds.set(e._job, e); }); for (const e of kinds.values()) layer.later(lookSteps(e)); }),
    finale: safe(() => { armed = -Infinity; const fell = fallen.splice(0); if (enabled() && fell.length) layer.later(ending(fell)); }),
    destroy: safe(() => { layer.destroy(); sound.unload(); looks.clear(); fallen.length = 0; armed = -Infinity; }), // 總開關關掉：貼圖、程式、聲音全還
    splats, layer, diagnostics: () => ({ ...layer.diagnostics(), broken, strikes, hunts, fallen: fallen.length, last: last && [last.mobs, last.jelly] }),
  };
}

// 斷界的入口：回傳接在 installStageStrike 選項裡的 onSound，和總開關關掉時叫的 destroy。draw 手指開始劃：上一次的先淡掉、開始備料；still 定格：全清、開始記誰倒下；heal 總傷害演完：噴。
// 減少動態沒有定格與癒合那兩拍（odin-strike.mjs S.reduced）：從合上（seal）開始記，數字與總傷害演完（calmed：850＋1000 毫秒）再淡入一隻。
export function splatAfterStrike(L, { win, quality = () => 'std', audioContext = null, mine = () => true }) {
  const doc = win.ownerDocument, view = doc.defaultView, calm = () => view.matchMedia('(prefers-reduced-motion: reduce)').matches; let timer = null;
  const avoid = () => [...win.querySelectorAll('.odin-minimap, .odin-fs-bar, .log-titlebar'), doc.getElementById('chatDockToggle')].filter(Boolean).map(el => el.getBoundingClientRect()).filter(r => r.width > 0);
  let path = []; const trail = e => { if (path.length < 400) path.push([e.clientX, e.clientY]); }, done = () => { for (const [type, fn] of ears) view.removeEventListener(type, fn, true); }, ears = [['pointermove', trail], ['pointerup', done], ['pointercancel', done]]; // 玩家這一刀怎麼劃：開始劃到放手之間才聽
  let splat; try { splat = installStageSplat(L, { calm, few: () => quality() === 'eco', avoid, slash: () => path, mine, audioContext }); } catch (error) { console.warn('[odin-glass-splat]', error); return {}; } // 裝不起來也不能擋住斷界：斷界照常，只是不噴
  return { destroy() { view.clearTimeout(timer); done(); splat.destroy(); }, onSound(name) {
    if (name === 'draw') { view.clearTimeout(timer); path = []; for (const [type, fn] of ears) view.addEventListener(type, fn, true); splat.fade(); splat.ready(); } else if (name === 'still') splat.arm(); else if (name === 'heal') splat.finale();
    else if (name === 'seal' && calm()) { splat.arm(); timer = view.setTimeout(splat.finale, 2000); }
  } };
}
