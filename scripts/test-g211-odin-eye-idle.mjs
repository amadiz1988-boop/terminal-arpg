import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const fixturePath = new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url);
const fixtureCode = stripTypeScriptTypes(readFileSync(fixturePath, 'utf8'), { mode: 'transform', sourceUrl: fixturePath.href });
const { fixture } = await import(`data:text/javascript;base64,${Buffer.from(fixtureCode).toString('base64')}`);

const files = ['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const source = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');

function exercise(edit = code => code) {
  const h = fixture();
  const ctx = createContext({ ...h.globals, devicePixelRatio: 2 });
  for (const file of files) runInContext(file === 'odin-eye.js' ? edit(source(file)) : source(file), ctx, { filename: file });
  const eye = ctx.roOdinEye.mount(h.options);
  const layers = () => h.win.children.filter(c => c.className.includes('odin-eye-under') || c.className.includes('odin-eye-over'));
  const bytes = () => layers().reduce((sum, c) => sum + c.width * c.height * 4, 0);
  const size = () => layers().map(c => [c.width, c.height, c.hidden]);
  const open = [[780, 820, false], [780, 820, false]];
  const closed = [[0, 0, true], [0, 0, true]];
  eye.open(false);
  assert.deepEqual(size(), open);
  const openBytes = bytes();
  eye.close(); h.step(450);
  assert.equal(eye.state().phase, 'closing');
  assert.deepEqual(size(), open, '復原動畫還需要原尺寸');
  eye.open();
  assert.equal(eye.state().phase, 'open');
  assert.deepEqual(size(), open, '反向開眼保留原尺寸');
  const rounds = [];
  for (let round = 0; round < 6; round++) {
    eye.close(); h.step(901);
    assert.equal(eye.state().phase, 'closed');
    rounds.push(bytes());
    console.log(`第 ${round + 1} 輪：開眼 ${openBytes} B；關眼 ${bytes()} B（畫布像素當量）`);
    assert.deepEqual(size(), closed, '完成關眼才釋放兩層');
    eye.open(false);
    assert.deepEqual(size(), open, '原 prepare 恢復兩層');
  }
  assert.deepEqual(rounds, [0, 0, 0, 0, 0, 0]);
}

test('關眼完成後回收兩層，反向過場及重開保留原尺寸', () => exercise());
for (const part of ['width', 'height']) {
  test(`移除 ${part} 歸零會讓關眼驗收轉紅`, () => {
    const anchor = `c.${part} = 0;`;
    assert.throws(() => exercise(code => {
      assert.equal(code.split(anchor).length, 2, '變異錨點');
      return code.replace(anchor, '');
    }), /完成關眼才釋放兩層/);
  });
}

