// G8L-211 S11-A: the eye's lane in a real browser against a stand-in for Native's push (PLAN §5 tests 1-6, M51, M58).
import assert from 'node:assert/strict';
import {after, test} from 'node:test';
import {closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {SCENARIOS} from './lib/odin-sight-scenarios.mjs';
import {SERVER_CASES} from './lib/odin-sight-server-cases.mjs';

after(closeSharedBrowser);
const only = process.env.ODIN_SIGHT_ONLY ? new RegExp(process.env.ODIN_SIGHT_ONLY) : null;
for (const [name, run] of SERVER_CASES) test(`server ${name}`, {skip: only ? !only.test(`server ${name}`) : false, timeout: 60000}, run);
for (const scenario of SCENARIOS) {
  test(scenario.name, {skip: only ? !only.test(scenario.name) : false, timeout: 60000}, async () => {
    const session = await openSightPage(scenario);
    try {
      await session.enter(scenario);
      await scenario.run(session);
      assert.deepEqual(session.errors, []);
    } finally {
      await session.close();
    }
  });
}
