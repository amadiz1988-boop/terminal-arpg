// G8L-211 狩獵沉浸：仰角環繞（N8）。規則表在 scripts/lib/odin-hunt-upshot-rules.mjs；先跑真程式，再用同一張表逐個殺 n8 的變異體
// （不寫檔：變異體從 data: URL 載入，同 test-g211-odin-hunt-cave-mutations.mjs）。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import { UPSHOT_RULES } from './lib/odin-hunt-upshot-rules.mjs';
import { CAVE_RULES } from './lib/odin-hunt-cave-rules.mjs';

for (const [name, rule] of UPSHOT_RULES) void test(name, { timeout: 300000 }, () => rule(director));

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const DIRECTOR = read('odin-hunt-director.mjs'), FLIGHT = read('odin-hunt-flight.mjs'), COMIC = read('odin-hunt-comic.mjs');
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const load = d => import(url(d.replace("from './odin-hunt-flight.mjs';", `from ${JSON.stringify(url(FLIGHT))};`).replace("from './odin-hunt-comic.mjs';", `from ${JSON.stringify(url(COMIC))};`)));
const GOLDEN_RULE = CAVE_RULES.find(([name]) => name.startsWith('野外的鏡頭序列'));
function verdict(mod) { for (const [name, rule] of [...UPSHOT_RULES, GOLDEN_RULE]) { try { rule(mod); } catch (error) { return error instanceof assert.AssertionError ? name : `${name} (threw ${error?.name})`; } } return null; }

// [名稱, 原文（檔內恰一次）, 變異]：n8 與排鏡接線的每個判斷一個（改條件或刪敘述）
const MUTANTS = [
  ['一鍵關閉開關預設關', 'on: true, eye: 0.8,', 'on: false, eye: 0.8,'],
  ['怪跑遠了注視點還拉過去', 'm = q && flat(c, q) < 8 ? q : c,', 'm = q ?? f,'],
  ['upshot 關掉照排', "if (!upshot() || indoor() || !struck) return null;", "if (indoor() || !struck) return null;"],
  ['建築室內照排', "if (!upshot() || indoor() || !struck) return null;", "if (!upshot() || !struck) return null;"],
  ['沒交手也排', "if (!upshot() || indoor() || !struck) return null;", "if (!upshot() || indoor()) return null;"],
  ['可以連續兩次', "if (take?.id === 'N8') return no('again');", ''],
  ['看不到天也排', 'if (!miss && ![0, 0.5, 1].every(', 'if (false && ![0, 0.5, 1].every('],
  ['天空一條線都不用', 'open: 4 }', 'open: 0 }'],
  ['天空要 9 條全開', 'open: 4 }', 'open: 9 }'],
  ['天空射線只看 2 格', 'reach: 20,', 'reach: 2,'],
  ['天空射線不看地物頂', 'hit = ground(x, y) + tops(Math.round(x), Math.round(y)) >', 'hit = ground(x, y) >'],
  ['減少動態照轉', 'sweep = reduced() ? 0 : UPSHOT.sweep * side', 'sweep = UPSHOT.sweep * side'],
  ['不緩起緩停', 'from + sweep * s * s * (3 - 2 * s)', 'from + sweep * s'],
  ['起點不在背後一側', 'Math.atan2(-d[0], -d[1]) / DEG - sweep / 2', 'Math.atan2(-d[0], -d[1]) / DEG + 90'],
  ['仰角從 25 往上試（取最小角）', 'for (let pitch = UPSHOT.pitch[0]; pitch >= UPSHOT.pitch[1]; pitch -= 2.5) {', 'for (let pitch = UPSHOT.pitch[1]; pitch <= UPSHOT.pitch[0]; pitch += 2.5) {'],
  ['仰角下限放寬到 10', 'for (let pitch = UPSHOT.pitch[0]; pitch >= UPSHOT.pitch[1]; pitch -= 2.5) {', 'for (let pitch = UPSHOT.pitch[0]; pitch >= 10; pitch -= 2.5) {'],
  ['不驗可站、安全框與視線', "why(t, born + s * UPSHOT.ms, false, true) || (", '('],
  ['不驗穿地物', '(flat([x, y], p) > 1 && tops(Math.round(x), Math.round(y)) > z)', 'false'],
  ['不驗穿地', "[h, f].some(p => dug(v.eye, up(p, 0.8))) ? 'dug' : ''", "''"],
  ['穿地門檻 0.1 → −5', 'if (z < 0.1 || (flat([x, y], p) > 1 && tops(', 'if (z < -5 || (flat([x, y], p) > 1 && tops('],
  ['只驗開鏡那一刻', '[0, 0.25, 0.5, 0.75, 1].map(s =>', '[0].map(s =>'],
  ['怪不必入框', "needs: () => [pos('hero'), pos(id)] });", "needs: () => [pos('hero')] });"],
  ['眼睛 0.8 → 1.6 格', 'eye: 0.8, dist:', 'eye: 1.6, dist:'],
  ['距離 5 → 8 格', 'dist: Object.freeze([5, 6, 4])', 'dist: Object.freeze([8, 6, 4])'],
  ['只試 5 格', 'dist: Object.freeze([5, 6, 4])', 'dist: Object.freeze([5])'],
  ['鏡片 90 → 75', 'fov: 90,', 'fov: 75,'],
  ['一段轉 80 → 140°', 'sweep: 80, sky:', 'sweep: 140, sky:'],
  ['一段可以 4 秒就切', 'len: UPSHOT.ms, min: UPSHOT.ms, push: false, pitch', 'len: UPSHOT.ms, min: 4000, push: false, pitch'],
  ['一段 5 → 8 秒', 'reach: 20, open: 4 }), ms: 5000,', 'reach: 20, open: 4 }), ms: 8000,'],
  ['洞穴佔比 0.2 → 0.05', 'share: Object.freeze([0.2, 0.12])', 'share: Object.freeze([0.05, 0.12])'],
  ['野外佔比 0.12 → 0.3', 'share: Object.freeze([0.2, 0.12])', 'share: Object.freeze([0.2, 0.3])'],
  ['佔比不分洞穴野外', "t.key === 'B8' ? UPSHOT.share[cave() ? 0 : 1]", "t.key === 'B8' ? UPSHOT.share[1]"],
  ['不進候選', 'const low = n8(h, f); if (low) list.push(low);', 'const low = null;'],
];
void test('仰角環繞的變異全被規則表殺掉', { timeout: 1800000 }, async () => {
  assert.equal(verdict(await load(DIRECTOR)), null, '前提：未變異的導演通過整張規則表（含 golden；golden 過期時每個變異都會被「殺」，殺了也沒有意義）');
  const alive = [];
  for (const [name, from, to] of MUTANTS) {
    assert.equal(DIRECTOR.split(from).length, 2, `錨點不是恰一次：${name}`);
    const killer = verdict(await load(DIRECTOR.replace(from, to)));
    if (killer === null) alive.push(name);
  }
  assert.deepEqual(alive, [], `活下來的變異：${alive.join('、')}`);
});
