#!/usr/bin/env node
// G8L-211 當機修正（12/24）：一個事件不准讓整個舞台退出（事件是舞台餵給原廠的，原廠丟錯＝玩家退回「地圖準備中」）。gen-odin-rbl-bundle.mjs CRASH_SWAPS。
// 事件真的從 odin-rbl-feed.mjs 走進原廠的封包處理（Engine/MapEngine/Entity.js、Skill.js、Item.js、Pet.js 整支檔真的跑），只有「誰在畫面裡」和技能編號是真的，其餘全是怎麼叫都行的替身。
//   改前：旁邊帶獵鷹的人放閃電衝擊、獵鷹突擊，帶狼的人放狼襲、狼咬，對象不在 → 原廠直接讀對象的位置丟錯 → 舞台退出，玩家看到「地圖準備中」。
//     大地尖刺（巫師常用，很多怪也會放）打中畫面上任何一個目標就丟錯；傭兵的怒爆槍、風車突進、深淵之中（詩人＋舞孃）有人放就丟錯；十個狀態沒帶秒數時丟錯。
//   改後：每一種事件 × 誰在誰不在 × 全部技能編號都不丟錯；只少了寵物飛撲那一段，傷害、技能、特效和沒帶寵物的人放的一模一樣；對象在的時候和原廠一模一樣。
// 12/25 另加一條收尾：陷阱那類 3D 模型還沒載好就被收掉，之後載好的緩衝區與貼圖沒有人刪，要等瀏覽器回收才還（不會一直漲，但手機晚還）；貼圖晚到的那一刻還會丟錯。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CRASH_SWAPS, crashFill, crashGuard } from './gen-odin-rbl-bundle.mjs';
import { ROUTES, createRblFeed } from '../ops/ro-stack/dashboard/odin-rbl-feed.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/vendor/rbl/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), ENTITY = 'Engine/MapEngine/Entity.js', EFFECT = 'DB/Effects/EffectTable.js', SKILL = 'DB/Skills/SkillEffect.js', RAW = read(ENTITY); globalThis.__absent = new Map(); let seq = 0;
// 怎麼叫都行的替身：讀什麼、叫什麼都回自己；log 有給就記下叫了什麼
const loose = (name = '', log = null) => { const me = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 1 : k === Symbol.iterator ? function* () {} : k === 'length' ? 0 : k === 'then' ? undefined : typeof k === 'symbol' ? me : loose(name && `${name}.${k}`, log)), apply: (_, _self, a) => { log?.push(`${name}(${a.map(v => (typeof v === 'function' ? '函式' : v?.GID ?? (typeof v === 'object' ? JSON.stringify(v) : String(v)))).join()})`); return loose(); }, construct: () => loose(), has: () => true, set: () => true }); return me; };
async function load(file, code, deps) {
  const id = ++seq; globalThis.__absent.set(id, new Proxy(deps, { get: (o, k) => (k in o ? o[k] : loose()) }));
  const text = code.replace(/^import (?:\* as )?(?:(\w+)|\{([^}]*)\}) from '[^']*';$/gm, (_, one, many) => (one ? `const ${one} = globalThis.__absent.get(${id}).${one};` : `const {${many.replaceAll(' as ', ': ')}} = globalThis.__absent.get(${id});`)).replace(/^import [^;]*;$/gm, '');
  assert.doesNotMatch(text, /^import /m, file); return import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${id}`).toString('base64')}`);
}
const SkillId = (await load('SkillConst', read('DB/Skills/SkillConst.js'), {})).default, SKILLS = [...new Set(Object.values(SkillId).filter(Number.isInteger))], LEAPS = ['HT_BLITZBEAT', 'SN_FALCONASSAULT', 'RA_WUGSTRIKE', 'RA_WUGBITE'].map(k => SkillId[k]);
const StatusConst = (await load('StatusConst', read('DB/Status/StatusConst.js'), {})).default, StatusState = (await load('StatusState', read('DB/Status/StatusState.js'), { StatusConst })).default, SongEffects = (await load('Songs', read('Renderer/Effects/Songs.js'), {})).default;
const ME = 10, HAWK = 11, WOLF = 12, MAN = 13, MOB = 14, GONE = 99;
// ---- 一個世界：原廠四支檔各跑一次，登記自己的封包
async function world(entityCode) {
  const log = [], here = new Map(), hooks = new Map(), ZC = new Proxy({}, { get: (o, k) => (typeof k === 'string' ? o[k] ??= Object.defineProperty(function () {}, Symbol.hasInstance, { value: () => false, writable: true }) : undefined) }), PACKET = { ZC, CZ: loose() };
  const body = (GID, objecttype, pets = {}) => { const own = { GID, objecttype, position: [GID, 5, 0], action: 0, falcon: null, wug: null, cart: null, weapon: 0, walk: { speed: 150 }, ...pets }; return new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : loose(`${pets.name ?? '人'}.${k}`, log)) }); }, pet = name => ({ position: [1, 1, 0], walk: { speed: 0 }, walkToNonWalkableGround: (...a) => log.push(`${name}飛撲(${a.slice(0, 4).join()})`) });
  here.set(ME, body(ME, 0)); here.set(HAWK, body(HAWK, 0, { falcon: pet('獵鷹') })); here.set(WOLF, body(WOLF, 0, { wug: pet('狼') })); here.set(MAN, body(MAN, 0)); here.set(MOB, body(MOB, 5));
  const deps = { SkillId, StatusConst, StatusState, PACKET, Network: { hookPacket: (key, fn) => { assert.ok(key); hooks.set(key, fn); }, sendPacket() {} }, EntityManager: new Proxy({ get: id => here.get(id), removeGID() {}, forEach() {} }, { get: (o, k) => (k in o ? o[k] : loose()) }), EffectManager: loose('特效', log), Damage: loose('數字', log), Renderer: { tick: 1000 },
    Session: new Proxy({ Entity: here.get(ME), pet: { friendly: 0 }, homunId: -1, mercId: -1, petId: -1 }, { get: (o, k) => (k in o ? o[k] : loose()) }), Entity: Object.assign(function () { return body(0, 0); }, { TYPE_PC: 0, TYPE_MOB: 5, TYPE_HOM: 8, TYPE_MERC: 9, VT: { OUTOFSIGHT: 0, DEAD: 1, EXIT: 2, TELEPORT: 3 } }), SkillActionTable: { DEFAULT: () => 'a' }, DB: new Proxy({ isDoram: () => false, isMonk: () => false }, { get: (o, k) => (k in o ? o[k] : loose()) }) };
  for (const [f, code] of [[ENTITY, entityCode], ...['Skill', 'Item', 'Pet'].map(n => [`Engine/MapEngine/${n}.js`, read(`Engine/MapEngine/${n}.js`)])]) (await load(f, code, deps)).default();
  const feed = createRblFeed({ hooks, PACKET, selfId: () => ME, hasEntity: id => here.has(id) }), hold = Date.now;
  return { log, feed(e) { log.length = 0; Date.now = () => 5; try { feed.feed({ at: 1, ...e }); } finally { Date.now = hold; } return log.slice(); } };
}
const fixed = () => world(crashFill(ENTITY, RAW)), raw = () => world(RAW), LOOK = [7, 1, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0];
// ---- 每一種事件（和 ROUTES 一一對上）：誰做的、對誰做的
const pairs = [HAWK, WOLF, MAN, MOB, ME, GONE].flatMap(s => [MAN, MOB, ME, GONE].map(t => [s, t])).filter(p => p.includes(GONE)), skill = f => pairs.flatMap(([s, t]) => SKILLS.flatMap(sk => f(s, t, sk))), gone = e => [GONE, MAN, MOB].map(id => ({ id, ...e })), /* 不在的、在的都試 */ upto = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const EVENTS = {
  skl: () => skill((s, t, sk) => [70, 0].map(dmg => ({ e: 'skl', s, t, sk, lv: 5, amo: 300, dmo: 200, dmg, div: 2, ty: 8 }))), use: () => skill((s, t, sk) => [{ e: 'use', s, t, sk, val: 5, ok: 1 }]), cast: () => skill((s, t, sk) => [{ e: 'cast', s, t, x: 0, y: 0, sk, ms: 500, el: 1 }, { e: 'cast', s, t: 0, x: 3, y: 3, sk, ms: 0, el: 1 }]), gnd: () => skill((s, t, sk) => (t === GONE ? [] : [{ e: 'gnd', s, sk, lv: 5, x: 1, y: 1 }])),
  act: () => pairs.flatMap(([s, t]) => upto(14, ty => ({ e: 'act', s, t, amo: 300, dmo: 200, dmg: ty >= 1 && ty <= 3 ? 0 : 50 /* 撿、坐、站沒有傷害（clif_takeitem、clif_sitting、clif_standing 整包歸零） */, div: 1, ty, dmg2: 0 }))), in: () => ['pc', 'mob', 'npc', 'pet', 'hom', 'mer', 'elem'].map(kd => ({ e: 'in', id: MAN, kd, cls: 7, x: 1, y: 1, dir: 4, st: 0, spd: 150, opt: 0, lv: 1, look: LOOK })), mv: () => gone({ e: 'mv', fx: 1, fy: 1, tx: 2, ty: 2, t0: 1, spd: 150 }), stop: () => gone({ e: 'stop', x: 1, y: 1 }), slide: () => gone({ e: 'slide', x: 1, y: 1 }), hp: () => gone({ e: 'hp', hp: 1, mhp: 2 }),
  unit: () => upto(200, k => ({ e: 'unit', id: 500 + k, src: GONE, x: 1, y: 1, kind: 100 + k, range: 1, level: 1 })), unitdel: () => gone({ e: 'unitdel' }), item: () => ['fall', 'sight'].map(src => ({ e: 'item', id: 700, nid: 501, idf: 1, x: 1, y: 1, sx: 1, sy: 1, n: 1, src })), itemdel: () => gone({ e: 'itemdel' }), petact: () => gone({ e: 'petact', v: 30 }), petstate: () => [3, 4].flatMap(ty => gone({ e: 'petstate', ty, v: 1 })), out: () => upto(5, why => ({ e: 'out', id: GONE, why })),
  opt: () => upto(32, k => gone({ e: 'opt', body: k % 7, health: k % 5, effect: 2 ** k })).flat(), fx: () => upto(1200, ef => gone({ e: 'fx', ef })).flat(), emo: () => gone({ e: 'emo', emo: 3 }), misc: () => upto(12, ty => gone({ e: 'misc', ty })).flat(), mvp: () => gone({ e: 'mvp' }), force: () => [['gust', 0], ['gust', 1500], ['carry', 2000]].flatMap(([act, ms]) => gone({ e: 'force', act, fall: ms === 1500, ms, x: 1, y: 1, ev: 'w1-0' })), hat: () => [0, 1].flatMap(on => gone({ e: 'hat', on, ids: [1, 2, 3] })), rec: () => [5, 7].map(kind => ({ e: 'rec', kind, amt: 5 })), cancel: () => gone({ e: 'cancel' }), sc: () => upto(1300, type => [0, 1].flatMap(on => [...gone({ e: 'sc', type, on }), ...gone({ e: 'sc', type, on, ms: 9, v1: 3, v2: 4, v3: 5 })])).flat(), look: () => gone({ e: 'look', look: LOOK }),
};
const crashes = w => { const bad = new Map(); for (const [kind, list] of Object.entries(EVENTS)) for (const e of list()) try { w.feed(e); } catch (x) { const k = `${kind} ${e.sk ?? e.type ?? ''}`.trim(); bad.set(k, `${x.name}: ${x.message}`); } return bad; };

