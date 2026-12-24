#!/usr/bin/env node
// G8L-211 尖峰攤平：傷害數字的貼圖排隊建（odin-number-queue.mjs，gen-odin-rbl-bundle.mjs numberQueue 接進 Damage.js）。
// 原廠 Damage.js 的原文整支真的跑（只把 import 換成假的繪圖、檔案、聲音），改前、改後各一份，餵同一串傷害，每一格比：
//   收到封包那一格不建貼圖；一格建的張數有上限；打擊聲在同一格播；畫出來的每一個數字（哪張圖、多大、在哪、什麼顏色）都和改前一樣，沒建好的最多晚 3 格；
//   打在主角身上的先；換圖清掉的不建；全部過期後一張都不留。MISS 飄完之後不再送畫。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NUMBER_QUEUE_SWAPS, damageBoxFill, damageNumberFill, numberQueue, numberQueueFill } from './gen-odin-rbl-bundle.mjs';
import { tightSide } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const OLD = damageNumberFill(damageBoxFill(read('vendor/rbl/Renderer/Effects/Damage.js'))), NEW = numberQueueFill(OLD), QUEUE = read('odin-number-queue.mjs'), UPLOADS = read('odin-rbl-uploads.mjs');
globalThis.__numbers = new Map(); let seq = 0;
const load = code => import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${++seq}`).toString('base64')}`);
const run = async (code, deps) => {
  const id = ++seq; globalThis.__numbers.set(id, deps);
  const text = code.replace(/^import (?:(\w+)|\{([^}]*)\}) from '[^']*';$/gm, (_, one, many) => (one ? `const ${one} = globalThis.__numbers.get(${id}).${one};` : `const {${many.replaceAll(' as ', ': ')}} = globalThis.__numbers.get(${id});`));
  assert.doesNotMatch(text, /^import /m); return (await load(text)).default;
};
const canvas = (w = 0, h = 0, fill = 0) => { const c = { width: w, height: h, getContext: () => ({ drawImage() {}, clearRect() {}, getImageData: () => ({ data: new Uint8ClampedArray(c.width * c.height * 4).fill(fill) }) }) }; return c; };
globalThis.window ??= { devicePixelRatio: 3 }; globalThis.document = Object.fromEntries([['createElement', () => canvas()]]);
const MOB = 5, PC = 0;
class Mob { constructor(gid, type = MOB) { this.GID = gid; this.objecttype = type; this._job = 1002; this.position = [gid % 7, gid % 5, 0]; } } Object.assign(Mob, { TYPE_PC: PC, TYPE_MOB: MOB });

