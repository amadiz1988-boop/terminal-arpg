// G8L-211 海量怪 P2（使用者 12/18，DECISIONS D-MOB-HPBAR）：一招打中一大群怪時，奧丁之眼同時存在的「怪身上的」傷害數字與戰鬥特效各有上限，
// 數字最多 120 個，忙的時候也不減（使用者 12/22：傷害數字永遠不動）；特效 140／70／25，由畫質平衡器給（odin-balance.mjs effects()，忙完自己回來；以前這裡自己數幀率。RO Survivors 的節流概念，只學數字：
// E:/codex-task-data/g211-mob-swarm/IDEA.md「參考：RO Survivors」）。到上限時新的不加（已在畫面上的照常演完）；爆擊、打在玩家身上的數字、補血／SP、主角自己的施放動作不受限；
// 主角自己打出來的命中特效至少留 OWN 個（使用者 12/22：自己的技能永遠不動；30 隻怪各一個還有餘），忙的時候先少別人的。全部加起來照舊最多 140。
// 原廠：Legacy 的傷害數字與特效沒有數量上限（Renderer/Effects/Damage.js:270 add 每個數字建一張貼圖、:505／:555 演完才刪；EffectManager.js:410 add
// 照單全收），官方客戶端只有玩家手動的 /mineffect（Preferences/Map.js:52、EffectManager.js:99 換成簡化檔）與 /effect 全關；rAthena 範圍技對每個目標各送
// 一包（battle.cpp skill_area_sub → clif_skill_damage），所以 100 隻怪＝100 包、每包每段一個數字＋一個累計數字＋命中特效。量測（REPORT.md）：
// 南門 30 隻×5 段、手機 4 倍降速，主執行緒 97% 忙、特效 39%、數字與貼圖上傳約 15%；原廠兩個開關一個要玩家自己按、一個換畫面內容，都不是「怪多時自動收」。
// 原廠檔不改：從外面包 Damage.add／Damage.render（同 odin-tw-damage.mjs）與 EffectManager 的戰鬥特效入口（spamSkillHit 等，EffectManager.js:1246-1440）。

// 一鍵關閉：on = false 就完全是原廠行為（不擋、不計）。
export const MOB_SWARM = { on: true, last: null };
export const NUMBERS = 120, EFFECTS = 140, OWN = 70;
// Legacy 數字的壽命（Damage.js:383 delay 1500、COMBO :346 3000、MISS 演 800 但留到 1500）：用來估「還在畫面上」的數字數。
const LIFE_MS = 1500, COMBO_LIFE_MS = 3000;
// 戰鬥特效入口：命中、受擊前、傷害封包、放開、施放者動作（EffectManager.js:1246 spamSkillDamage、:1289 spamSkillMotion、:1313 spamSkillHit、:1386 spamSkillRelease、:1412 spamSkillBeforeHit）。
const COMBAT = ['spamSkillHit', 'spamSkillBeforeHit', 'spamSkillDamage', 'spamSkillRelease', 'spamSkillMotion'];

