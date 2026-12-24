#!/usr/bin/env node
// G8L-211 角色受光（odin-actor-relief.mjs、odin-relief-bake.mjs、odin-gfx-glsl.mjs RELIEF_*；接線在 gen-odin-rbl-bundle.mjs ACTOR_RELIEF_SWAPS）。
// 1. 方向圖：圓的輪廓算出來是圓的、只看輪廓、位置對得上圖集。2. 管理：一種怪只算一次、有上限、離開地圖放掉、收掉與打開都是漸變、一格不多傳。
// 3. 真著色器（軟體畫）：光在哪側那側亮、背光不低於六成、頭暗得少；側光是 0 的時候和沒裝逐點相同。4. 技能的光亮到特效自己暗。變異：每一條規矩改壞，都要被抓到。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTOR, FLARE_MS, createActorLook } from '../ops/ro-stack/dashboard/odin-gfx-actor.mjs';
import { injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import * as BAKE from '../ops/ro-stack/dashboard/odin-relief-bake.mjs';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import spriteVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';
import { rig } from './lib/odin-gfx-test-rig.mjs';
import { ACTOR_RELIEF_SWAPS, actorReliefFill } from './gen-odin-rbl-bundle.mjs';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), text = f => readFileSync(new URL(f, DASH), 'utf8').replaceAll('\r\n', '\n');
let seq = 0; const load = code => import(`data:text/javascript;base64,${Buffer.from(`${code.replace(/^import \{ kind \} from .*$/m, "let kind = 'body'; export const setKind = v => { kind = v; };")}\n// ${++seq}`).toString('base64')}`);
const RELIEF = text('odin-actor-relief.mjs'), disc = (d, fill = 7, four = false) => { const o = new Uint8Array(d * d * (four ? 4 : 1)); for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) if (Math.hypot(x + 0.5 - d / 2, y + 0.5 - d / 2) < d / 2) o.fill(four ? 255 : fill, (y * d + x) * (four ? 4 : 1), (y * d + x + 1) * (four ? 4 : 1)); return o; };
const nx = (r, x, y) => r.data[(y * r.w + x) * 2] - 128, ny = (r, x, y) => r.data[(y * r.w + x) * 2 + 1] - 128;

function shapes({ bulge, bakeRelief }) {
  const r = bulge(disc(40), 0, 40, 40, false); assert.deepEqual([r.w, r.h], [20, 20]); const mid = 10, want = (a, b, msg) => assert.ok(a > b, `${msg}：${a}／${b}`);
  want(-nx(r, 1, mid), 60, '左緣朝左'); want(nx(r, 18, mid), 60, '右緣朝右'); want(ny(r, mid, 1), 60, '上緣朝上'); want(-ny(r, mid, 18), 60, '下緣朝下'); assert.ok(Math.abs(nx(r, mid, mid)) < 14 && Math.abs(ny(r, mid, mid)) < 14, '正中朝鏡頭');
  for (let x = 2; x < 18; x++) want(nx(r, x + 1, mid), nx(r, x, mid) - 3, '從左到右一路轉過去'); assert.equal(r.data[0], 0, '圖外面＝0'); assert.equal(r.data[(mid * 20 + mid) * 2] & 1, 1);
  assert.deepEqual(bulge(disc(40, 200), 0, 40, 40, false).data, r.data, '只看輪廓：換色、染髮共用一份'); assert.deepEqual(bulge(disc(40, 0, true), 0, 40, 40, true).data, r.data, '彩色的圖看透明度');
  // 進圖集的：每張圖的位置＝圖集除以二，單數起點也對；兩張靠在一起不會互相蓋掉
  const pixels = new Uint8Array(1600 * 3); for (let i = 0; i < 3; i++) pixels.set(disc(40), 1600 * i);
  const { strips, data } = bakeRelief({ pixels, frames: [[40, 40, false, 0, 2, 100, 60], [40, 40, false, 1600, 2, 141, 60], [40, 40, false, 3200, 3, 0, 0]] }); assert.deepEqual(strips.map(s => s.slice(0, 5)), [[2, 50, 30, 41, 20], [3, 0, 0, 20, 20]]);
  const [, , , w, , at] = strips[0]; for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) { const i = (y * 20 + x) * 2; if (r.data[i] & 1) { assert.equal(data[at + (y * w + x) * 2], r.data[i]); } }
  assert.ok(data[at + (10 * w + 21) * 2] < 90, '第二張從 141/2 開始，左緣朝左');
  const two = bakeRelief({ pixels, frames: [[40, 40, false, 0, -1, 0, 0], [40, 40, false, 1600, -1, 0, 0]] }); assert.deepEqual(two.sizes.map(s => s.slice(0, 2)), [[20, 20], [20, 20]]); assert.deepEqual(two.data.subarray(two.sizes[1][2], two.sizes[1][2] + 800), r.data);
}

