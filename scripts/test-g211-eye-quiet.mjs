// G8L-211 眼睛每格的小計算（g211-fps-covered 第 2 項，odin-eye.js）：過場那幾格照舊每格做；走完以後沒變就不做，變了當格就更新。
// 四處：按鈕的呼吸光（paintButton）、問大小與音量（showLegacy）、遮罩（applyMask）與傷害窗（syncDamageWindow）、上層與抓字（drawOver、captureText）。
// 真的 odin-eye.js 跑在手動時鐘的夾具上；每條各有故意改壞，必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), EYE = read('ops/ro-stack/dashboard/odin-eye.js'), PAGE = read('ops/ro-stack/dashboard/app.js');
const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(read('tests/ops/odin-eye-fixture.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, { exports: fixtureModule.exports, module: fixtureModule });
for (const name of ['post', 'damage', 'text']) await import(`../ops/ro-stack/dashboard/odin-eye-${name}.js`);
const TEXT = globalThis.roOdinEyeText, DAMAGE = globalThis.roOdinEyeDamage;

// 一隻眼睛：count 記每件事做了幾次；look 是舞台、fs 切全螢幕、sound 是頁面的音量
function eye(source, { scene = true } = {}) {
  const p = fixtureModule.exports.fixture(), count = { color: 0, size: 0, volume: 0, mask: 0, grab: 0, clear: 0, drew: 0 }, html = p.element('html'), sound = [0.5, 0.4, false], who = { charId: 9, session: 'a', heroId: 20 };
  Object.getPrototypeOf(p.log).cloneNode ??= function () { const n = p.element(this.tagName); n.className = this.className; return n; }; // 戰鬥訊息窗補列要複製
  const step = p.step; p.step = ms => { step(ms); count.drew = p.calls.length; p.calls.length = 0; }; // 夾具留著每一筆畫圖呼叫：每格清掉，只記那格畫了幾筆
  Object.assign(globalThis, p.globals); p.document.documentElement = html;
  globalThis.roOdinEyeText = { create(o) { const made = TEXT.create(o); return { ...made, grab(t) { count.grab++; made.grab(t); } }; } };
  globalThis.roOdinEyeDamage = { create(o) { const made = DAMAGE.create(o); return { ...made, damageMask(r) { count.mask++; made.damageMask(r); } }; } };
  const set = p.button.style.setProperty; p.button.style.setProperty = function (k, v) { count.color++; set.call(this, k, v); };
  const canvas = p.element('canvas'), sized = [], stage = { canvas, active: () => true, ready: () => true, size(...a) { count.size++; sized.push(a); }, syncVolume() { count.volume++; }, music() {}, away() {} };
  vm.runInThisContext(source, { filename: 'odin-eye.js' });
  const made = globalThis.roOdinEye.mount({ ...p.options, ...(scene ? { legacyScene: () => stage } : {}), sceneSound: sound.map((_, i) => () => sound[i]), combatIdentity: () => ({ ...who }), clearDamage() { count.clear++; } });
  const did = run => { const was = { ...count }; run(); return Object.fromEntries(Object.keys(count).map(k => [k, count[k] - was[k]])); }, steps = n => () => { for (let i = 0; i < n; i++) p.step(); };
  const full = () => { made.open(true); for (let i = 0; i < 400 && p.button.disabled; i++) p.step(); p.step(500); p.button.click(); for (let i = 0; i < 400 && p.button.disabled; i++) p.step(); assert.equal(made.state().level, 'full'); p.step(); p.step(); };
  return { p, html, made, stage, sized, sound, who, count, did, steps, full, fs: on => html.classList.toggle('odin-fs', on), mask: () => p.log.style.maskImage, theme: () => p.button.style['--odin-eye-halo'] };
}

const CHECKS = {
  button(source) {
    const e = eye(source); e.full();
    const seen = e.did(e.steps(60)); assert.ok(seen.color >= 9 && seen.color <= 24, `看得到：0.96 秒換 6 階色，一階寫三個變數（${seen.color}）`); // 5 秒 32 階
    e.fs(true); e.p.step(); assert.equal(e.did(e.steps(120)).color, 0, '全螢幕蓋著標題列：不寫'); const old = e.theme();
    e.fs(false); assert.equal(e.did(e.steps(1)).color, 3, '離開全螢幕那一格就寫上現在的顏色'); assert.notEqual(e.theme(), old);
    e.fs(true); e.steps(5)(); e.made.close(); assert.equal(e.p.button.disabled, true, '蓋著時關眼：按鈕馬上鎖'); for (let i = 0; i < 80; i++) e.p.step(); assert.equal(e.p.button.disabled, false, '過場走完就解鎖');
  },
  locks(source) { // 全螢幕中過場才走完：鎖住的按鈕那一格要解開
    const e = eye(source); e.made.open(true); e.steps(3)(); e.fs(true); assert.equal(e.p.button.disabled, true); for (let i = 0; i < 400 && e.p.button.disabled; i++) e.p.step(); assert.equal(e.p.button.disabled, false);
  },
  scene(source) {
    const e = eye(source); e.full(); e.steps(40)();
    let seen = e.did(e.steps(25)); assert.equal(seen.size, 0, '框沒變：不問大小'); assert.ok(seen.volume <= 1, '音量沒變：半秒才保險一次');
    for (const [i, value] of [[0, 0.2], [1, 0.1], [2, true]]) { e.p.step(500); e.p.step(); e.sound[i] = value; assert.equal(e.did(e.steps(1)).volume, 1, `第 ${i} 個音量變了：當格就說`); assert.equal(e.did(e.steps(1)).volume, 0); }
    seen = e.did(e.steps(200)); assert.ok(seen.volume >= 6 && seen.volume <= 7, `3.2 秒：半秒一次的保險（${seen.volume}）`);
    e.p.log.offsetWidth = 500; e.p.resize(); seen = e.did(e.steps(2)); assert.equal(seen.size, 1, '框變了：當格說一次'); assert.equal(e.sized.at(-1)[0], 500);
    const size = e.stage.size; e.stage.size = (...a) => size.apply(e.stage, a); assert.equal(e.did(e.steps(2)).size, 1, '舞台換了收大小的人（手機量測頁）：再說一次');
    e.p.document.visibilityState = 'hidden'; e.p.step(); e.p.document.visibilityState = 'visible'; e.p.listeners.get('visibilitychange')(); seen = e.did(e.steps(1)); assert.deepEqual([seen.size, seen.volume], [1, 1], '切走再回來：大小與音量都重說（舞台靠它知道有人看）');
  },
  moving(source) { // 過場：每格都給大小、遮罩、上層、抓字
    const e = eye(source); e.made.open(true); const seen = e.did(e.steps(30)); assert.deepEqual([seen.mask, seen.grab], [30, 30]);
    e.steps(200)(); e.p.step(500); e.p.button.click(); assert.ok(e.did(e.steps(30)).size >= 28, '半開到全開：主角中心每格在動'); e.steps(200)(); e.made.close(); const back = e.did(e.steps(30)); assert.deepEqual([back.mask, back.grab], [30, 30], '關眼過場照舊每格');
  },
  mask(source) {
    const e = eye(source); e.full(); const gone = e.mask(); assert.equal(e.did(e.steps(50)).mask, 0, '走完：遮罩不再算');
    e.p.document.visibilityState = 'hidden'; e.p.step(); assert.equal(e.mask(), '', '切走：遮罩拿掉'); e.p.document.visibilityState = 'visible'; e.p.listeners.get('visibilitychange')(); e.p.step(); assert.equal(e.mask(), gone, '回來那一格就戴回去');
    e.p.log.offsetWidth = 520; e.p.resize(); assert.equal(e.did(e.steps(1)).mask, 1, '框變了：當格重算'); e.steps(3)();
    e.made.close(); e.p.step(); assert.notEqual(e.mask(), gone, '關眼第一格遮罩就開始收');
  },
  damage(source) {
    const e = eye(source); e.full(); const { stringify } = JSON; let words = 0; JSON.stringify = (...a) => { words++; return stringify(...a); };
    try { assert.equal(e.did(e.steps(50)).clear, 0); assert.equal(words, 0, '每格不組字串'); } finally { JSON.stringify = stringify; }
    for (const [key, value] of [['charId', 10], ['session', 'b'], ['heroId', 21]]) { e.who[key] = value; assert.equal(e.did(e.steps(1)).clear, 1, `${key} 換了：當格清掉舊數字`); assert.equal(e.did(e.steps(3)).clear, 0); }
  },
  upper(source) {
    const e = eye(source); e.made.open(true); for (let i = 0; i < 400 && e.p.button.disabled; i++) e.p.step(); e.steps(20)(); assert.equal(e.did(e.steps(40)).grab, 40, '半開：光束一直在跳，照舊每格抓字');
    e.p.step(500); e.p.button.click(); for (let i = 0; i < 400 && e.p.button.disabled; i++) e.p.step(); e.steps(3)(); assert.equal(e.did(e.steps(60)).grab, 0, '全開走完、上層是空的：不跑');
    e.p.kill(); assert.ok(e.did(e.steps(5)).grab <= 1, '擊殺不把它叫醒（夾具的擊殺會連尺寸觀察者一起叫，那一格重算）'); const over = e.p.win.children.find(c => /odin-eye-over/.test(c.className)); assert.equal(over.width, 0); e.made.close(); const back = e.did(e.steps(1)); assert.equal(back.grab, 1); assert.ok(over.width > 0 && e.count.drew > 0, '關眼第一格上層就畫回來');
  },
};
const MUTANTS = [
  ['button', '蓋著也寫顏色', "(th !== st.buttonTheme && !doc.documentElement?.classList?.contains('odin-fs'))", '(th !== st.buttonTheme)'], ['button', '走完就再也不換色', "if (!was || (th !== st.buttonTheme && !doc.documentElement?.classList?.contains('odin-fs'))) paintButton(th);", 'if (!was) paintButton(th);'],
  ['locks', '蓋著時連解鎖都不做', 'if (!was || (th', "if ((!was && !doc.documentElement?.classList?.contains('odin-fs')) || (th"],
  ['scene', '每格問大小', 'if (z.size !== stage.size || z.w', 'if (true || z.w'], ['scene', '每格說音量', 'if (soundChanged() || t', 'if (soundChanged() || true || t'], ['scene', '沒有保險', ' || t - st.heardAt >= SOUND_MS)', ')'], ['scene', '只看第一個音量', 'i < asks.length; i++) { const now', 'i < 1; i++) { const now'],
  ['scene', '框變了也不說', 'if (z.size !== stage.size || z.w !== m.w || z.h !== m.h || z.bleed !== bleed || z.dpr !== st.sceneDpr || z.x !== v.x || z.y !== v.y) {', 'if (z.size !== stage.size) {'], ['scene', '回來沒重說', '      st.sized.size = null; st.heardAt = -Infinity;', '     '], ['moving', '主角中心沒比', ' || z.x !== v.x || z.y !== v.y) {', ') {'],
  ['mask', '每格重算遮罩', 'if (!was) applyMask(t);', 'applyMask(t);'], ['mask', '切走回來沒戴回去', '      st.settled = st.still = false; hideFrom(null);\n      const m = measure();', '      const m = measure();'], ['mask', '過場也當成走完', '&& progress(t) >= motionEnd(), was', ', was'],
  ['damage', '換人沒清', '      if (active !== damageActive || !same) {', '      if (active !== damageActive) {'], ['damage', '換視窗沒清', ' && identity?.session === damageIdentity.session', ''], ['damage', '換主角沒清', ' && identity?.heroId === damageIdentity.heroId', ''],
  ['upper', '全開照跑', 'if (!was || !st.still) {', 'if (true) {'], ['upper', '半開也停', 'st.still = settled && !st.over?.width && !st.taken.length && !st.flyers.length && !st.dustLive && st.field.beams.every(dark);', 'st.still = settled;'],
];
const run = (name, source) => { const was = [globalThis.roOdinEyeText, globalThis.roOdinEyeDamage]; try { CHECKS[name](source); } finally { [globalThis.roOdinEyeText, globalThis.roOdinEyeDamage] = was; } };
for (const name of Object.keys(CHECKS)) test(`眼睛每格：${name}`, () => run(name, EYE));
for (const [name, what, from, to] of MUTANTS) test(`故意改壞必須紅：${what}`, () => { assert.equal(EYE.split(from).length, 2, `錨點要剛好一處：${from}`); assert.throws(() => run(name, EYE.replace(from, () => to)), { code: 'ERR_ASSERTION' }); });
test('頁面：舞台音量用到的每個值都在眼睛比對的清單裡', () => {
  const list = /sceneSound: \[(.*)\],/.exec(PAGE)[1], [, sound] = /volume: \(\) => \((audioPrefs\.soundEnabled.*?) : 0\), selfLook/.exec(PAGE), [, music] = /volume: \(\) => \((audioPrefs\.musicEnabled.*?) : 0\), lobby:/.exec(PAGE), [, owns] = /lobbyOwns: map => (\w+) \|\|/.exec(PAGE);
  const used = [...new Set([...`${sound} ${music}`.match(/audioPrefs\.\w+|serviceMusicActive|masterGain\(\)|odinStrike\?\.hush\(\)/g), owns])]; assert.equal(used.length, 9, used.join('、')); for (const name of used) assert.ok(list.includes(name), name);
});
