import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // A test that starts a real process, server or browser needs an explicit ceiling.
    // The 5s default is what CI load turns into a false red (10/24 PR353, 10/25 PR352).
    // Pure function tests keep the default. A per-test timeout replaces the project default (it is not Math.max).
    // Vitest runs only the projects once any are declared, and `extends` merges the root include
    // into each one, so these two are self-contained: unit keeps the 5s default, process gets the ceiling.
    projects: [
      { test: { name: 'unit', environment: 'node', include: ['tests/**/*.test.ts'], exclude: [
        'tests/ops/archive/**', // G8L-211 A1 R3: tests of the archived self-written Odin eye path (REPORT D31), kept for reading, never run
        'tests/clearStaleLock.test.ts',
        'tests/bootTasks.test.ts',
        'tests/mapRestart.test.ts',
        'tests/local-ingest-exclusion.test.ts',
        'tests/ops/admin-characters-render.test.ts',
        'tests/ops/admin-error-report.test.ts',
        'tests/ops/admin-tabs-smoke.test.ts',
        'tests/ops/character-backup-catalog.test.ts',
        'tests/ops/character-backup-diagnostic-guard.test.ts',
        'tests/ops/dashboard-static-gate.test.ts',
        'tests/ops/deploy-211-dependencies.test.ts',
        'tests/ops/deploy-211-path-guards.test.ts',
        'tests/ops/deploy-211-path-matrix.test.ts',
        'tests/ops/deploy-211-relative-ast.test.ts',
        'tests/ops/ro-asset-index-skill.test.ts',
        'tests/ops/ro-look-asset-mutants.test.ts',
        'tests/ops/odin-eye-mutants.test.ts',
        'tests/ops/world-tree-fixture-process.test.ts',
        'tests/ops/krm-browser-cleanup-under-delay.test.ts',
        'tests/ops/latency-validity-process.test.ts',
        // Start real node children / render for seconds at idle; a 5 s default was the false red on a loaded runner (G8L-211 web-ci-load-timeout).
        'tests/ops/jd2-mail-watch-client.test.ts',
        'tests/ops/odin-eye.test.ts',
        'tests/ops/ci-hang-ceiling.test.ts',
      ] } },
      { test: { name: 'process', environment: 'node', include: [
        'tests/clearStaleLock.test.ts',
        'tests/bootTasks.test.ts',
        'tests/mapRestart.test.ts',
        'tests/local-ingest-exclusion.test.ts',
        'tests/ops/admin-characters-render.test.ts',
        'tests/ops/admin-error-report.test.ts',
        'tests/ops/admin-tabs-smoke.test.ts',
        'tests/ops/character-backup-catalog.test.ts',
        'tests/ops/character-backup-diagnostic-guard.test.ts',
        'tests/ops/dashboard-static-gate.test.ts',
        'tests/ops/deploy-211-dependencies.test.ts',
        'tests/ops/deploy-211-path-guards.test.ts',
        'tests/ops/deploy-211-path-matrix.test.ts',
        'tests/ops/deploy-211-relative-ast.test.ts',
        'tests/ops/ro-asset-index-skill.test.ts',
        'tests/ops/ro-look-asset-mutants.test.ts',
        'tests/ops/odin-eye-mutants.test.ts',
        'tests/ops/world-tree-fixture-process.test.ts',
        'tests/ops/krm-browser-cleanup-under-delay.test.ts',
        'tests/ops/latency-validity-process.test.ts',
        // Start real node children / render for seconds at idle; a 5 s default was the false red on a loaded runner (G8L-211 web-ci-load-timeout).
        'tests/ops/jd2-mail-watch-client.test.ts',
        'tests/ops/odin-eye.test.ts',
        'tests/ops/ci-hang-ceiling.test.ts',
      ], testTimeout: 120_000, hookTimeout: 120_000 } },
    ],
  },
});
