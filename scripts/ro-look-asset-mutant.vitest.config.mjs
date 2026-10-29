// In-memory mutation host for scripts/ro-look-asset-mutants.mjs: rewrites the resolver source on load.
import { defineConfig } from 'vitest/config';

const mutant = JSON.parse(process.env.RO_LOOK_MUTANT ?? 'null');

export default defineConfig({
  plugins: mutant ? [{
    name: 'ro-look-mutant',
    enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/ops/ro-stack/dashboard/ro-look-assets.mjs')) return null;
      const at = code.indexOf(mutant.from);
      if (at < 0 || code.indexOf(mutant.from, at + 1) >= 0) {
        throw new Error(`MUTANT_ANCHOR ${at < 0 ? 'missing' : 'ambiguous'}: ${mutant.from.slice(0, 60)}`);
      }
      return { code: code.slice(0, at) + mutant.to + code.slice(at + mutant.from.length), map: null };
    },
  }] : [],
  test: { environment: 'node', include: ['tests/ops/ro-look-asset.test.ts'] },
});
