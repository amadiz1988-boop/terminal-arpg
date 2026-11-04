// Independent oracle: D61 prompt (2026-11-04), WCAG 2.2 SC 1.4.3 / G18 (4.5:1).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {checkListContrast} from './lib/lobby-list-contrast-check.mjs';

test('lobby list follows the film brightness without changing layout or labels', {timeout: 120000}, async () => {
  await checkListContrast();
});

const product = new URL('../ops/ro-stack/dashboard/lobby-stage.mjs', import.meta.url);
for (const [name, from, to] of [
  ['missing-callpoint', 'stopContrast = watchListContrast(ui.list, () => stage);', ''],
  ['wrong-threshold', 'contrast >= 4.5', 'contrast >= 3'],
]) {
  test('mutation killed: ' + name, {timeout: 120000}, async () => {
    let loaded = 0, served = 0;
    const target = new URL('?contrast-mutant=' + name, product).href;
    const hooks = registerHooks({load(url, context, nextLoad) {
      if (url !== target) return nextLoad(url, context);
      const source = readFileSync(product, 'utf8');
      assert.ok(source.includes(from), 'mutation anchor exists'); loaded++;
      // Browser modules are served bytes, not evaluated by Node. The hook exports those mutated bytes in memory.
      return {format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(source.replaceAll(from, to))};
    }});
    let source;
    try { source = (await import(target)).default; } finally { hooks.deregister(); }
    await assert.rejects(checkListContrast({transform(pathname, text) {
      if (pathname !== '/lobby-stage.mjs') return text;
      served++; return source;
    }}), error => error instanceof assert.AssertionError && /foreground on/.test(error.message));
    assert.equal(loaded, 1, 'registerHooks performed exactly one in-memory mutation');
    assert.ok(served > 0, 'mutated callpoint/threshold reached the real Dashboard');
  });
}
