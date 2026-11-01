import { defineConfig } from 'vitest/config';
import { mutateOdinSource } from './lib/odin-eye-fix-mutation.mjs';
import { HANG_CEILING_MS } from './lib/hang-ceiling.mjs';

export default defineConfig({
  plugins: [{
    name: 'odin-eye-fix-mutant', enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/ops/ro-stack/dashboard/odin-eye.js')) return null;
      return { code: mutateOdinSource(code, id), map: null };
    },
  }],
  test: { environment: 'node', include: ['tests/ops/odin-eye.test.ts', 'tests/ops/odin-eye-fix.test.ts'],
    // Same ceiling as the process project in vitest.config.ts: the 5 s default turned the (CPU-bound) missing-image render test red on a loaded host.
    testTimeout: HANG_CEILING_MS, hookTimeout: HANG_CEILING_MS },
});