const VAL = ['ROLLINGCUTTER', 'CAMOUFLAGE', 'SUMMON1', 'SUMMON2', 'SUMMON3', 'SUMMON4', 'SUMMON5', 'STEALTHFIELD', 'SHADOWFORM', 'CLAN_INFO'].map(k => StatusConst[k]);
void test('改前：獵鷹、狼那四招對象不在、十個狀態沒帶秒數，就丟錯（重現玩家退回「地圖準備中」）', async () => {
  assert.deepEqual(new Set(Object.keys(EVENTS)), new Set(Object.keys(ROUTES)), '新增了事件種類：這裡也要補一筆');
  const bad = crashes(await raw()); assert.deepEqual(new Set(bad.keys()), new Set([...LEAPS.map(sk => `skl ${sk}`), ...VAL.map(k => `sc ${k}`)])); for (const [k, why] of bad) assert.ok(why.startsWith(`TypeError: Cannot read properties of undefined (reading '${k.startsWith('skl') ? 'position' : k === `sc ${VAL[9]}` ? 1 : 0}')`), why);
});
void test('改後：每一種事件、誰在誰不在、每一個技能編號都不丟錯', { timeout: 120000 }, async () => { assert.ok(SKILLS.length > 900, `技能編號只有 ${SKILLS.length} 個`); assert.deepEqual([...crashes(await fixed())], []); });
void test('對象不在：只少飛撲那一段，傷害、技能、特效和沒帶寵物的人放的一樣；對象在：和原廠一模一樣，照樣飛撲', async () => {
  const now = await fixed(), was = await raw();
  for (const [who, sk] of [[HAWK, LEAPS[0]], [HAWK, LEAPS[1]], [WOLF, LEAPS[2]], [WOLF, LEAPS[3]]]) {
    const e = (s, t) => ({ e: 'skl', s, t, sk, lv: 5, amo: 300, dmo: 200, dmg: 70, div: 2, ty: 8 }), as = (L, id) => L.map(x => x.replaceAll(String(id), '我')); const alone = now.feed(e(who, GONE)); assert.ok(alone.length > 1, '技能的動作與特效還在'); assert.ok(!alone.some(x => x.includes('飛撲')));
    assert.deepEqual(as(alone, who), as(was.feed(e(MAN, GONE)), MAN), `技能 ${sk}`); const hit = now.feed(e(who, MOB)); assert.deepEqual(hit, was.feed(e(who, MOB))); assert.equal(hit.filter(x => x.includes(`飛撲(1,1,${MOB},5)`)).length, 1, '對象在就照樣撲過去'); assert.ok(hit.some(x => x.startsWith('數字.add')));
  }
});
// ---- 特效表裡「執行一段程式」的特效（EffectManager.js spamEffect case 'FUNC'）：只給它原廠保證會有的（Inst.position 一定算好；跟著人的才保證有 ownerEntity），Init.position、otherEntity 都可能沒有
async function effects(code) {
  const { default: DB } = await load(EFFECT, code, { SkillEffect: {}, SongEffects }), bad = new Set(); let ran = 0; const calls = new Map();
  const man = () => new Proxy({ position: [3, 4, 5], direction: 0, action: 0, _flashColor: [], animations: { add() {} } }, { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : loose()) });
  for (const [id, parts] of Object.entries(DB)) for (const [i, effect] of parts.entries()) if (effect.type === 'FUNC' && effect.func) for (const other of [undefined, man()]) for (const position of [null, [3, 4, 5]]) {
    const log = [], Init = { effectId: id, skillId: 1, ownerAID: 1, position, startTick: 0, duration: 100, persistent: false, repeatEnd: null, repeatDelay: 0, otherAID: 2, otherPosition: null, ownerEntity: effect.attachedEntity ? man() : undefined, otherEntity: other }; ran++;
    try { effect.func.call(new Proxy({ add: (_, q) => log.push([...(q?.Inst?.position ?? [])].slice(0, 2)) }, { get: (o, k) => (k in o ? o[k] : loose()) }), { effect, Init, Inst: { position: [3, 4, 5], otherPosition: [1, 1, 1], startTick: 0, endTick: 100, duplicateID: 0, duration: 100 } }); calls.set(`${id}#${i}/${position ? '有給' : '沒給'}/${other ? 1 : 0}`, JSON.stringify(log)); } catch (e) { bad.add(`${id}｜${e.message}`); }
  }
  return { ran, bad: [...bad], calls };
}
void test('大地尖刺：施放那一格長一次；打中目標只有傷害與命中特效，不再各長一片。其他技能打中目標時和原廠一字不差', async () => {
  const now = await fixed(), was = await raw(), hit = sk => ({ e: 'skl', s: MAN, t: MOB, sk, lv: 5, amo: 300, dmo: 200, dmg: 500, div: 5, ty: 8 }), own = L => L.filter(x => x.startsWith('特效.spamSkill(') || x.startsWith('特效.spamSkillRelease('));
  for (const sk of SKILLS) { const [a, b] = [was.feed(hit(sk)), now.feed(hit(sk))]; if (sk !== SkillId.WZ_HEAVENDRIVE) { assert.deepEqual(b, a, `技能 ${sk}`); continue; } assert.equal(own(a).length, 2); assert.deepEqual(b, a.filter(x => !own(a).includes(x))); assert.equal(b.filter(x => x.startsWith('數字.add')).length, 10, '五段傷害與累計'); assert.ok(b.some(x => x.startsWith('特效.spamSkillHit('))); }
  const cast = { e: 'gnd', s: MAN, sk: SkillId.WZ_HEAVENDRIVE, lv: 5, x: 3, y: 4 }; assert.deepEqual(now.feed(cast), was.feed(cast)); assert.equal(own(now.feed(cast)).length, 1);
});
void test('狀態：帶秒數的照原廠；沒帶的當作 0，其他事照做', async () => {
  const now = await fixed(), was = await raw();
  for (const type of VAL) { const sc = (on, more = {}) => ({ e: 'sc', id: MAN, type, on, ...more }), ms = { ms: 9, v1: 3, v2: 4, v3: 5 }; assert.deepEqual(now.feed(sc(1, ms)), was.feed(sc(1, ms)), `狀態 ${type} 帶秒數`); assert.deepEqual(now.feed(sc(0, ms)), was.feed(sc(0, ms))); if (type !== VAL[9]) assert.deepEqual(now.feed(sc(0)), was.feed(sc(0))); now.feed(sc(1)); }
});
void test('特效：改前四個會丟錯（大地尖刺、地面瞄準圈、風車突進、深淵之中）；改後全部跑得完，本來跑得完的一模一樣', { timeout: 120000 }, async () => {
  const [a, b] = [await effects(read(EFFECT)), await effects(crashFill(EFFECT, read(EFFECT)))]; assert.ok(a.ran > 100, `只跑了 ${a.ran} 個`); assert.deepEqual(new Set(a.bad.map(x => x.split('｜')[0])), new Set(['142', '513', 'ef_rush_windmill', '284_ground'])); assert.deepEqual(b.bad, []);
  for (const [k, v] of a.calls) assert.equal(b.calls.get(k), v, k); assert.equal(b.calls.get('142#0/沒給/0'), b.calls.get('142#0/有給/0'), '位置有給沒給，尖刺長在同一片'); assert.equal(JSON.parse(b.calls.get('142#0/有給/0')).length, 25);
  for (const [anchor, to] of CRASH_SWAPS[EFFECT]) assert.equal((await effects(crashFill(EFFECT, read(EFFECT)).replace(to, read(EFFECT).match(anchor)[0]))).bad.length, 1, `少了 ${to.trim()} 沒有紅`);
});
void test('技能表：改前傭兵的怒爆槍是空的一列（詠唱、施放都會丟錯）；改後沒有空的列，它和騎士的怒爆槍同一列', async () => {
  const rows = async code => (await load(SKILL, code, { SK: SkillId })).default, was = await rows(read(SKILL)), now = await rows(crashFill(SKILL, read(SKILL))), empty = T => Object.keys(T).filter(k => !T[k]); assert.deepEqual(empty(was), [String(SkillId.ML_BRANDISH)]); assert.deepEqual(empty(now), []); assert.equal(now[SkillId.ML_BRANDISH], now[SkillId.KN_BRANDISHSPEAR]); assert.deepEqual(Object.keys(now), Object.keys(was));
});
// ---- 3D 模型的地面技能（陷阱那類，Renderer/Effects/RsmEffect.js 整支檔真的跑）：模型檔、兩張貼圖幾時到由這裡決定。回：到齊了幾件之後收掉（gone；不給＝不收），最後還留著幾個緩衝區、幾張貼圖
async function model(code, gone = Infinity) {
  const wait = [], live = { buf: 0, tex: 0 }, later = f => wait.push(f), gl = { createBuffer: () => { live.buf++; return {}; }, deleteBuffer: b => { live.buf -= b ? 1 : 0; }, deleteTexture: t => { live.tex -= t ? 1 : 0; }, bindBuffer() {}, bufferData() {} };
  const Model = function () { return { nodes: [loose(), loose()], instances: [loose()], textures: ['a', 'b'], animLen: 0, frameRatePerSecond: 30, createInstance() {} }; }; assert.equal(code.split('compileNodeLocal(self._scratch, nodes[ni])').length, 2);
  const { default: Rsm } = await load(RSM, code.replace('compileNodeLocal(self._scratch, nodes[ni])', '({ [ni]: new Float32Array(18) })'), { Model, Client: { getFile: (_, done) => later(() => done({})), loadFile: (_, done) => later(() => done({})) }, WebGL: { texture: (_, data, done) => later(() => { live.tex++; done({ data }); }) } });
  const it = new Rsm({ Inst: { position: [1, 2, 3], startTick: 0 }, effect: { file: 'trap' } }); it.init(gl, 0); let n = 0; const errors = []; for (; wait.length; n++) { if (n === gone) it.free(gl); try { wait.shift()(); } catch (e) { errors.push(e.message); } } if (gone >= n && gone < Infinity) it.free(gl); return { n, ready: Boolean(it.ready), errors, ...live };
}
const RSM = 'Renderer/Effects/RsmEffect.js', leaky = async code => { const { n } = await model(code), bad = []; for (let k = 0; k <= n; k++) { const r = await model(code, k); if (r.buf || r.tex || r.ready || r.errors.length) bad.push(k); } return bad; };
void test('3D 模型的地面技能：還沒載好就收掉，之後到的不留東西、不丟錯；改前兩樣都有。沒收掉的照原廠', async () => {
  const raw = read(RSM), now = crashFill(RSM, raw), whole = await model(raw); assert.deepEqual(whole, { n: 5, ready: true, errors: [], buf: 1, tex: 2 }, '模型、兩個貼圖檔、兩張貼圖'); assert.deepEqual(await model(now), whole); assert.deepEqual(await model(raw, 0), { n: 5, ready: true, errors: [], buf: 1, tex: 2 }, '改前：收掉之後才載好，全部留著'); assert.deepEqual((await model(raw, 3)).errors, Array(2).fill("Cannot set properties of undefined (setting 'texture')"), '改前：模型建好、貼圖還在路上時收掉，貼圖到了就丟錯');
  assert.deepEqual(await leaky(raw), [0, 1, 2, 3, 4], '改前：只有全部載好才收得乾淨'); assert.deepEqual(await leaky(now), []); for (const [anchor, to] of CRASH_SWAPS[RSM]) assert.ok((await leaky(now.replace(to, raw.match(anchor)[0]))).length > 0, `少了 ${to.trim()} 沒有紅`);
});
void test('只換這幾行，對不上就停下來；少換任何一行都會紅', async () => {
  for (const f of Object.keys(CRASH_SWAPS)) { const raw = read(f); assert.notEqual(crashGuard.transform(raw, `E:/x/vendor/rbl/${f}`), raw); for (const [anchor] of CRASH_SWAPS[f]) assert.throws(() => crashFill(f, raw.replace(anchor, 'X')), /anchor moved/); } assert.equal(crashGuard.transform('x', 'E:/x/vendor/rbl/Engine/MapEngine/Skill.js'), null);
  for (const [i, [anchor, to]] of CRASH_SWAPS[ENTITY].entries()) { if (i === 2) continue; /* 大地尖刺那條不會讓這個測試台丟錯（特效是替身），上面那項守著 */ const half = await world(crashFill(ENTITY, RAW).replace(to, RAW.match(anchor)[0])); assert.equal(crashes(half).size, i < 2 ? 2 : 1, `少了 ${to.trim()} 沒有紅`); }
});