// M22（R4-3）：全開穩定後上層（odin-eye-over）整張是空的 → 縮成 0、不畫；有東西要畫（反向過場、飛字）同一幀補回。
// 畫面不變的證據：同一串操作（亂數固定、每 16 ms 一幀，含擊倒事件），上層每幀的繪圖呼叫（清除以外）和改前（拿掉 M22 兩行）逐幀相同。
const M22_LINES = ["      if (fx <= 0 && !moving && !st.flyers.length && !st.dustLive) { if (c.width) Object.assign(c, { width: 0, height: 0 }); return; }"+"\n", "      if (!c.width) prepare();"+"\n"];
const plain = code => code.replaceAll('\r\n', '\n');
const before = code => M22_LINES.reduce((src, line) => { assert.equal(src.split(line).length, 2, `改前錨點：${line}`); return src.replace(line, ''); }, plain(code));
function eyeFrames(edit) {
  const h = fixture();
  const ctx = createContext({ ...h.globals, devicePixelRatio: 2 });
  runInContext('{ let s = 7; Math.random = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }', ctx);
  for (const file of files) runInContext(file === 'odin-eye.js' ? edit(plain(source(file))) : source(file), ctx, { filename: file });
  const eye = ctx.roOdinEye.mount(h.options);
  const pick = cls => h.win.children.find(c => c.className.includes(cls));
  eye.open(true);
  const c = pick('odin-eye-over'), u = pick('odin-eye-under'), get = c.getContext.bind(c);
  let now = [];
  c.getContext = (...a) => { const g = get(...a); return new Proxy(g, { get: (t, k) => { const v = t[k]; return typeof v === 'function' ? (...b) => { if (!/^(clearRect|setTransform|save|restore)$/.test(String(k))) now.push(`${String(k)}@${c.width}`); return v.apply(t, b); } : v; } }); };
  const frames = [], run = (ms, label) => { for (let t = 0; t < ms; t += 16) { now = []; h.step(16); frames.push({ label, calls: now.map(x => x.split('@')[0]), zero: now.some(x => x.endsWith('@0')), size: [c.width, c.height], under: [u.width, u.height] }); } };
  run(1500, 'half'); h.kill(); run(300, 'kill'); eye.full(); run(5000, 'full'); run(3000, 'stable'); // 擊倒在半開：飛字與粒子跨進全開過場
  eye.close(); run(300, 'reverse'); eye.open(); run(200, 'reopen'); eye.close(); run(100, 'tap'); eye.open(); run(4000, 'again'); eye.close(); run(1500, 'closing');
  return { frames, phase: eye.state().phase };
}
const sameDraws = (a, b) => a.frames.findIndex((f, i) => f.calls.join() !== b.frames[i].calls.join());
test('M22 全開穩定後上層縮成 0；每幀繪圖與改前相同（反向過場、快速連按、擊倒不閃）；下層不動；關完仍是 0', () => {
  const mine = eyeFrames(code => code), old = eyeFrames(before);
  const at = sameDraws(mine, old);
  assert.equal(at, -1, `第 ${at} 幀（${mine.frames[at]?.label}）上層繪圖和改前不同：${mine.frames[at]?.calls.slice(0, 8)} vs ${old.frames[at]?.calls.slice(0, 8)}`);
  assert.deepEqual(mine.frames.filter(f => f.zero).map(f => f.label), [], '要畫的幀上層不能是 0（閃）');
  const zero = mine.frames.filter(f => f.size[0] === 0).length, stable = mine.frames.filter(f => f.label === 'stable');
  console.log(`上層縮成 0 的幀 ${zero}/${mine.frames.length}；穩定段 ${stable.filter(f => f.size[0] === 0).length}/${stable.length}；改前 ${old.frames.filter(f => f.size[0] === 0).length}`);
  assert.ok(stable.slice(-60).every(f => f.size[0] === 0 && f.size[1] === 0), '全開穩定後上層縮成 0');
  assert.ok(mine.frames.every((f, i) => f.under.join() === old.frames[i].under.join()), '下層每幀尺寸和改前相同（不動）');
  assert.deepEqual(mine.frames.filter(f => f.label === 'reverse')[0].size, [780, 820], '從全開關眼：反向過場第一幀就補回');
  assert.equal(mine.phase, 'closed');
  assert.deepEqual(mine.frames.at(-1).size, [0, 0], '關完仍是 M12 的 0');
});
const M22 = [
  ['不縮', 'if (c.width) Object.assign(c, { width: 0, height: 0 }); return; }', 'return; }'],
  ['不補回', '      if (!c.width) prepare();'+"\n", ''],
  ['還在動就縮', 'if (fx <= 0 && !moving && !st.flyers.length && !st.dustLive)', 'if (fx <= 0 && !st.flyers.length && !st.dustLive)'],
];
test('M22 變異必須紅', () => {
  const alive = [];
  for (const [name, from, to] of M22) {
    try {
      const src = plain(source('odin-eye.js')); assert.equal(src.split(from).length, 2, `錨點：${name}`);
      const mine = eyeFrames(code => code.replace(from, to)), old = eyeFrames(before), at = sameDraws(mine, old), stable = mine.frames.filter(f => f.label === 'stable').slice(-60);
      const bad = at !== -1 || mine.frames.some(f => f.zero) || !stable.every(f => f.size[0] === 0) || mine.frames.filter(f => f.label === 'reverse')[0].size[0] === 0;
      if (bad) console.log(`KILLED ${name}（第 ${at} 幀不同或縮放不對）`); else alive.push(name);
    } catch (error) { if (/錨點/.test(error.message)) throw error; console.log(`KILLED ${name}（丟錯：${String(error.message).split('\n')[0]}）`); }
  }
  assert.deepEqual(alive, [], '存活的變異');
});
