// W2 fix10: a terminal row stops only the acceptance transport (onTerminal -> transport.abort). Whatever fails afterwards
// (the result readback / projection) is a real problem the screen must show; it must never be swallowed as "the POST was
// cancelled". Behaviour is exercised for Kafra in test-g211-fix7-service-get.mjs; the same guard sits in every service
// controller that splits acceptance transport from result observation, so each one is pinned here.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const read = file => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
for (const file of ['kafra-ui.mjs', 'refine-session.mjs', 'card-synthesis-session.mjs', 'merchant-ui.mjs']) {
  test(`${file}: only the POST's own cancellation is silent after the acceptance transport was stopped`, () => {
    const source = read(file);
    const guards = [...source.matchAll(/if \(transport\.signal\.aborted[^\n]*\{ if \(finished\) await finished; return; \}/g)].map(m => m[0]);
    assert.equal(guards.length, 1, `${file}: exactly one transport-abort guard`);
    assert.match(guards[0], /transport\.signal\.aborted && \(error\?\.name === 'AbortError' \|\| error\?\.code === 'CANCELLED'\)/,
      `${file}: an abort-shaped error is required, not just an aborted signal`);
    // The branch that follows must still surface a non-refusal as an uncertain result (never a silent return).
    assert.match(source, /else (?:this\.)?emit\('UNCERTAIN'|\} else (?:this\.)?emit\('UNCERTAIN'/, `${file}: unknown failures reach the screen`);
  });
}
