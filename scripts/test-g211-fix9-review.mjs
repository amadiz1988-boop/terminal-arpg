// W2 fix9 review counterexamples (test-first): service-push taken->stop watchdog, preview module graph.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync, existsSync} from 'node:fs';
import {dirname, resolve, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const dashboard = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url));
test('taken whose onTaken calls stop() leaves no armed connection-lock timer and never navigates', async () => {
  const {connectServicePush} = await import('../ops/ro-stack/dashboard/service-push.mjs');
  const timers = new Map(); let serial = 0, timedOut = 0, connection;
  const streams = [];
  class ES {constructor() {this.listeners = new Map(); streams.push(this);} addEventListener(t, f) {this.listeners.set(t, f);} close() {}
    emit(t, d) {this.listeners.get(t)?.({data: JSON.stringify(d)});}}
  const target = () => ({hidden: false, addEventListener() {}, removeEventListener() {}});
  connection = connectServicePush({characterId: 7, EventSourceImpl: ES, documentImpl: target(), windowImpl: target(), newToken: () => 'review',
    setTimer: (fn, ms) => {timers.set(++serial, {fn, ms}); return serial;}, clearTimer: key => timers.delete(key),
    onTimeout: () => {timedOut++;}, onTaken: () => connection.stop()});
  streams[0].emit('full', {cid: 7, epoch: 'e', seq: 1, f: {map: 'g8l_hub'}});
  streams[0].emit('taken', {cid: 7});
  const armed = [...timers.values()].map(task => task.ms);
  for (const task of [...timers.values()]) task.fn();
  assert.equal(timedOut, 0, 'stop() inside onTaken must not be undone by lock.lost(): 30 s later the page would navigate away');
  assert.deepEqual(armed, [], 'no timer may stay armed after a stopped service push');
  assert.equal(connection.isLocked(), false);
});
test('gacha preview server serves every dashboard-root module its import graph needs (command-post.mjs included)', () => {
  const server = readFileSync(resolve(dashboard, 'poc/gacha-v1/preview-server.mjs'), 'utf8');
  const listed = new Set([...server.split('\n').find(line => line.includes("'/http-read.mjs'")).matchAll(/'(\/[^']+)'/g)].map(m => m[1]));
  const seen = new Set(), missing = new Set(), gachaDir = resolve(dashboard, 'poc/gacha-v1');
  const walk = file => {
    if (seen.has(file) || !existsSync(file)) return; seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"\n]*?(?:from\s*)?['"](\.{1,2}\/[^'"?]+)(?:\?[^'"]*)?['"]/g)) {
      const next = resolve(dirname(file), m[1]);
      if (!next.startsWith(gachaDir + sep)) {
        const url = '/' + relative(dashboard, next).split(sep).join('/');
        if (!url.includes('/', 1) && !listed.has(url)) missing.add(url);
      }
      if (next.endsWith('.mjs') || next.endsWith('.js')) walk(next);
    }
  };
  for (const entry of ['app.js', 'gacha-client.mjs']) walk(resolve(gachaDir, entry));
  assert.ok(seen.has(resolve(dashboard, 'command-post.mjs')), 'graph walk must reach command-post.mjs');
  assert.deepEqual([...missing], [], 'preview-server whitelist is missing modules the gacha pages import');
});
