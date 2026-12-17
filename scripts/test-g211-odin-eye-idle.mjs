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
