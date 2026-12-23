// G8L-211 狩獵沉浸：洞穴鏡頭的變異（g211-hunt-cave-cam）。規則表在 scripts/lib/odin-hunt-cave-rules.mjs（test-g211-odin-hunt-cave.mjs 跑真程式）；
// 這裡用同一張表逐個殺導演與航線的變異體（不寫檔：變異體從 data: URL 載入，同 test-g211-odin-hunt-mutations.mjs 的做法）。純邏輯、假時鐘。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { CAVE_RULES } from './lib/odin-hunt-cave-rules.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const DIRECTOR = read('odin-hunt-director.mjs'), FLIGHT = read('odin-hunt-flight.mjs'), COMIC = read('odin-hunt-comic.mjs');
const IMPORT = "from './odin-hunt-flight.mjs';", COMIC_IMPORT = "from './odin-hunt-comic.mjs';";
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const load = async (d, f) => { const fl = await import(url(f)); return [await import(url(d.replace(IMPORT, `from ${JSON.stringify(url(f))};`).replace(COMIC_IMPORT, `from ${JSON.stringify(url(COMIC))};`))), fl]; };
function verdict(mod, fl) { for (const [name, rule] of CAVE_RULES) { try { rule(mod, fl); } catch (error) { return error instanceof assert.AssertionError ? name : `${name} (threw ${error?.name})`; } } return null; }

