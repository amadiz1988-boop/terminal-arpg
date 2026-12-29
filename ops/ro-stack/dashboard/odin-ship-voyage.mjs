// G8L-211 甲板上什麼時候誰說話：機長、空服員的導覽、亂流提醒、到站、送客（g211-ship-events 航程設計.md 第七、八、九節）。全部照班次時刻算，不存狀態、不連線。
import { GAME_EPOCH } from './odin-gfx-sky.mjs';
import { TRAVEL, flight } from './odin-ship-motion.mjs';
import { bump } from './odin-ship-sway.mjs';
import { eventsAt } from './odin-weather-events.mjs';

export const KEY = Object.freeze({ einbroch: 'ein', yuno: 'yuno', lighthalzen: 'lhz', izlude: 'izl', alberta: 'alb' });
const TALK = Object.freeze({ air: KEY, ship: Object.freeze({ alberta: 'alb', izlude: 'izlp' }) }); // 空服員、船務員的台詞代號：依斯魯得的空港和港口是兩套
export const CREW = Object.freeze(['grape', 'strawberry', 'blueberry']); // 場景裡有全身圖的三位；一班一位，三位和四段航線除不盡，連坐幾圈同一段也會換人
const GROUND = new Set(['einbroch', 'yuno']), GAP = 40, LONG = 9, FRESH = 8; // 有大地圖的兩座城；兩段話至少隔幾秒；一句最長算幾秒；晚幾秒內還算準時
export const numberOf = f => Number(f.id.split('-')[1]);
export const crewOf = f => CREW[((numberOf(f) % CREW.length) + CREW.length) % CREW.length];
// 真的有颱風或大雷雨（以起飛那一刻為準，整班不變）：亂流機率高一點。畫面和台詞都問這一支
export const stormOn = f => eventsAt(f.departAt, 0).current.some(e => e.size === 'big' && /typhoon|thunder|rain/.test(e.kind));

// 這一班從停妥到下一站的每一句：{ at（起飛後第幾秒，停靠中是負的）, id（台詞代號）, who, urgent }。legs：這次上船後已經坐完幾段
export function cuesOf(f, { legs = 0, storm = stormOn(f) } = {}) {
  const n = numberOf(f), who = crewOf(f), old = flight(f.kind, n - 1, GAME_EPOCH), K = TALK[f.kind], a = K[f.from], b = K[f.to], sea = f.kind === 'ship', pick = (k, salt) => 1 + (((n + salt) % k) + k) % k, leg = part => `crew-${a}-${b}-${part}-${who}`, see = sea || (GROUND.has(f.from) && GROUND.has(f.to)), hit = bump(f, { storm });
  const tour = [see && [62, 'u'], see && [112, 'o'], [sea ? 160 : 162, 'n'], see && [sea ? 210 : 213, 'l']].filter(Boolean).filter(([at]) => at !== hit?.warn).map(([at, part]) => ({ at, id: leg(part), who }));
  if (hit) for (let i = 0, free = hit.calm + 2.5; i < tour.length; i++) if (tour[i].at > hit.warn) { tour[i].at = Math.max(tour[i].at, free + GAP); free = tour[i].at + LONG; } // 提醒換掉那一段導覽，後面的順延
  const dock = (f.openAt - f.departAt) / 1000;
  return [
    ...(legs > 0 ? [{ at: dock + 3, id: `deck-${f.kind}-cap-arr-${KEY[f.from]}`, who: 'cap' }, { at: dock + 58, id: `crew-${K[old.from]}-${a}-b-${crewOf(old)}`, who: crewOf(old) }] : []),
    { at: -360, id: `crew-talk-ask-${pick(3, 0)}-${who}`, who, visit: true }, { at: -240, id: `crew-talk-ask-${pick(3, 1)}-${who}`, who, visit: true },
    { at: -120, id: leg('w'), who, ground: sea || see },
    ...(legs === 0 ? [{ at: 12, id: `deck-${f.kind}-cap-hi-${sea ? pick(2, 0) * 2 - 1 : pick(2, 0)}`, who: 'cap' }] : []),
    ...(hit ? [{ at: hit.warn, id: `crew-${f.kind}-bump-${pick(3, 0)}-${who}`, who, urgent: true }, { at: hit.calm, id: `crew-${f.kind}-calm-${pick(3, 0)}-${who}`, who, urgent: true }] : []), ...tour,
  ].filter(c => c.at < TRAVEL[f.kind]).sort((p, q) => p.at - q.at);
}
// 現在該說的那一句（晚到就不補）；quiet：離下一句導覽不到 12 秒、或上一句可能還沒說完，互動先等等
export function cueNow(f, ms, o) {
  const s = (ms - f.departAt) / 1000, list = cuesOf(f, o);
  return { cue: list.find(c => s >= c.at && s < c.at + (c.urgent ? 3 : FRESH)) ?? null, quiet: list.some(c => s > c.at - 12 && s < c.at + LONG) };
}