// 假顯示卡：只記貼圖的大小、上傳了多少
function world(M, { hero = null } = {}) {
  let t = 1000; const W = { jobs: [], up: [], made: [], add: ms => { t += ms; } }, gl = new Proxy({ createTexture: () => ({}), getParameter: () => null, texStorage3D: (...a) => W.made.push(a.slice(3)), texSubImage3D: (...a) => W.up.push({ x: a[2], y: a[3], layer: a[4], w: a[5], h: a[6] }) }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k === k.toUpperCase() ? k : () => {}) });
  const R = M.createRelief({ gl, now: () => t, hero: () => hero, atlases: () => [2048, 1024], send: (type, d, done) => { assert.equal(type, 'G8L_RELIEF'); W.jobs.push(() => done(BAKE.bakeRelief(d))); } });
  const frame = (ms = 20, mine = true, others = true, answer = true) => { t += ms; if (answer) W.jobs.splice(0).forEach(f => f()); R.step(ms / 1000, mine, others); };
  return Object.assign(W, { R, gl, frame, settle: (...a) => { for (let i = 0; i < 60; i++) frame(20, ...a); } });
}
const monster = (n = 3, layer = 0, d = 40, type = 0) => ({ g8lLook: true, _atlasGeneration: 1, frames: Array.from({ length: n }, (_, i) => ({ type, width: d, height: d, data: disc(d, 7, type === 1), _atlas: { layer, rgba: type === 1, u0: ((i % 8) * (d + 1)) / (type ? 1024 : 2048), v0: (Math.floor(i / 8) * (d + 1)) / 2048 } })) });
const part = (d = 40, n = 2) => ({ frames: Array.from({ length: n }, () => ({ type: 0, width: d, height: d, data: disc(d) })) });
const layerOf = (M, spr, who, kind = 'body', more = {}) => { M.setKind(kind); const f = spr.frames[0]; return M.tag({ frame: f, x: 0, y: 0, width: f.width, height: f.height, boundsWidth: f.width, boundsHeight: f.height, angle: 0, color: [1, 1, 1, 1], ...more }, spr, who); };

function mobs(M) {
  const W = world(M), a = monster(), b = monster(3, 1), c = monster(2, 0, 40, 1), high = monster(1, 3), item = { ...monster(), g8lLook: undefined };
  assert.equal(M.reliefOf(a), 0); W.frame(); const jobs = W.R.diagnostics().sent; assert.equal(jobs, 0, '整類還關著（一開始）就不請人算'); for (const s of [a, a, b, c, high, item]) assert.equal(M.reliefOf(s), 0);
  W.settle(); assert.equal(W.R.diagnostics().sent, 3, '同一種怪只算一次；第 4 層、不是怪的不算'); assert.deepEqual(W.R.diagnostics().layers, [2, 1]); assert.equal(W.R.diagnostics().mb, 4.5, '縮半：一層 2 MB'); assert.deepEqual(W.made.at(-1).slice(0, 2).concat(W.made.map(m => m[0]).includes(1024)), [512, 512, true]);
  for (const s of [a, b, c]) assert.equal(M.reliefOf(s), 0.4); assert.equal(M.reliefOf(high), 0); assert.equal(M.reliefOf(item), 0); const up = W.up.length; W.settle(); for (const s of [a, b, c]) M.reliefOf(s); W.settle(); assert.equal(W.up.length, up, '站著不動：什麼都不傳');
  assert.deepEqual(W.up.map(u => [u.layer, u.x, u.y, u.w]), [[0, 0, 0, 61], [1, 0, 0, 61], [0, 0, 0, 41]]);
  const late = monster(1); M.reliefOf(late); W.frame(); W.frame(); const seen = []; for (let i = 0; i < 25; i++) { W.frame(); seen.push(M.reliefOf(late)); } assert.ok(seen.some(v => v > 0 && v < 0.4), '剛備好：淡入'); assert.ok(seen.every((v, i) => i === 0 || v >= seen[i - 1] && v - seen[i - 1] < 0.11)); assert.equal(seen.at(-1), 0.4);
  const snug = monster(8, 0, 121); snug.frames.forEach((f, i) => { f._atlas.u0 = i * 121 / 2048; }); const p0 = W.up.length; M.reliefOf(snug); W.settle(); assert.equal(W.up.length, p0 + 1, '緊貼、共用一行的兩張不拆開'); late._atlasGeneration = 2; assert.equal(M.reliefOf(late), 0, '圖集重排過：舊的位置不能用'); W.settle(); assert.equal(M.reliefOf(late), 0.4);
  // 整類收掉、打開：漸變，不閃
  const walk = (mine, others) => Array.from({ length: 30 }, () => { W.frame(20, mine, others); return [...W.R.k]; }), off = [[1, 1, 1], ...walk(true, false)]; assert.ok(off.every((v, i) => i === 0 || Math.abs(v[2] - off[i - 1][2]) < 0.06)); assert.deepEqual(off.at(-1), [1, 0, 0], '主角留著'); assert.deepEqual(walk(true, true).at(-1), [1, 1, 1]);
  W.R.onMap(); assert.equal(W.R.diagnostics().mb, 0, '離開地圖放掉'); assert.equal(M.reliefOf(a), 0); W.settle(); assert.equal(M.reliefOf(a), 0.4, '還在圖集裡的：再畫到就再算');
  M.reliefOf(b); W.frame(20, true, true, false); W.R.onMap(); W.settle(); assert.equal(W.R.diagnostics().mb, 0, '換圖時還在算的：回來也不傳');
  // 一大批：一格最多傳這麼多
  const big = Array.from({ length: 8 }, (_, i) => monster(60, 0, 120 + i)); big.forEach(s => M.reliefOf(s)); let last = W.up.length; for (let i = 0; i < 120; i++) { W.frame(); const n = W.up.slice(last).reduce((s, u) => s + u.w * u.h * 2, 0); last = W.up.length; assert.ok(n < M.RELIEF.batch / 2 + 62 * 62 * 2 * 3, `一格 ${n}`); } big.forEach(s => assert.equal(M.reliefOf(s), 0.4));
  W.R.contextRestored(); assert.equal(M.reliefOf(a), 0); W.settle(); assert.equal(M.reliefOf(a), 0.4, '顯示卡重來：重新備'); M.dropRelief(); assert.equal(M.reliefOf(a), 0);
}

