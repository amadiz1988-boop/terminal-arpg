// G8L-211 海量怪 P2（使用者 12/18，DECISIONS D-MOB-HPBAR）：一招打中一大群怪時，奧丁之眼同時存在的「怪身上的」傷害數字與戰鬥特效各有上限，
// 三級 120／60／25（數字）、140／70／25（特效）；畫面連續低幀才降一級，穩定一段時間才升回（RO Survivors 的節流概念，只學數字：
// E:/codex-task-data/g211-mob-swarm/IDEA.md「參考：RO Survivors」）。到上限時新的不加（已在畫面上的照常演完）；爆擊、打在玩家身上的數字、補血／SP 不受限。
// 原廠：Legacy 的傷害數字與特效沒有數量上限（Renderer/Effects/Damage.js:270 add 每個數字建一張貼圖、:505／:555 演完才刪；EffectManager.js:410 add
// 照單全收），官方客戶端只有玩家手動的 /mineffect（Preferences/Map.js:52、EffectManager.js:99 換成簡化檔）與 /effect 全關；rAthena 範圍技對每個目標各送
// 一包（battle.cpp skill_area_sub → clif_skill_damage），所以 100 隻怪＝100 包、每包每段一個數字＋一個累計數字＋命中特效。量測（REPORT.md）：
// 南門 30 隻×5 段、手機 4 倍降速，主執行緒 97% 忙、特效 39%、數字與貼圖上傳約 15%；原廠兩個開關一個要玩家自己按、一個換畫面內容，都不是「怪多時自動收」。
// 原廠檔不改：從外面包 Damage.add／Damage.render（同 odin-tw-damage.mjs）與 EffectManager 的戰鬥特效入口（spamSkillHit 等，EffectManager.js:1246-1440）。

// 一鍵關閉：on = false 就完全是原廠行為（不擋、不計）。
export const MOB_SWARM = { on: true, last: null };
export const LEVELS = Object.freeze([Object.freeze({ numbers: 120, effects: 140 }), Object.freeze({ numbers: 60, effects: 70 }), Object.freeze({ numbers: 25, effects: 25 })]);
// 降級：連續 DOWN_MS 的平均幀率 < DOWN_FPS 降一級；升級：連續 UP_MS 的平均幀率 ≥ UP_FPS 升一級（RO Survivors 是目標的 75%／90%、3 秒／6 秒；
// 目標取 55 fps：手機 60 Hz 扣掉量測時 10 隻怪的常態抖動，門檻依 REPORT.md 量測）。一次只動一級，動完重新累計。
export const DOWN_FPS = 41, UP_FPS = 50, DOWN_MS = 3000, UP_MS = 6000;
// Legacy 數字的壽命（Damage.js:383 delay 1500、COMBO :346 3000、MISS 演 800 但留到 1500）：用來估「還在畫面上」的數字數。
const LIFE_MS = 1500, COMBO_LIFE_MS = 3000;
// 戰鬥特效入口：命中、受擊前、傷害封包、放開、施放者動作（EffectManager.js:1246 spamSkillDamage、:1289 spamSkillMotion、:1313 spamSkillHit、:1386 spamSkillRelease、:1412 spamSkillBeforeHit）。
const COMBAT = ['spamSkillHit', 'spamSkillBeforeHit', 'spamSkillDamage', 'spamSkillRelease', 'spamSkillMotion'];

