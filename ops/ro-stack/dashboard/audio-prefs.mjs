// Global audio preferences shared by service music and game sound effects (no DOM dependencies).
// window.roAudio is provided by app.js; isolated previews fall back to the same localStorage key.
const KEY = 'ro-audio', EVENT = 'ro-audio-change';
// Volumes default to RBL Preferences/Audio.js:21 (BGM 0.5) and :26 (Sound 0.5); a stored preference keeps its own values.
const DEFAULTS = Object.freeze({musicEnabled: true, soundEnabled: true, muted: false, musicVolume: 50, soundVolume: 50, masterVolume: 100});
// Service-entry scaling: MUSIC_GAIN and SOUND_REFERENCE are unchanged tuning constants; with the Q4 default of 50 (was 70) a new player's service music and element sounds are both 0.71x of what they were (musicVolume/100*MUSIC_GAIN, soundVolume/SOUND_REFERENCE). Legacy has no service entry; this is outside Q4.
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
export function onAudioPrefs(callback, target = window) {
  target.addEventListener(EVENT, callback);
  return () => target.removeEventListener(EVENT, callback);
}
// Global master volume: one slider for the whole game; scales music and sound effects alike.
export const masterGain = (p = audioPrefs()) => Math.max(0, Math.min(1, (p.masterVolume ?? 100) / 100));
// 聲音關著（總靜音、音效關、音量 0）：有錄音的話都不會出聲。openSound 要在玩家按下去的那一刻叫（順手叫醒 iPhone 的 AudioContext）
export const soundOff = (p = audioPrefs()) => Boolean(p.muted) || !p.soundEnabled || !(p.soundVolume > 0) || !(masterGain(p) > 0);
export function openSound() {
  const p = audioPrefs(), resumed = globalThis.window?.pageAudioContext?.()?.resume?.(); void resumed?.catch?.(() => {});
  setAudioPrefs({muted: false, soundEnabled: true, ...(!(p.soundVolume > 0) && {soundVolume: DEFAULTS.soundVolume}), ...(!(masterGain(p) > 0) && {masterVolume: DEFAULTS.masterVolume})});
}
// Game sound effects keep the existing 35% reference and scale with the slider.
export function applySoundVolume(element, base) {
  const p = audioPrefs();
  element.muted = p.muted || !p.soundEnabled || p.soundVolume <= 0;
  element.volume = Math.max(0, Math.min(1, base * p.soundVolume / SOUND_REFERENCE * masterGain(p)));
}
// 每一種人聲（居民、劇情、播報、現場產生的）都用這一個（使用者 2026-12-30：音量拉一半還是很小聲）。檔案大小在播放時已經拉齊（voice-loudness.mjs），這裡只管拉桿：50 → 小 3 dB，100 → 原樣
export function applyVoiceVolume(element) {
  const p = audioPrefs();
  element.muted = p.muted || !p.soundEnabled || p.soundVolume <= 0;
  element.volume = Math.sqrt(Math.max(0, Math.min(1, p.soundVolume / 100))) * masterGain(p);
}

export const SERVICE_MUSIC_GAIN = MUSIC_GAIN;
