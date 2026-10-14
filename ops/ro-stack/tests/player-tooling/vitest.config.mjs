import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { environment: 'node', include: ['ops/ro-stack/tests/player-tooling/*.test.ts'] },
});