function players(M) {
  const me = {}, you = {}, W = world(M, { hero: me }); W.settle(); const body = part(), head = part(20), px = new Uint8Array(40 * 40 * 4).fill(9), E = {}, F = {}, up = (e, who, layers) => M.lift(e, layers, -20, -20, 40, 40, px, true);
  const layers = who => [layerOf(M, body, who), layerOf(M, head, who, 'head', { y: -8 })]; assert.equal(up(E, me, layers(me)), null, '還沒算好：照原樣上傳'); assert.equal(M.liftAt(E), 0); assert.ok(M.lifted(E, true)); W.settle(); assert.equal(M.lifted(E, true), false, '算好了：這張要重疊一次');
  const out = up(E, me, layers(me)); assert.equal(out.tall, 61); assert.equal(E.g8lLift.top, 40 / 61); assert.deepEqual(out.data.subarray(0, 6400), px, '原圖一個位元組都不動'); assert.deepEqual(out.data.subarray(6400, 6560), px.subarray(6240, 6400), '中間隔一列：內插不混到下面'); assert.ok(M.lifted(E, true)); assert.equal(M.lifted(E, false), false, '不走批次的那次要換回原圖');
  assert.equal(M.liftAt(E), 1, '主角＝1；剛備好從 0 淡入'); W.add(200); assert.ok(Math.abs(M.liftAt(E) - 1.2) < 0.01); W.add(900); assert.equal(M.liftAt(E), 1.4); up(F, you, layers(you)); assert.equal(M.liftAt(F), 0.4, '別人＝0；本來就備好了＝直接用');
  const at = (x, y) => [...out.data.subarray((41 + y) * 160 + x * 4, (41 + y) * 160 + x * 4 + 4)]; assert.deepEqual(at(0, 0), [128, 128, 0, 0]); assert.equal(at(10, 6)[2], M.RELIEF.head, '頭蓋在身體上：少暗一點'); assert.equal(at(10, 15)[2], 0); assert.ok(at(1, 10)[0] < 60 && at(18, 10)[0] > 196);
  // 刀光不套、左右翻、轉向
  const stack = more => { const o = new Uint8Array(20 * 20 * 4), l = layerOf(M, body, me, more.kind ?? 'body', more); M.stackRelief(o, 0, 20, [l], -20, -20, 40, 40, q => q.spr.g8lPart.map.get(q.frame)); return (x, y) => o.subarray((y * 20 + x) * 4); }; assert.equal(stack({ kind: 'weapon_trail' })(10, 10)[2], 255);
  const half = part(); half.frames[0].data.forEach((v, i, d) => { if (i % 40 > 25) d[i] = 0; }); const H = layerOf(M, half, me); up({}, me, [H]); W.settle(); const lay = more => { const o = new Uint8Array(1600); M.stackRelief(o, 0, 20, [{ ...H, ...more }], -20, -20, 40, 40, q => q.spr.g8lPart.map.get(q.frame)); return o; }, plain = lay({}), flip = lay({ width: -40 }), turn = lay({ angle: 90 }), p = (o, x, y) => (y * 20 + x) * 4;
  for (const [x, y] of [[2, 10], [6, 5], [11, 12]]) { const a = p(plain, x, y), b = p(flip, 19 - x, y), c = p(turn, 19 - y, x); assert.ok(Math.abs(plain[a] - 128 + flip[b] - 128) < 3 && Math.abs(plain[a + 1] - flip[b + 1]) < 3, '左右翻：方向也翻'); assert.ok(Math.abs(turn[c] - 128 - (plain[a + 1] - 128)) < 3 && Math.abs(turn[c + 1] - 128 + (plain[a] - 128)) < 3, '順時針轉 90 度：朝左的變朝上'); }
  // 收掉、再打開
  const G = {}; W.settle(false, false); up(G, me, layers(me)); assert.equal(M.liftAt(G), 0); assert.ok(M.lifted(G, true)); W.settle(true, true); assert.equal(M.lifted(G, true), false, '打開後要重疊'); up(G, me, layers(me)); assert.equal(M.liftAt(G), 1.4);
  // 上限：滿了丟很久沒穿的，都在穿就先不做
  const wear = d => { const s = part(d, 8); M.setKind('body'); up({}, you, [layerOf(M, s, you)]); return s; }, crowd = Array.from({ length: 6 }, (_, i) => wear(700 + i)); W.settle(); assert.ok(W.R.diagnostics().partsMb <= 4, `${W.R.diagnostics().partsMb}`); assert.equal(crowd[5].g8lPart, undefined); W.add(20000); const fresh = wear(300); W.settle(); assert.ok(fresh.g8lPart.done); assert.ok(crowd[0].g8lPart.gone);
  W.add(20000); const mine = part(200, 8); up({}, me, [layerOf(M, mine, me)]); for (let i = 0; i < 6; i++) wear(690 + i); const again = part(700, 8); assert.ok(W.R.diagnostics().partsMb > 2.1, `先擠滿 ${W.R.diagnostics().partsMb}`); up({}, me, [layerOf(M, again, me)]); W.settle(); assert.ok(again.g8lPart?.done, '滿了：主角的還是有位子'); assert.ok(!mine.g8lPart.gone, '不丟主角自己的'); assert.ok(W.R.diagnostics().partsMb <= 4); const beast = layerOf(M, monster(), me); up({}, me, [beast]); W.settle(); assert.equal(up({}, me, [beast]), null, '變身成怪：照原樣'); M.dropRelief(); assert.equal(up({}, me, layers(me)), null); assert.ok(M.lifted({}, true));
}

