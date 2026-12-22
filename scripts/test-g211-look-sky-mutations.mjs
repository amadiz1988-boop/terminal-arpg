// G8L-211 全螢幕拖曳抬頭看天空：每條規則故意改壞一次，對應的檢查必須紅（lib/look-sky-checks.mjs）。改壞的那份只在記憶體（registerHooks，同一個檔加 ?mutant=n 載成另一份），不寫產品檔。
// 錨點不是恰好一處＝工具錯誤，直接紅。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { CHECKS } from './lib/look-sky-checks.mjs';

const LOOK = 'odin-look.mjs', DRONE = 'odin-drone.mjs', PART = { [LOOK]: 'look', [DRONE]: 'drone' }, DASH = '../ops/ro-stack/dashboard/';
const find = start => { const name = Object.keys(CHECKS).find(k => k.startsWith(start)); assert.ok(name, start); return name; };
const LEGACY = find('最低就是'), SKY = find('抬到頂'), AIM = find('看的方向'), EVEN = find('從俯視拖到頂'), GROUND = find('不穿地'), HOUSE = find('不鑽進房子'), THINGS = find('擋住的東西'), ARM = find('被擋馬上收'), AHEAD = find('走路、轉頭'), REST = find('站著不動'), WALK = find('走路時角色'), JOIN = find('接過來'), GIVE = find('接回導演'), TAKE = find('玩家從導演'), COVER = find('每格地物');

