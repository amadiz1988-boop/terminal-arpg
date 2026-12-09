// G8L-211 城鎮導覽：導演（odin-tour-director.mjs）的判斷逐個在記憶體內變異（不寫檔：變異體從 data: URL 載入，LESSONS C8），必須被規則表
// （scripts/lib/odin-tour-rules.mjs）殺掉。一個判斷／比較／守衛一個變異：改條件或刪敘述（LESSONS M36）。對照表在 REPORT「變異表」。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as cities from '../ops/ro-stack/dashboard/odin-tour-cities.mjs';
import { RULES } from './lib/odin-tour-rules.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const DIRECTOR = read('odin-tour-director.mjs'), FLIGHT = read('odin-hunt-flight.mjs'), IMPORT = "from './odin-hunt-flight.mjs';";
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
assert.equal(DIRECTOR.split(IMPORT).length, 2, 'the director imports the flight module once');
const load = source => import(url(source.replace(IMPORT, `from ${JSON.stringify(url(FLIGHT))};`)));
function verdict(mod) {
  for (const [name, rule] of RULES) { try { rule(mod, cities); } catch (error) { return `${name}${error instanceof assert.AssertionError ? '' : ` (threw ${error?.name})`}`; } }
  return null;
}
// [名稱, 原文（檔內恰一次）, 變異]
const MUTANTS = [
  ['速度曲線：S 改成等速', "if (curve === 'S') return x * x * (3 - 2 * x);", "if (curve === 'S') return x;"],
  ['速度曲線：H 會動', "if (curve === 'H') return 0;", ''],
  ['速度曲線：梯形前段公式錯', 'if (t < a) return (v * t * t) / (2 * a);', 'if (t < a) return (v * t * t) / a;'],
  ['速度曲線：梯形後段刪掉', 'if (t > len - a) return 1 - (v * (len - t) ** 2) / (2 * a);', ''],
  ['鏡位：眼距用 zoom 不除 2', 'dist = key.zoom / 2,', 'dist = key.zoom,'],
  ['鏡位：轉角方向反了', 'const d = [-Math.sin(yaw) * Math.cos(dip), Math.cos(yaw) * Math.cos(dip), -Math.sin(dip)];\n    return', 'const d = [Math.sin(yaw) * Math.cos(dip), Math.cos(yaw) * Math.cos(dip), -Math.sin(dip)];\n    return'],
  ['鏡位：忽略絕對高度 ez', 'key.ez ?? ground(key.eye[0], key.eye[1]) + (key.eh ?? 2)', 'ground(key.eye[0], key.eye[1]) + (key.eh ?? 2)'],
  ['環繞：轉角繞遠路', 'while (ps[i].yaw - ps[i - 1].yaw > 180) ps[i].yaw -= 360;', ''],
  ['樣條：關鍵點等時間（不按距離）', "if (i) acc += by ? step(i, by) / len(by) : 1 / (views.length - 1);", 'if (i) acc += 1 / (views.length - 1);'],
  ['變體：永遠有人版', "const variant = raw.when ? (near(ctx.people, raw.when.at, raw.when.r).length ? 'people' : 'empty') : null;", "const variant = raw.when ? 'people' : null;"],
  ['變體：不套用變體內容', 'const shot = variant && raw[variant] ? { ...raw, ...raw[variant] } : raw;', 'const shot = variant && raw[variant] ? { ...raw[variant], ...raw } : raw;'],
  ['回主角：遠也不改 1.2 秒', 'dist2(ctx.hero, ctx.prev.aim) > TOUR.farHome', 'false'],
  ['避讓：不算主角', 'const others = ctx.hero ? [...ctx.people, ctx.hero] : ctx.people;', 'const others = ctx.people;'],
  ['避讓：距離 1.5 → 3', 'dodge: 1.5,', 'dodge: 3,'],
  ['避讓：替代運鏡不換', 'else if (hit) { built = build(shot.dodge.moves); focusList = shot.dodge.focus ?? focusList; }', ''],
  ['避讓：向量平移連注視點一起移', '{ ...v, eye: [v.eye[0] + shot.dodge[0], v.eye[1] + shot.dodge[1], v.eye[2]] }', '{ ...v, eye: [v.eye[0] + shot.dodge[0], v.eye[1] + shot.dodge[1], v.eye[2]], aim: [v.aim[0] + shot.dodge[0], v.aim[1], v.aim[2]] }'],
  ['連續鏡：不接上一鏡', "k === 'prev' ? prev ?? place(", "k === 'prev' ? null ?? place("],
  ['對焦：全清楚也開景深', "if (p.kind === 'deep' || !p.A) return DEEP;", "if (!p.A) return DEEP;"],
  ['對焦：降級可以變移軸', "dist: [za, p.kind === 'rack' ? zb : za], tilt: false };", "dist: [za, p.kind === 'rack' ? zb : za], tilt: true };"],
  ['對焦：輸出移軸 mode 1', "return { mode: 2, a: null, b: null, rack:", "return { mode: p.kind === 'far' ? 1 : 2, a: null, b: null, rack:"],
  ['對焦：近焦被寫成遠焦', "dir: p.dir ?? (p.kind === 'near' ? 'near' : 'far')", "dir: p.dir ?? 'far'"],
  ['推焦：不推（停在 0）', "const s = p.kind === 'rack' ? clamp((t - (p.rackAt ?? p.at)) / ((p.ms ?? 800) / 1000), 0, 1) : 0;", 'const s = 0;'],
  ['推焦：不夾到 1（推過頭往回）', "clamp((t - (p.rackAt ?? p.at)) / ((p.ms ?? 800) / 1000), 0, 1)", "Math.sin((t - (p.rackAt ?? p.at)) / ((p.ms ?? 800) / 1000) * 2)"],
  ['焦距：超焦距被忽略', 'if (P && P.ahead !== undefined) return P.ahead;', ''],
  ['焦距：可以是 0 或負（焦點在背後）', 'return Math.max(1, ((P[0]', 'return (((P[0]'],
  ['導演：切點不標 cut', 'cut = cut || shot.cut;', ''],
  ['導演：播完不結束', "if (index + 1 >= tour.shots.length) { end('done'); return null; }", "if (index + 1 >= tour.shots.length) return { main: shot.end, cut: false };"],
  ['導演：沒有主角也開', 'if (!data?.shots?.length || !hero()) return false;', 'if (!data?.shots?.length) return false;'],
  ['跳過：不結束', "if (x >= 1) { end('done'); return null; }", ''],
  ['跳過：跳過中照開景深', 'optic.fov = last.fov; optic.dof = DEEP;\n        return', 'optic.fov = last.fov;\n        return'],
  ['聲音：每幀都播', 'if (shot.fired.has(k) || t < cue.at) return;', 'if (t < cue.at) return;'],
  ['聲音：可以連兩次相同', "if (file === picked[shot.id] && cue.pick.length > 1) file = cue.pick.find(([f]) => f !== file)[0];", ''],
  ['聲音：音量丟掉', "sound(file, cue.volume ?? 1);", 'sound(file, 1);'],
  ['減少動態：照飛', 'if (reduced) return segs.at(-1).path(1);', ''],
  ['回主角：會轉頭', 'yaw: p?.yaw ?? 0, zoom: 125', 'yaw: 0, zoom: 125'],
  ['中止：stop 不結束', "stop(why = 'stop') { if (on) end(why); },", "stop(why = 'stop') { },"],
];

void test('導覽導演的每個變異都被規則表殺掉（0 存活）', { timeout: 300000 }, async () => {
  assert.equal(verdict(await load(DIRECTOR)), null, '未變異的導演要全過');
  const alive = [];
  for (const [name, from, to] of MUTANTS) {
    assert.equal(DIRECTOR.split(from).length, 2, `錨點要恰一次：${name}`);
    const killer = verdict(await load(DIRECTOR.replace(from, to)));
    if (!killer) alive.push(name);
  }
  assert.deepEqual(alive, [], `存活：${alive.join('、')}`);
});