// [檔案, 名稱, 原文（檔內恰一次）, 變異]：每個新判斷一個（改條件或刪敘述）
const MUTANTS = [
  ['d', '洞穴門檻 0.1 → 0.3', '[v.length >> 1] >= 0.1', '[v.length >> 1] >= 0.3'],
  ['d', '洞穴門檻 0.1 → 0.02', '[v.length >> 1] >= 0.1', '[v.length >> 1] >= 0.02'],
  ['d', '牆高 3 → 2', 'if (height(xx, yy) - c >= 3) n++;', 'if (height(xx, yy) - c >= 2) n++;'],
  ['d', '牆高 ≥ 改 >', 'if (height(xx, yy) - c >= 3) n++;', 'if (height(xx, yy) - c > 3) n++;'],
  ['d', '不可走格也算', 'if (!walkable(x, y)) continue;', ''],
  ['d', '確定看不到主角還等半秒後再找路（camera-polish）', '        if (lost && tick - dt - lostSince < 400) nextTry = 0;', ''],
  ['d', '洞穴不改近身跟拍', 'const n1 = (h, f) => (cave() || !f ? follow(h, f) :', 'const n1 = (h, f) => (!f ? follow(h, f) :'],
  ['d', '野外也改近身跟拍', 'const n1 = (h, f) => (cave() || !f ? follow(h, f) :', 'const n1 = (h, f) => (true ? follow(h, f) :'],
  ['d', '近身跟拍不要求主角入框', "aim: [a[0] + b[0] * 1.5, a[1] + b[1] * 1.5, a[2] + 1.0] }; }, needs: () => [pos('hero')] });", "aim: [a[0] + b[0] * 1.5, a[1] + b[1] * 1.5, a[2] + 1.0] }; } });"],
  ['d', '被擋後不回近身', 'bad || lostSince !== null ? fallback(tick) : choose(tick, true)', 'choose(tick, true)'],
  ['d', '野外被擋也回近身', "t = cave() && h && take?.id !== 'N1' ? follow", "t = h && take?.id !== 'N1' ? follow"],
  ['d', '被擋的就是跟拍也再用跟拍', "t = cave() && h && take?.id !== 'N1' ? follow", 't = cave() && h ? follow'],
  ['d', '近身跟拍驗不過也硬用', 'if (!t || why(t, now, false, true, lostSince === null && afar() ? 2 : 0)) return choose(now, true);', 'if (!t) return choose(now, true);'],
  ['d', '回近身時仍看 sour', 'if (!t || why(t, now, false, true, lostSince === null && afar() ? 2 : 0)) return choose(now, true);', 'if (!t || why(t, now, false, false, 0)) return choose(now, true);'],
  ['d', 'fresh 也略過視線檢查', "if ((!fresh && now < (sour[t.rig] ?? 0)) || walled(v.eye, now)) return 'sour';", "if (fresh) return ''; if (now < (sour[t.rig] ?? 0)) return 'sour';"],
  ['d', '洞穴仍用野外航線', '(cave() ? planOverlook : planDeparture)', 'planDeparture'],
  ['d', '野外也用俯瞰', '(cave() ? planOverlook : planDeparture)', 'planOverlook'],
  ['d', '跳過不記次數', 'lastDepart = now; counts.departSkip++; return;', 'lastDepart = now; return;'],
  ['d', '霧不推', "lift: dep?.plan.variant === 'cave' ? Math.max(0, main.eye[2] - h[2]) : 0", 'lift: 0'],
  ['d', '野外離場也推霧', "lift: dep?.plan.variant === 'cave' ? Math.max(0, main.eye[2] - h[2]) : 0", 'lift: dep ? Math.max(0, main.eye[2] - h[2]) : 0'],
  ['d', '被擋的換機照等配額', '(room || stuck)', 'room'],
  ['d', '被擋 4 秒才不等配額', 'tick - badSince >= 400;', 'tick - badSince >= 4000;'],
  ['d', '跟拍不繞角度（只試正後方）', 'for (const k of [0, 1, -1, 2, -2]) {', 'for (const k of [0]) {'],
  ['d', '跟拍的角度搜尋仍看 sour', 'if (!why(t, lastTick, false, true)) return t; if (!why(t, lastTick, false, true, 0)) loose ??= t;', 'if (!why(t, lastTick)) return t; if (!why(t, lastTick, false, false, 0)) loose ??= t;'],
  ['f', '沒有可走格也排', 'if (!count) return null;', ''],
  ['f', '分位數多取一格', 'if ((s += h[v]) > at) return v;', 'if ((s += h[v]) >= at) return v;'],
  ['f', '可走格不計入 x 直方圖', 'walk[y * W + x] = 1; hx[x]++;', 'walk[y * W + x] = 1;'],
  ['f', '最近格平手取後者', 'Math.hypot(c[0] - mid[0], c[1] - mid[1]) < Math.hypot(core[0]', 'Math.hypot(c[0] - mid[0], c[1] - mid[1]) <= Math.hypot(core[0]'],
  ['f', '重心不除格數', 'mid[0] += (i % W) / count;', 'mid[0] += (i % W);'],
  ['f', '地圖佔比低也飛（不跳過）', 'if (best.q < 0.5) return null;', ''],
  ['f', '地圖佔比門檻 0.6 → 0.2', 'if (v >= 0.6) break;', 'if (v >= 0.2) break;'],
  ['f', '高度不依地圖大小（一律最低）', 'D = Math.max(low, span / (4 * k * aspect))', 'D = low'],
  ['f', '不壓過牆頂', 'const low = Math.max(30, (wall - oz + 10) / Math.sin(DIP * DEG))', 'const low = 30'],
  ['f', '牆頂只看可走格', 'for (let i = 0; i < map.length; i++) if (map[i]) wall', 'for (let i = 0; i < map.length; i++) if (world.walkable(i % W, Math.floor(i / W))) wall'],
  ['f', '地圖不含通道兩旁的岩壁', 'for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (x + dx', 'for (let dy = 0; dy <= 0; dy++) for (let dx = 0; dx <= 0; dx++) if (x + dx'],
  ['f', '中心不試可走格（只用主角）', 'for (const C of [core, [hero[0], hero[1]]])', 'for (const C of [[hero[0], hero[1]]])'],
  ['f', '俯角 65 → 35', 'DIP = 65, SWEEP', 'DIP = 35, SWEEP'],
  ['f', '每段起點一樣', '+ ((n * 77) % 120) - 60, th', '- 60, th'],
  ['f', '環繞太快（每 20° 0.4 秒）', 'dt: a ? 2.4 : undefined', 'dt: a ? 0.4 : undefined'],
];
void test('洞穴鏡頭的變異全部被規則表殺掉', { timeout: 1800000 }, async () => {
  const alive = [];
  for (const [file, name, from, to] of MUTANTS) {
    const src = file === 'd' ? DIRECTOR : FLIGHT;
    assert.equal(src.split(from).length, 2, `變異錨點不是恰一次：${name}`);
    const [mod, fl] = file === 'd' ? await load(src.replace(from, to), FLIGHT) : await load(DIRECTOR, src.replace(from, to));
    const killed = verdict(mod, fl); console.log(`${killed ? 'KILLED' : 'ALIVE '}  ${name}${killed ? `  ← ${killed}` : ''}`);
    if (!killed) alive.push(name);
  }
  assert.deepEqual(alive, [], `存活的變異：${alive.join('、')}`);
});
