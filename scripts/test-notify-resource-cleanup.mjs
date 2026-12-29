import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {registerNotifyCleanupChecks} from './lib/notify-cleanup-checks.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = new URL('./test-state-sse.mjs', import.meta.url).href;
const cases = [
  ['rejects a request', 'assert.equal(response.status, 401);'],
  ['pushes the Native first full', "assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');"],
  ['a fingerprint change writes nothing', "await next('full');"],
  ['Q7: a new account observer', 'assert.equal(old.writableEnded, true);'],
];
for (const [name, boundary] of cases) {
  test(`state SSE failure cleanup: ${name}`, {timeout: 15000}, () => {
    const preload = `data:text/javascript,${encodeURIComponent(`
      import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(target)}) return loaded;
        const source = String(loaded.source);
        const boundary = ${JSON.stringify(boundary)};
        if (!source.includes(boundary)) throw new Error('missing failure injection boundary');
        return {...loaded, source: source.replaceAll(boundary, boundary + " console.error('injected SSE assertion'); assert.fail('injected SSE assertion');")};
      }});
    `)}`;
    // No child runner timeout: only natural exit proves cleanup. The owned outer
    // deadline reaps this direct process if the regression leaks a real listener.
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', preload,
      '--test-name-pattern', name, fileURLToPath(target)], {
      cwd: root, encoding: 'utf8', timeout: 8000, windowsHide: true, env,
    });
    const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
    assert.match(output, /injected SSE assertion/);
    assert.equal(child.error, undefined, `listener kept child alive: ${child.error?.code}\n${output}`);
    assert.equal(child.status, 1, output);
  });
}

registerNotifyCleanupChecks(test);

test('notify supplies the 120000ms default without keeping a clean file alive', {timeout: 10000}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-clean-'));
  const file = join(dir, 'test-clean-file.mjs');
  try {
    writeFileSync(file, `import test from 'node:test'; import assert from 'node:assert/strict';
      test('default deadline', () => assert.ok(process.execArgv.includes('--test-timeout=120000')));`);
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import {runNotifySuite} from ${JSON.stringify(new URL('./run-notify-suite.mjs', import.meta.url).href)};
      process.exitCode = runNotifySuite([['node', '--test', ${JSON.stringify(file)}]]);
    `], {cwd: root, env, encoding: 'utf8', timeout: 5000, windowsHide: true});
    assert.equal(child.error, undefined, child.stderr);
    assert.equal(child.status, 0, child.stdout + child.stderr);
  } finally {rmSync(dir, {recursive: true, force: true});}
});

for (const mode of ['isolated', 'direct']) {
  test(`notify preserves explicit and sequential test budgets: ${mode}`, {timeout: 10000}, () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-long-'));
    const file = join(dir, 'test-sequential-work.mjs');
    try {
      writeFileSync(file, `import test from 'node:test';
        for (let i = 0; i < 2; i++) await test('explicit slow case ' + i, {timeout: 1500},
          () => new Promise(resolve => setTimeout(resolve, 650)));`);
      const env = {...process.env};
      delete env.NODE_TEST_CONTEXT;
      const command = ['node', ...(mode === 'isolated' ? ['--test'] : []), '--test-timeout=500', file];
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import {runNotifySuite} from ${JSON.stringify(new URL('./run-notify-suite.mjs', import.meta.url).href)};
        process.exitCode = runNotifySuite([${JSON.stringify(command)}]);
      `], {cwd: root, env, encoding: 'utf8', timeout: 5000, windowsHide: true});
      assert.equal(child.error, undefined, child.stderr);
      assert.equal(child.status, 0, child.stdout + child.stderr);
      assert.match(child.stdout, /pass 2/);
    } finally {rmSync(dir, {recursive: true, force: true});}
  });
}

for (const mode of ['completed', 'pending', 'setup', 'direct-setup']) {
  test(`notify deadline reports leaked handles after ${mode} test`, {timeout: 10000}, () => {
    const dir = mkdtempSync(join(tmpdir(), 'notify-deadline-'));
    const file = join(dir, 'test-leaked-listener.mjs');
    try {
      writeFileSync(file, `import test from 'node:test'; import {createServer} from 'node:net';
        // Independent fixture backstop reaps the deliberately leaked listener
        // even if a watchdog-removal mutant disables the code under test.
        setTimeout(() => { console.error('FIXTURE_BACKSTOP'); process.exit(2); }, 2000).unref();
        ${mode.endsWith('setup') ? `await new Promise(resolve => createServer().listen(0, '127.0.0.1', resolve));
          await new Promise(() => {});` : ''}
        test('listener leak', async () => {
          await new Promise(resolve => createServer().listen(0, '127.0.0.1', resolve));
          ${mode === 'pending' ? 'await new Promise(() => {});' : ''}
        });`);
      const command = ['node', ...(mode === 'direct-setup' ? [] : ['--test']), '--test-timeout=500', file];
      const env = {...process.env};
      delete env.NODE_TEST_CONTEXT;
      const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', `
        import {runNotifySuite} from ${JSON.stringify(new URL('./run-notify-suite.mjs', import.meta.url).href)};
        process.exitCode = runNotifySuite([${JSON.stringify(command)}, ['node', '-e', "console.log('UNREACHABLE')"]]);
      `], {cwd: root, env, encoding: 'utf8', timeout: 5000, windowsHide: true});
      const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
      assert.equal(child.error, undefined, output);
      assert.equal(child.status, 1, output);
      assert.ok(output.includes(file), output);
      assert.match(output, /\[test-timeout\].*activeResources=.*TCPServerWrap/);
      assert.ok(output.includes('UNREACHABLE'), output);
      assert.match(output, /NOTIFY-SUMMARY failed=1 stages=2/);
    } finally {rmSync(dir, {recursive: true, force: true});}
  });
}
