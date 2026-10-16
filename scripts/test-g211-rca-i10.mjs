import test from 'node:test';
import assert from 'node:assert/strict';
import {createTeleportLock} from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import {createHubReturn, hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {createWorldMapTeleportPresentation} from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';

const lockFixture = () => createTeleportLock({root: {querySelectorAll: () => [], addEventListener() {}}});
const storageFixture = () => {
  const values = new Map();
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
};

test('I-10 blocked hub return reports current holders without submitting or releasing them', async () => {
  const lock = lockFixture();
  const service = lock.claim('service-entry'); lock.acquire('world-map');
  const hub = createHubReturn({lock, request: () => assert.fail('blocked return must not submit')});
  assert.deepEqual(await hub.run(7), {status: 'BUSY', blockers: ['service-entry', 'world-map']});
  const reasons = lock.reasons; reasons.length = 0;
  assert.equal(lock.owns(service), true); assert.equal(lock.held, true);
  lock.release(service);
  assert.deepEqual(lock.reasons, ['world-map']);
});

test('I-10 settled failed presentation releases only hub-return and retains ambiguous command identity', async () => {
  const lock = lockFixture(), storage = storageFixture();
  storage.setItem(hubReturnPendingKey(7), JSON.stringify({charId: 7, requestId: 'original-id'}));
  const hub = createHubReturn({lock, storage, request: async (_path, options) => {
    assert.equal(JSON.parse(options.body).requestId, 'original-id');
    lock.acquire('world-map');
    throw Error('transport lost');
  }});
  assert.equal((await hub.run(7)).status, 'FAILED');
  assert.equal(hub.busy, false);
  assert.deepEqual(lock.reasons, ['world-map']);
  assert.equal(JSON.parse(storage.getItem(hubReturnPendingKey(7))).requestId, 'original-id');
});

test('I-10 world-map presentation terminal callbacks leave busy state without clearing other holders', async () => {
  for (const outcome of ['failed', 'arrived', 'dispose']) {
    const lock = lockFixture(); const service = lock.claim('service-entry');
    const presentation = createWorldMapTeleportPresentation({
      onStage(stage) {
        if (['PREFLIGHT_PENDING', 'TELEPORT_CONFIRMED', 'FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(stage))
          lock.acquire('world-map');
        else lock.release('world-map');
      },
      stopPresentation() {}, pauseBgm() {}, resumeBgm() {}, onFailure() {}, onComplete() {},
      playPresentation: async () => {},
    });
    presentation.open(); presentation.beginSubmission();
    presentation.preflightAccepted({mapId: 'g8l_hub'});
    if (outcome === 'failed') presentation.failed(Error('rejected'));
    if (outcome === 'dispose') presentation.dispose();
    if (outcome === 'arrived') {presentation.authoritativeArrival('g8l_hub'); await Promise.resolve();}
    assert.equal(presentation.isTransitionActive(), false);
    assert.equal(lock.owns(service), true);
    assert.deepEqual(lock.reasons, ['service-entry']);
  }
});
