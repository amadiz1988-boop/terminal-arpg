import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Browser, CLI and source-VM fixtures share this machine; keep each test's existing deadline without competing file workers.
  test: { environment: 'node', fileParallelism: false, include: ['ops/ro-stack/tests/player-tooling/*.test.ts'] },
});
