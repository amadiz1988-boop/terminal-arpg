// G8L-211 S11-B: the world on the shipped page in Chromium against a stand-in for Native's push; waits are conditions with a ceiling, so load only makes them longer.
import assert from 'node:assert/strict';
import {after, test} from 'node:test';
import {closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {VIEW_SCENARIOS, installWorld} from './lib/odin-sight-view-scenarios.mjs';

after(closeSharedBrowser);
const only = process.env.ODIN_SIGHT_ONLY ? new RegExp(process.env.ODIN_SIGHT_ONLY) : null;
for (const scenario of VIEW_SCENARIOS) {
  test(scenario.name, {skip: only ? !only.test(scenario.name) : false, timeout: 120000}, async () => {
    const session = await openSightPage(scenario);
    try {
      await installWorld(session, scenario.world);
      await session.enter(scenario);
      await scenario.run(session);
      assert.deepEqual(session.errors, []);
    } finally {
      await session.close();
    }
  });
}
