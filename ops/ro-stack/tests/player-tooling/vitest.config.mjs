import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Browser, CLI and source-VM fixtures share this machine; keep each test's existing deadline without competing file workers.
  test: {
    // Only the files that start the real tooling CLI get a ceiling (plus the stall case noted below). The 5s default is shorter than
    // one process start under CI load; 120s is the child-process budget already used in this repo, not a retry.
    // In-process files keep the default. fileParallelism stays on the root: a project inherits it, and
    // test-tooling-protocol.test.ts reads it here to assert the files never run in parallel.
    fileParallelism: false,
    // Vitest runs only the projects once any are declared, and `extends` would merge the parent include
    // back in, so these two are self-contained.
    projects: [
      { test: { name: 'unit', environment: 'node', include: ['ops/ro-stack/tests/player-tooling/*.test.ts'], exclude: [
        'ops/ro-stack/tests/player-tooling/test-tooling-accounts.test.ts',
        'ops/ro-stack/tests/player-tooling/test-tooling-browser.test.ts',
        // In-process, 70 ms at idle, but stalled past 5 s twice on a loaded host: a stall needs the ceiling (docs/g211/ci-hang-ceiling.json V2).
        'ops/ro-stack/tests/player-tooling/test-tooling-protocol.test.ts',
      ] } },
      { test: { name: 'process', environment: 'node', include: [
        'ops/ro-stack/tests/player-tooling/test-tooling-accounts.test.ts',
        'ops/ro-stack/tests/player-tooling/test-tooling-browser.test.ts',
        'ops/ro-stack/tests/player-tooling/test-tooling-protocol.test.ts',
      ], testTimeout: 120_000, hookTimeout: 120_000 } },
    ],
  },
});