// [改壞什麼, 檔, 原文, 換成, 必須紅的檢查]
const MUTANTS = [
  // 構圖
  ['俯視時就不繞著腳底轉', LOOK, 'pivot = LOOK.tall * (1 - s ** 4)', 'pivot = LOOK.tall', LEGACY],
  ['俯視時鏡片就變廣', LOOK, '(1 / TELE - 1 / T1) * s ** LOOK.rush', '(1 / TELE - 1 / T1) * 0.9 * s ** LOOK.rush', LEGACY],
  ['俯視時就壓低', LOOK, 'const e = LOOK.dip + (TOP - LOOK.dip) * s ** k', 'const e = LOOK.dip + (TOP - LOOK.dip - 5) * s ** k', LEGACY],
  ['只抬得到平視', LOOK, 'return 180 + LOOK.dip - Math.atan(', 'return 180 + LOOK.dip - 0 * Math.atan(', SKY],
  ['鏡片不變廣', LOOK, 'wide: 0.9,', 'wide: 0.25,', SKY],
  ['橫式也用直式的鏡片', LOOK, 'Math.min(LOOK.wide, LOOK.side / Math.max(0.1, aspect))', 'LOOK.wide * 0.5', SKY],
  ['抬到頂時角色掉出下緣', LOOK, 'head: 0.52,', 'head: 0.95,', SKY],
  ['看的方向和手指差兩度', LOOK, 'pitch: 180 + b.dip + tip,', 'pitch: 182 + b.dip + tip,', AIM],
  ['眼睛多高就看多低（手指拖不到天空）', LOOK, 'pitch: 180 + b.dip + tip,', 'pitch: 180 + e,', AIM],
  ['鏡片在最後一段才突然變廣', LOOK, 'rush: 7,', 'rush: 0.15,', EVEN],
  ['角色大小跟著縮放直接跳', LOOK, 'F = F1 * (F0 / F1) ** s', 'F = s > 0.5 ? F0 : F1', EVEN],
  // 地形
  ['不管地面', LOOK, 'need = Math.max(0, g + LOOK.eye - z), cliff', 'need = 0, cliff', GROUND],
  ['地面高起來時慢慢抬（會先穿過去）', LOOK, 'up = Math.max(need - 0.3, ease(up, over, dt, over > up ? LOOK.lift : LOOK.out));', 'up = ease(up, over, dt, over > up ? LOOK.lift : LOOK.out);', GROUND],
  ['只看腳下那一格的地', LOOK, 'if (h < cliff) over = Math.max(over, h + LOOK.eye - z);', '', GROUND],
  ['陡坡上拿還沒抬高的眼睛去比', LOOK, 'cliff = Math.max(z, g + LOOK.eye) + 1,', 'cliff = z + 1,', GROUND],
  ['旁邊的崖也踩上去', LOOK, 'if (h < cliff) over = Math.max(over, h + LOOK.eye - z);', 'over = Math.max(over, h + LOOK.eye - z);', GROUND],
  ['地圖外當成一百萬格高的地', LOOK, 'return h < 1e5 ? h : -1e6; }', 'return h; }', GROUND],
  ['抬高時一格就低頭', LOOK, 'tip = tip === null ? lean : ease(tip, lean, dt, LOOK.lift);', 'tip = lean;', GROUND],
  ['抬高了也不低頭（角色掉出下緣）', LOOK, 'lean = Math.max(0, e - b.drop - b.dip);', 'lean = 0;', GROUND],
  ['停下來貼著地', LOOK, 'eye: 0.8,', 'eye: 0.55,', GROUND],
  // 房子
  ['不管房子', LOOK, 'const now = stand(world, at, bx, by, b, side === 2);', 'const now = [far, 0, 0];', HOUSE],
  ['一律隔著房子看', LOOK, 'if (b.dist > LOOK.back && open(far)) return [far, 0, 0];', 'if (open(far)) return [far, 0, 0];', HOUSE],
  ['不看能不能走，屋簷下都算站得下', LOOK, 'return !world.walkable(x, y) || (c > LOOK.bush', 'return (c > LOOK.bush', THINGS],
  ['柱子也停在前面', LOOK, 'slim: 1.5, thin: 3,', 'slim: 0.2, thin: 0.4,', THINGS],
  ['厚牆也穿過去', LOOK, 'if (run > LOOK.thin || q >= far) return', 'if (q >= far) return', THINGS],
  ['草叢也擋', LOOK, 'bush: 2.6,', 'bush: 0.5,', THINGS],
  ['樹冠底下也不能站', LOOK, ' && z > g + world.gap(x, y) - 0.3)', ')', THINGS],
  ['崖不算擋', LOOK, 'if (g + LOOK.eye > z + 0.6 + r * 0.15) return 2;', '', THINGS],
  ['薄的崖當成薄的東西穿過去', LOOK, 'if (g + LOOK.eye > z + 0.6 + r * 0.15) return 2;', 'if (g + LOOK.eye > z + 0.6 + r * 0.15) return 1;', THINGS],
  ['半格半格停', LOOK, 'for (let i = 0; i < 5; i++) { const q', 'for (let i = 0; i < 0; i++) { const q', THINGS],
  ['站在垂葉裡就貼到臉上', LOOK, 'among = hitAt(0) === 1;', 'among = false;', THINGS],
  ['站不下也不抬高', LOOK, 'over: Object.freeze([5, 10, 15])', 'over: Object.freeze([])', THINGS],
  ['站不下又往下看也不退到後面', LOOK, 'if (b.dip > LOOK.level) for', 'if (false) for', THINGS],
  // 收放
  ['慢慢收', LOOK, 'in: 0.09, out: 0.35,', 'in: 0.35, out: 0.35,', ARM],
  ['馬上放', LOOK, 'in: 0.09, out: 0.35,', 'in: 0.09, out: 0.02,', ARM],
  ['不先看會不會撞、撞到也不擋', LOOK, 'if (now[2] === 1 && far + off < now[0] + 2.5) off = Math.min(off, now[0] - far); side', 'side', AHEAD],
  ['不先看，撞上才收', LOOK, 'ahead: 0.25,', 'ahead: 0,', AHEAD],
  ['牆前牆後來回跳', LOOK, 'Math.min(far, LOOK.room + (behind ? 1.5 : 0))', 'Math.min(far, LOOK.room + (behind ? -1.5 : 1.5))', REST],
  ['角色走遠了鏡頭才跟（照原廠俯視的慢法）', LOOK, 'lag: 0.35,', 'lag: 1,', WALK],
  // 接續
  ['接的時候直接跳過去', LOOK, 'start(from) { now = from; gap = null; t = 0; T = 1; }', 'start() { now = null; }', JOIN],
  ['左右差超過半圈就繞遠路', LOOK, 'gap = old.map((x, i) => (i < 2 ? wrap(x - b[i]) : x - b[i]))', 'gap = old.map((x, i) => x - b[i])', JOIN],
  ['兩個畫面直線相連（從角色身上穿過）', LOOK, 'eye: [at[0] + Math.sin(a) * R, at[1] - Math.cos(a) * R, at[2] + LOOK.tall + D * Math.sin(e * DEG)]', 'eye: to.eye.map((q, i) => q + ([50 + Math.sin(200 * DEG) * 5.6, 50 - Math.cos(200 * DEG) * 5.6, 1.5][i] - q) * turn)', JOIN],
  ['那邊硬切就跟著跳', LOOK, 'if (!gap || cut)', 'if (!gap)', JOIN],
  ['差多差少都一樣快', LOOK, 'T = least + (most - least) * Math.min(1,', 'T = least + 0 * Math.min(1,', JOIN],
  ['接回導演時先退再轉（鑽進土坑的邊）', LOOK, 'const turn = 1 - smooth(Math.min(1, u / 0.65)), reach = 1 - smooth(Math.max(0, (u - 0.35) / 0.65));', 'const reach = 1 - smooth(Math.min(1, u / 0.65)), turn = 1 - smooth(Math.max(0, (u - 0.35) / 0.65));', GIVE],
  ['快速一甩就衝過頭', LOOK, 'return i < 2 ? v : clamp(v, Math.min(x, old[i]), Math.max(x, old[i]));', 'return v;', TAKE],
  ['沒有緩起緩停', LOOK, 'const smooth = u => u * u * u * (u * (u * 6 - 15) + 10)', 'const smooth = u => (u > 0.5 ? 1 : 0)', JOIN],
  // 地物的頂與底
  ['鋪面也算地物', DRONE, 'if (!m || !(high > g + 1)) continue;', 'if (!m) continue;', COVER],
  ['底一律是地面', DRONE, 'gap[at] = Math.min(gap[at], clamp(Math.floor((lo - g) * 4), 0, 255));', 'gap[at] = 0;', COVER],
  ['頂從海平面算', DRONE, 'clamp(Math.ceil((hi - g) * 4), 1, 255)', 'clamp(Math.ceil(hi * 4), 1, 255)', COVER],
  ['疊兩片時只記最後一片', DRONE, 'cap[at] = Math.max(cap[at], clamp(', 'cap[at] = Math.max(0, clamp(', COVER],
];
registerHooks({ load(url, context, next) {
  const at = /[?&]mutant=(\d+)/.exec(url), out = next(url, context); if (!at) return out;
  const [name, , from, to] = MUTANTS[Number(at[1])], source = String(out.source);
  if (source.split(from).length !== 2) throw new Error(`MUTATION_TOOL_ERROR ${name}：錨點 ${source.split(from).length - 1} 處`);
  return { ...out, source: source.replace(from, () => to) };
} });
const real = { look: await import(`${DASH}${LOOK}`), drone: await import(`${DASH}${DRONE}`) };

test('每一種故意改壞都被抓到', { timeout: 600000 }, async () => {
  const alive = [];
  for (const [i, [name, file, , , check]] of MUTANTS.entries()) {
    const broken = await import(`${DASH}${file}?mutant=${i}`); let why = null;
    try { await CHECKS[check]({ ...real, [PART[file]]: broken }); } catch (error) { why = String(error.message).split('\n')[0]; }
    console.log(`${why === null ? '存活' : '抓到'}｜${name}｜${check.slice(0, 16)}｜${(why ?? '').slice(0, 110)}`); if (why === null) alive.push(name);
  }
  assert.deepEqual(alive, [], `${MUTANTS.length} 種`);
});
