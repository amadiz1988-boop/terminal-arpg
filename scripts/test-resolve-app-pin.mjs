import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const script = process.env.APP_PIN_SCRIPT || fileURLToPath(new URL('./resolve-app-pin.mjs', import.meta.url));
const pinSource = fs.readFileSync(new URL('./lib/g95-app-pin.mjs', import.meta.url), 'utf8');
const digest = s => createHash('sha256').update(s.replaceAll('\r\n', '\n')).digest('hex');
function fixture(t, source = 'console.log("merged app");\r\n') {
  const root = fs.mkdtempSync(path.join(process.env.TEST_TMPDIR || os.tmpdir(), 'app-pin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, 'ops/ro-stack/dashboard/app.js');
  const html = path.join(root, 'ops/ro-stack/dashboard/index.html');
  const pin = path.join(root, 'scripts/lib/g95-app-pin.mjs');
  fs.mkdirSync(path.dirname(app), { recursive: true });
  fs.mkdirSync(path.dirname(pin), { recursive: true });
  fs.writeFileSync(app, source);
  fs.writeFileSync(html, '<html>\r\n<script defer src="/helper.js?v=keep"></script>\r\n<script\r\n src="/app.js?v=old"\r\n></script>\r\n</html>\r\n');
  fs.writeFileSync(pin, pinSource);
  return { root, app, html, pin, source };
}
function run(f, ...args) {
  return spawnSync(process.execPath, ['--max-old-space-size=2048', script, f.root, ...args], { encoding: 'utf8', timeout: 10000 });
}
function snapshot(f) { return [f.app, f.html, f.pin].map(p => fs.readFileSync(p, 'utf8')); }

test('check fails on stale pins without writing; repair uses exact LF SHA and preserves other bytes', t => {
  const f = fixture(t), before = snapshot(f), sha = digest(f.source);
  const check = run(f, '--check');
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /STALE_APP_PIN/);
  assert.deepEqual(snapshot(f), before);
  const repair = run(f);
  assert.equal(repair.status, 0, repair.stderr);
  assert.equal(fs.readFileSync(f.app, 'utf8'), before[0]);
  assert.equal(fs.readFileSync(f.pin, 'utf8'), before[2].replace(/(export const G95_APP_SHA256 = ')[a-f0-9]{64}(';)/, `$1${sha}$2`));
  assert.equal(fs.readFileSync(f.html, 'utf8'), before[1].replace('app.js?v=old', `app.js?v=g211-app-${sha}`));
  assert.equal(run(f, '--check').status, 0);
});

test('repair is byte and mtime idempotent and CRLF/LF have identical identity', t => {
  const f = fixture(t);
  assert.equal(run(f).status, 0);
  const before = snapshot(f), oldTime = new Date('2020-01-01T00:00:00Z');
  for (const p of [f.html, f.pin]) fs.utimesSync(p, oldTime, oldTime);
  assert.equal(run(f).status, 0);
  assert.deepEqual(snapshot(f), before);
  for (const p of [f.html, f.pin]) assert.equal(fs.statSync(p).mtimeMs, oldTime.getTime());
  fs.writeFileSync(f.app, f.source.replaceAll('\r\n', '\n'));
  assert.equal(run(f, '--check').status, 0);
  fs.appendFileSync(f.app, '// actual semantic/source change\n');
  assert.equal(run(f, '--check').status, 1);
  assert.equal(run(f).status, 0);
  assert.match(fs.readFileSync(f.html, 'utf8'), new RegExp(digest(fs.readFileSync(f.app, 'utf8'))));
});

test('each pin is checked independently', t => {
  const f = fixture(t);
  assert.equal(run(f).status, 0);
  const good = snapshot(f);
  fs.writeFileSync(f.html, good[1].replace(/g211-app-[a-f0-9]{64}/, 'wrong'));
  assert.equal(run(f, '--check').status, 1);
  assert.equal(run(f).status, 0);
  fs.writeFileSync(f.pin, good[2].replace(/(export const G95_APP_SHA256 = ')[a-f0-9]{64}/, '$1' + '0'.repeat(64)));
  assert.equal(run(f, '--check').status, 1);
});

for (const damage of ['missing-app', 'missing-pin', 'duplicate-pin', 'missing-src', 'duplicate-src', 'merge-app', 'merge-html', 'merge-pin']) {
  test(`invalid ${damage} fails closed before any output writes`, t => {
    const f = fixture(t);
    if (damage === 'missing-app') fs.rmSync(f.app);
    if (damage === 'missing-pin') fs.writeFileSync(f.pin, 'export const other = 1;\n');
    if (damage === 'duplicate-pin') fs.appendFileSync(f.pin, "export const G95_APP_SHA256 = '" + '0'.repeat(64) + "';\n");
    if (damage === 'missing-src') fs.writeFileSync(f.html, '<script src="/other.js?v=1"></script>');
    if (damage === 'duplicate-src') fs.appendFileSync(f.html, '<script src="/app.js?v=another"></script>');
    if (damage.startsWith('merge-')) fs.appendFileSync(f[damage.slice(6)], '\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> main\n');
    const before = [f.html, f.pin].map(p => fs.readFileSync(p, 'utf8'));
    const result = run(f);
    assert.notEqual(result.status, 0, result.stdout);
    assert.deepEqual([f.html, f.pin].map(p => fs.readFileSync(p, 'utf8')), before);
  });
}

test('unknown options are errors, not silently treated as repair', t => {
  const f = fixture(t), before = snapshot(f);
  assert.notEqual(run(f, '--chek').status, 0);
  assert.deepEqual(snapshot(f), before);
});
