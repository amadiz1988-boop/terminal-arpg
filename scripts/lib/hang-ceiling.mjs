// Hang ceiling for tests that wait on real processes (G8L-211 web-ci-load-timeout).
// A test's pass/fail comes from what the awaited work reports (exit status, assertions, a mutant's AssertionError).
// This number only decides "no answer will ever come": it must be a multiple of any duration measured on a loaded
// runner, never a margin over the idle duration. 10/30 CI: 15 s of work under an 18 s test timeout, a 10 s PowerShell
// payload under 30 s, a 1 s mutant child under 10 s all went red when the shared host slowed 1.3x-30x.
// 120 s = the child-process budget vitest.config.ts already gives its `process` project (2b6a5a226).
// G211_HANG_CEILING_MS exists so tests can prove a real hang is still caught without waiting two minutes (same pattern as
// G211_RESOURCE_WAIT_TIMEOUT_MS in resource-wait.mjs).
export const HANG_CEILING_MS = Number(process.env.G211_HANG_CEILING_MS) || 120_000;
