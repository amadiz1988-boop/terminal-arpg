// G8L-211 人物融進場景（使用者 12/23：「先以人物為主，盡量做便宜、然後最有感覺的東西」）：角色、怪物每格一組數字，不加貼圖取樣、不多一趟。著色器那半在 odin-gfx-glsl.mjs SPRITE_ACTOR。
// 原廠對照：Legacy 每個角色一個亮度（Ground.getShadowFactor → SpriteRenderer.shadow → SpriteBatch 第 18 格），沒有顏色、沒有光的方向；rAthena 不管畫面。我們的地面有暖燈、藍夜、樹蔭的顏色
//   （odin-gfx.mjs 烘焙光、時段色、點光源），角色只有灰階才會像貼上去的，所以沿用原廠同一格、同一個時機，只把數字換成帶顏色的。
import { MAX_LIGHTS } from './odin-gfx-glsl.mjs';
export const ACTOR = Object.freeze({
  // 四項各自的開關（1 開、0 關＝原本的樣子）：tone 跟著環境染色、feet 人形影收掉時腳下留圓影、rim 亮邊認最強的光、flash 受擊亮一下（使用者 12/23：「不影響幀數才做，怕怪群加斷界疊在一起」→ 只在平常打怪時亮，見 step 的 calm）
  on: Object.freeze({ tone: 1, feet: 1, rim: 1, flash: 1 }),
  air: 0.6, lamp: 0.4, most: 0.07, // 環境色、燈火色各取幾成；色相最多偏 7%（中控 12/23：燈旁的白裙要看得出是白的；臉、髮色、衣色要認得出來）
  leaf: Object.freeze([0.8, 1.08, 0.78]), cool: Object.freeze([0.93, 0.99, 1.1]), // 陰影的顏色：樹蔭（綠）、房屋（藍）
  flash: Object.freeze({ gain: 0.3, ms: 80, most: 3, burstMs: 340 }), // 受擊亮幾成、多久。光敏：整個畫面每 340 毫秒才一批（同一隻也就每秒 ≤3 次）、一批最多 3 隻
  flare: Object.freeze({ radius: 6, height: 1.6, riseMs: 120, fallMs: 300, holdMs: 500, mostMs: 4000, most: 3, same: 3 }), // 技能的光（只給亮邊；照亮地面的是技能光那一層）：same 格內同一種光算同一盞，連續打中只延長、不閃
  quietMs: 300, // 斷界、負片期間淡回原樣要多久
});
const lum = c => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
// 某一點被這些光照到的顏色，加進 out（和著色器 g211Lights 同一個衰減）
export function litAt(out, lights, x, y, z) {
  for (const l of lights) { const d2 = (x - l[0]) ** 2 + (y - l[1]) ** 2 + (z - l[2]) ** 2, a = Math.max(0, 1 - d2 / (l[3] * l[3])) ** 2; out[0] += l[4] * a; out[1] += l[5] * a; out[2] += l[6] * a; }
  return out;
}
// 這個角色這一刻的色相（亮度照 getShadowFactor）：out＝[紅偏幾成, 藍偏幾成]。sunW／skyW：照到的太陽、天空各多少；shade：0 曬得到～1 整個在陰影裡；leafy：這張圖的陰影是樹（1）還是房屋（0）；
// tod：時段色（正午是白的，所以正午曬太陽的角色和原本一樣）；lamp：照到的燈火 [r, g, b]；base：燈火以外的亮度。
export function actorTone(out, { sunW, skyW, shade, leafy, tod, lamp, base, mood = ACTOR }) { // mood：環境色吃幾成、最多偏多少（城鎮質感開著多一點，odin-gfx-look.mjs LOOK.actor）
  const A = ACTOR, L = lum(lamp) * 1.1, w = L / (L + base + 1e-6), k = mood.air * (1 - w);
  const part = i => (tod ? tod.sun[i] * sunW + tod.sky[i] * skyW : 1) * (1 + (A.cool[i] + (A.leaf[i] - A.cool[i]) * leafy - 1) * shade);
  const r = part(0), b = part(2), l = r * 0.2126 + part(1) * 0.7152 + b * 0.0722 || 1, side = (c, i) => Math.min(mood.most, Math.max(-mood.most, (c / l - 1) * k + (L > 0 ? (lamp[i] * 1.1 / L - 1) * A.lamp * w : 0)));
  out[0] = side(r, 0); out[1] = side(b, 2); return out;
}
// 亮度＋色相塞進原本那一格 float：亮度 1/256 一階放高位，紅、藍偏移各 7 位元放低位（2 以下的單精度小數有 23 位，存得下）。沒解的著色器讀到的還是亮度，差不到 1/128。解：g211Tone
const bits = v => (Math.min(63, Math.max(-64, Math.round(v * 256))) + 128) % 128;
export const packTone = (f, r, b) => (Math.min(511, Math.max(0, Math.round(f * 256))) + (bits(r) * 128 + bits(b)) / 16384) / 256;
// 技能發什麼顏色的光：照原廠特效檔名（DB/Effects/EffectTable.js）認屬性；認不出來的（煙、數字、一般打擊）不發光
const FLARES = [[/fire|flame|meteor|magma|explo|bomb|burn/, [1.5, 0.75, 0.25]], [/thunder|lightn|jupitel|^lord/, [0.95, 1, 1.45]], [/(^|_)ice|frost|freez|stormgust|cold/, [0.55, 1, 1.6]],
  [/holy|cross|magnus|sanct|gloria|angel/, [1.4, 1.2, 0.7]], [/poison|venom/, [0.7, 1.2, 0.5]]];
