// Global audio preferences shared by service music and game sound effects (no DOM dependencies).
// window.roAudio is provided by app.js; isolated previews fall back to the same localStorage key.
const KEY = 'ro-audio', EVENT = 'ro-audio-change';
const DEFAULTS = Object.freeze({musicEnabled: true, soundEnabled: true, muted: false, musicVolume: 20, soundVolume: 35, masterVolume: 100});
// Service music at the default music volume (20%) plays at 0.14, matching the previous level.
const MUSIC_GAIN = 0.7, SOUND_REFERENCE = 35;

export function audioPrefs() {
  if (globalThis.window?.roAudio?.get) return {...DEFAULTS, ...window.roAudio.get()};
  try { return {...DEFAULTS, ...JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}')}; } catch { return {...DEFAULTS}; }
}
export function setAudioPrefs(patch) {
  if (globalThis.window?.roAudio?.set) { window.roAudio.set(patch); return; }
  try { localStorage.setItem(KEY, JSON.stringify({...audioPrefs(), ...patch})); } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent(EVENT));
}
export function onAudioPrefs(callback) {
  window.addEventListener(EVENT, callback);
  return () => window.removeEventListener(EVENT, callback);
}
// Global master volume: one slider for the whole game; scales music and sound effects alike.
export const masterGain = (p = audioPrefs()) => Math.max(0, Math.min(1, (p.masterVolume ?? 100) / 100));
// Game sound effects keep their designed loudness at the default 35% and scale with the slider.
export function applySoundVolume(element, base) {
  const p = audioPrefs();
  element.muted = p.muted || !p.soundEnabled || p.soundVolume <= 0;
  element.volume = Math.max(0, Math.min(1, base * p.soundVolume / SOUND_REFERENCE * masterGain(p)));
}

export const SERVICE_MUSIC_GAIN = MUSIC_GAIN;
