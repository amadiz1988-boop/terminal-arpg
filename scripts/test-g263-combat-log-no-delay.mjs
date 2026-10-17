// G8L-211 #263: the combat LOG shows only the event itself. The "(Delay: Nms)" tail that Native lines may carry
// is stripped in the display layer (localize), never shown as 延遲. Damage floats still read the raw line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const extract = name => {
  const start = app.indexOf(`function ${name}(`), open = app.indexOf('{', start);
  assert.ok(start >= 0, name);
  let depth = 0;
  for (let i = open; i < app.length; i++) {
    if (app[i] === '{' && ++depth) continue;
    if (app[i] === '}' && --depth === 0) return app.slice(start, i + 1);
  }
  throw Error(`Unclosed ${name}`);
};
const context = { names: {}, passiveProcName: () => '', monsterDisplayName: n => n, mapDisplayLabel: n => n };
vm.createContext(context);
vm.runInContext(extract('localize'), context);
const shown = line => context.localize(line);

test('English Native line: Delay tail is removed from the display row', () => {
  const row = shown('You attack Monster Poring (1002) (Dmg: 169*2) (Delay: 500ms)');
  assert.equal(row, '[攻擊] 你攻擊 Poring (傷害：169*2)');
  assert.doesNotMatch(row, /延遲|Delay|ms\)/);
  assert.match(row, /傷害：169\*2/);
});

test('Delay is stripped wherever it sits and with any digits, without a stray space', () => {
  for (const line of [
    'You attack Monster Poring (1002) (Dmg: 12) (Delay: 340ms)',
    'You attack Monster Poring (1002) (Delay: 1ms) (Dmg: 12)',
    'You attack Monster Poring (1002) (Dmg: Miss) (Delay: 12345ms)',
  ]) {
    const row = shown(line);
    assert.doesNotMatch(row, /延遲|Delay/, line);
    assert.equal(row, row.trimEnd(), `trailing space: ${JSON.stringify(row)}`);
    assert.doesNotMatch(row, /\s{2,}/, line);
  }
});

test('lines without Delay are unchanged by the strip', () => {
  assert.equal(shown('You have died'), '[死亡] 你被擊倒');
  assert.match(shown('You attack Monster Poring (1002) (Dmg: 7)'), /傷害：7/);
});