export const flareColor = name => FLARES.find(([re]) => re.test(String(name ?? '').toLowerCase().split('/').pop()))?.[1] ?? null;
// 這些特效的檔案比 holdMs 長（從開始到畫面暗下來幾毫秒）：光亮到特效自己暗為止。原廠特效表沒寫 .str 的長度，以前一律 0.8 秒就熄，流星還沒炸完人已經暗了。由 scripts/gen-odin-flare-times.mjs 從原廠檔案算出來，不要手改
export const FLARE_MS = { abyss_flame_cast_bottom: 850, acidified_zone_fire_cast_bottom: 967, activity_burn: 983, activity_burn_cast_bottom: 967, angel: 1633, angelus: 3883, ardor_flamearmor: 1883, blazing_flame_blast_cast: 1417, blazing_flame_blast_cast_bottom: 1400, colors_of_hyun_rok_fire: 833, cross: 1033, cross_slash: 1033, deadlypoison: 850, enc_ice: 817, 'fire dragon': 817, fire_rain: 900, firedance: 1067, firepillar: 1800, firepillarbomb: 950, 'firewall%d': 900, flametrap_bottom: 983, flametrap_cast: 1950, four_charm_ice: 1717, four_charm_ice_bottom: 1550, freeze: 983, freezed: 983, freezing: 817, gloria: 2083, grenade_fragment_fire: 967, help_angel: 1433, help_angel_bottom: 1300, holy_cross: 983, hunter_poison: 1400, icecrash: 917, imperial_cross: 833, lightning: 2083, lightning_land: 933, lightning_land_bottom: 967, lightning_land_cast_bottom: 967, lord: 3650, magnus: 2867, 'meteor%d': 1467, meteor_storm_buster: 2183, meteor_storm_buster_bottom: 2650, nc_magma_eruption: 1817, new_cross_rain_cast: 983, new_cross_rain_cast_bottom: 983, new_holy_shield_bottom: 933, new_holy_shield_cast: 1150, new_jackfrost_cast: 950, 'new_poisonsmoke_%d': 933, new_potent_venom: 1067, oleumsanctum: 1150, oleumsanctum_bottom: 1283, poison_mist: 1033, sanctuary: 1717, secondflame_bottom: 1017, stormgust: 3833, thirdexorflame: 1983, thirdexorflame_cast: 1617, thirdflamebomb: 1900, thirdflamebomb_bottom: 2217, thunderstorm: 950, venom_swamp_bottom: 967, venom_swamp_cast: 967, venom_swamp_cast_bottom: 967, venomdust: 983, venomsplasher: 1367 };
const flareName = name => String(name ?? '').toLowerCase().replaceAll('\\', '/').split('/').pop();

