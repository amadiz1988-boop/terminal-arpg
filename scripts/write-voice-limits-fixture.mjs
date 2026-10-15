// Writes tests/fixtures/voice-limits.contract.json from the shared voice config
// (ops/ro-stack/config/voice-limits.json). The Native side asserts equality
// with maxDurationMs; run this after the config changes.
import { writeFile } from 'node:fs/promises';
import { VOICE_LIMITS } from '../ops/ro-stack/config/voice-limits.mjs';

const fixture = {
  source: 'ops/ro-stack/config/voice-limits.json',
  maxDurationMs: VOICE_LIMITS.maxDurationMs,
  minDurationMs: VOICE_LIMITS.minDurationMs,
  note: '使用者 2026-10-15 13:16 定案 15 秒',
};
await writeFile(new URL('../tests/fixtures/voice-limits.contract.json', import.meta.url), JSON.stringify(fixture, null, 2) + '\n');
