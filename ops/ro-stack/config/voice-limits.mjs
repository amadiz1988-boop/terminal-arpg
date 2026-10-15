// G8L-244 the ONE source of voice limits. voice-limits.json holds the values;
// RO_VOICE_MAX_DURATION_MS may override maxDurationMs here and nowhere else.
// The browser (via /api/social capabilities), the upload check and the Native
// contract fixture (tests/fixtures/voice-limits.contract.json) all read this.
import { readFileSync } from 'node:fs';

export const VOICE_LIMITS_FILE = new URL('./voice-limits.json', import.meta.url);
export const VOICE_DURATION_ENV = 'RO_VOICE_MAX_DURATION_MS';

const positive = (value, name) => {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`voice-limits.json: ${name} must be a positive integer`);
  return value;
};

// maxBytes = ceil(maxDurationMs/1000 x (audioBitsPerSecond/8) x sizeOverhead):
// the MediaRecorder bitrate the browser is told to use, times container and
// VBR overhead. Uploads over it are refused with 413 before any parsing.
export function resolveVoiceLimits(env = {}, raw = JSON.parse(readFileSync(VOICE_LIMITS_FILE, 'utf8'))) {
  const minDurationMs = positive(raw.minDurationMs, 'minDurationMs');
  const envText = String(env[VOICE_DURATION_ENV] ?? '');
  const envMax = /^\d{1,9}$/.test(envText) ? Number(envText) : NaN;
  const maxDurationMs = Math.max(minDurationMs, Number.isSafeInteger(envMax) && envMax > 0 ? envMax : positive(raw.maxDurationMs, 'maxDurationMs'));
  const audioBitsPerSecond = positive(raw.audioBitsPerSecond, 'audioBitsPerSecond');
  const sizeOverhead = Number(raw.sizeOverhead);
  if (!(sizeOverhead >= 1)) throw new Error('voice-limits.json: sizeOverhead must be >= 1');
  return Object.freeze({
    maxDurationMs, minDurationMs, audioBitsPerSecond, sizeOverhead,
    stopLeadMs: positive(raw.stopLeadMs, 'stopLeadMs'),
    maxBytes: Math.ceil((maxDurationMs / 1000) * (audioBitsPerSecond / 8) * sizeOverhead),
  });
}

export const VOICE_LIMITS = resolveVoiceLimits(process.env);