function choice(M) {
  const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }, s = store(); assert.equal(M.reliefChoice('', s), false, '預設關'); assert.equal(M.reliefChoice('?actorlight=1', s), true); assert.equal(M.reliefChoice('', s), true, '這支手機記住'); assert.equal(M.reliefChoice('?actorlight=0', s), false); assert.equal(M.reliefChoice('', s), false);
  assert.equal(M.reliefChoice('?ab=actorlight', store()), true); assert.equal(M.reliefChoice('?ab=shadow', store()), false); assert.equal(M.reliefChoice('?actorlight=1', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), true);
  const at = deg => M.sideOf([Math.cos(deg * Math.PI / 180), -Math.sin(deg * Math.PI / 180), 0]); assert.deepEqual([at(90), at(61), at(34), at(5)], [0, 0, 1, 1], '正午沒有側光，清晨傍晚全開'); assert.ok(at(45) > 0.4 && at(45) < 0.8);
}

const muted = [
  ['夾著怪只算一次', "if (r !== undefined && r.made === spr._atlasGeneration && r.epoch === R.epoch) return r.lit;", 'if (r !== undefined && r.lit > 0) return r.lit;', mobs], ['不是怪的不算', 'spr?.g8lLook !== true', 'false', mobs], ['層數上限', '< A.layers[l[1] & 1]', '< 9', mobs], ['緊貼的不拆', '(a[2] + a[0].width + 1) >> 1 > b[2] >> 1', 'false', mobs], ['縮半', 'layers ? atlases()[s] >> 1 : 1', 'layers ? atlases()[s] : 1', mobs], ['換圖放掉', 'if (cap[s]) { cap[s] = 0; make(s, 0); }', ';', mobs],
  ['淡入', 'Math.ceil((now() - r.since) / A.fadeMs * 8) / 8', '1', mobs], ['開關漸變', 'Math.max(-go, Math.min(go, want[i] - k[i]))', 'want[i] - k[i]', mobs], ['一格一批', 'total < A.batch', 'true', mobs],
  ['隔一列', 'sheet.copyWithin(width * height * 4, width * (height - 1) * 4, width * height * 4);', '', players], ['頭少暗', "l.kind === 'head' ? RELIEF.head", "l.kind === 'head' ? 0", players], ['刀光不套', "l.kind === 'weapon_trail' ||", '', players], ['翻面', 'Math.sign(l.width) || 1', '1', players], ['旋轉', 'out[o] = 128 + nx * c + ny * s;', 'out[o] = 128 + nx * c - ny * s;', players],
  ['等檔到了重疊', 'l.wait !== null && l.wait.some(R.ready)', 'false', players], ['不走批次', ': l.top === 1)', ': true)', players], ['變身照原樣', 'if (spr.g8lLook) return null;', '', players], ['玩家上限', 'bytes + size > A.hero) return null', 'false) return null', players], ['主角優先', '!first && now()', 'now()', players], ['不丟自己的', 'if (first && r.first) continue;', '', players], ['主角記號', '(l.hero ? 1 : 0) + ', '', players],
  ['預設關', "return q === '1' || ab === 'actorlight';", "return q !== '0';", choice], ['正午', 'high: 60', 'high: 95', choice],
];
void test('方向圖：圓的東西算出來是圓的；只看輪廓；進圖集的位置對得上', () => shapes(BAKE));
void test('怪：同一種只算一次；有上限；剛備好、整類開關都是漸變；離開地圖放掉；一格不多傳', async () => mobs(await load(RELIEF)));
void test('玩家：原圖一個位元組都不動，方向圖接在下面；頭少暗、刀光不套、左右翻與旋轉方向也跟著；有上限', async () => players(await load(RELIEF)));
void test('開關：預設關，?actorlight=1 這支手機記住；太陽在頭頂沒有側光', async () => choice(await load(RELIEF)));
void test('變異：每一條規矩改壞都要被抓到', async () => {
  for (const check of [mobs, players, choice]) check(await load(RELIEF)); // 沒改壞的先過，下面的才算數
  for (const [name, from, to, check] of muted) { assert.equal(RELIEF.split(from).length, 2, `錨點 ${name}`); const M = await load(RELIEF.replace(from, () => to)); assert.throws(() => check(M), undefined, `沒抓到：${name}`); }
  const src = text('odin-relief-bake.mjs'); for (const [name, from, to] of [['右邊朝右', 'out[o] = Math.max(1, Math.round(128 + gx * z)) | 1', 'out[o] = Math.max(1, Math.round(128 - gx * z)) | 1'], ['單數起點', 'x & 1, y0 & 1', '0, 0'], ['不蓋鄰居', '(r.data[s] & 1 || !(strip[d] & 1))', 'true']]) { assert.equal(src.split(from).length, 2, name); const M = await load(src.replace(from, to)); if (name !== '單數起點') assert.throws(() => (shapes(M), touching(M)), undefined, name); }
});
function touching({ bakeRelief }) { const full = new Uint8Array(200).fill(5); for (let y = 0; y < 10; y++) full[90 + y * 10] = 0; const { strips, data } = bakeRelief({ pixels: full, frames: [[9, 10, false, 0, 0, 0, 0], [10, 10, false, 90, 0, 9, 0]] }), w = strips[0][3]; for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) assert.equal(data[(y * w + x) * 2] & 1, 1, '相鄰兩張：多鋪的那一圈不蓋別人'); }
void test('相鄰的圖不互相蓋', () => touching(BAKE));