// Damage、EffectManager、Entity：Legacy 的。now()：Legacy 的時鐘（Renderer.tick 是 Date.now，Renderer.js:396-401；數字的 tick 與它同軸）。
// cap()：別人的特效現在最多幾個；self()：主角的 AID（施放者是第四個參數，spamSkillMotion 是第二個；EffectManager.js:1246-1412）
export function installMobSwarm({ Damage, EffectManager, Entity, cap = () => 140, self = () => null, now = () => Date.now(), enabled = () => MOB_SWARM.on }) {
  const T = Damage.TYPE;
  let numbers = [], effects = 0, own = 0, gen = 0, inCombat = 0, his = false; // own：effects 裡主角自己打出來的；his：正在跑的入口是主角的
  const dropped = { numbers: 0, effects: 0 };
  const isMob = entity => entity?.objecttype === Entity.TYPE_MOB;
  // 還在畫面上的數字（到期的丟掉；陣列長度受上限約束，優先保留的另計也有壽命）
  const liveNumbers = t => { if (numbers.length && numbers[0] <= t) numbers = numbers.filter(end => end > t); return numbers.length; };

  const add = Damage.add; // oxlint-disable-line typescript/unbound-method -- saved original, called with .apply(this)
  Damage.add = function (damage, entity, tick, weapon, type) {
    if (!enabled()) return add.apply(this, arguments); // eslint-disable-line prefer-rest-params
    const kind = type || (damage ? T.DAMAGE : T.MISS), t = now();
    const keep = !isMob(entity) || (kind & (T.CRIT | T.HEAL | T.SP)); // 爆擊、打在玩家（自己與別人）身上的數字、補血／SP：不擋
    if (!keep && liveNumbers(t) >= NUMBERS) { dropped.numbers++; return undefined; }
    const end = Math.max(t, Number(tick) || 0) + (kind & (T.COMBO | T.COMBO_B) ? COMBO_LIFE_MS : LIFE_MS); // 多段的後幾段 tick 在未來（Entity.js:1700 C_MULTIHIT_DELAY）
    if (!keep) { numbers.push(end); if (numbers.length > 1 && numbers.at(-2) > end) numbers.sort((a, b) => a - b); }
    return add.apply(this, arguments); // eslint-disable-line prefer-rest-params
  };

  // 戰鬥特效：入口呼叫期間 EffectManager.add 進來的每個實例都算一個，實例 free（演完、被清、換圖；EffectManager.js:340、:458、:582）時扣回。
  const effectAdd = EffectManager.add; // oxlint-disable-line typescript/unbound-method -- saved original
  EffectManager.add = function (effect, ...rest) {
    if (inCombat && effect && typeof effect === 'object') {
      effects++; const byHero = his; if (byHero) own++;
      const free = effect.free, mine = gen; let gone = false; // reset 之前加進來的，演完不再扣（計數已歸零）
      effect.free = function (...args) { if (!gone) { gone = true; if (mine === gen) { effects--; if (byHero) own--; } } return typeof free === 'function' ? free.apply(this, args) : undefined; };
    }
    return effectAdd.call(this, effect, ...rest);
  };
  for (const name of COMBAT) {
    const spam = EffectManager[name];
    if (typeof spam !== 'function') continue;
    EffectManager[name] = function (...args) {
      if (!enabled()) return spam.apply(this, args);
      const who = args[name === 'spamSkillMotion' ? 1 : 3], hero = who !== undefined && who === self(), full = effects >= EFFECTS || (hero ? own >= Math.max(cap(), OWN) : effects - own >= cap());
      if (full && !(hero && name === 'spamSkillMotion')) { dropped.effects++; return undefined; }
      const was = his; his = hero; inCombat++;
      try { return spam.apply(this, args); } finally { inCombat--; his = was; }
    };
  }

  const handle = {
    // 換圖、離開：上一張圖的數字與特效已由 Legacy 清掉（Damage.free、EffectManager.free），計數歸零。
    reset() { numbers = []; effects = own = 0; gen++; },
    state: () => ({ on: enabled(), caps: { numbers: NUMBERS, effects: cap() }, numbers: liveNumbers(now()), effects, dropped: { ...dropped } }),
  };
  MOB_SWARM.last = handle;
  return handle;
}

// R3 ①（畫面不變）：特效類別最後一個實例演完時，Legacy 立刻呼叫類別的 static free（EffectManager.js:592-595）刪掉著色器程式與類別貼圖、
// 把 ready 設回 false，下一波第一個實例再 init 重編（Cylinder.js:395、:406-415；StrEffect.js:552-581）。群怪每 0.5～1 秒一波，等於一直重編
// （量測 REPORT.md §6：不節流 83～188 ms/s）。這裡只把「渲染途中、清單空了」那一次釋放延後 KEEP_MS：期間同類別新實例進來就取消（沿用同一支
// 程式與貼圖＝和一直有實例時完全一樣）；到期、換圖（EffectManager.free，Legacy 換圖時呼叫）或關掉時照原廠釋放。每個類別最多留一份、到期就還。
// FPS-1（12/23）：到期還的只剩貼圖與緩衝；程式留到關頁（odin-rbl-effect-free.mjs keepPrograms），停打 10 秒再打不再重編。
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
