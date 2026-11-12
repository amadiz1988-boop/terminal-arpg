// In-memory mutation host for scripts/odin-eye-mutants.mjs: rewrites odin-eye.js (or the mutant's own dashboard file) on load (nothing written to disk).
import { defineConfig } from 'vitest/config';
import { HANG_CEILING_MS } from './lib/hang-ceiling.mjs';

const mutant = JSON.parse(process.env.ODIN_EYE_MUTANT ?? 'null');

export default defineConfig({
  plugins: mutant ? [{
    name: 'odin-eye-mutant',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith(`/ops/ro-stack/dashboard/${mutant.file ?? 'odin-eye.js'}`)) return null;
      const at = code.indexOf(mutant.from);
      if (at < 0 || code.indexOf(mutant.from, at + 1) >= 0) {
        throw new Error(`MUTANT_ANCHOR ${at < 0 ? 'missing' : 'ambiguous'}: ${mutant.from.slice(0, 60)}`);
      }
      return { code: code.slice(0, at) + mutant.to + code.slice(at + mutant.from.length), map: null };
    },
  }] : [],
  test: { environment: 'node', include: ['tests/ops/odin-eye.test.ts'],
    // A timeout here would count as a kill (exit 1) and hide a surviving mutant; only an assertion may kill.
    testTimeout: HANG_CEILING_MS, hookTimeout: HANG_CEILING_MS },
});