void test('接進原廠檔：玩家那四處、怪那兩處都接得上；沒裝時送進顯示卡的那幾個數字和原廠一樣', () => {
  for (const f of Object.keys(ACTOR_RELIEF_SWAPS)) assert.throws(() => actorReliefFill(f, ''), undefined, '原廠檔換版、接不上要大聲說');
  const stage = text('odin-rbl-bundle/odin-rbl-stage.js'), worker = text('odin-rbl-bundle/ThreadEventHandler.js'); assert.match(stage, /g8lOf:/); assert.match(stage, /G8L_RELIEF/); assert.match(worker, /G8L_RELIEF/);
  assert.deepEqual(injectSpriteBatch(spriteVs, spriteFs, false), injectSpriteBatch(spriteVs, spriteFs)); assert.doesNotMatch(Object.values(injectSpriteBatch(spriteVs, spriteFs)).join(''), /uG211Lit|uG211Relief|uG211Sun/, '開關關著：著色器不換');
});

void test('分級：平常全開；怪群、斷界、平衡器 1 級以上、省電＝怪與其他玩家收掉、主角留著；畫面增強關＝都收；換圖放掉；正午太陽不給側光', () => {
  const balance = { level: 0, shows: [], pinned: false }, seen = [], maps = [], relief = { k: [1, 1, 1], step: (dt, mine, others) => seen.push([mine, others]), bind() {}, onMap: () => maps.push(1), diagnostics: () => null, contextRestored() {} }, r = rig({ io: { balance, relief } });
  r.Ground.init(r.gl, {}); assert.equal(maps.length > 0, true); r.gfx.forceWeather('clear'); const at = set => { Object.assign(balance, { level: 0, shows: [], pinned: false }, set); r.frame(); return seen.at(-1).map(Boolean); };
  assert.deepEqual(at({}), [true, true]); for (const set of [{ shows: ['crowd'] }, { shows: ['strike'] }, { level: 1 }, { level: 4 }]) assert.deepEqual(at(set), [true, false], JSON.stringify(set)); assert.deepEqual(at({ level: 3, pinned: true }), [true, true], '一鍵實測鎖住全開'); r.settings.enabled = false; for (let i = 0; i < 3; i++) at({}); assert.deepEqual(at({}), [false, false]); r.settings.enabled = true;
  const low2 = rig({ performanceMode: true, io: { balance: { level: 0, shows: [], pinned: false }, relief } }); low2.Ground.init(low2.gl, {}); low2.frame(); low2.frame(); assert.deepEqual(seen.at(-1).map(Boolean), [true, false], '省電：主角留著');
  assert.match(r.programs.sprite.fs, /uG211Relief4/); assert.doesNotMatch(rig().programs.sprite.fs, /uG211Relief/);
const sun = min => { r.gfx.forceTime(Date.parse('2026-12-25T10:00:00+08:00') + min * 60000); for (let i = 0; i < 5; i++) r.frame(1000); return [r.gfx.diagnostics().env.elev, r.u4f.filter(([n]) => n === 'uG211Sun').at(-1)[1][3]]; }, day = Array.from({ length: 24 }, (_, i) => sun(i * 5)); // 遊戲一天 2 小時
  assert.ok(day.some(([e]) => e > 60) && day.filter(([e]) => e > 60).every(([, v]) => v === 0), '正午'); assert.ok(day.filter(([e]) => e > 2 && e < 30).every(([, v]) => v > 0.4), '清晨傍晚');
});

