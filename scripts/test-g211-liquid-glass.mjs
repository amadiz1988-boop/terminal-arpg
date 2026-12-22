// G8L-211 liquid glass, batch 1 (12/22 user): the shared core and the login page. The checks and how they look at the page: scripts/lib/liquid-glass-checks.mjs;
// broken copies of the code must fail them: test-g211-liquid-glass-mutations.mjs. Text contrast on the real pictures: tests/ops/qa-q19-login.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { CHECKS, close, launch, read } from './lib/liquid-glass-checks.mjs';

before(launch);
after(close);

for (const [name, check] of Object.entries(CHECKS)) test(name, { timeout: 120000 }, () => check({}));

test('the page loads the material before the motion sheet and the wiring after the moving layer, and publishes all three files', () => {
  const html = read('index.html'), at = text => { const i = html.indexOf(text); assert.ok(i > 0, text); return i; };
  assert.ok(at('href="/liquid-glass.css"') < at('href="/glass-motion.css"') && at('href="/login-register.css"') < at('href="/liquid-glass.css"'));
  assert.ok(at('src="/login-ambient.js"') < at('src="/liquid-login.mjs"'));
  assert.match(html, /<html[^>]* data-liquid-glass="on">/, 'the one switch');
  const published = JSON.parse(readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8')).files;
  for (const file of ['liquid-glass.css', 'liquid-glass.mjs', 'liquid-login.mjs']) assert.ok(published.includes(file), `${file} is published`);
});
