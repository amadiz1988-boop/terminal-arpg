// Service music and the shared speaker control used by every World Tree service (tap: volume bar;
// tap again: mute). All values live in the Dashboard's single ro-audio preference set.
import {audioPrefs, setAudioPrefs, onAudioPrefs, masterGain, applySoundVolume, SERVICE_MUSIC_GAIN as MUSIC_GAIN} from './audio-prefs.mjs';
export {audioPrefs, setAudioPrefs, onAudioPrefs, applySoundVolume} from './audio-prefs.mjs';
const make = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
// Line speaker icon (readable on light glass); the muted state adds a slash instead of sound waves.
const SPEAKER_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9.2a4 4 0 0 1 0 5.6M18.6 6.6a7.6 7.6 0 0 1 0 10.8" fill="none"/></svg>';
const SPEAKER_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" fill="none"/></svg>';

// Looping service music. setLevel scales it (duck while a reel plays); fadeMs ramps the first playback in.
export function serviceMusic(scene, {src, fadeMs = 0, className = 'service-bgm'}) {
  const audio = new Audio(src);
  Object.assign(audio, {loop: true, preload: 'auto', volume: 0});
  audio.className = className; audio.hidden = true;
  let level = 1, fadeFrom = 0, disposed = false, frame = 0;
  const target = () => {
    const p = audioPrefs(), fade = fadeMs ? (fadeFrom ? Math.min(1, (performance.now() - fadeFrom) / fadeMs) : 0) : 1;
    audio.muted = p.muted || !p.musicEnabled;
    return Math.max(0, Math.min(1, p.musicVolume / 100 * MUSIC_GAIN * masterGain(p) * level * fade));
  };
  const mix = () => { const v = target(); if (Math.abs(v - audio.volume) > .002) audio.volume = v; };
  const tick = () => { if (disposed) return; mix(); frame = requestAnimationFrame(tick); };
  audio.addEventListener('playing', () => { if (!fadeFrom) fadeFrom = performance.now(); });
  const start = () => { if (!disposed && audio.paused && !document.hidden) void audio.play().catch(() => {}); };
  const onVisibility = () => { if (document.hidden) audio.pause(); else start(); };
  scene.addEventListener('pointerdown', start);
  document.addEventListener('visibilitychange', onVisibility);
  window.setServiceMusicActive?.(true);
  const control = audioControl();
  scene.append(audio, control.node);
  frame = requestAnimationFrame(tick); start();
  return {audio, control: control.node, setLevel: value => { level = value; }, start, dispose() {
    disposed = true; cancelAnimationFrame(frame); control.dispose();
    document.removeEventListener('visibilitychange', onVisibility);
    audio.pause(); audio.removeAttribute('src'); audio.load();
    window.setServiceMusicActive?.(false);
  }};
}

// The one way to play a service's short sounds. Only the player's own sound settings decide (a film the browser muted for lack of a tap
// does not). iOS plays nothing outside a tap unless that element was once started by a tap: name them all in primeServiceSounds() there.
// Media elements on purpose, not WebAudio: the iPhone's ring switch keeps treating them as it did.
const shots = new Map();
function shot(src) {
  if (!shots.has(src)) shots.set(src, Object.assign(new Audio(src), {preload: 'auto'}));
  return shots.get(src);
}
export function primeServiceSounds(...sources) {
  for (const src of sources) {
    const audio = shot(src);
    if (audio.primed !== undefined) continue;
    audio.primed = false; audio.muted = true;
    void audio.play().then(() => { if (!audio.primed) { audio.pause(); audio.currentTime = 0; } audio.primed = true; }, () => { delete audio.primed; });
  }
}
export function playServiceSound(src, base = 0.35) {
  const audio = shot(src);
  audio.primed = true; applySoundVolume(audio, base);
  if (audio.muted) return;
  audio.currentTime = 0;
  void audio.play().catch(() => {});
}
export function stopServiceSounds() { for (const audio of shots.values()) audio.pause(); }

