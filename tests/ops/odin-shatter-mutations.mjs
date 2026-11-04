// G8L-211: exercise the real public button/canvas checks with in-memory-only mutants.
// The classic product script is read as text, so registerHooks also synchronizes a
// patched fs.readFileSync (the same pattern as the W4 wiring mutation harness).
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const product = new URL('../../ops/ro-stack/dashboard/odin-eye.js', import.meta.url);
const browserCheck = fileURLToPath(new URL('./odin-shatter-browser.mjs', import.meta.url));
const cases = [
  { name: 'reverse-call-removed', behavior: 'reverse', line: '      reverseShatter(now(), false);' },
  { name: 'seam-backing-removed', behavior: 'seam', line: '      if (st.tex?.seam) ctx.drawImage(st.tex.seam, 0, 0);' },
  { name: 'resize-settlement-removed', behavior: 'resize', line: '              if (st.closeAt !== null) { finishClose(); return; }' },
];
const invalidFailure = /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent|TimeoutError|timed out|ETIMEDOUT/;
const childOptions = {
  encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
  env: { ...process.env, NODE_TEST_CONTEXT: undefined },
};

for (const item of cases) {
  test(item.name + ' is killed by the real ' + item.behavior + ' browser check', { timeout: 125_000 }, () => {
    // An already-red browser check is not evidence that the mutation was killed.
    const baseline = spawnSync(process.execPath, ['--max-old-space-size=2048', browserCheck, item.behavior], childOptions);
    const baselineOutput = (baseline.stdout ?? '') + (baseline.stderr ?? '');
    assert.equal(baseline.error, undefined, baselineOutput);
    assert.equal(baseline.signal, null, baselineOutput);
    assert.equal(baseline.status, 0, 'unmutated ' + item.behavior + ' browser check failed\n' + baselineOutput);

    const marker = 'MUTANT_APPLIED ' + item.name;
    const hook = `import { registerHooks, syncBuiltinESMExports } from 'node:module';
      import fs from 'node:fs';
      import { resolve } from 'node:path';
      import { fileURLToPath } from 'node:url';
      const href = ${JSON.stringify(product.href)};
      const target = fileURLToPath(new URL(href));
      const line = ${JSON.stringify(item.line)};
      const normalize = file => resolve(file instanceof URL ? fileURLToPath(file) : String(file)).replaceAll('\\\\', '/').toLowerCase();
      const mutate = source => {
        const lines = source.split('\\n');
        const matches = lines.filter(value => value.replace(/\\r$/, '') === line);
        if (matches.length !== 1) throw Error('mutation anchor drift: ' + line);
        const changed = lines.filter(value => value.replace(/\\r$/, '') !== line).join('\\n');
        console.log(${JSON.stringify(marker)});
        return changed;
      };
      registerHooks({ load(url, context, next) {
        const loaded = next(url, context);
        return url === href ? { ...loaded, source: mutate(String(loaded.source)) } : loaded;
      }});
      const read = fs.readFileSync;
      fs.readFileSync = function(file, ...rest) {
        const out = read.call(this, file, ...rest);
        if (normalize(file) !== normalize(target)) return out;
        const changed = mutate(typeof out === 'string' ? out : out.toString('utf8'));
        return typeof out === 'string' ? changed : Buffer.from(changed, 'utf8');
      };
      syncBuiltinESMExports();`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), browserCheck, item.behavior], childOptions);
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.equal(child.signal, null, output);
    assert.ok(output.includes(marker), 'product was not mutated\n' + output);
    assert.doesNotMatch(output, invalidFailure, 'invalid mutation failure\n' + output);
    assert.equal(child.status, 1, 'mutant survived or browser failed abnormally\n' + output);
    assert.match(output, /AssertionError \[ERR_ASSERTION\]/, 'kill must be an actual assertion failure\n' + output);
    console.log('KILLED ' + item.name + ' exit=' + child.status + ' AssertionError; ' + marker);
  });
}
