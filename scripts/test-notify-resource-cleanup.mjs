import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {registerNotifyCleanupChecks} from './lib/notify-cleanup-checks.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = new URL('./test-state-sse.mjs', import.meta.url).href;
const cases = [
  ['rejects a request', 'assert.equal(response.status, 401);'],
  ['pushes the first state', "assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');"],
  ['legacy fingerprint', "await next('full');"],
  ['ends the stream', "await next('full');"],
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
        return {...loaded, source: source.replaceAll(boundary, boundary + " assert.fail('injected SSE assertion');")};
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
