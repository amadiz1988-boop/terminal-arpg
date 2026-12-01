// Test launcher for tests that assert Chrome teardown. krm-test-player-browser.mjs reports cleanup() at a 15s first-stage deadline and
// finishes owned reaping in settleCleanup() (its documented second barrier). Under CPU saturation Chrome's exit alone takes 12-20s
// (G8L-211 flaky world-tree run), so a first-stage miss is a timing report, not a leak. This launcher returns the settled state:
// root exited, owned tree reaped, listener closed, profile removed. The first-stage result stays on `firstStage` for diagnostics.
import { launchChrome as launch } from '../../../ops/ro-stack/krm-test-player-browser.mjs';

export async function launchChrome(executable, onEvent) {
  const browser = await launch(executable, onEvent);
  return {
    cdp: browser.cdp,
    cleanupDiagnostics: browser.cleanupDiagnostics,
    firstStage: undefined,
    async cleanup() {
      this.firstStage = await browser.cleanup();
      return await browser.settleCleanup();
    },
  };
}
