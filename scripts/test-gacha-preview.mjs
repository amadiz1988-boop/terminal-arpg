// Actual isolated HTTP preview module graph. No private art or Production access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('preview entry loads its complete module graph with JavaScript MIME types', { timeout: 15000 }, async () => {
  const child = spawn(process.execPath, ['ops/ro-stack/dashboard/poc/gacha-v1/preview-server.mjs'], {
    cwd: new URL('../', import.meta.url), windowsHide: true,
    env: { ...process.env, GACHA_PREVIEW_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const [chunk] = await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(([code]) => { throw Error('preview exited ' + code + ': ' + stderr); }),
    ]);
    const base = new URL(String(chunk).trim());
    const entry = await fetch(new URL('/', base)); assert.equal(entry.status, 200);
    const html = await entry.text();
    const queue = [...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)].map(m => new URL(m[1], entry.url));
    assert.ok(queue.length > 0);
    const visited = new Set();
    while (queue.length) {
      const url = queue.shift(); if (visited.has(url.href)) continue;
      visited.add(url.href);
      const response = await fetch(url); assert.equal(response.status, 200, url.href);
      assert.match(response.headers.get('content-type'), /^text\/javascript/);
      const source = await response.text();
      for (const match of source.matchAll(/\bimport\s+(?:[^;'"\n]+?\s+from\s*)?['"]([^'"]+)['"]/g)) {
        queue.push(new URL(match[1], url));
      }
    }
    assert.deepEqual([...visited].map(u => new URL(u).pathname).sort(),
      ['/app.js', '/audio-prefs.mjs', '/card-synthesis-effects.mjs', '/command-outcome.mjs', '/command-post.mjs', '/command-tracking.js', '/command-wait.mjs', '/gacha-client.mjs', '/http-read.mjs', '/item-name.mjs', '/kafra-contract.mjs', '/reason-text.generated.mjs', '/ro-asset-resolver.js',
        '/service-push.mjs', '/skill-family.js', '/state-delta-commands.js', '/state-delta.js', '/state-write.mjs']);
    for (const file of ['/ro-asset-resolver.js', '/kafra-contract.mjs']) {
      const head = await fetch(new URL(file, base), { method: 'HEAD' });
      assert.equal(head.status, 200); assert.equal(await head.text(), '');
    }
    assert.equal((await fetch(new URL('/dashboard.mjs', base))).status, 404);
    assert.equal((await fetch(new URL('/kafra-contract.mjs', base), { method: 'POST' })).status, 405);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill(); await exited;
    }
  }
});
