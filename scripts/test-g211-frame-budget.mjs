/* oxlint-disable typescript/require-array-sort-compare, typescript/no-base-to-string, typescript/restrict-template-expressions -- 排的、印的都是字串 */
// G8L-211 每格工作量上限：以後的改動讓手機每一格多做工就紅，訊息說哪個情境、哪一項、多了多少。只數次數，不量時間。
// 怎麼跑、怎麼用、沒涵蓋什麼：docs/PERF_RULES.md「每格工作量上限」。數的方法：lib/frame-budget.mjs。印現在的值：node scripts/test-g211-frame-budget.mjs --print
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ITEMS, SCENES, countGl, limitsOf, loadModules, measure, over, sneaked } from './lib/frame-budget.mjs';

const FILE = 'scripts/frame-budget.json', file = JSON.parse(readFileSync(new URL('./frame-budget.json', import.meta.url), 'utf8'));
const run = async (scene, patch) => measure(await loadModules(patch), scene), first = new Map(); // first：每個情境第一次跑的結果，下面兩條共用

if (process.argv.includes('--print')) {
  for (const scene of Object.keys(SCENES)) { const { perFrame } = await run(scene); console.log(scene, JSON.stringify(Object.fromEntries(Object.entries(ITEMS).map(([k, name]) => [name, perFrame[k]])))); }
} else {
  const limits = limitsOf(file);
  test('上限檔：每個情境、每一項都有登記，沒有多的', () => {
    assert.deepEqual(Object.keys(limits), Object.keys(SCENES)); for (const [scene, x] of Object.entries(limits)) assert.deepEqual(Object.keys(x), Object.values(ITEMS), scene);
  });
  for (const scene of Object.keys(SCENES)) test(`${scene}：每格工作量沒有超過上限`, async () => {
    first.set(scene, await run(scene)); const { perFrame, ran } = first.get(scene);
    assert.deepEqual([...ran].sort(), [...SCENES[scene].runs].sort(), '這個情境該跑的東西真的都跑過（不然只是在數空畫面）');
    const bad = over(scene, perFrame, limits[scene]); assert.equal(bad.length, 0, `${bad.join('\n')}\n先想辦法不要每格多做；真的值得，在 ${FILE} 的 raises 加一筆並寫理由`);
  });
  test('同一份程式跑兩次，數字一模一樣', async () => { for (const [scene, was] of first) assert.deepEqual((await run(scene)).perFrame, was.perFrame, scene); });

  // 故意改壞正式模組的一處（記憶體裡改，檔案不動），一定要紅在那一項
  const COMP = 'g.drawArrays(g.TRIANGLES, 0, 6 + 3 * motes)', SEND = 'gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts, 0, at);';
  for (const [name, item, patch] of [
    ['多一次繪圖（玻璃合成畫兩次）', '繪圖次數', { file: 'odin-glass.mjs', from: COMP, to: `${COMP}; ${COMP}` }],
    ['每格多上傳（影子網格送兩次）', '上傳位元組', { file: 'odin-gfx.mjs', from: SEND, to: `${SEND} ${SEND}` }],
    ['多一次等待指令（畫影子前問有沒有錯）', '等待顯示晶片的指令', { file: 'odin-gfx.mjs', from: SEND, to: `gl.getError(); ${SEND}` }],
    ['每格新配緩衝（影子網格每次整塊換新）', '新配的緩衝', { file: 'odin-gfx.mjs', from: SEND, to: 'gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, at), gl.DYNAMIC_DRAW);' }],
    ['傷害數字的上限壞掉（一群怪同時跳）', '繪圖次數', { file: 'odin-mob-swarm.mjs', from: 'NUMBERS = 120', to: 'NUMBERS = 150' }],
  ]) test(`改壞會紅：${name}`, async () => {
    const scene = patch.file === 'odin-mob-swarm.mjs' ? '30 隻怪' : '站著不動', bad = over(scene, (await run(scene, patch)).perFrame, limits[scene]);
    assert.ok(bad.some(x => x.includes(`每格${item}：`) && /多了 \d/.test(x)), bad.join('；') || '沒有紅');
  });

  test('調高要寫理由：沒寫、太短、其實是調低、名字打錯都不收；直接改 base 也抓得到', () => {
    const at = { 情境: '站著不動', 項目: '繪圖次數' }, base = file.base, was = base.站著不動.繪圖次數, why = '新的天氣效果，中控看過樣片同意', f = (...raises) => ({ base, raises });
    for (const x of [{ ...at, 到: was + 1 }, { ...at, 到: was + 1, 理由: '需要' }, { ...at, 到: was, 理由: why }, { ...at, 情境: '沒有', 到: 9, 理由: why }]) assert.throws(() => limitsOf(f(x)), /調高紀錄/, JSON.stringify(x));
    assert.equal(limitsOf(f({ ...at, 到: was + 1, 理由: why })).站著不動.繪圖次數, was + 1);
    const cheat = structuredClone(base); cheat.站著不動.繪圖次數 = was + 1; assert.equal(sneaked({ base: cheat }, base).length, 1); assert.deepEqual(sneaked({ base }, cheat), [], '調低可以');
  });
  test('base 沒有被偷偷調高（和分支分出來那時比）', t => {
    const git = (...a) => execFileSync('git', a, { cwd: new URL('..', import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); let before;
    try { before = JSON.parse(git('show', `${git('merge-base', 'HEAD', 'origin/main').trim()}:${FILE}`)); } catch { return t.skip('這裡沒有 origin/main 的歷史，或主線還沒有這個檔：這一條沒驗到'); }
    assert.deepEqual(sneaked(file, before.base), []);
  });

  test('計數本身：頂點、上傳大小、新配、等待都照指令的參數算', () => {
    const { gl, sum } = countGl(new Proxy({}, { get: () => () => undefined })), f = new Float32Array(10), at = k => { const was = sum[k]; return () => sum[k] - was; };
    let d = at('vertices'); gl.drawArrays(4, 0, 6); gl.drawElements(4, 12, 0, 0); gl.drawArraysInstanced(4, 0, 6, 5); gl.drawElementsInstanced(4, 6, 0, 0, 3); assert.equal(d(), 66); assert.equal(sum.draws, 4);
    d = at('uploadBytes'); gl.bufferSubData(0, 0, f); gl.bufferSubData(0, 0, f, 2); gl.bufferSubData(0, 0, f, 2, 3); assert.equal(d(), 40 + 32 + 12); assert.equal(sum.buffers, 0);
    d = at('uploadBytes'); gl.bufferData(0, f, 0); gl.bufferData(0, 64, 0); gl.texImage2D(0, 0, 0, 8, 8, 0, 0, 0, null); gl.texSubImage2D(0, 0, 0, 0, 0, 0, { width: 4, height: 2 }); gl.texImage2D(0, 0, 0, 2, 2, 0, 0, 0, new Uint8Array(16)); assert.equal(d(), 40 + 32 + 16); assert.equal(sum.buffers, 4);
    for (const k of ['readPixels', 'getError', 'getParameter', 'finish', 'isEnabled']) { d = at('waits'); gl[k](); assert.equal(d(), 1, k); }
  });
}