// Damage、EffectManager、Entity：Legacy 的。now()：Legacy 的時鐘（Renderer.tick 是 Date.now，Renderer.js:396-401；數字的 tick 與它同軸）。
// doc：切到背景（visibilitychange）之後的第一格不算慢，重新累計。
export function installMobSwarm({ Damage, EffectManager, Entity, now = () => Date.now(), enabled = () => MOB_SWARM.on, doc = globalThis.document }) {
  const T = Damage.TYPE;
  let level = 0, numbers = [], effects = 0, gen = 0, inCombat = 0, span = 0, frames = 0, last = null;
  const dropped = { numbers: 0, effects: 0 };
  const isMob = entity => entity?.objecttype === Entity.TYPE_MOB;
  // 還在畫面上的數字（到期的丟掉；陣列長度受上限約束，優先保留的另計也有壽命）
  const liveNumbers = t => { if (numbers.length && numbers[0] <= t) numbers = numbers.filter(end => end > t); return numbers.length; };

  const add = Damage.add; // oxlint-disable-line typescript/unbound-method -- saved original, called with .apply(this)
  Damage.add = function (damage, entity, tick, weapon, type) {
    if (!enabled()) return add.apply(this, arguments); // eslint-disable-line prefer-rest-params
    const kind = type || (damage ? T.DAMAGE : T.MISS), t = now();
    const keep = !isMob(entity) || (kind & (T.CRIT | T.HEAL | T.SP)); // 爆擊、打在玩家（自己與別人）身上的數字、補血／SP：不擋
    if (!keep && liveNumbers(t) >= LEVELS[level].numbers) { dropped.numbers++; return undefined; }
    const end = Math.max(t, Number(tick) || 0) + (kind & (T.COMBO | T.COMBO_B) ? COMBO_LIFE_MS : LIFE_MS); // 多段的後幾段 tick 在未來（Entity.js:1700 C_MULTIHIT_DELAY）
    if (!keep) { numbers.push(end); if (numbers.length > 1 && numbers.at(-2) > end) numbers.sort((a, b) => a - b); }
    return add.apply(this, arguments); // eslint-disable-line prefer-rest-params
  };

  // 戰鬥特效：入口呼叫期間 EffectManager.add 進來的每個實例都算一個，實例 free（演完、被清、換圖；EffectManager.js:340、:458、:582）時扣回。
  const effectAdd = EffectManager.add; // oxlint-disable-line typescript/unbound-method -- saved original
  EffectManager.add = function (effect, ...rest) {
    if (inCombat && effect && typeof effect === 'object') {
      effects++;
      const free = effect.free, mine = gen; let gone = false; // reset 之前加進來的，演完不再扣（計數已歸零）
      effect.free = function (...args) { if (!gone) { gone = true; if (mine === gen) effects--; } return typeof free === 'function' ? free.apply(this, args) : undefined; };
    }
    return effectAdd.call(this, effect, ...rest);
  };
  for (const name of COMBAT) {
    const spam = EffectManager[name];
    if (typeof spam !== 'function') continue;
    EffectManager[name] = function (...args) {
      if (!enabled()) return spam.apply(this, args);
      if (effects >= LEVELS[level].effects) { dropped.effects++; return undefined; }
      inCombat++;
      try { return spam.apply(this, args); } finally { inCombat--; }
    };
  }

  // 幀率：Legacy 每幀呼叫一次 Damage.render（MapRenderer.js:406，清單空也呼叫）。
  const render = Damage.render; // oxlint-disable-line typescript/unbound-method -- saved original
  Damage.render = function (...args) {
    if (enabled()) frame(now());
    return render.apply(this, args);
  };
  // 畫面本來就停著（切到背景、關眼）的那一段不算。用事件記，不用「超過 1 秒」猜：真的卡到 1 fps 時每格都超過 1 秒，猜的話每格都重新計時、永遠不降（g211-stress FINDINGS §1）
  const rest = () => { last = null; };
  doc?.addEventListener?.('visibilitychange', rest);
  function frame(t) {
    if (last === null || t < last) { last = t; span = 0; frames = 0; return; }
    span += t - last; frames++; last = t;
    const fps = frames * 1000 / span;
    if (span >= DOWN_MS && fps < DOWN_FPS && level < LEVELS.length - 1) { level++; span = 0; frames = 0; return; }
    if (span >= UP_MS) {
      if (fps >= UP_FPS && level > 0) level--;
      span = 0; frames = 0;
    }
  }

  const handle = {
    rest,
    // 換圖、離開：上一張圖的數字與特效已由 Legacy 清掉（Damage.free、EffectManager.free），計數歸零；等級保留（同一支手機）。
    reset() { numbers = []; effects = 0; gen++; last = null; span = 0; frames = 0; },
    state: () => ({ on: enabled(), level, caps: LEVELS[level], numbers: liveNumbers(now()), effects, dropped: { ...dropped } }),
  };
  MOB_SWARM.last = handle;
  return handle;
}

// R3 ①（畫面不變）：特效類別最後一個實例演完時，Legacy 立刻呼叫類別的 static free（EffectManager.js:592-595）刪掉著色器程式與類別貼圖、
// 把 ready 設回 false，下一波第一個實例再 init 重編（Cylinder.js:395、:406-415；StrEffect.js:552-581）。群怪每 0.5～1 秒一波，等於一直重編
// （量測 REPORT.md §6：不節流 83～188 ms/s）。這裡只把「渲染途中、清單空了」那一次釋放延後 KEEP_MS：期間同類別新實例進來就取消（沿用同一支
// 程式與貼圖＝和一直有實例時完全一樣）；到期、換圖（EffectManager.free，Legacy 換圖時呼叫）或關掉時照原廠釋放。每個類別最多留一份、到期就還。
export const EFFECT_KEEP = { on: true };
export const KEEP_MS = 10000;
export function installEffectKeep({ EffectManager, now = () => Date.now(), enabled = () => EFFECT_KEEP.on }) {
  const pending = new Map(); // 特效類別 -> { gl, free, at 到期時刻 }；每幀渲染完看一次，不另開計時器
  let inRender = 0;
  const cancel = C => { const p = pending.get(C); if (p) pending.delete(C); return p; };
  const release = C => { const p = cancel(C); if (p) p.free.call(C, p.gl); };
  const wrap = C => {
    const free = C.free;
    if (typeof free !== 'function' || free.keeps) return;
    C.free = Object.assign(function (gl) {
      if (!inRender || !enabled()) { cancel(this); return free.call(this, gl); }
      if (!pending.has(this)) pending.set(this, { gl, free, at: now() + KEEP_MS });
      return undefined;
    }, { keeps: true });
  };
  const add = EffectManager.add; // oxlint-disable-line typescript/unbound-method -- saved original
  EffectManager.add = function (effect, ...rest) {
    const C = effect?.constructor;
    if (typeof C === 'function' && C !== Object) { wrap(C); cancel(C); }
    return add.call(this, effect, ...rest);
  };
  const render = EffectManager.render; // oxlint-disable-line typescript/unbound-method -- saved original
  EffectManager.render = function (...args) { inRender++; try { return render.apply(this, args); } finally { inRender--; if (pending.size) { const t = now(); for (const [C, p] of pending) if (t >= p.at) release(C); } } };
  const freeAll = EffectManager.free; // oxlint-disable-line typescript/unbound-method -- saved original
  EffectManager.free = function (...args) { const r = freeAll.apply(this, args); for (const C of pending.keys()) release(C); return r; };
  return { kept: () => pending.size };
}