async function world({ queue = QUEUE, fill = null } = {}) {
  const W = { made: 0, live: new Map(), draws: [], ghosts: 0, sounds: [], bound: null };
  const gl = new Proxy({ createTexture() { const t = { id: ++W.made }; W.live.set(t, null); return t; }, deleteTexture(t) { if (t) assert.ok(W.live.delete(t), '同一張刪兩次'); }, bindTexture(_, t) { W.bound = t; }, texImage2D(...a) { W.live.set(W.bound, a.length === 9 ? `${a[3]}x${a[4]}:${Buffer.from(a[8]).toString('base64').slice(0, 4000)}` : '訊息圖'); } }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k === k.toUpperCase() ? k : () => {}) });
  const S = { position: [0, 0, 0], size: [0, 0], offset: [0, 0], image: {}, color: Object.assign([1, 1, 1, 1], { set(v) { for (let i = 0; i < 4; i++) this[i] = v[i]; } }), bind3DContext() {}, unbind() {}, runWithDepth(a, b, c, f) { f(); }, render() { if (!S.color[3]) return; if (S.color[3] < 0) { W.ghosts++; return; } W.draws.push([W.live.get(S.image.texture), ...S.position, ...S.size, ...S.offset, S.shadow, ...S.color].join()); } }; // 透明度 0：原廠 RenderCanvas3D 開頭就返回；負的：照樣送畫，看不見（ghosts）
  const deps = { WebGL: { toPowerOfTwo: n => { let p = 1; while (p < n) p *= 2; return p; } }, Configs: { get: () => undefined }, Renderer: { gl }, SpriteRenderer: S, MapPreferences: { miss: true }, DB: { getWeaponHitSound: w => `hit${w}.wav`, getJobHitSound: () => 'body.wav' }, Sound: { playPosition: (f, p) => { W.sounds.push(`${f}@${p}`); } }, EffectManager: { spam() {} }, MemoryManager: { remove() {} }, Entity: Mob, GraphicsSettings: { damageSkin: 0, damageMotion: 0 }, PACKETVER: { value: 20211103 }, G8lSession: { Entity: null },
    Sprite: class { getCanvasFromFrame(i) { return canvas(6 + i % 5, 9 + i % 4, 255); } }, Action: class { actions = [{ animations: [{ layers: [{ scale: [1, 1] }] }] }]; }, Client: { getFiles(_, done) { done(1, 1, 1, 1); } } };
  Object.assign(deps, await load(UPLOADS), { g8lTight: tightSide }); const up = deps; deps.g = null; for (const k of ['digitDots', 'numberTexture', 'releaseNumber']) assert.equal(typeof up[k], 'function');
  let q = null; if (fill !== null) { q = await load(queue); Object.assign(deps, q); }
  // 每個字的點陣要分得出來：讀點陣時依尺寸給值
  const Damage = await run(fill === null ? OLD : fill, deps); Damage.init(gl);
  return Object.assign(W, { gl, Damage, q, Session: deps.G8lSession, frame(tick) { W.draws = []; W.sounds = []; const was = W.made; Damage.render(gl, [], [], {}, tick); return W.made - was; } });
}
// 一段傷害：t＝第幾格收到，每筆 [傷害, 打在誰身上, 幾毫秒後出現, 武器, 種類]
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function story(name, T) {
  const R = random(5), at = new Map(), put = (f, ...a) => (at.get(f) ?? at.set(f, []).get(f)).push(a), hits = (f, n, lead, count) => { for (let i = 0; i < n; i++) { const v = 100 + Math.floor(R() * 9000); for (let k = 0; k < count; k++) { put(f, v, i + 1, lead + 200 * k, 1, undefined); put(f, v * (k + 1), i + 1, lead + 200 * k, 1, T.COMBO | (k + 1 === count ? T.COMBO_FINAL : 0)); } } };
  if (name === '一招三下打三十隻') { hits(10, 30, 300, 3); hits(120, 30, 300, 3); } else if (name.startsWith('馬上')) { for (let i = 0; i < (name === '馬上要出現的爆量' ? 90 : 40); i++) put(5, 200 + i, i + 1, 0, 1, undefined); put(5, 777, 99, 0, 1, undefined); }
  else for (let f = 0; f < 240; f++) for (let k = 0; k < 2; k++) if (R() < 0.4) put(f, R() < 0.15 ? 0 : Math.floor(R() * 99999), 1 + Math.floor(R() * 40), Math.floor(R() * 3) * 180, Math.floor(R() * 3), [undefined, undefined, T.CRIT, T.HEAL, T.SP, T.COMBO | T.COMBO_FINAL][Math.floor(R() * 6)]);
  return at;
}
async function rules(name, { queue, fill = NEW, dt = 16 } = {}) {
  const old = await world(), now = await world({ queue, fill }), { LEAD, DUE, WAIT } = now.q, people = Array.from({ length: 101 }, (_, i) => new Mob(i, i === 99 ? PC : MOB)), at = story(name, now.Damage.TYPE); people[99].position = [50, 60, 0]; now.Session.Entity = old.Session.Entity = people[99];
  const base = [old.made, now.made]; let most = 0, late = 0, drawn = 0, heroFirst = null; const waited = new Map();
  for (let f = 0; f < 520; f++) {
    const tick = 1e6 + f * dt, before = now.made; for (const [v, who, lead, weapon, type] of at.get(f) ?? []) for (const w of [old, now]) w.Damage.add(v, people[who], tick + lead, weapon, type);
    assert.equal(now.made, before, `第 ${f} 格收到封包時就建了貼圖`); old.frame(tick); const n = now.frame(tick); most = Math.max(most, n);
    assert.deepEqual(now.sounds, old.sounds, `第 ${f} 格的打擊聲`); drawn += old.draws.length;
    const left = [...old.draws]; let k = 0; for (const d of now.draws) { k = left.indexOf(d, k); assert.ok(k >= 0, `第 ${f} 格畫的數字和改前不一樣（或先後不同）：${d.slice(0, 80)}`); left.splice(k, 1); }
    if (left.length) late++; const kinds = new Set(left.map(d => d.split(',')[0])); // 認貼圖的內容：同一個數字每格都在飄
    for (const key of kinds) waited.set(key, (waited.get(key) ?? 0) + 1); for (const key of waited.keys()) if (!kinds.has(key)) waited.delete(key);
    assert.ok(Math.max(0, ...waited.values()) <= WAIT, `第 ${f} 格還有數字等超過 ${WAIT} 格`);
    if (name === '馬上要出現的一大批' && f === 5) heroFirst = now.draws.some(d => d.split(',')[1] === '50') && now.draws.length === DUE;
  }
  assert.equal(now.ghosts, 0, 'MISS 飄完之後不再送畫'); if (name === '亂打') assert.ok(old.ghosts > 0);
  assert.ok(drawn > 300, '劇情太單調'); assert.deepEqual([now.live.size, old.live.size], [12, 12], '全部過期後，貼圖只剩原本的十二張訊息圖'); assert.ok(now.made - base[1] <= old.made - base[0]);
  return { most, late, LEAD, DUE, heroFirst, waiting: now.q.waitingNumbers() };
}
void test('一招三下打三十隻：收到那一格不建；一格最多備幾張；到出現時都備好了，畫的和改前一筆不差', async () => {
  const r = await rules('一招三下打三十隻'); assert.ok(r.most <= r.LEAD, `一格建了 ${r.most} 張`); assert.equal(r.late, 0, '六十格的裝置：第一下出現前全部備好'); assert.equal(r.waiting, 0);
  const slow = await rules('一招三下打三十隻', { dt: 33 }); assert.ok(slow.most <= slow.DUE, `三十格的裝置：一格建了 ${slow.most} 張`);
});
void test('馬上要出現的一大批：一格最多補幾張、最多晚三格、打在主角身上的先', async () => { const r = await rules('馬上要出現的一大批'); assert.equal(r.most, r.DUE); assert.ok(r.late > 0 && r.late <= 3); assert.equal(r.heroFirst, true); const flood = await rules('馬上要出現的爆量'); assert.ok(flood.late === 3 && flood.most > flood.DUE, '等滿三格的一定建'); });
void test('亂打一通（MISS、爆擊、補血、回魔、累計）：畫的、播的都和改前一樣', async () => { await rules('亂打'); await rules('亂打', { dt: 40 }); });
void test('換圖清掉：還沒建的不再建；切走很久回來：過期的不建', async () => {
  const w = await world({ fill: NEW }), e = new Mob(3), base = w.made; for (let i = 0; i < 30; i++) w.Damage.add(500 + i, e, 1e6 + 400, 1); w.frame(1e6); assert.equal(w.made - base, w.q.LEAD); w.Damage.free(w.gl); assert.equal(w.q.waitingNumbers(), 0); w.frame(1e6 + 500); assert.equal(w.made - base, w.q.LEAD); assert.equal(w.live.size, 12);
  for (let i = 0; i < 30; i++) w.Damage.add(900 + i, e, 2e6, 1); const was = w.made; w.frame(2e6 + 60000); assert.equal(w.made, was, '早就過期的不建'); assert.equal(w.q.waitingNumbers(), 0); assert.equal(w.live.size, 12);
});
void test('替換的地方：六處各剛好一次，別的檔不動，錨點對不上就丟錯', () => {
  assert.equal(numberQueue.transform(OLD, 'E:/x/vendor/rbl/Renderer/Effects/Damage.js'), NEW); assert.equal(numberQueue.transform(OLD, 'E:/x/vendor/rbl/Renderer/Effects/StrEffect.js'), null);
  for (const [anchor] of NUMBER_QUEUE_SWAPS) assert.throws(() => numberQueueFill(OLD.replace(new RegExp(anchor.source), 'X')), /anchor moved/, String(anchor));
});
void test('變異：每一條改壞都抓得到', { timeout: 120000 }, async t => {
  const swap = (code, from, to) => { assert.equal(code.split(from).length, 2, `變異的錨點不是剛好一次：${from}`); return code.replace(from, () => to); }, q = (from, to) => ({ queue: swap(QUEUE, from, to) }), d = (from, to) => ({ fill: swap(NEW, from, to) });
  for (const { name, plot, o } of [
    { name: '收到就建', plot: '一招三下打三十隻', o: q('queue.push({ damage, make, late: 0 }); sorted = false; return null;', 'return make();') },
    { name: '不照出現的先後備', plot: '一招三下打三十隻', o: q('queue.sort((a, b) => a.damage.startTick - b.damage.startTick); sorted = true;', 'sorted = true;') },
    { name: '輪到的一次全建', plot: '馬上要出現的一大批', o: q('n < DUE || q.late >= WAIT', 'true') },
    { name: '等多久都不建', plot: '馬上要出現的爆量', o: q('q.late >= WAIT', 'q.late >= 99') },
    { name: '多等幾格', plot: '馬上要出現的爆量', o: q('q.late >= WAIT', 'q.late > WAIT + 2') },
    { name: '主角的不先', plot: '馬上要出現的一大批', o: q('(q.damage.entity === hero ? 0 : 1)', '1') },
    { name: '排隊的丟掉', plot: '馬上要出現的一大批', o: q('queue.unshift(...left);', '') },
    { name: '沒建好就畫', plot: '馬上要出現的一大批', o: d('if (!damage.texture) {\n\t\t\t\tcontinue;\n\t\t\t}\n', '') },
    { name: '備料忘了做', plot: '亂打', o: d('g8lReadyNumbers(tick, G8lSession.Entity);', '') },
    { name: 'MISS 飄完照樣送畫', plot: '亂打', o: d('Math.max(0, 1.0 - perc)', '1.0 - perc') },
    { name: '透明度算錯', plot: '亂打', o: d('Math.max(0, 1.0 - perc)', 'Math.max(0, 0.9 - perc)') },
  ]) await assert.rejects(async () => { const r = await rules(plot, o); assert.ok(r.most <= (plot.startsWith('一招') ? r.LEAD : r.DUE)); if (plot.startsWith('一招')) assert.equal(r.late, 0); if (plot.startsWith('馬上')) assert.equal(r.heroFirst, true); }, e => { assert.equal(e.name, 'AssertionError', `${name}：${e.stack}`); t.diagnostic(`${name} → ${e.message.split(/\n/)[0].slice(0, 110)}`); return true; }, `沒抓到：${name}`);
});