export function createActorLook({ Damage = null, now, also = null }) { // also：同一下也告訴 odin-gfx-touch.mjs（水花、沙塵；它自己限量，怪群時照收）
  const A = ACTOR, on = { ...A.on }, lit = [0, 0, 0], hue = [0, 0], air = { sunW: 0, skyW: 1, shade: 0, leafy: 0.7, tod: null, lamp: lit, base: 1, mood: undefined }; // mood：這張圖的（odin-gfx.mjs enter），沒給＝ACTOR
  let quiet = 1, calm = false, tick = 0, hits = [], burst = -Infinity, hooked = !Damage, flares = [];
  const when = at => now() + (Math.min(2000, Math.max(0, at - tick)) || 0); // Legacy 的 tick → 我們的時鐘
  // 受擊：傷害數字出現的那一刻（Damage.add 的 tick）
  function hit(damage, entity, at, type) {
    const F = A.flash; if (!calm || !on.flash || !(damage > 0) || entity?.objecttype !== 5 || type & (Damage.TYPE.HEAL | Damage.TYPE.SP | Damage.TYPE.MISS)) return; // 5＝Entity.TYPE_MOB
    const t = when(at); hits = hits.filter(h => t - h.t < F.burstMs);
    if (hits.length >= F.most || hits.some(h => h.e === entity) || (hits.length && Math.abs(t - burst) > 30)) return;
    if (!hits.length) burst = t; hits.push({ e: entity, t });
  }
  return {
    on, air, get quiet() { return quiet; }, get flares() { return on.rim ? flares.length : 0; }, // flares：lights() 排在最前面的幾盞是技能的光
    step(dt, asIs, plain) { // plain：平常打怪（不是怪群、不在斷界、平衡器沒在收）才亮受擊
      calm = plain; if (!calm && hits.length) hits = [];
      quiet = Math.min(1, Math.max(0, quiet + (asIs ? -dt : dt) * 1000 / A.quietMs));
      if (!hooked) { hooked = true; const add = Damage.add; Damage.add = function (...a) { hit(a[0], a[1], a[2], a[4]); also?.(a[0], a[1], a[2], a[4]); return add.apply(this, a); }; } // 第一格才包：台版數字（odin-tw-damage.mjs）比畫面增強晚裝，要包在它外面
    },
    tick(v) { tick = v; },
    // f：燈火以外的亮度；回要寫進那一格的數字。tinted＝false：照原樣（只有亮度）
    shade(f, lights, x, y, z, tinted) {
      lit[0] = lit[1] = lit[2] = 0; air.base = f;
      if (lights.length) f = Math.min(1.35, f + 1.1 * lum(litAt(lit, lights, x + 0.5, y, z + 0.5))); // R6：火把、夜燈照到的角色變亮（和地面同一組光）；R9 火把改暖橘後亮度（luma）變低，0.8→1.1 讓角色亮度回到 R8（夜裡角色要看得清楚）
      if (on.flash) for (const h of hits) { const k = (now() - h.t) / A.flash.ms; if (k >= 0 && k < 1 && h.e.position[0] === x && h.e.position[1] === z) f *= 1 + A.flash.gain * quiet * (1 - k * k); }
      if (!tinted) return f;
      actorTone(hue, air); return packTone(f, hue[0], hue[1]);
    },
    // 特效加進來（EffectManager.add）：會發光的技能記一盞
    effect(P) {
      const F = A.flare, I = P?.Inst, c = on.rim && I?.position && !I.persistent ? flareColor(P.effect?.file ?? P.effect?.textureName) : null; if (!c) return; const lasts = (FLARE_MS[flareName(P.effect.file)] ?? 0) - F.fallMs; // 特效暗的同時光也剛好熄
      const from = when(I.startTick), until = from + Math.min(F.mostMs, Math.max(F.holdMs, lasts, I.endTick - I.startTick || 0)), [x, z, h] = I.position;
      const old = flares.find(l => l.c === c && Math.hypot(l.x - x, l.z - z) < F.same); if (old) { old.until = Math.max(old.until, until); return; }
      if (flares.length < F.most) flares.push({ c, x, z, y: -h - F.height, from, until });
    },
    // 技能的光照到地面與房屋（城鎮質感）：同一份 flares，範圍大一點。tint：時段色（夜裡整個畫面壓暗，光先除掉它，同 pickLights）。雷光、冰光近乎白色，照在地上會比火光刺眼：亮度收到和火光一樣
    glows(radius, gain, tint) {
      const F = A.flare, t = now(); return flares.map(l => { const k = gain / Math.max(1, (l.c[0] * 0.3 + l.c[1] * 0.59 + l.c[2] * 0.11) / 0.6) * Math.max(0, Math.min(1, (t - l.from) / F.riseMs, 1 - (t - l.until) / F.fallMs)); return [l.x + 0.5, l.y, l.z + 0.5, radius, ...l.c.map((c, i) => c * k / tint[i])]; }).filter(l => l[4] > 0.004);
    },
    // 亮邊要看的光：技能＋火把、夜燈，最多 MAX_LIGHTS 盞
    lights(list) {
      const F = A.flare, t = now(); if (!on.rim || !flares.length) return on.rim ? list : [];
      flares = flares.filter(l => t < l.until + F.fallMs);
      return [...flares.map(l => { const k = Math.max(0, Math.min(1, (t - l.from) / F.riseMs, 1 - (t - l.until) / F.fallMs)); return [l.x + 0.5, l.y, l.z + 0.5, F.radius, l.c[0] * k, l.c[1] * k, l.c[2] * k]; }), ...list].slice(0, MAX_LIGHTS);
    },
    onMap() { flares = []; hits = []; },
  };
}
