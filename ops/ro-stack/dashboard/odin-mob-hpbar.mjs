// G8L-211 海量怪 P1（使用者 12/18，DECISIONS D-MOB-HPBAR）：奧丁之眼的怪物血條只給精英（RO 小王、天翼特殊怪）與首領（MVP）；一般怪預設不顯示，畫面內活著的怪
// 少（HPBAR_ON 隻以下）時一般怪受傷才顯示，回到 HPBAR_OFF 隻以上才收，已顯示的淡出（HPBAR_FADE_MS）。玩家、NPC、寵物等其他血條不變。
// 原廠：Legacy 收到血量封包就開血條、之後一直開到怪離開（Engine/MapEngine/Entity.js:1170-1200 onEntityLifeUpdate，Renderer/Entity/EntityRender.js:202-203
// 每幀 life.render，EntityLife.js:170-204 逐隻 DOM canvas）；rAthena 只對打過該怪的人送血量（mob.cpp:2845-2860、clif.cpp:5126-5133 dmglog），開關只有整圖
// mapflag hidemobhpbar（clif.cpp:5127）。精英判定原廠是入場封包的 isBoss（clif.cpp:1178 get_bosstype，mob.cpp:380-388：MVP 或 Class Boss；Legacy 存成
// entity.mobtype，Engine/MapEngine/Entity.js:258）；我們的推送（docs/g211/sight-contract.md in 列）不帶這欄，改用同一規則產生的 map-info（scripts/lib/
// ro-yaml-records.mjs:60-68 rathenaFarmMonsterFlags：MvpExp>0 或 Class Boss），每圖讀一次，不輪詢。原廠檔不改：從外面包 EntityManager.render
// （同 odin-rbl-stage.mjs scopeOverlays 的包法）；剔除用的 style.display 是原廠的（EntityManager.js:385-401），這裡只動 opacity 與「這一幀要不要畫」。
// 天翼怪：D-TW-ALL 分一般／特殊（精英，對標 RO 小王）／首領（對標 MVP），一般天翼怪就是一般怪；特殊與首領照原廠進 mob_db 的 Class Boss／MvpExp，
// 同一份 map-info 就分得出來，這裡不另認天翼怪。
// 精英名單還沒到（讀檔中、讀不到、沒有 map-info 的圖）時整個規則不生效＝原廠行為。

export const HPBAR_ON = 4; // 畫面內活怪 ≤4：一般怪受傷顯示血條（使用者：少於 5 隻）
export const HPBAR_OFF = 7; // 回到 ≥7 才收（防閃爍的初值，可調）
export const HPBAR_FADE_MS = 400;

// map-info/<map>.json（scripts/build-ro-map-info.mjs:319-343 monsters[].isBoss／isMvp，:446 bossMonsters）的精英怪 id。
export function eliteMobIds(info) {
  const ids = new Set();
  for (const mob of [...(info?.monsters ?? []), ...(info?.bossMonsters ?? [])]) if (mob && (mob.isBoss === true || mob.isMvp === true)) ids.add(Number(mob.id));
  return ids;
}

// 同一份名單裡每種怪的種族（植物、動物…；小王與首領不列）：斷界噴玻璃時只有可愛的種族會貼扁（odin-glass-splat-mob.mjs mayStick）。
export const mobRaces = info => new Map((info?.monsters ?? []).filter(mob => mob && mob.isBoss !== true && mob.isMvp !== true).map(mob => [Number(mob.id), mob.race]));

// EntityManager / Entity：Legacy 的；load(map) -> Promise<map-info 物件>。
export function installMobHpBar({ EntityManager, Entity, load, now = () => Date.now() }) {
  let elite = null, races = null, town = false, current = null, few = true;
  const fading = new WeakMap(); // life -> 開始淡出的時間
  const hidden = [];
  const isMob = entity => entity?.objecttype === Entity.TYPE_MOB;
  const render = EntityManager.render;
  EntityManager.render = function (...args) {
    if (!elite || args[4]) return render.apply(this, args); // 第二趟（MapRenderer.js:404）只畫特效類的實體，沒有怪的血條
    let alive = 0;
    EntityManager.forEach(entity => { if (isMob(entity) && !entity.culled && !entity.remove_tick) alive++; });
    if (few && alive >= HPBAR_OFF) few = false;
    else if (!few && alive <= HPBAR_ON) few = true;
    const t = now();
    EntityManager.forEach(entity => {
      const life = entity.life;
      if (!isMob(entity) || !life?.display || elite.has(Number(entity._job))) return;
      const style = life.canvas.style;
      if (few) { if (fading.delete(life) || style.opacity) style.opacity = ''; return; }
      if (!fading.has(life)) fading.set(life, life.canvas.parentNode ? t : -Infinity); // 畫面上已有的淡出；還沒出現過的直接不顯示
      const left = 1 - (t - fading.get(life)) / HPBAR_FADE_MS;
      if (left > 0) { style.opacity = String(left); return; }
      life.canvas.remove();
      life.display = false; // 只在這一次 render 裡（下面 finally 還原），Legacy 的狀態不變
      hidden.push(life);
    });
    try { return render.apply(this, args); } finally { for (const life of hidden) life.display = true; hidden.length = 0; }
  };
  function reset() {
    elite = races = null; town = false; few = true;
    EntityManager.forEach(entity => { if (entity?.life && fading.delete(entity.life)) entity.life.canvas.style.opacity = ''; });
  }
  return {
    // 換圖：舊名單先失效（原廠行為），新圖的名單到了才生效。
    map(name) {
      if (name && name === current) return; // 同圖瞬移／重開：名單沿用（讀檔中的那次照常生效）
      reset(); current = name;
      if (!name) return;
      Promise.resolve().then(() => load(name)).then(info => { if (current === name) { elite = eliteMobIds(info); races = mobRaces(info); town = info?.category === 'TOWN'; } }, () => {});
    },
    elite: job => elite?.has(Number(job)) === true, // 小王、首領（名單還沒到＝都不是）
    race: job => races?.get(Number(job)) ?? null, // 種族（小王、首領、名單還沒到＝null）
    town: () => town, // 這張圖是城鎮（名單還沒到＝不是）
    state: () => ({ active: Boolean(elite), few }),
  };
}
