import test from 'node:test';
import assert from 'node:assert/strict';
import {requestCommandJson} from '../ops/ro-stack/dashboard/command-post.mjs';
import {browserRecoveryFixture} from './lib/browser-recovery-fixture.mjs';
const shared = browserRecoveryFixture();

test('command URLs without an agent number use the authenticated writer owner without an observer', async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), locks = Object.getOwnPropertyDescriptor(navigator, 'locks'), writer = globalThis.stateWriter;
  Object.defineProperty(globalThis, 'localStorage', {value: shared.storage, configurable: true});
  Object.defineProperty(navigator, 'locks', {value: shared.locks, configurable: true});
  globalThis.stateWriter = {token: () => 'owner', isCurrent: () => true, recoveryScope: () => ({accountId: 3, charId: 7})};
  let sent = 0;
  const fetch = async (_path, options) => {
    sent++;
    const commandId = JSON.parse(options.body).commandId;
    assert.equal(JSON.parse(shared.data.get('g211-command-recovery:3:7')).entries.some(row => row.commandId === commandId), true);
    return new Response(JSON.stringify({command: {commandId, charId: 7, status: 'QUEUED'}}), {status: 202});
  };
  try {
    for (const [i, path] of ['/api/gacha/draw', '/api/automation', '/api/auction/watch'].entries()) {
      const commandId = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const result = await requestCommandJson(fetch, path, {method: 'POST', body: JSON.stringify({commandId, action: 'test'})}).catch(error => error);
      assert.equal(result.command?.commandId, commandId, 'the real transport must accept its authenticated owner without a bus observer'); assert.equal(sent, i + 1);
    }
    await assert.rejects(requestCommandJson(fetch, '/api/ro/agents/8/ownership/commands', {method: 'POST',
      body: JSON.stringify({commandId: '10000000-0000-4000-8000-000000000099'})}), error => error.data?.admission === 'refused');
    assert.equal(sent, 3, 'an explicit foreign character is never replaced by the writer character');
  } finally {
    globalThis.CommandTracking.cancelAll();
    if (writer === undefined) delete globalThis.stateWriter; else globalThis.stateWriter = writer;
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else delete globalThis.localStorage;
    if (locks) Object.defineProperty(navigator, 'locks', locks); else delete navigator.locks;
  }
});
