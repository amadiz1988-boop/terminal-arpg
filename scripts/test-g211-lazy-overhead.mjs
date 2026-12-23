#!/usr/bin/env node
// G8L-211 每格白工第 16 條（g211-fps-actors；gen-odin-rbl-bundle.mjs lazyCanvasFill）：頭上的五張畫布（血條、名字、詠唱條、公會徽章、對話框）第一次用到才建。
// 原廠五個檔的原文真的跑（只把 import 換成假的）：一出生 0 張、移除與剔除不會建出來；真的要用時，建出來的畫布（類別名、樣式、大小）和畫上去的每一筆都和原廠一樣。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import AllMountTable from '../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/AllMountTable.js';
import MountTable from '../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/MountTable.js';
import { LAZY_CANVAS_FILES, actorLeanFill, lazyCanvas, lazyCanvasFill } from './gen-odin-rbl-bundle.mjs';

const DASH = resolve(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, 'vendor/rbl', f), 'utf8').replaceAll('\r\n', '\n');
globalThis.__lazy = new Map(); let seq = 0;
const load = async (code, deps) => {
  const id = ++seq; globalThis.__lazy.set(id, deps);
  const text = code.replace(/^import (?:(\w+)|\{([^}]*)\}) from '[^']*';$/gm, (_, one, many) => (one ? `const ${one} = globalThis.__lazy.get(${id}).${one};` : `const {${many}} = globalThis.__lazy.get(${id});`));
  assert.doesNotMatch(text, /^import /m); return (await import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${id}`).toString('base64')}`)).default;
};
// 假的畫布：記下建了幾張、每一張被設過什麼、畫過什麼
const made = []; let log = [];
function canvas() {
  const c = { style: {}, width: 300, height: 150, removed: 0, remove() { c.removed++; }, getContext() { return ctx; } }, ctx = new Proxy({ canvas: c, measureText: t => ({ width: String(t).length * 7 }), getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }, {
    get: (o, k) => (k in o ? o[k] : (...a) => { log.push([k, c.width, c.height, ...a.map(v => (typeof v === 'object' ? '物件' : v))]); }), set: (o, k, v) => { o[k] = v; log.push([`${String(k)}=`, v]); return true; } });
  made.push(c); return c;
}
globalThis.document = Object.fromEntries([['createElement', canvas]]); globalThis.window ??= { devicePixelRatio: 3, innerWidth: 390, innerHeight: 699 };
const Entity = Object.assign(class {}, { TYPE_PC: 0, TYPE_MOB: 5, TYPE_NPC: 6, TYPE_PET: 7, TYPE_ITEM: 2 });
const glMatrix = { vec4: { create: () => new Float32Array(4), transformMat4: (o, v, m) => { for (let r = 0; r < 4; r++) o[r] = m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]; return o; } }, mat4: {} };
const deps = { glMatrix, Events: { setTimeout: () => 1, clearTimeout() {} }, EntityOverlay: { append(c) { log.push(['掛上', c.className]); } }, DB: { getJobClass: () => 'First_Class' }, MapPreferences: { showname: true } };
const MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0.2, 0, 1];
// 每一種照它平常的用法走一次；回傳用到的那張畫布最後的樣子與畫過的每一筆
const USE = {
  Life: o => { o.hp = 40; o.hp_max = 100; o.update(); o.render(MATRIX); }, Cast: o => { o.set(1000, '#00FF00'); o.update(0.5); o.render(MATRIX); },
  Emblem: o => { o.emblem = { width: 24 }; o.update(); o.render(MATRIX); }, Dialog: o => { o.set('你好 hello', '#fff'); o.render(MATRIX); },
  Display: o => { o.load = o.TYPE.COMPLETE; o.name = '波利'; o.update(o.STYLE.DEFAULT); o.render(MATRIX); },
};
const born = async (code, name) => { const holder = { objecttype: 5, constructor: Entity, position: [0, 0, 0], xSize: 5, ySize: 5 }, Init = await load(code, deps); Init.call(holder); return { holder, part: holder[{ Life: 'life', Display: 'display', Cast: 'cast', Emblem: 'emblem', Dialog: 'dialog' }[name]] }; };
const kind = file => /Entity(\w+)\.js$/.exec(file)[1];