// One speaker button for the whole game's volume. First tap slides out the master volume bar; with the
// bar open, tapping the speaker toggles the global mute; tapping elsewhere closes it. A film or voice
// element passed as media follows the same master volume and mute.
export function audioControl({media = null, className = ''} = {}) {
  const node = make('div', 'service-audio' + (className ? ' ' + className : ''));
  const button = make('button', 'service-audio-button ro-ui-primitive'); button.type = 'button';
  const bar = make('div', 'service-audio-bar'); bar.hidden = true;
  const input = make('input', 'service-audio-range'); Object.assign(input, {type: 'range', min: '0', max: '100', step: '1'});
  const value = make('output', 'service-audio-value');
  input.setAttribute('aria-label', '遊戲音量');
  bar.append(input, value); node.append(bar, button);
  const muted = () => Boolean(audioPrefs().muted);
  // Media keeps its designed level (forgeVolume scale) under the global settings.
  const syncMedia = () => {
    const p = audioPrefs(), v = Math.max(0, Math.min(1, p.soundVolume / 100 * masterGain(p))) * 0.7;
    const silent = p.muted || !p.soundEnabled || v === 0;
    if (!media || typeof HTMLMediaElement === 'undefined' || !(media instanceof HTMLMediaElement)) {
      if (media && 'muted' in media) {
        media.muted = silent;
        if (media.volume !== v) { media.volume = v; media.dispatchEvent?.(new Event('volumechange')); }
      }
      return;
    }
    if (Math.abs(media.volume - v) > .002) media.volume = v;
    if (media.muted !== silent) media.muted = silent;
    if (!media.muted && media.paused && media.dataset?.pausedByUser !== '1' && media.loop) void media.play().catch(() => {});
  };
  const paint = () => {
    const off = muted(), v = audioPrefs().masterVolume ?? 100;
    button.innerHTML = off || v <= 0 ? SPEAKER_OFF : SPEAKER_ON; button.dataset.audioState = off || v <= 0 ? 'off' : 'on';
    const hint = bar.hidden ? '調整遊戲音量' : (off ? '取消靜音' : '靜音');
    button.title = hint; button.setAttribute('aria-label', hint); button.setAttribute('aria-pressed', String(off));
    if (document.activeElement !== input) input.value = String(v);
    value.textContent = off ? '靜音' : v + '%'; input.style.setProperty('--fill', (off ? 0 : v) + '%');
    node.classList.toggle('service-audio-muted', off);
  };
  input.addEventListener('input', () => {
    const v = Number(input.value);
    setAudioPrefs(v > 0 && muted() ? {masterVolume: v, muted: false} : {masterVolume: v});
    syncMedia(); paint();
  });
  const open = on => { bar.hidden = !on; node.classList.toggle('service-audio-open', on); button.setAttribute('aria-expanded', String(on)); paint(); };
  button.addEventListener('click', event => {
    event.stopPropagation();
    if (bar.hidden) open(true); else { setAudioPrefs({muted: !muted()}); syncMedia(); paint(); }
  });
  const outside = event => { if (!node.isConnected) return dispose(); if (!bar.hidden && !node.contains(event.target)) open(false); };
  const onKey = event => { if (event.key === 'Escape' && !bar.hidden) { open(false); button.focus(); } };
  document.addEventListener('pointerdown', outside); document.addEventListener('keydown', onKey);
  const off = onAudioPrefs(() => { if (!node.isConnected && node.dataset.mounted) return dispose(); syncMedia(); paint(); });
  requestAnimationFrame(() => { node.dataset.mounted = '1'; });
  function dispose() { off(); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', onKey); }
  button.setAttribute('aria-expanded', 'false'); syncMedia(); paint();
  return {node, dispose};
}

// Minimize button for a service window: folds it to the title bar so the scene behind can be watched.
export function minimizeButton(frame) {
  const fold = make('button', 'town-service-minimize ro-ui-primitive'); fold.type = 'button';
  const paint = () => {
    const folded = frame.classList.contains('town-service-minimized');
    fold.textContent = folded ? '▢' : '–'; fold.title = folded ? '展開' : '縮小';
    fold.setAttribute('aria-label', fold.title); fold.setAttribute('aria-expanded', String(!folded));
  };
  fold.addEventListener('click', () => { frame.classList.toggle('town-service-minimized'); paint(); });
  paint(); return fold;
}
