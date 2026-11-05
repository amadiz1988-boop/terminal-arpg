// S14a: exercise the public eye controller with timed ATTACK_ACT facts, never a renderer helper.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

test('ATTACK_ACT has a public eye cue entry without touching the numeric layer', () => {
  const p = fixtureModule.exports.fixture();
  Object.assign(globalThis, p.globals);
  const eye = globalThis.roOdinEye.mount(p.options);
  try {
    assert.equal(typeof eye.onCombatCue, 'function', 'eye must consume timed ATTACK_ACT cues');
    eye.open(false); p.step();
    const layer = eye.damageLayer();
    eye.onCombatCue({ kind: 'hit', t: p.options.now(), eventId: 'attack-1', entity: 20, segment: 0, hand: 'right', damage: 120,
      facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 0, skl: 0, dmg: 120, amo: 1 } });
    assert.equal(eye.damageLayer(), layer, 'the existing numeric layer is not replaced');
  } finally { eye.destroy(); }
});