void test('技能的光：.str 特效亮到自己暗為止（流星炸完才熄），短的照舊；連打不斷', () => {
  const lit = (file, more = {}) => { let t = 1000, end = 0; const a = createActorLook({ now: () => t }); a.effect({ effect: { file }, Inst: { position: [5, 5, 0], startTick: 0, endTick: -1, ...more } }); for (; t < 9000; t += 10) if (a.lights([]).length) end = t; return end - 1000; };
  assert.ok(Math.abs(lit('meteor%d') - FLARE_MS['meteor%d']) <= 20 && lit('meteor%d') > 1400, `流星 ${lit('meteor%d')}`); assert.ok(Math.abs(lit('data\\Effect\\StormGust') - FLARE_MS.stormgust) <= 20); assert.ok(Math.abs(lit('firehit1') - ACTOR.flare.holdMs - ACTOR.flare.fallMs) <= 20);
  for (const [k, v] of Object.entries(FLARE_MS)) assert.ok(v > ACTOR.flare.holdMs + ACTOR.flare.fallMs && v < 5000, k);
});

// 真 WebGL2（軟體畫）：一張 32×32 的圓，方向圖用真的算；讀回每一點的顏色
async function paint(cases) {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), on = injectSpriteBatch(spriteVs, spriteFs, true), off = injectSpriteBatch(spriteVs, spriteFs), bump = [...BAKE.bulge(disc(32), 0, 32, 32, false).data], mask = [...disc(32)];
  try {
    return await (await browser.newPage()).evaluate(({ on, off, cases, bump, mask }) => {
      const c = document.createElement('canvas'); c.width = c.height = 64; const gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: false }), T2 = gl.TEXTURE_2D, TA = gl.TEXTURE_2D_ARRAY, sh = (k, s) => { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const program = ({ vs, fs }) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; }, P = { on: program(on), off: program(off) };
      const tex = (unit, kind, make) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, gl.createTexture()); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); make(); for (const [n, v] of [['MIN_FILTER', gl.NEAREST], ['MAG_FILTER', gl.NEAREST], ['WRAP_S', gl.CLAMP_TO_EDGE], ['WRAP_T', gl.CLAMP_TO_EDGE]]) gl.texParameteri(kind, gl[`TEXTURE_${n}`], v); };
      const flat = (px, v) => { for (let i = 0; i < 1024; i++) if (mask[i]) { px.set([v, v, v, 255], i * 4); } return px; };
      const sheet = (v, soft) => { const px = flat(new Uint8Array(32 * 49 * 4), v); px.copyWithin(32 * 32 * 4, 31 * 32 * 4, 32 * 32 * 4); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px.set([bump[(y * 16 + x) * 2], bump[(y * 16 + x) * 2 + 1], soft, 255], ((33 + y) * 32 + x) * 4); return px; };
      tex(1, T2, () => gl.texImage2D(T2, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)); const pal = new Uint8Array(1024); pal.set([128, 128, 128, 255], 28); tex(4, T2, () => gl.texImage2D(T2, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pal));
      tex(2, TA, () => { gl.texStorage3D(TA, 1, gl.R8, 64, 64, 1); gl.texSubImage3D(TA, 0, 32, 0, 0, 32, 32, 1, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(mask)); }); tex(3, TA, () => { gl.texStorage3D(TA, 1, gl.RGBA8, 64, 64, 1); gl.texSubImage3D(TA, 0, 0, 32, 0, 32, 32, 1, gl.RGBA, gl.UNSIGNED_BYTE, flat(new Uint8Array(4096), 128)); });
      tex(30, TA, () => { gl.texStorage3D(TA, 1, gl.RG8, 32, 32, 1); gl.texSubImage3D(TA, 0, 16, 0, 0, 16, 16, 1, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(bump)); }); tex(31, TA, () => { gl.texStorage3D(TA, 1, gl.RG8, 32, 32, 1); gl.texSubImage3D(TA, 0, 0, 16, 0, 16, 16, 1, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(bump)); });
      const corner = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, corner); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0.5, 0, 0, 0.5, 0.5, 1, 0, -0.5, -0.5, 0, 1, 0.5, -0.5, 1, 1]), gl.STATIC_DRAW); const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      return cases.map(q => {
        const p = P[q.off ? 'off' : 'on'], U = n => gl.getUniformLocation(p, n), A = (n, ...v) => { const at = gl.getAttribLocation(p, n); if (at >= 0) { gl.disableVertexAttribArray(at); gl[`vertexAttrib${v.length}f`](at, ...v); } }; gl.useProgram(p); gl.viewport(0, 0, 64, 64); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST);
        for (const [n, o] of [['aPosition', 0], ['aTextureCoord', 8]]) { const at = gl.getAttribLocation(p, n); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 16, o); }
        tex(0, T2, () => gl.texImage2D(T2, 0, gl.RGBA, 32, q.plain ? 32 : 49, 0, gl.RGBA, gl.UNSIGNED_BYTE, sheet(q.gray ?? 128, q.soft ?? 0).subarray(0, 128 * (q.plain ? 32 : 49)))); const src = q.src ?? 0;
        A('aPositionZIndex', -0.5, -0.5, 0, 100); A('aOffsetSize', 0, -0.5, 2, 2); A('aColor', 1, 1, 1, 1); A('aUV', ...(src === 1 ? [0.5, 0, 1, 0.5] : src === 2 ? [0, 0.5, 0.5, 1] : [0, 0, 1, q.plain ? 1 : 32 / 49])); A('aAngleDepthShadowCap', q.turn ?? 0, 0, 1, 0); A('aSource', src, q.y ?? 1.4, src === 1 ? 0 : -1);
        ['uDiffuse', 'uPalette', 'uIndexAtlas', 'uRGBAAtlas', 'uPaletteAtlas'].forEach((n, i) => gl.uniform1i(U(n), i)); gl.uniform1i(U('uG211Relief'), 30); gl.uniform1i(U('uG211Relief4'), 31); gl.uniform2f(U('uIndexAtlasSize'), 64, 64); for (const n of ['uModelViewMat', 'uViewModelMat', 'uProjectionMat']) gl.uniformMatrix4fv(U(n), false, I); gl.uniform1f(U('uCameraZoom'), 60); gl.uniform1i(U('uDisableDepthCorrection'), 1);
        gl.uniform4f(U('uG211Look'), 1, 0, 1, 0.36); gl.uniform4f(U('uG211Rim'), 0, 0, 0, 0); gl.uniform3f(U('uG211RimColor'), 1, 1, 1); gl.uniform4f(U('uG211RimLamp'), 0, 0, 1, 0); gl.uniform4f(U('uG211Sun'), ...(q.sun ?? [0, 0, 1, 0])); gl.uniform4f(U('uG211Lit'), ...(q.lit ?? [1, 1, 1]), q.flares ?? 0);
        const l = q.lamps ?? []; gl.uniform1i(U('uG211Ln'), l.length); if (l.length) { gl.uniform4fv(U('uG211Lp'), l.flatMap(x => x.slice(0, 4))); gl.uniform4fv(U('uG211Lc'), l.flatMap(x => [...x.slice(4), 0])); }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); const o = new Uint8Array(64 * 64 * 4); gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, o); const e = gl.getError(); if (e) throw new Error(`GL ${e}`); return [...o];
      });
    }, { on, off, cases, bump, mask });
  } finally { await browser.close(); }
}
void test('真著色器：光在哪側那側亮；背光最暗六成以上、頭更亮；備到幾成就套幾成；沒有側光時和沒裝逐點相同', { timeout: 120000 }, async () => {
  const R = [1, 0, 0.2, 1], lamp = x => [x, -1, 0.2, 6, 2, 1.8, 1.5], C = { off: { off: true, plain: true, y: 0 }, noon: { sun: [0, 0, 1, 0] }, wait: { sun: R, y: 1 }, other: { sun: R, y: 0.4, lit: [1, 0, 1] }, closed: { sun: R, lit: [0, 1, 1] }, right: { sun: R }, left: { sun: [-1, 0, 0.2, 1] }, top: { sun: [0, 1, 0.2, 1] }, head: { sun: R, soft: 90 }, blade: { sun: R, soft: 255 }, half: { sun: R, y: 1.2 },
    mob: { sun: R, src: 1, y: 0.4 }, four: { sun: R, src: 2, y: 0.4 }, mobOff: { off: true, src: 1, y: 0 }, mobNoon: { src: 1, y: 0.4 }, lamp: { lamps: [lamp(2)] }, flash: { lamps: [lamp(2)], flares: 1 }, both: { lamps: [lamp(2), lamp(-2)] }, turn: { sun: R, turn: 90 }, white: { sun: R, gray: 250 } };
  const names = Object.keys(C), out = Object.fromEntries((await paint(Object.values(C))).map((o, i) => [names[i], o])), at = (o, x, y) => o[(y * 64 + x) * 4 + 1], side = o => [at(o, 10, 32), at(o, 32, 32), at(o, 53, 32)], inside = o => { const v = []; for (let i = 0; i < 4096; i++) if (o[i * 4 + 3] === 255) v.push(o[i * 4 + 1]); return v; }, base = 128;
  for (const n of ['noon', 'wait', 'other', 'closed']) assert.deepEqual(out[n], out.off, `${n}：和沒裝逐點相同`); assert.deepEqual(out.mobNoon, out.mobOff); assert.equal(inside(out.off).length > 2500, true);
  const [l, , r] = side(out.right); assert.ok(r > base * 1.12 && l < base * 0.85, `右邊來的光 ${l}／${r}`); const [l2, , r2] = side(out.left); assert.ok(l2 > base * 1.12 && r2 < base * 0.85, '左右對稱'); assert.ok(at(out.top, 32, 53) > base * 1.12 && at(out.top, 32, 10) < base * 0.85, '上面來的光，上半亮');
  for (const n of names) assert.ok(Math.min(...inside(out[n])) >= base * 0.6, `${n} 背光最暗 ${Math.min(...inside(out[n])) / base}`); assert.ok(side(out.head)[0] > l + 4, '頭背光時亮一點'); assert.deepEqual(out.blade, out.off, '刀光不套'); const h = side(out.half); assert.ok(h[2] > base && h[2] < r && h[0] < base && h[0] > l, '備到一半＝一半');
  for (const n of ['mob', 'four']) { const s = side(out[n]); assert.ok(s[2] > base * 1.12 && s[0] < base * 0.9, `${n} ${s}`); } assert.ok(side(out.lamp)[2] > base && side(out.lamp)[0] < base); assert.ok(side(out.flash)[2] > side(out.lamp)[2] + 3 && side(out.flash)[0] < side(out.lamp)[0], '技能的光比路燈強'); const b = side(out.both); assert.ok(Math.abs(b[0] - b[2]) <= 2, '兩邊各一盞：抵掉');
  assert.ok(at(out.turn, 53, 32) > base * 1.12 && at(out.turn, 10, 32) < base * 0.85, '圖轉了，光還是從右邊來'); assert.ok(Math.max(...inside(out.white)) <= 255 && side(out.white)[0] < 240);
  const mean = o => inside(o).reduce((a, v) => a + v, 0) / inside(o).length / base; for (const n of ['right', 'left', 'top', 'lamp', 'flash']) assert.ok(Math.abs(mean(out[n]) - 1) < 0.06, `${n} 整體亮度 ${mean(out[n])}`);
});