async function same(file, fresh) {
  const name = kind(file), seen = {};
  for (const [who, text] of [['原廠', read(file)], ['新的', fresh]]) {
    made.length = 0; log = []; const { part } = await born(text, name), shared = made.length - (who === '原廠' ? 1 : 0); // shared：檔案自己共用的那幾張
    assert.equal(made.length - shared, who === '原廠' ? 1 : 0, `${who} 出生建幾張`); part.remove(); part.clean(); assert.equal(made.length - shared, who === '原廠' ? 1 : 0, `${who} 移除不建`);
    log = []; USE[name](part); const own = part.canvas; assert.equal(made.length - shared, 1, `${who} 用到之後就是一張`); assert.equal(part.canvas, own); assert.equal(part.ctx, own.getContext());
    seen[who] = { name: own.className, style: { ...own.style }, size: [own.width, own.height], log }; part.remove(); assert.ok(own.removed >= 1, `${who} 移除時拿掉`);
  }
  assert.ok(seen['原廠'].log.length > 0, '有真的畫'); assert.deepEqual(seen['新的'], seen['原廠']);
}
for (const file of LAZY_CANVAS_FILES) void test(`${kind(file)}：出生不建、移除不建；第一次用到才建，建的和畫的都和原廠一樣；改壞三種都抓得到`, async () => {
  const good = lazyCanvasFill(file, read(file)); await same(file, good);
  for (const [from, to] of [['this._canvas?.remove();', 'this.canvas.remove();'], ["\t\t\tcanvas.style.position = 'absolute';\n", ''], ['if (!this._canvas)', 'if (this)']]) { assert.equal(good.split(from).length, 2, from); await assert.rejects(same(file, good.replace(from, to)), { name: 'AssertionError' }, `沒抓到：${from} → ${to}`); }
});
void test('剔除（EntityManager.setCulled）：沒建過的不碰，建過的照舊藏起來', async () => {
  const cut = code => { const a = code.indexOf('function setCulled('), b = code.indexOf('\n}\n', a) + 2; assert.ok(a > 0 && b > a); return load(`${code.slice(a, b)}\nexport default setCulled;`, {}); }, code = read('Renderer/EntityManager.js');
  const life = { get canvas() { throw new Error('一碰就會建出來'); }, _canvas: null }, shown = { _canvas: { style: {} } }, e = { culled: false, life, emblem: life, display: shown, dialog: life, cast: life, room: {} };
  (await cut(lazyCanvasFill('Renderer/EntityManager.js', code)))(e, true); assert.equal(e.culled, true); assert.equal(shown._canvas.style.display, 'none'); const was = await cut(code); assert.throws(() => was({ ...e, culled: false }, true), /一碰就會建出來/);
});
void test('換身體（EntityView.js UpdateBody）：不是坐騎圖的，兩張坐騎表都不掃；是的，換回哪個職業、穿哪個坐騎和原廠一樣；改壞四種都抓得到', async () => {
  const file = 'Renderer/Entity/EntityView.js', mounts = new Set([...Object.values(MountTable), ...Object.values(AllMountTable)]), jobs = [...mounts, ...Object.keys({ ...MountTable, ...AllMountTable }).map(Number), 1002, 1113, 3000, 45, 0, undefined, '13']; let scans = 0;
  const cut = code => { const a = code.indexOf('\tfor (baseJob in '), b = code.indexOf('\t// Clothes keep the old job', a); assert.ok(a > 0 && b > a); return load(`export default function (job, MountTable, AllMountTable, MOUNTED_SPRITE_JOBS) {\n\tlet baseJob;\n${code.slice(a, b)}\treturn job;\n}`, {}); };
  const seen = t => new Proxy(t, { ownKeys: o => { scans++; return Reflect.ownKeys(o); } }), run = (f, job) => { const who = { costume: 7 }; scans = 0; return [f.call(who, job, seen(MountTable), seen(AllMountTable), mounts), who.costume]; };
  const was = await cut(read(file)), good = actorLeanFill(file, read(file)), check = async code => { const now = await cut(code); for (const job of jobs) { const want = run(was, job); assert.deepEqual(run(now, job), want, String(job)); if (!mounts.has(job)) assert.equal(scans, 0, `${job} 不用掃`); } };
  await check(good); for (const t of ['MountTable', 'AllMountTable']) for (const bad of ['null', t]) { const from = `MOUNTED_SPRITE_JOBS.has(job) ? ${t} : null`; assert.equal(good.split(from).length, 2); await assert.rejects(check(good.replace(from, bad)), { name: 'AssertionError' }, `沒抓到：${t} → ${bad}`); }
});
void test('替換的地方：六個檔都換到，別的檔不動，錨點對不上就丟錯', () => {
  for (const f of [...LAZY_CANVAS_FILES, 'Renderer/EntityManager.js']) { const code = read(f); assert.notEqual(lazyCanvas.transform(code, `E:/x/vendor/rbl/${f}`), code); assert.throws(() => lazyCanvasFill(f, code.replaceAll('canvas', 'cloth')), /anchor moved/); }
  assert.equal(lazyCanvas.transform('x', 'E:/x/vendor/rbl/Renderer/Entity/EntityRoom.js'), null);
});
